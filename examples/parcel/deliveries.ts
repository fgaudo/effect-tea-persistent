import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { SqlClient } from 'effect/sql'
import { type Json, versionOf } from '@fgaudo/effect-tea-persistent/program'
import { fromFirstVersion } from './parcel-migrations.ts'
import { parcel } from './parcel.ts'

/**
 * Finance's own table: a line for each parcel delivered. It stands for a system of finance's outside this database.
 * Within it, a query of what the parcels show would do.
 */
export const createDeliveries = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    CREATE TABLE IF NOT EXISTS deliveries (
      parcel TEXT PRIMARY KEY,
      price_in_cents INTEGER NOT NULL,
      weight_in_grams INTEGER NOT NULL,
      delivered_at BIGINT NOT NULL
    )
  `
})

const Rows = Schema.Array(
  Schema.Struct({ id: Schema.String, step: Schema.Int, version: Schema.Int, projection: Schema.String }),
)

// Only what finance needs of a view.
const Shown = Schema.Struct({
  priceInCents: Schema.NullOr(Schema.Int),
  weightInGrams: Schema.Int,
  deliveredAt: Schema.NullOr(Schema.Int),
})

/** A view as this version writes it. The rows of the first version hold kilograms, and the runtime migrates no row. */
const viewOf = (version: number, projection: string): Json => {
  const view = JSON.parse(projection) as Json
  return version === versionOf(parcel) ? view : fromFirstVersion.projection(view)
}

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
        sql`SELECT id, step, version, projection FROM effecttea_outbox WHERE name = ${parcel.name} ORDER BY id, step LIMIT ${limit}`,
        Schema.decodeUnknownEffect(Rows),
      )
      for (const { id, step, version, projection } of rows) {
        const { priceInCents, weightInGrams, deliveredAt } = yield* Schema.decodeUnknownEffect(Shown)(
          viewOf(version, projection),
        )
        if (deliveredAt !== null) {
          yield* sql`
            INSERT INTO deliveries (parcel, price_in_cents, weight_in_grams, delivered_at)
            VALUES (${id}, ${priceInCents}, ${weightInGrams}, ${deliveredAt})
          `
        }
        yield* sql`DELETE FROM effecttea_outbox WHERE name = ${parcel.name} AND id = ${id} AND step = ${step}`
      }
      return rows.length
    }))
  })
