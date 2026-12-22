import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as TestClock from 'effect/testing/TestClock'
import { HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http'
import { drive } from '@fgaudo/effect-tea/testing'
import { patience } from './api.ts'
import { ParcelClientLive } from './client.ts'
import { DeployedLive } from './runtime.ts'
import { type Model, ParcelClient, screen, Unreachable } from './screen.ts'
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

/** A client whose requests reach no server: `answer` stands for it. */
const standIn = (answer: Parameters<typeof HttpClient.make>[0]) =>
  HttpClient.mapRequest(HttpClient.make(answer), HttpClientRequest.prependUrl('http://server'))

// A newer server may refuse what a page left open sends. Sent again, the request would be refused again.
test('the page takes a request the server refuses as a defect, and one it fails for now as unanswered', async () => {
  const answeredWith = (status: number) => {
    const server = standIn((request) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, new Response('', { status })))
    )
    return Effect.runPromiseExit(
      Effect.flatMap(ParcelClient, (client) =>
        client.tell(id, { requestId: 'visit/0', message: { _tag: 'AddressCorrected', address: '22 New Road' } })).pipe(
          Effect.provide(ParcelClientLive),
          Effect.provideService(HttpClient.HttpClient, server),
        ),
    )
  }
  expect(await answeredWith(400)).toMatchObject({ cause: { reasons: [{ _tag: 'Die', defect: { response: { status: 400 } } }] } })
  expect(await answeredWith(502)).toEqual(Exit.fail(new Unreachable()))
  expect(await answeredWith(503)).toEqual(Exit.fail(new Unreachable()))
})

test('a request whose connection hangs is given up, and a reading later than the server would answer it', () =>
  Effect.runPromise(
    Effect.gen(function*() {
      const client = yield* ParcelClient
      const telling = yield* Effect.forkChild(Effect.exit(
        client.tell(id, { requestId: 'visit/0', message: { _tag: 'AddressCorrected', address: '22 New Road' } }),
      ))
      const following = yield* Effect.forkChild(Effect.exit(client.follow(id, 1)))
      yield* TestClock.adjust({ seconds: 10 })
      expect(yield* Fiber.join(telling)).toEqual(Exit.fail(new Unreachable()))
      yield* TestClock.adjust(patience)
      expect(yield* Fiber.join(following)).toEqual(Exit.fail(new Unreachable()))
    }).pipe(
      Effect.provide(ParcelClientLive),
      Effect.provideService(HttpClient.HttpClient, standIn(() => Effect.never)),
      Effect.provide(TestClock.layer()),
    ),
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
