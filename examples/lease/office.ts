/**
 * The office's boundary. A contract is a row of the application's, which the accountant's queries read beside what the
 * leases show. The room and the lease are entities. The three change together, or none does.
 */
import * as Data from 'effect/Data'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Schedule from 'effect/Schedule'
import * as Schema from 'effect/Schema'
import { SqlClient, SqlSchema } from 'effect/sql'
import type { Handle, Runtime, TypesOf, Unavailable } from '@fgaudo/effect-tea-persistent'
import { lease } from './lease.ts'
import type { room } from './room.ts'

/** What the office calls: the runtime's `transaction`, or a world's, and the handles of the two programs. */
export type Office = Readonly<{
  transaction: Runtime['transaction']
  rooms: Handle<TypesOf<typeof room>>
  leases: Handle<TypesOf<typeof lease>>
}>

const Contract = Schema.Struct({
  id: Schema.String,
  tenant: Schema.String,
  room: Schema.String,
  code: Schema.String,
  endsAt: Schema.DateTimeUtcFromMillis,
})
export type Contract = typeof Contract.Type

export const createContracts = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`CREATE TABLE IF NOT EXISTS contracts (
    id TEXT PRIMARY KEY, tenant TEXT NOT NULL, room TEXT NOT NULL, code TEXT NOT NULL, ends_at DOUBLE PRECISION NOT NULL
  )`
  // For the query of the loading, which else reads the whole table for each row.
  yield* sql`CREATE INDEX IF NOT EXISTS contracts_by_room ON contracts (room, ends_at, id)`
  // The contracts that the last loading could not load, for a person to look at.
  yield* sql`CREATE TABLE IF NOT EXISTS problems (contract TEXT PRIMARY KEY, why TEXT NOT NULL)`
})

/** The room was not let, and so nothing of the contract is stored. */
export class RoomNotLet extends Data.TaggedError('RoomNotLet')<{ readonly why: 'Rejected' | 'NotFound' | 'Suspended' }> {}

/** The contract's id is of a contract signed before, for another room. Nothing is stored. */
export class SignedForAnotherRoom extends Data.TaggedError('SignedForAnotherRoom')<{ readonly room: string }> {}

// A transaction that failed for now may have committed. So it runs again whole, and what it had stored stays as it is.
const again = {
  while: (error: Readonly<{ _tag: string; isRetryable?: boolean }>) =>
    error._tag === ('Unavailable' satisfies Unavailable['_tag']) || error.isRetryable === true,
  schedule: Schedule.exponential('50 millis'),
  times: 3,
}

/** An entity was not created, by the answer `why`. */
export class NotCreated extends Data.TaggedError('NotCreated')<{ readonly why: string }> {}

/** A creation that must make the entity, or be the retry that made it. Any other answer undoes the transaction. */
const created = <E>(creation: Effect.Effect<{ readonly _tag: string }, E>) =>
  Effect.flatMap(creation, ({ _tag }) => _tag === 'Created' ? Effect.void : Effect.fail(new NotCreated({ why: _tag })))

const leaseOf = ({ id, tenant, room, code, endsAt }: Contract) => ({
  flags: { tenant, room, code, endsAt },
  requestId: id,
  sender: { _tag: 'Office' } as const,
})

/** What a signing writes: the contract's row, its room and its lease. It runs in a transaction of its caller. */
const writeContract = ({ rooms, leases }: Office) =>
  Effect.fnUntraced(function*(contract: Contract) {
    const sql = yield* SqlClient.SqlClient
    const written = yield* sql`INSERT INTO contracts (id, tenant, room, code, ends_at)
      VALUES (${contract.id}, ${contract.tenant}, ${contract.room}, ${contract.code}, ${DateTime.toEpochMillis(contract.endsAt)})
      ON CONFLICT (id) DO NOTHING RETURNING id`
    if (written.length === 0) {
      // The row commits only with its room and its lease, so a row that is there says that all was signed before.
      const [before] = yield* sql<{ room: string }>`SELECT room FROM contracts WHERE id = ${contract.id}`
      if (before !== undefined && before.room !== contract.room) return yield* new SignedForAnotherRoom(before)
      return
    }
    const taken = yield* rooms.send(
      contract.room,
      { _tag: 'Taken', lease: contract.id, code: contract.code },
      { requestId: contract.id, sender: 'Office' },
    )
    // An answer is no failure: the row would commit without its room. So the body fails, and the row is undone.
    if (taken._tag !== 'Accepted') return yield* new RoomNotLet({ why: taken._tag })
    // Only a signing creates a lease under a contract's id, and its row says so. So another answer is a bug of the office.
    yield* created(leases.create(contract.id, leaseOf(contract))).pipe(Effect.catchTag('NotCreated', Effect.die))
  })

/** Signs a contract. The office's page draws the contract's id once, so a signing sent again signs nothing twice. */
export const sign = (office: Office) => (contract: Contract) =>
  office.transaction(writeContract(office)(contract)).pipe(Effect.timeout('5 seconds'), Effect.retry(again))

/** Signs two contracts, or neither: a tenant who needs two rooms takes no single one. */
export const signBoth = (office: Office) => (first: Contract, second: Contract) =>
  office.transaction(Effect.andThen(writeContract(office)(first), writeContract(office)(second))).pipe(
    Effect.timeout('5 seconds'),
    Effect.retry(again),
  )

/**
 * The contracts whose lease still runs, for the accountant, as each lease shows it. The contract's own row does not say
 * so, since the lease ends by a timer, which writes no row of the application.
 */
export const runningContracts = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const status = sql.onDialectOrElse({
    pg: () => sql`CAST(shown.projection AS JSONB) ->> 'status'`,
    orElse: () => sql`shown.projection ->> 'status'`,
  })
  return yield* sql<{ id: string; tenant: string; room: string }>`
    SELECT contracts.id, contracts.tenant, contracts.room
    FROM contracts JOIN effecttea_projections AS shown ON shown.name = ${lease.name} AND shown.id = contracts.id
    WHERE ${status} = 'Active' ORDER BY contracts.id`
})

/**
 * Adds the rooms of a new floor, all of them or none. `listChanged` clears the list of rooms that the office's pages
 * keep in memory, once the rooms are stored.
 */
export const addRooms = ({ transaction, rooms }: Office, listChanged: Effect.Effect<void>) => (ids: ReadonlyArray<string>) =>
  transaction(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql.afterCommit(listChanged)
    yield* Effect.all(
      ids.map((id) => created(rooms.create(id, { flags: { letting: null }, requestId: `add-${id}`, sender: 'Office' }))),
      { concurrency: 'unbounded', discard: true },
    )
  })).pipe(Effect.timeout('5 seconds'), Effect.retry(again))

// The last contract of each room. The room was given back under the ones before, which are rows and no more.
const lastContracts = Effect.fnUntraced(function*(after: string, limit: number) {
  const sql = yield* SqlClient.SqlClient
  return yield* SqlSchema.findAll({
    Request: Schema.Struct({ after: Schema.String, limit: Schema.Int }),
    Result: Contract,
    execute: ({ after, limit }) =>
      sql`SELECT id, tenant, room, code, ends_at AS "endsAt" FROM contracts
        WHERE room > ${after} AND NOT EXISTS (
          SELECT 1 FROM contracts later
          WHERE later.room = contracts.room AND (later.ends_at, later.id) > (contracts.ends_at, contracts.id)
        ) ORDER BY room LIMIT ${limit}`,
  })({ after, limit })
})

// The room and the lease of one contract signed before. By creations alone: the request that created an entity is known
// for as long as the entity is.
const loadContract = ({ rooms, leases }: Office) => (contract: Contract) =>
  Effect.andThen(
    created(leases.create(contract.id, leaseOf(contract))),
    created(rooms.create(contract.room, {
      flags: { letting: { lease: contract.id, code: contract.code } },
      requestId: contract.id,
      sender: 'Office',
    })),
  )

/**
 * Makes the rooms and the leases of the contracts signed before there were entities. It gives how many contracts it
 * read, and the problems: those that could not be loaded, which it writes in a table too. It runs in the release that
 * brings the entities alone, with the old application stopped, and before the server takes a request. Cut halfway, it
 * is run again from its start.
 */
export const load = (office: Office, pageSize: number) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`DELETE FROM problems`
    let read = 0
    for (let after = '';;) {
      const page = yield* lastContracts(after, pageSize)
      const last = page.at(-1)
      if (last === undefined) {
        const problems = yield* sql<{ contract: string; why: string }>`SELECT contract, why FROM problems ORDER BY contract`
        return { read, problems }
      }
      yield* office.transaction(Effect.forEach(page, (contract) =>
        // The transaction within fails alone, and undoes the lease whose room was not created.
        office.transaction(loadContract(office)(contract)).pipe(
          Effect.catchTag('NotCreated', ({ why }) =>
            // A page run again may find the problem that it wrote.
            sql`INSERT INTO problems (contract, why) VALUES (${contract.id}, ${why})
              ON CONFLICT (contract) DO UPDATE SET why = excluded.why`),
        ), { discard: true })).pipe(Effect.retry(again))
      read += page.length
      after = last.room
    }
  })
