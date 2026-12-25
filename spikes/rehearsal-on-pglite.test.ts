/**
 * What a rehearsal costs on PGlite beside SQLite in memory. The rehearsal is the library's own: the spike gives
 * `rehearse` another client in place of the one it imports, and changes no code of `src/`. It prints the median times
 * in milliseconds, and checks only that each scenario ran on the database it names.
 *
 * - `new` makes a database of PGlite for each test.
 * - `copied` starts each test's database from the data of an empty one, as the library's tests do.
 * - `copied with tables` starts it from the data of a database that holds the library's tables.
 * - `shared, a schema each` keeps one database for the file, and gives each test a schema of its own.
 * - `shared, emptied` keeps one database for the file, and empties the library's tables before each test, but the
 *   two a launch reads whole: the migrations recorded, and the number of the newest launch.
 *
 * `RUNS=50` changes how many rehearsals of each are timed.
 */
import { PGlite } from '@electric-sql/pglite'
import { PgliteClient } from '@effect/sql-pglite'
import * as sqliteNode from '@effect/sql-sqlite-node'
import { expect, mock, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SqlClient } from 'effect/sql'
import { booking, type Sender } from '../src/fixtures/booking.ts'
import { createTables } from '../src/storage.ts'

type Database = Layer.Layer<SqlClient.SqlClient>

const real = sqliteNode.SqliteClient.layer
const sqlite: Database = Layer.orDie(real({ filename: ':memory:' }))

/** The database of the next rehearsal, or undefined for the one `rehearse` asks for. */
let chosen: Database | undefined

// `rehearse.ts` makes its layer as it loads, so the choice is read when the layer is built. Where nothing is chosen
// the client is the real one, since a mock of a module lasts for the files that run after this one.
await mock.module('@effect/sql-sqlite-node', () => ({
  ...sqliteNode,
  SqliteClient: {
    ...sqliteNode.SqliteClient,
    layer: (options: Parameters<typeof real>[0]) => Layer.unwrap(Effect.sync(() => chosen ?? real(options))),
  },
}))
const { rehearse } = await import('../src/rehearse.ts')

const runs = Number(process.env['RUNS'] ?? 10)
const at = DateTime.makeUnsafe('2026-12-22T10:00:00Z')
const ada: Sender = { _tag: 'Customer', id: 'ada' }

const median = (times: ReadonlyArray<number>) => {
  const sorted = [...times].sort((one, other) => one - other)
  return Number((sorted[Math.floor(sorted.length / 2)] ?? Number.NaN).toFixed(1))
}

/** Times the start of `database` and the making of the library's tables, with no rehearsal. */
const made = async (database: Database) => {
  const began = performance.now()
  let started = 0
  let tables = 0
  await Effect.runPromise(Effect.provide(
    Effect.gen(function*() {
      started = performance.now()
      yield* createTables([])
      tables = performance.now()
    }),
    database,
  ))
  return { start: started - began, tables: tables - started }
}

/** Times a rehearsal of six acts on `database`: its scenario, and the whole of it, from the start to the close. */
const rehearsed = async (database: Database, driver: string) => {
  chosen = Layer.tap(database, (context) =>
    Effect.sync(() => void drivers.push(Effect.runSync(Effect.provideContext(SqlClient.SqlClient, context)).driver)))
  const drivers: Array<string | undefined> = []
  const began = performance.now()
  let scenario = 0
  try {
    await Effect.runPromise(rehearse(
      booking,
      { at, flags: { customer: 'ada', event: 'concert-1', seats: 2 }, sender: ada },
      Effect.fnUntraced(function*(rehearsal) {
        const entered = performance.now()
        yield* rehearsal.answer('hold', { _tag: 'SeatsHeld' })
        yield* rehearsal.send({ _tag: 'ConfirmRequested' }, { sender: ada })
        yield* rehearsal.restart
        yield* rehearsal.answer('confirm', { _tag: 'SeatsConfirmed' })
        expect((yield* rehearsal.projection).status).toBe('Confirmed')
        expect((yield* rehearsal.state)._tag).toBe('Confirmed')
        scenario = performance.now() - entered
      }),
    ))
  } finally {
    chosen = undefined
  }
  expect(drivers).toEqual([driver])
  return { scenario, whole: performance.now() - began }
}

const timed = async (name: string, database: Database, driver: string) => {
  // The first of each is left out of the medians, and shown: it loads the module and compiles the schemas.
  const first = await rehearsed(database, driver)
  await made(database)
  const all: Array<{ start: number; tables: number; scenario: number; whole: number }> = []
  for (let run = 0; run < runs; run++) {
    all.push({ ...await made(database), ...await rehearsed(database, driver) })
  }
  return {
    database: name,
    start: median(all.map((one) => one.start)),
    tables: median(all.map((one) => one.tables)),
    scenario: median(all.map((one) => one.scenario)),
    whole: median(all.map((one) => one.whole)),
    first: Number(first.whole.toFixed(1)),
  }
}

test('the time of a rehearsal on SQLite in memory and on PGlite', async () => {
  const rows = [await timed('sqlite', sqlite, 'sqlite-node')]
  const pglite = (options: Parameters<typeof PgliteClient.layer>[0]): Database =>
    Layer.orDie(PgliteClient.layer(options))
  rows.push(await timed('pglite, new', pglite({}), 'pglite'))

  const shared = await PGlite.create()
  const empty = await shared.dumpDataDir('none')
  rows.push(await timed('pglite, copied', pglite({ loadDataDir: empty }), 'pglite'))

  const inSchema = Layer.unwrap(Effect.promise(async () => {
    await shared.exec('DROP SCHEMA IF EXISTS rehearsal CASCADE; CREATE SCHEMA rehearsal; SET search_path TO rehearsal')
    return pglite({ liveClient: shared })
  }))
  rows.push(await timed('pglite, shared, a schema each', inSchema, 'pglite'))

  await shared.exec('DROP SCHEMA rehearsal CASCADE; SET search_path TO public')
  await Effect.runPromise(Effect.provide(createTables([]), pglite({ liveClient: shared })))
  // A database of its own gives the data, since the schemas dropped above leave `shared` larger.
  const fresh = await PGlite.create({ loadDataDir: empty })
  await Effect.runPromise(Effect.provide(createTables([]), pglite({ liveClient: fresh })))
  const withTables = await fresh.dumpDataDir('none')
  await fresh.close()
  rows.push(await timed('pglite, copied with tables', pglite({ loadDataDir: withTables }), 'pglite'))

  const { rows: found } = await shared.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables
     WHERE schemaname = 'public' AND tablename NOT IN ('effecttea_migrations', 'effecttea_launch')`,
  )
  expect(found.length).toBeGreaterThan(0)
  const truncate = `TRUNCATE ${found.map(({ name }) => name).join(', ')}`
  const emptied = Layer.unwrap(Effect.promise(async () => {
    await shared.exec(truncate)
    return pglite({ liveClient: shared })
  }))
  rows.push(await timed('pglite, shared, emptied', emptied, 'pglite'))
  await shared.close()
  console.table(rows)
}, 600_000)
