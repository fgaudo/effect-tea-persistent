/**
 * The office's boundary, in a world: a contract, its room and its lease change together or not at all, and the lease then
 * runs. Then the contracts the company had before its entities, loaded on the runtime.
 */
import { PgliteClient } from '@effect/sql-pglite'
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import { SqlClient, SqlError } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { launch, type Runtime, Unavailable } from '@fgaudo/effect-tea-persistent'
import { rehearse, type World } from '@fgaudo/effect-tea-persistent/testing'
import { lease } from './lease.ts'
import { addRooms, type Contract, createContracts, load, type Office, runningContracts, sign, signBoth } from './office.ts'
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

test('the lease that a signing created tells the lock each code, and gives the room back at its end', () =>
  inWorld(Effect.fnUntraced(function*(world, office) {
    yield* sign(office)(ann)
    const lease1 = yield* world.member(lease, 'c-1')
    const room7 = yield* world.member(room, 'r-7')
    yield* lease1.send({ _tag: 'CodeChanged', code: '5678' }, { sender: { _tag: 'Tenant', id: 'ann' } })
    expect(yield* lease1.run('lock')).toBe('Delivered')
    expect(yield* room7.state).toEqual({ _tag: 'Let', lease: 'c-1', code: '5678' })
    expect((yield* runningContracts).map(({ id }) => id)).toEqual(['c-1'])
    yield* lease1.fire('end')
    expect(yield* runningContracts).toEqual([])
    yield* lease1.run('lock')
    expect(yield* room7.state).toEqual({ _tag: 'Vacant' })
  })))

test('two contracts are signed together, or neither is', () =>
  inWorld(Effect.fnUntraced(function*(_, office) {
    yield* addRooms(office, Effect.void)(['r-8', 'r-9'])
    // The first room is vacant, and the second is let: the tenant takes neither.
    yield* sign(office)(ann)
    const carl: Contract = { ...ann, id: 'c-3', tenant: 'carl', room: 'r-8' }
    const failed = yield* Effect.flip(signBoth(office)(carl, { ...carl, id: 'c-4', room: 'r-7' }))
    expect(failed).toMatchObject({ _tag: 'RoomNotLet', why: 'Rejected' })
    expect(yield* contracts).toEqual(['c-1'])
    expect((yield* office.rooms.read('r-8'))?.projection).toEqual({ status: 'Vacant', lease: null })
    yield* signBoth(office)(carl, { ...carl, id: 'c-4', room: 'r-9' })
    expect(yield* contracts).toEqual(['c-1', 'c-3', 'c-4'])
    expect((yield* office.rooms.read('r-9'))?.projection).toEqual({ status: 'Let', lease: 'c-4' })
  })))

test('a crash between the room and the lease leaves nothing of the contract, which is then signed', () =>
  inWorld(Effect.fnUntraced(function*(world, office) {
    // The signing stops where it would create the lease: its row is written by then, and its room is taken.
    const reached = yield* Deferred.make<void>()
    const create = () => Effect.andThen(Deferred.succeed(reached, undefined), Effect.never)
    const signing = yield* Effect.forkChild(sign({ ...office, leases: { ...office.leases, create } })(ann))
    yield* Deferred.await(reached)
    yield* world.restart
    expect((yield* Fiber.await(signing))._tag).toBe('Failure')
    expect(yield* contracts).toEqual([])
    expect((yield* office.rooms.read('r-7'))?.projection).toEqual({ status: 'Vacant', lease: null })
    yield* sign(office)(ann)
    expect(yield* contracts).toEqual(['c-1'])
  })))

test('the rooms of a floor are added together, and the list of rooms is cleared once they are stored', () =>
  inWorld(Effect.fnUntraced(function*(_, office) {
    const seen: Array<string | undefined> = []
    // A `readAfter` dies within a transaction, so this one runs after the commit.
    const listChanged = office.rooms.readAfter('r-8', 0).pipe(
      Effect.map((read) => void seen.push(read?.projection.status)),
      Effect.orDie,
    )
    yield* addRooms(office, listChanged)(['r-8', 'r-9'])
    expect(seen).toEqual(['Vacant'])
    // Another request made `r-11`, so no room of the second floor is stored, and the list stands.
    yield* office.rooms.create('r-11', { flags: { letting: null }, requestId: 'by-hand', sender: 'Office' })
    expect(yield* Effect.flip(addRooms(office, listChanged)(['r-10', 'r-11']))).toMatchObject({ why: 'AlreadyExists' })
    expect(yield* office.rooms.read('r-10')).toBeNull()
    expect(seen).toEqual(['Vacant'])
  })))

/** The transaction of a world, whose commit of the run `lostAt` is made and then fails with `error`, and its runs. */
const losing = <F extends Unavailable | SqlError.SqlError>(world: World, error: F, lostAt = 1) => {
  const count = { runs: 0 }
  // The transaction commits, and its answer is lost.
  const transaction: Runtime['transaction'] = (effect) =>
    Effect.tap(world.transaction(effect), () => ++count.runs === lostAt ? Effect.fail(error as Unavailable) : Effect.void)
  return { count, transaction }
}

const lost = new Unavailable({ cause: 'the answer was lost' })
const deadlock = new SqlError.SqlError({ reason: new SqlError.DeadlockError({ cause: 'two transactions' }) })

for (const error of [lost, deadlock]) {
  test(`a signing that failed for now with ${error._tag} is run again, and signs once`, () =>
    inWorld(Effect.fnUntraced(function*(world, office) {
      const { count, transaction } = losing(world, error)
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

const sqlite = SqliteClient.layer({ filename: ':memory:' })
const services = Layer.merge(sqlite, TestClock.layer())

const databases: ReadonlyArray<readonly [string, Layer.Layer<SqlClient.SqlClient, SqlError.SqlError>]> = [
  ['SQLite', sqlite],
  ['PostgreSQL', PgliteClient.layer({})],
]
for (const [name, database] of databases) {
  test(`the contracts that run are read off the leases, on ${name}`, () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { runtime, office } = yield* onRuntime
      yield* addRooms(office, Effect.void)(['r-7', 'r-8', 'r-9'])
      yield* sign(office)(ann)
      yield* sign(office)({ ...bob, room: 'r-8', endsAt: DateTime.add(at, { days: 60 }) })
      // An entity of another program may have the id of a contract, and is no lease of it.
      const others = yield* runtime.deploy({ ...lease, name: 'Sublease' }, { keep: 'forever' })
      yield* others.create('c-1', { flags: { ...ann, endsAt: DateTime.add(at, { days: 90 }) }, requestId: 'c-1', sender: { _tag: 'Office' } })
      expect((yield* runningContracts).map(({ id }) => id)).toEqual(['c-1', 'c-2'])
      // The first lease ends by its timer, with no call of the office.
      yield* TestClock.adjust({ days: 30 })
      yield* runtime.settled
      expect(yield* contracts).toEqual(['c-1', 'c-2'])
      expect(yield* runningContracts).toEqual([{ id: 'c-2', tenant: 'bob', room: 'r-8' }])
      // Within a transaction the query finds what the transaction wrote.
      const carl: Contract = { ...bob, id: 'c-3', tenant: 'carl', room: 'r-9', endsAt: DateTime.add(at, { days: 90 }) }
      const seen = yield* office.transaction(Effect.andThen(sign(office)(carl), runningContracts))
      expect(seen.map(({ id }) => id)).toEqual(['c-2', 'c-3'])
    })).pipe(Effect.provide(Layer.merge(database, TestClock.layer())), Effect.orDie)), 60_000)
}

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

const newer = { contract: 'newer', why: 'AlreadyExists' }

test('a page of the loading whose commit was lost is run again, with the problem that it wrote', () =>
  inWorld(Effect.fnUntraced(function*(world, office) {
    // The office has added `r-7` already, so the first contract of the page finds its room there.
    yield* add('newer', 'r-7', 30)
    for (const id of ['r-8', 'r-9']) yield* add(`of-${id}`, id, 30)
    // The first page ends with its second transaction, since the one within that failed is not counted.
    const { count, transaction } = losing(world, lost, 2)
    expect(yield* load({ ...office, transaction }, 2)).toEqual({ read: 3, problems: [newer] })
    // Two pages, of two transactions each, and the first of them twice.
    expect(count.runs).toBe(6)
    expect((yield* office.rooms.read('r-9'))?.projection).toEqual({ status: 'Let', lease: 'of-r-9' })
  })))

test('a contract that cannot be loaded is a problem, and the rest of its page is loaded', () =>
  inWorld(Effect.fnUntraced(function*(_, office) {
    const sql = yield* SqlClient.SqlClient
    yield* add('of-r-1', 'r-1', 30)
    expect(yield* load(office, 2)).toEqual({ read: 1, problems: [] })
    // The old application was not stopped, and signed another contract for a room that is loaded.
    yield* add('newer', 'r-1', 60)
    yield* add('of-r-2', 'r-2', 30)
    expect(yield* load(office, 2)).toEqual({ read: 2, problems: [newer] })
    // Its lease was created before its room was refused, and is undone. The other contract of the page is loaded.
    expect(yield* office.leases.read('newer')).toBeNull()
    expect((yield* office.rooms.read('r-1'))?.projection).toEqual({ status: 'Let', lease: 'of-r-1' })
    expect((yield* office.rooms.read('r-2'))?.projection).toEqual({ status: 'Let', lease: 'of-r-2' })
    // A person withdraws the contract, and the next loading finds no problem.
    yield* sql`DELETE FROM contracts WHERE id = 'newer'`
    expect(yield* load(office, 2)).toEqual({ read: 2, problems: [] })
  })))

test('the contracts of before are loaded, and one whose end has passed ends at once', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { runtime, office } = yield* onRuntime
    yield* add('old', 'r-1', -400)
    yield* add('now', 'r-1', 30)
    yield* add('past', 'r-2', -1)
    yield* add('next', 'r-3', 60)
    expect(yield* load(office, 2)).toEqual({ read: 3, problems: [] })
    // Run again, as after a crash, it makes nothing twice.
    expect(yield* load(office, 2)).toEqual({ read: 3, problems: [] })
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
