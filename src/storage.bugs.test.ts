/**
 * The bugs open in the storage, each by its number in `docs/bugs.md`. A fix makes its test a `test`, and moves it to
 * the file of the tests of what it fixes.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import type * as Scope from 'effect/Scope'
import * as Str from 'effect/String'
import { SqlClient, Statement } from 'effect/sql'
import { type Index, index, noWork, program, rejectWith } from './program.ts'
import { launch } from './runtime.ts'
import { first } from './runtime.test_note.ts'
import { client } from './storage.test_databases.ts'
import { type Dialect, storage } from './storage.ts'

const keep = 'forever' as const

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>, dialect: Dialect = 'sqlite') =>
  Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(client(dialect))))

/** An item that shows its value, with `indexes` over it. */
const item = <const Declared extends Readonly<Record<string, Index<number, 'number'>>>>(indexes: Declared) =>
  program({
    state: Schema.Struct({ value: Schema.Int }),
    flags: Schema.Int,
    inbound: Schema.TaggedStruct('Touch', {}),
    projection: Schema.Int,
  })({
    name: 'Item',
    keys: [],
    init: (value) => ({ value }),
    update: () => (state) => state,
    work: () => noWork,
    operations: {},
    project: ({ value }) => value,
    indexes,
  })

const value = index.number((shown: number) => shown)

// Bug 152.
test.failing('reindex of a process whose launch is behind writes no row over the ones of the newer version', () =>
  run(Effect.gen(function*() {
    const older = yield* (yield* launch()).deploy(item({}), { keep })
    yield* older.create('i', { requestId: 'create', flags: 2 })
    const newer = yield* (yield* launch()).deploy(item({ value }), { keep })
    yield* newer.reindex
    yield* Effect.exit(older.reindex)
    const found = yield* newer.query({ where: [{ index: 'value', is: '>=', value: 2 }], limit: 10 })
    expect(found.map(({ id }) => id)).toEqual(['i'])
  })))

// Bug 153.
test.failing('two names of an index that differ by case make two indexes on SQLite', () =>
  run(Effect.gen(function*() {
    yield* (yield* launch()).deploy(item({ dueat: value, dueAt: value }), { keep })
    const sql = yield* SqlClient.SqlClient
    const made = yield* sql<{ sql: string }>`
      SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'effecttea_projections' AND sql IS NOT NULL
    `
    expect(made.filter((row) => row.sql.includes('$.dueAt.')).length).toBe(1)
  })))

// Bug 154.
test.failing('an index named null holds its values on PostgreSQL', () =>
  run(
    Effect.gen(function*() {
      const items = yield* (yield* launch()).deploy(item({ null: value }), { keep })
      yield* items.create('i', { requestId: 'create', flags: 2 })
      const found = yield* items.query({ where: [{ index: 'null', is: '=', value: 2 }], limit: 10 })
      expect(found.map(({ id }) => id)).toEqual(['i'])
    }),
    'pg',
  ))

// Bug 155. The plans SQLite chooses for the two readings of `due`, with no statistics, as in a database never analyzed.
test.failing('the reading of the due timers walks neither the entities of the program nor its timers', () =>
  run(Effect.gen(function*() {
    const seen: Array<string> = []
    yield* (yield* launch()).deploy(first, { keep })
    const sql = yield* SqlClient.SqlClient
    yield* Effect.provideService(
      storage(first, sql, false).due(0),
      Statement.CurrentTransformer,
      (statement) => Effect.sync(() => (seen.push(statement.compile()[0]), statement)),
    )
    const plans: Array<string> = []
    for (const text of seen) {
      const parameters = Array.from(text.matchAll(/\?/g), () => 0)
      for (const { detail } of yield* sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${text}`, parameters)) plans.push(detail)
    }
    expect(plans.length).toBeGreaterThan(0)
    // A search by the name alone reads every row of the program.
    expect(plans.filter((detail) => detail.endsWith('(name=?)'))).toEqual([])
  })))

// Bug 156.
test.failing('a client that renames the columns of its results serves an entity, or is refused at the launch', () =>
  Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const deployed = yield* Effect.exit(Effect.flatMap(launch(), (runtime) => runtime.deploy(first, { keep })))
      if (Exit.isFailure(deployed)) return
      yield* deployed.value.create('n', { requestId: 'create' })
      const sent = yield* Effect.exit(deployed.value.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'set' }))
      expect(Exit.isSuccess(sent)).toBe(true)
    })).pipe(
      Effect.provide(SqliteClient.layer({
        filename: ':memory:',
        transformResultNames: Str.snakeToCamel,
        transformQueryNames: Str.camelToSnake,
      })),
    ),
  ))

/** Rejects each message with no reason, as a schema that encodes that to null has it. */
const refusing = program({
  state: Schema.Struct({}),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Touch', {}),
  projection: Schema.Null,
  rejection: Schema.OptionFromNullOr(Schema.String),
})({
  name: 'Refusing',
  keys: [],
  init: () => ({}),
  update: () => () => rejectWith(Option.none()),
  work: () => noWork,
  operations: {},
  project: () => null,
})

// Bug 157.
test.failing('a retry is given the reason of the first reply, where the reason encodes to null', () =>
  run(Effect.gen(function*() {
    const handle = yield* (yield* launch()).deploy(refusing, { keep })
    yield* handle.create('r', { requestId: 'create' })
    const touch = Effect.exit(handle.send('r', { _tag: 'Touch' }, { requestId: 'touch' }))
    const given = yield* touch
    expect(yield* touch).toEqual(given)
  })))
