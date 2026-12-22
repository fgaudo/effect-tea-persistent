import * as Schema from 'effect/Schema'
import { Cents } from './schemas.ts'

/**
 * The parcel as the customer described it. An address and a weight are checked as they enter, and not as they are
 * stored, so that a rule made stricter leaves every stored parcel readable.
 */
const Parcel = Schema.Struct({
  // The entity's own id, which its operations give the carrier: no other piece of a program is told it.
  id: Schema.String,
  weightInGrams: Schema.Int,
  address: Schema.String,
  depot: Schema.String,
})
export type Parcel = typeof Parcel.Type

const Payment = Schema.Struct({ priceInCents: Cents, token: Schema.String })
const Time = Schema.DateTimeUtcFromMillis

const paid = { parcel: Parcel, payment: Payment }
const labelled = { ...paid, label: Schema.String }

// Whether the depot is still being told that the parcel's place is free. A parcel goes on without waiting for it.
const givingBack = Schema.Boolean

export const State = Schema.Union([
  Schema.TaggedStruct('Pricing', { parcel: Parcel }),
  Schema.TaggedStruct('PricingDelayed', { parcel: Parcel, until: Time }),
  Schema.TaggedStruct('Priced', { parcel: Parcel, priceInCents: Cents }),
  Schema.TaggedStruct('BuyingLabel', paid),
  Schema.TaggedStruct('LabelDelayed', { ...paid, until: Time }),
  Schema.TaggedStruct('TakingPlace', labelled),
  Schema.TaggedStruct('PlaceDelayed', { ...labelled, until: Time }),
  Schema.TaggedStruct('BookingCourier', labelled),
  // The booking may have gone through or not: only the courier company knows, and a person asks it.
  Schema.TaggedStruct('CourierUnknown', labelled),
  Schema.TaggedStruct('AwaitingPickup', { ...labelled, deadline: Time }),
  Schema.TaggedStruct('Late', { ...labelled, since: Time }),
  Schema.TaggedStruct('PickedUp', { ...labelled, givingBack }),
  Schema.TaggedStruct('Delivered', { ...labelled, givingBack, at: Time }),
  Schema.TaggedStruct('Cancelled', { ...labelled, givingBack }),
  Schema.TaggedStruct('Failed', { ...paid, givingBack, reason: Schema.String }),
])
export type State = typeof State.Type

export const Internal = Schema.Union([
  Schema.TaggedStruct('PriceFound', { priceInCents: Cents }),
  Schema.TaggedStruct('PriceUnavailable', {}),
  Schema.TaggedStruct('LabelBought', { label: Schema.String }),
  Schema.TaggedStruct('LabelUnavailable', {}),
  Schema.TaggedStruct('LabelRefused', { reason: Schema.String }),
  Schema.TaggedStruct('PlaceFound', {}),
  Schema.TaggedStruct('PlaceRefused', {}),
  Schema.TaggedStruct('PlaceFreed', {}),
  Schema.TaggedStruct('CourierBooked', {}),
  Schema.TaggedStruct('CourierRefused', {}),
  Schema.TaggedStruct('CourierUnsure', {}),
  Schema.TaggedStruct('DelayPassed', {}),
  Schema.TaggedStruct('DeadlinePassed', {}),
])
export type Internal = typeof Internal.Type

export const Operation = Schema.TaggedUnion({
  FindPrice: { weightInGrams: Schema.Int, address: Schema.String },
  BuyLabel: { parcel: Schema.String, weightInGrams: Schema.Int, address: Schema.String },
  TakePlace: { depot: Schema.String },
  BookCourier: { depot: Schema.String, label: Schema.String },
  GiveBackPlace: { depot: Schema.String },
})
export type Operation = typeof Operation.Type
export type OperationOf<Tag extends Operation['_tag']> = Extract<Operation, { readonly _tag: Tag }>
