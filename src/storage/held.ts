/**
 * What the storage of one program holds once its schemas are read, which the modules of the storage share: the program,
 * its client, and the readings of what an older version wrote. `storage`, in [`storage.ts`](../storage.ts),
 * makes one `Held` for each program, and gives it to each module's part of the storage.
 */
import * as Effect from 'effect/Effect'
import type * as Schema from 'effect/Schema'
import { SqlClient } from 'effect/sql'
import * as Machine from '../machine.ts'
import {
  decode,
  type Json,
  type Migrated,
  migrationOf,
  type Piece,
  type Program,
  readFrom,
  type Types,
  versionOf,
} from '../program.ts'
import { type Guard, unguarded } from './rows.ts'
import { dialectOf, transaction } from './tables.ts'

/** What the storage of one program holds, as `heldOf` makes it. */
export type Held<T extends Types> = ReturnType<typeof heldOf<T>>

/** What the storage of `program` holds on the client `given`, with its schemas read once. */
export const heldOf = <T extends Types>(program: Program<T>, given: SqlClient.SqlClient) => {
  // A client that renames names would rename the storage's own columns.
  const sql = given.withoutTransforms()
  const name = program.name
  const version = versionOf(program)
  const dialect = dialectOf(sql)

  /**
   * Writes `record` into `table`, or over the row of the same `keys`: an upsert, which both dialects read alike.
   */
  const upsert = (table: string, keys: ReadonlyArray<string>, record: Readonly<Record<string, unknown>>) =>
    sql`INSERT INTO ${sql(table)} ${sql.insert(record)} ON CONFLICT (${sql.literal(keys.join(', '))}) DO UPDATE SET ${
      sql.literal(
        Object.keys(record).filter((column) => !keys.includes(column)).map((column) => `${column} = excluded.${column}`)
          .join(', '),
      )
    }`

  /**
   * The rows `read` gives from `table`, through their schema: a row it refuses fails the call that meets it, and
   * names where it is.
   */
  const rows = <A>(table: string, decode: (held: unknown) => Effect.Effect<A, Schema.SchemaError>) =>
  <E>(read: Effect.Effect<ReadonlyArray<unknown>, E>): Effect.Effect<A, E | Error> =>
    Effect.flatMap(read, (held) =>
      Effect.mapError(
        decode(held),
        (error) =>
          new Error(`a row of '${table}' for the program '${name}' is no row the runtime writes: ${error.message}`),
      ))

  /**
   * The value of the kind `of` that a row holds as `text`, written by the version `from`. The text is parsed outside
   * `guard`, since a text that is no JSON is no row the runtime writes. The migrations and the schema are the
   * program's, and run inside it, and so does the refusal of a version the program does not have.
   */
  const read = <K extends Migrated>(of: K, text: string, from: number, guard: Guard = unguarded) => {
    const held = JSON.parse(text) as Json
    return guard(() => readFrom(program, of, from, held))
  }

  /** A key's work, as `read` reads a value: its wrapper is the runtime's, and what it wraps is the program's. */
  const readWork = (text: string, from: number, guard: Guard = unguarded): Piece<T['operation'], T['internal']> => {
    const held = JSON.parse(text) as Readonly<Record<string, Json>>
    const up = (of: Migrated, json: Json | undefined) => migrationOf(program, of, from)(json ?? null)
    return guard(() =>
      decode(
        Machine.workCodec(program),
        held._tag === 'Timer'
          ? { ...held, message: up('internal', held.message) }
          : { ...held, operation: up('operation', held.operation) },
      )
    )
  }

  /**
   * Runs `effect` in one transaction, whose statements read one snapshot. At PostgreSQL's default level each
   * statement reads a snapshot of its own, so the transaction begins at `REPEATABLE READ`, whose statements read its
   * first. The level is read where the transaction is the outermost: inside a transaction the caller
   * left open, the statements read at the caller's level.
   */
  const snapshot = <A, E, R>(effect: Effect.Effect<A, E, R>) => transaction(sql, effect, 'REPEATABLE READ')

  /**
   * The clause that locks the rows a statement reads its condition from, on PostgreSQL. A statement that writes or
   * deletes a row on a condition reads the condition from a row it has locked: on a pool at `READ COMMITTED` the
   * statement then waits for a transaction that holds the row, and reads the condition again on the row committed. On SQLite one transaction writes at a time, and the clause is empty.
   */
  const lockingTheCondition = sql.literal(dialect === 'pg' ? 'FOR UPDATE' : '')
  /**
   * The clause of `lockingTheCondition` for a batch of a sweep, which skips a row another transaction holds rather
   * than waiting for it. A row skipped is read again by a later batch or sweep, and a row a transaction committed
   * meanwhile is read again on the row committed. On SQLite the clause is empty.
   */
  const lockingTheConditionSkipping = sql.literal(dialect === 'pg' ? 'FOR UPDATE SKIP LOCKED' : '')

  return {
    program,
    sql,
    name,
    version,
    dialect,
    upsert,
    rows,
    read,
    readWork,
    snapshot,
    lockingTheCondition,
    lockingTheConditionSkipping,
  }
}
