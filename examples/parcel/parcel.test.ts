import { describe, expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import type { TypesOf } from '@fgaudo/effect-tea-persistent/program'
import { type Rehearsal, rehearse } from '@fgaudo/effect-tea-persistent/testing'
import { parcel } from './parcel.ts'

const at = DateTime.makeUnsafe('2026-12-22T10:00:00Z')
const flags = { weightInGrams: 1_200, address: '1 Old Road', depot: 'main' }

const customer = { sender: 'Customer' } as const
const courier = { sender: 'Courier' } as const
const staff = { sender: 'Staff' } as const

type Parcel = Rehearsal<TypesOf<typeof parcel>>

const accepts = (address: string, priceInCents: number) =>
  ({ _tag: 'PriceAccepted', address, priceInCents, paymentToken: 'tok' }) as const

const scenario = (play: (parcel: Parcel) => Effect.Effect<void>) => () =>
  Effect.runPromise(rehearse(parcel, { flags, ...customer, at }, play))

/** Plays the parcel up to the depot, with its courier booked. */
const booked = Effect.fnUntraced(function*(parcel: Parcel) {
  yield* parcel.answer('price', { _tag: 'PriceFound', priceInCents: 900 })
  yield* parcel.send(accepts('1 Old Road', 900), customer)
  yield* parcel.answer('label', { _tag: 'LabelBought', label: 'l-1' })
  yield* parcel.answer('place', { _tag: 'PlaceFound' })
  yield* parcel.answer('courier', { _tag: 'CourierBooked' })
})

describe('the price', () => {
  test(
    'a price for an address corrected since is never shown',
    scenario(Effect.fnUntraced(function*(parcel) {
      const first = yield* parcel.pending('price')
      yield* parcel.send({ _tag: 'AddressCorrected', address: '2 New Road' }, customer)
      expect(yield* parcel.answer(first, { _tag: 'PriceFound', priceInCents: 900 })).toBe('Dropped')
      expect(yield* parcel.projection).toMatchObject({ status: 'Pricing', address: '2 New Road', priceInCents: null })
      yield* parcel.answer('price', { _tag: 'PriceFound', priceInCents: 950 })
      expect(yield* parcel.projection).toMatchObject({ status: 'Priced', priceInCents: 950 })
    })),
  )

  test(
    'a price is refused once the address was corrected in another tab, and even if it is the same',
    scenario(Effect.fnUntraced(function*(parcel) {
      yield* parcel.answer('price', { _tag: 'PriceFound', priceInCents: 900 })
      yield* parcel.send({ _tag: 'AddressCorrected', address: '2 New Road' }, customer)
      const refused = { _tag: 'Rejected', reason: 'PriceChanged' } as const
      expect(yield* parcel.send(accepts('1 Old Road', 900), customer)).toEqual(refused)
      yield* parcel.answer('price', { _tag: 'PriceFound', priceInCents: 900 })
      expect(yield* parcel.send(accepts('1 Old Road', 900), customer)).toEqual(refused)
      expect(yield* parcel.send(accepts('2 New Road', 900), customer)).toEqual({ _tag: 'Accepted' })
    })),
  )

  test(
    'the address is fixed once the price is accepted',
    scenario(Effect.fnUntraced(function*(parcel) {
      yield* parcel.answer('price', { _tag: 'PriceFound', priceInCents: 900 })
      yield* parcel.send(accepts('1 Old Road', 900), customer)
      expect(yield* parcel.send({ _tag: 'AddressCorrected', address: '2 New Road' }, customer)).toMatchObject({ _tag: 'Rejected' })
    })),
  )

  test(
    'a tariff that is down is asked again after a minute',
    scenario(Effect.fnUntraced(function*(parcel) {
      yield* parcel.answer('price', { _tag: 'PriceUnavailable' })
      expect(yield* parcel.underWay('price')).toBeNull()
      yield* parcel.advance({ minutes: 1 })
      expect(yield* parcel.underWay('price')).not.toBeNull()
    })),
  )
})

describe('the label', () => {
  test(
    'an address the carrier refuses fails the parcel, and says why',
    scenario(Effect.fnUntraced(function*(parcel) {
      yield* parcel.answer('price', { _tag: 'PriceFound', priceInCents: 900 })
      yield* parcel.send(accepts('1 Old Road', 900), customer)
      yield* parcel.answer('label', { _tag: 'LabelRefused', reason: 'No such street' })
      expect(yield* parcel.projection).toMatchObject({ status: 'Failed', failure: 'No such street' })
      // It never took a place, so it gives none back.
      expect(yield* parcel.underWay('giveBack')).toBeNull()
    })),
  )
})

describe('the pickup', () => {
  test(
    'a parcel nobody picks up in 24 hours is late, until it is picked up',
    scenario(Effect.fnUntraced(function*(parcel) {
      yield* booked(parcel)
      yield* parcel.advance({ hours: 23, minutes: 59 })
      expect((yield* parcel.projection).status).toBe('AwaitingPickup')
      yield* parcel.advance({ minutes: 1 })
      expect(yield* parcel.projection).toMatchObject({
        status: 'Late',
        lateSince: DateTime.toEpochMillis(DateTime.add(at, { hours: 24 })),
      })
      yield* parcel.advance({ days: 30 })
      expect((yield* parcel.projection).status).toBe('Late')
      expect(yield* parcel.send({ _tag: 'PickedUp' }, courier)).toEqual({ _tag: 'Accepted' })
      expect(yield* parcel.projection).toMatchObject({ status: 'PickedUp', lateSince: null })
    })),
  )

  test(
    'a parcel picked up in time is never late',
    scenario(Effect.fnUntraced(function*(parcel) {
      yield* booked(parcel)
      yield* parcel.send({ _tag: 'PickedUp' }, courier)
      yield* parcel.advance({ days: 2 })
      expect((yield* parcel.projection).status).toBe('PickedUp')
    })),
  )

  test(
    'staff cancels a late parcel, and only a late one',
    scenario(Effect.fnUntraced(function*(parcel) {
      yield* booked(parcel)
      expect(yield* parcel.send({ _tag: 'Cancelled' }, staff)).toMatchObject({ _tag: 'Rejected' })
      yield* parcel.fire('deadline')
      expect(yield* parcel.send({ _tag: 'Cancelled' }, staff)).toEqual({ _tag: 'Accepted' })
      expect((yield* parcel.projection).status).toBe('Cancelled')
      expect(yield* parcel.underWay('giveBack')).not.toBeNull()
    })),
  )
})

describe('the delivery', () => {
  test(
    'nothing changes what is shown of a delivered parcel, not even its place that is still given back',
    scenario(Effect.fnUntraced(function*(parcel) {
      yield* booked(parcel)
      yield* parcel.send({ _tag: 'PickedUp' }, courier)
      const report = { ...courier, requestId: 'delivered-1' }
      expect(yield* parcel.send({ _tag: 'Delivered' }, report)).toEqual({ _tag: 'Accepted' })
      const ended = yield* parcel.projection
      expect(ended).toMatchObject({ status: 'Delivered', deliveredAt: DateTime.toEpochMillis(at) })

      yield* parcel.answer('giveBack', { _tag: 'PlaceFreed' })
      yield* parcel.advance({ days: 2 })
      // The courier's app never got the answer, and sends its report again.
      expect(yield* parcel.send({ _tag: 'Delivered' }, report)).toEqual({ _tag: 'Accepted' })
      expect(yield* parcel.send({ _tag: 'Delivered' }, courier)).toMatchObject({ _tag: 'Rejected' })
      expect(yield* parcel.projection).toEqual(ended)
    })),
  )
})
