/**
 * The outbox of a program deployed with `outbox: true`: which steps write a row, what a row holds, and that the
 * library deletes none. Each test runs on SQLite and on PostgreSQL.
 */
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schema from 'effect/Schema'
import * as SchemaTransformation from 'effect/SchemaTransformation'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { launch } from './runtime.ts'
import { first, note } from './runtime.test_note.ts'
import { clientOf, dialects, quietly } from './runtime.test_shared.ts'
import { onEach } from './storage.test_databases.ts'


/** An integer of a row: `@effect/sql-pg` gives a `BIGINT` as a bigint, where SQLite and PGlite give a number. */
const Integer = Schema.Union([
  Schema.Number,
  Schema.BigInt.pipe(Schema.decodeTo(Schema.Number, SchemaTransformation.transform({ decode: Number, encode: BigInt }))),
])

const Rows = Schema.Array(Schema.Struct({
  id: Schema.String,
  step: Integer,
  kind: Schema.String,
  version: Integer,
  written_at: Integer,
  message: Schema.NullOr(Schema.String),
  projection: Schema.String,
}))

/** The rows of the outbox, by entity and step, each its id, step, kind, message, projection and version. */
const outbox = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* Effect.flatMap(
    sql`SELECT id, step, kind, version, written_at, message, projection FROM effecttea_outbox ORDER BY name, id, step`,
    Schema.decodeUnknownEffect(Rows),
  )
  return rows.map(({ id, step, kind, version, message, projection }) => [
    id,
    step,
    kind,
    message === null ? null : JSON.parse(message),
    JSON.parse(projection),
    version,
  ])
}).pipe(Effect.orDie)

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(Effect.scoped(Effect.orDie(body)).pipe(Effect.provide(clientOf(dialect)), quietly)))

test('a creation and each step that changes the projection write one row, in the order of the steps', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(first, { keep: 'forever', outbox: true })
    const before = Date.now()
    yield* notes.create('n', { requestId: 'c' })
    yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'r1' })
    // A step that changes the state and leaves the projection writes no row, nor does a rejected message, nor a
    // step that sets the value the projection already shows.
    yield* notes.send('n', { _tag: 'Touch' }, { requestId: 'r2' })
    expect(yield* notes.send('n', { _tag: 'Refuse' }, { requestId: 'r3' })).toEqual({ _tag: 'Rejected', reason: null })
    yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'r4' })
    yield* notes.send('n', { _tag: 'Set', value: 'c' }, { requestId: 'r5' })
    yield* runtime.settled
    // `step` is the entity's count of writes after the step, so the writes that left the projection leave gaps.
    expect(yield* outbox).toEqual([
      ['n', 1, 'Creation', null, 'a', 1],
      ['n', 2, 'Inbound', { _tag: 'Set', value: 'b' }, 'b', 1],
      ['n', 6, 'Inbound', { _tag: 'Set', value: 'c' }, 'c', 1],
    ])
    // A reading bears the step of the last row, so a reader of the outbox and a caller of `read` order alike.
    expect(yield* notes.read('n')).toEqual({ step: 6, projection: 'c' })
    const times = yield* sql<{ written_at: number }>`SELECT written_at FROM effecttea_outbox ORDER BY step`
    const written = times.map(({ written_at }) => Number(written_at))
    expect(written.every((at, index) => at >= before && at >= (written[index - 1] ?? before))).toBe(true)
  })))

test('a deploy and a reindex write no row, and a step of a later version writes its version', () =>
  run(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const notes = yield* Effect.provideService(runtime.deploy(first, { keep: 'forever', outbox: true }), Scope.Scope, scope)
    yield* notes.create('n', { requestId: 'c' })
    yield* runtime.settled
    yield* Scope.close(scope, Exit.void)
    const written = yield* outbox
    expect(written).toHaveLength(1)
    // Version 2 shows the value in capitals: the deploy and the reindex change the projection a query reads, and no
    // step handled a message, so neither writes a row.
    const later = yield* launch()
    const second = yield* later.deploy(note((last) => last.toUpperCase(), [{}]), { keep: 'forever', outbox: true })
    expect((yield* second.reindex).written).toBe(1)
    // The row written again keeps its step, since no step of the entity changed it.
    expect(yield* second.read('n')).toEqual({ step: 1, projection: 'A' })
    expect(yield* outbox).toEqual(written)
    // A step compares the projections the program deployed computes before and after it.
    yield* second.send('n', { _tag: 'Touch' }, { requestId: 'r1' })
    expect(yield* second.read('n')).toEqual({ step: 1, projection: 'A' })
    yield* second.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'r2' })
    yield* later.settled
    expect((yield* outbox).slice(1)).toEqual([['n', 3, 'Inbound', { _tag: 'Set', value: 'b' }, 'B', 2]])
    expect(yield* second.read('n')).toEqual({ step: 3, projection: 'B' })
  })))

test('a program deployed without the outbox writes no row, beside one deployed with it', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const unkept = yield* runtime.deploy(first, { keep: 'forever' })
    const kept = yield* runtime.deploy({ ...note((last) => last), name: 'Kept' }, { keep: 'forever', outbox: true })
    for (const handle of [unkept, kept]) {
      yield* handle.create('n', { requestId: 'c' })
      yield* handle.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'r' })
    }
    yield* runtime.settled
    const sql = yield* SqlClient.SqlClient
    const names = yield* sql<{ name: string }>`SELECT DISTINCT name FROM effecttea_outbox`
    expect(names.map(({ name }) => name)).toEqual(['Kept'])
  })))

test('expire deletes the replies past their time, and no row of the outbox', () =>
  run(Effect.provide(
    Effect.gen(function*() {
      const runtime = yield* launch({ sweep: 'none' })
      const notes = yield* runtime.deploy(first, { keep: { millis: 10 }, outbox: true })
      yield* notes.create('n', { requestId: 'c' })
      yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'r' })
      yield* runtime.settled
      const written = yield* outbox
      expect(written).toHaveLength(2)
      yield* TestClock.adjust(20)
      expect(yield* notes.expire).toBe(1)
      expect(yield* outbox).toEqual(written)
    }),
    TestClock.layer(),
  )))
