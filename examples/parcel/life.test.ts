import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { SqlClient } from 'effect/sql'
import * as TestClock from 'effect/testing/TestClock'
import { launch } from '@fgaudo/effect-tea-persistent'
import * as Boundary from './boundary.ts'
import { createDeliveries, recordDeliveries } from './deliveries.ts'
import { depot } from './depot.ts'
import { parcel } from './parcel.ts'
import { makeWorld } from './services.test_doubles.ts'

/** The whole life of a parcel on the runtime, over SQLite, with the boundary's own functions and finance's table. */

const id = '3f0c2f5e-7f0a-4b52-9a51-0d1b7f6a1c11'
const opening = { id, weightInGrams: 1_000, address: '1 Old Road', depot: 'main' }

const deployed = Effect.gen(function*() {
  // The clock moves by days while nothing waits.
  const runtime = yield* launch({ sweep: 'none' })
  yield* createDeliveries
  const depots = yield* runtime.deploy(depot, { keep: 'forever' })
  yield* depots.create('main', { flags: { capacity: 1 }, requestId: 'open' })
  const parcels = yield* runtime.deploy(parcel, { keep: 'forever', outbox: true })
  return { runtime, parcels, depots }
})

const deliveries = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  return yield* sql`SELECT parcel, price_in_cents, delivered_at FROM deliveries ORDER BY parcel`
})

test('a parcel is quoted, paid, late, delivered, and reported to finance once', () => {
  const { world, services } = makeWorld()
  return Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const { runtime, parcels, depots } = yield* deployed
      const status = Effect.map(parcels.read(id), (reading) => reading?.projection.status)

      const open = Boundary.open(parcels, depots)
      expect(yield* open({ ...opening, depot: 'nowhere' })).toBe('NoSuchDepot')
      expect(yield* open(opening)).toBe('Opened')
      expect(yield* open(opening)).toBe('Opened')
      yield* runtime.settled
      expect(yield* parcels.query({ limit: 10 })).toHaveLength(1)

      const accept = {
        requestId: 'r-1',
        message: { _tag: 'PriceAccepted', address: '1 Old Road', priceInCents: 1_010, paymentToken: 'tok' },
      } as const
      yield* Boundary.tell(parcels, 'Customer')(id, accept)
      yield* runtime.settled
      expect(yield* status).toBe('AwaitingPickup')
      expect((yield* depots.read('main'))?.projection).toEqual({ capacity: 1, taken: 1 })

      yield* TestClock.adjust({ hours: 24 })
      yield* runtime.settled
      expect(yield* status).toBe('Late')

      const courier = Boundary.tell(parcels, 'Courier')
      yield* courier(id, { requestId: 'r-1', message: { _tag: 'PickedUp' } })
      const delivered = { requestId: 'r-2', message: { _tag: 'Delivered' } } as const
      yield* courier(id, delivered)
      yield* courier(id, delivered)
      yield* runtime.settled
      expect(yield* status).toBe('Delivered')
      expect((yield* depots.read('main'))?.projection).toEqual({ capacity: 1, taken: 0 })
      expect(world.labels.size).toBe(1)
      expect(world.bookings).toEqual(['label-1'])

      expect(yield* recordDeliveries(100)).toBeGreaterThan(1)
      expect(yield* recordDeliveries(100)).toBe(0)
      expect(yield* deliveries).toEqual([{ parcel: id, price_in_cents: 1_010, delivered_at: 86_400_000 }])
    })).pipe(Effect.provide([services, TestClock.layer(), SqliteClient.layer({ filename: ':memory:' })])),
  )
})
