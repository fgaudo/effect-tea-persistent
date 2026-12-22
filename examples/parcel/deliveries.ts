import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { SqlClient } from 'effect/sql'
import { parcel } from './parcel.ts'

/** Finance's own table: a line for each parcel delivered. */
export const createDeliveries = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    CREATE TABLE IF NOT EXISTS deliveries (
      parcel TEXT PRIMARY KEY,
      price_in_cents INTEGER NOT NULL,
      delivered_at BIGINT NOT NULL
    )
  `
})

const Rows = Schema.Array(Schema.Struct({ id: Schema.String, step: Schema.Int, projection: Schema.String }))

// Only what finance needs of a view, which is the same in the rows that the first version wrote.
const Shown = Schema.fromJsonString(Schema.Struct({
  priceInCents: Schema.NullOr(Schema.Int),
  deliveredAt: Schema.NullOr(Schema.Int),
}))

/**
 * Writes finance's lines from the oldest rows of the outbox, and gives how many rows it handled.
 *
 * The lines and the deletions commit together, so a crash repeats no line and misses none.
 */
export const recordDeliveries = (limit: number) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql.withTransaction(Effect.gen(function*() {
      const rows = yield* Effect.flatMap(
        sql`SELECT id, step, projection FROM effecttea_outbox WHERE name = ${parcel.name} ORDER BY id, step LIMIT ${limit}`,
        Schema.decodeUnknownEffect(Rows),
      )
      for (const { id, step, projection } of rows) {
        const { priceInCents, deliveredAt } = yield* Schema.decodeEffect(Shown)(projection)
        if (deliveredAt !== null) {
          yield* sql`
            INSERT INTO deliveries (parcel, price_in_cents, delivered_at)
            VALUES (${id}, ${priceInCents}, ${deliveredAt})
          `
        }
        yield* sql`DELETE FROM effecttea_outbox WHERE name = ${parcel.name} AND id = ${id} AND step = ${step}`
      }
      return rows.length
    }))
  })
