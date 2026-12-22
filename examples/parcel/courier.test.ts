import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { launch } from '@fgaudo/effect-tea-persistent'
import { depot } from './depot.ts'
import { parcel } from './parcel.ts'
import { makeWorld } from './services.test_doubles.ts'

const flags = { id: 'p-1', weightInGrams: 1_000, address: '1 Old Road', depot: 'main' }
const accept = { _tag: 'PriceAccepted', address: '1 Old Road', priceInCents: 1_010, paymentToken: 'tok' } as const

test('a parcel whose booking died of a defect books no second courier when it is resumed', () => {
  const { world, services } = makeWorld()
  world.gateway = 'Broken'
  return Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const runtime = yield* launch()
      const depots = yield* runtime.deploy(depot, { keep: 'forever' })
      yield* depots.create('main', { flags: { capacity: 1 }, requestId: 'open' })
      const parcels = yield* runtime.deploy(parcel, { keep: 'forever' })
      yield* parcels.create('p-1', { flags, requestId: 'p-1', sender: 'Customer' })
      yield* runtime.settled
      yield* parcels.send('p-1', accept, { requestId: 'r-1', sender: 'Customer' })
      yield* runtime.settled
      expect(yield* parcels.suspended).toMatchObject([{ id: 'p-1', on: { _tag: 'Operation', key: { name: 'courier' } } }])

      world.gateway = 'Up'
      yield* parcels.resume('p-1')
      yield* runtime.settled
      expect((yield* parcels.read('p-1'))?.projection.status).toBe('CourierUnknown')
      expect(world.bookings).toEqual(['label-1'])
    })).pipe(Effect.provide([services, SqliteClient.layer({ filename: ':memory:' })])),
  )
})
