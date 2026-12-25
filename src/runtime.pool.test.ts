/**
 * Transactions of the runtime of `runtime.ts` that overlap on a pool of PostgreSQL. Only a server holds them:
 * SQLite and PGlite run one transaction at a time. So each test runs where `POSTGRES_URL` names a server, and is
 * skipped elsewhere. A test holds one transaction at its commit by the probe. It reads `pg_locks` to know that
 * another transaction waits for a lock. It waits by `quietBeside(1)` to know that no other transaction is under way.
 */
import { expect, test } from 'bun:test'
import * as Context from 'effect/Context'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { booking } from './fixtures/booking.ts'
import { inventory } from './fixtures/inventory.ts'
import { first, type T, toy } from './machine.test_histories.ts'
import { type Address, operation, type Program, send, type Types } from './program.ts'
import { server } from './storage.test_databases.ts'
import { type Handle, launchProbed, type Point, type Probed, Replaced, Unavailable } from './runtime.ts'
import { first as note } from './runtime.test_note.ts'
import { clientOf, fixed, quiet, quietBeside, quietly } from './runtime.test_shared.ts'

const onServer = test.skipIf(server === undefined)

const run = <A>(body: Effect.Effect<A, unknown, SqlClient.SqlClient>) =>
  Effect.runPromise(body.pipe(Effect.provide([clientOf('pg'), TestClock.layer()]), quietly))

/** `effect` on a connection of the pool's own, outside the transaction of the fiber that runs it. */
const outside = <A>(sql: SqlClient.SqlClient, effect: Effect.Effect<A>) =>
  Effect.updateContext(effect, (services: Context.Context<never>) => Context.omit(sql.transactionService)(services))

const Waiting = Schema.Array(Schema.Struct({ waiting: Schema.Number }))

/** Ends once a transaction of the database waits for a lock another holds. */
const someoneWaits = (sql: SqlClient.SqlClient): Effect.Effect<void> =>
  outside(
    sql,
    Effect.gen(function*() {
      while (true) {
        const rows = yield* Effect.orDie(Effect.flatMap(
          // The server may run other tests on other databases, whose waits `pg_locks` shows too.
          sql`SELECT count(*)::int AS waiting FROM pg_locks JOIN pg_stat_activity USING (pid)
            WHERE NOT granted AND datname = current_database()`,
          Schema.decodeUnknownEffect(Waiting),
        ))
        if ((rows[0]?.waiting ?? 0) > 0) return
        yield* Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 5)))
      }
    }),
  )

/**
 * A probe that holds the first transaction of the entity `id` to reach `point` once armed, until `release` is done.
 * `held` is done once it holds it.
 */
const gate = (id: string, point: Point = 'BeforeCommit') => {
  const held = Deferred.makeUnsafe<void>()
  const release = Deferred.makeUnsafe<void>()
  const state = { armed: false }
  const probe: NonNullable<Probed['probe']> = (at, entity) =>
    Effect.suspend(() => {
      if (!state.armed || at !== point || entity.id !== id) return Effect.void
      state.armed = false
      return Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release))
    })
  return { held, release, state, probe }
}

/** A process with the toy deployed, whose runs wait for ever. */
const toyOn = (options: Probed) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed(options), Scope.Scope, scope)
    const deployed = runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' })
    const handle: Handle<T> = yield* Effect.provideService(deployed, Scope.Scope, scope)
    return { handle, die: Scope.close(scope, Exit.void) }
  })


// A reading that waits holds no connection while it waits, so more readings wait than the pool has connections, and
// a step still finds one.
onServer('readings that wait hold no connection of the pool, however many they are', () =>
  run(Effect.gen(function*() {
    const { handle, die } = yield* toyOn({})
    yield* handle.create('e', { requestId: 'creation' })
    yield* quiet
    const step = (yield* handle.read('e'))?.step ?? 0
    const waiting = yield* Effect.forEach(
      Array.from({ length: fixed * 3 }),
      () => Effect.forkChild(handle.readAfter('e', step)),
    )
    // `quiet` ends once no connection of the pool is used, which a reading that held one would never let it.
    yield* quiet
    expect(waiting.every((fiber) => fiber.pollUnsafe() === undefined)).toBe(true)
    yield* handle.send('e', { _tag: 'Stop', key: 'd', nonce: 'n1' }, { requestId: 'n1' })
    const read = yield* Effect.forEach(waiting, (fiber) => Fiber.join(fiber))
    expect(read.map((reading) => reading?.projection.applied)).toEqual(read.map(() => ['n1']))
    yield* die
  })))

// A launch takes alone the lock that every step shares. So it waits for a step under way of the older process, which
// commits, and the deploy of the newer process reads what that step stored. A step of another entity that begins
// while the launch waits takes its place behind it, and reads the number the launch raised.
onServer('a launch waits for a step under way of the older process, and a step begun meanwhile is refused', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const { held, release, state, probe } = gate('e')
    const older = yield* toyOn({ probe })
    yield* older.handle.create('e', { requestId: 'creation' })
    yield* older.handle.create('f', { requestId: 'creation' })
    yield* quiet
    state.armed = true
    const start = (id: string, nonce: string) =>
      older.handle.send(id, { _tag: 'Start', key: 'd', nonce }, { requestId: nonce })
    const one = yield* Effect.forkChild(start('e', 'n1'))
    yield* Deferred.await(held)
    const launching = yield* Effect.forkChild(toyOn({}))
    yield* someoneWaits(sql)
    expect(launching.pollUnsafe()).toBeUndefined()
    const two = yield* Effect.forkChild(Effect.flip(start('f', 'n2')))
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(one)).toEqual({ _tag: 'Accepted' })
    const newer = yield* Fiber.join(launching)
    const refused = yield* Fiber.join(two)
    expect(refused).toBeInstanceOf(Unavailable)
    expect(refused.cause).toBeInstanceOf(Replaced)
    yield* quiet
    expect((yield* newer.handle.read('e'))?.projection.applied).toEqual(['n1'])
    expect((yield* newer.handle.read('f'))?.projection.applied).toEqual([])
    yield* newer.die
    yield* older.die
  })))

onServer('a step of an entity waits for another step of the entity, and reads what that step wrote', () =>
  run(Effect.gen(function*() {
    const { held, release, state, probe } = gate('e')
    const { handle, die } = yield* toyOn({ probe })
    yield* handle.create('e', { requestId: 'creation' })
    yield* quiet
    state.armed = true
    const stop = (nonce: string) => handle.send('e', { _tag: 'Stop', key: 'd', nonce }, { requestId: nonce })
    const one = yield* Effect.forkChild(stop('n1'))
    yield* Deferred.await(held)
    const two = yield* Effect.forkChild(stop('n2'))
    // The second step waits for the entity's owner in the process, so it holds no connection and no lock shows it.
    yield* quietBeside(1)
    expect(two.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(one)).toEqual({ _tag: 'Accepted' })
    expect(yield* Fiber.join(two)).toEqual({ _tag: 'Accepted' })
    expect((yield* handle.read('e'))?.projection.applied).toEqual(['n1', 'n2'])
    yield* die
  })))

// A reader of the outbox on another connection sees no row of a step before the row of the step it follows.
onServer('the rows of one entity reach the outbox in the order of their steps', () =>
  run(Effect.scoped(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const { held, release, state, probe } = gate('n')
    const runtime = yield* launchProbed({ probe })
    const notes = yield* runtime.deploy(note, { keep: 'forever', outbox: true })
    yield* notes.create('n', { requestId: 'c' })
    state.armed = true
    const set = (value: string) => notes.send('n', { _tag: 'Set', value }, { requestId: value })
    const steps = Effect.map(
      sql<{ step: number }>`SELECT step::int AS step FROM effecttea_outbox ORDER BY step`,
      (rows) => rows.map(({ step }) => step),
    )
    const one = yield* Effect.forkChild(set('b'))
    yield* Deferred.await(held)
    const two = yield* Effect.forkChild(set('c'))
    yield* quietBeside(1)
    expect(yield* steps).toEqual([1])
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(one)
    yield* Fiber.join(two)
    expect(yield* steps).toEqual([1, 2, 3])
  }))))

// The server ends the session of a step at its commit, as an administrator or a restart of the server ends it. The
// tests of `runtime.unavailable.test.ts` hold the same without a server, on the errors that the driver is written.
onServer('a send whose session the server ends is given Unavailable, and its retry applies it once', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const armed = { now: false }
    const probe: NonNullable<Probed['probe']> = (point) =>
      Effect.gen(function*() {
        if (!armed.now || point !== 'BeforeCommit') return
        armed.now = false
        const [own] = yield* sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`
        yield* outside(sql, Effect.orDie(sql`SELECT pg_terminate_backend(${own!.pid})`))
      }).pipe(Effect.orDie)
    const { handle, die } = yield* toyOn({ probe })
    yield* handle.create('e', { requestId: 'creation' })
    yield* quiet
    const stop = handle.send('e', { _tag: 'Stop', key: 'd', nonce: 'n1' }, { requestId: 'n1' })
    armed.now = true
    expect(yield* Effect.flip(stop)).toBeInstanceOf(Unavailable)
    expect(yield* stop).toEqual({ _tag: 'Accepted' })
    expect((yield* handle.read('e'))?.projection.applied).toEqual(['n1'])
    yield* die
  })))

onServer('a creation waits for another creation of the entity, and finds the entity it made', () =>
  run(Effect.gen(function*() {
    const { held, release, state, probe } = gate('e')
    const { handle, die } = yield* toyOn({ probe })
    state.armed = true
    const one = yield* Effect.forkChild(handle.create('e', { requestId: 'c1' }))
    yield* Deferred.await(held)
    const two = yield* Effect.forkChild(handle.create('e', { requestId: 'c2' }))
    // The second creation waits for the entity's owner in the process, as a step does.
    yield* quietBeside(1)
    expect(two.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(one)).toEqual({ _tag: 'Created' })
    expect(yield* Fiber.join(two)).toEqual({ _tag: 'AlreadyExists' })
    yield* die
  })))

/** The statement that locks the row of `entity`, within the transaction of the fiber that runs it. */
const lockRow = (sql: SqlClient.SqlClient, entity: Address) =>
  Effect.orDie(Effect.asVoid(
    sql`SELECT 1 FROM effecttea_entities WHERE name = ${entity.name} AND id = ${entity.id} FOR UPDATE`,
  ))

const organizer = { _tag: 'Organizer' } as const

onServer('a hold whose transaction of the inventory a deadlock ends sends again at the retry, and is answered', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const retry = { millis: 100 }
    const gig: Address = { name: 'Inventory', id: 'gig' }
    const other: Address = { name: 'Inventory', id: 'other' }
    const armed = { now: false }
    const otherHeld = Deferred.makeUnsafe<void>()
    // The caller's step of `other` holds its row, and waits for the hold's step of `gig`, which waits for the row of
    // `other`. The step of `gig` waits first, so PostgreSQL's check of deadlocks ends it, and the other commits.
    const probe: NonNullable<Probed['probe']> = (point, entity) =>
      Effect.suspend(() => {
        if (!armed.now || point !== 'BeforeCommit') return Effect.void
        if (entity.id === other.id) {
          return Effect.gen(function*() {
            yield* Deferred.succeed(otherHeld, undefined)
            yield* someoneWaits(sql)
            yield* lockRow(sql, gig)
          })
        }
        if (entity.id !== gig.id) return Effect.void
        armed.now = false
        return Effect.andThen(Deferred.await(otherHeld), lockRow(sql, other))
      })
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed({ retry, probe }), Scope.Scope, scope)
    const deploy = <P extends Types>(program: Program<P>) =>
      Effect.provideService(runtime.deploy(program, { keep: 'forever' }), Scope.Scope, scope)
    const inventories = yield* deploy(inventory)
    const bookings = yield* deploy(booking)
    yield* inventories.create('gig', { flags: { capacity: 10 }, requestId: 'c-gig', sender: organizer })
    yield* inventories.create('other', { flags: { capacity: 10 }, requestId: 'c-other', sender: organizer })
    yield* quiet
    armed.now = true
    const closing = yield* Effect.forkChild(
      inventories.send('other', { _tag: 'CloseRequested' }, { requestId: 'close', sender: organizer }),
    )
    yield* Deferred.await(otherHeld)
    yield* bookings.create('b1', {
      flags: { customer: 'ann', event: 'gig', seats: 3 },
      requestId: 'c-b1',
      sender: { _tag: 'Customer', id: 'ann' },
    })
    expect(yield* Fiber.join(closing)).toEqual({ _tag: 'Accepted' })
    yield* quiet
    expect((yield* bookings.read('b1'))?.projection.status).toBe('Holding')
    expect((yield* inventories.read('gig'))?.projection.available).toBe(10)
    yield* TestClock.adjust(retry.millis)
    yield* quiet
    expect((yield* bookings.read('b1'))?.projection.status).toBe('Held')
    expect((yield* inventories.read('gig'))?.projection.available).toBe(7)
    yield* Scope.close(scope, Exit.void)
  })), 30_000)

type Hold = Readonly<{ event: string; seats: number }>

/**
 * The booking whose hold ends at once, and leaves a fiber that sends once `go` is done. So the step of the receiver and
 * the step that ends the hold are in no order. In one process, only such a fiber sends once the work of its run ends.
 */
const leaving = (go: Deferred.Deferred<void>): typeof booking => ({
  ...booking,
  operations: {
    ...booking.operations,
    Hold: operation((op: Hold) =>
      Effect.as(
        Effect.forkDetach(Effect.andThen(
          Deferred.await(go),
          send(inventory, op.event, { _tag: 'HoldRequested', seats: op.seats }, 'hold'),
        ), { startImmediately: true }),
        { _tag: 'SeatsUnavailable', reason: 'SalesClosed' } as const,
      )
    ),
  },
}) as unknown as typeof booking

const Left = Schema.Array(Schema.Struct({ remaining: Schema.Number }))

/** How many rows of `table` the booking `b1` asked for, which the sweep deletes once its work has ended. */
const leftBy = (sql: SqlClient.SqlClient, table: 'effecttea_replies' | 'effecttea_answers') =>
  Effect.orDie(Effect.flatMap(
    sql`SELECT count(*)::int AS remaining FROM ${sql(table)} WHERE sender_name = 'Booking' AND sender_id = 'b1'`,
    Schema.decodeUnknownEffect(Left),
  )).pipe(Effect.map((rows) => rows[0]?.remaining ?? 0))

/**
 * A fiber that the hold of `b1` left sends to the inventory `event`, while the step that ends the hold runs. The
 * receiver stores the reply, or for an inventory not stored the answer `NotFound`, and reads whether the asker's work
 * holds. The asker's step deletes the rows of the work it ends. Where `first` is the receiver, its step is held at
 * its commit while the asker's step runs, and the asker's step is held otherwise. Neither step waits for the other,
 * and each misses the other's write, so the row is left for the sweep of the receiver's program, which deletes it.
 */
const overlapping = (event: 'gig' | 'none', first: 'receiver' | 'asker') =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const go = Deferred.makeUnsafe<void>()
    const receiving = gate(event)
    const asking = gate('b1')
    const ending = Deferred.makeUnsafe<void>()
    let steps = 0
    // The second step of `b1` ends its hold. It begins once the receiver's step is held, where that one is first.
    const probe: NonNullable<Probed['probe']> = (point, entity) =>
      Effect.suspend(() => {
        if (entity.id !== 'b1') return receiving.probe(point, entity)
        if (point === 'BeforeCommit' && ++steps === 1) asking.state.armed = first === 'asker'
        else if (point === 'Recorded' && first === 'receiver') return Deferred.await(ending)
        else return asking.probe(point, entity)
        return Effect.void
      })
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed({ probe }), Scope.Scope, scope)
    const deploy = <P extends Types>(deployed: Program<P>) =>
      Effect.provideService(runtime.deploy(deployed, { keep: 'forever' }), Scope.Scope, scope)
    const inventories = yield* deploy(inventory)
    const bookings = yield* deploy(leaving(go))
    yield* inventories.create('gig', { flags: { capacity: 10 }, requestId: 'c-gig', sender: organizer })
    yield* quiet
    receiving.state.armed = first === 'receiver'
    yield* bookings.create('b1', {
      flags: { customer: 'ann', event, seats: 3 },
      requestId: 'c-b1',
      sender: { _tag: 'Customer', id: 'ann' },
    })
    if (first === 'receiver') {
      yield* Deferred.succeed(go, undefined)
      yield* Deferred.await(receiving.held)
      yield* Deferred.succeed(ending, undefined)
      yield* quietBeside(1)
      yield* Deferred.succeed(receiving.release, undefined)
    } else {
      yield* Deferred.await(asking.held)
      yield* Deferred.succeed(go, undefined)
      yield* quietBeside(1)
      yield* Deferred.succeed(asking.release, undefined)
    }
    yield* quiet
    const table = event === 'gig' ? 'effecttea_replies' : 'effecttea_answers'
    const status = (yield* bookings.read('b1'))?.projection.status
    const left = yield* leftBy(sql, table)
    // The row is stored under the receiver's name, so the receiver's `expire` deletes it, as the sweep of each
    // program deployed does.
    yield* inventories.expire
    const found = { status, left, after: yield* leftBy(sql, table) }
    yield* Scope.close(scope, Exit.void)
    return found
  }))

for (const event of ['gig', 'none'] as const) {
  const row = event === 'gig' ? 'reply' : 'answer NotFound'
  for (const first of ['receiver', 'asker'] as const) {
    const name = `the ${row} a receiver stores as the work that asked ends is left for the sweep, the ${first} held`
    onServer(name, async () => {
      expect(await overlapping(event, first)).toEqual({ status: 'Cancelled', left: 1, after: 0 })
    }, 30_000)
  }
}
