/**
 * The cart's scenarios, rehearsed: the work of each line is under a key with a parameter, its article.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import { rehearse } from '@fgaudo/effect-tea-persistent/testing'
import { cart, Stock } from './cart.ts'

const start = { at: DateTime.makeUnsafe('2026-11-05T10:00:00Z') }

describe('cart', () => {
  test('a line reserves its stock, and is sold at checkout', () =>
    Effect.runPromise(rehearse(
      cart,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 2 })
        const reserve = yield* rehearsal.pending('reserve', 'mug')
        expect(reserve.work).toEqual({ _tag: 'Reserve', sku: 'mug', quantity: 2 })
        yield* rehearsal.answer(reserve, { _tag: 'StockReserved', sku: 'mug', reservation: 'r-1' })
        expect(yield* rehearsal.send({ _tag: 'CheckoutRequested' })).toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.projection).toEqual({
          phase: 'CheckedOut',
          lines: [{ sku: 'mug', status: 'Sold', quantity: 2, canRemove: false }],
          canCheckout: false,
        })
      }),
    )))

  test('two lines reserve at once, each under its article, and an answer moves its own line alone', () =>
    Effect.runPromise(rehearse(
      cart,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 1 })
        yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'pen', quantity: 3 })
        yield* rehearsal.answer('reserve', 'pen', { _tag: 'StockReserved', sku: 'pen', reservation: 'r-2' })
        const { lines } = yield* rehearsal.state
        expect([lines['mug']?._tag, lines['pen']?._tag]).toEqual(['Reserving', 'Reserved'])
        // The mug's reservation is still under way, under the same key.
        expect((yield* rehearsal.pending('reserve', 'mug')).work).toMatchObject({ sku: 'mug' })
      }),
    )))

  test('a line checked out while it reserves is sold when its reservation is made', () =>
    Effect.runPromise(rehearse(
      cart,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 1 })
        const reserve = yield* rehearsal.pending('reserve', 'mug')
        yield* rehearsal.send({ _tag: 'CheckoutRequested' })
        // The reservation under way is the same work: the checkout did not start it anew.
        expect((yield* rehearsal.pending('reserve', 'mug')).idempotencyKey).toBe(reserve.idempotencyKey)
        yield* rehearsal.answer(reserve, { _tag: 'StockReserved', sku: 'mug', reservation: 'r-1' })
        expect((yield* rehearsal.state).lines['mug']).toMatchObject({ _tag: 'Sold', reservation: 'r-1' })
      }),
    )))

  test('a reserved line releases its stock before it leaves the cart', () =>
    Effect.runPromise(rehearse(
      cart,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 1 })
        // A line reserving its stock cannot be removed: only the reservation's answer leaves that state.
        expect(yield* rehearsal.send({ _tag: 'RemoveRequested', sku: 'mug' })).toMatchObject({ _tag: 'Rejected' })
        yield* rehearsal.answer('reserve', 'mug', { _tag: 'StockReserved', sku: 'mug', reservation: 'r-1' })
        yield* rehearsal.send({ _tag: 'RemoveRequested', sku: 'mug' })
        expect((yield* rehearsal.state).lines['mug']?._tag).toBe('Releasing')
        yield* rehearsal.answer('release', 'mug', { _tag: 'StockReleased', sku: 'mug' })
        expect((yield* rehearsal.state).lines).toEqual({})
      }),
    )))

  test('a line removed and added again reserves anew, under another idempotency key', () =>
    Effect.runPromise(rehearse(
      cart,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 1 })
        const first = yield* rehearsal.pending('reserve', 'mug')
        yield* rehearsal.answer(first, { _tag: 'StockRefused', sku: 'mug' })
        // A line whose stock was refused holds no work, so it leaves the cart at once.
        expect(yield* rehearsal.send({ _tag: 'RemoveRequested', sku: 'mug' })).toEqual({ _tag: 'Accepted' })
        yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 1 })
        expect((yield* rehearsal.pending('reserve', 'mug')).idempotencyKey).not.toBe(first.idempotencyKey)
      }),
    )))

  // A world runs a runner, which a rehearsal of one program only answers for.
  test("the runners answer with their line's article, a refusal of the stock too", () =>
    Effect.runPromise(rehearse.together(
      start.at,
      Effect.fnUntraced(function*(world) {
        const basket = yield* world.create(cart, 'cart-1')
        yield* basket.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 1 })
        yield* basket.send({ _tag: 'ItemAdded', sku: 'pen', quantity: 9 })
        // The idempotency key holds the key's name and its parameter, so two lines never share one.
        expect<string | null>((yield* basket.pending('reserve', 'pen')).idempotencyKey)
          .toBe('["Cart","cart-1",["reserve","pen"],2,"in-rehearsal"]')
        yield* basket.run('reserve', 'mug')
        yield* basket.run('reserve', 'pen')
        const { lines } = yield* basket.state
        expect(lines['mug']).toEqual({ _tag: 'Reserved', quantity: 1, reservation: 'held-mug' })
        expect(lines['pen']?._tag).toBe('Unavailable')
        yield* basket.send({ _tag: 'RemoveRequested', sku: 'mug' })
        yield* basket.run('release', 'mug')
        expect(Object.keys((yield* basket.state).lines)).toEqual(['pen'])
      }),
    ).pipe(Effect.provide(Layer.mock(Stock, {
      // The stock holds no more than five units of an article.
      reserve: ({ sku, quantity }) => quantity > 5 ? Effect.fail('OutOfStock' as const) : Effect.succeed(`held-${sku}`),
      release: () => Effect.void,
    })))))

  test('a line that is not in the cart rejects what it is sent, and nothing is added after checkout', () =>
    Effect.runPromise(rehearse(
      cart,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        expect(yield* rehearsal.send({ _tag: 'RemoveRequested', sku: 'mug' })).toMatchObject({ _tag: 'Rejected' })
        yield* rehearsal.send({ _tag: 'CheckoutRequested' })
        expect(yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 1 })).toMatchObject({ _tag: 'Rejected' })
      }),
    )))

  // A line of no unit would reserve nothing: the message's schema refuses it, and the cart takes no step.
  test('an article added with no unit, or a negative one, is refused, and adds no line', () =>
    Effect.runPromise(rehearse(
      cart,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        for (const quantity of [0, -1]) {
          const exit = yield* Effect.exit(rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity }))
          // Refused as the message is sent, and not later by the work of a line made of it.
          const refusal = Exit.isFailure(exit) ? Cause.pretty(exit.cause) : 'accepted'
          expect(refusal).toContain('the inbound message does not encode: Expected a value greater than 0')
          expect((yield* rehearsal.state).lines).toEqual({})
        }
        // The refusal left the cart as it was: the same article with a unit is a line.
        expect(yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 1 })).toEqual({ _tag: 'Accepted' })
        expect((yield* rehearsal.state).lines['mug']?._tag).toBe('Reserving')
      }),
    )))
})
