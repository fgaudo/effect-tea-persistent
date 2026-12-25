/**
 * The office's boundary. A contract is a row of the application's, which the accountant's queries read. The room and the
 * lease are entities. The three change together, or none does.
 */
import * as Data from 'effect/Data'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Schedule from 'effect/Schedule'
import * as Schema from 'effect/Schema'
import { SqlClient, SqlSchema } from 'effect/sql'
import type { Handle, Runtime, TypesOf, Unavailable } from '@fgaudo/effect-tea-persistent'
import type { lease } from './lease.ts'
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

/** A creation that must make the entity, or be the retry that made it. Any other answer undoes the transaction. */
const created = <E>(creation: Effect.Effect<{ readonly _tag: string }, E>) =>
  Effect.flatMap(creation, ({ _tag }) => _tag === 'Created' ? Effect.void : Effect.die(`a creation was answered ${_tag}`))

const leaseOf = ({ id, tenant, room, code, endsAt }: Contract) => ({
  flags: { tenant, room, code, endsAt },
  requestId: id,
  sender: { _tag: 'Office' } as const,
})

/**
 * Signs a contract: its row, its room and its lease. The office's page draws the contract's id once, so a signing sent
 * again signs nothing twice.
 */
export const sign = ({ transaction, rooms, leases }: Office) => (contract: Contract) =>
  transaction(Effect.gen(function*() {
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
    yield* created(leases.create(contract.id, leaseOf(contract)))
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

/**
 * Makes the rooms and the leases of the contracts signed before there were entities, and gives how many. It runs in the
 * release that brings the entities alone, with the old application stopped, and before the server takes a request. Cut
 * halfway, it is run again from its start.
 */
export const load = ({ transaction, rooms, leases }: Office, pageSize: number) =>
  Effect.gen(function*() {
    let loaded = 0
    for (let after = '';;) {
      const page = yield* lastContracts(after, pageSize)
      const last = page.at(-1)
      if (last === undefined) return loaded
      yield* transaction(Effect.forEach(page, (contract) =>
        Effect.gen(function*() {
          const letting = { lease: contract.id, code: contract.code }
          // By creations alone: the request that created an entity is known for as long as the entity is.
          yield* created(rooms.create(contract.room, { flags: { letting }, requestId: contract.id, sender: 'Office' }))
          yield* created(leases.create(contract.id, leaseOf(contract)))
        }), { discard: true })).pipe(Effect.retry(again))
      loaded += page.length
      after = last.room
    }
  })
