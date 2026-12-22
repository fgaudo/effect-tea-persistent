import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import { SqlClient } from 'effect/sql'
import { launch } from '@fgaudo/effect-tea-persistent'
import { createDeliveries, recordDeliveries } from './deliveries.ts'
import { firstParcel, firstStates, written } from './parcel.test_version1.ts'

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
        { parcel: 'delivered', price_in_cents: 900, delivered_at: DateTime.toEpochMillis(written) },
      ])
    })).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' }))),
  ))
