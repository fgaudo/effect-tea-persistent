/**
 * The files of `stored/`, each a database as a release leaves it: the statements that make its tables and the indexes of
 * its programs, on each dialect, and its rows, which are the same on both. `runtime.test_scenario.ts` plays what they hold.
 *
 *     bun run stored <release>    writes the file of the release that the present code is of, as `0.2.0`
 *
 * It refuses a release that has its tag, as `v0.1.0`: what a published release stored never changes.
 */
import * as Effect from 'effect/Effect'
import { SqlClient, Statement } from 'effect/sql'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Release } from './runtime.test_release.ts'
import { played, worker } from './runtime.test_scenario.ts'
import { onTestClock } from './runtime.test_shared.ts'
import { launch } from './runtime.ts'
import { createTables, type Dialect, dialectOf } from './storage.ts'

export type Row = Readonly<Record<string, string | number | null>>
/** The rows of each table, by its name. */
export type Rows = Readonly<Record<string, ReadonlyArray<Row>>>
/** A database of a release. Each statement is a list of its lines, so that a review reads what changed. */
export type Stored = Readonly<{ statements: Readonly<Record<Dialect, ReadonlyArray<ReadonlyArray<string>>>>; rows: Rows }>
export type Storing = Pick<Release, 'createTables' | 'launch'>

const folder = resolve(import.meta.dir, '../stored')

/** The releases that have a file, in their order. */
export const releases: ReadonlyArray<string> = readdirSync(folder).map((file) => file.replace(/\.json$/, ''))
  .sort((one, other) => one.localeCompare(other, 'en', { numeric: true }))
export const last = releases.at(-1)!

export const fileOf = (release: string): Stored => JSON.parse(readFileSync(join(folder, `${release}.json`), 'utf8')) as Stored

/** The tables of the runtime. */
export const tables = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql.onDialectOrElse({
    pg: () => sql<{ name: string }>`SELECT relname AS name FROM pg_class WHERE relkind = 'r' AND relname LIKE 'effecttea%'`,
    orElse: () => sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'effecttea%'`,
  })
  return rows.map(({ name }) => name).sort()
})

/** `rows` in an order that no database decides. */
const inOrder = (rows: ReadonlyArray<Row>) =>
  [...rows].sort((one, other) => JSON.stringify(one) < JSON.stringify(other) ? -1 : 1)

/** Every row of the tables. The time at which `Migrator` recorded a migration is the host's own, and is left out. */
export const rowsOf = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const found: Record<string, ReadonlyArray<Row>> = {}
  for (const table of yield* tables) {
    const rows = yield* sql<Record<string, string | number | bigint | null>>`SELECT * FROM ${sql(table)}`
    found[table] = inOrder(rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).filter(([column]) => table !== 'effecttea_migrations' || column !== 'created_at')
          .map(([column, held]) => [column, typeof held === 'bigint' ? Number(held) : held]),
      )))
  }
  return found as Rows
})

/** Makes a database by `release`, and gives what it holds, with the statements that made its tables. */
export const written = (release: Storing) =>
  Effect.gen(function*() {
    const statements: Array<ReadonlyArray<string>> = []
    const listening: Statement.Transformer = (statement) =>
      Effect.sync(() => {
        const [made] = statement.compile()
        if (/^\s*(CREATE|ALTER|DROP)\b/i.test(made)) {
          statements.push(made.split('\n').map((line) => line.trim()).filter((line) => line !== ''))
        }
        return statement
      })
    yield* Effect.provideService(release.createTables([worker]), Statement.CurrentTransformer, listening)
    yield* played(release)
    return { statements, rows: yield* rowsOf }
  })

/** Makes the database of `file` on the client's, which is empty. */
export const restored = ({ rows, statements }: Stored) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    for (const lines of statements[dialectOf(sql)]) yield* sql.unsafe(lines.join('\n'))
    for (const [table, held] of Object.entries(rows)) {
      for (const row of held) yield* sql`INSERT INTO ${sql(table)} ${sql.insert(row)}`
    }
  })

/** A table as the database declares it: each column with its type, and the columns of its key in their order. */
export const shapeOf = (table: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const columns = yield* sql.onDialectOrElse({
      pg: () => sql<{ name: string; type: string; nullable: boolean; key: number }>`
        SELECT attname AS name, format_type(atttypid, atttypmod) || coalesce(' ' || collname, '') AS type,
          NOT attnotnull AS nullable, coalesce(array_position(indkey::int2[], attnum), -1)::int + 1 AS key
        FROM pg_attribute LEFT JOIN pg_collation ON pg_collation.oid = attcollation
          LEFT JOIN pg_index ON indrelid = attrelid AND indisprimary
        WHERE attrelid = ${table}::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`,
      orElse: () => sql<{ name: string; type: string; nullable: number; key: number }>`
        SELECT name, type, "notnull" = 0 AS nullable, pk AS key FROM pragma_table_info(${table}) ORDER BY cid`,
    })
    return {
      columns: Object.fromEntries(columns.map(({ name, nullable, type }) => [name, `${type}${nullable ? ' or null' : ''}`])),
      key: columns.filter(({ key }) => key > 0).sort((one, other) => one.key - other.key).map(({ name }) => name),
    }
  })

/** What ends the id of each copy of a row: 300 of them, past the 256 of a page that a migration may take. */
const copies = Array.from({ length: 300 }, (_, at) => ` copy ${at + 1}`)

/** Copies each row that lies under the name and the id of an entity to other ids. */
const copied = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  for (const table of yield* tables) {
    const columns = Object.keys((yield* shapeOf(table)).columns)
    if (!columns.includes('id')) continue
    const given = columns.map((column) => column === 'id' ? `id || ' copy ' || CAST(at AS TEXT)` : column)
    yield* sql.unsafe(`
      WITH RECURSIVE copies (at) AS (SELECT 1 UNION ALL SELECT at + 1 FROM copies WHERE at < ${copies.length})
      INSERT INTO ${table} (${columns.join(', ')}) SELECT ${given.join(', ')} FROM ${table} CROSS JOIN copies`)
  }
})

/** The file that holds each table on PostgreSQL, which another takes the place of where the table is written anew. */
const nodes = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const found = yield* sql.onDialectOrElse({
    pg: () => sql<{ name: string; node: number }>`
      SELECT relname AS name, relfilenode::bigint::text AS node FROM pg_class WHERE relkind = 'r' AND relname LIKE 'effecttea%'`,
    orElse: () => Effect.succeed([]),
  })
  return new Map(found.map(({ name, node }) => [name, node]))
})

/** What `one` holds and `other` does not. */
const beyond = (one: ReadonlySet<string>, other: ReadonlySet<string>) => [...one].filter((held) => !other.has(held))

/** `rows` without the number of the newest launch, which a migration raises, and that number. */
const numbered = (rows: Rows) => {
  const [{ newest = null, ...launch } = {}] = rows['effecttea_launch'] ?? []
  return { newest: Number(newest), rows: { ...rows, effecttea_launch: [launch] } as Rows }
}

/** The rows as texts, by the columns given alone. */
const textsOf = (rows: ReadonlyArray<Row>, columns: ReadonlyArray<string> = Object.keys(rows[0] ?? {})) =>
  new Set(rows.map((row) =>
    JSON.stringify([...columns].sort().map((column) => [column, row[column]]))
  ))

/**
 * What the migrations of `release` do amiss to the database of `older`, or nothing. `last` holds the rows of a database
 * that `release` made. `mended` holds, whole, the rows of each table that `last` rightly holds otherwise.
 */
export const amiss = (older: Stored, last: Rows, release: Storing, mended: Rows = {}) =>
  Effect.gen(function*() {
    const found: Array<string> = []
    const looked = Effect.gen(function*() {
      const columns = new Map<string, ReadonlyArray<string>>()
      for (const table of yield* tables) columns.set(table, Object.keys((yield* shapeOf(table)).columns))
      return { columns, ...numbered(yield* rowsOf), nodes: yield* nodes }
    })
    yield* restored(older)
    yield* copied
    const before = yield* looked
    yield* release.createTables([worker])
    const after = yield* looked

    // Each migration raises the number, so that no process of an older launch writes after it.
    const [ran, listed] = [before, after].map(({ rows }) => rows['effecttea_migrations']!.length) as [number, number]
    if (after.newest < before.newest + listed - ran) found.push('effecttea_launch: a migration leaves the number of the newest launch behind')
    // An older process that still reads misreads nothing of what keeps its name. The list of the migrations has grown.
    for (const [table, columns] of before.columns) {
      if (!after.columns.has(table)) continue
      if (after.nodes.get(table) !== before.nodes.get(table)) found.push(`${table}: the table is written anew`)
      const kept = columns.filter((column) => after.columns.get(table)!.includes(column))
      const [was, is] = [textsOf(before.rows[table]!, kept), textsOf(after.rows[table]!, kept)]
      if (beyond(was, is).length > 0 || (table !== 'effecttea_migrations' && beyond(is, was).length > 0)) {
        found.push(`${table}: a column that keeps its name holds another value`)
      }
    }

    // Each entity that both hold is stored as the last file stores it, and so is each of its copies.
    const address = ({ id, name }: Row) => JSON.stringify([name, id])
    const held = new Set(Object.values(older.rows).flat().map(address))
    const spread = (rows: ReadonlyArray<Row>) =>
      rows.flatMap((row) =>
        !('id' in row) ? [row] : held.has(address(row)) ? ['', ...copies].map((end) => ({ ...row, id: `${row['id']}${end}` })) : [])
    for (const [table, rows] of Object.entries(numbered(last).rows)) {
      const [expected, is] = [textsOf(spread(mended[table] ?? rows)), textsOf(after.rows[table] ?? [])]
      const other = beyond(is, expected)
      if (other.length === 0 && is.size === expected.size) continue
      found.push(`${table}: ${other.length} of ${is.size} rows are not as the last file holds them, of ${expected.size}\n${other[0] ?? ''}`)
    }
    return found
  })

if (import.meta.main) {
  const release = Bun.argv[2] ?? ''
  if (!/^\d+\.\d+\.\d+$/.test(release)) throw new Error(`name the release to write the file of, as ${last}, and not '${release}'`)
  if (Bun.spawnSync(['git', 'tag', '--list', `v${release}`]).stdout.length > 0) {
    throw new Error(`${release} is published, and its file never changes: name the release that comes after it`)
  }
  const statements: Partial<Record<Dialect, Stored['statements'][Dialect]>> = {}
  let rows: Rows = {}
  await onTestClock(Effect.gen(function*() {
    const made = yield* written({ createTables, launch })
    statements[dialectOf(yield* SqlClient.SqlClient)] = made.statements
    rows = made.rows
  }))
  writeFileSync(join(folder, `${release}.json`), `${JSON.stringify({ statements, rows }, null, 2)}\n`)
}
