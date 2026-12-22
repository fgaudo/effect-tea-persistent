import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Couriers, Labels, NoCourier, ServiceDown, Tariff } from './services.ts'

/** What the outside world was asked to do, and how it answers. A test reads the first, and changes the second. */
export const makeWorld = () => {
  const world = {
    carrier: 'Up' as 'Up' | 'Down',
    // The gateway may book a courier and lose the answer.
    gateway: 'Up' as 'Up' | 'AnswerLost' | 'NoCourier' | 'Broken',
    labels: new Map<string, string>(),
    bookings: [] as Array<string>,
  }
  const services = Layer.mergeAll(
    Layer.succeed(Tariff, {
      priceInCents: ({ weightInGrams, address }) => Effect.succeed(weightInGrams + address.length),
    }),
    Layer.succeed(Labels, {
      buy: ({ idempotencyKey }) =>
        Effect.suspend(() => {
          const label = world.labels.get(idempotencyKey) ?? `label-${world.labels.size + 1}`
          world.labels.set(idempotencyKey, label)
          // Down after it sold the label: the answer that matters is the one that is lost.
          return world.carrier === 'Down' ? Effect.fail(new ServiceDown({ service: 'carrier' })) : Effect.succeed(label)
        }),
    }),
    Layer.succeed(Couriers, {
      book: ({ label }) =>
        Effect.gen(function*() {
          if (world.gateway === 'NoCourier') return yield* new NoCourier()
          world.bookings.push(label)
          if (world.gateway === 'Broken') return yield* Effect.die(new Error('the gateway answered nonsense'))
          if (world.gateway === 'AnswerLost') return yield* new ServiceDown({ service: 'gateway' })
        }),
    }),
  )
  return { world, services }
}
