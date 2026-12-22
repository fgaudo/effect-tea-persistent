import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Match from 'effect/Match'
import * as Schema from 'effect/Schema'
import { noWork, operation, program, timer } from '@fgaudo/effect-tea-persistent/program'

/**
 * The first version of the parcel, only as far as the tests of the migration need it: it stores a parcel in any
 * status, with the work of that status, and handles no message. Its schemas are the ones it wrote with.
 */

const Parcel = Schema.Struct({ id: Schema.String, weightInKilograms: Schema.Number, address: Schema.String })
const Payment = Schema.Struct({ priceInCents: Schema.Int, token: Schema.String })
const Time = Schema.DateTimeUtcFromMillis

const paid = { parcel: Parcel, payment: Payment }
const labelled = { ...paid, label: Schema.String }

const State = Schema.Union([
  Schema.TaggedStruct('Pricing', { parcel: Parcel }),
  Schema.TaggedStruct('PricingDelayed', { parcel: Parcel, until: Time }),
  Schema.TaggedStruct('Priced', { parcel: Parcel, priceInCents: Schema.Int }),
  Schema.TaggedStruct('BuyingLabel', paid),
  Schema.TaggedStruct('LabelDelayed', { ...paid, until: Time }),
  Schema.TaggedStruct('BookingCourier', labelled),
  Schema.TaggedStruct('CourierUnknown', labelled),
  Schema.TaggedStruct('AwaitingPickup', { ...labelled, deadline: Time }),
  Schema.TaggedStruct('Late', { ...labelled, since: Time }),
  Schema.TaggedStruct('PickedUp', labelled),
  Schema.TaggedStruct('Delivered', { ...labelled, at: Time }),
  Schema.TaggedStruct('Cancelled', labelled),
  Schema.TaggedStruct('Failed', { ...paid, reason: Schema.String }),
])
export type FirstState = typeof State.Type

const Operation = Schema.TaggedUnion({
  FindPrice: { weightInKilograms: Schema.Number, address: Schema.String },
  BuyLabel: { parcel: Schema.String, weightInKilograms: Schema.Number, address: Schema.String },
  BookCourier: { label: Schema.String },
})

const Internal = Schema.Union([
  Schema.TaggedStruct('CourierUnsure', {}),
  Schema.TaggedStruct('DelayPassed', {}),
  Schema.TaggedStruct('DeadlinePassed', {}),
])

const status = (state: FirstState) =>
  state._tag === 'PricingDelayed' ? 'Pricing' : state._tag === 'LabelDelayed' ? 'BuyingLabel' : state._tag

export const firstParcel = program({
  state: State,
  flags: State,
  inbound: Schema.Never,
  internal: Internal,
  operation: Operation,
  projection: Schema.Struct({
    status: Schema.String,
    address: Schema.String,
    weightInKilograms: Schema.Number,
    priceInCents: Schema.NullOr(Schema.Int),
    failure: Schema.NullOr(Schema.String),
    lateSince: Schema.NullOr(Schema.Int),
    deliveredAt: Schema.NullOr(Schema.Int),
    canCorrectAddress: Schema.Boolean,
    canAccept: Schema.Boolean,
    canCheckBooking: Schema.Boolean,
    canPickUp: Schema.Boolean,
    canDeliver: Schema.Boolean,
    canCancel: Schema.Boolean,
  }),
})({
  name: 'Parcel',
  keys: ['price', 'label', 'courier', 'delay', 'deadline'],
  init: (state) => state,
  update: () => (state) => state,
  work: (state) =>
    Match.valueTags(state, {
      Pricing: ({ parcel: { weightInKilograms, address } }) => ({
        price: Operation.cases.FindPrice.make({ weightInKilograms, address }),
      }),
      PricingDelayed: ({ until }) => ({ delay: timer(until, { _tag: 'DelayPassed' }) }),
      Priced: () => noWork,
      BuyingLabel: ({ parcel: { id, weightInKilograms, address } }) => ({
        label: Operation.cases.BuyLabel.make({ parcel: id, weightInKilograms, address }),
      }),
      LabelDelayed: ({ until }) => ({ delay: timer(until, { _tag: 'DelayPassed' }) }),
      BookingCourier: ({ label }) => ({ courier: Operation.cases.BookCourier.make({ label }) }),
      CourierUnknown: () => noWork,
      AwaitingPickup: ({ deadline }) => ({ deadline: timer(deadline, { _tag: 'DeadlinePassed' }) }),
      Late: () => noWork,
      PickedUp: () => noWork,
      Delivered: () => noWork,
      Cancelled: () => noWork,
      Failed: () => noWork,
    }),
  // Every service is out of reach, so an operation is still under way when the second version is deployed.
  operations: {
    FindPrice: operation.droppable(() => Effect.never),
    BuyLabel: operation.atLeastOnce(() => Effect.never),
    BookCourier: operation.atMostOnce(() => Effect.never, () => ({ _tag: 'CourierUnsure' })),
  },
  project: (state) => ({
    status: status(state),
    address: state.parcel.address,
    weightInKilograms: state.parcel.weightInKilograms,
    priceInCents: 'payment' in state ? state.payment.priceInCents : state._tag === 'Priced' ? state.priceInCents : null,
    failure: state._tag === 'Failed' ? state.reason : null,
    lateSince: state._tag === 'Late' ? DateTime.toEpochMillis(state.since) : null,
    deliveredAt: state._tag === 'Delivered' ? DateTime.toEpochMillis(state.at) : null,
    canCorrectAddress: ['Pricing', 'PricingDelayed', 'Priced'].includes(state._tag),
    canAccept: state._tag === 'Priced',
    canCheckBooking: state._tag === 'CourierUnknown',
    canPickUp: ['AwaitingPickup', 'Late', 'CourierUnknown'].includes(state._tag),
    canDeliver: state._tag === 'PickedUp',
    canCancel: state._tag === 'Late',
  }),
})

/** A parcel that the first version stored in each of its states, by its id. */

export const written = DateTime.makeUnsafe('2026-12-20T10:00:00Z')

const parcelOf = (id: string) => ({ id, weightInKilograms: 1.2345, address: '1 Old Road' })
const paidOf = (id: string) => ({ parcel: parcelOf(id), payment: { priceInCents: 900, token: 'tok' } })
const labelledOf = (id: string) => ({ ...paidOf(id), label: `label-${id}` })
const until = DateTime.add(written, { hours: 24 })

export const firstStates = {
  pricing: { _tag: 'Pricing', parcel: parcelOf('pricing') },
  'pricing-delayed': { _tag: 'PricingDelayed', parcel: parcelOf('pricing-delayed'), until },
  priced: { _tag: 'Priced', parcel: parcelOf('priced'), priceInCents: 900 },
  'buying-label': { _tag: 'BuyingLabel', ...paidOf('buying-label') },
  'label-delayed': { _tag: 'LabelDelayed', ...paidOf('label-delayed'), until },
  'booking-courier': { _tag: 'BookingCourier', ...labelledOf('booking-courier') },
  'courier-unknown': { _tag: 'CourierUnknown', ...labelledOf('courier-unknown') },
  'awaiting-pickup': { _tag: 'AwaitingPickup', ...labelledOf('awaiting-pickup'), deadline: until },
  late: { _tag: 'Late', ...labelledOf('late'), since: written },
  'picked-up': { _tag: 'PickedUp', ...labelledOf('picked-up') },
  delivered: { _tag: 'Delivered', ...labelledOf('delivered'), at: written },
  cancelled: { _tag: 'Cancelled', ...labelledOf('cancelled') },
  failed: { _tag: 'Failed', ...paidOf('failed'), reason: 'No such street' },
} as const satisfies Record<string, FirstState>
