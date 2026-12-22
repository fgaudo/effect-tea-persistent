/**
 * `read` of a handle: the step a reading bears, and the reading that waits for a step past the one before. Each
 * test runs on SQLite and on PostgreSQL, under the test's clock, so that only a move of the clock lets the runtime
 * look at the database.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Clock from 'effect/Clock'
import type * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError, Statement } from 'effect/sql'
import { TestClock } from 'effect/testing'
import * as Deferred from 'effect/Deferred'
import { first as firstToy, toy } from './machine.test_histories.ts'
import { InvariantDefect } from './program.ts'
import { launch } from './runtime.ts'
import { first } from './runtime.test_note.ts'
import { clientOf, dialects, quiet, quietly } from './runtime.test_shared.ts'
import { onEach } from './storage.test_databases.ts'

const set = (value: string) => ({ _tag: 'Set', value }) as const

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(
      Effect.scoped(Effect.orDie(body)).pipe(Effect.provide([clientOf(dialect), TestClock.layer()]), quietly),
    ))

/** The reason of the defect `effect` dies with. */
const defect = (effect: Effect.Effect<unknown, unknown>) =>
  Effect.map(Effect.exit(effect), (exit) => {
    const died = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
    return died instanceof InvariantDefect ? died.reason : died
  })

test('a reading bears the step of the last step that changed the projection, and a query bears it too', () =>
  run(Effect.gen(function*() {
    const notes = yield* (yield* launch()).deploy(first, { keep: 'forever' })
    expect(yield* notes.read('n')).toBeNull()
    yield* notes.create('n', { requestId: 'c' })
    expect(yield* notes.read('n')).toEqual({ step: 1, projection: 'a' })
    yield* notes.send('n', set('b'), { requestId: 'r1' })
    expect(yield* notes.read('n')).toEqual({ step: 2, projection: 'b' })
    // A step that changes the state alone, and one that stores the reply of a rejection, write the entity and leave
    // the step of its reading.
    yield* notes.send('n', { _tag: 'Touch' }, { requestId: 'r2' })
    yield* notes.send('n', { _tag: 'Refuse' }, { requestId: 'r3' })
    expect(yield* notes.read('n')).toEqual({ step: 2, projection: 'b' })
    yield* notes.send('n', set('c'), { requestId: 'r4' })
    expect(yield* notes.read('n')).toEqual({ step: 5, projection: 'c' })
    expect(yield* notes.query({ limit: 10 })).toEqual([{ id: 'n', step: 5, projection: 'c', indexes: {} }])
  })))

// The clock never moves, so the runtime never looks at the database: the step itself ends the wait.
test('a reading that waits is given what the next step that changes the projection leaves, as it commits', () =>
  run(Effect.gen(function*() {
    const notes = yield* (yield* launch()).deploy(first, { keep: 'forever' })
    yield* notes.create('n', { requestId: 'c' })
    const waiting = yield* Effect.forkChild(notes.readAfter('n', 1))
    yield* quiet
    expect(waiting.pollUnsafe()).toBeUndefined()
    // A step that leaves the projection ends no wait.
    yield* notes.send('n', { _tag: 'Touch' }, { requestId: 'r1' })
    yield* notes.send('n', { _tag: 'Refuse' }, { requestId: 'r2' })
    yield* quiet
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* notes.send('n', set('b'), { requestId: 'r3' })
    expect(yield* Fiber.join(waiting)).toEqual({ step: 4, projection: 'b' })
    // A reading after a step the entity is past waits for nothing, and one after its last step waits again.
    expect(yield* notes.readAfter('n', 1)).toEqual({ step: 4, projection: 'b' })
    const again = yield* Effect.forkChild(notes.readAfter('n', 4))
    yield* quiet
    expect(again.pollUnsafe()).toBeUndefined()
    yield* Fiber.interrupt(again)
  })))

// On a pool a step may commit after the snapshot of a reading and before the reading waits. The test runs that step
// in place of the reading's statement, and runs the statement blind to the entity, as a snapshot taken before the
// commit reads. The clock never moves, so only the step's own signal ends the wait.
// Who may act: a caller, in a wait.
test('a step that commits while a reading reads ends the wait the reading then begins', () =>
  run(Effect.gen(function*() {
    const notes = yield* (yield* launch()).deploy(first, { keep: 'forever' })
    yield* notes.create('n', { requestId: 'c' })
    const armed = { now: true }
    const blind: Statement.Transformer = (statement, sql) =>
      Effect.gen(function*() {
        const [text, params] = statement.compile()
        if (!armed.now || !text.includes('FROM effecttea_projections')) return statement
        armed.now = false
        yield* notes.send('n', set('b'), { requestId: 'r' }).pipe(
          Effect.orDie,
          Effect.provideService(Statement.CurrentTransformer, undefined),
        )
        return sql.unsafe(text.replace('WHERE name = ', `WHERE id <> 'n' AND name = `), params)
      })
    const read = notes.readAfter('n', 1).pipe(Effect.provideService(Statement.CurrentTransformer, blind))
    expect(yield* read).toEqual({ step: 2, projection: 'b' })
    expect(armed.now).toBe(false)
  })))

// The step of an operation's fiber and the fire of the waker tell the readings as a caller's step does.
// Who may act: an operation's fiber, in a wait.
// Who may act: the waker, in a wait.
test('a reading that waits is given what the end of an operation leaves, and then what a timer that fires leaves', () =>
  run(Effect.gen(function*() {
    const answer = yield* Deferred.make<void>()
    const entity = yield* (yield* launch()).deploy(toy(firstToy, (run) =>
      Effect.as(Deferred.await(answer), { _tag: 'Done', run, then: 'End' } as const)), { keep: 'forever' })
    yield* entity.create('e', { requestId: 'c' })
    yield* entity.send('e', { _tag: 'Start', key: 't', nonce: 't' }, { requestId: 't' })
    const before = (yield* entity.read('e'))?.step ?? 0
    const ended = yield* Effect.forkChild(entity.readAfter('e', before))
    yield* quiet
    expect(ended.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(answer, undefined)
    const done = yield* Fiber.join(ended)
    expect(done.projection.seen.map(({ tag }) => tag)).toEqual(['Done'])
    const fired = yield* Effect.forkChild(entity.readAfter('e', done.step))
    yield* quiet
    expect(fired.pollUnsafe()).toBeUndefined()
    yield* TestClock.adjust(10)
    expect((yield* Fiber.join(fired)).projection.seen.map(({ tag }) => tag)).toEqual(['Done', 'Rang'])
  })))

test('a reading after no step waits for the creation of its entity', () =>
  run(Effect.gen(function*() {
    const notes = yield* (yield* launch()).deploy(first, { keep: 'forever' })
    const waiting = yield* Effect.forkChild(notes.readAfter('n', 0))
    yield* quiet
    expect(waiting.pollUnsafe()).toBeUndefined()
    // The creation of another entity ends no wait of this one.
    yield* notes.create('m', { requestId: 'c' })
    yield* quiet
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* notes.create('n', { requestId: 'c' })
    expect(yield* Fiber.join(waiting)).toEqual({ step: 1, projection: 'a' })
  })))

// The older process steps nothing after the newer launch, so it is not refused, and its look reads the newer one's step.
// Who may act: the look, in a wait.
// Who may act: a newer launch, in a wait.
test('a step of a newer launch ends the wait of the older process at its next look, and not before', () =>
  run(Effect.gen(function*() {
    const notes = yield* (yield* launch({ look: { millis: 500 } })).deploy(first, { keep: 'forever' })
    yield* notes.create('n', { requestId: 'c' })
    const others = yield* (yield* launch()).deploy(first, { keep: 'forever' })
    const waiting = yield* Effect.forkChild(notes.readAfter('n', 1))
    yield* quiet
    yield* others.send('n', set('b'), { requestId: 'r' })
    yield* TestClock.adjust(499)
    yield* quiet
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* TestClock.adjust(1)
    expect(yield* Fiber.join(waiting)).toEqual({ step: 2, projection: 'b' })
  })))

// The note holds no timer and the launch sweeps nothing, so every sleep of the deployment's fibers is a look's.
// Who may act: a caller, in a wait.
test('nothing looks at the database, nor sleeps, while no reading waits, and a reading interrupted leaves none', () =>
  run(Effect.gen(function*() {
    let looks = 0
    let sleeps = 0
    const counting: Statement.Transformer = (statement) =>
      Effect.sync(() => {
        if (statement.compile()[0].includes('SELECT id, step FROM effecttea_projections')) looks++
        return statement
      })
    const clock = yield* Clock.Clock
    const sleeping: Clock.Clock = Object.create(clock, {
      sleep: { value: (duration: Duration.Duration) => Effect.andThen(Effect.sync(() => sleeps++), clock.sleep(duration)) },
    })
    const runtime = yield* launch({ look: { millis: 500 }, sweep: 'none' })
    const notes = yield* runtime.deploy(first, { keep: 'forever' }).pipe(
      Effect.provideService(Statement.CurrentTransformer, counting),
      Effect.provideService(Clock.Clock, sleeping),
    )
    yield* notes.create('n', { requestId: 'c' })
    yield* TestClock.adjust('10 seconds')
    yield* quiet
    expect([looks, sleeps]).toEqual([0, 0])
    const waiting = yield* Effect.forkChild(notes.readAfter('n', 1))
    const other = yield* Effect.forkChild(notes.readAfter('m', 0))
    yield* quiet
    // Each look is a move of the clock, since a look that waits on its statement sleeps from the time it ends at.
    const look = Effect.andThen(TestClock.adjust(500), quiet)
    yield* look
    expect([looks, sleeps]).toEqual([1, 2])
    // The reading of one entity ends, and the look goes on for the reading of the other.
    yield* Fiber.interrupt(waiting)
    yield* look
    expect([looks, sleeps]).toEqual([2, 3])
    yield* Fiber.interrupt(other)
    // The sleep under way ends, finds no reading, and is the last.
    yield* TestClock.adjust('10 seconds')
    yield* quiet
    expect([looks, sleeps]).toEqual([2, 3])
  })))

// A look reads the entity at the step the reading waits past. A look that ended that wait would read the projection
// again at each look, and wait again.
test('a look that finds the entity at the step a reading waits past leaves the wait, and reads nothing more', () =>
  run(Effect.gen(function*() {
    let readings = 0
    const counting: Statement.Transformer = (statement) =>
      Effect.sync(() => {
        if (statement.compile()[0].includes('SELECT id, projection, indexes, version, step FROM')) readings++
        return statement
      })
    const notes = yield* (yield* launch({ look: { millis: 500 }, sweep: 'none' })).deploy(first, { keep: 'forever' })
    yield* notes.create('n', { requestId: 'c' })
    const waiting = yield* Effect.forkChild(
      Effect.provideService(notes.readAfter('n', 1), Statement.CurrentTransformer, counting),
    )
    yield* quiet
    for (let look = 0; look < 3; look++) yield* Effect.andThen(TestClock.adjust(500), quiet)
    expect(waiting.pollUnsafe()).toBeUndefined()
    expect(readings).toBe(1)
    yield* Fiber.interrupt(waiting)
  })))

// Who may act: the look, in a wait.
test('a look that fails in the database ends no wait, and the next look ends it', () =>
  run(Effect.gen(function*() {
    const failing = { now: true }
    const failure = new SqlError.SqlError({
      reason: new SqlError.UnknownError({ cause: null, message: 'the statement failed' }),
    })
    const once: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        if (!failing.now || !statement.compile()[0].includes('SELECT id, step FROM effecttea_projections')) {
          return Effect.succeed(statement)
        }
        failing.now = false
        return Effect.die(failure)
      })
    const notes = yield* (yield* launch({ look: { millis: 500 } })).deploy(first, { keep: 'forever' }).pipe(
      Effect.provideService(Statement.CurrentTransformer, once),
    )
    yield* notes.create('n', { requestId: 'c' })
    const others = yield* (yield* launch()).deploy(first, { keep: 'forever' })
    const waiting = yield* Effect.forkChild(notes.readAfter('n', 1))
    yield* quiet
    yield* others.send('n', set('b'), { requestId: 'r' })
    yield* TestClock.adjust(500)
    yield* quiet
    expect(failing.now).toBe(false)
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* TestClock.adjust(500)
    expect(yield* Fiber.join(waiting)).toEqual({ step: 2, projection: 'b' })
  })))

// Who may act: a caller, once closed.
// Who may act: the closing of the scope, in a wait.
test('the closing of the scope the runtime was launched in interrupts a reading that waits, and one begun after', () =>
  run(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const notes = yield* Effect.provideService(runtime.deploy(first, { keep: 'forever' }), Scope.Scope, scope)
    yield* notes.create('n', { requestId: 'c' })
    const waiting = yield* Effect.forkChild(notes.readAfter('n', 1))
    yield* quiet
    yield* Scope.close(scope, Exit.void)
    const interrupted = (exit: Exit.Exit<unknown, unknown>) => Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
    expect(interrupted(yield* Fiber.await(waiting))).toBe(true)
    const after = yield* Effect.forkChild(notes.readAfter('n', 1))
    expect(interrupted(yield* Fiber.await(after))).toBe(true)
  })))

test('a step to read after that is no non-negative integer, or a reading that waits within a transaction, is the caller’s defect', () =>
  run(Effect.gen(function*() {
    const notes = yield* (yield* launch()).deploy(first, { keep: 'forever' })
    yield* notes.create('n', { requestId: 'c' })
    for (const after of [-1, 1.5, Number.NaN, 2 ** 53]) {
      expect(yield* defect(notes.readAfter('n', after)))
        .toBe(`the reading is after ${after}, which is no non-negative integer`)
    }
    // A reading that waits within a transaction would hold its connection, and on SQLite the one writer, which the
    // step it waits for needs. A reading that waits for nothing is allowed there.
    const sql = yield* SqlClient.SqlClient
    expect(yield* defect(Effect.orDie(sql.withTransaction(notes.readAfter('n', 0)))))
      .toBe('the call runs within a transaction of the client of the runtime')
    expect(yield* Effect.orDie(sql.withTransaction(notes.read('n')))).toEqual({ step: 1, projection: 'a' })
  })))
