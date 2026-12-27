/**
 * What `launch` takes: the defaults of its `retry` and `sweep`, the warnings its fibers log, what the closing
 * of its scope stops and what its `drain` waits for, the bound of the entities a process remembers activating, and
 * the dialects it speaks. And what it holds: the database, which a newer launch takes from it. Each test runs under
 * the test's clock, so that only a move of the clock lets the runtime's fibers wake.
 */
import { PgliteClient } from '@effect/sql-pglite'
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import * as Str from 'effect/String'
import { SqlClient, Statement } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { check } from './check.ts'
import { first as firstToy, type Runner, type T, toy } from './machine.test_histories.ts'
import { create, InvariantDefect, noWork, operation, program, reject, send, timer } from './program.ts'
import {
  type Handle,
  type Keep,
  launch,
  launchProbed,
  type LaunchOptions,
  type Point,
  type Probed,
  Replaced,
  type Runtime,
  Unavailable,
} from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { desk, World } from './runtime.test_desk.ts'
import { first, note } from './runtime.test_note.ts'
import { clientOf, dialects, failure, onTestClock, quiet, quietBeside, quietly } from './runtime.test_shared.ts'
import type { Dialect } from './storage.ts'
import { client, database, onEach, pool, server } from './storage.test_databases.ts'


/** The warnings logged while a test runs, each its message and the cause it was logged with. */
const warnings: Array<Readonly<{ message: string; cause: string }>> = []

/** The errors logged while a test runs, each its message. */
const errors: Array<string> = []

/** A logger that keeps the warnings and the errors, so that a test reads what the runtime's fibers logged. */
const kept = Logger.make(({ logLevel, message, cause }) => {
  const parts = Array.isArray(message) ? message : [message]
  const texts = parts.filter((part): part is string => typeof part === 'string')
  if (logLevel === 'Error') errors.push(texts.join(' '))
  if (logLevel !== 'Warn') return
  const causes = parts.filter(Cause.isCause)
  warnings.push({ message: texts.join(' '), cause: [cause, ...causes].map((held) => Cause.pretty(held)).join('\n') })
})

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  onTestClock(Effect.suspend(() => {
    warnings.length = 0
    errors.length = 0
    return Effect.scoped(body)
  }).pipe(Effect.provide(Logger.layer([kept]))))

/** A probe that fails the commit of the next transaction once `armed.now` is set, and only that one. */
const failingOnce = () => {
  const armed = { now: false }
  const probe = (point: Point) =>
    Effect.suspend(() => {
      if (point !== 'BeforeCommit' || !armed.now) return Effect.void
      armed.now = false
      return Effect.die(failure)
    })
  return { armed, probe }
}

/** The tags of the internal messages the toy's entity `id` was given. */
const seenBy = (handle: Handle<T>, id: string) =>
  Effect.map(handle.read(id), (read) => read?.projection.seen.map(({ tag }) => tag) ?? [])

// The completion of an operation is a transaction only the operation's fiber holds, so its failure is tried again.
test('a transaction that fails in the database logs a warning, and is tried again after 50 milliseconds by default', () =>
  run(Effect.gen(function*() {
    const { armed, probe } = failingOnce()
    const runtime = yield* launchProbed({ probe })
    const handle = yield* runtime.deploy(toy(firstToy, (operation) =>
      operation.key === 'd'
        ? Effect.sync(() => {
          armed.now = true
          return { _tag: 'Done', run: operation, then: 'End' } as const
        })
        : Effect.never), { keep: 'forever' })
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'n' }, { requestId: 'r' })
    yield* quiet
    expect(armed.now).toBe(false)
    expect(yield* seenBy(handle, 'e')).toEqual([])
    expect(warnings.map(({ message }) => message)).toEqual([
      'a transaction failed in the database; it is tried again after the retry',
    ])
    expect(warnings[0]?.cause).toContain('the statement failed')
    yield* TestClock.adjust(49)
    yield* quiet
    expect(yield* seenBy(handle, 'e')).toEqual([])
    yield* TestClock.adjust(1)
    yield* quiet
    expect(yield* seenBy(handle, 'e')).toEqual(['Done'])
  })), 60_000)

test('a timer’s fire and an operation’s send that fail in the database each log a warning too', () =>
  run(Effect.gen(function*() {
    const { armed, probe } = failingOnce()
    const runtime = yield* launchProbed({ probe })
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep: 'forever' }), World, { act: () => Effect.void })
    yield* desks.create('d', { requestId: 'c' })
    yield* desks.send('d', { _tag: 'AlarmSet', at: DateTime.makeUnsafe(10) }, { requestId: 'a' })
    armed.now = true
    yield* TestClock.adjust(10)
    yield* quiet
    const warned = 'a transaction failed in the database; it is tried again after the retry'
    expect([armed.now, warnings.map(({ message }) => message)]).toEqual([false, [warned]])
    const notes = yield* runtime.deploy(first, { keep: 'forever' })
    yield* notes.create('n', { requestId: 'c' })
    const tells = counter(() =>
      Effect.gen(function*() {
        armed.now = true
        yield* send(first, 'n', { _tag: 'Set', value: 'b' }, 'tell')
        return counted
      })
    )
    const counters = yield* runtime.deploy(tells, { keep: 'forever' })
    yield* counters.create('c', { requestId: 'c' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* quiet
    expect([armed.now, warnings.map(({ message }) => message)]).toEqual([false, [warned, warned]])
    yield* TestClock.adjust(50)
    yield* quiet
    expect([(yield* desks.read('d'))?.projection.rang, (yield* notes.read('n'))?.projection]).toEqual([1, 'b'])
  })))

// A caller holds its own call, so the caller is given the failure and chooses whether to send again.
test('a caller’s call whose transaction fails in the database is not tried again, and the caller is given the failure', () =>
  run(Effect.gen(function*() {
    const { armed, probe } = failingOnce()
    const runtime = yield* launchProbed({ probe })
    const handle = yield* runtime.deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    yield* handle.create('e', { requestId: 'creation' })
    armed.now = true
    const exit = yield* Effect.exit(handle.send('e', { _tag: 'Start', key: 'b', nonce: 'n' }, { requestId: 'r' }))
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(failure)
    yield* TestClock.adjust('1 hour')
    yield* quiet
    expect((yield* handle.read('e'))?.projection.applied).toEqual([])
    expect(warnings).toEqual([])
  })), 20_000)

const Replies = Schema.Array(Schema.Struct({ kept: Schema.Number }))

/** How many replies to callers are stored. */
const repliesKept = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* Effect.flatMap(
    sql`SELECT CAST(count(*) AS INTEGER) AS kept FROM effecttea_replies`,
    Schema.decodeUnknownEffect(Replies),
  )
  return rows[0]?.kept ?? 0
}).pipe(Effect.orDie)

/** How many rows the outbox holds. */
const published = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* Effect.flatMap(
    sql`SELECT CAST(count(*) AS INTEGER) AS kept FROM effecttea_outbox`,
    Schema.decodeUnknownEffect(Replies),
  )
  return rows[0]?.kept ?? 0
}).pipe(Effect.orDie)

test('the sweep runs 300 000 milliseconds after the deploy by default, none runs before, and it keeps the outbox', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    // The deploy comes later than the launch, so a first sweep timed from the launch would run early.
    yield* TestClock.adjust(100_000)
    const notes = yield* runtime.deploy(first, { keep: { millis: 10 }, outbox: true })
    yield* notes.create('n', { requestId: 'c' })
    yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })
    yield* notes.send('n', { _tag: 'Refuse' }, { requestId: 'r' })
    expect([yield* repliesKept, yield* published]).toEqual([2, 2])
    yield* TestClock.adjust(299_999)
    yield* quiet
    expect([yield* repliesKept, yield* published]).toEqual([2, 2])
    yield* TestClock.adjust(1)
    yield* quiet
    expect([yield* repliesKept, yield* published]).toEqual([0, 2])
  })))

test('the sweep deletes the replies past their time of every program deployed', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch({ sweep: { millis: 100 } })
    for (const name of ['One', 'Other']) {
      const notes = yield* runtime.deploy({ ...first, name }, { keep: { millis: 10 } })
      yield* notes.create('n', { requestId: 'c' })
      yield* notes.send('n', { _tag: 'Touch' }, { requestId: 's' })
    }
    expect(yield* repliesKept).toBe(2)
    yield* TestClock.adjust(100)
    yield* quiet
    expect(yield* repliesKept).toBe(0)
  })))

// The row of the outbox is written in the step's transaction, so a step that does not commit leaves none.
test('a step whose transaction dies before its commit writes no row of the outbox, and its retry writes one', () =>
  run(Effect.gen(function*() {
    const armed = { now: false }
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'BeforeCommit' || !armed.now) return Effect.void
        armed.now = false
        return Effect.die(new Error('the process dies'))
      })
    const runtime = yield* launchProbed({ probe })
    const notes = yield* runtime.deploy(first, { keep: 'forever', outbox: true })
    yield* notes.create('n', { requestId: 'c' })
    armed.now = true
    const exit = yield* Effect.exit(notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' }))
    expect(Exit.isFailure(exit) && String(Cause.squash(exit.cause))).toBe('Error: the process dies')
    expect([yield* published, yield* repliesKept]).toEqual([1, 0])
    expect(yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })).toEqual({ _tag: 'Accepted' })
    expect(yield* published).toBe(2)
  })))

test('a sweep that fails logs a warning with its cause, and the next one runs at the next interval', () =>
  run(Effect.gen(function*() {
    const armed = { now: true }
    const failing: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        if (!armed.now || !statement.compile()[0].includes('DELETE FROM effecttea_replies')) {
          return Effect.succeed(statement)
        }
        armed.now = false
        return Effect.die(failure)
      })
    const runtime = yield* launch({ sweep: { millis: 100 } })
    const notes = yield* runtime.deploy(first, { keep: { millis: 10 } }).pipe(Effect.provideService(Statement.CurrentTransformer, failing))
    yield* notes.create('n', { requestId: 'c' })
    yield* notes.send('n', { _tag: 'Refuse' }, { requestId: 'r' })
    yield* TestClock.adjust(100)
    yield* quiet
    expect(armed.now).toBe(false)
    expect(yield* repliesKept).toBe(1)
    expect(warnings.map(({ message }) => message)).toEqual(['a sweep failed; the next one runs at the next interval'])
    expect(warnings[0]?.cause).toContain('the statement failed')
    yield* TestClock.adjust(100)
    yield* quiet
    expect(yield* repliesKept).toBe(0)
  })))

// Every fiber of a deployment reads or writes the database, so a closed runtime that ran any would run a statement.
// Who may act: the closing of the scope, in a wait.
test('the closing of the scope stops the waker, the sweep and the operations', () =>
  run(Effect.gen(function*() {
    let statements = 0
    const counting: Statement.Transformer = (statement) => Effect.sync(() => (statements++, statement))
    let interrupted = 0
    const scope = yield* Scope.make()
    const options = { sweep: { millis: 100 } }
    const runtime = yield* Effect.provideService(launch(options), Scope.Scope, scope)
    const runner = () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => interrupted++))
    const handle = yield* runtime.deploy(toy(firstToy, runner), { keep: { millis: 10 } }).pipe(
      Effect.provideService(Scope.Scope, scope),
      Effect.provideService(Statement.CurrentTransformer, counting),
    )
    // The creation starts the run under `b`, which waits for ever.
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
    const waiting = yield* Effect.forkChild(handle.readAfter('e', 1_000))
    // While the runtime runs, its timer fires and its sweep deletes, each at its time.
    yield* TestClock.adjust(100)
    yield* quiet
    expect(yield* seenBy(handle, 'e')).toContain('Rang')
    expect(statements).toBeGreaterThan(0)
    yield* Scope.close(scope, Exit.void)
    yield* quiet
    expect(interrupted).toBe(1)
    expect(Exit.isFailure(yield* Fiber.await(waiting))).toBe(true)
    const before = yield* seenBy(handle, 'e')
    statements = 0
    yield* TestClock.adjust('1 hour')
    yield* quiet
    expect(statements).toBe(0)
    expect(yield* seenBy(handle, 'e')).toEqual(before)
  })))

/**
 * A process launched with a drain of a second, in a scope of its own, with the toy deployed and the entity `e`
 * created, whose creation starts the run under `b`, which acts at most once. `close` closes the scope in a fiber, and
 * `closed.now` says whether the closing has ended.
 */
const draining = (runner: Runner, options: Probed = {}, keep: Keep = 'forever') =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed({ ...options, drain: { millis: 1_000 } }), Scope.Scope, scope)
    const handle = yield* runtime.deploy(toy(firstToy, runner), { keep })
    yield* handle.create('e', { requestId: 'creation' })
    const closed = { now: false }
    const closing = Effect.andThen(Scope.close(scope, Exit.void), Effect.sync(() => (closed.now = true)))
    return { handle, runtime, closed, close: Effect.forkChild(closing) }
  })

/** A runner of the toy whose run under `b` ends once `answer` is done, and whose other runs wait for ever. */
const answeredBy = (answer: Deferred.Deferred<void>): Runner => (operation) =>
  operation.key === 'b'
    ? Effect.as(Deferred.await(answer), { _tag: 'Done', run: operation, then: 'End' } as const)
    : Effect.never

// Without the drain the closing interrupts the run, and the next process gives it `unknown`.
// Who may act: a caller, in the drain.
test('the closing of a runtime with a drain waits for the at-most-once operation under way, fires no timer and serves a call meanwhile', () =>
  run(Effect.gen(function*() {
    const answer = yield* Deferred.make<void>()
    let steps = 0
    const probe = (point: Point) => Effect.sync(() => void (point === 'BeforeCommit' && steps++))
    const { handle, closed, close } = yield* draining(answeredBy(answer), { probe })
    yield* handle.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
    yield* close
    yield* quiet
    expect(closed.now).toBe(false)
    steps = 0
    // The timer under `t` comes due while the closing waits. The waker has stopped, and does not even try the entity.
    yield* TestClock.adjust(100)
    yield* quiet
    expect(steps).toBe(0)
    expect(yield* seenBy(handle, 'e')).toEqual([])
    expect(yield* handle.send('e', { _tag: 'Refuse', nonce: 'r' }, { requestId: 'r' }))
      .toEqual({ _tag: 'Rejected', reason: 'Refused' })
    yield* Deferred.succeed(answer, undefined)
    yield* quiet
    expect(closed.now).toBe(true)
    expect(yield* seenBy(handle, 'e')).toEqual(['Done'])
  })))

// The waker has stopped, so the operation's own fiber takes the step of its end again.
// Who may act: an operation's fiber, in the drain.
test('a drain waits for the end of an at-most-once operation whose step fails in the database, and records it at the retry', () =>
  run(Effect.gen(function*() {
    const answer = yield* Deferred.make<void>()
    const { armed, probe } = failingOnce()
    const { handle, closed, close } = yield* draining(answeredBy(answer), { probe })
    yield* close
    armed.now = true
    yield* Deferred.succeed(answer, undefined)
    yield* quiet
    expect([armed.now, closed.now, yield* seenBy(handle, 'e')]).toEqual([false, false, []])
    yield* TestClock.adjust(50)
    yield* quiet
    expect([closed.now, yield* seenBy(handle, 'e')]).toEqual([true, ['Done']])
  })))

// Who may act: the closing of the scope, in the drain.
test('a drain ends at its time, and an at-most-once operation still under way then stops as in a crash', () =>
  run(Effect.gen(function*() {
    let interrupted = 0
    const { closed, close } = yield* draining(() =>
      Effect.onInterrupt(Effect.never, () => Effect.sync(() => interrupted++)))
    yield* close
    yield* TestClock.adjust(999)
    yield* quiet
    expect({ closed: closed.now, interrupted }).toEqual({ closed: false, interrupted: 0 })
    yield* TestClock.adjust(1)
    yield* quiet
    expect({ closed: closed.now, interrupted }).toEqual({ closed: true, interrupted: 1 })
    // The next process does not run the operation again, and gives it `unknown`.
    const next = yield* launch()
    const handle = yield* next.deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    yield* quiet
    expect(yield* seenBy(handle, 'e')).toEqual(['Unknown'])
  })))

test('a drain waits for no operation that may run again', () =>
  run(Effect.gen(function*() {
    let interrupted = 0
    const { handle, closed, close } = yield* draining((operation) =>
      operation.key === 'b'
        ? Effect.succeed({ _tag: 'Done', run: operation, then: 'End' } as const)
        : Effect.onInterrupt(Effect.never, () => Effect.sync(() => interrupted++)))
    // The run under `b` has ended, and the droppable run under `d` waits for ever.
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'd' }, { requestId: 'd' })
    yield* quiet
    expect(yield* seenBy(handle, 'e')).toEqual(['Done'])
    yield* close
    yield* quiet
    expect({ closed: closed.now, interrupted }).toEqual({ closed: true, interrupted: 1 })
  })))

// The first run under `b` ends with `Again`, so the step of its completion stores the second. A caller asks for the
// droppable run under `d`. Neither starts in the process that closes, whatever its delivery.
// Who may act: an operation's fiber, in the drain.
test('a drain leaves the operations that its steps store to the next process, which starts each', () =>
  run(Effect.gen(function*() {
    const begun: Array<string> = []
    const first = yield* Deferred.make<void>()
    const runner: Runner = (operation) =>
      Effect.suspend(() => {
        begun.push(`${operation.key}${operation.gen}`)
        const then = operation.key === 'b' && operation.gen === 1 ? 'Again' as const : 'End' as const
        return Effect.as(Deferred.await(first), { _tag: 'Done', run: operation, then } as const)
      })
    const { handle, closed, close } = yield* draining(runner)
    yield* close
    yield* quiet
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'd' }, { requestId: 'd' })
    yield* handle.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
    yield* quiet
    expect(closed.now).toBe(false)
    // An operator reads the operation that waits for the next process after the work under way.
    const work = (yield* handle.inspect('e'))?.work.map(({ key, incarnation }) => [key.name, incarnation])
    expect(work).toEqual([['b', 1], ['t', 2], ['d', 0]])
    yield* Deferred.succeed(first, undefined)
    yield* quiet
    expect([closed.now, begun, yield* seenBy(handle, 'e')]).toEqual([true, ['b1'], ['Done']])
    const next = yield* (yield* launch()).deploy(toy(firstToy, runner), { keep: 'forever' })
    yield* quiet
    expect([begun.sort(), yield* seenBy(next, 'e')]).toEqual([['b1', 'b2', 'd1'], ['Done', 'Done', 'Done']])
  })))

// The closing holds a connection that a step may wait for, so it waits for no operation, whatever the drain.
test('a scope closed within a transaction of the client stops as in a crash, and says so in the log', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    let interrupted = 0
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ drain: { millis: 1_000 } }), Scope.Scope, scope)
    const runner: Runner = () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => interrupted++))
    const handle = yield* runtime.deploy(toy(firstToy, runner), { keep: 'forever' })
    yield* handle.create('e', { requestId: 'creation' })
    yield* quiet
    yield* sql.withTransaction(Scope.close(scope, Exit.void))
    yield* quiet
    expect(interrupted).toBe(1)
    expect(warnings.map(({ message }) => message)).toEqual([
      'the runtime closed within a transaction of its client, and waited for no operation',
    ])
    const next = yield* (yield* launch()).deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    yield* quiet
    expect(yield* seenBy(next, 'e')).toEqual(['Unknown'])
  })))

// A process stopped by a signal closes its scope from a fiber that is interrupted, as `runMain` does.
test('a drain waits where an interrupted fiber closes the scope', () =>
  run(Effect.gen(function*() {
    const answer = yield* Deferred.make<void>()
    const handles: Array<Handle<T>> = []
    const main = yield* Effect.forkChild(Effect.scoped(Effect.gen(function*() {
      const runtime = yield* launch({ drain: { millis: 1_000 } })
      const handle = yield* runtime.deploy(toy(firstToy, answeredBy(answer)), { keep: 'forever' })
      yield* handle.create('e', { requestId: 'creation' })
      handles.push(handle)
      return yield* Effect.never
    })))
    yield* quiet
    const interrupting = yield* Effect.forkChild(Fiber.interrupt(main))
    yield* quiet
    expect(interrupting.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(answer, undefined)
    yield* quiet
    expect(interrupting.pollUnsafe()).not.toBeUndefined()
    expect(yield* seenBy(handles[0]!, 'e')).toEqual(['Done'])
  })))

// The sweep stops with the timers, and a reading waits on until a step ends its wait or the drain ends.
// Who may act: a caller, in the drain.
test('during a drain the step of a call ends the wait of a reading, and the sweep deletes nothing', () =>
  run(Effect.gen(function*() {
    const answer = yield* Deferred.make<void>()
    const { handle, closed, close } = yield* draining(answeredBy(answer), { sweep: { millis: 100 } }, { millis: 10 })
    yield* handle.send('e', { _tag: 'Refuse', nonce: 'r' }, { requestId: 'r' })
    const waiting = yield* Effect.forkChild(handle.readAfter('e', 1))
    yield* close
    yield* TestClock.adjust(100)
    yield* quiet
    expect([waiting.pollUnsafe(), closed.now, yield* repliesKept]).toEqual([undefined, false, 1])
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'd' }, { requestId: 'd' })
    expect((yield* Fiber.join(waiting)).projection.applied).toEqual(['d'])
    yield* Deferred.succeed(answer, undefined)
    yield* quiet
    expect(closed.now).toBe(true)
  })))

// A launcher that wants no `unknown` launches once the planned stop has ended. A launch during the drain holds no
// run of the older process, so its deploy reads the run under `b` as one a crash interrupted. The older process
// learns of the launch as its run ends, at the step of the end, which is refused and ends the drain.
// Who may act: a newer launch, in the drain.
test('a newer launch during a drain gives unknown to the run the drain waits for, whose end is then refused', () =>
  run(Effect.gen(function*() {
    const answer = yield* Deferred.make<void>()
    const { handle, closed, close } = yield* draining(answeredBy(answer))
    yield* close
    yield* quiet
    yield* (yield* launch()).deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    yield* quiet
    expect([closed.now, yield* seenBy(handle, 'e'), errors]).toEqual([false, ['Unknown'], []])
    yield* Deferred.succeed(answer, undefined)
    yield* quiet
    expect([closed.now, yield* seenBy(handle, 'e'), errors]).toEqual([true, ['Unknown'], [new Replaced().message]])
  })))

// The older process has written nothing since the launch. The row is of a version that its program does not have.
test('a reading of a row that the program of a newer launch wrote fails with Unavailable, and stops the older process', () =>
  run(Effect.gen(function*() {
    const notes = yield* (yield* launch()).deploy(first, { keep: 'forever' })
    yield* notes.create('n', { requestId: 'c' })
    const next = note((last) => last, [{ projection: (json) => json }])
    const newer = yield* (yield* launch()).deploy(next, { keep: 'forever' })
    expect((yield* notes.read('n'))?.projection).toBe('a')
    expect(errors).toEqual([])
    yield* newer.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })
    const failed = yield* Effect.flip(notes.read('n'))
    expect(failed instanceof Unavailable && failed.cause).toBeInstanceOf(Replaced)
    expect(errors).toEqual([new Replaced().message])
  })))

/** What `call` failed with, where a newer launch holds the database, or what it gave instead. */
const replacedIn = (call: Effect.Effect<unknown, unknown>) =>
  Effect.map(Effect.exit(call), (exit) => {
    if (Exit.isSuccess(exit)) return exit.value
    const failed = Cause.squash(exit.cause)
    return failed instanceof Unavailable && failed.cause instanceof Replaced ? 'Unavailable' : failed
  })

/**
 * An older process and a newer launch on one database. The older one runs the toy, whose creation of `e` starts the
 * at-most-once run under `b`, and has armed the timer under `t`. Its runs wait until they are interrupted, which
 * `interrupted.count` counts. The newer launch deploys the toy with runs that wait for ever. Each statement of the
 * older process and of its fibers passes through `transformer`.
 */
const replacing = (options: LaunchOptions = {}, transformer: Statement.Transformer = (statement) => Effect.succeed(statement)) =>
  Effect.gen(function*() {
    const interrupted = { count: 0 }
    const runner: Runner = () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => interrupted.count++))
    const older = yield* launch(options)
    const before = yield* older.deploy(toy(firstToy, runner), { keep: { millis: 10 } }).pipe(
      Effect.provideService(Statement.CurrentTransformer, transformer),
    )
    yield* before.create('e', { requestId: 'creation' })
    yield* before.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
    yield* quiet
    const after = yield* (yield* launch({ sweep: 'none' })).deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    yield* quiet
    return { older, before, after, interrupted }
  })

// The newer launch's deploy takes the run under `b` as a crash left it. Nothing tells the older process, which
// steps nothing, so its run runs on and its reading waits until its next step.
// Who may act: a newer launch, in a wait.
test('a newer launch holds the database: the older process is refused at its next step and stops, and the newer is served', () =>
  run(Effect.gen(function*() {
    const { older, before, after, interrupted } = yield* replacing()
    const waiting = yield* Effect.forkChild(replacedIn(before.readAfter('e', 1_000)))
    yield* quiet
    expect([yield* seenBy(after, 'e'), interrupted.count, waiting.pollUnsafe(), errors]).toEqual([['Unknown'], 0, undefined, []])
    const start = { _tag: 'Start', key: 'd', nonce: 'd' } as const
    expect(yield* replacedIn(before.send('e', start, { requestId: 'd' }))).toBe('Unavailable')
    // The refusal stopped the process: its run is interrupted, and its reading fails as its step did.
    yield* quiet
    expect([interrupted.count, yield* Fiber.join(waiting), errors]).toEqual([1, 'Unavailable', [new Replaced().message]])
    // Every later call that steps or waits fails alike, a deploy dies, and a reading that does not wait is served.
    const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
      before.create('f', { requestId: 'creation' }),
      before.send('e', start, { requestId: 'd' }),
      before.resume('e'),
      before.readAfter('e', 0),
      before.reindex,
      before.sweep,
    ]
    for (const call of calls) expect(yield* replacedIn(call)).toBe('Unavailable')
    const deploy = older.deploy({ ...toy(firstToy, () => Effect.never), name: 'Second' }, { keep: 'forever' })
    expect(yield* replacedIn(deploy)).toBeInstanceOf(Replaced)
    expect((yield* before.read('e'))?.projection.applied).toEqual(['t'])
    expect((yield* before.query({ limit: 10 })).map(({ id }) => id)).toEqual(['e'])
    expect(yield* before.suspended).toEqual([])
    expect((yield* before.inspect('e'))?.state.applied).toEqual(['t'])
    // Nothing of the calls refused is stored, and the newer process applies the request sent again to it.
    expect(yield* after.read('f')).toBeNull()
    expect(yield* after.send('e', start, { requestId: 'd' })).toEqual({ _tag: 'Accepted' })
    expect((yield* after.read('e'))?.projection.applied).toEqual(['t', 'd'])
    expect(errors).toEqual([new Replaced().message])
  })))

/** What an older process writes first after a newer launch, but for a step, with what the caller of each is given. */
const firstWrites: Record<string, (process: Effect.Success<ReturnType<typeof replacing>>) => Effect.Effect<unknown>> = {
  'a reindex': ({ before }) => replacedIn(before.reindex),
  'a call of sweep': ({ before }) => replacedIn(before.sweep),
  'a sweep': () => Effect.as(TestClock.adjust(100), 'Unavailable'),
  'a deploy': ({ older }) =>
    Effect.map(
      replacedIn(older.deploy({ ...toy(firstToy, () => Effect.never), name: 'Second' }, { keep: 'forever' })),
      (failed) => failed instanceof Replaced ? 'Unavailable' : failed,
    ),
}

// Every transaction that writes reads the launch, so whichever comes first in the older process stops it.
for (const [name, writes] of Object.entries(firstWrites)) {
  test(`${name} of an older process is refused as a step is, and stops the process`, () =>
    run(Effect.gen(function*() {
      const process = yield* replacing({ sweep: { millis: 100 } })
      const waiting = yield* Effect.forkChild(replacedIn(process.before.readAfter('e', 1_000)))
      yield* quiet
      expect(yield* writes(process)).toBe('Unavailable')
      yield* quiet
      expect([process.interrupted.count, yield* Fiber.join(waiting)]).toEqual([1, 'Unavailable'])
      expect([errors, warnings]).toEqual([[new Replaced().message], []])
    })))
}

// The commit of `a` comes before the newer launch, and another step of the older process is refused before the process
// acts on it. The run that commit stored is the newer launch's.
test('a step whose process is replaced between its commit and its act leaves the process no run', () =>
  run(Effect.gen(function*() {
    const reached = yield* Deferred.make<void>()
    const go = yield* Deferred.make<void>()
    const armed = { now: false }
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'AfterCommit' || !armed.now) return Effect.void
        armed.now = false
        return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(go))
      })
    const scope = yield* Scope.make()
    const older = yield* Effect.provideService(launchProbed({ probe, drain: { millis: 1_000 } }), Scope.Scope, scope)
    const before = yield* older.deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    yield* before.create('b', { requestId: 'creation' })
    armed.now = true
    // The creation starts the at-most-once run under `b`, which a drain would wait for.
    const created = yield* Effect.forkChild(before.create('a', { requestId: 'creation' }))
    yield* Deferred.await(reached)
    yield* launch()
    expect(yield* replacedIn(before.send('b', { _tag: 'Refuse', nonce: 'r' }, { requestId: 'r' }))).toBe('Unavailable')
    yield* Deferred.succeed(go, undefined)
    expect(yield* Fiber.join(created)).toEqual({ _tag: 'Created' })
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* quiet
    expect(closing.pollUnsafe()).toBeDefined()
  })))

// The commit is given as failed after the newer launch, so the step owed for it is refused, and stays owed.
test('settled ends in a process that a newer launch replaced while it owed a step', () =>
  run(Effect.gen(function*() {
    const armed = { now: false }
    const sql = yield* SqlClient.SqlClient
    const newer = Effect.scoped(Effect.provideService(launch(), SqlClient.SqlClient, sql))
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'AfterCommit' || !armed.now) return Effect.void
        armed.now = false
        return Effect.andThen(newer, Effect.die(failure))
      })
    const older = yield* launchProbed({ probe })
    const handle = yield* older.deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    yield* handle.create('e', { requestId: 'creation' })
    armed.now = true
    yield* Effect.exit(handle.send('e', { _tag: 'Refuse', nonce: 'r' }, { requestId: 'r' }))
    yield* quiet
    expect(errors).toEqual([new Replaced().message])
    const settling = yield* Effect.forkChild(older.settled)
    yield* quiet
    expect(settling.pollUnsafe()).toBeDefined()
  })))

// The older process's next step is its waker's, at the time of the timer under `t`. The waker of each process reads
// the timer as due, and the newer one alone fires it.
test('a timer that comes due after a newer launch fires once, in the newer process, and the fire of the older stops it', () =>
  run(Effect.gen(function*() {
    let statements = 0
    const counting: Statement.Transformer = (statement) => Effect.sync(() => (statements++, statement))
    const options = { sweep: { millis: 100 } }
    const { before, after, interrupted } = yield* replacing(options, counting)
    const waiting = yield* Effect.forkChild(replacedIn(before.readAfter('e', 1_000)))
    yield* TestClock.adjust(10)
    yield* quiet
    const stop = after.send('e', { _tag: 'Stop', key: 't', nonce: 'stop' }, { requestId: 'stop' })
    // On a pool one process may hold the entity as the other tries it, which then tries again after the retry. The timer
    // would fire again by then, so the newer process drops it once it has fired.
    const rang = (yield* seenBy(after, 'e')).includes('Rang')
    if (!rang || interrupted.count === 0) {
      if (rang) yield* stop
      yield* TestClock.adjust(50)
      yield* quiet
    }
    expect(yield* seenBy(after, 'e')).toEqual(['Unknown', 'Rang'])
    expect([interrupted.count, yield* Fiber.join(waiting), errors]).toEqual([1, 'Unavailable', [new Replaced().message]])
    // The newer process drops the timer, which would fire again. The waker and the sweep of the older process
    // have stopped: it runs no statement at any time.
    yield* stop
    expect(statements).toBeGreaterThan(0)
    statements = 0
    yield* TestClock.adjust('1 hour')
    yield* quiet
    expect(statements).toBe(0)
  })))

// The older process's next step is the end of its droppable run, which the newer launch runs again.
test('the end of a run of the older process after a newer launch is refused, and stops the process', () =>
  run(Effect.gen(function*() {
    const answer = yield* Deferred.make<void>()
    const older = yield* launch()
    const before = yield* older.deploy(toy(firstToy, (operation) =>
      operation.key === 'd'
        ? Effect.as(Deferred.await(answer), { _tag: 'Done', run: operation, then: 'End' } as const)
        : Effect.never), { keep: 'forever' })
    yield* before.create('e', { requestId: 'creation' })
    yield* before.send('e', { _tag: 'Start', key: 'd', nonce: 'd' }, { requestId: 'd' })
    yield* quiet
    const runs: Array<string> = []
    const after = yield* (yield* launch()).deploy(
      toy(firstToy, (operation) => Effect.andThen(Effect.sync(() => runs.push(operation.key)), Effect.never)),
      { keep: 'forever' },
    )
    yield* quiet
    expect([runs, errors]).toEqual([['d'], []])
    yield* Deferred.succeed(answer, undefined)
    yield* quiet
    expect([yield* seenBy(after, 'e'), errors]).toEqual([['Unknown'], [new Replaced().message]])
    expect((yield* after.read('e'))?.projection.want).toEqual(['d'])
  })))

// The newer launch comes once the older process has made the indexes of its deploy and before it reads what to restart,
// so its restart of the entity is what finds the launch, and the deploy dies of the refusal.
test('a deploy of an older process that must restart an entity dies, since a newer launch holds the database', () =>
  run(Effect.gen(function*() {
    const creator = yield* Scope.make()
    const created = yield* Effect.provideService(launch(), Scope.Scope, creator)
    yield* (yield* created.deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })).create('e', { requestId: 'creation' })
    yield* Scope.close(creator, Exit.void)
    const older = yield* launch()
    const launching = Effect.provideContext(launch(), yield* Effect.context<SqlClient.SqlClient | Scope.Scope>())
    let newer: Runtime | undefined
    const replacingIt: Statement.Transformer = (statement) =>
      newer === undefined && statement.compile()[0].includes('due IS NULL')
        ? Effect.map(Effect.provideService(launching, Statement.CurrentTransformer, undefined), (launched) => (newer = launched, statement))
        : Effect.succeed(statement)
    const deploy = older.deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    expect(yield* replacedIn(Effect.provideService(deploy, Statement.CurrentTransformer, replacingIt))).toBeInstanceOf(Replaced)
    const after = yield* newer!.deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    yield* quiet
    expect([yield* seenBy(after, 'e'), errors]).toEqual([['Unknown'], [new Replaced().message]])
  })))

/** The reason of the defect that `effect` dies of, or what it gave instead. */
const refusal = (effect: Effect.Effect<unknown, unknown>) =>
  Effect.map(Effect.exit(effect), (exit) => {
    const died = Exit.isFailure(exit) ? Cause.squash(exit.cause) : exit.value
    return died instanceof InvariantDefect ? died.reason : died
  })

// The timers have stopped, so a program deployed during a drain would have no waker.
// Who may act: a deploy, in the drain.
test('a deploy during a drain is the launcher’s defect, and the drain goes on', () =>
  run(Effect.gen(function*() {
    const answer = yield* Deferred.make<void>()
    const { handle, runtime, closed, close } = yield* draining(answeredBy(answer))
    yield* close
    yield* quiet
    const second = runtime.deploy({ ...toy(firstToy, () => Effect.never), name: 'Second' }, { keep: 'forever' })
    expect(yield* refusal(second)).toBe("the runtime closes, and does not deploy 'Second'")
    expect(closed.now).toBe(false)
    yield* Deferred.succeed(answer, undefined)
    yield* quiet
    expect([closed.now, yield* seenBy(handle, 'e')]).toEqual([true, ['Done']])
  })))

// Who may act: a deploy, once closed.
test('a deploy once the scope has closed is the launcher’s defect', () =>
  run(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    yield* Scope.close(scope, Exit.void)
    expect(yield* refusal(runtime.deploy(first, { keep: 'forever' })))
      .toBe(`the runtime closes, and does not deploy '${first.name}'`)
  })))

// An operation that a closed runtime stored would run nowhere, and the next process would give `unknown` to an
// at-most-once one that never ran. The next process finds nothing of the calls refused, and is served.
// Who may act: a caller, once closed.
// Who may act: a newer launch, once closed.
test('once the scope has closed a call that steps is its caller’s defect and runs no statement, and a read is served', () =>
  run(Effect.gen(function*() {
    let statements = 0
    const counting: Statement.Transformer = (statement) => Effect.sync(() => (statements++, statement))
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const handle = yield* runtime.deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    yield* handle.create('e', { requestId: 'creation' })
    yield* Scope.close(scope, Exit.void)
    const start = { _tag: 'Start', key: 'd', nonce: 'd' } as const
    const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
      handle.create('f', { requestId: 'creation' }),
      handle.send('e', start, { requestId: 'd' }),
      handle.resume('e'),
    ]
    for (const call of calls) {
      expect(yield* refusal(Effect.provideService(call, Statement.CurrentTransformer, counting)))
        .toBe('the runtime has closed, and steps no entity')
    }
    expect(statements).toBe(0)
    const read = Effect.provideService(handle.read('e'), Statement.CurrentTransformer, counting)
    expect((yield* read)?.projection.applied).toEqual([])
    expect(statements).toBeGreaterThan(0)
    const next = yield* (yield* launch()).deploy(toy(firstToy, () => Effect.never), { keep: 'forever' })
    yield* quiet
    expect(yield* next.read('f')).toBeNull()
    expect(yield* next.send('e', start, { requestId: 'd' })).toEqual({ _tag: 'Accepted' })
  })))

test('a drain that is no non-negative integer of milliseconds is the launcher’s defect', () =>
  run(Effect.gen(function*() {
    for (const [drain, shown] of [[{ millis: -1 }, '{"millis":-1}'], [{ millis: 1.5 }, '{"millis":1.5}'], [null, 'null']] as const) {
      const exit = yield* Effect.exit(Effect.scoped(launch({ drain: drain as { millis: number } })))
      const died = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
      expect(died instanceof InvariantDefect ? died.reason : died)
        .toBe(`the drain is ${shown}, which is no non-negative integer of millis`)
    }
    yield* Effect.scoped(launch({ drain: { millis: 0 } }))
  })))

/** Creates a note as it acquires a resource, a region no interruption reaches. It tells `told` of a defect it is given. */
const acquiring = (told: Array<unknown>) => program({
  state: Schema.Struct({ noted: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Touch', {}),
  internal: Schema.TaggedStruct('Noted', {}),
  operation: Schema.TaggedStruct('Note', {}),
  projection: Schema.Boolean,
})({
  name: 'Acquiring',
  keys: ['note'],
  init: () => ({ noted: false }),
  update: (message) => (state) => (message._tag === 'Touch' ? state : { noted: true }),
  work: ({ noted }) => (noted ? noWork : { note: { _tag: 'Note' } as const }),
  operations: {
    Note: operation(() =>
      Effect.acquireUseRelease(
        Effect.catchDefect(create(first, 'n', 'note'), (defect) => Effect.sync(() => void told.push(defect))),
        () => Effect.succeed({ _tag: 'Noted' } as const),
        () => Effect.void,
      )),
  },
  project: ({ noted }) => noted,
})

test('the closing of the scope ends over an operation that acquires by a send to a program not deployed', () =>
  run(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), Scope.Scope, scope)
    const told: Array<unknown> = []
    const handle = yield* runtime.deploy(acquiring(told), { keep: 'forever' })
    yield* handle.create('a', { requestId: 'create' })
    yield* quiet
    const closing = yield* Effect.forkDetach(Scope.close(scope, Exit.void))
    yield* quiet
    yield* TestClock.adjust('1 minute')
    yield* quiet
    expect(closing.pollUnsafe()).toBeDefined()
    // The end of the process is no defect of the receiver's, which a runner may handle.
    expect(told).toEqual([])
  })), 60_000)

// Another creation of the note holds it as the scope closes, so the send of the run waits for its turn. The closing waits
// for neither, and a runner that handles the receiver's defects is told of none.
test('a send that waits for another step as the runtime closes ends, and gives its runner no defect', () =>
  run(Effect.gen(function*() {
    const held = yield* Deferred.make<void>()
    const go = yield* Deferred.make<void>()
    let noting: Effect.Effect<unknown> = Effect.void
    const probe = (point: Point, { id }: Readonly<{ id: string }>) =>
      id === 'a' && point === 'AfterCommit'
        // The run of `a` starts after this commit, and finds the note held.
        ? Effect.andThen(Effect.forkDetach(noting), Deferred.await(held))
        : id === 'n' && point === 'BeforeCommit'
        ? Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(go))
        : Effect.void
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed({ sweep: 'none', probe }), Scope.Scope, scope)
    const told: Array<unknown> = []
    noting = Effect.exit((yield* runtime.deploy(first, { keep: 'forever' })).create('n', { requestId: 'create' }))
    const handle = yield* runtime.deploy(acquiring(told), { keep: 'forever' })
    yield* handle.create('a', { requestId: 'create' })
    yield* quietBeside(1)
    const closing = yield* Effect.forkDetach(Scope.close(scope, Exit.void))
    yield* quietBeside(1)
    expect(closing.pollUnsafe()).toBeDefined()
    yield* Deferred.succeed(go, undefined)
    yield* quiet
    expect(told).toEqual([])
  })), 60_000)

// The step claims the run it starts before its commit, and `settled` looks while the commit waits. The commit then
// fails, and the run leaves with no fiber to end, so only the transaction can tell `settled` to look again.
test('settled ends when the commit of a step that started an operation fails', () =>
  run(Effect.gen(function*() {
    const held = yield* Deferred.make<void>()
    const gate = yield* Deferred.make<void>()
    const armed = { now: false }
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'BeforeCommit' || !armed.now) return Effect.void
        armed.now = false
        return Deferred.succeed(held, undefined).pipe(
          Effect.andThen(Deferred.await(gate)),
          Effect.andThen(Effect.die(failure)),
        )
      })
    const runtime = yield* launchProbed({ probe })
    const handle = yield* runtime.deploy(toy(firstToy, (operation) =>
      operation.key === 'b' ? Effect.succeed({ _tag: 'Done', run: operation, then: 'End' } as const) : Effect.never), { keep: 'forever' })
    yield* handle.create('e', { requestId: 'creation' })
    yield* quiet
    armed.now = true
    const sending = yield* Effect.forkChild(Effect.exit(
      handle.send('e', { _tag: 'Start', key: 'd', nonce: 'd' }, { requestId: 'd' }),
    ))
    yield* Deferred.await(held)
    const settled = { now: false }
    yield* Effect.forkChild(Effect.andThen(runtime.settled, Effect.sync(() => (settled.now = true))))
    yield* quietBeside(1)
    expect(settled.now).toBe(false)
    yield* Deferred.succeed(gate, undefined)
    expect(Exit.isFailure(yield* Fiber.join(sending))).toBe(true)
    yield* quiet
    expect(settled.now).toBe(true)
  })))

/**
 * A program whose entity holds a timer far ahead, and rejects every message, so that a message stores nothing of its
 * entity but its reply.
 */
const far = program({
  state: Schema.Struct({}),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Ping', {}),
  internal: Schema.TaggedStruct('Due', {}),
  projection: Schema.Null,
})({
  name: 'Far',
  keys: ['due'],
  init: () => ({}),
  update: () => () => reject,
  work: () => ({ due: timer(DateTime.makeUnsafe(2 ** 50), { _tag: 'Due' }) }),
  project: () => null,
})

/** The ids of the entities of `Far` whose timer is stored. */
const armedOf = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ id: string }>`SELECT id FROM effecttea_entity_keys WHERE name = 'Far' ORDER BY id`
  return rows.map(({ id }) => id)
}).pipe(Effect.orDie)

// A process forgets an entity it activated once 10 000 others were stepped after it. A forgotten entity is activated
// again at its next transaction, which arms anew the timer its program gives and no row stores. The bound is the
// process's, which no dialect changes, and 10 001 creations take seconds on PGlite, so the test runs on SQLite.
test('a process remembers the last 10 000 entities it stepped, and activates again one it forgot', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch({ sweep: 'none' })
    const handle = yield* runtime.deploy(far, { keep: 'forever' })
    yield* handle.create('a', { requestId: 'c' })
    yield* handle.create('b', { requestId: 'c' })
    for (let other = 0; other < 9_999; other++) yield* handle.create(`o${other}`, { requestId: 'c' })
    // The process remembers `b` and the 9 999 after it, and has forgotten `a`. The step of `b` comes first, since the
    // step of `a` makes the process forget the oldest it remembers.
    yield* Effect.orDie(sql`DELETE FROM effecttea_entity_keys WHERE name = 'Far' AND id IN ('a', 'b')`)
    for (const id of ['b', 'a']) {
      expect(yield* handle.send(id, { _tag: 'Ping' }, { requestId: 'p' }))
        .toEqual({ _tag: 'Rejected', reason: null })
    }
    expect((yield* armedOf).filter((id) => id === 'a' || id === 'b')).toEqual(['a'])
  })).pipe(Effect.provide([client('sqlite'), TestClock.layer()]), quietly)), 120_000)

/** The client of the database `sql` holds, which says it speaks MySQL. */
const speakingMysql = (sql: SqlClient.SqlClient): SqlClient.SqlClient =>
  new Proxy(sql, {
    get: (target, property, receiver) =>
      property === 'onDialect'
        ? (cases: Readonly<{ mysql: () => unknown }>) => cases.mysql()
        : property === 'withoutTransforms'
        ? () => receiver
        : Reflect.get(target, property, receiver),
  })

test('a launch on a client of a dialect the storage does not speak is the launcher’s defect, and makes no table', () =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const exit = yield* Effect.exit(Effect.provideService(launch(), SqlClient.SqlClient, speakingMysql(sql)))
      const died = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
      expect(died instanceof InvariantDefect ? died.reason : died)
        .toBe('the storage speaks SQLite and PostgreSQL, and the client speaks mysql')
      const tables = yield* Effect.orDie(sql.onDialect({
        sqlite: () => sql<{ name: string }>`SELECT name FROM sqlite_master WHERE name LIKE 'effecttea%'`,
        pg: () => sql<{ name: string }>`SELECT tablename AS name FROM pg_tables WHERE tablename LIKE 'effecttea%'`,
        mysql: () => Effect.succeed([]),
        mssql: () => Effect.succeed([]),
        clickhouse: () => Effect.succeed([]),
      }))
      expect(tables).toEqual([])
    })).pipe(Effect.provide(clientOf(dialect))))))

/** What a client given renames: the columns of its results, and the identifiers of its statements. */
const renames = { transformResultNames: Str.snakeToCamel, transformQueryNames: (name: string) => `${name}_renamed` }
const renaming: Readonly<Record<Dialect, Layer.Layer<SqlClient.SqlClient>>> = {
  sqlite: Layer.orDie(SqliteClient.layer({ filename: ':memory:', ...renames })),
  pg: server === undefined
    ? Layer.orDie(PgliteClient.layer(renames))
    : Layer.unwrap(Effect.map(database(server), (url) => pool(url, renames))),
}

test('a client that renames its columns and its tables serves an entity on the tables the storage names', () =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const notes = yield* (yield* launch()).deploy(first, { keep: 'forever', outbox: true })
      yield* notes.create('n', { requestId: 'create' })
      expect(yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'set' })).toEqual({ _tag: 'Accepted' })
      expect(yield* notes.reindex).toEqual({ written: 1, failed: [] })
      expect(yield* notes.sweep).toBe(0)
      expect((yield* notes.query({ limit: 10 })).map(({ projection }) => projection)).toEqual(['b'])
      // `check` reads the migrations of the tables by their name in the text of a statement.
      expect(yield* check(first, { limit: 1 })).toMatchObject({ active: { checked: 1, failing: 0 } })
      yield* launch()
    })).pipe(Effect.provide(renaming[dialect]), quietly))))
