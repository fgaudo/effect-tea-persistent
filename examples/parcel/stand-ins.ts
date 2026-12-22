import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { AddressRefused, Couriers, Labels, Tariff } from './services.ts'

/** The outside services as the process of this example has them: each answers after a second, and logs what it did. */
export const StandIns = Layer.mergeAll(
  Layer.succeed(Tariff, {
    priceInCents: ({ weightInGrams, address }) =>
      Effect.as(Effect.sleep('1 second'), 500 + Math.ceil(weightInGrams / 100) * 10 + address.length),
  }),
  Layer.succeed(Labels, {
    buy: Effect.fnUntraced(function*({ address, idempotencyKey }) {
      yield* Effect.sleep('1 second')
      if (address.includes('Atlantis')) return yield* new AddressRefused({ reason: 'We do not deliver to Atlantis.' })
      yield* Effect.log(`label bought under ${idempotencyKey}`)
      return `label-${idempotencyKey}`
    }),
  }),
  Layer.succeed(Couriers, {
    book: ({ depot, label }) =>
      Effect.sleep('1 second').pipe(Effect.andThen(Effect.log(`courier booked at ${depot} for ${label}`))),
  }),
)
