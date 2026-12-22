import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

/** The service did not answer, or answered that it is down. */
export class ServiceDown extends Data.TaggedError('ServiceDown')<{ readonly service: string }> {}

/** The carrier will never deliver to this address. */
export class AddressRefused extends Data.TaggedError('AddressRefused')<{ readonly reason: string }> {}

/** No courier will come: the gateway is certain that it booked none. */
export class NoCourier extends Data.TaggedError('NoCourier')<{}> {}

export class Tariff extends Context.Service<Tariff, {
  readonly priceInCents: (
    parcel: { readonly weightInGrams: number; readonly address: string },
  ) => Effect.Effect<number, ServiceDown>
}>()('parcel/Tariff') {}

export class Labels extends Context.Service<Labels, {
  /** Buys one label for each idempotency key, however often it is called, and gives the label's number. */
  readonly buy: (order: {
    readonly weightInGrams: number
    readonly address: string
    readonly idempotencyKey: string
  }) => Effect.Effect<string, ServiceDown | AddressRefused>
}>()('parcel/Labels') {}

export class Couriers extends Context.Service<Couriers, {
  /** Books one more courier at every call. After `ServiceDown` nobody knows whether it booked one. */
  readonly book: (
    pickup: { readonly depot: string; readonly label: string },
  ) => Effect.Effect<void, ServiceDown | NoCourier>
}>()('parcel/Couriers') {}
