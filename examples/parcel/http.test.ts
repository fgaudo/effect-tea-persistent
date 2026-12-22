import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import { HttpBody, HttpClient, type HttpClientResponse, HttpClientRequest } from 'effect/http'
import { drive } from '@fgaudo/effect-tea/testing'
import { ParcelClientLive } from './client.ts'
import { DeployedLive } from './runtime.ts'
import { type Model, screen } from './screen.ts'
import { makeWorld } from './services.test_doubles.ts'
import { keys, ServerTest } from './http.test_server.ts'

/** The customer's page and the couriers' app over HTTP, against the runtime on SQLite. */

const id = '3f0c2f5e-7f0a-4b52-9a51-0d1b7f6a1c11'
const opening = { id, weightInGrams: 1_000, address: '1 Old Road', depot: 'main' }

const overHttp = <A, E>(
  play: (post: typeof request) => Effect.Effect<A, E, HttpClient.HttpClient>,
) => {
  const { services } = makeWorld()
  return Effect.runPromise(
    play(request).pipe(Effect.provide(
      ServerTest.pipe(Layer.provide(DeployedLive), Layer.provide([services, SqliteClient.layer({ filename: ':memory:' })])),
    )),
  )
}

const request = Effect.fnUntraced(function*(path: string, body: unknown, key?: string) {
  const sent = HttpClientRequest.post(path, { body: HttpBody.jsonUnsafe(body) })
  const response: HttpClientResponse.HttpClientResponse = yield* HttpClient.execute(
    key === undefined ? sent : HttpClientRequest.bearerToken(sent, key),
  )
  return { status: response.status, body: yield* response.text }
})

const status = (text: string) => (model: Model) =>
  model._tag === 'Parcel' && model.status === text ? Option.some(model) : Option.none()

test('the page follows a parcel to its delivery, with no reload', () =>
  overHttp(Effect.fnUntraced(function*(post) {
    expect((yield* post('/api/parcels', opening)).status).toBe(200)

    yield* drive(
      screen,
      Effect.fnUntraced(function*(page) {
        yield* page.waitFor(status('Ready to be accepted.'))
        yield* page.send((model) =>
          model._tag === 'Parcel' && model.correction
            ? Option.some({ ...model.correction.typed, value: '22 New Road' })
            : Option.none())
        yield* page.send((model) => model._tag === 'Parcel' ? Option.fromNullishOr(model.correction?.send) : Option.none())
        yield* page.waitFor((model) => model._tag === 'Parcel' && model.price === '€ 10.11' ? Option.some(model) : Option.none())
        yield* page.send((model) =>
          model._tag === 'Parcel' && model.acceptance
            ? Option.some({ ...model.acceptance.typed, value: 'tok' })
            : Option.none())
        yield* page.send((model) => model._tag === 'Parcel' ? Option.fromNullishOr(model.acceptance?.send) : Option.none())
        yield* page.waitFor(status('A courier will pick it up within a day.'))

        const report = (requestId: string, tag: string) =>
          post(`/api/couriers/parcels/${id}/messages`, { requestId, message: { _tag: tag } }, keys.couriers)
        expect(yield* report('c-1', 'PickedUp')).toEqual({ status: 200, body: '{"_tag":"Accepted"}' })
        yield* page.waitFor(status('On its way.'))
        yield* report('c-2', 'Delivered')
        yield* page.waitFor(status('Delivered.'))
      }),
      { flags: { parcel: id, visit: 'visit' } },
    ).pipe(Effect.provide(ParcelClientLive))
  })))

test('the page of no parcel says so', () =>
  overHttp(() =>
    drive(
      screen,
      (page) => page.waitFor((model) => model._tag === 'Missing' ? Option.some(model) : Option.none()),
      { flags: { parcel: 'nothing', visit: 'visit' } },
    ).pipe(Effect.provide(ParcelClientLive))
  ))

test('the boundary refuses what no parcel should be told', () =>
  overHttp(Effect.fnUntraced(function*(post) {
    expect((yield* post('/api/parcels', { ...opening, id: 'guessable' })).status).toBe(400)
    expect((yield* post('/api/parcels', { ...opening, depot: 'nowhere' })).status).toBe(422)
    yield* post('/api/parcels', opening)

    const pickedUp = { requestId: 'c-1', message: { _tag: 'PickedUp' } }
    expect((yield* post(`/api/parcels/${id}/messages`, pickedUp)).status).toBe(400)
    expect((yield* post(`/api/couriers/parcels/${id}/messages`, pickedUp)).status).toBe(401)
    expect((yield* post(`/api/couriers/parcels/${id}/messages`, pickedUp, keys.staff)).status).toBe(401)
    expect(yield* post(`/api/couriers/parcels/${id}/messages`, pickedUp, keys.couriers)).toEqual({
      status: 200,
      body: '{"_tag":"Rejected","reason":null}',
    })
  })))
