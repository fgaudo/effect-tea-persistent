/**
 * What `settled` and a deploy wait for: a fact of the process that changes beside their check, or as the waker's round
 * ends, a process that closes, and a transaction of the caller's. The tests run on SQLite and on the host's clock.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Clock from 'effect/Clock'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import * as Scheduler from 'effect/Scheduler'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, Statement } from 'effect/sql'
import { Entities, InvariantDefect, noWork, operation, program, timer } from './program.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { desk, World } from './runtime.test_desk.ts'
import { dropped, unquiet, within } from './runtime.test_shared.ts'
import * as Process from './process.ts'
import { launch, launchProbed, type Point } from './runtime.ts'
import { createTables } from './storage.ts'
import { client } from './storage.test_databases.ts'

const keep = 'forever' as const

/** A timer due at the time of the flags, whose message starts an operation. */
const relay = (runner: Effect.Effect<void>) =>
  program({
    state: Schema.Struct({ at: Schema.Int, stage: Schema.Literals(['armed', 'running', 'done']) }),
    flags: Schema.Struct({ at: Schema.Int }),
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedUnion({ Rang: {}, Ran: {} }),
    operation: Schema.TaggedStruct('Run', {}),
    projection: Schema.String,
  })({
    name: 'Relay',
    keys: ['alarm', 'run'],
    init: ({ at }) => ({ at, stage: 'armed' as const }),
    update: (message) => (state) =>
      message._tag === 'Touch' ? state : { ...state, stage: message._tag === 'Rang' ? 'running' as const : 'done' as const },
    work: ({ at, stage }) =>
      stage === 'armed'
        ? { alarm: timer(DateTime.makeUnsafe(at), { _tag: 'Rang' } as const) }
        : stage === 'running'
        ? { run: { _tag: 'Run' } as const }
        : {},
    operations: { Run: operation(() => Effect.as(runner, { _tag: 'Ran' } as const)) },
    project: ({ stage }) => stage,
  })

// The timer is due before `settled` begins, so no moment of the call finds the process with nothing due and nothing
// running. `settled` looks at the operations before the fire, and at the timers after it.
test('settled waits for the operation that a due timer starts while settled reads what is due', () =>
  unquiet(Effect.gen(function*() {
    const blocked = yield* Deferred.make<void>()
    const go = yield* Deferred.make<void>()
    const running = yield* Deferred.make<void>()
    let armed = false
    const holding: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        if (!armed || !statement.compile()[0].includes('due <=')) return Effect.succeed(statement)
        armed = false
        return Effect.as(Effect.andThen(Deferred.succeed(blocked, undefined), Deferred.await(go)), statement)
      })
    const runtime = yield* launch({ sweep: 'none' })
    const runner = Effect.andThen(Deferred.succeed(running, undefined), Effect.sleep(100))
    const relays = yield* runtime.deploy(relay(runner), { keep }).pipe(
      Effect.provideService(Statement.CurrentTransformer, holding),
    )
    yield* Effect.sleep(20)
    armed = true
    yield* relays.create('r', { requestId: 'create', flags: { at: 0 } })
    yield* Deferred.await(blocked)
    let first = true
    const firing: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        if (!first) return Effect.succeed(statement)
        first = false
        return Effect.as(Effect.andThen(Deferred.succeed(go, undefined), Deferred.await(running)), statement)
      })
    yield* runtime.settled.pipe(Effect.provideService(Statement.CurrentTransformer, firing))
    expect((yield* relays.read('r'))?.projection).toBe('done')
  })))

// The step that moves the timer changes no fact that `settled` waits on, and neither does the round, which finds nothing
// to fire. So the end of the round alone tells `settled` to look again.
test('settled ends where a caller’s step moves the due timer to a later time before the waker fires it', () =>
  unquiet(Effect.gen(function*() {
    const [blocked, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    let armed = false
    const holding: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        if (!armed || !statement.compile()[0].includes('due <=')) return Effect.succeed(statement)
        armed = false
        return Effect.as(Effect.andThen(Deferred.succeed(blocked, undefined), Deferred.await(go)), statement)
      })
    const runtime = yield* launch({ sweep: 'none' })
    const desks = yield* runtime.deploy(desk, { keep }).pipe(
      Effect.provideService(Statement.CurrentTransformer, holding),
      Effect.provideService(World, { act: () => Effect.void }),
    )
    yield* desks.create('d', { requestId: 'c' })
    yield* Effect.sleep(20)
    armed = true
    yield* desks.send('d', { _tag: 'AlarmSet', at: DateTime.makeUnsafe(0) }, { requestId: 'due' })
    yield* Deferred.await(blocked)
    const settled = yield* Effect.forkChild(runtime.settled)
    yield* Effect.sleep(50)
    expect(settled.pollUnsafe()).toBeUndefined()
    const later = DateTime.add(yield* DateTime.now, { hours: 1 })
    yield* desks.send('d', { _tag: 'AlarmSet', at: later }, { requestId: 'later' })
    yield* Deferred.succeed(go, undefined)
    expect(yield* within(2_000, Effect.as(Fiber.join(settled), 'settled'))).toBe('settled')
    expect((yield* desks.read('d'))?.projection.rang).toBe(0)
  })))

/**
 * `real`, whose fiber hears of a commit once `answer` ends. The commit is visible to every other fiber before that, as
 * on a pool, where the answer to a `COMMIT` and to a reading come on two connections.
 */
const slowAnswers = (real: SqlClient.SqlClient, answer: Effect.Effect<void>): SqlClient.SqlClient =>
  new Proxy(real, {
    get: (target, property) =>
      property === 'withTransaction'
        ? <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.tap(real.withTransaction(effect), answer)
        : Reflect.get(target, property),
  })

// `settled` waits from the start. The operation of `a` ends while the waker waits for the answer to the commit that
// fired the timer of `b`. `settled` looks then: no run is held, no timer is due any more, and nothing is owed.
// The timer of `b` and the answer leave the host time to be slow, so that the look falls between the two.
test('settled waits for the run that a fire has stored, where the process has not heard of the commit', () =>
  unquiet(Effect.gen(function*() {
    const ends = yield* Deferred.make<void>()
    let slow = false
    const answer = Effect.suspend(() => {
      if (!slow) return Effect.void
      slow = false
      return Effect.andThen(Deferred.succeed(ends, undefined), Effect.sleep(200))
    })
    const sql = slowAnswers(yield* SqlClient.SqlClient, answer)
    const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), SqlClient.SqlClient, sql)
    let runs = 0
    const runner = Effect.suspend(() => runs++ === 0 ? Deferred.await(ends) : Effect.sleep(50))
    const relays = yield* runtime.deploy(relay(runner), { keep })
    const now = Date.now()
    yield* relays.create('a', { requestId: 'create', flags: { at: now } })
    yield* relays.create('b', { requestId: 'create', flags: { at: now + 400 } })
    while ((yield* relays.read('a'))?.projection === 'armed') yield* Effect.sleep(1)
    slow = true
    yield* runtime.settled
    expect([(yield* relays.read('a'))?.projection, (yield* relays.read('b'))?.projection]).toEqual(['done', 'done'])
  })))

// The same gap where a test reads what the fire left, and then calls `settled`.
test('settled called once a reading shows what a fire left waits for the run the fire stored', () =>
  unquiet(Effect.gen(function*() {
    let slow = false
    const sql = slowAnswers(yield* SqlClient.SqlClient, Effect.suspend(() => slow ? Effect.sleep(20) : Effect.void))
    const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), SqlClient.SqlClient, sql)
    const relays = yield* runtime.deploy(relay(Effect.sleep(50)), { keep })
    yield* relays.create('r', { requestId: 'create', flags: { at: Date.now() + 20 } })
    slow = true
    while ((yield* relays.read('r'))?.projection === 'armed') yield* Effect.sleep(1)
    yield* runtime.settled
    expect((yield* relays.read('r'))?.projection).toBe('done')
  })))

/**
 * A clock whose reading waits for `go` once, at the third reading after `failed` is set, and tells `reached` there. The
 * waker reads its clock for the retry of the step that failed, then for the timers due, and then as it decides how long
 * it sleeps. A wait there stands for a yield of the waker's fiber, which any budget of its scheduler may bring.
 */
const holdingTheWaker = Effect.gen(function*() {
  const real = yield* Clock.Clock
  const reached = yield* Deferred.make<void>()
  const go = yield* Deferred.make<void>()
  const at = { failed: false, readings: 0 }
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe(),
    currentTimeMillis: Effect.suspend(() =>
      at.failed && ++at.readings === 3
        ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Deferred.await(go)), Effect.andThen(real.currentTimeMillis))
        : real.currentTimeMillis
    ),
    currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
    currentTimeNanos: real.currentTimeNanos,
    monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
    monotonicTimeNanos: real.monotonicTimeNanos,
    sleep: (duration) => real.sleep(duration),
  }
  return { clock, reached, go, at }
})

// The waker finds no step owed after the caller's step, and sleeps for ever, so that step alone can tell `settled`.
test('settled ends where a caller’s step takes the step owed as the waker’s round ends', () =>
  unquiet(Effect.gen(function*() {
    const waker = yield* holdingTheWaker
    const plan: Array<Point> = []
    const runtime = yield* launchProbed({
      sweep: 'none',
      probe: (point) =>
        Effect.suspend(() => {
          if (plan[0] !== point) return Effect.void
          plan.shift()
          if (point === 'BeforeCommit') waker.at.failed = true
          return Effect.die(dropped())
        }),
    })
    const counters = yield* runtime.deploy(counter(() => Effect.succeed(counted)), { keep }).pipe(
      Effect.provideService(Clock.Clock, waker.clock),
    )
    yield* counters.create('c', { requestId: 'create' })
    yield* Effect.sleep(20)
    // The caller's commit is given as failed, and then the step the waker owes fails before its commit.
    plan.push('AfterCommit', 'BeforeCommit')
    yield* Effect.exit(counters.send('c', { _tag: 'Touch' }, { requestId: 'one' }))
    const settling = yield* Effect.forkChild(runtime.settled)
    yield* Deferred.await(waker.reached)
    yield* Effect.sleep(20)
    yield* counters.send('c', { _tag: 'Touch' }, { requestId: 'two' })
    yield* Deferred.succeed(waker.go, undefined)
    expect(Option.isSome(yield* Effect.timeoutOption(Fiber.join(settling), 500))).toBe(true)
  })))

// The step that takes the restart is that of a message of another program's operation, since the deploy has given no
// handle yet. The operation runs on after it, since an operation that ends tells the deploy to look again.
test('a deploy ends where an operation’s message takes the restart it owes as the waker’s round ends', () =>
  unquiet(Effect.gen(function*() {
    const target = counter(() => Effect.never, 1, 'Target')
    const before = yield* Scope.make()
    const old = yield* Effect.flatMap(launch(), (runtime) => runtime.deploy(target, { keep })).pipe(
      Effect.provideService(Scope.Scope, before),
    )
    yield* old.create('t', { requestId: 'create' })
    yield* old.send('t', { _tag: 'Go' }, { requestId: 'go' })
    yield* Scope.close(before, Exit.void)
    const waker = yield* holdingTheWaker
    const runtime = yield* launchProbed({
      sweep: 'none',
      probe: (point, entity) =>
        Effect.suspend(() => {
          if (waker.at.failed || point !== 'BeforeCommit' || entity.name !== 'Target') return Effect.void
          waker.at.failed = true
          return Effect.die(dropped())
        }),
    })
    const send = yield* Deferred.make<void>()
    const sent = yield* Deferred.make<void>()
    const senders = yield* runtime.deploy(
      counter(() =>
        Effect.gen(function*() {
          yield* Deferred.await(send)
          yield* (yield* Entities).send(target, 't', { _tag: 'Touch' }, 'touch')
          yield* Deferred.succeed(sent, undefined)
          return yield* Effect.never
        }), 1, 'Sender'),
      { keep },
    )
    yield* senders.create('s', { requestId: 'create' })
    yield* senders.send('s', { _tag: 'Go' }, { requestId: 'go' })
    const deploying = yield* Effect.forkChild(
      runtime.deploy(target, { keep }).pipe(Effect.provideService(Clock.Clock, waker.clock)),
    )
    yield* Deferred.await(waker.reached)
    yield* Effect.sleep(20)
    yield* Deferred.succeed(send, undefined)
    yield* Deferred.await(sent)
    yield* Deferred.succeed(waker.go, undefined)
    expect(Option.isSome(yield* Effect.timeoutOption(Fiber.join(deploying), 500))).toBe(true)
  })))

// The closing interrupts the run and keeps it in what the process holds, and nothing tells `settled` to look again.
test('settled ends once the scope has closed over an operation, whether it was called before or after', () =>
  unquiet(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const counters = yield* runtime.deploy(counter(() => Effect.never), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    const before = yield* Effect.forkChild(Effect.as(runtime.settled, 'ended'))
    yield* Effect.sleep(20)
    yield* Scope.close(scope, Exit.void)
    const after = yield* within(200, Effect.as(runtime.settled, 'ended'))
    expect([yield* within(200, Fiber.join(before)), after]).toEqual(['ended', 'ended'])
  })))

// The transaction holds the one connection, which the step that ends the operation needs.
test('settled within a transaction of the client is refused, as every call that waits', () =>
  unquiet(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch()
    const counters = yield* runtime.deploy(counter(() => Effect.as(Effect.sleep(20), counted)), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    const exit = yield* within(300, Effect.exit(sql.withTransaction(runtime.settled)))
    expect(exit !== undefined && Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(InvariantDefect)
  })))

// Each look of `settled` has a caller's step commit beside it. The step changes what is stored, and no fact of the
// process.
test('settled ends though a caller’s step that starts nothing commits beside each of its looks', () =>
  unquiet(Effect.gen(function*() {
    const runtime = yield* launch({ sweep: 'none' })
    const counters = yield* runtime.deploy(counter(() => Effect.never), { keep })
    yield* counters.create('c', { requestId: 'create' })
    let looks = 0
    const beside: Statement.Transformer = (statement) =>
      Effect.suspend(() =>
        statement.compile()[0].includes('due <=')
          ? Effect.as(Effect.orDie(counters.send('c', { _tag: 'Touch' }, { requestId: `${looks++}` })), statement).pipe(
            Effect.provideService(Statement.CurrentTransformer, Effect.succeed),
          )
          : Effect.succeed(statement)
      )
    const settling = Effect.provideService(Effect.as(runtime.settled, 'ended'), Statement.CurrentTransformer, beside)
    expect([yield* within(500, settling), looks]).toEqual(['ended', 1])
  })))

// The scheduler of the send holds its fiber as the step's act leaves the run to start, so before the act's signal. The
// look of `settled` found nothing running before that act, and finds nothing due after it.
test('settled waits for a run that a step started beside its look, before the step has told its signals', () =>
  unquiet(Effect.gen(function*() {
    const started = yield* Deferred.make<void>()
    const waiting: Array<() => void> = []
    let holding = false
    const real = new Scheduler.MixedScheduler()
    const gate: Scheduler.Scheduler = {
      executionMode: 'async',
      shouldYield: (fiber) => holding || real.shouldYield(fiber),
      makeDispatcher: () => {
        const dispatcher = real.makeDispatcher()
        return {
          scheduleTask: (task, priority) => holding ? void waiting.push(task) : dispatcher.scheduleTask(task, priority),
          flush: () => dispatcher.flush(),
        }
      },
    }
    yield* createTables([])
    const process = yield* Process.make({
      sql: yield* SqlClient.SqlClient,
      now: DateTime.now,
      retry: 1,
      probe: () => Effect.void,
      perform: () => {
        holding = true
        Deferred.doneUnsafe(started, Effect.void)
      },
      stepped: () => Effect.void,
      passed: () => {},
      failed: () => Effect.void,
      stop: () => {},
    })
    const deployment = yield* Process.deployed(process, counter(() => Effect.never), false)
    yield* Process.owing(process, deployment)
    const counters = Process.handleOf(process, deployment, undefined)
    yield* counters.create('c', { requestId: 'create' })
    let first = true
    const beside: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        if (!first) return Effect.succeed(statement)
        first = false
        const going = counters.send('c', { _tag: 'Go' }, { requestId: 'go' }).pipe(
          Effect.provideService(Statement.CurrentTransformer, Effect.succeed),
          Effect.provideService(Scheduler.Scheduler, gate),
        )
        return Effect.as(Effect.andThen(Effect.forkDetach(going), Deferred.await(started)), statement)
      })
    const settling = Effect.provideService(Effect.as(Process.settled(process), 'ended'), Statement.CurrentTransformer, beside)
    expect([yield* within(100, settling), waiting.length]).toEqual([undefined, 1])
    holding = false
    for (const task of waiting) task()
  })))

/**
 * `Go` starts `First`, whose end arms a timer due at once, which starts `Second`, which never ends. So the entity is at
 * rest at no moment after `Go`.
 */
const chained = program({
  state: Schema.Struct({ at: Schema.Literals(['idle', 'first', 'wait', 'second']), due: Schema.DateTimeUtcFromMillis }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Go', {}),
  internal: Schema.TaggedUnion({ Did: {}, Rang: {} }),
  operation: Schema.TaggedUnion({ First: {}, Second: {} }),
  projection: Schema.String,
})({
  name: 'Chained',
  keys: ['op', 'bell'],
  init: (_, { at }) => ({ at: 'idle' as const, due: at }),
  update: (message, { at }) => (state) =>
    message._tag === 'Go' ? { at: 'first' as const, due: at }
    : message._tag === 'Did' ? { at: 'wait' as const, due: at }
    : { ...state, at: 'second' as const },
  work: ({ at, due }) =>
    at === 'first' ? { op: { _tag: 'First' } as const }
    : at === 'wait' ? { bell: timer(due, { _tag: 'Rang' } as const) }
    : at === 'second' ? { op: { _tag: 'Second' } as const }
    : noWork,
  operations: {
    First: operation(() => Effect.succeed({ _tag: 'Did' } as const)),
    Second: operation(() => Effect.never as Effect.Effect<{ readonly _tag: 'Did' }>),
  },
  project: ({ at }) => at,
})

test('settled does not end while a chain of work goes on, beside a slow act of another entity', () =>
  unquiet(Effect.gen(function*() {
    const gate = { a1: yield* Deferred.make<void>(), a3: yield* Deferred.make<void>(), b: yield* Deferred.make<void>() }
    const hit = { a1: yield* Deferred.make<void>(), a3: yield* Deferred.make<void>(), b: yield* Deferred.make<void>() }
    let armed = false
    let commits = 0
    const hold = (which: 'a1' | 'a3' | 'b') =>
      Effect.andThen(Deferred.succeed(hit[which], undefined), Deferred.await(gate[which]))
    const runtime = yield* launchProbed({
      probe: (point, entity) =>
        Effect.suspend(() => {
          if (!armed || point !== 'AfterCommit') return Effect.void
          if (entity.id === 'b') return hold('b')
          commits++
          return commits === 1 ? hold('a1') : commits === 3 ? hold('a3') : Effect.void
        }),
    })
    const chains = yield* runtime.deploy(chained, { keep })
    yield* chains.create('a', { requestId: 'c' })
    yield* chains.create('b', { requestId: 'c' })
    yield* runtime.settled
    armed = true
    // The step of `a` has committed its first operation, and the process has not acted on it.
    const go = yield* Effect.forkChild(chains.send('a', { _tag: 'Go' }, { requestId: 'go' }))
    yield* Deferred.await(hit.a1)
    // `b` steps nothing: a request it was answered already. Its act is slow.
    const slow = yield* Effect.forkChild(chains.create('b', { requestId: 'c' }))
    yield* Deferred.await(hit.b)
    const settling = yield* Effect.forkChild(runtime.settled)
    yield* Effect.sleep(20)
    yield* Deferred.succeed(gate.a1, undefined)
    // The operation ran, its end armed the timer, and the timer's step has committed the second operation.
    yield* Deferred.await(hit.a3)
    yield* Deferred.succeed(gate.b, undefined)
    yield* Fiber.join(slow)
    yield* Effect.sleep(50)
    const ended = settling.pollUnsafe() !== undefined
    const read = yield* chains.read('a')
    yield* Deferred.succeed(gate.a3, undefined)
    yield* Fiber.join(go)
    expect({ ended, state: read?.projection }).toEqual({ ended: false, state: 'second' })
  })))
