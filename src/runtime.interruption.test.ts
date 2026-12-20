/**
 * A caller that gives up, swept. Each test interrupts a call of `send`, `create` or `deploy` before it begins, and
 * then at each of its yields in turn, until the call ends before the interruption. The call yields after each step
 * of Effect, so the interruption reaches it wherever a budget's yield or a database's wait could. The tests run on
 * SQLite alone, which answers with no wait, so that the yields of a call are the same at each attempt.
 *
 * Two more tests cross two calls instead: the second call runs whole at each yield of the first, or beside it step
 * by step, so that it finds the process as the first leaves it between any two of its steps.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Scheduler from 'effect/Scheduler'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { first, type Operation, toy } from './machine.test_histories.ts'
import { InvariantDefect } from './program.ts'
import { launch } from './runtime.ts'
import { clientOf, quiet, quietly } from './runtime.test_shared.ts'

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

test('a send whose caller gives up anywhere applies its message once, by the end of its retry', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const runs: Array<Operation> = []
    const runtime = yield* launch()
    const handle = yield* runtime.deploy(toy(first, recording(runs)))
    const swept = yield* sweep((at) =>
      Effect.gen(function*() {
        const id = `e${at}`
        const message = { _tag: 'Start', key: 'd', nonce: `n${at}` } as const
        const request = { requestId: `r${at}`, keep: 'forever' } as const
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

test('a creation whose caller gives up anywhere creates the entity once, by the end of its retry', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const runs: Array<Operation> = []
    const runtime = yield* launch()
    const handle = yield* runtime.deploy(toy(first, recording(runs)))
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
test('a deploy whose caller gives up anywhere leaves the program deployed whole, or not at all', () =>
  Effect.runPromise(quietly(Effect.gen(function*() {
    const swept = yield* sweep((at) =>
      Effect.provide(
        Effect.gen(function*() {
          const sql = yield* SqlClient.SqlClient
          const crashed = yield* Scope.make()
          const deployed = yield* Effect.provideService(
            Effect.flatMap(launch(), (runtime) => runtime.deploy(toy(first, () => Effect.never))),
            Scope.Scope,
            crashed,
          )
          yield* deployed.create('e', { requestId: 'c' })
          yield* deployed.send('e', { _tag: 'Start', key: 'd', nonce: 'd' }, { requestId: 'd', keep: 'forever' })
          yield* deployed.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't', keep: 'forever' })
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
          const reached = yield* interrupted(Effect.provideService(runtime.deploy(program), Scope.Scope, scope), at)
          yield* quiet
          const again = yield* Effect.exit(Effect.provideService(runtime.deploy(program), Scope.Scope, scope))
          // A process deploys a name once, so the deploy after a whole one is refused, whichever deploy that was.
          const last = Exit.isSuccess(again)
            ? yield* Effect.exit(Effect.provideService(runtime.deploy(program), Scope.Scope, scope))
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

// Bug 130. The step that starts the droppable run under `d` commits, and the step that drops the run runs whole
// between two steps of what follows that commit. Where it falls between the check that the run is still held and
// the record of its fiber, it finds no fiber to interrupt, and the run goes on.
test.failing('a step that drops a droppable run at any yield of the step that starts it leaves no run of it', () =>
  run(Effect.scoped(Effect.gen(function*() {
    let running = 0
    const runtime = yield* launch()
    const handle = yield* runtime.deploy(toy(first, (ran) =>
      ran.key !== 'd' ? Effect.never : Effect.suspend(() => {
        running++
        return Effect.onInterrupt(Effect.never, () => Effect.sync(() => running--))
      })))
    const keep = 'forever' as const
    const swept = yield* sweep((at) =>
      Effect.gen(function*() {
        const id = `e${at}`
        yield* handle.create(id, { requestId: 'c' })
        yield* quiet
        const reached = yield* crossed(
          handle.send(id, { _tag: 'Start', key: 'd', nonce: 'start' }, { requestId: 'start', keep }),
          handle.send(id, { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop', keep }),
          at,
        )
        yield* quiet
        // A stop that was stepped before the start left the run under way, and a last stop drops it.
        yield* handle.send(id, { _tag: 'Stop', key: 'd', nonce: 'last' }, { requestId: 'last', keep })
        yield* quiet
        expect(running).toBe(0)
        return reached
      })
    )
    expect(swept).toBeGreaterThan(1)
  }))), 60_000)

// Bug 131. Each deploy checks that the name is not deployed, reads the database, and only then registers the
// deployment, so two deploys that yield after each step both pass the check.
test.failing('two deploys of one name at once deploy the program once, and the other is refused', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch()
    const program = toy(first, () => Effect.never)
    const deploying = Effect.exit(Effect.provideService(runtime.deploy(program), Scheduler.MaxOpsBeforeYield, 1))
    const one = yield* Effect.forkChild(deploying)
    const other = yield* Effect.forkChild(deploying)
    const exits = [yield* Fiber.join(one), yield* Fiber.join(other)]
    expect(exits.filter(Exit.isSuccess).length).toBe(1)
    const refused = exits.find(Exit.isFailure)
    const defect = refused === undefined ? null : Cause.squash(refused.cause)
    expect(defect instanceof InvariantDefect && defect.reason).toBe(`the program 'Histories' is deployed already`)
  }))), 60_000)
