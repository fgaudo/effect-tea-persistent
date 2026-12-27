import { expect, test } from 'bun:test'
import * as Channel from 'effect/Channel'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Equal from 'effect/Equal'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import * as TestClock from 'effect/testing/TestClock'
import type { StateOf } from '@fgaudo/effect-tea'
import { type Rehearsal, rehearse as rehearseScreen } from '@fgaudo/effect-tea/testing'
import { rehearse, type World } from '@fgaudo/effect-tea-persistent/testing'
import { patience } from './api.ts'
import * as Boundary from './boundary.ts'
import { parcel } from './parcel.ts'
import { type Message, type Model, ParcelClient, screen, Unreachable } from './screen.ts'
import type { Reading } from './schemas.ts'
import { makeWorld } from './services.test_doubles.ts'

/** The customer's page and the parcel rehearsed together, through the boundary's own functions, with no HTTP. */

const at = DateTime.makeUnsafe('2026-12-22T10:00:00Z')
const flags = { weightInGrams: 1_000, address: '1 Old Road', depot: 'main' }

type Page = Rehearsal<StateOf<typeof screen>, Model, Message, unknown, never, ParcelClient>

/** The page hears the end of the subscription its state asks for: the next reading, or that the connection was lost. */
const follow = Effect.fnUntraced(function*(page: Page) {
  for (const key of screen.subscriptions(yield* page.state)) {
    const message = yield* Channel.runDrain(screen.listen(key))
    yield* page.hear((asked) => Equal.equals(asked, key), message)
  }
})

const shown = (page: Page) =>
  Effect.map(page.model, (model) => model._tag === 'Parcel' ? model : Effect.die('the page shows no parcel'))

const fill = (page: Page, field: 'correction' | 'acceptance', value: string) =>
  page.send((model) =>
    model._tag === 'Parcel' && model[field] ? Option.some({ ...model[field].typed, value }) : Option.none())

const click = (page: Page, field: 'correction' | 'acceptance') =>
  page.send((model) => model._tag === 'Parcel' ? Option.fromNullishOr(model[field]?.send) : Option.none())

const clickSendAgain = (page: Page) =>
  page.send((model) => model._tag === 'Parcel' ? Option.fromNullishOr(model.sendAgain) : Option.none())

type Connection = { answers: 'Come' | 'AreLost' }

/** The server over the world's parcel. Its answers may be lost after it applied the request. */
const serverOf = Effect.fnUntraced(function*(world: World, connection: Connection) {
  const parcels = yield* world.handle(parcel, { keep: 'forever' })
  const read = Boundary.follow(parcels, 0)
  const tell = Boundary.tell(parcels, 'Customer')
  const overConnection = <A, E>(answering: Effect.Effect<A, E>) =>
    Effect.flatMap(Effect.orDie(answering), (answer) =>
      connection.answers === 'Come' ? Effect.succeed(answer) : Effect.fail(new Unreachable()))
  return ParcelClient.of({
    follow: (id, after) => overConnection(read(id, after ?? undefined)),
    tell: (id, request) => overConnection(tell(id, request)),
  })
})

const page = <R>(visit: string, play: (page: Page) => Effect.Effect<void, never, R>) =>
  rehearseScreen(screen, play, { flags: { parcel: 'p-1', visit } })

test('a price that changed in another tab is refused, and the page then accepts the new one', () => {
  const { services } = makeWorld()
  return Effect.runPromise(
    rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const p1 = yield* world.create(parcel, 'p-1', { flags, sender: 'Customer' })
        yield* p1.run('price')
        const server = yield* serverOf(world, { answers: 'Come' })

        yield* page('first', Effect.fnUntraced(function*(first) {
          yield* follow(first)
          expect(yield* shown(first)).toMatchObject({ address: '1 Old Road', price: '€ 10.10' })

          yield* page('second', Effect.fnUntraced(function*(second) {
            yield* follow(second)
            yield* fill(second, 'correction', ' 22 New Road ')
            yield* click(second, 'correction')
            yield* second.runAll
          }))

          yield* fill(first, 'acceptance', 'tok')
          yield* click(first, 'acceptance')
          yield* first.runAll
          expect(yield* shown(first)).toMatchObject({
            notice: 'The price has changed since you saw it. Look at the new one.',
          })

          yield* follow(first)
          expect(yield* shown(first)).toMatchObject({ address: '22 New Road', price: 'No price yet', acceptance: null })
          yield* p1.run('price')
          yield* follow(first)
          yield* click(first, 'acceptance')
          yield* first.runAll
          expect(yield* shown(first)).toMatchObject({ notice: '' })
        })).pipe(Effect.provideService(ParcelClient, server))

        expect((yield* p1.state)._tag).toBe('BuyingLabel')
      }),
    ).pipe(Effect.provide(services)),
  )
})

test('a click whose answer was lost is sent again, and applied once', () => {
  const { services } = makeWorld()
  const connection: Connection = { answers: 'Come' }
  return Effect.runPromise(
    rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const p1 = yield* world.create(parcel, 'p-1', { flags, sender: 'Customer' })
        yield* p1.run('price')
        const server = yield* serverOf(world, connection)

        yield* page('first', Effect.fnUntraced(function*(first) {
          yield* follow(first)
          yield* fill(first, 'acceptance', 'tok')
          connection.answers = 'AreLost'
          yield* click(first, 'acceptance')
          const sending = yield* Effect.forkChild(first.runAll)
          yield* TestClock.adjust({ seconds: 10 })
          yield* Fiber.join(sending)
          expect(yield* shown(first)).toMatchObject({ notice: 'No answer yet. It is safe to send it again.' })

          connection.answers = 'Come'
          yield* clickSendAgain(first)
          yield* first.runAll
          // Applied again it would be rejected: the parcel left the price behind at the first try.
          expect(yield* shown(first)).toMatchObject({ notice: '', sendAgain: null })
        })).pipe(Effect.provideService(ParcelClient, server))

        expect((yield* p1.state)._tag).toBe('BuyingLabel')
      }),
    ).pipe(Effect.provide([services, TestClock.layer()])),
  )
})

test('a page that lost its connection says so, and shows the reading that stands once it is back', () => {
  const { services } = makeWorld()
  const connection: Connection = { answers: 'Come' }
  return Effect.runPromise(
    rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const p1 = yield* world.create(parcel, 'p-1', { flags, sender: 'Customer' })
        const server = yield* serverOf(world, connection)
        yield* page('first', Effect.fnUntraced(function*(first) {
          yield* follow(first)
          expect(yield* shown(first)).toMatchObject({ connection: '', price: 'No price yet' })

          connection.answers = 'AreLost'
          yield* p1.run('price')
          yield* follow(first)
          expect(yield* shown(first)).toMatchObject({
            connection: 'No connection. What you see may be old.',
            price: 'No price yet',
          })

          // The page asks again until it is answered, and hears nothing meanwhile.
          const asking = yield* Effect.forkChild(follow(first))
          yield* TestClock.adjust({ minutes: 1 })
          connection.answers = 'Come'
          yield* TestClock.adjust({ seconds: 30 })
          yield* Fiber.join(asking)
          expect(yield* shown(first)).toMatchObject({ connection: '', price: '€ 10.10' })
        })).pipe(Effect.provideService(ParcelClient, server))
      }),
    ).pipe(Effect.provide([services, TestClock.layer()])),
  )
})

test('a page whose reading outlasts the patience is given the parcel it shows, and waits for the change', () => {
  const { services } = makeWorld()
  return Effect.runPromise(
    rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const p1 = yield* world.create(parcel, 'p-1', { flags, sender: 'Customer' })
        const read = Boundary.follow(yield* world.handle(parcel, { keep: 'forever' }), patience)
        const given: Array<Reading | null> = []
        const server = ParcelClient.of({
          ...(yield* serverOf(world, { answers: 'Come' })),
          follow: (id, after) =>
            Effect.tap(Effect.orDie(read(id, after ?? undefined)), (reading) => Effect.sync(() => given.push(reading))),
        })
        yield* page('first', Effect.fnUntraced(function*(first) {
          yield* follow(first)
          const before = yield* shown(first)
          const [standing] = given
          expect(standing).toMatchObject({ step: 1 })

          const waiting = yield* Effect.forkChild(follow(first))
          yield* TestClock.adjust({ seconds: 24 })
          expect(given).toHaveLength(1)
          yield* TestClock.adjust({ seconds: 1 })
          expect(given).toEqual([standing!, standing!])
          expect(yield* shown(first)).toEqual(before)
          expect(waiting.pollUnsafe()).toBeUndefined()

          yield* p1.run('price')
          yield* Fiber.join(waiting)
          expect(yield* shown(first)).toMatchObject({ connection: '', price: '€ 10.10' })
        })).pipe(Effect.provideService(ParcelClient, server))
      }),
    ).pipe(Effect.provide([services, TestClock.layer()])),
  )
})
