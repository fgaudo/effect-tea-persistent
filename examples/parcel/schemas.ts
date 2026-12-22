import * as Schema from 'effect/Schema'
import { Id } from '@fgaudo/effect-tea-persistent/program'

/** What the server, the browser and the courier's app share: no program, and no service. */

export const Address = Schema.String.check(Schema.isTrimmed(), Schema.isBetweenLength(1, 200))
export const Grams = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50_000 }))
export const Cents = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

export const CustomerMessage = Schema.Union([
  Schema.TaggedStruct('AddressCorrected', { address: Address }),
  // The address and the price are those the customer was shown: the parcel refuses them once either has changed.
  Schema.TaggedStruct('PriceAccepted', {
    address: Schema.String,
    priceInCents: Cents,
    paymentToken: Schema.String.check(Schema.isBetweenLength(1, 200)),
  }),
])
export type CustomerMessage = typeof CustomerMessage.Type

export const CourierMessage = Schema.Union([
  Schema.TaggedStruct('PickedUp', {}),
  Schema.TaggedStruct('Delivered', {}),
])

export const StaffMessage = Schema.Union([
  // What the courier company answered on the phone, when nobody could tell whether the booking went through.
  Schema.TaggedStruct('BookingChecked', { booked: Schema.Boolean }),
  Schema.TaggedStruct('Cancelled', {}),
])

/** Why the parcel refuses a message that would otherwise apply. */
export const Refusal = Schema.Literals(['PriceChanged'])
export type Refusal = typeof Refusal.Type

export const Status = Schema.Literals([
  'Pricing',
  'Priced',
  'BuyingLabel',
  'WaitingForDepot',
  'BookingCourier',
  'CourierUnknown',
  'AwaitingPickup',
  'Late',
  'PickedUp',
  'Delivered',
  'Cancelled',
  'Failed',
])
export type Status = typeof Status.Type

const Milliseconds = Schema.Int

/** What everyone reads of a parcel. */
export const ParcelView = Schema.Struct({
  status: Status,
  address: Schema.String,
  weightInGrams: Schema.Int,
  depot: Schema.String,
  // Null until the current address has a price.
  priceInCents: Schema.NullOr(Cents),
  failure: Schema.NullOr(Schema.String),
  lateSince: Schema.NullOr(Milliseconds),
  deliveredAt: Schema.NullOr(Milliseconds),
  canCorrectAddress: Schema.Boolean,
  canAccept: Schema.Boolean,
  canCheckBooking: Schema.Boolean,
  canPickUp: Schema.Boolean,
  canDeliver: Schema.Boolean,
  canCancel: Schema.Boolean,
})
export type ParcelView = typeof ParcelView.Type

/** A view, with the step that left it. A caller asks for the reading after the step it holds. */
export const Reading = Schema.Struct({ step: Schema.Int, projection: ParcelView })
export type Reading = typeof Reading.Type

/** A customer's order for a parcel, under an id that the customer's app draws, and sends again with a retry. */
export const Opening = Schema.Struct({
  // Whoever knows the id may follow the parcel and accept its price, so the id is one that nobody can guess.
  id: Schema.String.check(Schema.isUUID(4)),
  weightInGrams: Grams,
  address: Address,
  depot: Id,
})
export type Opening = typeof Opening.Type

/** A message under a request id that its sender draws, and sends again with a retry. */
export const requestOf = <Message, Encoded>(message: Schema.Codec<Message, Encoded>) =>
  Schema.Struct({ requestId: Schema.String.check(Schema.isPattern(/^[\w/-]{1,64}$/)), message })

/** Where the next page of the late parcels starts: after this one. */
export const LateCursor = Schema.Struct({ id: Id, lateSince: Milliseconds })
export type LateCursor = typeof LateCursor.Type

export const LatePage = Schema.Struct({
  parcels: Schema.Array(Schema.Struct({ id: Id, address: Schema.String, depot: Schema.String, lateSince: Milliseconds })),
  // Null on the last page.
  next: Schema.NullOr(LateCursor),
})
