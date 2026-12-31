/**
 * Rules of `runtime.ts` that the histories of one process do not reach: an entity
 * that suspends between the waker's reading and its fire, what a caller or a launcher gives that the runtime
 * refuses, the readings and the sweep, which step nothing, and what each call of the handle stores and answers. Each
 * test runs on SQLite and on PostgreSQL.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Clock from 'effect/Clock'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Option from 'effect/Option'
import * as Schedule from 'effect/Schedule'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError, Statement } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { digestOf } from './machine.ts'
import { first, type Operation, type Runner, type T, toy } from './machine.test_histories.ts'
import {
  type Address,
  defect as dies,
  Id,
  idempotencyKey,
  index,
  InvariantDefect,
  isTimer,
  type Json,
  noWork,
  operation,
  program,
  type Program,
  reject,
  RequestId,
  rejectWith,
  type RunnerMeta,
  timer,
  type Types,
  type TypesOf,
} from './program.ts'
import { type Handle, type Keep, launch, launchProbed, type Point } from './runtime.ts'
import { batch, createTables, dialectOf } from './storage.ts'
import { onEach } from './storage.test_databases.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { databaseId } from './runtime.test_desk.ts'
import { clientOf, dialects, failure, onHostClock, onTestClock, quiet, quietBeside, quietly } from './runtime.test_shared.ts'

/**
 * A process on the client: its runtime with the toy deployed under `keep`, the runs its runner was given, and how it
 * dies.
 */
const processKeeping = (keep: Keep) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runs: Array<Operation> = []
    // Each run waits for ever, so that it runs until its process dies.
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const handle: Handle<T> = yield* runtime.deploy(
      toy(first, (run) => Effect.andThen(Effect.sync(() => runs.push(run)), Effect.never)),
      { keep },
    ).pipe(Effect.provideService(Scope.Scope, scope))
    return { handle, runs, die: Scope.close(scope, Exit.void) }
  })

/** A runner that records each run, which never ends. */
const recorded = (runs: Array<Operation>): Runner => (run) => Effect.andThen(Effect.sync(() => runs.push(run)), Effect.never)

/** Such a process, which keeps every reply. */
const processOn = processKeeping('forever')

// Bug 113 of docs/bugs.md. On a server the waker's reading of what is due waits on the network, and the test moves
// the clock while it waits. A waker that slept from the time it read before that reading would sleep past the timer,
// for ever under `TestClock`. Each round races the two, and SQLite and PGlite, which answer within microtasks, pass.
test('fires a timer whose time passes while the waker reads what is due', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      for (let round = 0; round < 20; round++) {
        const { handle, die } = yield* processOn
        const id = `e${round}`
        yield* handle.create(id, { requestId: 'creation' })
        yield* handle.send(id, { _tag: 'Start', key: 't', nonce: 'n' }, { requestId: 'r' })
        yield* TestClock.adjust('60 millis')
        yield* quiet
        const state = yield* handle.read(id)
        expect(state?.projection.seen.some(({ tag }) => tag === 'Rang')).toBe(true)
        yield* die
      }
    }),
    TestClock.layer(),
  )), 60_000)

/** A program whose entity arms a timer at a time long passed, and is `Fired` once the timer fires. */
const late = program({
  state: Schema.TaggedUnion({ Waiting: {}, Fired: {} }),
  flags: Schema.Null,
  inbound: Schema.Never,
  internal: Schema.TaggedStruct('Due', {}),
  projection: Schema.Struct({ status: Schema.Literals(['Waiting', 'Fired']) }),
})({
  name: 'Late',
  keys: ['due'],
  init: () => ({ _tag: 'Waiting' }),
  update: () => () => ({ _tag: 'Fired' }),
  work: (state) => state._tag === 'Waiting' ? { due: timer(DateTime.makeUnsafe(0), { _tag: 'Due' }) } : noWork,
  project: (state) => ({ status: state._tag }),
})

// A timer whose time passed before the step that armed it is due, so the waker fires it with no time passing.
test('fires at once a timer armed at a time that has passed', () =>
  onHostClock(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch()
    const handle = yield* runtime.deploy(late, { keep: 'forever' })
    yield* handle.create('l', { requestId: 'creation' })
    expect(yield* handle.readAfter('l', 1)).toMatchObject({ projection: { status: 'Fired' } })
  }))), 60_000)

// On a pool a step of another entity may commit its timer after the waker's reading of the next time and before the
// waker stores the time it sleeps until. The test runs that step in place of the statement, and runs the statement
// blind to that entity, as a snapshot taken before its commit reads. The timer of `x` was stopped, so the waker
// still holds its time, which is before the new timer of `y`.
test('fires a timer that a step arms while the waker reads what is due', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const scope = yield* Scope.make()
      let handle: Handle<T> | undefined
      const armed = { now: false }
      const blind: Statement.Transformer = (statement, sql) =>
        Effect.gen(function*() {
          const [text, params] = statement.compile()
          if (!armed.now || !text.includes('ORDER BY due LIMIT 1') || handle === undefined) return statement
          armed.now = false
          yield* handle.send('y', { _tag: 'Start', key: 't', nonce: 'n' }, { requestId: 'r' }).pipe(
            Effect.orDie,
            Effect.provideService(Statement.CurrentTransformer, undefined),
          )
          return sql.unsafe(text.replace('WHERE name = ', `WHERE id <> 'y' AND name = `), params)
        })
      const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
      handle = yield* runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' }).pipe(
        Effect.provideService(Scope.Scope, scope),
        Effect.provideService(Statement.CurrentTransformer, blind),
      )
      yield* handle.create('x', { requestId: 'c-x' })
      yield* handle.create('y', { requestId: 'c-y' })
      yield* handle.send('x', { _tag: 'Start', key: 't', nonce: 'start' }, { requestId: 'start' })
      yield* quiet
      yield* handle.send('x', { _tag: 'Stop', key: 't', nonce: 'stop' }, { requestId: 'stop' })
      armed.now = true
      yield* TestClock.adjust('10 millis')
      yield* quiet
      expect(armed.now).toBe(false)
      yield* TestClock.adjust('60 millis')
      yield* quiet
      expect((yield* handle.read('y'))?.projection.seen.some(({ tag }) => tag === 'Rang')).toBe(true)
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

// `due` dies on a failure of the database, and the waker reads again after the retry, as it fires again.
test('a reading of what is due that fails in the database is read again at the retry', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const scope = yield* Scope.make()
      const armed = { now: false }
      const failing: Statement.Transformer = (statement) =>
        Effect.suspend(() => {
          if (!armed.now || !statement.compile()[0].includes('ORDER BY due LIMIT 1')) return Effect.succeed(statement)
          armed.now = false
          return Effect.die(failure)
        })
      const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
      const handle = yield* runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' }).pipe(
        Effect.provideService(Scope.Scope, scope),
        Effect.provideService(Statement.CurrentTransformer, failing),
      )
      yield* handle.create('e', { requestId: 'creation' })
      yield* handle.send('e', { _tag: 'Start', key: 't', nonce: 'n' }, { requestId: 'r' })
      yield* quiet
      armed.now = true
      yield* TestClock.adjust('10 millis')
      yield* quiet
      expect(armed.now).toBe(false)
      yield* TestClock.adjust('60 millis')
      yield* quiet
      expect((yield* handle.read('e'))?.projection.seen.some(({ tag }) => tag === 'Rang')).toBe(true)
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

// A run that ends interrupted, though no step dropped it and its process runs, neither completed nor died.
test('an operation that ends interrupted, which no step dropped, suspends its entity', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const handle = yield* Effect.provideService(
      runtime.deploy(toy(first, (run) => run.key === 'd' ? Effect.interrupt : Effect.never), { keep: 'forever' }),
      Scope.Scope,
      scope,
    )
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'n' }, { requestId: 'r' })
    yield* quiet
    const suspended = yield* handle.suspended
    expect(suspended.map(({ id, on }) => [id, on._tag])).toEqual([['e', 'Operation']])
    // The run under `b` still runs, so nothing records its `Unknown`.
    expect((yield* handle.inspect('e'))?.mailbox).toEqual([])
    yield* Scope.close(scope, Exit.void)
  })))

// The run under `d` dies once, and suspends the entity, while the at-most-once run under `b` runs on. At the
// resumption the process holds no run under `d`, and the activation that starts it again keeps the run under `b`.
test('a resumption keeps the operations still running, and starts again the one that died', () =>
  onHostClock(Effect.gen(function*() {
    const calls: Array<string> = []
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const handle = yield* Effect.provideService(
      runtime.deploy(toy(first, (run) =>
        Effect.suspend(() => {
          calls.push(run.key)
          return run.key === 'd' && calls.filter((key) => key === 'd').length === 1
            ? Effect.die('the run died')
            : Effect.never
        })), { keep: 'forever' }),
      Scope.Scope,
      scope,
    )
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'n' }, { requestId: 'r' })
    yield* quiet
    expect((yield* handle.suspended).map(({ id }) => id)).toEqual(['e'])
    expect(yield* handle.resume('e')).toEqual({ _tag: 'Resumed' })
    yield* quiet
    expect(yield* handle.suspended).toEqual([])
    expect((yield* handle.read('e'))?.projection.seen).toEqual([])
    expect(calls).toEqual(['b', 'd', 'd'])
    yield* Scope.close(scope, Exit.void)
  })))

/**
 * A probe that begins `second.step`, once it is set, between the next commit and what the process does for it. It
 * goes on once every fiber waits, and `second.early` says whether the step had ended by then.
 */
const beside = () => {
  const second: { step?: Effect.Effect<unknown, unknown>; early?: boolean } = {}
  const begun = Deferred.makeUnsafe<Fiber.Fiber<unknown, unknown>>()
  const probe = (point: Point) =>
    Effect.gen(function*() {
      const step = second.step
      if (point !== 'AfterCommit' || step === undefined) return
      delete second.step
      const fiber = yield* Effect.forkDetach(step)
      yield* quiet
      second.early = fiber.pollUnsafe() !== undefined
      yield* Deferred.succeed(begun, fiber)
    })
  /** The answer of the step that waited, once every fiber waits after it. */
  const answer = Effect.flatMap(Deferred.await(begun), Fiber.join).pipe(Effect.ensuring(quiet))
  return { second, probe, answer }
}

// The run under `b` dies, and suspends the entity while the droppable run under `d` runs on. That run dies in turn,
// which stores nothing. An operator resumes the entity after the commit of the transaction that stepped the death,
// while the process still holds the run. The resumption waits until the process has forgotten the run, and starts it
// again.
test('a resumption begun while the process still holds a dead operation waits, and starts the operation again, once', () =>
  onHostClock(Effect.gen(function*() {
    const calls: Array<string> = []
    const killed = { b: yield* Deferred.make<void>(), d: yield* Deferred.make<void>() }
    const scope = yield* Scope.make()
    const { second, probe, answer } = beside()
    const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
    const handle = yield* Effect.provideService(
      runtime.deploy(toy(first, (run) =>
        Effect.suspend(() => {
          calls.push(run.key)
          // The first run under each key dies once it is killed, and a run after it never ends.
          return run.key !== 't' && calls.filter((key) => key === run.key).length === 1
            ? Effect.andThen(Deferred.await(killed[run.key]), Effect.die('the run died'))
            : Effect.never
        })), { keep: 'forever' }),
      Scope.Scope,
      scope,
    )
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'n' }, { requestId: 'r' })
    yield* Deferred.succeed(killed.b, undefined)
    yield* quiet
    expect((yield* handle.suspended).map(({ id }) => id)).toEqual(['e'])
    second.step = handle.resume('e')
    yield* Deferred.succeed(killed.d, undefined)
    yield* quiet
    expect(yield* answer).toEqual({ _tag: 'Resumed' })
    expect(second.early).toBe(false)
    expect(yield* handle.suspended).toEqual([])
    // The resumption met both operations dead: the at-most-once one is not known, and the droppable one runs again.
    expect((yield* handle.read('e'))?.projection.seen.map(({ tag, run }) => [tag, run.key])).toEqual([['Unknown', 'b']])
    expect(calls).toEqual(['b', 'd', 'd'])
    // The process holds the run it started again, so a later step of the entity starts nothing.
    yield* handle.send('e', { _tag: 'Refuse', nonce: 'n2' }, { requestId: 'r2' })
    yield* quiet
    expect(calls).toEqual(['b', 'd', 'd'])
    yield* Scope.close(scope, Exit.void)
  })))

// The droppable run under `d` dies, and the transaction that steps its death fails in the database. An operator's
// resumption begins before the retry: it steps the death, which suspends the entity, resumes it, which starts the
// run again, and fails in the database too. Nothing of it is stored, so the process holds the dead run again, with
// its end, and the retry steps the death.
test('a resumption that fails in the database leaves the death it stepped to the next transaction', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const retry = { millis: 100 }
      const calls: Array<string> = []
      const killed = yield* Deferred.make<void>()
      const scope = yield* Scope.make()
      const failing = { left: 0 }
      const probe = (point: Point) =>
        Effect.suspend(() => point === 'BeforeCommit' && failing.left-- > 0 ? Effect.die(failure) : Effect.void)
      const runtime = yield* Effect.provideService(launchProbed({ retry, probe }), Scope.Scope, scope)
      const handle = yield* Effect.provideService(
        runtime.deploy(toy(first, (run) =>
          Effect.suspend(() => {
            calls.push(run.key)
            return run.key === 'd' ? Effect.andThen(Deferred.await(killed), Effect.die('the run died')) : Effect.never
          })), { keep: 'forever' }),
        Scope.Scope,
        scope,
      )
      yield* handle.create('e', { requestId: 'creation' })
      yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'n' }, { requestId: 'r' })
      yield* quiet
      failing.left = 2
      yield* Deferred.succeed(killed, undefined)
      yield* quiet
      expect(yield* handle.suspended).toEqual([])
      expect(Exit.isFailure(yield* Effect.exit(handle.resume('e')))).toBe(true)
      expect(yield* handle.suspended).toEqual([])
      yield* TestClock.adjust(retry.millis)
      yield* quiet
      expect((yield* handle.suspended).map(({ id }) => id)).toEqual(['e'])
      expect(calls).toEqual(['b', 'd'])
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

// The wait for the step before is the caller's to give up. A step that has begun is not, as the crossings hold.
test('a send given up while it waits for the step before it ends at once, and its message is never applied', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const go = yield* Deferred.make<void>()
    const held = { next: false }
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'BeforeCommit' || !held.next) return Effect.void
        held.next = false
        return Deferred.await(go)
      })
    const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
    const handle = yield* Effect.provideService(runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' }), Scope.Scope, scope)
    yield* handle.create('e', { requestId: 'creation' })
    held.next = true
    const one = yield* Effect.forkChild(handle.send('e', { _tag: 'Refuse', nonce: 'one' }, { requestId: 'one' }))
    // A step holds its connection before it reaches its commit, so one wait may end too early. A server answers on the
    // network, which a loop of `Effect.yieldNow` alone would never let in.
    while (held.next) yield* quietBeside(1)
    const two = yield* Effect.forkChild(handle.send('e', { _tag: 'Start', key: 'd', nonce: 'two' }, { requestId: 'two' }))
    yield* Effect.yieldNow
    const given = yield* Effect.forkChild(Fiber.interrupt(two))
    for (let turn = 0; turn < 100 && given.pollUnsafe() === undefined; turn++) yield* Effect.yieldNow
    expect(given.pollUnsafe()).toBeDefined()
    yield* Deferred.succeed(go, undefined)
    yield* Fiber.join(one)
    yield* quiet
    expect((yield* handle.read('e'))?.projection.applied).not.toContain('two')
    yield* Scope.close(scope, Exit.void)
  })))

// The step that starts the droppable run under `d` commits, and a step that drops the run begins before the process
// starts the run. The second step waits until the process has the run to start, and stops it.
test('a step begun between the commit that starts a run and its start waits, and leaves no run that it drops', () =>
  onHostClock(Effect.gen(function*() {
    const running: Array<string> = []
    const scope = yield* Scope.make()
    const { second, probe, answer } = beside()
    const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
    const handle = yield* Effect.provideService(
      runtime.deploy(
        toy(first, ({ key }) =>
          Effect.acquireUseRelease(
            Effect.sync(() => void running.push(key)),
            () => Effect.never,
            () => Effect.sync(() => void running.splice(running.indexOf(key), 1)),
          )),
        { keep: 'forever' },
      ),
      Scope.Scope,
      scope,
    )
    yield* handle.create('e', { requestId: 'creation' })
    yield* quiet
    second.step = handle.send('e', { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop' })
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'start' }, { requestId: 'start' })
    yield* quiet
    expect(yield* answer).toEqual({ _tag: 'Accepted' })
    expect(second.early).toBe(false)
    expect((yield* handle.read('e'))?.projection.want).toEqual(['b'])
    expect(running).toEqual(['b'])
    yield* Scope.close(scope, Exit.void)
  })))

// A deploy registers the program and starts its waker, and then restarts the entities a crash interrupted.
test('a deploy whose restart of an interrupted entity fails in the database restarts it at the retry', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const crashed = yield* processOn
      yield* crashed.handle.create('e', { requestId: 'creation' })
      yield* crashed.handle.send('e', { _tag: 'Start', key: 'd', nonce: 'n' }, { requestId: 'r' })
      yield* quiet
      yield* crashed.die
      // The first transaction of the next process is the deploy's restart of `e`, and it fails at its commit.
      const fails = { now: true }
      const probe = (point: Point) =>
        Effect.suspend(() => {
          if (point !== 'BeforeCommit' || !fails.now) return Effect.void
          fails.now = false
          return Effect.die(failure)
        })
      const scope = yield* Scope.make()
      const runs: Array<Operation> = []
      const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
      const deploying = yield* Effect.forkChild(Effect.provideService(
        runtime.deploy(toy(first, (run) => Effect.andThen(Effect.sync(() => runs.push(run)), Effect.never)), { keep: 'forever' }),
        Scope.Scope,
        scope,
      ))
      yield* quiet
      expect(fails.now).toBe(false)
      yield* TestClock.adjust('50 millis')
      yield* quiet
      const handle = yield* Fiber.join(deploying)
      expect(runs.map(({ key }) => key)).toEqual(['d'])
      expect(yield* handle.read('e')).not.toBeNull()
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

// The deploy starts the waker before it reads the entities a crash interrupted. So a timer that is due fires while
// that reading fails in the database and waits for the retry, which the clock never reaches here.
test('a deploy whose reading of the interrupted entities waits for the retry fires a due timer meanwhile', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const crashed = yield* processOn
      yield* crashed.handle.create('e', { requestId: 'creation' })
      yield* crashed.handle.send('e', { _tag: 'Start', key: 't', nonce: 'n' }, { requestId: 'r' })
      yield* quiet
      yield* crashed.die
      // The toy's timer arms itself again as it fires, so a fire moves its time.
      const dueOf = Effect.map(
        sql<{ readonly due: number | string }>`SELECT due FROM effecttea_entity_keys WHERE id = 'e' AND due IS NOT NULL`,
        (rows) => rows.map((row) => Number(row.due)),
      ).pipe(Effect.orDie)
      const armed = yield* dueOf
      expect(armed.length).toBe(1)
      yield* TestClock.adjust('60 millis')
      const fails = { now: true }
      const failing: Statement.Transformer = (statement) =>
        Effect.suspend(() => {
          const [text] = statement.compile()
          // The reading of the interrupted entities is the one statement that asks for the keys with no time.
          if (!fails.now || !text.includes('due IS NULL')) {
            return Effect.succeed(statement)
          }
          fails.now = false
          return Effect.die(failure)
        })
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
      const deploying = yield* Effect.forkChild(runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' }).pipe(
        Effect.provideService(Scope.Scope, scope),
        Effect.provideService(Statement.CurrentTransformer, failing),
      ))
      yield* quiet
      expect(fails.now).toBe(false)
      expect(yield* dueOf).not.toEqual(armed)
      yield* TestClock.adjust('50 millis')
      yield* quiet
      const handle = yield* Fiber.join(deploying)
      expect((yield* handle.read('e'))?.projection.seen.some(({ tag }) => tag === 'Rang')).toBe(true)
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

// Nothing but the retry wakes the waker here, since no timer is stored.
test('a deploy whose reading of the interrupted entities fails in the database reads them again at the retry', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const crashed = yield* processOn
      yield* crashed.handle.create('e', { requestId: 'creation' })
      yield* crashed.handle.send('e', { _tag: 'Start', key: 'd', nonce: 'n' }, { requestId: 'r' })
      yield* quiet
      yield* crashed.die
      const fails = { now: true }
      const failing: Statement.Transformer = (statement) =>
        Effect.suspend(() => {
          if (!fails.now || !statement.compile()[0].includes('due IS NULL')) return Effect.succeed(statement)
          fails.now = false
          return Effect.die(failure)
        })
      const scope = yield* Scope.make()
      const runs: Array<Operation> = []
      const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
      const deploying = yield* Effect.forkChild(
        Effect.provideService(runtime.deploy(toy(first, recorded(runs)), { keep: 'forever' }), Statement.CurrentTransformer, failing),
      )
      yield* quiet
      expect([fails.now, runs, deploying.pollUnsafe()]).toEqual([false, [], undefined])
      yield* TestClock.adjust('50 millis')
      yield* quiet
      yield* Fiber.join(deploying)
      expect(runs.map(({ key }) => key)).toEqual(['d'])
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

// A step PostgreSQL cannot write would fail in the database, and be tried again after the retry for ever. So an
// index past the bound of a text is the program's defect, which suspends the entity on both dialects.
test('a completion whose step writes a long index is stepped or suspends its entity, alike on both dialects', () => {
  let seed = 7
  const long = Array.from({ length: 4_000 }, () => {
    seed = (seed * 48_271) % 2_147_483_647
    return String.fromCharCode(97 + (seed % 26))
  }).join('')
  return onHostClock(Effect.provide(
    Effect.gen(function*() {
      let runs = 0
      const base = toy(first, (operation) =>
        operation.key === 'd'
          ? Effect.sync(() => (runs++, { _tag: 'Done', run: operation, then: 'End' } as const))
          : Effect.never)
      const indexed = {
        ...base,
        indexes: { done: index.string((state: T['state']) => (state.seen.some(({ tag }) => tag === 'Done') ? long : 'none')) },
      } as unknown as typeof base
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
      const handle = yield* Effect.provideService(runtime.deploy(indexed, { keep: 'forever' }), Scope.Scope, scope)
      yield* handle.create('e', { requestId: 'creation' })
      yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'n' }, { requestId: 'r' })
      for (let round = 0; round < 20; round++) {
        yield* TestClock.adjust('60 millis')
        yield* quiet
      }
      // The completion is stepped, or the entity is suspended, and the operation ran once.
      const seen = (yield* handle.read('e'))?.projection.seen ?? []
      const suspended = yield* handle.suspended
      expect({ runs, settled: seen.some(({ tag }) => tag === 'Done') || suspended.length === 1 })
        .toEqual({ runs: 1, settled: true })
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  ))
})

const Counted = Schema.Array(Schema.Struct({ queued: Schema.Number }))

/** How many messages wait in the mailbox of the toy's entity `id`. */
const queuedIn = (sql: SqlClient.SqlClient, id: string) =>
  Effect.orDie(Effect.flatMap(
    sql`SELECT CAST(count(*) AS INTEGER) AS queued FROM effecttea_mailbox WHERE name = 'Histories' AND id = ${id}`,
    Schema.decodeUnknownEffect(Counted),
  )).pipe(Effect.map((rows) => rows[0]?.queued ?? 0))

test('a timer read as due does not fire once its entity suspends before the fire', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      // The fire of `e1` suspends `e2` after its commit, so the waker reads the timer of `e2` as due before the
      // suspension, and fires it after. Only `e2` runs work under `d`, whose run ends with an answer the toy dies on
      // once the probe lets it, and the probe waits for the suspension.
      const armed = { now: false }
      const breaks = Deferred.makeUnsafe<void>()
      let handle: Handle<T> | undefined
      const probe = (point: Point, entity: Address) =>
        Effect.gen(function*() {
          if (!armed.now || point !== 'AfterCommit' || entity.id !== 'e1' || handle === undefined) return
          armed.now = false
          yield* Deferred.succeed(breaks, undefined)
          for (let round = 0; round < 100 && (yield* handle.suspended).length === 0; round++) yield* quiet
          expect((yield* handle.suspended).map(({ id }) => id)).toEqual(['e2'])
        }).pipe(Effect.orDie)
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
      const runner = (run: Operation) =>
        run.key === 'd' ? Effect.as(Deferred.await(breaks), { _tag: 'Done', run, then: 'Break' } as const) : Effect.never
      handle = yield* Effect.provideService(runtime.deploy(toy(first, runner), { keep: 'forever' }), Scope.Scope, scope)
      for (const id of ['e1', 'e2']) {
        yield* handle.create(id, { requestId: `c-${id}` })
        yield* handle.send(id, { _tag: 'Start', key: 't', nonce: `t-${id}` }, { requestId: `t-${id}` })
      }
      yield* handle.send('e2', { _tag: 'Start', key: 'd', nonce: 'd-e2' }, { requestId: 'd-e2' })
      yield* quiet
      armed.now = true
      yield* TestClock.adjust(10)
      yield* quiet
      expect(armed.now).toBe(false)
      expect((yield* handle.read('e1'))?.projection.seen.map((seen) => seen.tag)).toEqual(['Rang'])
      // The mailbox of `e2` holds the completion it died on, and no firing of its timer.
      expect(yield* queuedIn(sql, 'e2')).toBe(1)
      expect((yield* handle.inspect('e2'))?.mailbox.map(({ message }) => message._tag)).toEqual(['Done'])
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

/** The defect `effect` dies with, as its message. */
const defect = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  Effect.map(Effect.exit(effect), (exit) =>
    Exit.isFailure(exit) ? String((Cause.squash(exit.cause) as { reason?: string }).reason) : 'no defect')

test('an id or a request id that is no such value is the caller’s defect', () =>
  onHostClock(Effect.gen(function*() {
    const { handle, die } = yield* processOn
    expect(yield* defect(handle.create('', { requestId: 'c' }))).toBe('the id is empty, and an id is not')
    expect(yield* defect(handle.send('e', { _tag: 'Refuse', nonce: 'n' }, { requestId: 'r\u0000' })))
      .toBe('the request id is "r\\u0000", which is no text a database holds')
    expect(yield* defect(handle.read('\ud800'))).toBe('the id is "\\ud800", which is no text a database holds')
    // An entry of an index of PostgreSQL holds a bounded text, so the JSON of an id and a request id holds 256 bytes
    // of UTF-8, the quotes with it.
    expect(yield* defect(handle.create('é'.repeat(128), { requestId: 'c' })))
      .toBe(`the id is "${'é'.repeat(128)}", which is no text a database holds`)
    expect(yield* defect(handle.send('e', { _tag: 'Refuse', nonce: 'n' }, { requestId: 'r'.repeat(255) })))
      .toBe(`the request id is "${'r'.repeat(255)}", which is no text a database holds`)
    expect(yield* handle.create('é'.repeat(127), { requestId: 'r'.repeat(254) })).toEqual({ _tag: 'Created' })
    // A request holds its texts as JSON, which writes each of these characters as six.
    expect(yield* defect(handle.send('e', { _tag: 'Refuse', nonce: 'n' }, { requestId: '\u0001'.repeat(43) })))
      .toBe(`the request id is ${JSON.stringify('\u0001'.repeat(43))}, which is no text a database holds`)
    // A call that steps the entity within the caller's transaction would commit with it, so it is refused.
    const sql = yield* SqlClient.SqlClient
    const within = 'the call runs within a transaction of the client of the runtime'
    const unjoined = `the call runs within a transaction of the client that the runtime's 'transaction' did not open`
    expect(yield* defect(Effect.orDie(sql.withTransaction(handle.create('e', { requestId: 'c' }))))).toBe(unjoined)
    const refused = { _tag: 'Refuse', nonce: 'n' } as const
    expect(yield* defect(Effect.orDie(sql.withTransaction(handle.send('e', refused, { requestId: 'r' })))))
      .toBe(unjoined)
    expect(yield* defect(Effect.orDie(sql.withTransaction(handle.resume('e'))))).toBe(within)
    const relaunched = Effect.scoped(Effect.flatMap(launch(), (runtime) =>
      Effect.orDie(sql.withTransaction(runtime.deploy(toy(first), { keep: 'forever' })))))
    expect(yield* defect(relaunched)).toBe(within)
    expect(yield* defect(Effect.orDie(sql.withTransaction(handle.reindex)))).toBe(within)
    expect(yield* defect(Effect.orDie(sql.withTransaction(handle.sweep)))).toBe(within)
    expect(yield* Effect.orDie(sql.withTransaction(handle.read('e')))).toBeNull()
    yield* die
  })))

test('a retry or a sweep that is no positive integer of milliseconds is the launcher’s defect', () =>
  onHostClock(Effect.gen(function*() {
    for (const millis of [1.5, 0, -1]) {
      expect(yield* defect(Effect.scoped(launch({ retry: { millis } }))))
        .toBe(`the retry is {"millis":${millis}}, which is no positive integer of millis`)
    }
    // `JSON.stringify` writes a number that JSON does not hold as null.
    const refused: ReadonlyArray<readonly [unknown, string]> = [
      [{ millis: 1.5 }, '{"millis":1.5}'],
      [{ millis: 0 }, '{"millis":0}'],
      [{ millis: -1 }, '{"millis":-1}'],
      [{ millis: Infinity }, '{"millis":null}'],
      ['never', '"never"'],
      [null, 'null'],
    ]
    for (const [sweep, shown] of refused) {
      expect(yield* defect(Effect.scoped(launch({ sweep: sweep as 'none' }))))
        .toBe(`the sweep is ${shown}, which is no positive integer of millis`)
    }
  })))

/** A counter whose projection is its count times `factor`, indexed by what callers read of it. */
const tally = (factor: number) =>
  program({
    state: Schema.Struct({ count: Schema.Int }),
    flags: Schema.Struct({ count: Schema.Int }),
    inbound: Schema.TaggedStruct('Add', { n: Schema.Int }),
    projection: Schema.Struct({ count: Schema.Int }),
  })({
    name: 'Tally',
    init: ({ count }) => ({ count }),
    update: ({ n }) => (state) => ({ count: state.count + n }),
    project: ({ count }) => ({ count: count * factor }),
    indexes: { count: index.number(({ count }) => count) },
  })

test('a query reads the read model by its indexes, and a reindex writes it again with the program deployed', () =>
  onHostClock(Effect.gen(function*() {
    const deployed = (factor: number) =>
      Effect.gen(function*() {
        const scope = yield* Scope.make()
        const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
        const handle = yield* Effect.provideService(runtime.deploy(tally(factor), { keep: 'forever' }), Scope.Scope, scope)
        return { handle, die: Scope.close(scope, Exit.void) }
      })
    const once = yield* deployed(1)
    for (const [id, count] of [['a', 1], ['b', 2], ['c', 3]] as const) {
      yield* once.handle.create(id, { requestId: `c-${id}`, flags: { count } })
    }
    const over = (handle: typeof once.handle) =>
      Effect.map(
        handle.query({ where: [{ index: 'count', is: '>', value: 1 }], order: { index: 'count' }, limit: 10 }),
        (found) => found.map(({ id, projection }) => [id, projection.count]),
      )
    expect(yield* over(once.handle)).toEqual([['b', 2], ['c', 3]])
    expect(yield* defect(once.handle.query({ limit: -1 }))).toBe('the limit is -1, which is no non-negative integer')
    expect(yield* defect(once.handle.query(null as never))).toBe('the query is null, which is no object')
    yield* once.die
    // A new `project` reaches a row at its entity's next step, or at a reindex.
    const twice = yield* deployed(2)
    expect(yield* over(twice.handle)).toEqual([['b', 2], ['c', 3]])
    expect(yield* twice.handle.reindex).toEqual({ written: 3, failed: [] })
    expect(yield* over(twice.handle)).toEqual([['a', 2], ['b', 4], ['c', 6]])
    yield* twice.die
  })))

// A page begins past the last row of the one before, and a `reindex` moves the rows, as a step moves one.
for (const [does, factor, rest] of [['gives a row twice', 2, ['a', 'b', 'c']], ['leaves rows out', -1, []]] as const) {
  test(`a query paged across a reindex that moves its rows ${does}`, () =>
    onHostClock(Effect.gen(function*() {
      const deployed = (by: number) => Effect.flatMap(launch(), (runtime) => runtime.deploy(tally(by), { keep: 'forever' }))
      const [last] = yield* Effect.scoped(Effect.gen(function*() {
        const handle = yield* deployed(1)
        for (const [id, count] of [['a', 1], ['b', 2], ['c', 3]] as const) {
          yield* handle.create(id, { requestId: `c-${id}`, flags: { count } })
        }
        return yield* handle.query({ order: { index: 'count' }, limit: 1 })
      }))
      expect(last!.id).toBe('a')
      const handle = yield* deployed(factor)
      yield* handle.reindex
      const page = yield* handle.query({ order: { index: 'count' }, limit: 10, after: last! })
      expect(page.map(({ id }) => id)).toEqual([...rest])
    })))
}

/**
 * A process whose run under `d` ends at once with an answer the toy dies on, so that starting `d` suspends the entity
 * on its completion. Every other run waits for ever.
 */
const breakingOn = Effect.gen(function*() {
  const scope = yield* Scope.make()
  const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
  const handle: Handle<T> = yield* runtime.deploy(
    toy(first, (run) => run.key === 'd' ? Effect.succeed({ _tag: 'Done', run, then: 'Break' } as const) : Effect.never),
    { keep: 'forever' },
  ).pipe(Effect.provideService(Scope.Scope, scope))
  return { handle, die: Scope.close(scope, Exit.void) }
})

/** A message that starts the run under `d`, which `breakingOn` suspends its entity with. */
const breaking = { _tag: 'Start', key: 'd', nonce: 'd' } as const

test('a suspended entity is listed and inspected from what is stored, and inspecting it steps nothing', () =>
  onHostClock(Effect.gen(function*() {
    const { handle, die } = yield* breakingOn
    yield* handle.create('e', { requestId: 'creation' })
    expect(yield* handle.send('e', breaking, { requestId: 'd' })).toEqual({ _tag: 'Accepted' })
    yield* quiet
    const listed = yield* handle.suspended
    expect(listed.map(({ id, on, waiting }) => ({ id, on, waiting }))).toEqual([
      { id: 'e', on: { _tag: 'Message' }, waiting: [] },
    ])
    const found = yield* handle.inspect('e')
    expect(found?.suspension).toEqual(listed[0] ?? null)
    expect(found?.mailbox.map((envelope) => envelope.message)).toEqual([
      { _tag: 'Done', run: { _tag: 'D', key: 'd', gen: 1, shift: 0 }, then: 'Break' },
    ])
    expect(yield* handle.inspect('e')).toEqual(found)
    expect(yield* handle.inspect('none')).toBeNull()
    expect(yield* defect(handle.inspect(''))).toBe('the id is empty, and an id is not')
    yield* die
  })))

test('a message sent to a suspended entity is answered Suspended, and nothing of it is stored', () =>
  onHostClock(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const { handle, die } = yield* breakingOn
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', breaking, { requestId: 'd' })
    yield* quiet
    expect((yield* handle.suspended).map(({ id }) => id)).toEqual(['e'])
    const queued = yield* queuedIn(sql, 'e')
    const kept = yield* repliesKept(sql)
    expect(yield* handle.send('e', { _tag: 'Start', key: 'b', nonce: 'n' }, { requestId: 'r' }))
      .toEqual({ _tag: 'Suspended' })
    expect(yield* queuedIn(sql, 'e')).toBe(queued)
    expect(yield* repliesKept(sql)).toBe(kept)
    expect((yield* handle.inspect('e'))?.mailbox).toHaveLength(1)
    yield* die
  })))

test('a message the program dies on fails its request alone, and the entity runs on', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const { handle, die } = yield* processOn
      yield* handle.create('e', { requestId: 'creation' })
      yield* handle.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
      yield* quiet
      const kept = yield* repliesKept(sql)
      const before = yield* handle.read('e')
      // `send` dies with the program's cause, as the caller is given it, and a retry dies again.
      const broken = { _tag: 'Break', nonce: 'b' } as const
      expect(yield* defect(handle.send('e', broken, { requestId: 'b' }))).toBe('broken')
      expect(yield* defect(handle.send('e', broken, { requestId: 'b' }))).toBe('broken')
      // Nothing of the message is stored, and the entity is not suspended.
      expect(yield* handle.suspended).toEqual([])
      expect(yield* handle.read('e')).toEqual(before)
      expect(yield* repliesKept(sql)).toBe(kept)
      expect(yield* queuedIn(sql, 'e')).toBe(0)
      // The timer it holds still fires at its time, and a later message is accepted.
      yield* TestClock.adjust('10 millis')
      yield* quiet
      expect((yield* handle.read('e'))?.projection.seen.map(({ tag }) => tag)).toEqual(['Rang'])
      expect(yield* handle.send('e', { _tag: 'Start', key: 'b', nonce: 'n' }, { requestId: 'n' }))
        .toEqual({ _tag: 'Accepted' })
      expect((yield* handle.read('e'))?.projection.applied).toEqual(['t', 'n'])
      yield* die
    }),
    TestClock.layer(),
  )))

/** A loan of so many days, which holds its end as a timer or as a date of its state. */
const loan = (end: 'timer' | 'state') =>
  program({
    state: Schema.Struct({
      days: Schema.Int,
      until: Schema.NullOr(Schema.DateTimeUtcFromMillis),
      touched: Schema.Int,
    }),
    flags: Schema.Null,
    inbound: Schema.TaggedUnion({ Extend: { days: Schema.Int }, Touch: {} }),
    internal: Schema.TaggedStruct('Ended', {}),
    projection: Schema.Int,
  })({
    name: 'Loan',
    keys: ['end'],
    init: () => ({ days: 1, until: null, touched: 0 }),
    update: (message, { at }) => (state) => {
      if (message._tag === 'Touch') return { ...state, touched: state.touched + 1 }
      if (message._tag === 'Ended') return state
      const until = DateTime.addDuration(at, Duration.days(message.days))
      return { ...state, days: message.days, until: end === 'state' ? DateTime.toUtc(until) : null }
    },
    work: ({ days }) =>
      end === 'state'
        ? {}
        : { end: timer(DateTime.addDuration(DateTime.makeUnsafe(0), Duration.days(days + 100_000)), { _tag: 'Ended' } as const) },
    project: ({ touched }) => touched,
  })

// The arithmetic of `DateTime` passes its last date, which no schema reads back. Stored, it would leave every later call
// on the entity dying.
const extendedTooFar = (end: 'timer' | 'state', reason: string) =>
  onHostClock(Effect.scoped(Effect.gen(function*() {
    const loans = yield* (yield* launch()).deploy(loan(end), { keep: 'forever' })
    yield* loans.create('l', { requestId: 'create' })
    const extend = loans.send('l', { _tag: 'Extend', days: 100_000_000 }, { requestId: 'extend' })
    expect(yield* defect(extend)).toContain(reason)
    expect(yield* loans.send('l', { _tag: 'Touch' }, { requestId: 'touch' })).toEqual({ _tag: 'Accepted' })
    expect((yield* loans.inspect('l'))?.state).toMatchObject({ days: 1, touched: 1 })
  })))

test('a timer armed past the last date of a DateTime leaves its entity answering', () =>
  extendedTooFar('timer', "the timer under 'end' encodes to what its schema does not decode"))

test('a state whose schema does not decode what it encoded leaves its entity answering', () =>
  extendedTooFar('state', 'the state encodes to what its schema does not decode'))

test('an operation that dies of a value no text shows suspends its entity', () =>
  onHostClock(Effect.scoped(Effect.gen(function*() {
    const groups = /(?<code>\d+)/.exec('error 42')!.groups
    const counters = yield* (yield* launch()).deploy(counter(() => Effect.die(groups)), { keep: 'forever' })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* quiet
    expect(yield* counters.suspended).toMatchObject([{ id: 'c', cause: 'a value that no text shows' }])
  }))))

// The stack may hold a depth as the schema walks the value, and not as the machine compares it. A step that threw there
// would suspend nothing, and each later step of the entity would throw again.
test('an operation that ends with a value nested too deep suspends its entity, at every depth', () =>
  onHostClock(Effect.scoped(Effect.gen(function*() {
    const nested = (depth: number): Json => {
      let json: Json = 1
      for (let at = 0; at < depth; at++) json = { a: json }
      return json
    }
    const fetched = program({
      state: Schema.Struct({ depth: Schema.Number, answer: Schema.Json }),
      flags: Schema.Number,
      inbound: Schema.TaggedStruct('Ping', {}),
      internal: Schema.TaggedStruct('Fetched', { answer: Schema.Json }),
      operation: Schema.TaggedStruct('Fetch', { depth: Schema.Number }),
      projection: Schema.Json,
    })({
      name: 'Fetched',
      keys: ['fetch'],
      init: (depth) => ({ depth, answer: null }),
      update: (message) => (state) => message._tag === 'Ping' ? state : { ...state, answer: message.answer },
      work: ({ depth, answer }) => (answer === null ? { fetch: { _tag: 'Fetch', depth } as const } : noWork),
      operations: { Fetch: operation(({ depth }) => Effect.succeed({ _tag: 'Fetched', answer: nested(depth) } as const)) },
      project: ({ answer }) => answer,
    })
    const handle = yield* (yield* launch()).deploy(fetched, { keep: 'forever' })
    const told: Array<string> = []
    for (const depth of [10, 14_000, 18_000, 22_000, 40_000]) {
      yield* handle.create(`${depth}`, { requestId: 'creation', flags: depth })
      yield* quiet
      told.push((yield* handle.send(`${depth}`, { _tag: 'Ping' }, { requestId: 'ping' }))._tag)
    }
    expect([told[0], told.at(-1)]).toEqual(['Accepted', 'Suspended'])
  }))), 60_000)

const Replies = Schema.Array(Schema.Struct({ kept: Schema.Number }))

/** How many replies to callers are stored for the toy's entities. */
const repliesKept = (sql: SqlClient.SqlClient) =>
  Effect.orDie(Effect.flatMap(
    sql`SELECT CAST(count(*) AS INTEGER) AS kept FROM effecttea_replies WHERE name = 'Histories'`,
    Schema.decodeUnknownEffect(Replies),
  )).pipe(Effect.map((rows) => rows[0]?.kept ?? 0))

test('a caller’s reply past its time is deleted by a call of sweep, and by the sweep at its interval, and by no step', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launch({ sweep: { millis: 100 } }), Scope.Scope, scope)
      const handle = yield* Effect.provideService(runtime.deploy(toy(first, () => Effect.never), { keep: { millis: 10 } }), Scope.Scope, scope)
      yield* handle.create('e', { requestId: 'creation' })
      const refused = (requestId: string) =>
        handle.send('e', { _tag: 'Refuse', nonce: requestId }, { requestId })
      yield* refused('r1')
      yield* refused('r2')
      const before = yield* repliesKept(sql)
      yield* TestClock.adjust(20)
      // A step deletes none, so where no sweep runs an operator chooses when the database does that work.
      yield* refused('r3')
      expect(yield* repliesKept(sql)).toBe(before + 1)
      expect(yield* handle.sweep).toBe(before)
      expect(yield* repliesKept(sql)).toBe(1)
      yield* TestClock.adjust(80)
      yield* quiet
      expect(yield* repliesKept(sql)).toBe(0)
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

// A page of `reindex` and a batch of `sweep` are a transaction each.
test('reindex and sweep go past one page, and count every entity and every reply', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch({ sweep: 'none' })
    const handle = yield* runtime.deploy(counter(() => Effect.never), { keep: { millis: 10 } })
    const many = 2 * batch + 1
    for (let at = 0; at < many; at++) {
      // A creation stores no reply, and a message one.
      yield* handle.create(`c${at}`, { requestId: 'create' })
      yield* handle.send(`c${at}`, { _tag: 'Touch' }, { requestId: 'touch' })
    }
    expect(yield* handle.reindex).toEqual({ written: many, failed: [] })
    yield* TestClock.adjust(20)
    expect(yield* handle.sweep).toBe(many)
    expect(yield* handle.sweep).toBe(0)
  })).pipe(Effect.provide([clientOf('sqlite'), TestClock.layer()]))), 30_000)

test('a reindex that fails in the database keeps the rows of its pages before, since each is a transaction', () =>
  Effect.runPromise(Effect.gen(function*() {
    const under = <A>(factor: number, use: (handle: Handle<TypesOf<ReturnType<typeof tally>>>) => Effect.Effect<A, unknown>) =>
      Effect.scoped(Effect.flatMap(launch(), (runtime) => Effect.flatMap(runtime.deploy(tally(factor), { keep: 'forever' }), use)))
    const ids = Array.from({ length: batch + 3 }, (_, at) => `t${at}`)
    yield* under(1, (handle) =>
      Effect.forEach(ids, (id) => handle.create(id, { requestId: 'c', flags: { count: 1 } }), { discard: true }))
    let written = 0
    // The second row of the second page.
    const failing: Statement.Transformer = (statement) =>
      statement.compile()[0].includes('INTO effecttea_projections') && ++written === batch + 2
        ? Effect.die(failure)
        : Effect.succeed(statement)
    const again = (handle: Handle<TypesOf<ReturnType<typeof tally>>>) =>
      Effect.map(handle.query({ where: [{ index: 'count', is: '=', value: 10 }], limit: ids.length }), (found) => found.length)
    yield* under(10, (handle) =>
      Effect.gen(function*() {
        const exit = yield* Effect.exit(Effect.provideService(handle.reindex, Statement.CurrentTransformer, failing))
        expect(Exit.isFailure(exit)).toBe(true)
        expect(yield* again(handle)).toBe(batch)
        expect(yield* handle.reindex).toEqual({ written: ids.length, failed: [] })
        expect(yield* again(handle)).toBe(ids.length)
      }))
  }).pipe(Effect.provide(clientOf('sqlite')))), 30_000)

// PGlite holds no statistics, and its planner may then delete more than a batch in one statement.
test('a sweep that fails in the database keeps what its batches before deleted, since each is a transaction', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const { handle, die } = yield* processKeeping({ millis: 10 })
      yield* handle.create('e', { requestId: 'creation' })
      const refuse = (at: number) => handle.send('e', { _tag: 'Refuse', nonce: `${at}` }, { requestId: `${at}` })
      yield* Effect.forEach(Array.from({ length: batch + 1 }, (_, at) => at), refuse, { discard: true })
      yield* TestClock.adjust(10)
      const kept = yield* repliesKept(sql)
      let deletions = 0
      const second: Statement.Transformer = (statement) =>
        statement.compile()[0].includes('DELETE FROM effecttea_replies') && ++deletions === 2
          ? Effect.die(failure)
          : Effect.succeed(statement)
      const swept = yield* Effect.exit(Effect.provideService(handle.sweep, Statement.CurrentTransformer, second))
      expect(Exit.isFailure(swept)).toBe(true)
      expect(yield* repliesKept(sql)).toBe(kept - batch)
      yield* die
    }),
    TestClock.layer(),
  ), ['sqlite']), 30_000)

test('createTables starts nothing of the programs, whose operations and timers wait as they were stored', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const { handle, die } = yield* processOn
      yield* handle.create('e', { requestId: 'creation' })
      yield* handle.send('e', { _tag: 'Start', key: 'b', nonce: 'n' }, { requestId: 'r' })
      yield* quiet
      yield* die
      yield* TestClock.adjust({ days: 1 })
      const before = yield* storedRows(sql)
      const runs: Array<Operation> = []
      const read: Array<unknown> = []
      const toyed = toy(first, recorded(runs))
      yield* createTables([{ ...toyed, work: (state) => (read.push(state), toyed.work(state)) }])
      yield* quiet
      expect([runs, read]).toEqual([[], []])
      expect(yield* storedRows(sql)).toBe(before)
    }),
    TestClock.layer(),
  )))

test('a reply kept for no time is not stored, and its request sent again is applied again', () =>
  onHostClock(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const { handle, die } = yield* processKeeping({ millis: 0 })
    yield* handle.create('e', { requestId: 'creation' })
    const kept = yield* repliesKept(sql)
    const once = { _tag: 'Start', key: 'b', nonce: 'n' } as const
    expect(yield* handle.send('e', once, { requestId: 'r' })).toEqual({ _tag: 'Accepted' })
    expect(yield* repliesKept(sql)).toBe(kept)
    expect(yield* handle.send('e', once, { requestId: 'r' })).toEqual({ _tag: 'Accepted' })
    expect((yield* handle.read('e'))?.projection.applied).toEqual(['n', 'n'])
    yield* die
  })))

test('a time to keep a reply that is no such value is the deployer’s defect, and leaves the name free', () =>
  onHostClock(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch()
    const still = toy(first, () => Effect.never)
    for (const keep of [{ millis: -1 }, { millis: 0.5 }, 'ever', null] as ReadonlyArray<unknown>) {
      expect(yield* defect(runtime.deploy(still, { keep: keep as Keep })))
        .toBe(`the keep is ${JSON.stringify(keep)}, which is no non-negative integer of millis`)
    }
    yield* runtime.deploy(still, { keep: 'forever' })
  }))))

test('a request stepped after its reply’s time to keep is a new request, and is applied again', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { handle, die } = yield* processKeeping({ millis: 10 })
      yield* handle.create('e', { requestId: 'creation' })
      const once = { _tag: 'Start', key: 'b', nonce: 'n' } as const
      yield* handle.send('e', once, { requestId: 'r' })
      yield* TestClock.adjust(9)
      expect(yield* handle.send('e', once, { requestId: 'r' })).toEqual({ _tag: 'Accepted' })
      expect((yield* handle.read('e'))?.projection.applied).toEqual(['n'])
      yield* TestClock.adjust(1)
      expect(yield* handle.send('e', once, { requestId: 'r' })).toEqual({ _tag: 'Accepted' })
      expect((yield* handle.read('e'))?.projection.applied).toEqual(['n', 'n'])
      yield* die
    }),
    TestClock.layer(),
  )))

/**
 * A ledger of what callers add, with who added it. A caller adds a positive amount, and any other is rejected with
 * no reason.
 */
const ledger = program({
  state: Schema.Struct({ entries: Schema.Array(Schema.Struct({ n: Schema.Int, by: Schema.String })) }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Add', { n: Schema.Int }),
  sender: Schema.String,
  projection: Schema.Struct({ entries: Schema.Array(Schema.Struct({ n: Schema.Int, by: Schema.String })) }),
})({
  name: 'Ledger',
  init: () => ({ entries: [] }),
  update: ({ n }, { from }) => (state) =>
    n <= 0 || from._tag !== 'Caller' ? reject : { entries: [...state.entries, { n, by: from.sender }] },
  project: (state) => state,
})

test('a request under a request id that has a reply is given that reply, whatever it carries, and is not applied', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const ledgers = yield* Effect.provideService(runtime.deploy(ledger, { keep: 'forever' }), Scope.Scope, scope)
    yield* ledgers.create('l', { requestId: 'creation', sender: 'ann' })
    const rejected = { _tag: 'Rejected', reason: null } as const
    expect(yield* ledgers.send('l', { _tag: 'Add', n: 0 }, { requestId: 'r', sender: 'ann' })).toEqual(rejected)
    // Another message, and another sender, under the same request id.
    expect(yield* ledgers.send('l', { _tag: 'Add', n: 5 }, { requestId: 'r', sender: 'ann' })).toEqual(rejected)
    expect(yield* ledgers.send('l', { _tag: 'Add', n: 5 }, { requestId: 'r', sender: 'bob' })).toEqual(rejected)
    expect((yield* ledgers.read('l'))?.projection).toEqual({ entries: [] })
    expect(yield* ledgers.send('l', { _tag: 'Add', n: 2 }, { requestId: 's', sender: 'ann' }))
      .toEqual({ _tag: 'Accepted' })
    expect(yield* ledgers.send('l', { _tag: 'Add', n: 7 }, { requestId: 's', sender: 'bob' }))
      .toEqual({ _tag: 'Accepted' })
    expect((yield* ledgers.read('l'))?.projection).toEqual({ entries: [{ n: 2, by: 'ann' }] })
    yield* Scope.close(scope, Exit.void)
  })))

test('a retry of the request that created an entity is answered Created, whatever flags it carries', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const tallies = yield* Effect.provideService(runtime.deploy(tally(1), { keep: 'forever' }), Scope.Scope, scope)
    expect(yield* tallies.create('a', { requestId: 'c', flags: { count: 1 } })).toEqual({ _tag: 'Created' })
    expect(yield* tallies.create('a', { requestId: 'c', flags: { count: 5 } })).toEqual({ _tag: 'Created' })
    expect(yield* tallies.create('a', { requestId: 'd', flags: { count: 1 } })).toEqual({ _tag: 'AlreadyExists' })
    expect((yield* tallies.read('a'))?.projection).toEqual({ count: 1 })
    yield* Scope.close(scope, Exit.void)
  })))

test('the request that created an entity is answered Created past every keep, and another AlreadyExists', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { handle, die } = yield* processKeeping({ millis: 0 })
      expect(yield* handle.create('e', { requestId: 'creation' })).toEqual({ _tag: 'Created' })
      yield* TestClock.adjust({ hours: 1 })
      yield* handle.sweep
      expect(yield* handle.create('e', { requestId: 'creation' })).toEqual({ _tag: 'Created' })
      expect(yield* handle.create('e', { requestId: 'other' })).toEqual({ _tag: 'AlreadyExists' })
      yield* die
    }),
    TestClock.layer(),
  )))

/** A process on the client with `program` deployed: its runtime, its handle, and how it dies. */
const processWith = <T extends Types>(deployed: Program<T>) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const handle = yield* Effect.provideService(runtime.deploy(deployed, { keep: 'forever' }), Scope.Scope, scope)
    return { runtime, handle, die: Scope.close(scope, Exit.void) }
  })

/** A runner whose run under `b` ends at once, and whose every other run waits for ever. */
const endsB: Runner = (run) => run.key === 'b' ? Effect.succeed({ _tag: 'Done', run, then: 'End' } as const) : Effect.never

/** Every row of every table the runtime makes, as text, so that a test compares what is stored or searches it. */
const storedRows = (sql: SqlClient.SqlClient) =>
  Effect.gen(function*() {
    const tables = dialectOf(sql) === 'sqlite'
      ? yield* sql<{ name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'effecttea%' ORDER BY name
      `
      : yield* sql<{ name: string }>`
        SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_name LIKE 'effecttea%' ORDER BY table_name
      `
    const written: Array<string> = []
    for (const { name } of tables) {
      const rows = yield* sql.unsafe<Record<string, unknown>>(`SELECT * FROM ${name}`)
      const texts = rows.map((row) => JSON.stringify(row, (_, value) => typeof value === 'bigint' ? `${value}` : value))
      written.push(`${name}: ${texts.sort().join(' ')}`)
    }
    return written.join('\n')
  }).pipe(Effect.orDie)

/** A shop that opens at 10 milliseconds. Before, its `init` dies on a negative count, and rejects any other. */
const shop = program({
  state: Schema.Struct({ count: Schema.Int }),
  flags: Schema.Struct({ count: Schema.Int }),
  inbound: Schema.TaggedStruct('Add', { n: Schema.Int }),
  rejection: Schema.Literal('Closed'),
  projection: Schema.Struct({ count: Schema.Int }),
})({
  name: 'Shop',
  init: ({ count }, { at }) =>
    DateTime.toEpochMillis(at) >= 10 ? { count } : count < 0 ? dies('closed') : rejectWith('Closed'),
  update: ({ n }) => (state) => ({ count: state.count + n }),
  project: (state) => state,
})

test('a creation that init rejects or dies on stores nothing, and its retry under its request id runs init again', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const { handle, die } = yield* processWith(shop)
      const before = yield* storedRows(sql)
      expect(yield* handle.create('a', { requestId: 'c', flags: { count: 1 } }))
        .toEqual({ _tag: 'Rejected', reason: 'Closed' })
      expect(yield* defect(handle.create('b', { requestId: 'c', flags: { count: -1 } }))).toBe('closed')
      expect(yield* storedRows(sql)).toBe(before)
      yield* TestClock.adjust(10)
      expect(yield* handle.create('a', { requestId: 'c', flags: { count: 1 } })).toEqual({ _tag: 'Created' })
      expect(yield* handle.create('b', { requestId: 'c', flags: { count: -1 } })).toEqual({ _tag: 'Created' })
      expect((yield* handle.read('b'))?.projection).toEqual({ count: -1 })
      yield* die
    }),
    TestClock.layer(),
  )))

test('a caller’s NotFound is not stored, and its retry once the entity is created is applied', () =>
  onHostClock(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const { handle, die } = yield* processOn
    const message = { _tag: 'Start', key: 'b', nonce: 'n' } as const
    const before = yield* storedRows(sql)
    expect(yield* handle.send('e', message, { requestId: 'r' })).toEqual({ _tag: 'NotFound' })
    expect(yield* storedRows(sql)).toBe(before)
    yield* handle.create('e', { requestId: 'creation' })
    expect(yield* handle.send('e', message, { requestId: 'r' })).toEqual({ _tag: 'Accepted' })
    expect((yield* handle.read('e'))?.projection.applied).toEqual(['n'])
    yield* die
  })))

test('a call refused runs no statement, so it reads and stores nothing', () =>
  onHostClock(Effect.gen(function*() {
    const { handle, die } = yield* processOn
    yield* handle.create('e', { requestId: 'creation' })
    let statements = 0
    const counting: Statement.Transformer = (statement) => Effect.sync(() => (statements++, statement))
    const counted = <A>(effect: Effect.Effect<A, unknown>) =>
      Effect.provideService(Effect.exit(effect), Statement.CurrentTransformer, counting)
    const message = { _tag: 'Start', key: 'b', nonce: 'n' } as const
    const refused: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
      handle.create('', { requestId: 'c' }),
      handle.create('e', { requestId: 'a\u0000b' }),
      handle.send('\ud800', message, { requestId: 'r' }),
      handle.send('e', message, { requestId: 'r'.repeat(255) }),
      handle.read(''),
      handle.readAfter('', 1),
      handle.inspect(''),
      handle.resume(''),
      handle.query(null as never),
      handle.query({ limit: -1 }),
    ]
    for (const call of refused) expect(Exit.isFailure(yield* counted(call))).toBe(true)
    expect(statements).toBe(0)
    // The count sees the statements of a call that is not refused.
    expect(Exit.isSuccess(yield* counted(handle.read('e')))).toBe(true)
    expect(statements).toBeGreaterThan(0)
    yield* die
  })))

test('a sender that its schema refuses reaches init and update as it was given', () =>
  onHostClock(Effect.gen(function*() {
    const seen: Array<unknown> = []
    const { handle, die } = yield* processWith(program({
      state: Schema.Struct({ rings: Schema.Int }),
      flags: Schema.Null,
      inbound: Schema.Literal('Ring'),
      sender: Schema.String.check(Schema.isMaxLength(3)),
      projection: Schema.Int,
    })({
      name: 'Desk',
      init: (_flags, { from }) => (seen.push(from), { rings: 0 }),
      update: (_message, { from }) => (state) => (seen.push(from), { rings: state.rings + 1 }),
      project: ({ rings }) => rings,
    }))
    expect(yield* handle.create('d', { requestId: 'c', sender: 'creator' })).toEqual({ _tag: 'Created' })
    expect(yield* handle.send('d', 'Ring', { requestId: 'r', sender: 'ringer' })).toEqual({ _tag: 'Accepted' })
    expect(seen).toEqual([{ _tag: 'Caller', sender: 'creator' }, { _tag: 'Caller', sender: 'ringer' }])
    yield* die
  })))

/** A gate that adds what its trusted sender sends, and rejects any other sender. */
const gate = program({
  state: Schema.Struct({ total: Schema.Int }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Add', { n: Schema.Int }),
  sender: Schema.String,
  projection: Schema.Struct({ total: Schema.Int }),
})({
  name: 'Gate',
  init: () => ({ total: 0 }),
  update: ({ n }, { from }) => (state) =>
    from._tag === 'Caller' && from.sender === 'sender-trusted' ? { total: state.total + n } : reject,
  project: (state) => state,
})

test('no table holds the sender of a creation, or of a message accepted or rejected', () =>
  onHostClock(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const gates = yield* Effect.provideService(runtime.deploy(gate, { keep: 'forever', outbox: true }), Scope.Scope, scope)
    yield* gates.create('g', { requestId: 'creation', sender: 'sender-trusted' })
    expect(yield* gates.send('g', { _tag: 'Add', n: 2 }, { requestId: 'added', sender: 'sender-trusted' }))
      .toEqual({ _tag: 'Accepted' })
    expect(yield* gates.send('g', { _tag: 'Add', n: 3 }, { requestId: 'refused', sender: 'sender-other' }))
      .toEqual({ _tag: 'Rejected', reason: null })
    const rows = yield* storedRows(sql)
    // The rows searched hold the requests, the outbox and the projection.
    expect(rows).toContain('refused')
    expect(rows).toContain('effecttea_outbox: {')
    expect(rows).not.toContain('sender-')
    yield* Scope.close(scope, Exit.void)
  })))

test('no table holds the flags of a creation, or an inbound message of a program deployed without the outbox', () =>
  onHostClock(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const { handle, die } = yield* processWith(program({
      state: Schema.Struct({ size: Schema.Int }),
      flags: Schema.Struct({ note: Schema.String }),
      inbound: Schema.TaggedStruct('Write', { note: Schema.String }),
      projection: Schema.Struct({ size: Schema.Int }),
    })({
      name: 'Notes',
      init: ({ note }) => ({ size: note.length }),
      update: ({ note }) => (state) => (note === 'text-refused' ? reject : { size: state.size + note.length }),
      project: (state) => state,
    }))
    yield* handle.create('n', { requestId: 'creation', flags: { note: 'text-flags' } })
    yield* handle.send('n', { _tag: 'Write', note: 'text-accepted' }, { requestId: 'accepted' })
    yield* handle.send('n', { _tag: 'Write', note: 'text-refused' }, { requestId: 'refused' })
    const rows = yield* storedRows(sql)
    expect((yield* handle.read('n'))?.projection).toEqual({ size: 23 })
    expect(rows).toContain('refused')
    expect(rows).not.toContain('text-')
    yield* die
  })))

/** A contact holds a text in its state, and in the operation or the timer that it is told to begin. */
const contact = (mended: boolean) => {
  const Text = Schema.NullOr(Schema.String)
  return program({
    state: Schema.Struct({ text: Text, does: Schema.Literals(['Nothing', 'Mail', 'Wait']) }),
    flags: Schema.Struct({ text: Schema.String }),
    inbound: Schema.Literals(['Mail', 'Wait', 'Forget']),
    internal: Schema.TaggedStruct('Ended', { text: Text }),
    operation: Schema.TaggedStruct('Mail', { text: Text }),
    projection: Text,
  })({
    name: 'Contact',
    keys: ['mail', 'wait'],
    init: ({ text }) => ({ text, does: 'Nothing' }),
    update: (message) => (state) => {
      if (message === 'Mail' || message === 'Wait') return { ...state, does: message }
      if (message !== 'Forget' && message.text === 'text-dies' && !mended) return dies(`no end for ${message.text}`)
      return { text: null, does: 'Nothing' }
    },
    work: ({ text, does }) =>
      does === 'Mail'
        ? { mail: { _tag: 'Mail', text } as const }
        : does === 'Wait'
        ? { wait: timer(DateTime.makeUnsafe(1_000), { _tag: 'Ended', text } as const) }
        : noWork,
    operations: { Mail: operation(({ text }) => Effect.as(Effect.sleep(1_000), { _tag: 'Ended', text } as const)) },
    project: ({ text }) => text,
  })
}

test('no table holds a text that a message took out of the state, nor one of work that ended or of a suspension resumed', () =>
  onTestClock(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const before = yield* processWith(contact(false))
    const begun = [['text-state', null], ['text-operation', 'Mail'], ['text-timer', 'Wait'], ['text-dies', 'Mail']] as const
    for (const [id, [text, does]] of begun.entries()) {
      yield* before.handle.create(`${id}`, { requestId: 'c', flags: { text } })
      if (does !== null) yield* before.handle.send(`${id}`, does, { requestId: 'begin' })
      expect(yield* storedRows(sql)).toContain(text)
    }
    yield* before.handle.send('0', 'Forget', { requestId: 'forget' })
    expect(yield* storedRows(sql)).not.toContain('text-state')
    yield* TestClock.adjust(1_000)
    yield* quiet
    const ended = yield* storedRows(sql)
    expect(ended).toContain('no end for text-dies')
    expect(ended).not.toMatch(/text-(?!dies)/)
    yield* before.die
    const mended = yield* processWith(contact(true))
    expect(yield* mended.handle.resume('3')).toEqual({ _tag: 'Resumed' })
    yield* quiet
    expect(yield* storedRows(sql)).not.toContain('text-')
    for (const id of begun.keys()) expect((yield* mended.handle.read(`${id}`))?.projection).toBeNull()
    yield* mended.die
  })))

test('a sweep leaves an entity that ended, with its projection and the request that created it', () =>
  onTestClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), Scope.Scope, scope)
    const handle = yield* Effect.provideService(runtime.deploy(late, { keep: { millis: 10 } }), Scope.Scope, scope)
    yield* handle.create('l', { requestId: 'creation' })
    yield* quiet
    const ended = yield* handle.inspect('l')
    expect(ended).toMatchObject({ state: { _tag: 'Fired' }, work: [] })
    yield* TestClock.adjust({ days: 1_000 })
    yield* handle.sweep
    expect(yield* handle.inspect('l')).toEqual(ended)
    expect((yield* handle.read('l'))?.projection).toEqual({ status: 'Fired' })
    expect((yield* handle.query({ limit: 10 })).map(({ id }) => id)).toEqual(['l'])
    expect(yield* handle.create('l', { requestId: 'creation' })).toEqual({ _tag: 'Created' })
    expect(yield* handle.create('l', { requestId: 'another' })).toEqual({ _tag: 'AlreadyExists' })
    yield* Scope.close(scope, Exit.void)
  })))

test('a reply kept for ever outlives a call of sweep and the sweep at its interval, after a move of the clock by a thousand years', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const years = 1_000 * 365 * 86_400_000
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launch({ sweep: { millis: years } }), Scope.Scope, scope)
      const handle = yield* Effect.provideService(runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' }), Scope.Scope, scope)
      yield* handle.create('e', { requestId: 'creation' })
      const rejected = { _tag: 'Rejected', reason: 'Refused' } as const
      expect(yield* handle.send('e', { _tag: 'Refuse', nonce: 'n1' }, { requestId: 'r' })).toEqual(rejected)
      const kept = yield* repliesKept(sql)
      yield* TestClock.adjust(years)
      yield* quiet
      expect(yield* handle.sweep).toBe(0)
      expect(yield* repliesKept(sql)).toBe(kept)
      expect(yield* handle.send('e', { _tag: 'Start', key: 'b', nonce: 'n2' }, { requestId: 'r' })).toEqual(rejected)
      expect((yield* handle.read('e'))?.projection.applied).toEqual([])
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

test('a retry of a message the program died on is applied once a fix is deployed', () =>
  onHostClock(Effect.gen(function*() {
    const broken = yield* processWith(toy(first, () => Effect.never))
    yield* broken.handle.create('e', { requestId: 'creation' })
    const message = { _tag: 'Break', nonce: 'b' } as const
    expect(yield* defect(broken.handle.send('e', message, { requestId: 'b' }))).toBe('broken')
    yield* broken.die
    const fixed = yield* processWith(toy({ mended: true, shift: 0 }, () => Effect.never))
    expect(yield* fixed.handle.send('e', message, { requestId: 'b' })).toEqual({ _tag: 'Accepted' })
    expect((yield* fixed.handle.read('e'))?.projection.applied).toEqual(['b'])
    yield* fixed.die
  })))

test('resume answers NotFound and NotSuspended, and Resumed with no fix, after which the entity suspends again', () =>
  onHostClock(Effect.gen(function*() {
    const { handle, die } = yield* breakingOn
    yield* handle.create('e', { requestId: 'creation' })
    expect(yield* handle.resume('none')).toEqual({ _tag: 'NotFound' })
    expect(yield* handle.resume('e')).toEqual({ _tag: 'NotSuspended' })
    yield* handle.send('e', breaking, { requestId: 'd' })
    yield* quiet
    expect((yield* handle.suspended).map(({ id }) => id)).toEqual(['e'])
    expect(yield* handle.resume('e')).toEqual({ _tag: 'Resumed' })
    // The message that the entity died on is stepped before the answer, so the operator reads the list at once.
    expect((yield* handle.suspended).map(({ id }) => id)).toEqual(['e'])
    yield* die
  })))

test('of two resumptions of one entity at once, one resumes it and the other finds it not suspended', () =>
  onHostClock(Effect.gen(function*() {
    const broken = yield* breakingOn
    yield* broken.handle.create('e', { requestId: 'creation' })
    yield* broken.handle.send('e', breaking, { requestId: 'd' })
    yield* quiet
    yield* broken.die
    const fixed = yield* processWith(toy({ mended: true, shift: 0 }, () => Effect.never))
    const resumed = yield* Effect.all([fixed.handle.resume('e'), fixed.handle.resume('e')], { concurrency: 'unbounded' })
    expect(resumed.map(({ _tag }) => _tag).sort()).toEqual(['NotSuspended', 'Resumed'])
    yield* quiet
    expect(yield* fixed.handle.suspended).toEqual([])
    yield* fixed.die
  })))

test('inspect gives the mailbox the next message first, each with the run that sent it', () =>
  onHostClock(Effect.gen(function*() {
    const go = yield* Deferred.make<void>()
    const { handle, die } = yield* processWith(toy(first, (run) =>
      run.key === 'd'
        ? Effect.succeed({ _tag: 'Done', run, then: 'Break' } as const)
        : Effect.as(Deferred.await(go), { _tag: 'Done', run, then: 'End' } as const)))
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', breaking, { requestId: 'd' })
    yield* quiet
    yield* Deferred.succeed(go, undefined)
    yield* quiet
    const mailbox = (yield* handle.inspect('e'))?.mailbox
    expect(mailbox?.map(({ key, incarnation, message }) => [key.name, incarnation, message._tag]))
      .toEqual([['d', 2, 'Done'], ['b', 1, 'Done']])
    yield* die
  })))

// The clock is the test's, so that the timer under `t` rings at no time of a slow host, which would arm it anew.
test('inspect gives the work under way the oldest first', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { handle, die } = yield* processOn
      yield* handle.create('e', { requestId: 'creation' })
      yield* handle.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
      yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'd' }, { requestId: 'd' })
      yield* quiet
      const work = (yield* handle.inspect('e'))?.work ?? []
      expect(work.map(({ key }) => key.name)).toEqual(['b', 't', 'd'])
      yield* die
    }),
    TestClock.layer(),
  )))

// The second process runs a version whose state is read through a migration, and whose work under `t` is an
// operation where the first's is a timer. An activation there would start the operation, and a step does.
test('inspect reads an entity of another process through the migrations, and activates it not', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const before = yield* processWith(toy(first, endsB))
      yield* before.handle.create('e', { requestId: 'creation' })
      yield* before.handle.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
      yield* quiet
      const runs: Array<Operation> = []
      const migrated: Program<T> = {
        ...toy({ mended: false, shift: 1 }, (run) => Effect.andThen(Effect.sync(() => runs.push(run)), Effect.never)),
        migrations: [{ state: (json) => ({ ...(json as Record<string, never>), applied: ['migrated'] }) }],
      }
      const after = yield* processWith(migrated)
      yield* quiet
      const inspected = yield* after.handle.inspect('e')
      expect(inspected?.state.applied).toEqual(['migrated'])
      expect(inspected?.work.map(({ key, work }) => [key.name, isTimer(work) ? 'Timer' : work._tag])).toEqual([['t', 'Timer']])
      yield* quiet
      expect(runs).toEqual([])
      yield* after.handle.send('e', { _tag: 'Start', key: 'b', nonce: 'b' }, { requestId: 'b' })
      yield* quiet
      expect(runs.map(({ _tag }) => _tag)).toContain('T')
      yield* after.die
      yield* before.die
    }),
    TestClock.layer(),
  )))

test('a reindex ends no wait', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const before = yield* processWith(tally(1))
      yield* before.handle.create('a', { requestId: 'c', flags: { count: 1 } })
      yield* before.die
      const after = yield* processWith(tally(2))
      const reading = yield* after.handle.read('a')
      const step = reading?.step ?? 0
      const waiting = yield* Effect.forkChild(after.handle.readAfter('a', step))
      yield* quiet
      expect(yield* after.handle.reindex).toEqual({ written: 1, failed: [] })
      yield* quiet
      expect(waiting.pollUnsafe()).toBeUndefined()
      expect(yield* after.handle.read('a')).toEqual({ step, projection: { count: 2 } })
      yield* after.handle.send('a', { _tag: 'Add', n: 1 }, { requestId: 'r' })
      expect((yield* Fiber.join(waiting)).projection).toEqual({ count: 4 })
      yield* after.die
    }),
    TestClock.layer(),
  )))

test('Id and RequestId take what the handle takes, case for case, and a request id may be empty', () =>
  onHostClock(Effect.gen(function*() {
    const { handle, die } = yield* processOn
    yield* handle.create('e', { requestId: 'creation' })
    // Each case is a text, whether it is an id, and whether it is a request id.
    const cases: ReadonlyArray<readonly [string, boolean, boolean]> = [
      ['', false, true],
      ['f', true, true],
      ['a\u0000b', false, false],
      ['\ud800', false, false],
      ['é'.repeat(127), true, true],
      ['é'.repeat(128), false, false],
      ['\u0001'.repeat(42), true, true],
      ['\u0001'.repeat(43), false, false],
    ]
    for (const [at, [text, id, requestId]] of cases.entries()) {
      const created = yield* Effect.exit(handle.create(text, { requestId: `c${at}` }))
      const sent = yield* Effect.exit(handle.send('e', { _tag: 'Start', key: 'b', nonce: `n${at}` }, { requestId: text }))
      expect({ text, id: Schema.is(Id)(text), created: Exit.isSuccess(created) }).toEqual({ text, id, created: id })
      expect({ text, requestId: Schema.is(RequestId)(text), sent: Exit.isSuccess(sent) })
        .toEqual({ text, requestId, sent: requestId })
    }
    yield* die
  })))

// The waker waits in its reading of what is due until `settled` has read the due entities, and then fires the timer,
// telling `settled` as it fires and at its next round, and sleeps with nothing armed. `settled` read the timer as
// due, and waits. A `settled` that took its signal after its look would wait for a signal no one gives.
// Who may act: the waker, in a wait.
test('settled ends when the waker fires a timer while settled reads what is due', () =>
  onHostClock(Effect.scoped(Effect.gen(function*() {
    const blocked = yield* Deferred.make<void>()
    const go = yield* Deferred.make<void>()
    const armed = { waker: false, settled: true }
    const holding: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        if (!armed.waker || !statement.compile()[0].includes('due <=')) return Effect.succeed(statement)
        armed.waker = false
        return Effect.as(Effect.andThen(Deferred.succeed(blocked, undefined), Deferred.await(go)), statement)
      })
    const runtime = yield* launch({ sweep: 'none' })
    const handle = yield* runtime.deploy(late, { keep: 'forever' }).pipe(Effect.provideService(Statement.CurrentTransformer, holding))
    yield* quiet
    armed.waker = true
    yield* handle.create('l', { requestId: 'creation' })
    yield* Deferred.await(blocked)
    // The first statement of `settled`'s reading found the entity due, and the second waits for the fire.
    const firing: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        if (!armed.settled || !statement.compile()[0].includes('ORDER BY due LIMIT 1')) return Effect.succeed(statement)
        armed.settled = false
        const fired = Effect.andThen(Deferred.succeed(go, undefined), handle.readAfter('l', 1)).pipe(
          Effect.orDie,
          Effect.provideService(Statement.CurrentTransformer, undefined),
        )
        return Effect.as(Effect.andThen(fired, Effect.sleep('200 millis')), statement)
      })
    const settled = yield* runtime.settled.pipe(
      Effect.provideService(Statement.CurrentTransformer, firing),
      Effect.timeoutOption('5 seconds'),
    )
    expect(armed.settled).toBe(false)
    expect(Option.isSome(settled)).toBe(true)
  }))), 60_000)

test('settled ends while a timer is armed for later and no operation runs', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { runtime, handle, die } = yield* processWith(toy(first, endsB))
      yield* handle.create('e', { requestId: 'creation' })
      yield* handle.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
      const settling = yield* Effect.forkChild(runtime.settled)
      yield* quiet
      expect(settling.pollUnsafe()).toBeDefined()
      expect((yield* handle.inspect('e'))?.work.map(({ key, work }) => [key.name, isTimer(work) ? 'Timer' : work._tag])).toEqual([['t', 'Timer']])
      yield* die
    }),
    TestClock.layer(),
  )))

// The completion of the run under `d` waits behind the message the entity is suspended on, and its key stays stored.
test('settled ends once a run of a suspended entity has ended, whose completion waits for the resumption', () =>
  onHostClock(Effect.gen(function*() {
    const go = yield* Deferred.make<void>()
    const killed = yield* Deferred.make<void>()
    const { runtime, handle, die } = yield* processWith(toy(first, (ran) =>
      ran.key === 'b' ? Effect.andThen(Deferred.await(killed), Effect.die('the run died')) : Effect.as(Deferred.await(go), { _tag: 'Done', run: ran, then: 'End' } as const)))
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'd' }, { requestId: 'd' })
    yield* Deferred.succeed(killed, undefined)
    yield* quiet
    const work = Effect.map(handle.inspect('e'), (found) => [found?.suspension !== null, found?.work.map(({ key }) => key.name)])
    const settling = yield* Effect.forkChild(runtime.settled)
    yield* quiet
    const before = yield* work
    expect(settling.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(go, undefined)
    yield* quiet
    expect(yield* work).toEqual(before)
    expect(before).toEqual([true, expect.arrayContaining(['d'])])
    expect(settling.pollUnsafe()).toBeDefined()
    yield* die
  })))

// Who may act: an operation's fiber, in a wait.
test('settled waits for an operation that runs, and ends once the operation has ended', () =>
  onHostClock(Effect.gen(function*() {
    const go = yield* Deferred.make<void>()
    const { runtime, handle, die } = yield* processWith(toy(first, (ran) =>
      ran.key === 'b' ? Effect.as(Deferred.await(go), { _tag: 'Done', run: ran, then: 'End' } as const) : Effect.never))
    yield* handle.create('e', { requestId: 'creation' })
    const settling = yield* Effect.forkChild(runtime.settled)
    yield* quiet
    expect(settling.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(go, undefined)
    yield* Fiber.join(settling)
    expect((yield* handle.inspect('e'))?.work).toEqual([])
    yield* die
  })))

const Twice = Schema.Literals(['a', 'b'])

/**
 * Two operations that act at most once, under `a` and `b`, which wait for ever. The state records the time of each
 * step that handles an unknown, which ends the operation's work. Where `breaks`, the unknown of `b` is a defect.
 */
const twice = (breaks: boolean) => program({
  state: Schema.Struct({ left: Schema.Array(Twice), at: Schema.Array(Schema.Number) }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Ping', {}),
  internal: Schema.TaggedStruct('Unknown', { key: Twice }),
  operation: Schema.TaggedStruct('Run', { key: Twice }),
  projection: Schema.Array(Schema.Number),
})({
  name: 'Twice',
  keys: ['a', 'b'],
  init: () => ({ left: ['a', 'b'], at: [] }),
  update: (message, { at }) => (state) =>
    message._tag === 'Ping'
      ? reject
      : breaks && message.key === 'b'
      ? dies('b')
      : { left: state.left.filter((key) => key !== message.key), at: [...state.at, DateTime.toEpochMillis(at)] },
  work: (state) => Object.fromEntries(state.left.map((key) => [key, { _tag: 'Run', key } as const])),
  operations: { Run: operation.atMostOnce(() => Effect.never, ({ key }) => ({ _tag: 'Unknown', key }) as const) },
  project: (state) => state.at,
})

/**
 * The deploy of `twice(breaks)` on a clock that moves one millisecond at each reading, after a process that created
 * the entity `e` died. The deploy finds both operations with no fiber, and records and handles both unknowns in one
 * transaction. It gives the times the state recorded, and the time of the suspension, or null for none.
 */
const restartedOnAMovingClock = (breaks: boolean) =>
  Effect.gen(function*() {
    const one = yield* processWith(twice(breaks))
    yield* one.handle.create('e', { requestId: 'c' })
    yield* quiet
    yield* one.die
    let millis = 1_000
    const tick = () => millis++
    const real = yield* Clock.Clock
    const moving: Clock.Clock = {
      currentTimeMillisUnsafe: tick,
      currentTimeMillis: Effect.sync(tick),
      currentTimeNanosUnsafe: () => BigInt(tick()) * 1_000_000n,
      currentTimeNanos: Effect.sync(() => BigInt(tick()) * 1_000_000n),
      monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: real.monotonicTimeNanos,
      sleep: (duration) => real.sleep(duration),
    }
    const two = yield* Effect.provideService(processWith(twice(breaks)), Clock.Clock, moving)
    const at = (yield* two.handle.read('e'))?.projection ?? []
    const since = (yield* two.handle.suspended)[0]?.since
    yield* two.die
    return { at, since: since === undefined ? null : DateTime.toEpochMillis(since) }
  })

// The time is read once, after the lock. A transaction that read it again for each message of the mailbox, or for
// what it writes, would give two times to one transaction, which no clock of the tests shows unless it moves.
test('every message a transaction handles is given the time the transaction read', () =>
  onHostClock(Effect.gen(function*() {
    const { at, since } = yield* restartedOnAMovingClock(false)
    expect(at.length).toBe(2)
    expect(at[0]).toBe(at[1])
    expect(since).toBeNull()
  })))

test('a transaction that suspends its entity stores the time the transaction read as the time of the suspension', () =>
  onHostClock(Effect.gen(function*() {
    const { at, since } = yield* restartedOnAMovingClock(true)
    expect(at.length).toBe(1)
    expect(since).toBe(at[0]!)
  })))

// On PostgreSQL a transaction waits for the lock of its entity while another transaction holds it, and SQLite holds
// one transaction at a time. The time is read once the lock is held, so the step is at the time the transaction holds
// the entity. The test moves the clock while the lock is taken, as a wait for it would.
test('a step is at the time its transaction holds the lock of its entity, after the wait for it', () =>
  onEach(['pg'], (dialect) =>
    Effect.runPromise(Effect.gen(function*() {
      const armed = { now: false }
      const waiting: Statement.Transformer = (statement) =>
        Effect.suspend(() => {
          if (!armed.now || !statement.compile()[0].includes('# hashtext(')) return Effect.succeed(statement)
          armed.now = false
          return Effect.as(TestClock.adjust(10), statement)
        })
      const { handle, die } = yield* processWith(toy(first, () => Effect.never))
      yield* handle.create('e', { requestId: 'creation' })
      armed.now = true
      yield* handle.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
        .pipe(Effect.provideService(Statement.CurrentTransformer, waiting))
      expect(armed.now).toBe(false)
      // The timer under `t` is due 10 milliseconds after the step that armed it.
      expect((yield* handle.read('e'))?.projection.due).toBe(20)
      yield* die
    }).pipe(Effect.provide([clientOf(dialect), TestClock.layer()]), quietly))))

// `TestClock.adjust` adds its duration unrounded, so the clock may stand between two milliseconds. A step then armed a
// timer from a time that no state and no timer may hold, and its message was never applied.
test('a step under a clock that stands between two milliseconds is at the whole millisecond before', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { handle, die } = yield* processWith(toy(first, () => Effect.never))
      for (const [id, clock, at] of [['before 1970', -1.5, -2], ['after', 1.5, 1]] as const) {
        yield* TestClock.setTime(clock)
        yield* handle.create(id, { requestId: 'creation' })
        yield* handle.send(id, { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
        // The timer under `t` is due 10 milliseconds after the step that armed it.
        expect((yield* handle.read(id))?.projection.due).toBe(at + 10)
      }
      yield* die
    }),
    TestClock.layer(),
  )))

/** An alarm that rings at the time a caller sets, in milliseconds. */
const alarm = program({
  state: Schema.Struct({ at: Schema.NullOr(Schema.Int), rang: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Set', { at: Schema.Int }),
  internal: Schema.TaggedStruct('Rang', {}),
  projection: Schema.Boolean,
})({
  name: 'Alarm',
  keys: ['bell'],
  init: () => ({ at: null, rang: false }),
  update: (message) => (state) => message._tag === 'Set' ? { ...state, at: message.at } : { ...state, rang: true },
  work: (state) =>
    state.at === null || state.rang ? noWork : { bell: timer(DateTime.makeUnsafe(state.at), { _tag: 'Rang' }) },
  project: (state) => state.rang,
})

// A waker that slept from the floored time would sleep past the timer, and `settled` would wait for it for ever.
test('a timer armed under a clock that stands between two milliseconds fires at its own time', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { runtime, handle, die } = yield* processWith(alarm)
      yield* TestClock.adjust(Duration.micros(1_500n))
      yield* handle.create('e', { requestId: 'c' })
      yield* handle.send('e', { _tag: 'Set', at: 11 }, { requestId: 's' })
      yield* quiet
      yield* TestClock.adjust(Duration.micros(9_400n))
      yield* quiet
      expect((yield* handle.read('e'))?.projection).toBe(false)
      yield* TestClock.adjust(Duration.micros(100n))
      yield* quiet
      expect((yield* handle.read('e'))?.projection).toBe(true)
      yield* runtime.settled
      yield* die
    }),
    TestClock.layer(),
  )))

// A sleep from 1.566 milliseconds to 2 ends at 1.9999999999999998. The waker found no timer due there, and slept for 0
// again and again. The test holds back the statements past a thousand, so that it fails and does not hang the process.
test('a timer fires where the sleep of the waker ends less than a nanosecond before it', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      let statements = 0
      const held: Statement.Transformer = (statement) =>
        Effect.suspend(() => ++statements > 1_000 ? Effect.never : Effect.succeed(statement))
      const { runtime, handle, die } = yield* Effect.provideService(processWith(alarm), Statement.CurrentTransformer, held)
      yield* TestClock.adjust(1)
      yield* TestClock.adjust(Duration.micros(566n))
      yield* handle.create('e', { requestId: 'c' })
      yield* handle.send('e', { _tag: 'Set', at: 2 }, { requestId: 's' })
      yield* quiet
      yield* TestClock.adjust(1)
      yield* quiet
      expect(statements).toBeLessThan(1_000)
      expect((yield* handle.read('e'))?.projection).toBe(true)
      yield* runtime.settled
      yield* die
    }),
    TestClock.layer(),
  )))

// The waker sleeps until the earliest time stored, and a step that arms a timer before that time pokes it.
test('a timer armed before the time the waker sleeps until rings at its own time', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { handle, die } = yield* processWith(alarm)
      for (const [id, at] of [['late', 1_000], ['early', 10]] as const) {
        yield* handle.create(id, { requestId: 'c' })
        yield* handle.send(id, { _tag: 'Set', at }, { requestId: 's' })
        yield* quiet
      }
      yield* TestClock.adjust(10)
      yield* quiet
      expect([(yield* handle.read('early'))?.projection, (yield* handle.read('late'))?.projection]).toEqual([true, false])
      yield* die
    }),
    TestClock.layer(),
  )))

test('flags or a message that do not encode are the caller’s defect, whether the entity exists or not', () =>
  onHostClock(Effect.gen(function*() {
    const reached: Array<number> = []
    const deployed = tally(1)
    const { handle, die } = yield* processWith({
      ...deployed,
      init: (flags, meta) => {
        reached.push(flags.count)
        return deployed.init(flags, meta)
      },
    })
    expect(yield* handle.create('a', { requestId: 'c', flags: { count: 1 } })).toEqual({ _tag: 'Created' })
    for (const id of ['a', 'missing']) {
      const created = yield* Effect.exit(handle.create(id, { requestId: 'd', flags: { count: 1.5 } }))
      expect(Exit.isFailure(created) && Cause.hasDies(created.cause)).toBe(true)
      const sent = yield* Effect.exit(handle.send(id, { _tag: 'Add', n: 1.5 }, { requestId: 'e' }))
      expect(Exit.isFailure(sent) && Cause.hasDies(sent.cause)).toBe(true)
    }
    expect(reached).toEqual([1])
    expect(yield* handle.read('missing')).toBeNull()
    // A request that has a reply is no exception, though the reply would answer it.
    const answered = { requestId: 'answered' }
    expect(yield* handle.send('a', { _tag: 'Add', n: 1 }, answered)).toEqual({ _tag: 'Accepted' })
    const again = yield* Effect.exit(handle.send('a', { _tag: 'Add', n: 1.5 }, answered))
    expect(Exit.isFailure(again) && Cause.hasDies(again.cause)).toBe(true)
    yield* die
  })))

test('a message that does not encode is the caller’s defect of a suspended entity too, and no Suspended', () =>
  onHostClock(Effect.gen(function*() {
    const { handle, die } = yield* breakingOn
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', breaking, { requestId: 'd' })
    yield* quiet
    const start = { _tag: 'Start', key: 'b', nonce: 'n' } as const
    expect(yield* handle.send('e', start, { requestId: 'r' })).toEqual({ _tag: 'Suspended' })
    const sent = yield* Effect.exit(handle.send('e', { ...start, nonce: 1 as never }, { requestId: 'r' }))
    expect(Exit.isFailure(sent) && Cause.hasDies(sent.cause)).toBe(true)
    yield* die
  })))

// The runners record all that they are told beside their operation, so that a key given to a delivery that asks for none
// fails the test too. They never end, so that `inspect` reads each run under way.
test('a runner is told the id of its entity, and the idempotency key where its delivery has one, which inspect gives too', () =>
  onHostClock(Effect.gen(function*() {
    const told: Array<readonly [string, unknown]> = []
    const telling = (delivery: string) => (_: unknown, meta: RunnerMeta) =>
      Effect.andThen(Effect.sync(() => void told.push([delivery, meta])), Effect.never)
    const tag = (name: string) => ({ _tag: name }) as never
    const deliveries = program({
      state: Schema.Struct({ left: Schema.Array(Schema.String) }),
      flags: Schema.Null,
      inbound: Schema.Never,
      internal: Schema.TaggedStruct('Ran', { delivery: Schema.String }),
      operation: Schema.TaggedUnion({ Idempotent: {}, Digest: {}, AtLeastOnce: {}, AtMostOnce: {}, Droppable: {} }),
      projection: Schema.Null,
    })({
      name: 'Deliveries',
      keys: ['Idempotent', 'Digest', 'AtLeastOnce', 'AtMostOnce', 'Droppable'],
      init: () => ({ left: ['Idempotent', 'Digest', 'AtLeastOnce', 'AtMostOnce', 'Droppable'] }),
      update: ({ delivery }) => ({ left }) => ({ left: left.filter((one) => one !== delivery) }),
      work: ({ left }) => Object.fromEntries(left.map((name) => [name, tag(name)])),
      operations: {
        Idempotent: operation(telling('Idempotent')),
        Digest: operation.digest(telling('Digest')),
        AtLeastOnce: operation.atLeastOnce(telling('AtLeastOnce')),
        AtMostOnce: operation.atMostOnce(telling('AtMostOnce'), () => ({ _tag: 'Ran', delivery: 'AtMostOnce' })),
        Droppable: operation.droppable(telling('Droppable')),
      },
      project: () => null,
    })
    const handle = yield* (yield* launch()).deploy(deliveries, { keep: 'forever' })
    const database = yield* databaseId
    for (const id of ['e-1', 'e-2']) {
      yield* handle.create(id, { requestId: 'creation' })
      yield* quiet
      const keyOf = (name: string, incarnation: number) => idempotencyKey({ name: 'Deliveries', id }, { name }, incarnation, database)
      expect(told.splice(0)).toEqual([
        ['Idempotent', { id, idempotencyKey: keyOf('Idempotent', 1) }],
        ['Digest', { id, idempotencyKey: digestOf(keyOf('Digest', 2)) }],
        ['AtLeastOnce', { id }],
        ['AtMostOnce', { id }],
        ['Droppable', { id }],
      ])
      expect((yield* handle.inspect(id))?.work.map(({ key, idempotencyKey }) => [key.name, idempotencyKey])).toEqual([
        ['Idempotent', keyOf('Idempotent', 1)],
        ['Digest', digestOf(keyOf('Digest', 2))],
        ['AtLeastOnce', null],
        ['AtMostOnce', null],
        ['Droppable', null],
      ])
    }
  })), 60_000)

test('a runner’s own retry waits on the clock of the runtime, which a test moves', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      let tries = 0
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), Scope.Scope, scope)
      const tried = Effect.suspend(() => ++tries < 3 ? Effect.fail('down') : Effect.succeed(counted))
      const hourly = () => Effect.orDie(Effect.retry(tried, Schedule.spaced({ hours: 1 })))
      const handle = yield* Effect.provideService(
        runtime.deploy(counter(hourly), { keep: 'forever' }),
        Scope.Scope,
        scope,
      )
      yield* handle.create('c', { requestId: 'creation' })
      yield* handle.send('c', { _tag: 'Go' }, { requestId: 'go' })
      yield* quiet
      expect(tries).toBe(1)
      yield* TestClock.adjust({ minutes: 90 })
      yield* quiet
      expect([tries, (yield* handle.read('c'))?.projection]).toEqual([2, 0])
      yield* TestClock.adjust({ minutes: 30 })
      yield* quiet
      expect([tries, (yield* handle.read('c'))?.projection]).toEqual([3, 1])
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

test('a deploy of a program the check refuses is the launcher’s defect, and deploys nothing', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const exit = yield* Effect.exit(Effect.provideService(runtime.deploy({ ...ledger, name: '' }, { keep: 'forever' }), Scope.Scope, scope))
    const died = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
    expect(died instanceof InvariantDefect ? died.reason : died).toBe("the program '' has an empty name")
    yield* Scope.close(scope, Exit.void)
  })))

// The process holds the runs a transaction stores once it has committed, and none of one that failed.
test('a transaction that fails before its commit leaves no run held, and settled ends', () =>
  onHostClock(Effect.gen(function*() {
    const armed = { now: true }
    const scope = yield* Scope.make()
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'BeforeCommit' || !armed.now) return Effect.void
        armed.now = false
        return Effect.die(failure)
      })
    const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
    const handle = yield* Effect.provideService(runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' }), Scope.Scope, scope)
    // The creation stores the run under `b`, and its commit fails.
    expect(Exit.isFailure(yield* Effect.exit(handle.create('e', { requestId: 'creation' })))).toBe(true)
    expect(yield* handle.read('e')).toBeNull()
    const settling = yield* Effect.forkChild(runtime.settled)
    yield* quiet
    expect(settling.pollUnsafe()).toBeDefined()
    yield* Scope.close(scope, Exit.void)
  })))

// A run goes on the stack of the hand to its first yield, before the process has its fiber.
test('a droppable operation whose own call drops it is interrupted', () =>
  onHostClock(Effect.gen(function*() {
    let interrupted = 0
    let handle: Handle<T> | undefined
    const stop = Effect.suspend(() => handle!.send('e', { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop' }))
    const runner: Runner = (run) =>
      run.key === 'd'
        ? Effect.andThen(Effect.orDie(stop), Effect.never).pipe(Effect.onInterrupt(() => Effect.sync(() => interrupted++)))
        : Effect.never
    const { handle: made, die } = yield* processWith(toy(first, runner))
    handle = made
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'start' }, { requestId: 'start' })
    yield* quiet
    expect((yield* handle.read('e'))?.projection.want).not.toContain('d')
    expect(interrupted).toBe(1)
    yield* die
  })))

test('a droppable operation a step drops is interrupted', () =>
  onHostClock(Effect.gen(function*() {
    let interrupted = 0
    const runner: Runner = (run) =>
      run.key === 'd' ? Effect.onInterrupt(Effect.never, () => Effect.sync(() => interrupted++)) : Effect.never
    const { handle, die } = yield* processWith(toy(first, runner))
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'start' }, { requestId: 'start' })
    yield* quiet
    expect(interrupted).toBe(0)
    yield* handle.send('e', { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop' })
    yield* quiet
    expect(interrupted).toBe(1)
    yield* die
  })))

test('a step waits for no finalizer of the droppable operation it drops, and neither does the work after it', () =>
  onHostClock(Effect.gen(function*() {
    const held = yield* Deferred.make<void>()
    const started: Array<string> = []
    const runner: Runner = (run) =>
      Effect.andThen(
        Effect.sync(() => started.push(run.key)),
        run.key === 'd' ? Effect.onInterrupt(Effect.never, () => Deferred.await(held)) : Effect.never,
      )
    const { handle, die } = yield* processWith(toy(first, runner))
    yield* handle.create('e', { requestId: 'creation' })
    const start = (nonce: string) => handle.send('e', { _tag: 'Start', key: 'd', nonce }, { requestId: nonce })
    yield* start('one')
    yield* quiet
    expect(yield* handle.send('e', { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop' }))
      .toEqual({ _tag: 'Accepted' })
    yield* start('two')
    yield* quiet
    expect(started.filter((key) => key === 'd')).toHaveLength(2)
    yield* Deferred.succeed(held, undefined)
    yield* die
  })))

// The step that drops the run commits, and its commit is given as failed. The caller does not send again, so the
// waker steps the entity once more.
test('a droppable operation dropped by a step whose commit was given as failed stops with no other step', () =>
  onHostClock(Effect.gen(function*() {
    let interrupted = 0
    const armed = { now: false }
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'AfterCommit' || !armed.now) return Effect.void
        armed.now = false
        return Effect.die('the commit was given as failed')
      })
    const runner: Runner = (run) =>
      run.key === 'd' ? Effect.onInterrupt(Effect.never, () => Effect.sync(() => interrupted++)) : Effect.never
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
    const handle = yield* Effect.provideService(runtime.deploy(toy(first, runner), { keep: 'forever' }), Scope.Scope, scope)
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'start' }, { requestId: 'start' })
    yield* quiet
    armed.now = true
    yield* Effect.exit(handle.send('e', { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop' }))
    yield* quiet
    expect((yield* handle.read('e'))?.projection.want).not.toContain('d')
    expect(interrupted).toBe(1)
    yield* Scope.close(scope, Exit.void)
  })))

/**
 * A probe that ends each transaction of the plan in turn, once `armed` is set: `Lost` gives its commit as failed, by
 * the database's error a lost connection gives, and `Failed` fails it in the database before the commit. `Dies` makes it and every transaction after it die there, as on
 * a row no migration reads. A transaction past the plan ends as it would.
 */
const planned = (plan: Array<'Lost' | 'Failed' | 'Dies'>) => {
  const armed = { now: false }
  const reason = new SqlError.UnknownError({ cause: null, message: 'the write failed' })
  const failure = new SqlError.SqlError({ reason })
  const probe = (point: Point): Effect.Effect<void> =>
    Effect.suspend(() => {
      const next = plan[0]
      if (!armed.now || next === undefined) return Effect.void
      if (point !== (next === 'Lost' ? 'AfterCommit' : 'BeforeCommit')) return Effect.void
      if (next === 'Dies') return Effect.die('the step died')
      plan.shift()
      return Effect.die(failure)
    })
  return { armed, probe }
}

test('an operation started by a step whose commit was given as failed runs with no other step, and settled waits', () =>
  onHostClock(Effect.gen(function*() {
    const { armed, probe } = planned(['Lost'])
    const runs: Array<string> = []
    const runner: Runner = (run) =>
      Effect.sync(() => {
        runs.push(run.key)
        return { _tag: 'Done', run, then: 'End' } as const
      })
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
    const handle = yield* Effect.provideService(runtime.deploy(toy(first, runner), { keep: 'forever' }), Scope.Scope, scope)
    yield* handle.create('e', { requestId: 'creation' })
    yield* runtime.settled
    armed.now = true
    const start = { _tag: 'Start', key: 'd', nonce: 'start' } as const
    const sent = yield* Effect.exit(handle.send('e', start, { requestId: 'start' }))
    expect(Exit.isFailure(sent)).toBe(true)
    yield* runtime.settled
    expect(runs.filter((key) => key === 'd')).toEqual(['d'])
    yield* Scope.close(scope, Exit.void)
  })))

test('a step owed after a commit given as failed that fails in the database is taken again at the retry', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { armed, probe } = planned(['Lost', 'Failed'])
      const runs: Array<string> = []
      const runner: Runner = (run) => Effect.andThen(Effect.sync(() => runs.push(run.key)), Effect.never)
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launchProbed({ probe, retry: { millis: 100 } }), Scope.Scope, scope)
      const handle = yield* Effect.provideService(runtime.deploy(toy(first, runner), { keep: 'forever' }), Scope.Scope, scope)
      yield* handle.create('e', { requestId: 'creation' })
      yield* quiet
      armed.now = true
      const start = { _tag: 'Start', key: 'd', nonce: 'start' } as const
      yield* Effect.exit(handle.send('e', start, { requestId: 'start' }))
      yield* quiet
      expect(runs).not.toContain('d')
      yield* TestClock.adjust('100 millis')
      yield* quiet
      expect(runs.filter((key) => key === 'd')).toEqual(['d'])
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

// The owed step commits, and a caller's step that stops the droppable run begins before the process acts on the owed
// one. The caller's step waits, commits, and is given as failed. The waker steps the entity once more for it.
test('a commit given as failed after it waited for the step owed to its entity is owed a step of its own', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      let interrupted = 0
      let reached = 0
      const armed = { now: false }
      const { second, probe: begins, answer } = beside()
      const probe = (point: Point): Effect.Effect<void> =>
        Effect.suspend(() => {
          if (point !== 'AfterCommit' || !armed.now) return Effect.void
          reached++
          return reached === 1 || reached === 3 ? Effect.die('the commit was given as failed') : begins(point)
        })
      const runner: Runner = (run) =>
        run.key === 'd' ? Effect.onInterrupt(Effect.never, () => Effect.sync(() => interrupted++)) : Effect.never
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launchProbed({ probe, retry: { millis: 100 } }), Scope.Scope, scope)
      const handle = yield* Effect.provideService(runtime.deploy(toy(first, runner), { keep: 'forever' }), Scope.Scope, scope)
      yield* handle.create('e', { requestId: 'creation' })
      yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'start' }, { requestId: 'start' })
      yield* quiet
      second.step = handle.send('e', { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop' })
      armed.now = true
      yield* Effect.exit(handle.send('e', { _tag: 'Refuse', nonce: 'refuse' }, { requestId: 'refuse' }))
      yield* quiet
      // The caller's `Refuse`, the step owed for it, the caller's `Stop`, and the step owed for that one. The entity
      // was owed nothing when `Stop` failed, so its step is a new one owed, which waits for no retry.
      expect(Exit.isFailure(yield* Effect.exit(answer))).toBe(true)
      expect(second.early).toBe(false)
      expect(reached).toBe(4)
      expect(interrupted).toBe(1)
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

test('a step owed whose own commit is given as failed is taken again at the retry, not at once', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { armed, probe } = planned(['Lost', 'Lost'])
      const runs: Array<string> = []
      const runner: Runner = (run) => Effect.andThen(Effect.sync(() => runs.push(run.key)), Effect.never)
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launchProbed({ probe, retry: { millis: 100 } }), Scope.Scope, scope)
      const handle = yield* Effect.provideService(runtime.deploy(toy(first, runner), { keep: 'forever' }), Scope.Scope, scope)
      yield* handle.create('e', { requestId: 'creation' })
      yield* quiet
      armed.now = true
      const start = { _tag: 'Start', key: 'd', nonce: 'start' } as const
      yield* Effect.exit(handle.send('e', start, { requestId: 'start' }))
      yield* quiet
      expect(runs).not.toContain('d')
      yield* TestClock.adjust('100 millis')
      yield* quiet
      expect(runs.filter((key) => key === 'd')).toEqual(['d'])
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

test('a timer due before the retry fires at its time while a step owed fails in the database', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const armed = { now: false, lost: false }
      const reason = new SqlError.UnknownError({ cause: null, message: 'the write failed' })
      const failure = new SqlError.SqlError({ reason })
      // The entity `e` loses one commit, and every step of `e` after it fails in the database.
      const probe = (point: Point, entity: Readonly<{ id: string }>): Effect.Effect<void> =>
        Effect.suspend(() => {
          if (!armed.now || entity.id !== 'e') return Effect.void
          if (!armed.lost) {
            if (point !== 'AfterCommit') return Effect.void
            armed.lost = true
            return Effect.die(failure)
          }
          if (point !== 'BeforeCommit') return Effect.void
          taken++
          return Effect.die(failure)
        })
      let taken = 0
      const scope = yield* Scope.make()
      const launching = launchProbed({ probe, retry: { millis: 1_000 } })
      const runtime = yield* Effect.provideService(launching, Scope.Scope, scope)
      const handle = yield* Effect.provideService(runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' }), Scope.Scope, scope)
      yield* handle.create('e', { requestId: 'e' })
      yield* handle.create('f', { requestId: 'f' })
      yield* quiet
      armed.now = true
      yield* Effect.exit(handle.send('e', { _tag: 'Refuse', nonce: 'refuse' }, { requestId: 'refuse' }))
      yield* quiet
      yield* handle.send('f', { _tag: 'Start', key: 't', nonce: 'start' }, { requestId: 'start' })
      yield* quiet
      yield* TestClock.adjust('10 millis')
      yield* quiet
      const state = yield* handle.read('f')
      expect(state?.projection.seen.some(({ tag }) => tag === 'Rang')).toBe(true)
      // The rounds that armed and fired the timer took the step owed no sooner than the retry.
      expect(taken).toBe(1)
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )))

test('a step owed after a commit given as failed that dies is passed over, and settled ends', () =>
  onHostClock(Effect.gen(function*() {
    const { armed, probe } = planned(['Lost', 'Dies'])
    const runner: Runner = (run) => Effect.succeed({ _tag: 'Done', run, then: 'End' })
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
    const handle = yield* Effect.provideService(runtime.deploy(toy(first, runner), { keep: 'forever' }), Scope.Scope, scope)
    yield* handle.create('e', { requestId: 'creation' })
    yield* runtime.settled
    armed.now = true
    yield* Effect.exit(handle.send('e', { _tag: 'Refuse', nonce: 'refuse' }, { requestId: 'refuse' }))
    yield* runtime.settled
    yield* Scope.close(scope, Exit.void)
  })), 5_000)

/** Two timers, one due at 10 milliseconds and one an hour later, each of which records its ring. */
const chime = program({
  state: Schema.Struct({ rang: Schema.Array(Schema.String) }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Ping', {}),
  internal: Schema.TaggedStruct('Rang', { key: Schema.String }),
  projection: Schema.Array(Schema.String),
})({
  name: 'Chime',
  keys: ['soon', 'late'],
  init: () => ({ rang: [] }),
  update: (message) => (state) => message._tag === 'Ping' ? reject : { rang: [...state.rang, message.key] },
  work: (state) =>
    Object.fromEntries(([['soon', 10], ['late', 3_600_010]] as const).filter(([key]) => !state.rang.includes(key)).map((
      [key, at],
    ) => [key, timer(DateTime.makeUnsafe(at), { _tag: 'Rang', key })])),
  project: (state) => state.rang,
})

// The waker fires an entity's timers one transaction at a time, each due by that transaction's time.
test('a timer due later than the time of the transaction that fires its entity is not fired', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { handle, die } = yield* processWith(chime)
      yield* handle.create('c', { requestId: 'c' })
      yield* quiet
      yield* TestClock.adjust(10)
      yield* quiet
      expect((yield* handle.read('c'))?.projection).toEqual(['soon'])
      yield* die
    }),
    TestClock.layer(),
  )))

// One round fires a timer of each entity of the first page, and the next one finds the page after it empty. A waker that
// then slept until the next timer to come would leave the second timer of each entity due.
test('a page full of entities with two timers due has both fired, though the page after it is empty', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const { handle, die } = yield* processWith(chime)
      for (let one = 0; one < batch; one++) yield* handle.create(`c${one}`, { requestId: 'c' })
      yield* quiet
      yield* TestClock.adjust('2 hours')
      yield* quiet
      const rang = new Set<string>()
      for (let one = 0; one < batch; one++) rang.add(JSON.stringify((yield* handle.read(`c${one}`))?.projection))
      expect([...rang]).toEqual(['["soon","late"]'])
      yield* die
    }),
    TestClock.layer(),
  )), 60_000)

// The due timers of the first page and of the second one fail alike, so no round of the pass fires one.
test('more entities than a page whose fires fail in the database are tried again at the retry, and not at once', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const armed = { now: false }
      let tried = 0
      const probe = (point: Point) =>
        Effect.suspend(() => {
          if (point !== 'BeforeCommit' || !armed.now) return Effect.void
          tried++
          return Effect.die(failure)
        })
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launchProbed({ probe, retry: { millis: 100 } }), Scope.Scope, scope)
      const handle = yield* Effect.provideService(runtime.deploy(chime, { keep: 'forever' }), Scope.Scope, scope)
      for (let one = 0; one <= batch; one++) yield* handle.create(`c${one}`, { requestId: 'c' })
      yield* quiet
      armed.now = true
      yield* TestClock.adjust(10)
      yield* quiet
      expect(tried).toBe(batch + 1)
      yield* TestClock.adjust(100)
      yield* quiet
      expect(tried).toBe(2 * (batch + 1))
      yield* Scope.close(scope, Exit.void)
    }),
    [TestClock.layer(), Logger.layer([])],
  )), 60_000)

// Each entity of the toy holds an operation, so the deploy restarts them all, `z` the last.
test('a timer due at a deploy fires while the deploy still restarts other entities', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const crashed = yield* processOn
      const ids = [...Array.from({ length: 40 }, (_, at) => `e${at}`), 'z']
      for (const id of ids) yield* crashed.handle.create(id, { requestId: 'c' })
      yield* crashed.handle.send('z', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
      yield* crashed.die
      yield* TestClock.adjust('60 millis')
      const stepped: Array<string> = []
      const probe = (point: Point, { id }: Address) => Effect.sync(() => void (point === 'AfterCommit' && stepped.push(id)))
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
      yield* Effect.provideService(runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' }), Scope.Scope, scope)
      expect(new Set(stepped).size).toBe(ids.length)
      expect(stepped.indexOf('z')).toBeLessThan(ids.length - 1)
      yield* Scope.close(scope, Exit.void)
    }),
    TestClock.layer(),
  )), 60_000)
