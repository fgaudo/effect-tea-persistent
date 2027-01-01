/**
 * `read` of a handle: the step a reading bears, and the reading that waits for a step past the one before. Each
 * test runs on SQLite and on PostgreSQL, under the test's clock, so that a wait that ends with no move of the clock
 * was ended by a step.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Clock from 'effect/Clock'
import type * as Duration from 'effect/Duration'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Scope from 'effect/Scope'
import { SqlClient, Statement } from 'effect/sql'
import { TestClock } from 'effect/testing'
import * as Deferred from 'effect/Deferred'
import { first as firstToy, toy } from './machine.test_histories.ts'
import { InvariantDefect } from './program.ts'
import { join } from 'node:path'
import * as Process from './process.ts'
import { launch, launchProbed, type Point, Replaced, Unavailable } from './runtime.ts'
import { first, note } from './runtime.test_note.ts'
import { failure, onTestClock, quiet } from './runtime.test_shared.ts'
import { createTables } from './storage.ts'

const set = (value: string) => ({ _tag: 'Set', value }) as const

/** The reason of the defect `effect` dies with. */
const defect = (effect: Effect.Effect<unknown, unknown>) =>
  Effect.map(Effect.exit(effect), (exit) => {
    const died = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
    return died instanceof InvariantDefect ? died.reason : died
  })

test('a reading bears the step of the last step that changed the projection, and a query bears it too', () =>
  onTestClock(Effect.gen(function*() {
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

// An application reads this table by its own SQL, so its columns are of the contract.
test('the table of the projections holds what a step showed, as its version wrote it, until a step or a reindex', () =>
  onTestClock(Effect.gen(function*() {
    const rows = Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const read = yield* sql<{ name: string; id: string; step: number; version: number; projection: string }>`
        SELECT name, id, step, version, projection FROM effecttea_projections ORDER BY id`
      // `@effect/sql-pg` gives a `BIGINT` as a bigint.
      return read.map(({ name, id, step, version, projection }) =>
        [name, id, Number(step), Number(version), JSON.parse(projection)])
    })
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const notes = yield* Effect.provideService(runtime.deploy(first, { keep: 'forever' }), Scope.Scope, scope)
    yield* notes.create('m', { requestId: 'm' })
    yield* notes.create('n', { requestId: 'n' })
    yield* notes.send('n', set('b'), { requestId: 'r1' })
    // A step that changes the state alone leaves the `step` of the row.
    yield* notes.send('n', { _tag: 'Touch' }, { requestId: 'r2' })
    expect(yield* rows).toEqual([['Note', 'm', 1, 1, 'a'], ['Note', 'n', 2, 1, 'b']])
    yield* Scope.close(scope, Exit.void)
    const later = yield* (yield* launch()).deploy(note((last) => last.toUpperCase(), [{}]), { keep: 'forever' })
    yield* later.send('n', set('c'), { requestId: 'r3' })
    expect(yield* rows).toEqual([['Note', 'm', 1, 1, 'a'], ['Note', 'n', 4, 2, 'C']])
    yield* later.reindex
    expect(yield* rows).toEqual([['Note', 'm', 1, 2, 'A'], ['Note', 'n', 4, 2, 'C']])
  })))

test('a reading that waits is given what the next step that changes the projection leaves, as it commits', () =>
  onTestClock(Effect.gen(function*() {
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
  onTestClock(Effect.gen(function*() {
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
  onTestClock(Effect.gen(function*() {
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
  onTestClock(Effect.gen(function*() {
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

/** Counts each reading of a projection among the statements it is given. */
const countingReadings = () => {
  const counted = { readings: 0 }
  const transformer: Statement.Transformer = (statement) =>
    Effect.sync(() => {
      if (statement.compile()[0].includes('FROM effecttea_projections')) counted.readings++
      return statement
    })
  return { counted, transformer }
}

/**
 * The note `n`, created, and a reading that waits past its first step, which counts what it reads. Once `plan` holds
 * a transaction's end, the next transaction ends so: `Lost` commits and is given as failed, `Failed` fails in the
 * database before its commit, and `Dies` dies there, as on a row no migration reads.
 */
const losing = Effect.gen(function*() {
  const plan: Array<'Lost' | 'Failed' | 'Dies'> = []
  const probe = (point: Point) =>
    Effect.suspend(() => {
      const next = plan[0]
      if (next === undefined || point !== (next === 'Lost' ? 'AfterCommit' : 'BeforeCommit')) return Effect.void
      plan.shift()
      return Effect.die(next === 'Dies' ? new Error('the step died') : failure)
    })
  const notes = yield* (yield* launchProbed({ probe, retry: { millis: 100 } })).deploy(first, { keep: 'forever' })
  yield* notes.create('n', { requestId: 'c' })
  const { counted, transformer } = countingReadings()
  const waiting = yield* Effect.forkChild(
    Effect.provideService(notes.readAfter('n', 1), Statement.CurrentTransformer, transformer),
  )
  yield* quiet
  expect(counted.readings).toBe(1)
  return { plan, notes, waiting, counted }
})

// The process acts on nothing of a commit given as failed, so the step that committed tells no reading. The clock
// never moves, and the caller does not send again, so only the step the waker owes the entity ends the wait.
// Who may act: the waker, in a wait.
test('a commit given as failed ends the wait of a reading, with no other call and no move of the clock', () =>
  onTestClock(Effect.gen(function*() {
    const { plan, notes, waiting } = yield* losing
    plan.push('Lost')
    expect(Exit.isFailure(yield* Effect.exit(notes.send('n', set('b'), { requestId: 'r' })))).toBe(true)
    expect(yield* Fiber.join(waiting)).toEqual({ step: 2, projection: 'b' })
    // A creation whose commit was given as failed ends the wait for the creation.
    const created = yield* Effect.forkChild(notes.readAfter('m', 0))
    yield* quiet
    plan.push('Lost')
    expect(Exit.isFailure(yield* Effect.exit(notes.create('m', { requestId: 'c' })))).toBe(true)
    expect(yield* Fiber.join(created)).toEqual({ step: 1, projection: 'a' })
  })))

test('a commit given as failed that left the projection costs a reading that waits one read, and ends no wait', () =>
  onTestClock(Effect.gen(function*() {
    const { plan, notes, waiting, counted } = yield* losing
    plan.push('Lost')
    yield* Effect.exit(notes.send('n', { _tag: 'Touch' }, { requestId: 'r' }))
    yield* quiet
    expect([plan.length, counted.readings, waiting.pollUnsafe()]).toEqual([0, 2, undefined])
    // The reading waits on, and the next step that changes the projection ends its wait.
    yield* notes.send('n', set('b'), { requestId: 's' })
    expect(yield* Fiber.join(waiting)).toEqual({ step: 3, projection: 'b' })
  })))

// While the database fails, a reading woken would fail with it, so the wait ends once the owed step has committed.
test('a step owed that fails in the database leaves the reading waiting, and ends its wait at the retry', () =>
  onTestClock(Effect.gen(function*() {
    const { plan, notes, waiting, counted } = yield* losing
    plan.push('Lost', 'Failed')
    yield* Effect.exit(notes.send('n', set('b'), { requestId: 'r' }))
    yield* quiet
    expect([plan.length, counted.readings, waiting.pollUnsafe()]).toEqual([0, 1, undefined])
    yield* TestClock.adjust(100)
    expect(yield* Fiber.join(waiting)).toEqual({ step: 2, projection: 'b' })
  })))

test('a step owed that dies, whose entity is passed over, ends the wait of a reading', () =>
  onTestClock(Effect.gen(function*() {
    const { plan, notes, waiting } = yield* losing
    plan.push('Lost', 'Dies')
    yield* Effect.exit(notes.send('n', set('b'), { requestId: 'r' }))
    expect(yield* Fiber.join(waiting)).toEqual({ step: 2, projection: 'b' })
    expect(plan).toEqual([])
  })))

// Nothing tells the older process of the newer launch before it next writes, which here is a caller's step. Its sweep
// would write too.
// Who may act: a newer launch, in a wait.
test('a step of a newer launch ends no wait of the older process, whose own next step fails the reading', () =>
  onTestClock(Effect.gen(function*() {
    const notes = yield* (yield* launch({ sweep: 'none' })).deploy(first, { keep: 'forever' })
    yield* notes.create('n', { requestId: 'c' })
    const others = yield* (yield* launch()).deploy(first, { keep: 'forever' })
    const waiting = yield* Effect.forkChild(notes.readAfter('n', 1))
    yield* quiet
    yield* others.send('n', set('b'), { requestId: 'r' })
    yield* TestClock.adjust('1 hour')
    yield* quiet
    expect(waiting.pollUnsafe()).toBeUndefined()
    // A reading that begins there is given the newer one's step, which it finds as it reads.
    expect(yield* notes.readAfter('n', 1)).toEqual({ step: 2, projection: 'b' })
    yield* Effect.exit(notes.send('n', set('c'), { requestId: 's' }))
    const failed = yield* Effect.flip(Fiber.join(waiting))
    expect(failed instanceof Unavailable && failed.cause).toBeInstanceOf(Replaced)
  })))

// The note holds no timer and the launch sweeps nothing, so a sleep or a statement counted here would be the wait's own.
// Who may act: a caller, in a wait.
test('a reading that waits reads the database once and never sleeps, however long it waits', () =>
  onTestClock(Effect.gen(function*() {
    let statements = 0
    let sleeps = 0
    const counting: Statement.Transformer = (statement) => Effect.sync(() => (statements++, statement))
    const clock = yield* Clock.Clock
    const sleeping: Clock.Clock = Object.create(clock, {
      sleep: { value: (duration: Duration.Duration) => Effect.andThen(Effect.sync(() => sleeps++), clock.sleep(duration)) },
    })
    // The fibers of the deployment and the reading run with the context they are begun in.
    const counted = <A, E>(effect: Effect.Effect<A, E>) =>
      effect.pipe(
        Effect.provideService(Statement.CurrentTransformer, counting),
        Effect.provideService(Clock.Clock, sleeping),
      )
    const notes = yield* counted((yield* launch({ sweep: 'none' })).deploy(first, { keep: 'forever' }))
    yield* notes.create('n', { requestId: 'c' })
    yield* quiet
    statements = 0
    const waiting = yield* Effect.forkChild(counted(notes.readAfter('n', 1)))
    yield* quiet
    yield* TestClock.adjust('1 hour')
    yield* quiet
    expect([waiting.pollUnsafe(), statements, sleeps]).toEqual([undefined, 1, 0])
    yield* Fiber.interrupt(waiting)
  })))

// A reading woken reads again, and waits again, on no stack of the step that woke it. The readings hang a process that
// wakes them on one stack, so they run in a process of their own.
test('two readings that wait past a step not reached leave the process running once the entity steps', async () => {
  const child = Bun.spawn(['bun', join(import.meta.dir, 'runtime.test_wake.ts')], {
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: 5_000,
    killSignal: 'SIGKILL',
  })
  const said = await new Response(child.stdout).text()
  expect(said).toBe('waiting\nended\n')
}, 20_000)

// What a process holds of its readings shows in no answer, so the test reads it off a process with no host.
test('a reading interrupted as it waits leaves nothing in the process, and another of its entity waits on', () =>
  onTestClock(Effect.gen(function*() {
    yield* createTables([])
    const process = yield* Process.make({
      sql: yield* SqlClient.SqlClient,
      now: DateTime.now,
      retry: 1,
      probe: () => Effect.void,
      perform: () => {},
      stepped: () => Effect.void,
      passed: () => {},
      failed: () => Effect.void,
      stop: () => {},
    })
    const notes = Process.handleOf(process, yield* Process.deployed(process, first, false), undefined)
    const holders = () => [...process.entities.values()].map((entity) => entity.holders)
    yield* notes.create('n', { requestId: 'c' })
    const [one, other] = [
      yield* Effect.forkChild(notes.readAfter('n', 1)),
      yield* Effect.forkChild(notes.readAfter('n', 1)),
    ]
    yield* quiet
    expect(holders()).toEqual([2])
    yield* Fiber.interrupt(one)
    expect(holders()).toEqual([1])
    yield* notes.send('n', set('b'), { requestId: 'r' })
    expect(yield* Fiber.join(other)).toEqual({ step: 2, projection: 'b' })
    expect(holders()).toEqual([])
  })))

// Who may act: a caller, once closed.
// Who may act: the closing of the scope, in a wait.
test('the closing of the scope the runtime was launched in interrupts a reading that waits, and one begun after', () =>
  onTestClock(Effect.gen(function*() {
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
  onTestClock(Effect.gen(function*() {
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
