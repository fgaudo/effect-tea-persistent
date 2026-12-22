/**
 * What a runtime writes: a `Stored<T>` in one database of SQLite or PostgreSQL, through `SqlClient`. The machine says what is stored; the storage says in which tables, and encodes it with the program's
 * schemas. Every row carries the version of the program that wrote it, and is read by migrating
 * its JSON to the program's version. Nothing here decides anything: the machine encodes what an
 * event writes, and a caller writes it in one transaction.
 *
 * This module declares the storage of one program and makes it of its parts, each in the folder `storage/` and
 * divided by what it stores: the entities, their keys, the mailbox, the replies and the outbox in
 * [`entities.ts`](storage/entities.ts), and the read model in [`projections.ts`](storage/projections.ts). The tables,
 * the dialects and the transaction are in [`tables.ts`](storage/tables.ts), the rows as the runtime writes them in
 * [`rows.ts`](storage/rows.ts), and what the parts share in [`held.ts`](storage/held.ts). A module outside the
 * storage imports this one alone.
 */
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { SqlClient } from 'effect/sql'
import type * as Machine from './machine.ts'
import { checkProgram, defect, type Program, type Request, type Types } from './program.ts'
import { type Due, entitiesOf, type Examined, type Inspection, type Suspended } from './storage/entities.ts'
import { heldOf } from './storage/held.ts'
import { type Found, projectionsOf, type Query, type Reading, type Reindexed } from './storage/projections.ts'
import { migrate } from './storage/tables.ts'

export { type Suspended, type Suspension, type Waiting } from './storage/entities.ts'
export { batch } from './storage/rows.ts'
export {
  type After,
  type Comparison,
  type Criterion,
  type Found,
  type Query,
  type Reading,
  type Reindexed,
} from './storage/projections.ts'
export { type Dialect, dialectOf, migrate, tablesMade, transaction } from './storage/tables.ts'

export interface Storage<T extends Types> {
  /**
   * Takes the lock of the entity `id` until the transaction it runs in ends, whether the entity is stored or not.
   * A step of the transactional runtime runs it first. On SQLite the transaction's `BEGIN IMMEDIATE` already holds
   * the one writer, and it does nothing.
   */
  readonly lock: (id: string) => Effect.Effect<void>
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
   * Keeps `answer` for the operation's request, as `answer` reads it, until the work that asked ends. The caller
   * wraps it in a transaction. An answer to work that has already ended is not kept.
   */
  readonly keepAnswer: (
    id: string,
    kind: Machine.Answered,
    request: Machine.OperationRequest,
    answer: Machine.Unstored<T['rejection']>,
  ) => Effect.Effect<void>
  /**
   * Writes what an event wrote, as the machine encoded it. The caller wraps it in the transaction
   * of the event. `at` is the time of the event, in milliseconds: the time the entity suspended,
   * where the event suspends it. It writes the step's row of the outbox where the storage was made
   * with the outbox.
   */
  readonly write: (id: string, written: Machine.Written, at: number) => Effect.Effect<void>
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
  /**
   * Creates the expression index of each index the program declares, where it is missing, so that a query over it is
   * a lookup. One that is missing and that the client's role may not make is a defect. `createTables` and a deploy
   * run it, and leave behind an index the program no longer declares.
   */
  readonly indexed: Effect.Effect<void>
  /** The entities of the program whose indexes match, with what callers read of them. */
  readonly query: (query: Query<T>) => Effect.Effect<ReadonlyArray<Found<T>>>
  /**
   * `Handle.read`, as the storage keeps it: the projection of the entity's row with its step, or null for none.
   */
  readonly projected: (id: string) => Effect.Effect<Reading<T> | null>
  /**
   * The step of the projection of each entity of `ids` that has a row, as `projected` gives it, in one statement:
   * what the readings that wait are compared with. The caller gives at most `batch` ids.
   */
  readonly steps: (ids: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<Readonly<{ id: string; step: number }>>>
  /**
   * `Handle.reindex`, as the storage keeps it. Each row is its own write, so a crash leaves the rest to the next
   * run. It gives how many were written, and the entities whose row the program could not compute, which keep
   * theirs. A row is written only if the state it was computed from is still the one stored: an
   * entity that took a step since wrote its own.
   */
  readonly reindex: Effect.Effect<Reindexed>
  /**
   * `Handle.expire`: deletes the callers' replies past their time at `at`, in milliseconds, and the replies and the
   * answers kept for work that has ended, in batches, and counts them. It deletes no row of
   * the outbox.
   */
  readonly expire: (at: number) => Effect.Effect<number>
  /**
   * The suspended entities of the program, the longest suspended first, each with its waits, from one snapshot
   * outside a transaction the caller left open, and at the caller's level within one.
   */
  readonly suspended: Effect.Effect<ReadonlyArray<Suspended>>
  /**
   * What is stored for the entity `id`, read as `load` reads it, with its suspension as `suspended` lists it, or null
   * when there is none. Every row is read from one snapshot, so a step that commits meanwhile is read whole or not
   * at all. Within a transaction the caller left open, the rows are read at the caller's level.
   */
  readonly inspect: (id: string) => Effect.Effect<Inspection<T> | null>
  /**
   * For `check`: what is stored for the entity `id`, read as `inspect` reads it, from one snapshot, or the cause of
   * what the program read of a row and died on, or null when there is none. What the runtime throws, a row that is
   * no JSON included, fails the call.
   */
  readonly examine: (id: string) => Effect.Effect<Examined<T> | null>
  /**
   * For `check`: a page of the program's entities past the id `after`, by id, each with whether it is suspended.
   */
  readonly entities: (after: string) => Effect.Effect<ReadonlyArray<Readonly<{ id: string; suspended: boolean }>>>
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
  return { ...entitiesOf(held, outbox), ...projectionsOf(held) }
}

/**
 * Makes the runtime's tables, and the indexes of `programs`, where they are missing: what `launch` and the deploys
 * of the programs make, with nothing of the programs run. The owner of a database runs it at each release, with every
 * program the server deploys, where the server's role may only read and write rows. It refuses a program as a deploy
 * does, before it makes anything, and dies within a transaction of its client.
 */
export const createTables = (programs: ReadonlyArray<Program<any>>): Effect.Effect<void, never, SqlClient.SqlClient> =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    // Within a transaction, that of the migrations would be a savepoint, which begins after the caller's snapshot and
    // does not take SQLite's write lock.
    if (Option.isSome(yield* Effect.serviceOption(sql.transactionService))) {
      defect('createTables runs within a transaction of its client: run it on the client outside any transaction')
    }
    for (const program of programs) checkProgram(program)
    yield* migrate
    for (const program of programs) yield* storage(program, sql).indexed
  })
