import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import { SqlClient } from 'effect/sql'
import { launch } from '@fgaudo/effect-tea-persistent'
import { versionOf } from '@fgaudo/effect-tea-persistent/program'
import { tell } from './boundary.ts'
import { createDeliveries, recordDeliveries } from './deliveries.ts'
import { firstParcel, firstStates, written } from './parcel.test_version1.ts'
import { parcel } from './parcel.ts'
import { makeWorld } from './services.test_doubles.ts'

test('a crash of the report misses no delivery and repeats none, and it reads the rows of the first version', () =>
  Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* createDeliveries
      const runtime = yield* launch()
      const parcels = yield* runtime.deploy(firstParcel, { keep: 'forever', outbox: true })
      for (const [id, state] of Object.entries(firstStates)) yield* parcels.create(id, { flags: state, requestId: id })

      const crashed = sql.withTransaction(Effect.andThen(recordDeliveries(100), Effect.die('the process stops here')))
      yield* Effect.exit(crashed)
      expect(yield* sql`SELECT * FROM deliveries`).toEqual([])

      // Handled a few rows at a time, as a report that was behind catches up.
      yield* recordDeliveries(5).pipe(Effect.repeat({ while: (handled) => handled === 5 }))
      expect(yield* sql`SELECT * FROM deliveries`).toEqual([
        { parcel: 'delivered', price_in_cents: 900, weight_in_grams: 1_235, delivered_at: DateTime.toEpochMillis(written) },
      ])
    })).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' }))),
  ))

test('the report reads by its version each row that two versions left in the outbox', () =>
  Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* createDeliveries
      yield* Effect.scoped(Effect.gen(function*() {
        const parcels = yield* (yield* launch()).deploy(firstParcel, { keep: 'forever', outbox: true })
        for (const id of ['delivered', 'picked-up'] as const) {
          yield* parcels.create(id, { flags: firstStates[id], requestId: id })
        }
      }))
      const parcels = yield* (yield* launch()).deploy(parcel, { keep: 'forever', outbox: true })
      yield* tell(parcels, 'Courier')('picked-up', { requestId: 'd-1', message: { _tag: 'Delivered' } })

      const versions = sql<{ version: number }>`SELECT DISTINCT version FROM effecttea_outbox ORDER BY version`
      expect(yield* versions).toEqual([{ version: 1 }, { version: versionOf(parcel) }])
      yield* recordDeliveries(100)
      expect(yield* sql`SELECT parcel, weight_in_grams FROM deliveries ORDER BY parcel`).toEqual([
        { parcel: 'delivered', weight_in_grams: 1_235 },
        { parcel: 'picked-up', weight_in_grams: 1_235 },
      ])
    })).pipe(Effect.provide([makeWorld().services, SqliteClient.layer({ filename: ':memory:' })])),
  ))
