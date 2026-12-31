/**
 * The rental on the runtime, in one database with the application's table of customers. The boundary rents a bike
 * as a request handler would, and a retry of its request creates no second ride.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Queue from 'effect/Queue'
import type * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { check, type Handle, launch, type TypesOf } from '@fgaudo/effect-tea-persistent'
import { defect } from '@fgaudo/effect-tea-persistent/program'
import { bike } from './bike.ts'
import { createCustomers, rent, rentAndWait, rideOf } from './boundary.ts'
import { Mailer, ride, Routes } from './ride.ts'

const operator = { _tag: 'Operator' } as const

const mailer = Layer.succeed(Mailer, Mailer.of({ send: () => Effect.void }))

const routes = Layer.succeed(Routes, Routes.of({ minutes: () => Effect.succeed(7) }))

const services = Layer.mergeAll(mailer, routes)

const database = <A, E>(test: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(
    Effect.scoped(test).pipe(
      Effect.provide(SqliteClient.layer({ filename: ':memory:' })),
      Effect.orDie,
    ),
  )

/** The runtime, the rental's programs and a customer, Ann, in the application's table. */
const rental = Effect.gen(function*() {
  const runtime = yield* launch()
  const sql = yield* SqlClient.SqlClient
  // The application's table is written on the client the runtime was launched with, in the same database.
  yield* createCustomers
  yield* sql`INSERT INTO customers (id, email) VALUES ('ann', 'ann@example.com')`
  const bikes = yield* runtime.deploy(bike, { keep: 'forever' })
  const rides = yield* Effect.provide(runtime.deploy(ride, { keep: 'forever' }), services)
  yield* bikes.create('bike-7', { flags: { centsPerMinute: 20 }, requestId: 'add-bike-7', sender: operator })
  return { runtime, bikes, rides }
})

/** The rate the bike's page shows: the boundary reads it off the bike's projection. */
const rateShown = (bikes: Handle<TypesOf<typeof bike>>) =>
  Effect.flatMap(bikes.read('bike-7'), (shown) =>
    shown === null ? Effect.die('bike-7 was never added') : Effect.succeed(shown.projection.centsPerMinute))

test('a rent sent twice creates one ride, which unlocks the bike', () =>
  database(Effect.gen(function*() {
    const { runtime, bikes, rides } = yield* rental
    const request = { customer: 'ann', bike: 'bike-7', centsPerMinute: yield* rateShown(bikes), requestId: 'r-1' }
    // The customer's app sent the request again, since it never received the first answer.
    const first = yield* rent(rides)(request)
    const again = yield* rent(rides)(request)
    expect(again).toEqual(first)
    yield* runtime.settled
    expect(yield* rides.query({ limit: 10 })).toHaveLength(1)
    expect(first._tag === 'Rented' ? (yield* rides.read(first.ride))?.projection : null).toMatchObject({ status: 'Riding' })
    expect((yield* bikes.read('bike-7'))?.projection).toMatchObject({ status: 'Ridden' })
  })))

// What the boundary must not do: an id drawn at each try is a second ride on a retry.
test('a ride id drawn anew at each try creates a second ride, which the bike refuses', () =>
  database(Effect.gen(function*() {
    const { runtime, rides } = yield* rental
    const flags = { email: 'ann@example.com', bike: 'bike-7', centsPerMinute: 20 }
    const sender = { _tag: 'Customer', id: 'ann' } as const
    for (const id of ['drawn-1', 'drawn-2']) {
      expect(yield* rides.create(id, { flags, requestId: 'r-1', sender })).toEqual({ _tag: 'Created' })
    }
    yield* runtime.settled
    expect(yield* rides.query({ limit: 10 })).toHaveLength(2)
    expect((yield* rides.read('drawn-2'))?.projection).toMatchObject({ status: 'Refused', refusal: 'InUse' })
  })))

test('a rate changed after the customer was shown it refuses the ride', () =>
  database(Effect.gen(function*() {
    const { runtime, bikes, rides } = yield* rental
    const shown = yield* rateShown(bikes)
    yield* bikes.send('bike-7', { _tag: 'RateSet', centsPerMinute: 25 }, { requestId: 'rate-1', sender: operator })
    const rented = yield* rent(rides)({
      customer: 'ann',
      bike: 'bike-7',
      centsPerMinute: shown,
      requestId: 'r-1',
    })
    yield* runtime.settled
    expect(rented._tag === 'Rented' ? (yield* rides.read(rented.ride))?.projection : null).toMatchObject({
      status: 'Refused',
      refusal: 'RateChanged',
    })
    expect((yield* bikes.read('bike-7'))?.projection).toMatchObject({ status: 'Docked', centsPerMinute: 25 })
  })))

test('a customer the application does not know rents nothing', () =>
  database(Effect.gen(function*() {
    const { rides } = yield* rental
    expect(yield* rent(rides)({ customer: 'bob', bike: 'bike-7', centsPerMinute: 20, requestId: 'r-1' }))
      .toEqual({ _tag: 'NoSuchCustomer' })
    expect(yield* rides.query({ limit: 10 })).toHaveLength(0)
  })))

test('a customer who waits is told in one call whether the bike unlocked', () =>
  database(Effect.gen(function*() {
    const { rides } = yield* rental
    const request = { customer: 'ann', bike: 'bike-7', centsPerMinute: 20, requestId: 'r-1' }
    const wait = rentAndWait(rides, '10 seconds')
    expect(yield* wait(request)).toEqual({ _tag: 'Unlocked', ride: rideOf(request) })
    const second = { ...request, requestId: 'r-2' }
    expect(yield* wait(second)).toEqual({ _tag: 'Refused', ride: rideOf(second), reason: 'InUse' })
    expect(yield* wait({ ...request, customer: 'bob' })).toEqual({ _tag: 'NoSuchCustomer' })
  })))

// The ride's flags check the rate as the bike's schema does, so a rate no bike holds stores nothing.
test('a rent at a rate no bike can hold dies at the boundary, and creates no ride', () =>
  database(Effect.gen(function*() {
    const { rides } = yield* rental
    const exit = yield* Effect.exit(
      rent(rides)({ customer: 'ann', bike: 'bike-7', centsPerMinute: 0, requestId: 'r-1' }),
    )
    expect(exit._tag).toBe('Failure')
    expect(yield* rides.query({ limit: 10 })).toHaveLength(0)
  })))

// A droppable operation is cut by the step that drops it or changes it: the runtime interrupts its fiber.
test('a route under way is interrupted when another station is named, and when the ride ends', () =>
  database(Effect.gen(function*() {
    const ann = { _tag: 'Customer', id: 'ann' } as const
    const started = yield* Queue.unbounded<string>()
    const cut = yield* Queue.unbounded<string>()
    // The service never answers, so only an interruption ends a look-up.
    const slow = Layer.succeed(
      Routes,
      Routes.of({
        minutes: ({ station }) =>
          Queue.offer(started, station).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Queue.offer(cut, station)),
          ),
      }),
    )
    const runtime = yield* launch()
    const bikes = yield* runtime.deploy(bike, { keep: 'forever' })
    const rides = yield* Effect.provide(runtime.deploy(ride, { keep: 'forever' }), Layer.merge(mailer, slow))
    yield* bikes.create('bike-7', { flags: { centsPerMinute: 20 }, requestId: 'add-bike-7', sender: operator })
    const flags = { email: 'ann@example.com', bike: 'bike-7', centsPerMinute: 20 }
    yield* rides.create('ride-1', { flags, requestId: 'r-1', sender: ann })
    yield* runtime.settled
    const heading = (station: string) =>
      rides.send('ride-1', { _tag: 'DestinationSet', station }, { requestId: station, sender: ann })
    yield* heading('station-3')
    expect(yield* Queue.take(started)).toBe('station-3')
    yield* heading('station-4')
    expect(yield* Queue.take(cut)).toBe('station-3')
    expect(yield* Queue.take(started)).toBe('station-4')
    yield* rides.send('ride-1', { _tag: 'EndRequested' }, { requestId: 'end-1', sender: ann })
    expect(yield* Queue.take(cut)).toBe('station-4')
    yield* runtime.settled
    expect((yield* rides.read('ride-1'))?.projection).toMatchObject({ status: 'Ended', destination: null })
  })))

// The ride as one would write it at first: a start email is thought sent while the ride runs, so its completion after
// the ride's end is a defect, and suspends the ride.
const hasty: typeof ride = {
  ...ride,
  update: (message, meta) => (state) =>
    message._tag === 'StartEmailed' && state._tag !== 'Riding'
      ? defect('a start email was sent after the ride')
      : ride.update(message, meta)(state),
}

test('a ride the first version suspends is inspected, and resumed by the fix', () =>
  database(Effect.gen(function*() {
    const ann = { _tag: 'Customer', id: 'ann' } as const
    const request = { customer: 'ann', bike: 'bike-7', centsPerMinute: 20, requestId: 'r-1' }
    const end = { _tag: 'EndRequested' } as const
    const id = rideOf(request)

    // The first process runs the hasty ride, and its mail server answers only once the ride has ended.
    yield* Effect.scoped(Effect.gen(function*() {
      const mailing = yield* Deferred.make<void>()
      const sent = yield* Deferred.make<void>()
      const slow = Layer.succeed(
        Mailer,
        Mailer.of({ send: () => Effect.andThen(Deferred.succeed(mailing, undefined), Deferred.await(sent)) }),
      )
      const runtime = yield* launch()
      const sql = yield* SqlClient.SqlClient
      yield* createCustomers
      yield* sql`INSERT INTO customers (id, email) VALUES ('ann', 'ann@example.com')`
      const bikes = yield* runtime.deploy(bike, { keep: 'forever' })
      const rides = yield* Effect.provide(runtime.deploy(hasty, { keep: 'forever' }), Layer.merge(slow, routes))
      yield* bikes.create('bike-7', { flags: { centsPerMinute: 20 }, requestId: 'add-bike-7', sender: operator })
      yield* rent(rides)(request)
      yield* Deferred.await(mailing)
      // The customer ends the ride while its email is under way, and the bike docks it.
      expect(yield* rides.send(id, end, { requestId: 'end-1', sender: ann })).toEqual({ _tag: 'Accepted' })
      yield* Effect.repeat(rides.read(id), { until: (shown) => shown?.projection.status === 'Ended' })
      // The email's completion arrives after the end, and the step dies on it.
      yield* Deferred.succeed(sent, undefined)
      yield* runtime.settled
      const [suspension] = yield* rides.suspended
      expect(suspension).toMatchObject({ id, on: { _tag: 'Message' } })
      expect(suspension?.cause).toContain('a start email was sent after the ride')
      // A request with a stored reply is answered by it, and a new one has no reply yet.
      expect(yield* rides.send(id, end, { requestId: 'end-1', sender: ann })).toEqual({ _tag: 'Accepted' })
      const cancel = { _tag: 'CancelRequested' } as const
      expect(yield* rides.send(id, cancel, { requestId: 'cancel-1', sender: ann })).toEqual({ _tag: 'Suspended' })
      // What the operator reads to decide: the state before the message, and the message next.
      const inspected = yield* rides.inspect(id)
      expect(inspected?.state).toMatchObject({ _tag: 'Ended', email: 'Sending' })
      expect(inspected?.mailbox).toMatchObject([{ _tag: 'Internal', message: { _tag: 'StartEmailed' } }])
      // The fix is checked against the stored rides before its deploy, while this process still holds the database.
      // A resume by the fix gets past the ride's activation, and the completion it died on is handled after the check.
      expect(yield* check(ride, { limit: 10 })).toEqual({
        active: { checked: 0, failing: 0, failed: [] },
        suspended: { checked: 1, failing: 0, failed: [] },
      })
    }))

    // The fix is a deploy, by a new process on the same database: the ride stays suspended through it.
    yield* Effect.scoped(Effect.gen(function*() {
      const runtime = yield* launch()
      const bikes = yield* runtime.deploy(bike, { keep: 'forever' })
      const rides = yield* Effect.provide(runtime.deploy(ride, { keep: 'forever' }), services)
      expect((yield* rides.suspended).map((suspension) => suspension.id)).toEqual([id])
      expect(yield* rides.resume(id)).toEqual({ _tag: 'Resumed' })
      yield* runtime.settled
      // The fix handles the email's completion, and the ride records that its email was sent.
      expect(yield* rides.inspect(id)).toMatchObject({ state: { _tag: 'Ended', email: 'Sent' }, suspension: null })
      expect((yield* bikes.read('bike-7'))?.projection).toMatchObject({ status: 'Docked', rides: 1 })
      // The customer's retry is answered from the stored reply, and ends nothing twice.
      expect(yield* rides.send(id, end, { requestId: 'end-1', sender: ann })).toEqual({ _tag: 'Accepted' })
    }))
  })))

// A version of the bike whose `work` dies on every state, so a bike stored before it is suspended as it is activated.
const careless: typeof bike = { ...bike, work: () => defect('a bike has no such work') }

test('a bike suspended holds up the ride that waits to unlock it, until the bike is resumed', () =>
  database(Effect.gen(function*() {
    const sender = { _tag: 'Customer', id: 'ann' } as const
    const flags = { email: 'ann@example.com', bike: 'bike-7', centsPerMinute: 20 }
    const request = { customer: 'ann', bike: 'bike-7', centsPerMinute: 20, requestId: 'r-2' }
    yield* Effect.scoped(Effect.gen(function*() {
      const bikes = yield* (yield* launch()).deploy(bike, { keep: 'forever' })
      yield* bikes.create('bike-7', { flags: { centsPerMinute: 20 }, requestId: 'add-bike-7', sender: operator })
    }))

    yield* Effect.scoped(Effect.gen(function*() {
      // A transaction that failed in the database is tried again after a second, not after 50 ms.
      const runtime = yield* launch({ retry: { millis: 1_000 } })
      const bikes = yield* runtime.deploy(careless, { keep: 'forever' })
      const rides = yield* Effect.provide(runtime.deploy(ride, { keep: 'forever' }), services)
      yield* rides.create('ride-1', { flags, requestId: 'r-1', sender })
      const [held] = yield* Effect.repeat(bikes.suspended, { until: (listed) => listed.length > 0 })
      expect(held).toMatchObject({ id: 'bike-7', on: { _tag: 'Activation' } })
      // The ride is not suspended: its unlock waits for the bike, under the name it sent its request with.
      expect(held?.waiting).toMatchObject([{ entity: { name: 'Ride', id: 'ride-1' }, key: { name: 'unlock' }, name: 'unlock' }])
      expect(yield* rides.suspended).toEqual([])
      expect((yield* rides.read('ride-1'))?.projection).toMatchObject({ status: 'Unlocking' })
      // A customer who waits is answered in time, though the bike answers nobody.
      yield* createCustomers
      const sql = yield* SqlClient.SqlClient
      yield* sql`INSERT INTO customers (id, email) VALUES ('ann', 'ann@example.com')`
      expect(yield* rentAndWait(rides, '50 millis')(request)).toEqual({ _tag: 'StillUnlocking', ride: rideOf(request) })
    }))

    yield* Effect.scoped(Effect.gen(function*() {
      const runtime = yield* launch()
      const bikes = yield* runtime.deploy(bike, { keep: 'forever' })
      const rides = yield* Effect.provide(runtime.deploy(ride, { keep: 'forever' }), services)
      expect(yield* bikes.resume('bike-7')).toEqual({ _tag: 'Resumed' })
      yield* runtime.settled
      const ended = [yield* rides.read('ride-1'), yield* rides.read(rideOf(request))].map((read) => read?.projection.status)
      // The two rides waited for one bike, which took the one that asked first since its resumption.
      expect(ended.sort()).toEqual(['Refused', 'Riding'])
    }))
  })))

test('an operator sweeps at an hour of their own, where the runtime does not', () =>
  Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const runtime = yield* launch({ sweep: 'none' })
      const bikes = yield* runtime.deploy(bike, { keep: { millis: 60_000 } })
      yield* bikes.create('bike-7', { flags: { centsPerMinute: 20 }, requestId: 'add-bike-7', sender: operator })
      const kept = { requestId: 'rate-1', sender: operator }
      yield* bikes.send('bike-7', { _tag: 'RateSet', centsPerMinute: 25 }, kept)
      yield* TestClock.adjust({ hours: 1 })
      expect(yield* bikes.sweep).toBe(1)
      expect(yield* bikes.sweep).toBe(0)
    })).pipe(Effect.provide([SqliteClient.layer({ filename: ':memory:' }), TestClock.layer()])),
  ))
