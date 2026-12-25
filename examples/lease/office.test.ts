/**
 * The office's boundary, in a world: a contract, its room and its lease change together or not at all. Then the contracts
 * the company had before its entities, loaded on the runtime.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import { SqlClient, SqlError } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { launch, type Runtime, Unavailable } from '@fgaudo/effect-tea-persistent'
import { rehearse, type World } from '@fgaudo/effect-tea-persistent/testing'
import { lease } from './lease.ts'
import { type Contract, createContracts, load, type Office, sign } from './office.ts'
import { room } from './room.ts'

const at = DateTime.makeUnsafe('2026-12-01T10:00:00Z')
const keep = 'forever' as const

const ann: Contract = { id: 'c-1', tenant: 'ann', room: 'r-7', code: '1234', endsAt: DateTime.add(at, { days: 30 }) }
const bob: Contract = { ...ann, id: 'c-2', tenant: 'bob' }

const contracts = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  return (yield* sql<{ id: string }>`SELECT id FROM contracts ORDER BY id`).map(({ id }) => id)
})

/** Runs a scenario in a world with a vacant room. Its boundary writes the application's rows in the world's database. */
const inWorld = <A, E>(scenario: (world: World, office: Office) => Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world) {
    const office: Office = {
      transaction: world.transaction,
      rooms: yield* world.handle(room, { keep }),
      leases: yield* world.handle(lease, { keep }),
    }
    yield* office.rooms.create('r-7', { flags: { letting: null }, requestId: 'add-r-7', sender: 'Office' })
    yield* Effect.andThen(createContracts, scenario(world, office)).pipe(
      Effect.provideService(SqlClient.SqlClient, world.sql),
    )
  })).pipe(Effect.orDie))

test('a contract is signed with its room and its lease', () =>
  inWorld(Effect.fnUntraced(function*(_, office) {
    yield* sign(office)(ann)
    expect(yield* contracts).toEqual(['c-1'])
    expect((yield* office.rooms.read('r-7'))?.projection).toEqual({ status: 'Let', lease: 'c-1' })
    expect((yield* office.leases.read('c-1'))?.projection).toMatchObject({ status: 'Active', lockIsCurrent: true })
  })))

test('a contract whose room is let already leaves no row and no lease', () =>
  inWorld(Effect.fnUntraced(function*(_, office) {
    yield* sign(office)(ann)
    expect(yield* Effect.flip(sign(office)(bob))).toMatchObject({ _tag: 'RoomNotLet', why: 'Rejected' })
    expect(yield* contracts).toEqual(['c-1'])
    expect(yield* office.leases.read('c-2')).toBeNull()
  })))

/** The transaction of a world, whose first commit is made and then fails with `error`, and the count of its runs. */
const losingFirst = <F extends Unavailable | SqlError.SqlError>(world: World, error: F) => {
  const count = { runs: 0 }
  // The first transaction commits, and its answer is lost.
  const transaction: Runtime['transaction'] = (effect) =>
    Effect.tap(world.transaction(effect), () => ++count.runs === 1 ? Effect.fail(error as Unavailable) : Effect.void)
  return { count, transaction }
}

const lost = new Unavailable({ cause: 'the answer was lost' })
const deadlock = new SqlError.SqlError({ reason: new SqlError.DeadlockError({ cause: 'two transactions' }) })

for (const error of [lost, deadlock]) {
  test(`a signing that failed for now with ${error._tag} is run again, and signs once`, () =>
    inWorld(Effect.fnUntraced(function*(world, office) {
      const { count, transaction } = losingFirst(world, error)
      yield* sign({ ...office, transaction })(ann)
      expect(count.runs).toBe(2)
      expect(yield* contracts).toEqual(['c-1'])
      expect((yield* office.rooms.read('r-7'))?.projection).toEqual({ status: 'Let', lease: 'c-1' })
    })))
}

test('a signing whose transaction does not end is given up after its time', () =>
  inWorld((_, office) =>
    Effect.gen(function*() {
      const signing = yield* Effect.forkChild(Effect.flip(sign({ ...office, transaction: () => Effect.never })(ann)))
      yield* TestClock.adjust({ seconds: 5 })
      expect((yield* Fiber.join(signing))._tag).toBe('TimeoutError')
    }).pipe(Effect.provide(TestClock.layer()), Effect.orDie)))

test('a contract sent again for another room is refused, and lets no room', () =>
  inWorld(Effect.fnUntraced(function*(_, office) {
    yield* office.rooms.create('r-8', { flags: { letting: null }, requestId: 'add-r-8', sender: 'Office' })
    yield* sign(office)(ann)
    expect(yield* Effect.flip(sign(office)({ ...ann, room: 'r-8' })))
      .toMatchObject({ _tag: 'SignedForAnotherRoom', room: 'r-7' })
    expect((yield* office.rooms.read('r-8'))?.projection).toEqual({ status: 'Vacant', lease: null })
  })))

const add = Effect.fnUntraced(function*(id: string, room: string, days: number) {
  const sql = yield* SqlClient.SqlClient
  yield* sql`INSERT INTO contracts (id, tenant, room, code, ends_at)
    VALUES (${id}, 'ann', ${room}, '1234', ${DateTime.toEpochMillis(DateTime.add(at, { days }))})`
})

/** The office on the runtime, whose time the test moves. The rooms forget their replies at once. */
const onRuntime = Effect.gen(function*() {
  yield* TestClock.setTime(DateTime.toEpochMillis(at))
  yield* createContracts
  const runtime = yield* launch({ sweep: 'none' })
  const office: Office = {
    transaction: runtime.transaction,
    rooms: yield* runtime.deploy(room, { keep: { millis: 0 } }),
    leases: yield* runtime.deploy(lease, { keep: { millis: 0 } }),
  }
  return { runtime, office }
})

const services = Layer.merge(SqliteClient.layer({ filename: ':memory:' }), TestClock.layer())

// No reply of the room is kept by then, so nothing but the row tells the office that it signed before.
test('a contract sent again after its end does not let its room again', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { runtime, office } = yield* onRuntime
    yield* office.rooms.create('r-7', { flags: { letting: null }, requestId: 'add-r-7', sender: 'Office' })
    yield* sign(office)(ann)
    yield* TestClock.adjust({ days: 30 })
    yield* runtime.settled
    yield* sign(office)(ann)
    expect((yield* office.rooms.read('r-7'))?.projection).toEqual({ status: 'Vacant', lease: null })
  })).pipe(Effect.provide(services), Effect.orDie)))

test('a page of the loading whose commit was lost is run again, and one that finds a newer contract stops', () =>
  inWorld(Effect.fnUntraced(function*(world, office) {
    for (const id of ['r-1', 'r-2', 'r-3']) yield* add(`of-${id}`, id, 30)
    const { count, transaction } = losingFirst(world, lost)
    expect(yield* load({ ...office, transaction }, 2)).toBe(3)
    // Two pages, and the first of them twice.
    expect(count.runs).toBe(3)
    // The old application signed another contract for a room that is loaded: its lease would hold no room.
    yield* add('newer', 'r-1', 60)
    expect((yield* Effect.exit(load(office, 2)))._tag).toBe('Failure')
    expect(yield* office.leases.read('newer')).toBeNull()
  })))

test('the contracts of before are loaded, and one whose end has passed ends at once', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { runtime, office } = yield* onRuntime
    yield* add('old', 'r-1', -400)
    yield* add('now', 'r-1', 30)
    yield* add('past', 'r-2', -1)
    yield* add('next', 'r-3', 60)
    expect(yield* load(office, 2)).toBe(3)
    // Run again, as after a crash, it makes nothing twice.
    expect(yield* load(office, 2)).toBe(3)
    yield* runtime.settled
    // The room was given back under the old contract, so the old contract has no lease.
    expect(yield* office.leases.read('old')).toBeNull()
    expect((yield* office.leases.read('now'))?.projection).toMatchObject({ status: 'Active' })
    // Its end had passed, so its timer fired at once, and its room is vacant.
    expect((yield* office.leases.read('past'))?.projection).toMatchObject({ status: 'Ended', lockIsCurrent: true })
    expect((yield* office.rooms.read('r-2'))?.projection).toEqual({ status: 'Vacant', lease: null })
    // The timer of one that runs on fires at its time.
    yield* TestClock.adjust({ days: 30 })
    yield* runtime.settled
    expect((yield* office.rooms.read('r-1'))?.projection).toEqual({ status: 'Vacant', lease: null })
    expect((yield* office.rooms.read('r-3'))?.projection).toEqual({ status: 'Let', lease: 'next' })
  })).pipe(Effect.provide(services), Effect.orDie)))
