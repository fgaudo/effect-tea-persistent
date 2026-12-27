/**
 * What the storage gives back of a value at its end, of many rows, and of rows that several versions wrote. The tests run
 * on SQLite, on PGlite, and on PGlite behind the driver of a server, which writes and reads each value as a server's
 * client does.
 */
import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { SqlClient, Statement } from 'effect/sql'
import { launch } from './index.ts'
import * as Machine from './machine.ts'
import { index, type Json, type Migration, noWork, program, type Scalar } from './program.ts'
import { batch, type Comparison, createTables, type Found } from './storage.ts'
import { client } from './storage.test_databases.ts'
import { droppedBy } from './storage.test_wire.ts'
import { reindexed as pageOf, writable } from './storage.test_writes.ts'

const Shape = Schema.Struct({ value: Schema.Number, text: Schema.String })
type Shape = typeof Shape.Type

const pieces = {
  name: 'P',
  keys: [],
  init: (): Shape => ({ value: 0, text: '' }),
  update: () => (state: Shape): Shape => ({ ...state, value: state.value + 1 }),
  work: () => noWork,
  operations: {},
  project: (state: Shape) => state,
} as const

const declared = program({
  state: Shape,
  flags: Schema.Null,
  inbound: Schema.Null,
  internal: Schema.Null,
  projection: Shape,
})

const indexes = {
  value: index.number((shown: Shape) => shown.value),
  text: index.string((shown: Shape) => shown.text),
}

const indexed = declared({ ...pieces, indexes })

const databases = {
  'SQLite': () => client('sqlite'),
  'PostgreSQL': () => client('pg'),
  'PostgreSQL by the driver of a server': () => droppedBy(() => undefined),
}

/** Runs `body` on a new database of each kind, one after the other. */
const onEvery = async (body: (sql: SqlClient.SqlClient) => Effect.Effect<void, unknown, SqlClient.SqlClient>) => {
  for (const [name, made] of Object.entries(databases)) {
    try {
      await Effect.runPromise(Effect.flatMap(SqlClient.SqlClient, body).pipe(Effect.provide(made()), Effect.orDie))
    } catch (thrown) {
      throw new Error(`on ${name}`, { cause: thrown })
    }
  }
}

const written = (rows: Partial<Machine.Written>): Machine.Written => ({
  created: false,
  entity: null,
  suspension: null,
  keys: [],
  gone: [],
  incarnations: 0,
  handled: 0,
  queued: [],
  replies: [],
  ended: [],
  waits: [],
  woken: false,
  shown: null,
  published: null,
  ...rows,
})

/** What the creation of an entity in `state` writes, with the values of its indexes. */
const created = (state: Shape, indexes: Machine.Shown['indexes'] = { value: state.value, text: state.text }) =>
  written({
    created: true,
    entity: { state, creation: { _tag: 'Caller', id: 'c' } },
    shown: { projection: state, indexes },
  })

/** The rows of a query, read in pages of `limit`, each past the last row of the page before, `most` rows at most. */
const paged = <A extends { id: string }>(
  most: number,
  page: (after: A | undefined) => Effect.Effect<ReadonlyArray<A>>,
) =>
  Effect.gen(function*() {
    const found: Array<A> = []
    while (found.length <= most) {
      const rows = yield* page(found.at(-1))
      if (rows.length === 0) break
      found.push(...rows)
    }
    return found
  })

describe('a size', () => {
  // As the arguments of one call, the rows overflowed the stack from about 125,000 on Node, and 800,000 on Bun.
  test('a query gives as many rows as its limit asks for', () =>
    Effect.runPromise(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* createTables([])
      const rows = 800_000
      yield* sql`
        INSERT INTO effecttea_projections
        WITH RECURSIVE made(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM made WHERE i < ${rows})
        SELECT 'P', 'e' || i, '{"value":0,"text":""}', '{}', 1, 1 FROM made
      `
      expect((yield* writable(indexed, sql).query({ limit: rows })).length).toBe(rows)
    }).pipe(Effect.provide(client('sqlite')), Effect.orDie)), 60_000)
})

describe('what comes back of a value at its end', () => {
  const numbers = [
    0, 1, -1, 0.1, 0.30000000000000004, 1e-7, 1e16, 1e21, 1e23, 123456.789, 1e15 + 0.5,
    5e-324, -5e-324, 2.225073858507201e-308, 2.2250738585072014e-308, 1.7976931348623157e308, -1.7976931348623157e308,
    2 ** 53 - 1, 2 ** 53, 2 ** 53 + 2, -(2 ** 53), 2 ** 63, -(2 ** 63), 2 ** 64,
  ]

  test('a number at the ends of a double is found by its value and paged past, by the driver of a server too', () =>
    onEvery((sql) =>
      Effect.gen(function*() {
        yield* createTables([indexed])
        const store = writable(indexed, sql)
        for (const [at, value] of numbers.entries()) yield* store.write(`e${at}`, created({ value, text: '' }), 0)
        for (const value of numbers) {
          const found = yield* store.query({ where: [{ index: 'value', is: '=', value }], limit: 9 })
          expect(found.map(({ projection, indexes }) => [projection.value, indexes.value])).toEqual([[value, value]])
        }
        const ascending = [...numbers].sort((one, other) => one - other)
        for (const descending of [false, true]) {
          const order = { index: 'value', descending } as const
          const found = yield* paged<Found<any>>(numbers.length, (after) => store.query({ order, limit: 5, after }))
          expect(found.map(({ indexes }) => indexes.value)).toEqual(descending ? [...ascending].reverse() : ascending)
        }
      })), 30_000)

  // PGlite's own driver drops a U+FEFF that begins a text, so the texts begin with none. The driver of a server keeps it.
  const texts = [
    '\u0001', '\t', '\n', '\u001f', ' ', '"', "'", '\\', '\\u0041', '%', '_', '{', '$', '\u007f', '\u0080', '\u009f',
    '\u2028', '\ud7ff', '\ue000', '\ufffd', '\ufffe', '\uffff', 'a\ufeff', '\u{10000}', '\u{1f600}', '\u{10ffff}',
    'e\u0301', 'é', 'E', 'e', 'ß', 'ss',
  ]

  // SQLite 3.46.1 reads the text `109.336036` as the double beside it, and the SQLite of the pinned Bun reads it exactly.
  // So the test holds the cause: a row's number is read off its digits, and no query binds a double.
  test('SQLite compares a number as it reads the number of a row, off its digits', () =>
    Effect.runPromise(Effect.gen(function*() {
      yield* createTables([indexed])
      const store = writable(indexed, yield* SqlClient.SqlClient)
      const value = 109.336036
      yield* store.write('a', created({ value, text: '' }), 0)
      const doubles: Array<unknown> = []
      const recorded = Effect.provideService(Statement.CurrentTransformer, (statement) =>
        Effect.sync(() => {
          doubles.push(...statement.compile()[1].filter((bound) => typeof bound === 'number' && !Number.isInteger(bound)))
          return statement
        }))
      const [found] = yield* recorded(store.query({ where: [{ index: 'value', is: '=', value }], limit: 1 }))
      expect(found?.id).toBe('a')
      expect(yield* recorded(store.query({ order: { index: 'value' }, after: found, limit: 1 }))).toEqual([])
      expect(doubles).toEqual([])
    }).pipe(Effect.provide(client('sqlite')), Effect.orDie)))

  test('a text of any character is an id and an index that is read, found and paged by its bytes', () =>
    onEvery((sql) =>
      Effect.gen(function*() {
        yield* createTables([indexed])
        const store = writable(indexed, sql)
        for (const text of texts) yield* store.write(text, created({ value: 0, text }), 0)
        for (const text of texts) {
          expect((yield* store.projected(text))?.projection.text).toBe(text)
          const found = yield* store.query({ where: [{ index: 'text', is: '=', value: text }], limit: 9 })
          expect(found.map(({ id, indexes }) => [id, indexes.text])).toEqual([[text, text]])
        }
        const byBytes = [...texts].sort((one, other) => Buffer.compare(Buffer.from(one), Buffer.from(other)))
        for (const order of [undefined, { index: 'text' }] as const) {
          const found = yield* paged<Found<any>>(texts.length, (after) => store.query({ limit: 5, after, ...(order === undefined ? {} : { order }) }))
          expect(found.map(({ id }) => id)).toEqual(byBytes)
        }
        expect((yield* store.entities('')).map(({ id }) => id)).toEqual(byBytes)
      })))

  // The time of the reply is then past 2^53, which the column holds and no statement reads back.
  test('a reply kept for the longest keep a deploy takes answers a retry, and no sweep takes it', () =>
    onEvery((sql) =>
      Effect.scoped(Effect.gen(function*() {
        const runtime = yield* launch({ sweep: 'none' })
        const handle = yield* runtime.deploy(indexed, { keep: { millis: Number.MAX_SAFE_INTEGER } })
        yield* handle.create('e', { requestId: 'c' })
        for (const requestId of ['r', 'r', 's']) {
          expect(yield* handle.send('e', null, { requestId })).toEqual({ _tag: 'Accepted' })
        }
        expect(yield* handle.sweep).toBe(0)
        expect((yield* handle.read('e'))?.projection.value).toBe(2)
      })).pipe(Effect.provideService(SqlClient.SqlClient, sql))))
})

// Each query is compared with a model: the rows a version wrote hold the values of its own indexes, under their types.
// The numbers are drawn from a fixed seed, so that each run plays the same rows and the same queries.
test('a query over rows of three versions gives the rows and the pages of a model, before a reindex and after it', () =>
  onEvery((sql) =>
    Effect.gen(function*() {
      let seed = 11
      const pick = (below: number) => {
        seed = (seed * 1103515245 + 12345) % 2 ** 31
        return Math.floor(seed / 2 ** 31 * below)
      }
      const next = (json: Json): Json => {
        const shape = json as Shape
        return { ...shape, value: shape.value + 1 }
      }
      // The state 'bad' of an older version is one the migration dies on.
      const migration: Migration = {
        state: (json) => (json as Shape).text === 'bad' ? (() => { throw new Error('refused') })() : next(json),
        projection: next,
      }
      const latest = declared({
        ...pieces,
        migrations: [migration, migration],
        indexes: {
          rank: index.number((shown) => shown.value % 5),
          even: index.boolean((shown) => shown.text === '' ? null : shown.value % 2 === 0),
        },
      })
      const first = declared({ ...pieces, indexes: { rank: index.string((shown) => shown.text) } })
      const second = declared({
        ...pieces,
        migrations: [migration],
        indexes: { rank: index.number((shown) => shown.text === 'a' ? null : shown.value) },
      })
      yield* createTables([first, second, latest])
      const store = writable(latest, sql)
      type Row = { value: number; refused: boolean; rank: number | null; even: boolean | null; after: Pick<Row, 'rank' | 'even'> }
      const rows = new Map<string, Row>()
      // More rows than a page of `reindex` holds, whose ids are not in the order they are written in.
      for (let at = 0; at < batch + 20; at++) {
        const id = `e${(at * 7919) % 1009}`
        const state = { value: pick(12), text: ['', 'a', 'bb', 'bad'][pick(4)]! }
        const by = pick(3)
        const value = state.value + 2 - by
        const after = { rank: value % 5, even: state.text === '' ? null : value % 2 === 0 }
        const rank = state.text === 'a' ? null : state.value
        if (by === 0) yield* writable(first, sql).write(id, created(state, { rank: state.text }), 0)
        if (by === 1) yield* writable(second, sql).write(id, created(state, { rank }), 0)
        if (by === 2) yield* store.write(id, created(state, after), 0)
        const held = by === 2 ? after : { rank: by === 1 ? rank : null, even: null }
        rows.set(id, { value, refused: by < 2 && state.text === 'bad', ...held, after })
      }
      const compare = (one: Scalar, other: Scalar) =>
        one === other ? 0 : one === null ? -1 : other === null ? 1 : Number(one) - Number(other)
      const holds = (held: Scalar, is: Comparison, value: Scalar) => {
        if (value === null) return is === '=' ? held === null : is === '<>' && held !== null
        if (held === null) return false
        const by = compare(held, value)
        return { '=': by === 0, '<>': by !== 0, '<': by < 0, '<=': by <= 0, '>': by > 0, '>=': by >= 0 }[is]
      }
      const comparisons = ['=', '<>', '<', '<=', '>', '>='] as const
      const agrees = Effect.gen(function*() {
        for (let turn = 0; turn < 20; turn++) {
          const by = (['rank', 'even', undefined] as const)[pick(3)]
          const descending = pick(2) === 1
          const where = Array.from({ length: pick(3) }, () => {
            const is = comparisons[pick(6)]!
            return pick(2) === 0
              ? { index: 'rank', is, value: [null, 0, 1, 2, 3, 4][pick(6)]! } as const
              : { index: 'even', is, value: [null, true, false][pick(3)]! } as const
          })
          const expected = [...rows]
            .filter(([, row]) => where.every(({ index, is, value }) => holds(row[index], is, value)))
            .sort(([a, one], [b, other]) => {
              const order = (by === undefined ? 0 : compare(one[by], other[by])) || (a < b ? -1 : 1)
              return by !== undefined && descending ? -order : order
            })
          const limit = 20 + pick(60)
          const found = yield* paged<Found<any>>(rows.size, (after) =>
            store.query({
              where,
              limit,
              after,
              ...(by === undefined ? {} : { order: { index: by, descending } }),
            }))
          expect(found.map(({ id, projection, indexes }) => [id, projection.value, indexes.rank, indexes.even]))
            .toEqual(expected.map(([id, { value, rank, even }]) => [id, value, rank, even]))
        }
      })
      yield* agrees
      const failed: Array<string> = []
      let from: string | null = ''
      while (from !== null) {
        const page: Effect.Success<ReturnType<typeof pageOf>> = yield* pageOf(store, from)
        failed.push(...page.failed.map(({ id }) => id))
        from = page.next
      }
      expect(failed).toEqual([...rows].filter(([, { refused }]) => refused).map(([id]) => id).sort())
      for (const row of rows.values()) if (!row.refused) Object.assign(row, row.after)
      yield* agrees
    })), 30_000)
