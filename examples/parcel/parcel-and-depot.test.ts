import { describe, expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as TestClock from 'effect/testing/TestClock'
import type { TypesOf } from '@fgaudo/effect-tea-persistent/program'
import { accepted, type Member, rehearse, rejected, type World } from '@fgaudo/effect-tea-persistent/testing'
import { depot } from './depot.ts'
import { parcel } from './parcel.ts'
import type { Couriers, Labels, Tariff } from './services.ts'
import { makeWorld } from './services.test_doubles.ts'

/** The parcel and its depot rehearsed together, with their runners, and a crash wherever one could cost. */

const at = DateTime.makeUnsafe('2026-12-22T10:00:00Z')
const address = '1 Old Road'

const customer = { sender: 'Customer' } as const
const courier = { sender: 'Courier' } as const
const staff = { sender: 'Staff' } as const

type Outside = ReturnType<typeof makeWorld>['world']
type Parcel = Member<TypesOf<typeof parcel>>

const scenario = (play: (rehearsal: World, outside: Outside) => Effect.Effect<void, never, Tariff | Labels | Couriers>) => () => {
  const { world, services } = makeWorld()
  return Effect.runPromise(
    rehearse.together(at, (rehearsal) => play(rehearsal, world)).pipe(
      // The runners wait between their tries on this clock.
      Effect.provide([services, TestClock.layer()]),
    ),
  )
}

const accepting = Effect.fnUntraced(function*(rehearsal: World, id: string) {
  const member = yield* rehearsal.create(parcel, id, { flags: { id, weightInGrams: 1_000, address, depot: 'main' }, ...customer })
  yield* member.run('price')
  yield* member.send({ _tag: 'PriceAccepted', address, priceInCents: 1_010, paymentToken: 'tok' }, customer)
  return member
})

const booking = Effect.fnUntraced(function*(rehearsal: World, id: string) {
  const member = yield* accepting(rehearsal, id)
  yield* member.run('label')
  yield* member.run('place')
  return member
})

const statusOf = (member: Parcel) => Effect.map(member.projection, ({ status }) => status)

describe('one parcel buys one label', () => {
  test(
    'when the process dies after the carrier sold it',
    scenario(Effect.fnUntraced(function*(rehearsal, outside) {
      yield* rehearsal.create(depot, 'main', { flags: { capacity: 1 } })
      const p1 = yield* accepting(rehearsal, 'p-1')
      yield* p1.run('label', { crash: true })
      yield* p1.run('label')
      expect(yield* p1.state).toMatchObject({ _tag: 'TakingPlace', label: 'label-1' })
      expect([...outside.labels.keys()]).toEqual(['p-1'])
    })),
  )

  test(
    'when the carrier sold it, and stays down for longer than a run asks',
    scenario(Effect.fnUntraced(function*(rehearsal, outside) {
      yield* rehearsal.create(depot, 'main', { flags: { capacity: 1 } })
      const p1 = yield* accepting(rehearsal, 'p-1')
      outside.carrier = 'Down'
      const run = yield* Effect.forkChild(p1.run('label'))
      yield* TestClock.adjust({ seconds: 10 })
      yield* Fiber.join(run)
      expect((yield* p1.state)._tag).toBe('LabelDelayed')

      outside.carrier = 'Up'
      yield* rehearsal.advance({ minutes: 10 })
      yield* p1.run('label')
      expect(yield* p1.state).toMatchObject({ _tag: 'TakingPlace', label: 'label-1' })
      expect([...outside.labels.keys()]).toEqual(['p-1'])
    })),
  )
})

describe('a depot', () => {
  test(
    'that is full makes a parcel wait, and ask again after an hour',
    scenario(Effect.fnUntraced(function*(rehearsal) {
      const main = yield* rehearsal.create(depot, 'main', { flags: { capacity: 1 } })
      const p1 = yield* booking(rehearsal, 'p-1')
      const p2 = yield* booking(rehearsal, 'p-2')
      expect(yield* statusOf(p2)).toBe('WaitingForDepot')
      expect(yield* main.projection).toEqual({ capacity: 1, taken: 1 })

      yield* rehearsal.advance({ hours: 1 })
      yield* p2.run('place')
      expect(yield* statusOf(p2)).toBe('WaitingForDepot')

      yield* p1.run('courier')
      yield* p1.send({ _tag: 'PickedUp' }, courier)
      yield* p1.run('giveBack')
      expect(yield* main.projection).toEqual({ capacity: 1, taken: 0 })

      yield* rehearsal.advance({ hours: 1 })
      yield* p2.run('place')
      expect(yield* statusOf(p2)).toBe('BookingCourier')
    })),
  )

  test(
    'gives one place to a parcel whose process died as it took it, and frees it once',
    scenario(Effect.fnUntraced(function*(rehearsal) {
      const main = yield* rehearsal.create(depot, 'main', { flags: { capacity: 2 } })
      const p1 = yield* accepting(rehearsal, 'p-1')
      yield* p1.run('label')
      yield* p1.run('place', { crash: true })
      yield* p1.run('place')
      expect(yield* main.projection).toEqual({ capacity: 2, taken: 1 })
      yield* p1.run('courier')
      yield* p1.send({ _tag: 'PickedUp' }, courier)
      yield* p1.run('giveBack', { crash: true })
      yield* p1.run('giveBack')
      expect(yield* main.projection).toEqual({ capacity: 2, taken: 0 })
      expect(yield* p1.state).toMatchObject({ _tag: 'PickedUp', givingBack: false })
    })),
  )

  test(
    'takes no caller for a parcel',
    scenario(Effect.fnUntraced(function*(rehearsal) {
      const main = yield* rehearsal.create(depot, 'main', { flags: { capacity: 1 } })
      expect(yield* main.send({ _tag: 'PlaceTaken' })).toMatchObject(rejected)
    })),
  )
})

describe('at most one courier', () => {
  test(
    'when the process dies as the gateway answers: a person asks the company, and records the booking',
    scenario(Effect.fnUntraced(function*(rehearsal, outside) {
      yield* rehearsal.create(depot, 'main', { flags: { capacity: 1 } })
      const p1 = yield* booking(rehearsal, 'p-1')
      yield* p1.run('courier', { crash: true })
      expect(yield* p1.projection).toMatchObject({ status: 'CourierUnknown', canCheckBooking: true })
      expect(yield* p1.underWay('courier')).toBeNull()

      expect(yield* p1.send({ _tag: 'BookingChecked', booked: true }, staff)).toEqual(accepted)
      expect(yield* statusOf(p1)).toBe('AwaitingPickup')
      expect(outside.bookings).toEqual(['label-1'])
    })),
  )

  test(
    'when the answer of the gateway is lost',
    scenario(Effect.fnUntraced(function*(rehearsal, outside) {
      yield* rehearsal.create(depot, 'main', { flags: { capacity: 1 } })
      const p1 = yield* booking(rehearsal, 'p-1')
      outside.gateway = 'AnswerLost'
      yield* p1.run('courier')
      expect(yield* statusOf(p1)).toBe('CourierUnknown')
      expect(outside.bookings).toEqual(['label-1'])
    })),
  )

  test(
    'and one is booked once the company said that it has no booking',
    scenario(Effect.fnUntraced(function*(rehearsal) {
      yield* rehearsal.create(depot, 'main', { flags: { capacity: 1 } })
      const p1 = yield* booking(rehearsal, 'p-1')
      yield* rehearsal.restart
      expect(yield* statusOf(p1)).toBe('CourierUnknown')
      yield* p1.send({ _tag: 'BookingChecked', booked: false }, staff)
      yield* p1.run('courier')
      expect(yield* statusOf(p1)).toBe('AwaitingPickup')
    })),
  )

  test(
    'and none where no courier comes: the parcel fails, and gives its place back',
    scenario(Effect.fnUntraced(function*(rehearsal, outside) {
      const main = yield* rehearsal.create(depot, 'main', { flags: { capacity: 1 } })
      const p1 = yield* booking(rehearsal, 'p-1')
      outside.gateway = 'NoCourier'
      yield* p1.run('courier')
      expect(yield* p1.projection).toMatchObject({ status: 'Failed', failure: 'No courier comes to this depot.' })
      yield* p1.run('giveBack')
      expect(yield* main.projection).toEqual({ capacity: 1, taken: 0 })
      expect(outside.bookings).toEqual([])
    })),
  )
})
