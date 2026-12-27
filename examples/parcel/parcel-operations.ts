import * as Effect from 'effect/Effect'
import * as Schedule from 'effect/Schedule'
import { operation, type RunnerMeta, send } from '@fgaudo/effect-tea-persistent/program'
import { depot } from './depot.ts'
import type { Internal, OperationOf } from './parcel-state.ts'
import { Couriers, Labels, type ServiceDown, Tariff } from './services.ts'

// A short outage is waited for here. The parcel waits for a longer one behind a timer of its own.
const shortOutage = {
  while: (error: { readonly _tag: string }) => error._tag === ('ServiceDown' satisfies ServiceDown['_tag']),
  schedule: Schedule.exponential('1 second'),
  times: 3,
}

const findPrice = Effect.fn('FindPrice')(
  function*({ weightInGrams, address }: OperationOf<'FindPrice'>) {
    const tariff = yield* Tariff
    return yield* tariff.priceInCents({ weightInGrams, address }).pipe(Effect.retry(shortOutage))
  },
  Effect.match({
    onSuccess: (priceInCents): Internal => ({ _tag: 'PriceFound', priceInCents }),
    onFailure: (): Internal => ({ _tag: 'PriceUnavailable' }),
  }),
)

const buyLabel = Effect.fn('BuyLabel')(
  function*({ weightInGrams, address }: OperationOf<'BuyLabel'>, { id }: RunnerMeta) {
    const labels = yield* Labels
    const label = yield* labels.buy({ weightInGrams, address, idempotencyKey: id }).pipe(Effect.retry(shortOutage))
    return { _tag: 'LabelBought', label } satisfies Internal
  },
  Effect.catchTags({
    ServiceDown: () => Effect.succeed<Internal>({ _tag: 'LabelUnavailable' }),
    AddressRefused: ({ reason }) => Effect.succeed<Internal>({ _tag: 'LabelRefused', reason }),
  }),
)

const takePlace = Effect.fn('TakePlace')(function*(operation: OperationOf<'TakePlace'>) {
  const reply = yield* send(depot, operation.depot, { _tag: 'PlaceTaken' }, 'take')
  // A depot that is not open yet is asked again later, as a full one is.
  return { _tag: reply._tag === 'Accepted' ? 'PlaceFound' : 'PlaceRefused' } satisfies Internal
})

const giveBackPlace = Effect.fn('GiveBackPlace')(function*(operation: OperationOf<'GiveBackPlace'>) {
  yield* send(depot, operation.depot, { _tag: 'PlaceGivenBack' }, 'give-back')
  return { _tag: 'PlaceFreed' } satisfies Internal
})

const bookCourier = Effect.fn('BookCourier')(
  function*({ depot, label }: OperationOf<'BookCourier'>) {
    const couriers = yield* Couriers
    yield* couriers.book({ depot, label })
    return { _tag: 'CourierBooked' } satisfies Internal
  },
  // Never tried again: a call that failed may have booked a courier.
  Effect.catchTags({
    ServiceDown: () => Effect.succeed<Internal>({ _tag: 'CourierUnsure' }),
    NoCourier: () => Effect.succeed<Internal>({ _tag: 'CourierRefused' }),
  }),
)

export const operations = {
  FindPrice: operation.droppable(findPrice),
  // The key is the parcel's id and not the library's, which another attempt after a long outage would change. The
  // first attempt may have bought a label whose answer was lost.
  BuyLabel: operation.atLeastOnce(buyLabel),
  TakePlace: operation.atLeastOnce(takePlace),
  BookCourier: operation.atMostOnce(bookCourier, (): Internal => ({ _tag: 'CourierUnsure' })),
  GiveBackPlace: operation.atLeastOnce(giveBackPlace),
}
