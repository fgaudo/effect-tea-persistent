import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as TestClock from 'effect/testing/TestClock'
import { check, launch } from '@fgaudo/effect-tea-persistent'
import { latePage, tell } from './boundary.ts'
import { depot } from './depot.ts'
import { firstParcel, firstStates, written } from './parcel.test_version1.ts'
import { parcel } from './parcel.ts'
import { makeWorld } from './services.test_doubles.ts'

/** The second version, deployed over a parcel that the first one stored in each of its states. */

/** The first version's process, which stops as in a crash, with its operations under way. */
const firstProcess = Effect.scoped(Effect.gen(function*() {
  const runtime = yield* launch()
  const parcels = yield* runtime.deploy(firstParcel, { keep: 'forever' })
  for (const [id, state] of Object.entries(firstStates)) yield* parcels.create(id, { flags: state, requestId: id })
}))

test('the second version runs every parcel of the first, and lists the late ones', () => {
  const { world, services } = makeWorld()
  return Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      yield* TestClock.setTime(DateTime.toEpochMillis(written))
      yield* firstProcess

      const count = Object.keys(firstStates).length
      expect(yield* check(parcel, { limit: 10 })).toEqual({
        active: { checked: count, failing: 0, failed: [] },
        suspended: { checked: 0, failing: 0, failed: [] },
      })

      const runtime = yield* launch({ sweep: 'none' })
      const depots = yield* runtime.deploy(depot, { keep: 'forever' })
      yield* depots.create('main', { flags: { capacity: 10 }, requestId: 'open' })
      const parcels = yield* runtime.deploy(parcel, { keep: 'forever' })
      yield* runtime.settled

      const statuses = Effect.map(
        parcels.query({ limit: 100 }),
        (rows) => Object.fromEntries(rows.map(({ id, projection }) => [id, projection.status])),
      )
      expect(yield* statuses).toEqual({
        pricing: 'Priced',
        'pricing-delayed': 'Pricing',
        priced: 'Priced',
        'buying-label': 'AwaitingPickup',
        'label-delayed': 'BuyingLabel',
        'booking-courier': 'CourierUnknown',
        'courier-unknown': 'CourierUnknown',
        'awaiting-pickup': 'AwaitingPickup',
        late: 'Late',
        'picked-up': 'PickedUp',
        delivered: 'Delivered',
        cancelled: 'Cancelled',
        failed: 'Failed',
      })
      // The label being bought is bought by the second version, under the parcel's id, which its operation no longer
      // carries.
      expect([...world.labels]).toEqual([['buying-label', 'label-1']])
      expect(world.bookings).toEqual(['label-1'])
      expect((yield* parcels.read('priced'))?.projection).toMatchObject({ weightInGrams: 1_235, depot: 'main' })

      // The index is new, so the staff's list holds the old parcels once it was written again.
      const late = Effect.map(latePage(parcels, 10)(undefined), (page) => page.parcels.map(({ id }) => id))
      expect(yield* late).toEqual([])
      expect(yield* parcels.reindex).toEqual({ written: count, failed: [] })
      expect(yield* late).toEqual(['late'])

      yield* TestClock.adjust({ hours: 24 })
      yield* runtime.settled
      expect(yield* late).toEqual(['late', 'awaiting-pickup', 'buying-label'])

      // It never took a place, and leaves all the same.
      yield* tell(parcels, 'Courier')('awaiting-pickup', { requestId: 'r-1', message: { _tag: 'PickedUp' } })
      yield* runtime.settled
      expect((yield* parcels.inspect('awaiting-pickup'))?.state).toMatchObject({ _tag: 'PickedUp', givingBack: false })
    })).pipe(Effect.provide([services, TestClock.layer(), SqliteClient.layer({ filename: ':memory:' })])),
  )
})

test('the late parcels come a page at a time, the longest late first', () => {
  const { services } = makeWorld()
  return Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      yield* Effect.scoped(Effect.gen(function*() {
        const runtime = yield* launch()
        const parcels = yield* runtime.deploy(firstParcel, { keep: 'forever' })
        for (const [id, hours] of [['a', 3], ['b', 1], ['c', 2], ['d', 2], ['e', 4]] as const) {
          const late = { ...firstStates.late, since: DateTime.add(written, { hours }) }
          yield* parcels.create(id, { flags: late, requestId: id })
        }
      }))
      const runtime = yield* launch()
      const parcels = yield* runtime.deploy(parcel, { keep: 'forever' })
      yield* parcels.reindex

      const pages = latePage(parcels, 2)
      const first = yield* pages(undefined)
      expect(first.parcels.map(({ id }) => id)).toEqual(['b', 'c'])
      const second = yield* pages(first.next ?? undefined)
      expect(second.parcels.map(({ id }) => id)).toEqual(['d', 'a'])
      const third = yield* pages(second.next ?? undefined)
      expect(third).toMatchObject({ parcels: [{ id: 'e' }], next: null })
    })).pipe(Effect.provide([services, SqliteClient.layer({ filename: ':memory:' })])),
  )
})
