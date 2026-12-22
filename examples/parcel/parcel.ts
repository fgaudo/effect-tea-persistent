import * as DateTime from 'effect/DateTime'
import * as Match from 'effect/Match'
import * as Schema from 'effect/Schema'
import {
  defect,
  index,
  noWork,
  type Origin,
  program,
  reject,
  type Rejected,
  rejectWith,
  timer,
} from '@fgaudo/effect-tea-persistent/program'
import { fromFirstVersion } from './parcel-migrations.ts'
import { operations } from './parcel-operations.ts'
import { Internal, Operation, type Parcel, State } from './parcel-state.ts'
import { Address, CourierMessage, CustomerMessage, Grams, ParcelView, Refusal, StaffMessage, type Status } from './schemas.ts'

export const Sender = Schema.Literals(['Customer', 'Courier', 'Staff'])
export type Sender = typeof Sender.Type

const isFrom = (from: Origin<Sender>, sender: Sender) => from._tag === 'Caller' && from.sender === sender

const correctable = (state: State) =>
  state._tag === 'Pricing' || state._tag === 'PricingDelayed' || state._tag === 'Priced'

const awaitsPickup = (state: State) =>
  // A courier who comes for the parcel was booked, whatever the gateway answered.
  state._tag === 'AwaitingPickup' || state._tag === 'Late' || state._tag === 'CourierUnknown'

const givingBack = (parcel: Parcel, stillGivingBack: boolean) =>
  stillGivingBack ? { giveBack: Operation.cases.GiveBackPlace.make({ depot: parcel.depot }) } : noWork

const statusOf = (state: State): Status => {
  switch (state._tag) {
    case 'PricingDelayed':
      return 'Pricing'
    case 'LabelDelayed':
      return 'BuyingLabel'
    case 'TakingPlace':
    case 'PlaceDelayed':
      return 'WaitingForDepot'
    default:
      return state._tag
  }
}

/** A parcel, from its quote to its delivery. */
export const parcel = program({
  state: State,
  flags: Schema.Struct({ id: Schema.String, weightInGrams: Grams, address: Address, depot: Schema.String }),
  inbound: Schema.Union([CustomerMessage, CourierMessage, StaffMessage]),
  internal: Internal,
  operation: Operation,
  rejection: Refusal,
  sender: Sender,
  projection: ParcelView,
})({
  name: 'Parcel',
  keys: ['price', 'label', 'place', 'courier', 'giveBack', 'delay', 'deadline'],

  init: (parcel) => ({ _tag: 'Pricing', parcel }),

  update: (message, { from, at }) => (state) =>
    Match.value(message).pipe(
      Match.withReturnType<State | Rejected<Refusal>>(),
      Match.tagsExhaustive({
        AddressCorrected: ({ address }) =>
          correctable(state) && isFrom(from, 'Customer')
            ? { _tag: 'Pricing', parcel: { ...state.parcel, address } }
            : reject,
        PriceAccepted: ({ address, priceInCents, paymentToken }) =>
          !correctable(state) || !isFrom(from, 'Customer')
            ? reject
            : state._tag === 'Priced' && state.priceInCents === priceInCents && state.parcel.address === address
            ? { _tag: 'BuyingLabel', parcel: state.parcel, payment: { priceInCents, token: paymentToken } }
            : rejectWith('PriceChanged'),
        PriceFound: ({ priceInCents }) =>
          state._tag === 'Pricing'
            ? { _tag: 'Priced', parcel: state.parcel, priceInCents }
            : defect('a price was found while none was asked for'),
        PriceUnavailable: () =>
          state._tag === 'Pricing'
            ? { _tag: 'PricingDelayed', parcel: state.parcel, until: DateTime.add(at, { minutes: 1 }) }
            : defect('a price was unavailable while none was asked for'),

        LabelBought: ({ label }) =>
          state._tag === 'BuyingLabel'
            ? { ...state, _tag: 'TakingPlace', label }
            : defect('a label was bought while none was being bought'),
        LabelUnavailable: () =>
          state._tag === 'BuyingLabel'
            ? { ...state, _tag: 'LabelDelayed', until: DateTime.add(at, { minutes: 10 }) }
            : defect('a label was unavailable while none was being bought'),
        LabelRefused: ({ reason }) =>
          state._tag === 'BuyingLabel'
            ? { ...state, _tag: 'Failed', reason, givingBack: false }
            : defect('a label was refused while none was being bought'),

        PlaceFound: () =>
          state._tag === 'TakingPlace'
            ? { ...state, _tag: 'BookingCourier' }
            : defect('a place was found while none was asked for'),
        PlaceRefused: () =>
          state._tag === 'TakingPlace'
            ? { ...state, _tag: 'PlaceDelayed', until: DateTime.add(at, { hours: 1 }) }
            : defect('a place was refused while none was asked for'),
        PlaceFreed: () =>
          'givingBack' in state && state.givingBack
            ? { ...state, givingBack: false }
            : defect('a place was freed while none was given back'),

        CourierBooked: () =>
          state._tag === 'BookingCourier'
            ? { ...state, _tag: 'AwaitingPickup', deadline: DateTime.add(at, { hours: 24 }) }
            : defect('a courier was booked while none was asked for'),
        CourierRefused: () =>
          state._tag === 'BookingCourier'
            ? { ...state, _tag: 'Failed', reason: 'No courier comes to this depot.', givingBack: true }
            : defect('a courier was refused while none was asked for'),
        CourierUnsure: () =>
          state._tag === 'BookingCourier'
            ? { ...state, _tag: 'CourierUnknown' }
            : defect('a courier was unsure while none was asked for'),
        // A company that knows of no booking makes another one safe.
        BookingChecked: ({ booked }) =>
          state._tag !== 'CourierUnknown' || !isFrom(from, 'Staff')
            ? reject
            : booked
            ? { ...state, _tag: 'AwaitingPickup', deadline: DateTime.add(at, { hours: 24 }) }
            : { ...state, _tag: 'BookingCourier' },

        DelayPassed: () => {
          switch (state._tag) {
            case 'PricingDelayed':
              return { _tag: 'Pricing', parcel: state.parcel }
            case 'LabelDelayed':
              return { ...state, _tag: 'BuyingLabel' }
            case 'PlaceDelayed':
              return { ...state, _tag: 'TakingPlace' }
            default:
              return defect('a delay passed while nothing was delayed')
          }
        },
        DeadlinePassed: () =>
          state._tag === 'AwaitingPickup'
            ? { ...state, _tag: 'Late', since: state.deadline }
            : defect('the deadline of the pickup passed while no courier was awaited'),

        PickedUp: () =>
          awaitsPickup(state) && isFrom(from, 'Courier')
            ? { ...state, _tag: 'PickedUp', givingBack: true }
            : reject,
        Delivered: () =>
          state._tag === 'PickedUp' && isFrom(from, 'Courier') ? { ...state, _tag: 'Delivered', at } : reject,
        Cancelled: () =>
          state._tag === 'Late' && isFrom(from, 'Staff')
            ? { ...state, _tag: 'Cancelled', givingBack: true }
            : reject,
      }),
    ),

  work: (state) =>
    Match.valueTags(state, {
      Pricing: ({ parcel: { weightInGrams, address } }) => ({
        price: Operation.cases.FindPrice.make({ weightInGrams, address }),
      }),
      PricingDelayed: ({ until }) => ({ delay: timer(until, { _tag: 'DelayPassed' }) }),
      Priced: () => noWork,
      BuyingLabel: ({ parcel: { id, weightInGrams, address } }) => ({
        label: Operation.cases.BuyLabel.make({ parcel: id, weightInGrams, address }),
      }),
      LabelDelayed: ({ until }) => ({ delay: timer(until, { _tag: 'DelayPassed' }) }),
      TakingPlace: ({ parcel: { depot } }) => ({ place: Operation.cases.TakePlace.make({ depot }) }),
      PlaceDelayed: ({ until }) => ({ delay: timer(until, { _tag: 'DelayPassed' }) }),
      BookingCourier: ({ parcel: { depot }, label }) => ({
        courier: Operation.cases.BookCourier.make({ depot, label }),
      }),
      CourierUnknown: () => noWork,
      AwaitingPickup: ({ deadline }) => ({ deadline: timer(deadline, { _tag: 'DeadlinePassed' }) }),
      Late: () => noWork,
      PickedUp: (state) => givingBack(state.parcel, state.givingBack),
      Delivered: (state) => givingBack(state.parcel, state.givingBack),
      Cancelled: (state) => givingBack(state.parcel, state.givingBack),
      Failed: (state) => givingBack(state.parcel, state.givingBack),
    }),

  operations,

  project: (state) => ({
    status: statusOf(state),
    address: state.parcel.address,
    weightInGrams: state.parcel.weightInGrams,
    depot: state.parcel.depot,
    priceInCents: 'payment' in state ? state.payment.priceInCents : state._tag === 'Priced' ? state.priceInCents : null,
    failure: state._tag === 'Failed' ? state.reason : null,
    lateSince: state._tag === 'Late' ? DateTime.toEpochMillis(state.since) : null,
    deliveredAt: state._tag === 'Delivered' ? DateTime.toEpochMillis(state.at) : null,
    canCorrectAddress: correctable(state),
    canAccept: state._tag === 'Priced',
    canCheckBooking: state._tag === 'CourierUnknown',
    canPickUp: awaitsPickup(state),
    canDeliver: state._tag === 'PickedUp',
    canCancel: state._tag === 'Late',
  }),

  indexes: { lateSince: index.number(({ lateSince }) => lateSince) },

  migrations: [fromFirstVersion],
})
