/**
 * What a runtime writes: a `Stored<T>` in one database of SQLite or PostgreSQL, through `SqlClient`. The machine
 * decides what is stored and encodes it. The storage says in which tables, and writes through one gate.
 * Every row carries the version of the program that wrote it, and is read by migrating its JSON to the program's.
 *
 * This module declares the storage of one program and makes it of its parts, each in the folder `storage/` and
 * divided by what it stores: the entities, their keys, the mailbox, the replies and the outbox in
 * [`entities.ts`](storage/entities.ts), and the read model in [`projections.ts`](storage/projections.ts). The tables,
 * the dialects and the gate are in [`tables.ts`](storage/tables.ts), the rows as the runtime writes them in
 * [`rows.ts`](storage/rows.ts), and what the parts share in [`held.ts`](storage/held.ts). A module outside the
 * storage imports this one alone.
 */
import * as Effect from 'effect/Effect'
import { SqlClient } from 'effect/sql'
import type * as Machine from './machine.ts'
import { checkProgram, type Program, type Request, type Types } from './program.ts'
import { type Due, entitiesOf, type Examined, type Inspection, type Suspended } from './storage/entities.ts'
import { heldOf } from './storage/held.ts'
import { type Found, type Page, projectionsOf, type Query, type Reading } from './storage/projections.ts'
import { type Entrance, gate, makeTables, migrate, outside, type Replaced } from './storage/tables.ts'

export { keptForRuns, type Suspended, type Waiting } from './storage/entities.ts'
export { batch, Rows, SuspendedOn } from './storage/rows.ts'
export {
  type After,
  type Comparison,
  type Criterion,
  type Found,
  type Query,
  type Reading,
  type Reindexed,
} from './storage/projections.ts'
export {
  type Dialect,
  dialectOf,
  type Entrance,
  migrate,
  newestIs,
  outside,
  passes,
  raise,
  Replaced,
  sealed,
  tablesMade,
  Taken,
  transaction,
} from './storage/tables.ts'

export interface Storage<T extends Types> {
  /**
   * Runs `body` in one transaction, through the gate of [`tables.ts`](storage/tables.ts), which alone gives a `Writer`:
   * so no entrance writes with a guard left out. It fails where a launch newer than `launch` holds the database, and a
   * `launch` of null is the owner's, which none replaces. It holds the lock of the entity `id` until it ends, or of none
   * for null. `how` says how it passes the gate.
   */
  readonly writing: <A, R>(
    launch: number | null,
    id: string | null,
    body: (to: Writer<T>) => Effect.Effect<A, never, R>,
    how?: Entrance,
  ) => Effect.Effect<A, Replaced, R>
  /** What is stored for the entity `id`, its replies left out, or null when there is none. */
  readonly load: (id: string) => Effect.Effect<Machine.Stored<T> | null>
  /**
   * The reply stored for the entity `id` under `request`, or null for none: what a `Receive` is given. A caller's reply past its time at `at`, in milliseconds, is none.
   */
  readonly reply: (
    id: string,
    request: Request,
    at: number,
  ) => Effect.Effect<Machine.StoredReply<T['rejection']> | null>
  /**
   * The answer kept for the operation's request `request` to the entity `id`, as a creation or a message by `kind`,
   * or null for none: a creation `init` rejected, or `NotFound`. No entity stores these, so the storage keeps them
   * for the operation while its work holds, and a run after a crash is given them again.
   */
  readonly answer: (
    id: string,
    kind: Machine.Answered,
    request: Machine.OperationRequest,
  ) => Effect.Effect<Machine.Unstored<T['rejection']> | null>
  /**
   * The entities whose state holds an operation: what a process activates when it starts, without waiting for a
   * caller. So an operation a crash interrupted runs again. A timer needs no activation of its own, since its time is
   * stored and `due` gives it. A suspended entity handles nothing until an operator resumes it, and is left out. No
   * other entity holds a message, since each transaction handles the mailbox to its end.
   */
  readonly interrupted: Effect.Effect<ReadonlyArray<string>>
  /**
   * The stored timers: at most `batch` entities with a timer due by `now`, by id, past the id `after`, and on the
   * last page the earliest time past `now`, or null. A suspended entity is left out, since no timer of its fires.
   */
  readonly due: (now: number, after?: string) => Effect.Effect<Due>
  /** The entities of the program whose indexes match, with what callers read of them. */
  readonly query: (query: Query<T>) => Effect.Effect<ReadonlyArray<Found<T>>>
  /** `Handle.read`: the projection of the entity's row with its step, or null for none. */
  readonly projected: (id: string) => Effect.Effect<Reading<T> | null>
  /**
   * `Handle.suspended`: each entity with its waits, from one snapshot outside a transaction the caller left open, and
   * at the caller's level within one.
   */
  readonly suspended: Effect.Effect<ReadonlyArray<Suspended>>
  /**
   * What `Handle.inspect` reads, as `load` reads it, with the suspension as `suspended` lists it, or null for none. It
   * reads at the level `suspended` does.
   */
  readonly inspect: (id: string) => Effect.Effect<Inspection<T> | null>
  /**
   * For `check`, and for `member` of a world: what is stored for the entity `id`, read as `inspect` reads it, from one
   * snapshot, or the cause of what the program read of a row and died on, or null when there is none. What the runtime
   * throws, a row that is no JSON included, fails the call.
   */
  readonly examine: (id: string) => Effect.Effect<Examined<T> | null>
  /** A page of the program's entities past the id `after`, by id, each with whether it is suspended. */
  readonly entities: (after: string) => Effect.Effect<ReadonlyArray<Readonly<{ id: string; suspended: boolean }>>>
}

/** What writes for one program, within the transaction of the gate that gave it. */
export interface Writer<T extends Types> {
  /**
   * Keeps `answer` for the operation's request, as `answer` reads it, until the work that asked ends. An answer to work
   * that has already ended is not kept.
   */
  readonly keepAnswer: (
    id: string,
    kind: Machine.Answered,
    request: Machine.OperationRequest,
    answer: Machine.Unstored<T['rejection']>,
  ) => Effect.Effect<void>
  /**
   * Writes what an event wrote, as the machine encoded it. `at` is the time of the event, in milliseconds: the time the
   * entity suspended, where the event suspends it. It writes the step's row of the outbox where the storage was made
   * with the outbox.
   */
  readonly write: (id: string, written: Machine.Written, at: number) => Effect.Effect<void>
  /**
   * Creates the expression index of each index the program declares, where it is missing, so that a query over it is
   * a lookup. One that is missing and that the client's role may not make is a defect. `createTables` and a deploy
   * run it, and leave behind an index the program no longer declares.
   */
  readonly indexed: Effect.Effect<void>
  /**
   * A part of `Handle.reindex`: the entities `ids`, read and written in this transaction, save those that another
   * transaction holds, which it names. It waits for none, since it holds others.
   */
  readonly reindex: (ids: ReadonlyArray<string>) => Effect.Effect<Page>
  /** A batch of `Handle.sweep` at the time `at`, in milliseconds. It gives how many rows it deleted. */
  readonly sweep: (at: number) => Effect.Effect<number>
}

/**
 * The storage of one program's entities, on one client, with its schemas read once. Where `outbox` is true, each
 * creation and each step whose projection changed writes its row of the outbox.
 */
export const storage = <T extends Types>(
  program: Program<T>,
  sql: SqlClient.SqlClient,
  outbox: boolean = false,
): Storage<T> => {
  const held = heldOf(program, sql)
  const entities = entitiesOf(held, outbox)
  const projections = projectionsOf(held)
  const writer: Writer<T> = { ...entities.writes, ...projections.writes }
  return {
    ...entities.reads,
    ...projections.reads,
    writing: (launch, id, body, how) =>
      gate(held.sql, launch, id === null ? null : { name: program.name, id }, Effect.suspend(() => body(writer)), how),
  }
}

/**
 * Makes the runtime's tables, and the indexes of `programs`, where they are missing: what `launch` and the deploys
 * of the programs make, with nothing of the programs run. The owner of a database runs it before each deploy, with every
 * program the server deploys, where the server's role may only read and write rows. It refuses a program as a deploy
 * does, before it makes anything, and dies within a transaction of its client. On PostgreSQL it makes tables in the first
 * schema of the `search_path`, and logs a warning where the role may write those of another schema, which stops a launch.
 *
 * It alone migrates the tables that an older release of the library made, in one transaction. That stops the servers of
 * the older release, and nothing undoes it. It dies on tables that a newer release migrated.
 */
export const createTables = (programs: ReadonlyArray<Program<any>>): Effect.Effect<void, never, SqlClient.SqlClient> =>
  // Within a transaction, that of the migrations would be a savepoint, which begins after the caller's snapshot and
  // does not take SQLite's write lock.
  Effect.flatMap(SqlClient.SqlClient, (sql) => outside(sql, Effect.gen(function*() {
    for (const program of programs) checkProgram(program)
    yield* migrate
    for (const program of programs) yield* Effect.orDie(storage(program, sql).writing(null, null, (to) => to.indexed))
  })))

/** What a launch does of the tables, outside any transaction of its client, as `createTables`. */
export const tablesForLaunch: Effect.Effect<void, never, SqlClient.SqlClient> =
  Effect.flatMap(SqlClient.SqlClient, (sql) => outside(sql, makeTables))
