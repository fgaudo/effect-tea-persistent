/**
 * The booking's and the inventory's scenarios, rehearsed.
 *
 * `rehearse` runs one entity. In the booking's scenarios the test answers for the inventory, and in the
 * inventory's it sends as the bookings would. `rehearse.together` runs both, and the booking's runners with them.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import type { Address } from '@fgaudo/effect-tea-persistent'
import { reject } from '@fgaudo/effect-tea-persistent/program'
import { EntitySuspended, rehearse } from '@fgaudo/effect-tea-persistent/testing'
import { booking, type Sender } from './booking.ts'
import { inventory } from './inventory.ts'

const bookedAt = DateTime.makeUnsafe('2026-10-30T10:00:00Z')

const ada: Sender = { _tag: 'Customer', id: 'ada' }

const asked = { flags: { event: 'concert-1', seats: 2 }, sender: ada }

const start = { ...asked, at: bookedAt }

describe('booking', () => {
  test('a customer books for themselves, and another entity books nothing', () => {
    const { flags } = asked
    const from = { _tag: 'Caller', sender: ada } as const
    expect(booking.init(flags, { at: bookedAt, from })).toMatchObject({ booking: { customer: 'ada' } })
    expect(booking.init(flags, { at: bookedAt, from: { _tag: 'Entity', entity: { name: 'Other', id: 'o-1' } } })).toBe(reject)
  })

  test('a booking of no seats is never created', async () => {
    const exit = await Effect.runPromiseExit(
      rehearse(booking, { ...start, flags: { ...start.flags, seats: 0 } }, () => Effect.void),
    )
    expect(exit._tag).toBe('Failure')
  })

  test('held seats are confirmed', () =>
    Effect.runPromise(rehearse(
      booking,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.answer('hold', { _tag: 'SeatsHeld' })
        expect(yield* rehearsal.send({ _tag: 'ConfirmRequested' }, { sender: ada })).toEqual({ _tag: 'Accepted' })
        yield* rehearsal.answer('confirm', { _tag: 'SeatsConfirmed' })
        expect((yield* rehearsal.state)._tag).toBe('Confirmed')
      }),
    )))

  test('a booking the inventory rejects is cancelled', () =>
    Effect.runPromise(rehearse(
      booking,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.answer('hold', { _tag: 'SeatsUnavailable', reason: 'SoldOut' })
        expect(yield* rehearsal.projection).toMatchObject({ status: 'Cancelled', canConfirm: false })
        expect(yield* rehearsal.state).toMatchObject({ reason: 'SoldOut' })
      }),
    )))

  test('a cancellation during the hold releases the seats once held', () =>
    Effect.runPromise(rehearse(
      booking,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        expect(yield* rehearsal.send({ _tag: 'CancelRequested' }, { sender: ada })).toEqual({ _tag: 'Accepted' })
        expect((yield* rehearsal.projection).canCancel).toBe(false)
        yield* rehearsal.answer('hold', { _tag: 'SeatsHeld' })
        yield* rehearsal.answer('release', { _tag: 'SeatsReleased' })
        expect(yield* rehearsal.state).toMatchObject({ _tag: 'Cancelled', reason: 'ByCustomer' })
      }),
    )))

  test('seats held after the deadline are released', () =>
    Effect.runPromise(rehearse(
      booking,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.answer('hold', { _tag: 'SeatsHeld' })
        // With no clock, firing the timer at once stands for a deadline already past when the seats were held.
        yield* rehearsal.fire('deadline')
        expect(yield* rehearsal.send({ _tag: 'ConfirmRequested' }, { sender: ada })).toMatchObject({ _tag: 'Rejected' })
        yield* rehearsal.answer('release', { _tag: 'SeatsReleased' })
        expect(yield* rehearsal.state).toMatchObject({ _tag: 'Cancelled', reason: 'Expired' })
      }),
    )))

  test('a hold under way when the process dies sends the same request again', () =>
    Effect.runPromise(rehearse(
      booking,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        const before = yield* rehearsal.pending('hold')
        yield* rehearsal.restart
        // The idempotency key is the request id: the inventory answers from its stored reply.
        expect((yield* rehearsal.pending('hold')).idempotencyKey).toBe(before.idempotencyKey)
      }),
    )))

  test('only the customer confirms', () =>
    Effect.runPromise(rehearse(
      booking,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.answer('hold', { _tag: 'SeatsHeld' })
        expect(yield* rehearsal.send({ _tag: 'ConfirmRequested' }, { sender: { _tag: 'Customer', id: 'eve' } }))
          .toMatchObject({ _tag: 'Rejected' })
      }),
    )))
})

const organizer = { _tag: 'Organizer' } as const

const event = { flags: { capacity: 4 }, sender: organizer, at: bookedAt }

const first: Address = { name: 'Booking', id: 'booking-1' }

const second: Address = { name: 'Booking', id: 'booking-2' }

describe('inventory', () => {
  test('holds never exceed the capacity', () =>
    Effect.runPromise(rehearse(
      inventory,
      event,
      Effect.fnUntraced(function*(rehearsal) {
        expect(yield* rehearsal.sendFrom({ _tag: 'HoldRequested', seats: 3 }, first)).toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.sendFrom({ _tag: 'HoldRequested', seats: 2 }, second))
          .toEqual({ _tag: 'Rejected', reason: 'SoldOut' })
        expect(yield* rehearsal.sendFrom({ _tag: 'ReleaseRequested' }, first)).toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.sendFrom({ _tag: 'HoldRequested', seats: 2 }, second)).toEqual({ _tag: 'Accepted' })
        expect((yield* rehearsal.projection).available).toBe(2)
      }),
    )))

  test('a closed sale takes no hold, and confirms those it made', () =>
    Effect.runPromise(rehearse(
      inventory,
      event,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.sendFrom({ _tag: 'HoldRequested', seats: 2 }, first)
        expect(yield* rehearsal.send({ _tag: 'CloseRequested' }, { sender: { _tag: 'Organizer' } })).toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.sendFrom({ _tag: 'HoldRequested', seats: 1 }, second))
          .toEqual({ _tag: 'Rejected', reason: 'SalesClosed' })
        expect(yield* rehearsal.sendFrom({ _tag: 'ConfirmRequested' }, first)).toEqual({ _tag: 'Accepted' })
      }),
    )))

  test('a booking acts only on its own hold', () =>
    Effect.runPromise(rehearse(
      inventory,
      event,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.sendFrom({ _tag: 'HoldRequested', seats: 2 }, first)
        expect(yield* rehearsal.sendFrom({ _tag: 'HoldRequested', seats: 1 }, first)).toMatchObject({ _tag: 'Rejected' })
        expect(yield* rehearsal.sendFrom({ _tag: 'ReleaseRequested' }, second)).toMatchObject({ _tag: 'Rejected' })
        expect(yield* rehearsal.sendFrom({ _tag: 'HoldRequested', seats: 1 }, { name: 'Order', id: 'booking-2' }))
          .toMatchObject({ _tag: 'Rejected' })
      }),
    )))
})

// A defect suspends its entity, as in the runtime, and the act fails with the suspension and its reason.
const reasonOf = (exit: Exit.Exit<unknown>) => {
  const failed = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
  return failed instanceof EntitySuspended ? failed.cause : failed
}

describe('booking and inventory together', () => {
  test('held seats are confirmed, and sold', () =>
    Effect.runPromise(rehearse.together(
      bookedAt,
      Effect.fnUntraced(function*(world) {
        const seats = yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const ada1 = yield* world.create(booking, 'booking-1', asked)
        expect(yield* ada1.run('hold')).toBe('Delivered')
        expect((yield* seats.projection).available).toBe(2)
        expect(yield* ada1.send({ _tag: 'ConfirmRequested' }, { sender: ada })).toEqual({ _tag: 'Accepted' })
        yield* ada1.run('confirm')
        expect((yield* ada1.state)._tag).toBe('Confirmed')
        expect((yield* seats.state).sold).toEqual({ 'booking-1': 2 })
      }),
    )))

  test('a booking the inventory cannot seat is cancelled, and holds nothing', () =>
    Effect.runPromise(rehearse.together(
      bookedAt,
      Effect.fnUntraced(function*(world) {
        const seats = yield* world.create(inventory, 'concert-1', { flags: { capacity: 1 }, sender: organizer })
        const ada1 = yield* world.create(booking, 'booking-1', asked)
        yield* ada1.run('hold')
        expect(yield* ada1.state).toMatchObject({ _tag: 'Cancelled', reason: 'SoldOut' })
        expect((yield* seats.projection).available).toBe(1)
      }),
    )))

  test('a booking of an event with no inventory is cancelled', () =>
    Effect.runPromise(rehearse.together(
      bookedAt,
      Effect.fnUntraced(function*(world) {
        yield* world.deploy(inventory)
        const ada1 = yield* world.create(booking, 'booking-1', asked)
        yield* ada1.run('hold')
        expect(yield* ada1.state).toMatchObject({ _tag: 'Cancelled', reason: 'NoSuchEvent' })
      }),
    )))

  test('a cancellation during the hold gives the seats back to the inventory', () =>
    Effect.runPromise(rehearse.together(
      bookedAt,
      Effect.fnUntraced(function*(world) {
        const seats = yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const ada1 = yield* world.create(booking, 'booking-1', asked)
        yield* ada1.send({ _tag: 'CancelRequested' }, { sender: ada })
        yield* ada1.run('hold')
        expect((yield* seats.projection).available).toBe(2)
        yield* ada1.run('release')
        expect(yield* ada1.state).toMatchObject({ _tag: 'Cancelled', reason: 'ByCustomer' })
        expect((yield* seats.projection).available).toBe(4)
      }),
    )))

  // The inventory takes one hold per booking: a hold sent again were refused, had it no stored reply.
  test('a hold the process died on is sent again, and given its stored reply', () =>
    Effect.runPromise(rehearse.together(
      bookedAt,
      Effect.fnUntraced(function*(world) {
        const seats = yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const ada1 = yield* world.create(booking, 'booking-1', asked)
        yield* ada1.run('hold', { crash: true })
        expect((yield* ada1.state)._tag).toBe('Holding')
        expect(yield* ada1.run('hold')).toBe('Delivered')
        expect((yield* ada1.state)._tag).toBe('Held')
        expect((yield* seats.projection).available).toBe(2)
      }),
    )))

  // A test that answers for the inventory answers `SeatsConfirmed`, and passes: only the inventory rejects it.
  test('a booking that confirms seats it could not hold fails, where the inventory rejects the confirmation', async () => {
    const hopeful: typeof booking = {
      ...booking,
      update: (message, meta) => (state) =>
        message._tag === 'SeatsUnavailable' && state._tag === 'Holding'
          ? { _tag: 'Confirming', booking: state.booking }
          : booking.update(message, meta)(state),
    }
    const exit = await Effect.runPromiseExit(rehearse.together(
      bookedAt,
      Effect.fnUntraced(function*(world) {
        yield* world.create(inventory, 'concert-1', { flags: { capacity: 1 }, sender: organizer })
        const ada1 = yield* world.create(hopeful, 'booking-1', asked)
        yield* ada1.run('hold')
        yield* ada1.run('confirm')
      }),
    ))
    expect(reasonOf(exit)).toBe('the inventory did not accept the confirmation of its own hold')
  })
})
