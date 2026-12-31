/**
 * A caller that gives up, swept. Each test interrupts a call of `send`, `create` or `deploy` before it begins, and
 * then at each of its yields in turn, until the call ends before the interruption. The call yields after each step
 * of Effect, so the interruption reaches it wherever a budget's yield or a database's wait could. The tests run on
 * SQLite alone, which answers with no wait, so that the yields of a call are the same at each attempt.
 *
 * The crossings run a second actor instead, at each yield of a step: a caller, an operation's fiber, the waker,
 * the sweep, a deploy, the closing of the scope and a newer launch. The step is a caller's, and the second
 * act runs whole, or wakes a fiber of the runtime that runs beside the step. In the other direction the step is
 * that of a fiber of the runtime, which yields after each step. Either way the second act finds the process as the
 * step leaves it between any two of its steps. Each attempt has a database of its own, and reads the promises of a
 * history off the entity. A test says in a comment which cell it reaches of the table Who may act, and when, of
 * `docs/design.md`.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Clock from 'effect/Clock'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Scheduler from 'effect/Scheduler'
import * as Scope from 'effect/Scope'
import { SqlClient, Statement } from 'effect/sql'
import { TestClock } from 'effect/testing'
import {
  type Answer,
  first,
  type Inbound,
  type Internal,
  type Operation,
  type Played,
  type Runner,
  type T,
  type Then,
  toy,
  violations,
} from './machine.test_histories.ts'
import { InvariantDefect } from './program.ts'
import {
  type Handle,
  type Keep,
  launch,
  launchProbed,
  type Point,
  type Probed,
  Replaced,
  type Runtime,
  Unavailable,
} from './runtime.ts'
import { clientOf, quiet, quietly } from './runtime.test_shared.ts'
import { desk, World as DeskWorld } from './runtime.test_desk.ts'

/**
 * Runs `call` on a fiber of its own that yields after each step, and interrupts it once the test has yielded `at`
 * times. Gives whether the interruption came before the call ended, so that a sweep knows where to stop.
 */
const interrupted = <A, E, R>(call: Effect.Effect<A, E, R>, at: number) =>
  Effect.gen(function*() {
    const fiber = yield* Effect.forkChild(Effect.provideService(call, Scheduler.MaxOpsBeforeYield, 1))
    for (let yielded = 0; yielded < at; yielded++) {
      if (fiber.pollUnsafe() !== undefined) return false
      yield* Effect.yieldNow
    }
    const ended = fiber.pollUnsafe() !== undefined
    yield* Fiber.interrupt(fiber)
    return !ended
  })

/**
 * Runs `one` on a fiber of its own that yields after each step, and runs `other` whole once the test has yielded
 * `at` times. Gives whether `other` began before `one` ended, so that a sweep knows where to stop. `other` is given
 * a budget no call spends, so it yields only where it waits for `one`.
 */
const crossed = <A, E, R, B, F, S>(one: Effect.Effect<A, E, R>, other: Effect.Effect<B, F, S>, at: number) =>
  Effect.gen(function*() {
    const fiber = yield* Effect.forkChild(Effect.provideService(one, Scheduler.MaxOpsBeforeYield, 1))
    for (let yielded = 0; yielded < at && fiber.pollUnsafe() === undefined; yielded++) yield* Effect.yieldNow
    const ended = fiber.pollUnsafe() !== undefined
    yield* Effect.provideService(other, Scheduler.MaxOpsBeforeYield, 1_000_000_000)
    yield* Fiber.join(fiber)
    return !ended
  })

/** Runs `attempt` at 0, 1, 2 and on, until an attempt ends before its interruption, and gives how many were run. */
const sweep = <E, R>(attempt: (at: number) => Effect.Effect<boolean, E, R>) =>
  Effect.gen(function*() {
    let at = 0
    while (yield* attempt(at)) at++
    return at
  })

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.runPromise(body.pipe(Effect.provide(clientOf('sqlite')), quietly))

/** A runner that records each run and runs until its process dies. */
const recording = (runs: Array<Operation>) => (run: Operation) =>
  Effect.andThen(Effect.sync(() => runs.push(run)), Effect.never)

const counted = (runs: ReadonlyArray<Operation>, key: Operation['key']) => runs.filter((run) => run.key === key).length

// Who may act: a caller, at a step.
test('a send whose caller gives up anywhere applies its message once, by the end of its retry', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const runs: Array<Operation> = []
    const runtime = yield* launch()
    const handle = yield* runtime.deploy(toy(first, recording(runs)), { keep: 'forever' })
    const swept = yield* sweep((at) =>
      Effect.gen(function*() {
        const id = `e${at}`
        const message = { _tag: 'Start', key: 'd', nonce: `n${at}` } as const
        const request = { requestId: `r${at}` } as const
        yield* handle.create(id, { requestId: `c${at}` })
        yield* quiet
        const before = counted(runs, 'd')
        const reached = yield* interrupted(handle.send(id, message, request), at)
        yield* quiet
        // A step committed before the interruption left its operation running, and its retry is given its reply.
        expect(yield* handle.send(id, message, request)).toEqual({ _tag: 'Accepted' })
        yield* quiet
        expect(counted(runs, 'd') - before).toBe(1)
        expect((yield* handle.read(id))?.projection.applied).toEqual([message.nonce])
        return reached
      })
    )
    expect(swept).toBeGreaterThan(1)
  }))), 60_000)

// Who may act: a caller, at a step.
test('a creation whose caller gives up anywhere creates the entity once, by the end of its retry', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const runs: Array<Operation> = []
    const runtime = yield* launch()
    const handle = yield* runtime.deploy(toy(first, recording(runs)), { keep: 'forever' })
    const swept = yield* sweep((at) =>
      Effect.gen(function*() {
        const id = `e${at}`
        const before = counted(runs, 'b')
        const reached = yield* interrupted(handle.create(id, { requestId: `c${at}` }), at)
        yield* quiet
        expect(yield* handle.create(id, { requestId: `c${at}` })).toEqual({ _tag: 'Created' })
        yield* quiet
        // The program's first state starts the run under `b`, once whichever creation stored it.
        expect(counted(runs, 'b') - before).toBe(1)
        expect(yield* handle.read(id)).not.toBeNull()
        return reached
      })
    )
    expect(swept).toBeGreaterThan(1)
  }))), 60_000)

// A crashed process leaves an operation under `d` and a timer under `t`. A deploy that gives up anywhere leaves the
// program deployed whole, with its waker, or not deployed, so a deploy again gives a handle. Either way the timer
// fires, and its step or the deploy's restart runs the operation again, once.
// Who may act: a caller, at a step.
test('a deploy whose caller gives up anywhere leaves the program deployed whole, or not at all', () =>
  Effect.runPromise(quietly(Effect.gen(function*() {
    const swept = yield* sweep((at) =>
      Effect.provide(
        Effect.gen(function*() {
          const sql = yield* SqlClient.SqlClient
          const crashed = yield* Scope.make()
          const deployed = yield* Effect.provideService(
            Effect.flatMap(launch(), (runtime) => runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' })),
            Scope.Scope,
            crashed,
          )
          yield* deployed.create('e', { requestId: 'c' })
          yield* deployed.send('e', { _tag: 'Start', key: 'd', nonce: 'd' }, { requestId: 'd' })
          yield* deployed.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
          yield* quiet
          yield* Scope.close(crashed, Exit.void)
          const dueOf = Effect.orDie(Effect.map(
            sql<{ readonly due: number | string }>`SELECT due FROM effecttea_entity_keys WHERE id = 'e' AND due IS NOT NULL`,
            (rows) => rows.map((row) => Number(row.due)),
          ))
          const armed = yield* dueOf

          const scope = yield* Scope.make()
          const runs: Array<Operation> = []
          const program = toy(first, recording(runs))
          const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
          const reached = yield* interrupted(Effect.provideService(runtime.deploy(program, { keep: 'forever' }), Scope.Scope, scope), at)
          yield* quiet
          const again = yield* Effect.exit(Effect.provideService(runtime.deploy(program, { keep: 'forever' }), Scope.Scope, scope))
          // A process deploys a name once, so the deploy after a whole one is refused, whichever deploy that was.
          const last = Exit.isSuccess(again)
            ? yield* Effect.exit(Effect.provideService(runtime.deploy(program, { keep: 'forever' }), Scope.Scope, scope))
            : again
          const defect = Exit.isFailure(last) ? Cause.squash(last.cause) : null
          expect(defect instanceof InvariantDefect && defect.reason).toBe(`the program 'Histories' is deployed already`)
          yield* TestClock.adjust('60 millis')
          yield* quiet
          expect(yield* dueOf).not.toEqual(armed)
          expect(counted(runs, 'd')).toBe(1)
          yield* Scope.close(scope, Exit.void)
          return reached
        }),
        Layer.merge(clientOf('sqlite'), TestClock.layer()),
      )
    )
    expect(swept).toBeGreaterThan(1)
  }))), 120_000)

// The caller never sends again, so nothing but the step itself starts what it stored.
test('a send whose caller gives up anywhere, for good, leaves running what it stored', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const runs: Array<Operation> = []
    const handle = yield* (yield* launch()).deploy(toy(first, recording(runs)), { keep: 'forever' })
    let applied = 0
    const swept = yield* sweep((at) =>
      Effect.gen(function*() {
        const id = `e${at}`
        runs.length = 0
        yield* handle.create(id, { requestId: 'c' })
        yield* quiet
        const given = yield* interrupted(handle.send(id, { _tag: 'Start', key: 'd', nonce: 'n' }, { requestId: 'r' }), at)
        yield* quiet
        const stored = (yield* handle.read(id))?.projection.applied.includes('n') === true
        if (stored) applied++
        expect(counted(runs, 'd')).toBe(stored ? 1 : 0)
        return given
      })
    )
    // Some callers gave up before the step began, and some after.
    expect(applied).toBeGreaterThan(1)
    expect(swept).toBeGreaterThan(applied)
  }))), 120_000)

// A process that took a commit for lost would step the entity again, on what is stored. It has not stepped the entity
// before, so it would take the mail for one that a crash interrupted, and give it `unknown`.
// Who may act: a caller, at a step.
test('a first send to an entity whose caller gives up anywhere, for good, has the mail that it stored sent', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const acts: Array<string> = []
    const world = { act: (what: string) => Effect.sync(() => void acts.push(what)) }
    const deploying = Effect.flatMap(launch(), (runtime) => Effect.provideService(runtime.deploy(desk, { keep: 'forever' }), DeskWorld, world))
    let applied = 0
    const swept = yield* sweep((at) =>
      Effect.gen(function*() {
        const id = `d${at}`
        acts.length = 0
        yield* Effect.scoped(Effect.flatMap(deploying, (desks) => desks.create(id, { requestId: 'c' })))
        return yield* Effect.scoped(Effect.gen(function*() {
          const desks = yield* deploying
          const given = yield* interrupted(desks.send(id, { _tag: 'MailRequested' }, { requestId: 'r' }), at)
          yield* quiet
          const mail = (yield* desks.read(id))?.projection.mail
          if (mail !== 'Idle') applied++
          expect([mail, acts]).toEqual(mail === 'Idle' ? ['Idle', []] : ['Sent', ['mail']])
          return given
        }))
      })
    )
    expect(applied).toBeGreaterThan(1)
    expect(swept).toBeGreaterThan(applied)
  }))), 120_000)

// The run under `d` died, which suspended the entity, and the end of the run under `b` waits in the mailbox.
// Who may act: a caller, at a step.
test('a resumption whose caller gives up anywhere, for good, has resumed the entity whole, or stored nothing', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const runs: Array<Operation> = []
    let ends = yield* Deferred.make<Internal>()
    const runner = (run: Operation) =>
      Effect.suspend(() => {
        runs.push(run)
        if (run.key === 'b') return Deferred.await(ends)
        return counted(runs, 'd') === 1 ? Effect.die('the run died') : Effect.never
      })
    const handle = yield* (yield* launch()).deploy(toy(first, runner), { keep: 'forever' })
    let resumed = 0
    const swept = yield* sweep((at) =>
      Effect.gen(function*() {
        const id = `e${at}`
        runs.length = 0
        ends = yield* Deferred.make<Internal>()
        yield* handle.create(id, { requestId: 'c' })
        yield* handle.send(id, { _tag: 'Start', key: 'd', nonce: 'n' }, { requestId: 'r' })
        yield* quiet
        yield* Deferred.succeed(ends, { _tag: 'Done', run: runs.find(({ key }) => key === 'b')!, then: 'End' })
        yield* quiet
        const found = Effect.gen(function*() {
          yield* quiet
          const suspended = (yield* handle.suspended).some((entity) => entity.id === id)
          const seen = (yield* handle.inspect(id))?.state.seen.map(({ tag }) => tag)
          return { suspended, seen, runs: counted(runs, 'd') }
        })
        const before: Effect.Success<typeof found> = { suspended: true, seen: [], runs: 1 }
        const after: Effect.Success<typeof found> = { suspended: false, seen: ['Done'], runs: 2 }
        expect(yield* found).toEqual(before)
        const reached = yield* interrupted(handle.resume(id), at)
        const left = yield* found
        if (!left.suspended) resumed++
        expect(left).toEqual(left.suspended ? before : after)
        // An entity that the caller left suspended is resumed by the next call.
        expect(yield* handle.resume(id)).toEqual({ _tag: left.suspended ? 'Resumed' : 'NotSuspended' })
        expect(yield* found).toEqual(after)
        return reached
      })
    )
    // Some callers gave up before the step began, and some after.
    expect(resumed).toBeGreaterThan(1)
    expect(swept).toBeGreaterThan(resumed)
  }))), 120_000)

// The step that starts the droppable run under `d` commits, and the step that drops the run runs whole some turns of
// the scheduler later. The hand of the runtime yields after each of its own steps, so a turn falls before it takes the
// job, before it starts the run, and after. A run whose fiber is recorded late would go on. The run itself goes on the
// stack of the hand to its first wait, so one that begins once dropped was started then.
// Who may act: a caller, at a step.
test('a step that drops a droppable run at any turn after the step that starts it leaves no run of it', () =>
  run(Effect.scoped(Effect.gen(function*() {
    let running = 0
    let begun = 0
    const runtime = yield* Effect.provideService(launch(), Scheduler.MaxOpsBeforeYield, 1)
    const handle = yield* runtime.deploy(
      toy(first, (ran) =>
        ran.key !== 'd' ? Effect.never : Effect.acquireUseRelease(
          Effect.sync(() => void (begun++, running++)),
          () => Effect.never,
          () => Effect.sync(() => void running--),
        )),
      { keep: 'forever' },
    )
    let started = 0
    for (let at = 0; at < 40; at++) {
      const id = `e${at}`
      yield* handle.create(id, { requestId: 'c' })
      yield* quiet
      yield* Effect.gen(function*() {
        yield* handle.send(id, { _tag: 'Start', key: 'd', nonce: 'start' }, { requestId: 'start' })
        for (let turn = 0; turn < at; turn++) yield* Effect.yieldNow
        started += running
        yield* handle.send(id, { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop' })
        begun = 0
      }).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1_000_000_000))
      yield* quiet
      expect({ running, begun }).toEqual({ running: 0, begun: 0 })
    }
    // Some drops came before the run began, and some after.
    expect(started).toBeGreaterThan(0)
    expect(started).toBeLessThan(40)
  }))), 60_000)

// The drop of a run that the hand has not started is the end of it, since the run has no fiber to tell one.
test('settled ends where a step drops a droppable run at any turn after the step that starts it', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const { runtime, handle } = yield* Effect.gen(function*() {
      const runtime = yield* launch({ sweep: 'none' })
      const handle = yield* runtime.deploy(
        toy(first, (ran) => (ran.key === 'd' ? Effect.never : Effect.succeed({ _tag: 'Done', run: ran, then: 'End' } as const))),
        { keep: 'forever' },
      )
      return { runtime, handle }
    }).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1))
    for (let at = 0; at < 20; at++) {
      const id = `e${at}`
      yield* handle.create(id, { requestId: 'c' })
      yield* quiet
      const settling = yield* Effect.gen(function*() {
        yield* handle.send(id, { _tag: 'Start', key: 'd', nonce: 'start' }, { requestId: 'start' })
        for (let turn = 0; turn < at; turn++) yield* Effect.yieldNow
        const settling = yield* Effect.forkChild(runtime.settled, { startImmediately: true })
        yield* handle.send(id, { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop' })
        return settling
      }).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1_000_000_000))
      yield* quiet
      expect(settling.pollUnsafe()).toBeDefined()
    }
  }))), 60_000)

// Two deploys that yield after each step. A deploy that read the database between the check of the name and the
// registration of the deployment would let both pass the check.
test('two deploys of one name at once deploy the program once, and the other is refused', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch()
    const program = toy(first, () => Effect.never)
    const deploying = Effect.exit(Effect.provideService(runtime.deploy(program, { keep: 'forever' }), Scheduler.MaxOpsBeforeYield, 1))
    const one = yield* Effect.forkChild(deploying)
    const other = yield* Effect.forkChild(deploying)
    const exits = [yield* Fiber.join(one), yield* Fiber.join(other)]
    expect(exits.filter(Exit.isSuccess).length).toBe(1)
    const refused = exits.find(Exit.isFailure)
    const defect = refused === undefined ? null : Cause.squash(refused.cause)
    expect(defect instanceof InvariantDefect && defect.reason).toBe(`the program 'Histories' is deployed already`)
  }))), 60_000)

/**
 * Ends once the runtime's work has ended, as `quiet` does, for the sweeps, which run on SQLite alone and make
 * thousands of attempts. The host runs an immediate once every microtask is done, and sooner than a timer.
 */
const idle = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)))

const id = 'e'

/**
 * A database of its own with the test's clock, where each process launched deploys the toy, and the first one
 * creates the entity `e`. A run of the toy waits for the answer the test gives it, as on a history, and every
 * process starts its runs into one list, so that the promises of a history are read across processes. With
 * `yielding`, the fibers of each runtime yield after each step, as the first call of a crossing does. A reply is kept
 * for `keep`. With `joins`, each message is sent within a transaction of the runtime's.
 */
const world = (options: Probed = {}, yielding = false, keep: Keep = 'forever', joins = false) =>
  Effect.gen(function*() {
    const answers = new Map<string, Deferred.Deferred<Then | 'Die'>>()
    const answerOf = (run: Operation) => {
      const text = JSON.stringify(run)
      const made = answers.get(text) ?? Deferred.makeUnsafe<Then | 'Die'>()
      answers.set(text, made)
      return made
    }
    const started: Array<Operation> = []
    // The runs under way, each as the process that runs it holds it: an older process runs on until its next step.
    const waiting = new Set<Readonly<{ run: Operation }>>()
    // A run is under way from its first step to its end, in one region, so that a run interrupted at any of its
    // yields leaves the list.
    const runner: Runner = (run) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          started.push(run)
          const held = { run }
          waiting.add(held)
          return held
        }),
        () =>
          Effect.flatMap(Deferred.await(answerOf(run)), (answer) =>
            answer === 'Die' ? Effect.die('the run died') : Effect.succeed({ _tag: 'Done', run, then: answer } as const)),
        (held) => Effect.sync(() => waiting.delete(held)),
      )
    const sent: Array<Played['sent'][number]> = []
    const runtimes = new Map<Handle<T>, Runtime>()
    /** A process of the world, in a scope of its own, which the end of the attempt closes if the test did not. */
    const process = (launched: Probed = options) =>
      Effect.gen(function*() {
        const scope = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
        const runtime = yield* Effect.provideService(launchProbed(launched), Scope.Scope, scope)
        // A fiber of the runtime is forked with the context of its deploy, which holds the budget.
        const handle = yield* runtime.deploy(toy(first, runner), { keep }).pipe(
          Effect.provideService(Scope.Scope, scope),
          yielding ? Effect.provideService(Scheduler.MaxOpsBeforeYield, 1) : (deploy) => deploy,
        )
        runtimes.set(handle, runtime)
        return { scope, runtime, handle }
      })
    const one = yield* process()
    yield* one.handle.create(id, { requestId: 'creation' })
    yield* idle
    return {
      ...one,
      process,
      started,
      /** Sends `message` under its nonce, or under `requestId`, and keeps the answer for the promises. */
      send: (handle: Handle<T>, message: Inbound, requestId: string = message.nonce) =>
        Effect.gen(function*() {
          const call = handle.send(id, message, { requestId })
          const answer = yield* joins ? runtimes.get(handle)!.transaction(call) : call
          sent.push({ requestId, nonce: message.nonce, answer: answer as Answer })
          return answer
        }),
      /** Ends the run under way under `key` with `answer`, in every process that runs it. */
      answer: (key: Operation['key'], answer: Then | 'Die') =>
        Effect.suspend(() => {
          const held = [...waiting].find(({ run }) => run.key === key)
          return held === undefined ? Effect.void : Effect.asVoid(Deferred.succeed(answerOf(held.run), answer))
        }),
      /**
       * The promises of a history that the world breaks once it is quiet, read through `handle`, and a timer that
       * is due and did not fire. `stopped` leaves out an `unknown` given to a run that never started. A process
       * stopped after a commit and before the work it started leaves an at-most-once run not known, as the table of
       * What survives a crash says, and a history stops a process only once it is quiet.
       */
      broken: (handle: Handle<T>, stopped = false) =>
        Effect.gen(function*() {
          yield* idle
          const read = yield* handle.read(id)
          if (read === null) return ['the entity is not stored']
          const state = read.projection
          const suspended = (yield* handle.suspended).some((entity) => entity.id === id)
          const running = [...waiting].map(({ run }) => run)
          // Two calls that crossed end in an order that is not the order of their steps. So the send whose message
          // was applied is read as the first of its request id, which leaves the promise whole: one message of a
          // request id is applied, and every send under it is given one reply.
          const ordered = [...sent].sort((a, b) =>
            Number(state.applied.includes(b.nonce)) - Number(state.applied.includes(a.nonce))
          )
          const broken = violations({ sent: ordered, failed: [], started, state, running, suspended, version: first })
            .filter((sentence) => !stopped || !sentence.endsWith('was given unknown, and never started'))
          const now = yield* Clock.currentTimeMillis
          return !suspended && state.want.includes('t') && state.due <= now
            ? [...broken, `the timer is due at ${state.due}, and did not fire by ${now}`]
            : broken
        }),
    }
  })

type World = Effect.Success<ReturnType<typeof world>>

/** The reading of the entity once its step is past the one it has, awaited in a fiber of the attempt's scope. */
const stepPast = (w: World) =>
  Effect.gen(function*() {
    const after = (yield* w.handle.read(id))?.step ?? 0
    const reading = yield* Effect.forkScoped(w.handle.readAfter(id, after))
    yield* idle
    return { after, reading }
  })

/** What a crossing gives: the first call, the second act, and the promises broken once both ended. */
type Crossing = (w: World) => Effect.Effect<
  Readonly<{
    one: Effect.Effect<unknown, unknown, Scope.Scope | SqlClient.SqlClient>
    other: Effect.Effect<unknown, unknown, Scope.Scope | SqlClient.SqlClient>
    then: Effect.Effect<ReadonlyArray<string>, unknown, Scope.Scope | SqlClient.SqlClient>
  }>,
  unknown,
  Scope.Scope | SqlClient.SqlClient
>

/**
 * Sweeps a crossing on a new world for each attempt: `crossing` gives the first call and the second act, and what
 * the attempt checks once both ended. The first call yields after each step, and the second act runs whole at each
 * of its yields in turn, or wakes a fiber of the runtime that then runs beside the first. With `yielding`, the
 * first call wakes a fiber of the runtime that yields after each step, and waits for its step.
 */
const crossings = (options: Probed, crossing: Crossing, yielding = false, keep: Keep = 'forever', joins = false) =>
  sweep((at) =>
    Effect.scoped(Effect.gen(function*() {
      const { one, other, then } = yield* crossing(yield* world(options, yielding, keep, joins))
      const reached = yield* crossed(one, other, at)
      expect({ at, broken: yield* then }).toEqual({ at, broken: [] })
      return reached
    })).pipe(Effect.provide([clientOf('sqlite'), TestClock.layer()]))
  )

/** Each crossing below is swept twice: with its messages sent as they are, and each within a transaction. */
const ways = [['', false], [', each message in a transaction', true]] as const

const swept = (body: Effect.Effect<number, unknown>) =>
  Effect.runPromise(quietly(Effect.map(body, (attempts) => expect(attempts).toBeGreaterThan(1))))

const start = (key: Operation['key'], nonce: string): Inbound => ({ _tag: 'Start', key, nonce })
const stop = (key: Operation['key'], nonce: string): Inbound => ({ _tag: 'Stop', key, nonce })


/** The moment of a step at which a second act began. */
type Moment = 'before the lock' | 'in the transaction' | 'after the commit' | 'once it acted' | 'after the step'

// The crossings below rest on this one. The step's first statement stands for its lock, which SQLite takes as the
// transaction begins. The step starts a run, whose runner is called on the stack of what the process does after the
// commit, so a run started says that the process has acted.
test('a crossing reaches a step before its lock, in its transaction, and after its commit before the process acts', () =>
  Effect.runPromise(quietly(Effect.gen(function*() {
    const seen = new Set<Moment>()
    yield* sweep((at) => {
      let moment: Moment = 'before the lock'
      const probe = (point: Point) => Effect.sync(() => void (point === 'AfterCommit' && (moment = 'after the commit')))
      const marking: Statement.Transformer = (statement) =>
        Effect.sync(() => (moment === 'before the lock' && (moment = 'in the transaction'), statement))
      return Effect.scoped(Effect.gen(function*() {
        const w = yield* world({ probe })
        const before = w.started.length
        moment = 'before the lock'
        const one = w.send(w.handle, start('d', 'one')).pipe(
          Effect.provideService(Statement.CurrentTransformer, marking),
          Effect.andThen(Effect.sync(() => (moment = 'after the step'))),
        )
        const other = Effect.sync(() =>
          seen.add(moment === 'after the commit' && w.started.length > before ? 'once it acted' : moment)
        )
        return yield* crossed(one, other, at)
      })).pipe(Effect.provide([clientOf('sqlite'), TestClock.layer()]))
    })
    expect([...seen].sort()).toEqual(
      ['after the commit', 'after the step', 'before the lock', 'in the transaction', 'once it acted'],
    )
  }))), 60_000)

const callers: Readonly<Record<string, (w: World) => Effect.Effect<unknown, unknown, Scope.Scope>>> = {
  'the retry of the first call': (w) => w.send(w.handle, stop('d', 'one')),
  'a message under the first call’s request id': (w) => w.send(w.handle, start('t', 'reused'), 'one'),
  'a message that starts the run the first call drops': (w) => w.send(w.handle, start('d', 'again')),
  'a retry of the creation': (w) => w.handle.create(id, { requestId: 'creation' }),
  'a resumption': (w) => w.handle.resume(id),
  'the calls that step nothing': (w) =>
    Effect.all([
      w.handle.read(id),
      w.handle.inspect(id),
      w.handle.query({ where: [], limit: 10 }),
      w.handle.suspended,
      w.handle.reindex,
      w.handle.sweep,
    ]),
}

// The first call drops the droppable run under `d`, which runs. Each second call finds the process as the first
// leaves it at one of its yields, and the entity then keeps what a history promises.
// Who may act: a transaction, at a step.
// Who may act: a caller, at a step.
for (const [way, joins] of ways) for (const [name, other] of Object.entries(callers)) {
  test(`a caller at each yield of a step: ${name}${way}`, () =>
    swept(crossings({}, (w) =>
      Effect.gen(function*() {
        yield* w.send(w.handle, start('d', 'started'))
        yield* idle
        return { one: w.send(w.handle, stop('d', 'one')), other: other(w), then: w.broken(w.handle) }
      }), false, 'forever', joins)), 60_000)
}

/** A crossing whose first call is a send of `one`, once the messages of `before` are sent and their runs started. */
const stepped = (before: ReadonlyArray<Inbound>, one: Inbound, other: (w: World) => Effect.Effect<unknown, unknown>): Crossing =>
(w) =>
  Effect.gen(function*() {
    for (const message of before) yield* w.send(w.handle, message)
    yield* idle
    return { one: w.send(w.handle, one), other: other(w), then: w.broken(w.handle) }
  })

// The end of a run is a fact of the process, which the step under way reads or not, and the run's fiber then steps
// the end in a transaction of its own. A run that a step drops, and a run that dies, end beside that step.
const operations: Readonly<Record<string, Crossing>> = {
  'the run that the step drops ends': stepped([start('d', 'd')], stop('d', 'one'), (w) => w.answer('d', 'End')),
  'the run that the step drops dies': stepped([start('d', 'd')], stop('d', 'one'), (w) => w.answer('d', 'Die')),
  'a run ends and starts again, and the step starts another': stepped([], start('d', 'one'), (w) => w.answer('b', 'Again')),
  'a run dies, and the step arms a timer': stepped([start('d', 'd')], start('t', 'one'), (w) => w.answer('d', 'Die')),
}
// Who may act: an operation's fiber, at a step.
for (const [way, joins] of ways) for (const [name, crossing] of Object.entries(operations)) {
  test(`an operation’s fiber at each yield of a step: ${name}${way}`, () => swept(crossings({}, crossing, false, 'forever', joins)), 60_000)
}

// The timer under `t` is due 10 milliseconds after the step that armed it. The waker reads what is due from the
// database, so it reads the step under way whole or not at all, and the step pokes it after its commit for a timer
// it armed.
const wakers: Readonly<Record<string, Crossing>> = {
  'a timer comes due, and the step drops it': stepped([start('t', 't')], stop('t', 'one'), () => TestClock.adjust(10)),
  'a timer comes due, and the step starts a run': stepped([start('t', 't')], start('d', 'one'), () => TestClock.adjust(10)),
  'the time passes, and the step arms a timer': stepped([], start('t', 'one'), () => TestClock.adjust(10)),
}
// Who may act: the waker, at a step.
for (const [way, joins] of ways) for (const [name, crossing] of Object.entries(wakers)) {
  test(`the waker at each yield of a step: ${name}${way}`, () => swept(crossings({}, crossing, false, 'forever', joins)), 60_000)
}

/** What is broken once the reading of `stepPast` should have ended with a step past `after`. */
const read = ({ after, reading }: Effect.Success<ReturnType<typeof stepPast>>) => {
  const exit = reading.pollUnsafe()
  if (exit === undefined) return ['the reading still waits']
  const step = Exit.isSuccess(exit) ? exit.value.step : 0
  return step > after ? [] : [`the reading waited past ${after}, and was given ${step}`]
}

/** Armed by a crossing: the next commit is given to the process as failed, which then acts on nothing of it. */
const losing = { now: false }
const lost = (point: Point) =>
  Effect.suspend(() => {
    if (point !== 'AfterCommit' || !losing.now) return Effect.void
    losing.now = false
    return Effect.die('the commit was given as failed')
  })

/** A reading of the entity past the step it has, begun at each yield of a step that changes the projection. */
const begun = (loses: boolean): Crossing => (w) =>
  Effect.gen(function*() {
    const after = (yield* w.handle.read(id))?.step ?? 0
    let waited: Effect.Success<ReturnType<typeof stepPast>> | undefined
    losing.now = loses
    return {
      one: Effect.exit(w.send(w.handle, start('d', 'one'))),
      other: Effect.map(Effect.forkScoped(w.handle.readAfter(id, after)), (reading) => (waited = { after, reading })),
      then: Effect.map(
        w.broken(w.handle),
        (broken) => [...broken, ...(waited === undefined ? ['no reading began'] : read(waited))],
      ),
    }
  })

// The process tells the readings of a step once it has committed. Where the commit is given as failed, the process
// tells none, and the step the waker owes the entity tells them. The clock never moves.
// Who may act: a caller, at a step.
for (const [name, loses] of [['commits', false], ['commits, and its commit is given as failed', true]] as const) {
  test(`a reading that begins at each yield of a step is given what the step leaves: the step ${name}`, () =>
    swept(crossings({ probe: lost }, begun(loses))), 60_000)
}

// The sweep deletes the reply of `brief`, whose time has passed, and no reply a step still reads: the first call's
// retry is given the reply of the first call. The sweep's statement waits for the step's transaction, or runs
// before it.
// Who may act: the sweep, at a step.
test('the sweep at each yield of a step: a reply past its time is deleted, and the step’s reply is kept', () =>
  swept(crossings({ sweep: { millis: 5 } }, (w) =>
    Effect.gen(function*() {
      yield* w.handle.send(id, start('d', 'brief'), { requestId: 'brief' })
      // The sweep runs at 5, where the reply of `brief` is past its time and the step's, stored at 4 or 5, is not.
      yield* TestClock.adjust(4)
      yield* idle
      return {
        one: w.send(w.handle, stop('d', 'one')),
        other: TestClock.adjust(1),
        then: Effect.gen(function*() {
          yield* w.send(w.handle, stop('d', 'one'))
          const broken = yield* w.broken(w.handle)
          const sql = yield* SqlClient.SqlClient
          const kept = yield* Effect.orDie(sql<{ readonly request: string }>`SELECT request FROM effecttea_replies`)
          return kept.some(({ request }) => request.includes('brief')) ? [...broken, 'the sweep kept the reply of brief'] : broken
        }),
      }
    }), false, { millis: 5 })), 60_000)

// A process dies with a droppable run under way and a timer armed. The next process deploys, and the timer comes
// due at each yield of its deploy, so that the waker the deploy started fires beside the deploy's restart of the
// entity. Whichever of the two takes the entity's lock first is the step that the other acts at. The waker yields
// after each step too, so the time may pass between its reading of the clock and its
// sleep, which then ends that much late: the timer has fired once the same time has passed again.
// Who may act: a deploy, at a step.
// Who may act: the waker, at a step.
test('a deploy and its waker at each yield of the deploy: a restart of an entity beside the fire of its timer', () =>
  swept(crossings({}, (w) =>
    Effect.gen(function*() {
      yield* w.send(w.handle, start('d', 'd'))
      yield* w.send(w.handle, start('t', 't'))
      yield* idle
      yield* Scope.close(w.scope, Exit.void)
      const next: Array<Handle<T>> = []
      return {
        one: Effect.map(w.process(), ({ handle }) => next.push(handle)),
        other: TestClock.adjust(10),
        then: Effect.andThen(TestClock.adjust(10), Effect.suspend(() => w.broken(next[0]!))),
      }
    }))), 120_000)

// A deploy of a second program changes what the process holds for every program: its deployments, and the signal
// that a send with no reply waits on. It reads and writes nothing of the entity that the step holds.
// Who may act: a deploy, at a step.
test('a deploy at each yield of a step: a second program is deployed, and both programs are served', () =>
  swept(crossings({}, (w) =>
    Effect.gen(function*() {
      const second: Array<Handle<T>> = []
      const deploy = w.runtime.deploy({ ...toy(first, () => Effect.never), name: 'Second' }, { keep: 'forever' })
      return {
        one: w.send(w.handle, start('d', 'one')),
        other: Effect.map(Effect.provideService(deploy, Scope.Scope, w.scope), (handle) => second.push(handle)),
        then: Effect.gen(function*() {
          const created = yield* second[0]!.create('f', { requestId: 'creation' })
          const broken = yield* w.broken(w.handle)
          return created._tag === 'Created' ? broken : [...broken, `the second program answered ${created._tag}`]
        }),
      }
    }))), 60_000)

// The closing of the scope stops the process as a crash does, wherever the step is. The step's caller is no fiber
// of the runtime, so a step under way ends, and the next process runs what the step stored and answers its retry. A
// call that has not begun its step is refused, and its retry is applied by the next process.
const closings: Readonly<Record<string, readonly [ReadonlyArray<Inbound>, Inbound]>> = {
  'the step starts a run': [[], start('d', 'one')],
  'the step drops a run': [[start('d', 'd')], stop('d', 'one')],
  'the step arms a timer': [[], start('t', 'one')],
}
// Who may act: the closing of the scope, at a step.
for (const [way, joins] of ways) for (const [name, [before, one]] of Object.entries(closings)) {
  test(`the closing of the scope at each yield of a step: ${name}${way}`, () =>
    swept(crossings({}, (w) =>
      Effect.gen(function*() {
        for (const message of before) yield* w.send(w.handle, message)
        yield* idle
        return {
          one: Effect.catchDefect(w.send(w.handle, one), (died) =>
            died instanceof InvariantDefect && died.reason.startsWith('the runtime has closed, and')
              ? Effect.void
              : Effect.die(died)),
          other: Scope.close(w.scope, Exit.void),
          then: Effect.gen(function*() {
            const next = yield* w.process()
            yield* w.send(next.handle, one)
            return yield* w.broken(next.handle, true)
          }),
        }
      }), false, 'forever', joins)), 120_000)
}

/** Whether `exit` is the failure of a call in a process that a newer launch replaced. */
const refused = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) return false
  const failed = Cause.squash(exit.cause)
  return failed instanceof Unavailable && failed.cause instanceof Replaced
}

// A newer launch holds none of the older process's facts, wherever the older one's step is. The step has committed
// before the launch, and the deploy of the newer process reads what it stored as a crash left it, or the step is
// refused, and its retry is applied by the newer process. The older process then stops at its next step.
const launches: Readonly<
  Record<string, (w: World, newer: Handle<T>) => Effect.Effect<unknown, unknown, Scope.Scope | SqlClient.SqlClient>>
> = {
  'alone': () => Effect.void,
  'and a message to the newer process': (w, newer) => w.send(newer, start('t', 'other')),
  'and the retry of the first call to the newer process': (w, newer) => w.send(newer, stop('d', 'one')),
  'and a timer that comes due': () => TestClock.adjust(10),
}
// Who may act: a newer launch, at a step.
for (const [way, joins] of ways) for (const [name, other] of Object.entries(launches)) {
  test(`a newer launch at each yield of a step: ${name}${way}`, () =>
    swept(crossings({}, (w) =>
      Effect.gen(function*() {
        yield* w.send(w.handle, start('d', 'd'))
        yield* w.send(w.handle, start('t', 't'))
        yield* idle
        const newer: Array<Handle<T>> = []
        return {
          one: Effect.flatMap(Effect.exit(w.send(w.handle, stop('d', 'one'))), (exit): Effect.Effect<unknown, unknown> =>
            refused(exit) ? Effect.void : exit),
          other: Effect.flatMap(w.process(), (next) => {
            newer.push(next.handle)
            return other(w, next.handle)
          }),
          then: Effect.gen(function*() {
            const next = newer[0]!
            yield* w.send(next, stop('d', 'one'))
            // The older process's next step is refused, which stops the runs it still holds.
            const later = yield* Effect.exit(w.handle.send(id, { _tag: 'Refuse', nonce: 'older' }, { requestId: 'older' }))
            const broken = yield* w.broken(next, true)
            return refused(later) ? broken : [...broken, 'the older process was served after a newer launch']
          }),
        }
      }), false, 'forever', joins)), 120_000)
}

// The other direction: the step is one of a fiber of the runtime, which yields after each step, and the second act
// runs whole at each of its yields. The first call wakes the fiber, and ends once a step of the entity is past the
// one it read, so the crossing reaches each moment of the step of an operation's end, and of a fire.
const fibers: Readonly<Record<string, readonly [ReadonlyArray<Inbound>, (w: World) => Effect.Effect<unknown, unknown>, Inbound]>> = {
  'the end of a run, and a call drops another run': [[start('d', 'd')], (w) => w.answer('b', 'End'), stop('d', 'other')],
  'the end of a run, and a call drops that run': [[start('d', 'd')], (w) => w.answer('d', 'End'), stop('d', 'other')],
  'the end of a run that starts again, and a call arms a timer': [[], (w) => w.answer('b', 'Again'), start('t', 'other')],
  'the fire of a timer, and a call drops the timer': [[start('t', 't')], () => TestClock.adjust(10), stop('t', 'other')],
  'the fire of a timer, and a call starts a run': [[start('t', 't')], () => TestClock.adjust(10), start('d', 'other')],
}
// Who may act: a caller, at a step.
for (const [way, joins] of ways) for (const [name, [before, wake, other]] of Object.entries(fibers)) {
  test(`a caller at each yield of a step of a fiber of the runtime: ${name}${way}`, () =>
    swept(crossings({}, (w) =>
      Effect.gen(function*() {
        for (const message of before) yield* w.send(w.handle, message)
        yield* idle
        const { reading } = yield* stepPast(w)
        return {
          one: Effect.andThen(wake(w), Fiber.await(reading)),
          other: w.send(w.handle, other),
          then: w.broken(w.handle),
        }
      }), true, 'forever', joins)), 60_000)
}

// The closing waits for a fiber of the runtime that is past its commit, and interrupts one that is not. The next
// process reads what the fiber stored, as after a crash.
// Who may act: the closing of the scope, at a step.
test('the closing of the scope at each yield of a step of an operation’s fiber: the next process reads what it stored', () =>
  swept(crossings({}, (w) =>
    Effect.gen(function*() {
      yield* w.send(w.handle, start('d', 'd'))
      const { reading } = yield* stepPast(w)
      return {
        one: Effect.andThen(w.answer('b', 'Again'), Fiber.await(reading)),
        other: Scope.close(w.scope, Exit.void),
        then: Effect.gen(function*() {
          const next = yield* w.process()
          return yield* w.broken(next.handle, true)
        }),
      }
    }), true)), 120_000)

