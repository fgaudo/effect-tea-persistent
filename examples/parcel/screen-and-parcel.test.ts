import { expect, test } from 'bun:test'
import * as Channel from 'effect/Channel'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import * as TestClock from 'effect/testing/TestClock'
import { type Rehearsal, rehearse as rehearseScreen } from '@fgaudo/effect-tea/testing'
import { rehearse, type World } from '@fgaudo/effect-tea-persistent/testing'
import * as Boundary from './boundary.ts'
import { parcel } from './parcel.ts'
import { type Message, type Model, ParcelClient, screen, Unreachable } from './screen.ts'
import { makeWorld } from './services.test_doubles.ts'

/** The customer's page and the parcel rehearsed together, through the boundary's own functions, with no HTTP. */

const at = DateTime.makeUnsafe('2026-12-22T10:00:00Z')
const flags = { id: 'p-1', weightInGrams: 1_000, address: '1 Old Road', depot: 'main' }

type Page = Rehearsal<unknown, Model, Message, unknown, never, ParcelClient>

/** The page is given the reading that stands, as its subscription gives it. */
const refresh = Effect.fnUntraced(function*(page: Page) {
  const reading = yield* Channel.runDrain(screen.listen({ _tag: 'Follow', parcel: 'p-1', after: null }))
  yield* page.hear(() => true, reading)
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

/** The server over the world's parcel. Its answers may be lost after it applied the request. */
const serverOf = Effect.fnUntraced(function*(world: World, connection: { answers: 'Come' | 'AreLost' }) {
  const parcels = yield* world.handle(parcel, { keep: 'forever' })
  const read = Boundary.follow(parcels, 0)
  const tell = Boundary.tell(parcels, 'Customer')
  return ParcelClient.of({
    follow: (id, after) => Effect.orDie(read(id, after ?? undefined)),
    tell: (id, request) =>
      Effect.orDie(tell(id, request)).pipe(
        Effect.flatMap((answer) =>
          connection.answers === 'Come' ? Effect.succeed(answer) : Effect.fail(new Unreachable())
        ),
      ),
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
        const p1 = yield* world.create(parcel, 'p-1', flags)
        yield* p1.run('price')
        const server = yield* serverOf(world, { answers: 'Come' })

        yield* page('first', Effect.fnUntraced(function*(first) {
          yield* refresh(first)
          expect(yield* shown(first)).toMatchObject({ address: '1 Old Road', price: '€ 10.10' })

          yield* page('second', Effect.fnUntraced(function*(second) {
            yield* refresh(second)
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

          yield* refresh(first)
          expect(yield* shown(first)).toMatchObject({ address: '22 New Road', price: 'No price yet', acceptance: null })
          yield* p1.run('price')
          yield* refresh(first)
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
  const connection: { answers: 'Come' | 'AreLost' } = { answers: 'AreLost' }
  return Effect.runPromise(
    rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const p1 = yield* world.create(parcel, 'p-1', flags)
        yield* p1.run('price')
        const server = yield* serverOf(world, connection)

        yield* page('first', Effect.fnUntraced(function*(first) {
          yield* refresh(first)
          yield* fill(first, 'acceptance', 'tok')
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
