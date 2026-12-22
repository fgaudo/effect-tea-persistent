import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import { projectionViolations } from '@fgaudo/effect-tea-persistent/testing'
import type { State } from './parcel-state.ts'
import { parcel, type Sender } from './parcel.ts'

const at = DateTime.makeUnsafe('2026-12-22T10:00:00Z')
const paid = {
  parcel: { id: 'p-1', weightInGrams: 1_200, address: '1 Old Road', depot: 'main' },
  payment: { priceInCents: 900, token: 'tok' },
}
const labelled = { ...paid, label: 'l-1' }

const states: ReadonlyArray<State> = [
  { _tag: 'Pricing', parcel: paid.parcel },
  { _tag: 'PricingDelayed', parcel: paid.parcel, until: at },
  { _tag: 'Priced', parcel: paid.parcel, priceInCents: 900 },
  { _tag: 'BuyingLabel', ...paid },
  { _tag: 'LabelDelayed', ...paid, until: at },
  { _tag: 'TakingPlace', ...labelled },
  { _tag: 'PlaceDelayed', ...labelled, until: at },
  { _tag: 'BookingCourier', ...labelled },
  { _tag: 'CourierUnknown', ...labelled },
  { _tag: 'AwaitingPickup', ...labelled, deadline: at },
  { _tag: 'Late', ...labelled, since: at },
  { _tag: 'PickedUp', ...labelled, givingBack: true },
  { _tag: 'Delivered', ...labelled, givingBack: false, at },
  { _tag: 'Cancelled', ...labelled, givingBack: false },
  { _tag: 'Failed', ...paid, givingBack: false, reason: 'No such street' },
]

const messages = [
  { _tag: 'AddressCorrected', address: '2 New Road' },
  { _tag: 'PriceAccepted', address: '1 Old Road', priceInCents: 900, paymentToken: 'tok' },
  { _tag: 'PriceAccepted', address: '1 Old Road', priceInCents: 901, paymentToken: 'tok' },
  { _tag: 'PriceAccepted', address: '2 New Road', priceInCents: 900, paymentToken: 'tok' },
  { _tag: 'PickedUp' },
  { _tag: 'Delivered' },
  { _tag: 'BookingChecked', booked: true },
  { _tag: 'BookingChecked', booked: false },
  { _tag: 'Cancelled' },
] as const

const senders: ReadonlyArray<Sender> = ['Customer', 'Courier', 'Staff']

const violationsOf = projectionViolations(parcel, {
  AddressCorrected: (shown, _, sender) => sender === 'Customer' && shown.canCorrectAddress,
  PriceAccepted: (shown, { address, priceInCents }, sender) =>
    sender === 'Customer' && shown.canAccept && shown.address === address && shown.priceInCents === priceInCents,
  PickedUp: (shown, _, sender) => sender === 'Courier' && shown.canPickUp,
  Delivered: (shown, _, sender) => sender === 'Courier' && shown.canDeliver,
  BookingChecked: (shown, _, sender) => sender === 'Staff' && shown.canCheckBooking,
  Cancelled: (shown, _, sender) => sender === 'Staff' && shown.canCancel,
})

test.each(states.map((state) => [state._tag, state] as const))('%s shows what it accepts, and from whom', (_, state) => {
  const candidates = messages.flatMap((message) => senders.map((sender) => ({ message, sender })))
  expect(violationsOf(state, candidates, at)).toEqual([])
})
