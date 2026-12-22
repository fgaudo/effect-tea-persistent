/**
 * The screen's rules, as plain calls of `update`, and then the screen and the hold rehearsed together. The boundary
 * runs in memory between the two programs, with no browser, no server and no database to set up, and the test
 * decides when the screen reads, when its request is sent and when the hold's time runs out.
 */
import { reject } from '@fgaudo/effect-tea'
import { applyAll, type Rehearsal as ScreenRehearsal, rehearse as rehearseScreen } from '@fgaudo/effect-tea/testing'
import { expect, test } from 'bun:test'
import * as Channel from 'effect/Channel'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Equal from 'effect/Equal'
import * as Fiber from 'effect/Fiber'
import { HttpClient, HttpClientResponse, HttpServer } from 'effect/http'
import { HttpApiClient, HttpApiTest } from 'effect/http-api'
import * as Layer from 'effect/Layer'
import * as Opt from 'effect/Option'
import { TestClock } from 'effect/testing'
import { type TypesOf, Unavailable } from '@fgaudo/effect-tea-persistent'
import { type Member, rehearse } from '@fgaudo/effect-tea-persistent/testing'
import { api, keep } from './api.ts'
import { boundary, Holds } from './boundary.ts'
import { hold } from './hold.ts'
import type { Reading } from './schemas.ts'
import { Client, type Command, type Message, type Model, screen, type State, update } from './screen.ts'

const flags = { hold: 'seat-12', session: 'screen-1' }
const shownAt = (step: number, status: Reading['projection']['status']): State['seat'] => ({
  _tag: 'Shown',
  reading: { step, projection: { status } },
})
const held: State = { ...flags, sent: 0, seat: shownAt(1, 'Held') }
const seats: ReadonlyArray<State['seat']> = [
  { _tag: 'Reading' },
  { _tag: 'Missing' },
  shownAt(1, 'Held'),
  shownAt(2, 'Confirmed'),
  shownAt(3, 'Released'),
  { _tag: 'Confirming' },
]

test('a second tap while a confirmation is under way does nothing', () => {
  const { state, commands } = applyAll(update, [{ _tag: 'ConfirmClicked' }], held)
  expect(commands).toEqual([{ _tag: 'Confirm', hold: 'seat-12', requestId: 'screen-1/0' }])
  expect(update({ _tag: 'ConfirmClicked' })(state)).toBe(reject)
})

test('the model shows Confirm exactly where update accepts it', () => {
  for (const seat of seats) {
    const state = { ...held, seat }
    const accepted = update({ _tag: 'ConfirmClicked' })(state) !== reject
    expect(screen.makeModel(state)._tag === 'Held').toBe(accepted)
  }
})

test('the screen asks for the reading past the one it shows, and for none while a confirmation is under way', () => {
  expect(seats.map((seat) => screen.subscriptions({ ...held, seat }))).toEqual([
    [{ hold: 'seat-12', after: null }],
    [{ hold: 'seat-12', after: 0 }],
    [{ hold: 'seat-12', after: 1 }],
    [{ hold: 'seat-12', after: 2 }],
    [{ hold: 'seat-12', after: 3 }],
    [],
  ])
})

test('a second confirmation bears another request id', () => {
  const { commands } = applyAll(
    update,
    [
      { _tag: 'ConfirmClicked' },
      { _tag: 'ConfirmEnded' },
      { _tag: 'SeatRead', reading: { step: 1, projection: { status: 'Held' } } },
      { _tag: 'ConfirmClicked' },
    ],
    held,
  )
  expect(commands.map((command) => command.requestId)).toEqual(['screen-1/0', 'screen-1/1'])
})

type Shown = ScreenRehearsal<State, Model, Message, Command, never, Client>

/** The screen rehearsed over the boundary in memory, which calls `holds`: a world's handle, or holds a test writes. */
const shownOver = <A, E>(holds: Holds['Service'], scenario: (shown: Shown) => Effect.Effect<A, E, Client>) =>
  Effect.gen(function*() {
    const client = yield* HttpApiTest.groups(api, ['holds'])
    return yield* rehearseScreen(screen, scenario, { flags }).pipe(Effect.provideService(Client, client))
  }).pipe(
    Effect.provide(Layer.merge(Layer.provide(boundary, Layer.succeed(Holds, holds)), HttpServer.layerServices)),
    Effect.scoped,
  )

/**
 * The screen hears the end of the subscription its state asks for. A rehearsal runs no subscription, so the test runs
 * it itself, over the boundary.
 */
const reads = Effect.fnUntraced(function*(shown: Shown) {
  for (const key of screen.subscriptions(yield* shown.state)) {
    const message = yield* Channel.runDrain(screen.listen(key))
    yield* shown.hear((asked) => Equal.equals(asked, key), message)
  }
})

const confirm = (model: Model) => model._tag === 'Held' ? Opt.some(model.confirm) : Opt.none()

const at = DateTime.makeUnsafe('2026-11-21T10:00:00Z')

/** The hold and its screen, rehearsed together: the boundary calls the world's handle of the holds. */
const together = (scenario: (entity: Member<TypesOf<typeof hold>>, shown: Shown) => Effect.Effect<void, never, Client>) =>
  Effect.runPromise(rehearse.together(
    at,
    Effect.fnUntraced(function*(world) {
      const entity = yield* world.create(hold, 'seat-12')
      yield* shownOver(yield* world.handle(hold, { keep }), (shown) => scenario(entity, shown))
    }),
  ))

test('a seat confirmed on its screen in time is shown confirmed', () =>
  together(Effect.fnUntraced(function*(entity, shown) {
    yield* reads(shown)
    yield* shown.send(confirm)
    expect((yield* shown.model)._tag).toBe('Confirming')
    yield* shown.runAll
    // The reply says the message applied, and the screen reads what the hold became.
    expect((yield* shown.model)._tag).toBe('Reading')
    expect(yield* entity.state).toEqual({ _tag: 'Confirmed' })
    yield* reads(shown)
    expect((yield* shown.model)._tag).toBe('Confirmed')
  })))

test('a seat confirmed after its time ran out, on a screen that still shows it held, is shown released', () =>
  together(Effect.fnUntraced(function*(entity, shown) {
    yield* reads(shown)
    yield* entity.fire('expiry')
    // The screen has not read since, so its button is still there, and the hold rejects what it sends.
    yield* shown.send(confirm)
    yield* shown.runAll
    yield* reads(shown)
    expect((yield* shown.model)._tag).toBe('Released')
    expect(yield* entity.state).toEqual({ _tag: 'Released' })
  })))

test('a screen opened on no hold shows that it is missing', () =>
  Effect.runPromise(rehearse.together(
    at,
    Effect.fnUntraced(function*(world) {
      yield* shownOver(
        yield* world.handle(hold, { keep }),
        Effect.fnUntraced(function*(shown) {
          yield* reads(shown)
          expect((yield* shown.model)._tag).toBe('Missing')
        }),
      )
    }),
  )))

/** Holds that answer `Suspended` to the first `suspended` requests, and record the request id of each. */
const suspendedFor = (suspended: number, requests: Array<string>) =>
  Holds.of({
    read: () => Effect.succeed({ step: 1, projection: { status: 'Held' } }),
    readAfter: () => Effect.never,
    send: (_, __, { requestId }) =>
      Effect.sync(() => {
        requests.push(requestId)
        return requests.length > suspended ? { _tag: 'Accepted' } : { _tag: 'Suspended' }
      }),
  })

test('a confirmation with no reply yet is sent again under the same request id, until it is answered', () => {
  const requests: Array<string> = []
  return Effect.runPromise(
    shownOver(
      suspendedFor(2, requests),
      Effect.fnUntraced(function*(shown) {
        yield* reads(shown)
        yield* shown.send(confirm)
        const sending = yield* Effect.forkChild(shown.runAll)
        yield* TestClock.adjust('2 seconds')
        yield* Fiber.join(sending)
        expect(requests).toEqual(['screen-1/0', 'screen-1/0', 'screen-1/0'])
        expect((yield* shown.model)._tag).toBe('Reading')
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  )
})

test('a confirmation the database failed for now is sent again under the same request id', () => {
  const requests: Array<string> = []
  const holds = suspendedFor(0, [])
  const failedTwice = Holds.of({
    ...holds,
    send: (id, message, request) =>
      Effect.suspend(() => {
        requests.push(request.requestId)
        return requests.length > 2 ? holds.send(id, message, request) : Effect.fail(new Unavailable({ cause: null }))
      }),
  })
  return Effect.runPromise(
    shownOver(
      failedTwice,
      Effect.fnUntraced(function*(shown) {
        yield* reads(shown)
        yield* shown.send(confirm)
        const sending = yield* Effect.forkChild(shown.runAll)
        yield* TestClock.adjust('2 seconds')
        yield* Fiber.join(sending)
        expect(requests).toEqual(['screen-1/0', 'screen-1/0', 'screen-1/0'])
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  )
})

test('a confirmation never answered is given up within the time the boundary keeps a reply, and the hold is read again', () => {
  const requests: Array<string> = []
  return Effect.runPromise(
    shownOver(
      suspendedFor(Infinity, requests),
      Effect.fnUntraced(function*(shown) {
        yield* reads(shown)
        yield* shown.send(confirm)
        const sending = yield* Effect.forkChild(shown.runAll)
        yield* TestClock.adjust('30 seconds')
        yield* Fiber.join(sending)
        expect(requests.length).toBe(30)
        expect((yield* shown.model)._tag).toBe('Reading')
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  )
})

test('a confirmation whose connection hangs is given up in the same time', () =>
  Effect.runPromise(
    shownOver(
      Holds.of({ ...suspendedFor(0, []), send: () => Effect.never }),
      Effect.fnUntraced(function*(shown) {
        yield* reads(shown)
        yield* shown.send(confirm)
        const sending = yield* Effect.forkChild(shown.runAll)
        yield* TestClock.adjust('30 seconds')
        yield* Fiber.join(sending)
        expect((yield* shown.model)._tag).toBe('Reading')
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  ))

test('a screen whose waiting reading is lost shows no old reading, and reads the hold again', () =>
  Effect.runPromise(
    shownOver(
      Holds.of({ ...suspendedFor(0, []), readAfter: () => Effect.fail(new Unavailable({ cause: null })) }),
      Effect.fnUntraced(function*(shown) {
        yield* reads(shown)
        expect((yield* shown.model)._tag).toBe('Held')
        yield* reads(shown)
        expect((yield* shown.model)._tag).toBe('Reading')
        yield* reads(shown)
        expect((yield* shown.model)._tag).toBe('Held')
      }),
    ),
  ))

// A newer server may refuse what a page left open sends. Sent again for half a minute, it would be refused each time.
test('a confirmation the server refuses is sent once, and stops the screen', () => {
  let sent = 0
  const refusing = HttpClient.make((request) =>
    Effect.sync(() => {
      sent++
      return HttpClientResponse.fromWeb(request, new Response('', { status: 400 }))
    })
  )
  return Effect.runPromise(Effect.gen(function*() {
    const client = yield* HttpApiClient.makeWith(api, { httpClient: refusing, baseUrl: 'http://server' })
    const confirming = screen.runCommand({ _tag: 'Confirm', hold: 'seat-12', requestId: 'screen-1/0' })
    const exit = yield* Effect.exit(Effect.provideService(confirming, Client, client))
    expect(exit).toMatchObject({ cause: { reasons: [{ _tag: 'Die', defect: { response: { status: 400 } } }] } })
    expect(sent).toBe(1)
  }))
})
