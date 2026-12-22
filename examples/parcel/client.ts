import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { HttpClient, type HttpClientError } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import { Api, patience } from './api.ts'
import { ParcelClient, Unreachable } from './screen.ts'

const unreachable = () => Effect.fail(new Unreachable())

/**
 * Whether the same request sent again may pass: the connection was cut, or the server or its proxy failed the request
 * for now. The status is read, since a status the contract does not declare is a failure of the decoding.
 */
const mayPass = (error: HttpClientError.HttpClientError) =>
  error.response === undefined ? HttpClient.isTransientError(error) : HttpClient.isTransientResponse(error.response)

/**
 * What the screen is told of each failure. A request the server refuses, or an answer this page cannot read, comes
 * from a newer server, and stops the page.
 */
const failures = {
  TryAgain: unreachable,
  HttpClientError: (error: HttpClientError.HttpClientError) => mayPass(error) ? unreachable() : Effect.die(error),
  SchemaError: Effect.die,
}

// A phone that loses its network may be told nothing, and its request then hangs. A reading that waits is given up
// later than the server answers it.
const lostAfter = { follow: Duration.sum(patience, Duration.seconds(10)), tell: '10 seconds' } as const

/** The screen's server, over HTTP. */
export const ParcelClientLive = Layer.effect(
  ParcelClient,
  Effect.gen(function*() {
    const httpClient = yield* HttpClient.HttpClient
    const customers = yield* HttpApiClient.group(Api, { group: 'customers', httpClient })
    return {
      follow: (id, after) =>
        customers.follow({ params: { id }, query: after === null ? {} : { after } }).pipe(
          Effect.catchTags({ ...failures, NoSuchParcel: () => Effect.succeed(null) }),
          Effect.timeoutOrElse({ duration: lostAfter.follow, orElse: unreachable }),
        ),
      tell: (id, request) =>
        customers.tell({ params: { id }, payload: request }).pipe(
          Effect.catchTags(failures),
          Effect.timeoutOrElse({ duration: lostAfter.tell, orElse: unreachable }),
        ),
    }
  }),
)
