/**
 * What a step rests on when its volume fills, at `@effect/sql-sqlite-bun` 4.2.1 on a file in WAL mode. A volume that
 * fills makes SQLite fail the statement with `SQLITE_FULL` and end the transaction on its own. A statement run after
 * that would run outside any transaction, and commit alone. Since Effect 4.2.0 such a statement fails with a
 * `SqlError` instead (`transactionEnded` in `effect/sql/SqlClient.ts`), as the first test sees.
 *
 * The runtime catches no `SqlError` inside a step's transaction, so the statement that meets the full volume ends the
 * step, and no statement of the step runs after it. The second test sees that a step on a full volume dies for its
 * caller with `SQLITE_FULL`, stores none of its rows, and that the runtime steps again once the volume has room. Were a
 * step to go on after a failed statement, the first test says that it would fail and commit nothing.
 *
 * The spike fills the file with `PRAGMA max_page_count`, which SQLite answers with the same `SQLITE_FULL` as a full
 * disk, so that no volume of the host has to fill.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import type * as Scope from 'effect/Scope'
import { SqlClient, SqlError } from 'effect/sql'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTables, launch, noWork, program } from '../src/index.ts'

const onFile = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) => {
  const directory = mkdtempSync(join(tmpdir(), 'effect-tea-persistent-full-'))
  return Effect.runPromise(
    Effect.scoped(body).pipe(
      Effect.provide([SqliteClient.layer({ filename: join(directory, 'db.sqlite') }), Logger.layer([])]),
      Effect.orDie,
    ),
  ).finally(() => rmSync(directory, { recursive: true, force: true }))
}

/** Lets the file grow by `pages` pages of SQLite from its size now, and no more. */
const room = (pages: number) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const [count] = yield* sql<{ page_count: number }>`PRAGMA page_count`
    yield* sql.unsafe(`PRAGMA max_page_count = ${(count?.page_count ?? 0) + pages}`)
  })

const unbounded = Effect.flatMap(SqlClient.SqlClient, (sql) => sql`PRAGMA max_page_count = 1073741823`)

const isFull = (error: unknown) => error instanceof SqlError.SqlError && /full/i.test(String(error.reason.cause))

test('a statement after SQLite ended the transaction on a full volume fails, and commits nothing', () =>
  onFile(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE rows (name TEXT NOT NULL)`
    yield* room(2)
    const exit = yield* Effect.exit(sql.withTransaction(Effect.gen(function*() {
      yield* sql`INSERT INTO rows (name) VALUES ('before')`
      const full = yield* Effect.flip(sql`INSERT INTO rows (name) VALUES (${'x'.repeat(64 * 1024)})`)
      expect(isFull(full)).toBe(true)
      // SQLite has rolled the transaction back, and the client refuses what would now run outside it.
      yield* sql`INSERT INTO rows (name) VALUES ('after')`
    })))
    expect(Exit.isFailure(exit)).toBe(true)
    const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    expect(failure).toBeInstanceOf(SqlError.SqlError)
    expect(String((failure as SqlError.SqlError).reason.message)).toContain('the transaction has already ended')
    expect(yield* sql<{ name: string }>`SELECT name FROM rows`).toEqual([])
  })))

const State = Schema.Struct({ labels: Schema.Array(Schema.String) })

const notes = program({
  state: State,
  flags: Schema.Null,
  inbound: Schema.TaggedUnion({ Add: { label: Schema.String } }),
  internal: Schema.Never,
  operation: Schema.Never,
  rejection: Schema.Never,
  sender: Schema.Struct({ id: Schema.String }),
  projection: Schema.Struct({ count: Schema.Int }),
})({
  name: 'Notes',
  keys: [],
  init: () => ({ labels: [] }),
  update: (message) => (state) => ({ labels: [...state.labels, message.label] }),
  work: () => noWork,
  operations: {},
  project: (state) => ({ count: state.labels.length }),
  indexes: {},
})

test('a step on a full volume dies for its caller, stores none of its rows, and the runtime steps on once there is room', () =>
  onFile(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* createTables([])
    const runtime = yield* launch()
    const entities = yield* runtime.deploy(notes, { outbox: true })
    const sender = { id: 'ada' }
    yield* entities.create('n', { flags: null, requestId: 'create', sender })
    yield* entities.send('n', { _tag: 'Add', label: 'first' }, { requestId: 'first', sender, keep: 'forever' })
    yield* runtime.settled
    const rows = Effect.gen(function*() {
      const [entity] = yield* sql<{ state: string; steps: number }>`SELECT state, steps FROM effecttea_entities`
      const [outbox] = yield* sql<{ rows: number }>`SELECT count(*) AS rows FROM effecttea_outbox`
      const [replies] = yield* sql<{ rows: number }>`SELECT count(*) AS rows FROM effecttea_replies`
      const [projections] = yield* sql<{ projection: string }>`SELECT projection FROM effecttea_projections`
      return { entity, outbox: outbox?.rows, replies: replies?.rows, projection: projections?.projection }
    })
    const before = yield* rows
    yield* room(2)
    const large = 'x'.repeat(64 * 1024)
    const exit = yield* Effect.exit(
      entities.send('n', { _tag: 'Add', label: large }, { requestId: 'large', sender, keep: 'forever' }),
    )
    expect(Exit.isFailure(exit)).toBe(true)
    const defect = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    expect(isFull(defect)).toBe(true)
    expect(yield* rows).toEqual(before)
    yield* unbounded
    const answer = yield* entities.send('n', { _tag: 'Add', label: large }, { requestId: 'large', sender, keep: 'forever' })
    expect(answer).toEqual({ _tag: 'Accepted' })
    const after = yield* rows
    expect(after.entity?.steps).toBeGreaterThan(before.entity?.steps ?? 0)
    expect(JSON.parse(after.entity?.state ?? '{}').labels).toEqual(['first', large])
  })))
