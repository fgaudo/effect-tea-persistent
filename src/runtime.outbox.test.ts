/**
 * The outbox of a program deployed with `outbox: true`: which steps write a row, what a row holds, and that the
 * library deletes none. Each test runs on SQLite and on PostgreSQL.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schema from 'effect/Schema'
import * as SchemaTransformation from 'effect/SchemaTransformation'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { noWork, program, timer } from './program.ts'
import { launch } from './runtime.ts'
import { first, note } from './runtime.test_note.ts'
import { onHostClock } from './runtime.test_shared.ts'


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

test('a creation and each step that changes the projection write one row, in the order of the steps', () =>
  onHostClock(Effect.gen(function*() {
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

/** A tally by name, whose projection writes its fields in the order that the names were last given in. */
const tally = program({
  state: Schema.Struct({ names: Schema.Array(Schema.String) }),
  flags: Schema.Null,
  inbound: Schema.Array(Schema.String),
  projection: Schema.Record(Schema.String, Schema.Struct({ size: Schema.Int })),
})({
  name: 'Tally',
  init: () => ({ names: ['a', 'bc'] }),
  update: (names) => () => ({ names }),
  project: ({ names }) => Object.fromEntries(names.map((name) => [name, { size: name.length }])),
})

test('a step that changes the order of the fields of the projection alone writes no row', () =>
  onHostClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const tallies = yield* runtime.deploy(tally, { keep: 'forever', outbox: true })
    yield* tallies.create('t', { requestId: 'c' })
    yield* tallies.send('t', ['bc', 'a'], { requestId: 'r1' })
    expect((yield* tallies.inspect('t'))?.state).toEqual({ names: ['bc', 'a'] })
    expect((yield* tallies.read('t'))?.step).toBe(1)
    yield* tallies.send('t', ['bc'], { requestId: 'r2' })
    expect((yield* outbox).map(([id, step, , , projection]) => [id, step, projection]))
      .toEqual([['t', 1, { a: { size: 1 }, bc: { size: 2 } }], ['t', 3, { bc: { size: 2 } }]])
  })))

test('a deploy and a reindex write no row, and a step of a later version writes its version', () =>
  onHostClock(Effect.gen(function*() {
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

test('a reading keeps what the version before showed until a step writes the row, under the step it had', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const before = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const notes = yield* Effect.provideService(before.deploy(first, { keep: 'forever' }), Scope.Scope, scope)
    yield* notes.create('n', { requestId: 'c' })
    yield* Scope.close(scope, Exit.void)
    const second = yield* (yield* launch()).deploy(note((last) => last.toUpperCase(), [{}]), { keep: 'forever' })
    expect(yield* second.read('n')).toEqual({ step: 1, projection: 'a' })
    yield* second.send('n', { _tag: 'Touch' }, { requestId: 'r' })
    expect(yield* second.read('n')).toEqual({ step: 1, projection: 'A' })
  })))

test('a program deployed without the outbox writes no row, beside one deployed with it', () =>
  onHostClock(Effect.gen(function*() {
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

test('a sweep deletes the replies past their time, and no row of the outbox', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const runtime = yield* launch({ sweep: 'none' })
      const notes = yield* runtime.deploy(first, { keep: { millis: 10 }, outbox: true })
      yield* notes.create('n', { requestId: 'c' })
      yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'r' })
      yield* runtime.settled
      const written = yield* outbox
      expect(written).toHaveLength(2)
      yield* TestClock.adjust(20)
      expect(yield* notes.sweep).toBe(1)
      expect(yield* outbox).toEqual(written)
    }),
    TestClock.layer(),
  )))

test('a program whose outbox is turned on later has no row of the steps before, and a query gives where it stands', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const before = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const silent = yield* Effect.provideService(before.deploy(first, { keep: 'forever' }), Scope.Scope, scope)
    yield* silent.create('n', { requestId: 'c' })
    yield* silent.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'r1' })
    yield* Scope.close(scope, Exit.void)
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(first, { keep: 'forever', outbox: true })
    expect(yield* outbox).toEqual([])
    expect((yield* notes.query({ limit: 10 })).map(({ id, step, projection }) => [id, step, projection]))
      .toEqual([['n', 2, 'b']])
    yield* notes.send('n', { _tag: 'Set', value: 'c' }, { requestId: 'r2' })
    expect(yield* outbox).toEqual([['n', 3, 'Inbound', { _tag: 'Set', value: 'c' }, 'c', 1]])
  })))

/** An alarm that rings once, at its time. */
const alarm = program({
  state: Schema.Struct({ at: Schema.DateTimeUtcFromMillis, rung: Schema.Boolean }),
  flags: Schema.Struct({ at: Schema.DateTimeUtcFromMillis }),
  inbound: Schema.Never,
  internal: Schema.TaggedStruct('Rang', {}),
  projection: Schema.Boolean,
})({
  name: 'Alarm',
  keys: ['bell'],
  init: ({ at }) => ({ at, rung: false }),
  update: () => (state) => ({ ...state, rung: true }),
  work: ({ at, rung }) => (rung ? noWork : { bell: timer(at, { _tag: 'Rang' } as const) }),
  project: ({ rung }) => rung,
})

test('a row holds the time of its step, and the row of a timer’s firing leaves a gap before it', () =>
  onHostClock(Effect.provide(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const runtime = yield* launch()
      const alarms = yield* runtime.deploy(alarm, { keep: 'forever', outbox: true })
      yield* TestClock.adjust(10)
      yield* alarms.create('a', { requestId: 'c', flags: { at: DateTime.makeUnsafe(1_000) } })
      yield* TestClock.adjust(990)
      yield* runtime.settled
      const rows = yield* sql<{ step: number; written_at: number }>`
        SELECT step, written_at FROM effecttea_outbox ORDER BY step
      `
      // The firing is queued by one write and handled by another.
      expect(rows.map(({ step, written_at }) => [Number(step), Number(written_at)])).toEqual([[1, 10], [3, 1_000]])
    }),
    TestClock.layer(),
  )))
