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
import * as Fiber from 'effect/Fiber'
import { HttpServer } from 'effect/http'
import { HttpApiTest } from 'effect/http-api'
import * as Layer from 'effect/Layer'
import * as Opt from 'effect/Option'
import { TestClock } from 'effect/testing'
import { type TypesOf, Unavailable } from '@fgaudo/effect-tea-persistent'
import { type Member, rehearse } from '@fgaudo/effect-tea-persistent/testing'
import { api, keep } from './api.ts'
import { boundary, Holds } from './boundary.ts'
import { hold } from './hold.ts'
import { Client, type Command, type Message, type Model, screen, type State, update } from './screen.ts'

const flags = { hold: 'seat-12', session: 'screen-1' }
const held: State = { ...flags, sent: 0, seat: { _tag: 'Shown', status: 'Held' } }
const seats: ReadonlyArray<State['seat']> = [
  { _tag: 'Reading' },
  { _tag: 'Missing' },
  { _tag: 'Shown', status: 'Held' },
  { _tag: 'Shown', status: 'Confirmed' },
  { _tag: 'Shown', status: 'Released' },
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

test('the screen reads the hold under its id, but while a confirmation is under way', () => {
  for (const seat of seats) {
    const reads = screen.subscriptions({ ...held, seat }).includes('seat-12')
    expect(reads).toBe(seat._tag !== 'Confirming')
  }
})

test('the same reading again is the very same state, and a second confirmation bears another request id', () => {
  expect(update({ _tag: 'SeatRead', seat: { status: 'Held' } })(held)).toEqual({ state: held })
  const { commands } = applyAll(
    update,
    [{ _tag: 'ConfirmClicked' }, { _tag: 'ConfirmEnded' }, { _tag: 'SeatRead', seat: { status: 'Held' } }, {
      _tag: 'ConfirmClicked',
    }],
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
 * The screen reads the hold once. A rehearsal runs no subscription, so the test takes the first message of the
 * subscription itself, over the boundary, and the screen hears it.
 */
const reads = (shown: Shown) =>
  Channel.runHead(screen.listen('seat-12')).pipe(
    Effect.flatMap((message) => shown.hear((key) => key === 'seat-12', Opt.getOrThrow(message))),
  )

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
        expect(requests.length).toBe(31)
        expect((yield* shown.model)._tag).toBe('Reading')
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  )
})
