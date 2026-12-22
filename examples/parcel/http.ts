import * as Context from 'effect/Context'
import type * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Equal from 'effect/Equal'
import * as Layer from 'effect/Layer'
import type * as Redacted from 'effect/Redacted'
import { HttpApiBuilder } from 'effect/http-api'
import type { Unavailable } from '@fgaudo/effect-tea-persistent'
import { Api, GroupKey, NoSuchDepot, NoSuchParcel, TryAgain, Unauthorized } from './api.ts'
import * as Boundary from './boundary.ts'
import { Deployed } from './runtime.ts'

/** What the HTTP boundary is configured with. */
export class HttpOptions extends Context.Service<HttpOptions, {
  /** The key that the callers of each group bear. */
  readonly keys: ReadonlyMap<string, Redacted.Redacted>
  /** How long a customer's page waits for a change, before it is given the reading that stands. */
  readonly patience: Duration.Input
  readonly lateOnAPage: number
}>()('parcel/HttpOptions') {}

const orTryAgain = <A, E, R>(effect: Effect.Effect<A, E | Unavailable, R>) =>
  Effect.catchTag(effect, 'Unavailable', () => Effect.fail(new TryAgain()))

const orNoSuchParcel = <A, E, R>(effect: Effect.Effect<A | null, E, R>) =>
  Effect.flatMap(effect, (found) => found === null ? Effect.fail(new NoSuchParcel()) : Effect.succeed(found))

const GroupKeyLive = Layer.effect(
  GroupKey,
  Effect.map(HttpOptions, ({ keys }) => ({
    bearer: (handler, { credential, group }) =>
      Equal.equals(credential, keys.get(group.identifier)) ? handler : Effect.fail(new Unauthorized()),
  })),
)

const CustomersLive = HttpApiBuilder.group(
  Api,
  'customers',
  Effect.fn(function*(handlers) {
    const { parcels, depots } = yield* Deployed
    const { patience } = yield* HttpOptions
    const open = Boundary.open(parcels, depots)
    const follow = Boundary.follow(parcels, patience)
    const tell = Boundary.tell(parcels, 'Customer')
    return handlers.handleAll({
      open: Effect.fn(function*({ payload }) {
        const opened = yield* orTryAgain(open(payload))
        return opened === 'Opened' ? { id: payload.id } : yield* new NoSuchDepot()
      }),
      follow: ({ params, query }) => follow(params.id, query.after).pipe(orNoSuchParcel, orTryAgain),
      tell: ({ params, payload }) => orTryAgain(tell(params.id, payload)),
    })
  }),
)

const CouriersLive = HttpApiBuilder.group(
  Api,
  'couriers',
  Effect.fn(function*(handlers) {
    const tell = Boundary.tell((yield* Deployed).parcels, 'Courier')
    return handlers.handle('tell', ({ params, payload }) => orTryAgain(tell(params.id, payload)))
  }),
)

const StaffLive = HttpApiBuilder.group(
  Api,
  'staff',
  Effect.fn(function*(handlers) {
    const { parcels } = yield* Deployed
    const { lateOnAPage } = yield* HttpOptions
    const tell = Boundary.tell(parcels, 'Staff')
    const latePage = Boundary.latePage(parcels, lateOnAPage)
    return handlers.handleAll({
      tell: ({ params, payload }) => orTryAgain(tell(params.id, payload)),
      late: ({ query }) => orTryAgain(latePage(query.after)),
    })
  }),
)

const OperatorLive = HttpApiBuilder.group(
  Api,
  'operator',
  Effect.fn(function*(handlers) {
    const { parcels } = yield* Deployed
    return handlers.handleAll({
      stuck: () => orTryAgain(Boundary.stuck(parcels)),
      show: ({ params }) => Boundary.show(parcels)(params.id).pipe(orNoSuchParcel, orTryAgain),
      resume: ({ params }) => orTryAgain(Boundary.resume(parcels)(params.id)),
      reindex: () => orTryAgain(parcels.reindex),
    })
  }),
)

/** The routes of the API, over the programs deployed. */
export const ApiLive = HttpApiBuilder.layer(Api).pipe(
  Layer.provide([CustomersLive, CouriersLive, StaffLive, OperatorLive]),
  Layer.provide(GroupKeyLive),
)
