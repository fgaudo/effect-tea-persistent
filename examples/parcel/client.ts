import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { HttpClient } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import { Api } from './api.ts'
import { ParcelClient, Unreachable } from './screen.ts'

/** The screen's server, over HTTP. An answer this page cannot read comes from a newer server, and stops the page. */
export const ParcelClientLive = Layer.effect(
  ParcelClient,
  Effect.gen(function*() {
    const httpClient = yield* HttpClient.HttpClient
    const customers = yield* HttpApiClient.group(Api, { group: 'customers', httpClient })
    const unreachable = () => Effect.fail(new Unreachable())
    return {
      follow: (id, after) =>
        customers.follow({ params: { id }, query: after === null ? {} : { after } }).pipe(
          Effect.catchTags({
            NoSuchParcel: () => Effect.succeed(null),
            TryAgain: unreachable,
            HttpClientError: unreachable,
            SchemaError: Effect.die,
          }),
        ),
      tell: (id, request) =>
        customers.tell({ params: { id }, payload: request }).pipe(
          Effect.catchTags({ TryAgain: unreachable, HttpClientError: unreachable, SchemaError: Effect.die }),
        ),
    }
  }),
)
