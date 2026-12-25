/** The `transaction` and the `sql` of a world, by which a scenario rehearses a boundary that commits rows with entities. */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import * as Scheduler from 'effect/Scheduler'
import * as Schema from 'effect/Schema'
import { SqlClient } from 'effect/sql'
import { index } from './index.program.ts'
import { noWork, program, reject, timer, type TypesOf } from './program.ts'
import { EntitySuspended, rehearse, type Watch, watched, type World as World_ } from './rehearse.ts'
import type { Handle, Runtime } from './runtime.ts'
import { desk, World } from './runtime.test_desk.ts'
import { first as note } from './runtime.test_note.ts'

const at = DateTime.makeUnsafe(0)
const keep = 'forever' as const

/** The application's table, in the database of the world. */
const orders = Effect.fnUntraced(function*({ sql }: World_) {
  yield* sql`CREATE TABLE orders (id TEXT PRIMARY KEY)`
  return {
    sql,
    add: (id: string) => sql`INSERT INTO orders (id) VALUES (${id})`,
    ids: Effect.map(sql<{ id: string }>`SELECT id FROM orders ORDER BY id`, (rows) => rows.map(({ id }) => id)),
  }
})

const acts: Array<string> = []
const world = { act: (what: string) => Effect.sync(() => void acts.push(what)) }

test('a scenario commits a row with an entity, and runs the work it started', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const { add, ids } = yield* orders(world_)
    const desks = yield* world_.handle(desk, { keep })
    const placed = (id: string, then: Effect.Effect<unknown, string>) =>
      world_.transaction(Effect.gen(function*() {
        yield* add(id)
        yield* desks.create(id, { requestId: 'c' })
        expect(yield* desks.send(id, { _tag: 'MailRequested' }, { requestId: 'm' })).toEqual({ _tag: 'Accepted' })
        yield* then
      }))
    expect(Exit.isFailure(yield* Effect.exit(placed('o', Effect.fail('no'))))).toBe(true)
    expect(yield* ids).toEqual([])
    expect(yield* desks.read('o')).toBeNull()
    yield* placed('o', Effect.void)
    expect(yield* ids).toEqual(['o'])
    expect((yield* desks.inspect('o'))?.work).toMatchObject([{ key: { name: 'mail' }, incarnation: 1 }])
  })).pipe(Effect.orDie, Effect.provideService(World, world))))

test('a transaction whose call suspends an entity fails once it has committed, and the next act is told nothing', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const desks = yield* world_.handle(desk, { keep })
    yield* desks.create('d', { requestId: 'c' })
    yield* world_.deploy({ ...desk, work: () => { throw new Error('the new version dies') } })
    const added = (id: string) => desks.send('d', { _tag: 'Added' }, { requestId: id })
    const exit = yield* Effect.exit(world_.transaction(added('a')))
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(EntitySuspended)
    expect((yield* desks.suspended).map(({ id }) => id)).toEqual(['d'])
    // It was told, and no act after it tells it again.
    expect(yield* added('b')).toEqual({ _tag: 'Suspended' })
  })).pipe(Effect.orDie, Effect.provideService(World, world))))

// The act that waits reads nothing of the database, whose one connection would order it after the steps by itself. Each
// step yields, or the steps would be taken before any other fiber runs.
test('a transaction gives its turn to the next act once the steps after it are taken', () => {
  const started: Array<string> = []
  const watch: Watch = { started: ({ id }) => void started.push(id), probe: () => Effect.sleep(1) }
  return Effect.runPromise(watched(at, watch, Effect.fnUntraced(function*(world_) {
    const desks = yield* world_.handle(desk, { keep })
    const [open, goes] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()]
    const placing = yield* Effect.forkChild(world_.transaction(Effect.gen(function*() {
      for (const id of ['a', 'b']) {
        yield* desks.create(id, { requestId: 'c' })
        yield* desks.send(id, { _tag: 'MailRequested' }, { requestId: 'm' })
      }
      yield* Deferred.succeed(open, undefined)
      yield* Deferred.await(goes)
    })))
    yield* Deferred.await(open)
    const next = yield* Effect.forkChild(
      Effect.map(world_.handle(desk, { keep }), () => [...started]),
      { startImmediately: true },
    )
    yield* Deferred.succeed(goes, undefined)
    expect(yield* Fiber.join(next)).toEqual(['a', 'b'])
    yield* Fiber.join(placing)
  })).pipe(Effect.orDie, Effect.provideService(World, world)))
})

/** It rings a second after each `Snooze`, in one state again and again. */
const alarm = program({
  state: Schema.Struct({ at: Schema.NullOr(Schema.Int), rang: Schema.Literals(['no', 'yes']) }),
  flags: Schema.Null,
  inbound: Schema.TaggedUnion({ Snooze: {}, Refuse: {} }),
  internal: Schema.TaggedStruct('Rang', {}),
  projection: Schema.NullOr(Schema.Int),
})({
  name: 'Alarm',
  keys: ['ring'],
  init: () => ({ at: 0, rang: 'no' }),
  update: (message) => (state) =>
    message._tag === 'Rang' ? { at: null, rang: 'yes' } : message._tag === 'Snooze' ? { at: 0, rang: 'no' } : reject,
  work: (state) => state.at === null ? noWork : { ring: timer(DateTime.makeUnsafe(state.at), { _tag: 'Rang' }) },
  project: (state) => state.at,
  indexes: { at: index.number((read) => read) },
})

test('a message accepted within a transaction lets a timer fire again in a state it fired in', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const alarms = yield* world_.handle(alarm, { keep })
    yield* alarms.create('a', { requestId: 'c' })
    yield* world_.advance(0)
    for (const requestId of ['one', 'two']) {
      yield* world_.transaction(alarms.send('a', { _tag: 'Snooze' }, { requestId }))
      yield* world_.advance(0)
      expect((yield* alarms.read('a'))?.projection).toBeNull()
    }
  })).pipe(Effect.orDie)))

test('an act that joins no transaction is refused within one, and changes nothing', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const member = yield* world_.create(desk, 'd')
    const desks = yield* world_.handle(desk, { keep })
    yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'm' })
    yield* desks.send('d', { _tag: 'AlarmSet', at }, { requestId: 'alarm' })
    const calls: ReadonlyArray<Effect.Effect<unknown, unknown, World>> = [
      world_.advance('1 second'), world_.restart, world_.deploy(desk), world_.create(desk, 'e'), member.state,
      member.send({ _tag: 'Added' }), member.fire('alarm'), member.run('mail'), member.answer('mail', { _tag: 'Mailed' }),
      member.resume, desks.resume('d'), desks.reindex, desks.expire, desks.readAfter('d', 9),
    ]
    for (const call of calls) {
      const exit = yield* Effect.exit(world_.transaction(call))
      const thrown = Exit.isFailure(exit) ? Cause.squash(exit.cause) as { reason?: string } : {}
      expect(thrown.reason).toBe('the call runs within a transaction of the client of the runtime')
    }
    expect(yield* member.projection).toMatchObject({ count: 0, rang: 0, mail: 'Sending' })
    expect(yield* desks.suspended).toEqual([])
  })).pipe(Effect.orDie, Effect.provideService(World, world))), 10_000)

test('a call of a handle that only reads is served within a transaction', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* world_.transaction(Effect.gen(function*() {
      yield* notes.create('n', { requestId: 'c' })
      expect(yield* notes.read('n')).toEqual({ step: 1, projection: 'a' })
      expect((yield* notes.query({ limit: 10 })).map(({ id }) => id)).toEqual(['n'])
      expect(yield* notes.suspended).toEqual([])
      expect((yield* notes.inspect('n'))?.state).toEqual({ last: 'a', touched: 0 })
    }))
  })).pipe(Effect.orDie)))

test('a scenario reads the client that its test provided, and the world gives its own by name', () =>
  Effect.runPromise(Effect.gen(function*() {
    const mine = yield* SqlClient.SqlClient
    yield* mine`CREATE TABLE customers (id TEXT PRIMARY KEY)`
    yield* rehearse.together(at, Effect.fnUntraced(function*(world_) {
      expect(yield* SqlClient.SqlClient).toBe(mine)
      expect(world_.sql).not.toBe(mine)
      const notes = yield* world_.handle(note, { keep })
      // A call within a transaction of another database is an act of its own, as on the runtime.
      yield* Effect.exit(mine.withTransaction(Effect.andThen(notes.create('n', { requestId: 'c' }), Effect.fail('no'))))
      expect(yield* notes.read('n')).toEqual({ step: 1, projection: 'a' })
      const refused = yield* Effect.exit(world_.sql.withTransaction(notes.create('m', { requestId: 'c' })))
      expect(Exit.isFailure(refused) && (Cause.squash(refused.cause) as { reason?: string }).reason)
        .toBe(`the call runs within a transaction of the client that the runtime's 'transaction' did not open`)
      expect(yield* notes.read('m')).toBeNull()
    }))
  }).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' })), Effect.scoped, Effect.orDie)))

test('a transaction within another is undone alone, and what its calls gave is not heard', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const { add, ids } = yield* orders(world_)
    const desks = yield* world_.handle(desk, { keep })
    for (const id of ['a', 'b']) yield* desks.create(id, { requestId: 'c' })
    yield* world_.transaction(Effect.gen(function*() {
      yield* add('kept')
      yield* desks.send('a', { _tag: 'Added' }, { requestId: 'a' })
      yield* Effect.exit(world_.transaction(Effect.gen(function*() {
        yield* add('undone')
        yield* desks.send('b', { _tag: 'MailRequested' }, { requestId: 'm' })
        return yield* Effect.fail('no')
      })))
    }))
    expect(yield* ids).toEqual(['kept'])
    expect((yield* desks.read('a'))?.projection.count).toBe(1)
    expect((yield* desks.inspect('b'))?.work).toEqual([])
  })).pipe(Effect.orDie, Effect.provideService(World, world))))

test('a transaction that the test gives up is undone, and the world goes on', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const { add, ids } = yield* orders(world_)
    const desks = yield* world_.handle(desk, { keep })
    yield* desks.create('d', { requestId: 'c' })
    const hung = world_.transaction(Effect.andThen(
      Effect.andThen(add('o'), desks.send('d', { _tag: 'MailRequested' }, { requestId: 'm' })),
      Effect.never,
    ))
    expect(yield* Effect.timeoutOption(hung, 20)).toEqual(Option.none())
    expect(yield* ids).toEqual([])
    expect(yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'm' })).toEqual({ _tag: 'Accepted' })
    expect((yield* desks.inspect('d'))?.work).toMatchObject([{ key: { name: 'mail' }, incarnation: 1 }])
  })).pipe(Effect.orDie, Effect.provideService(World, world))))

// The boundary is given what opens a transaction, and is the same code on the runtime and in a world.
const place = <E>(open: Runtime['transaction'], add: (id: string) => Effect.Effect<unknown, E>, notes: Handle<TypesOf<typeof note>>, id: string) =>
  open(Effect.andThen(add(id), notes.create(id, { requestId: id })))

test('a boundary runs on the transaction of a world as on that of the runtime', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const { add, ids } = yield* orders(world_)
    const notes = yield* world_.handle(note, { keep })
    expect(yield* place(world_.transaction, add, notes, 'one')).toEqual({ _tag: 'Created' })
    // The row is there already, so the whole fails with the statement.
    expect(Exit.isFailure(yield* Effect.exit(place(world_.transaction, add, notes, 'one')))).toBe(true)
    expect(yield* ids).toEqual(['one'])
  })).pipe(Effect.orDie)))

test('a transaction of a world whose body handled a failed statement goes on, and commits', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const { add, ids } = yield* orders(world_)
    const notes = yield* world_.handle(note, { keep })
    yield* world_.transaction(Effect.gen(function*() {
      yield* add('one')
      expect(Exit.isFailure(yield* Effect.exit(add('one')))).toBe(true)
      yield* notes.create('n', { requestId: 'c' })
    }))
    expect(yield* ids).toEqual(['one'])
    expect((yield* notes.read('n'))?.projection).toBe('a')
  })).pipe(Effect.orDie)))

// The program dies only while the transaction that is undone runs, so the entity stands once it has ended.
for (const how of ['a transaction', 'a transaction within'] as const) test(`a suspension that ${how} undid is told by no act`, () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    let dies = false
    const desks = yield* world_.handle(desk, { keep })
    yield* desks.create('d', { requestId: 'c' })
    yield* world_.deploy({ ...desk, work: (state) => {
      if (dies) throw new Error('the new version dies')
      return desk.work(state)
    } })
    const undone = Effect.gen(function*() {
      dies = true
      expect(yield* desks.send('d', { _tag: 'Added' }, { requestId: 'a' })).toEqual({ _tag: 'Suspended' })
      dies = false
      return yield* Effect.fail('no')
    })
    const exit = Effect.exit(world_.transaction(undone))
    expect(yield* how === 'a transaction' ? exit : world_.transaction(exit)).toEqual(Exit.fail('no'))
    expect(yield* desks.suspended).toEqual([])
    expect(yield* desks.send('d', { _tag: 'Added' }, { requestId: 'a' })).toEqual({ _tag: 'Accepted' })
  })).pipe(Effect.orDie, Effect.provideService(World, world))))

// The transaction within is cut after each count of yields, so that one cut comes as the client keeps its savepoint.
test('a suspension is told where the transaction within that made it is given up as it is kept', async () => {
  const seen = new Set<boolean>()
  const cut = (yields: number) =>
    rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const desks = yield* world_.handle(desk, { keep })
      yield* desks.create('d', { requestId: 'c' })
      yield* world_.deploy({ ...desk, work: () => { throw new Error('the new version dies') } })
      const exit = yield* Effect.exit(world_.transaction(Effect.gen(function*() {
        const within = world_.transaction(desks.send('d', { _tag: 'Added' }, { requestId: 'a' }))
        const fiber = yield* Effect.forkChild(Effect.provideService(within, Scheduler.MaxOpsBeforeYield, 1), { startImmediately: true })
        yield* Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
        yield* Fiber.interrupt(fiber)
      })))
      const suspended = (yield* desks.suspended).length > 0
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause) instanceof EntitySuspended).toBe(suspended)
      seen.add(suspended)
    })).pipe(Effect.orDie, Effect.provideService(World, world))
  for (let yields = 0; yields < 400; yields += 4) await Effect.runPromise(cut(yields))
  // Some cuts undid the transaction within, and some came once it was kept.
  expect([...seen]).toEqual([false, true])
}, 20_000)

/** What `effect` came to, as text, or that it has not ended after a second. */
const ended = (effect: Effect.Effect<unknown, unknown>): Promise<string> =>
  Promise.race([Effect.runPromiseExit(effect).then(String), Bun.sleep(1_000).then(() => 'it has not ended')])

/** A scenario that goes on by `then` beside a transaction that its test left open. */
const besideOpen = (then: (world: World_) => Effect.Effect<unknown, unknown>) =>
  rehearse.together(at, (world_) =>
    Effect.gen(function*() {
      const notes = yield* world_.handle(note, { keep })
      yield* Effect.forkChild(world_.transaction(Effect.andThen(notes.create('n', { requestId: 'c' }), Effect.never)))
      yield* Effect.sleep(20)
      yield* then(world_)
      expect(yield* notes.read('n')).toBeNull()
    }))

// Bug 227.
test('a scenario that fails beside a transaction left open ends, and tells what it failed with', async () => {
  expect(await ended(besideOpen(() => Effect.die('the assertion of the test')))).toContain('the assertion of the test')
})

// Bug 227.
test('a restart undoes a transaction left open, and so does the end of the scenario', async () => {
  expect(await ended(besideOpen(({ restart }) => restart))).toBe(String(Exit.void))
  // The fiber outlives the scenario, whose end interrupts the ones it forked alone.
  const left = rehearse.together(at, (world_) => Effect.andThen(Effect.forkDetach(world_.transaction(Effect.never)), Effect.sleep(20)))
  expect(await ended(left)).toBe(String(Exit.void))
})

// Bug 228.
test('a call that a body leaves to run after the commit, by the client’s afterCommit, is an act of its own', async () => {
  const after = (joins: ReadonlyArray<string>) =>
    rehearse.together(at, (world_) =>
      Effect.gen(function*() {
        const notes = yield* world_.handle(note, { keep })
        const set = (id: string, requestId: string) => notes.send(id, { _tag: 'Set', value: requestId }, { requestId })
        for (const id of ['a', 'b']) yield* notes.create(id, { requestId: 'c' })
        yield* world_.transaction(Effect.andThen(
          Effect.forEach(joins, (id) => set(id, 'within')),
          world_.sql.afterCommit(Effect.asVoid(Effect.orDie(set('b', 'after')))),
        ))
        expect((yield* notes.read('b'))?.projection).toBe('after')
      }))
  expect(await ended(after(['a']))).toBe(String(Exit.void))
  expect(await ended(after(['a', 'b']))).toBe(String(Exit.void))
})

for (const how of ['a deploy', 'a run with a crash', 'a restart'] as const) {
  test(`${how} undoes the transaction left open and the one that waits for it, and tells their callers`, () =>
    Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const { add, ids } = yield* orders(world_)
      const one = yield* world_.create(desk, 'd')
      yield* one.send({ _tag: 'MailRequested' })
      const mail = yield* one.pending('mail')
      const reached = Deferred.makeUnsafe<void>()
      // The run ends once both transactions are asked for, since it begins by an act, which would wait for the first.
      const gate = Deferred.makeUnsafe<void>()
      const ends = how === 'a deploy'
        ? world_.deploy({ ...desk })
        : how === 'a restart'
        ? world_.restart
        : Effect.provideService(one.run(mail, { crash: true }), World, {
          act: () => Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(gate)),
        })
      const ending = how === 'a run with a crash' ? yield* Effect.forkChild(ends) : null
      if (ending !== null) yield* Deferred.await(reached)
      const open = Deferred.makeUnsafe<void>()
      const first = yield* Effect.forkChild(world_.transaction(
        Effect.andThen(add('first'), Effect.andThen(Deferred.succeed(open, undefined), Effect.never)),
      ))
      yield* Deferred.await(open)
      const second = yield* Effect.forkChild(world_.transaction(add('second')), { startImmediately: true })
      yield* Deferred.succeed(gate, undefined)
      yield* ending === null ? ends : Fiber.join(ending)
      for (const fiber of [first, second]) {
        const exit = yield* Fiber.await(fiber)
        expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      }
      expect(yield* ids).toEqual([])
      // The process that began since takes transactions, and its own is not undone.
      yield* world_.transaction(Effect.andThen(Effect.sleep(1), add('third')))
      expect(yield* ids).toEqual(['third'])
    })).pipe(Effect.orDie, Effect.provideService(World, world))))
}

test('a scenario goes on after its own transaction, which a restart of another fiber undid', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const { add, ids } = yield* orders(world_)
    const open = Deferred.makeUnsafe<void>()
    const restarting = yield* Effect.forkChild(Effect.andThen(Deferred.await(open), world_.restart))
    const exit = yield* Effect.exit(world_.transaction(
      Effect.andThen(add('o'), Effect.andThen(Deferred.succeed(open, undefined), Effect.never)),
    ))
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
    yield* Fiber.join(restarting)
    expect(yield* ids).toEqual([])
  })).pipe(Effect.orDie)))

test('a deploy that is refused undoes no transaction', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const { add, ids } = yield* orders(world_)
    yield* world_.handle(desk, { keep })
    const [open, goes] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()]
    const fiber = yield* Effect.forkChild(world_.transaction(
      Effect.andThen(add('o'), Effect.andThen(Deferred.succeed(open, undefined), Deferred.await(goes))),
    ))
    yield* Deferred.await(open)
    const refused = yield* Effect.exit(world_.deploy({ ...desk, indexes: { 'no word': index.number(() => 0) } } as typeof desk))
    expect(Exit.isFailure(refused) && String(Cause.squash(refused.cause))).toContain('whose name is not a word')
    yield* Deferred.succeed(goes, undefined)
    expect(yield* Fiber.await(fiber)).toEqual(Exit.void)
    expect(yield* ids).toEqual(['o'])
  })).pipe(Effect.orDie, Effect.provideService(World, world))))

test('a fiber that a body leaves goes on once the transaction has ended, as on the runtime', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const goes = Deferred.makeUnsafe<void>()
    for (const end of [Effect.void, Effect.fail('no')]) {
      let left: Fiber.Fiber<void> | undefined
      yield* Effect.exit(world_.transaction(Effect.andThen(
        Effect.map(Effect.forkChild(Deferred.await(goes)), (fiber) => void (left = fiber)),
        end,
      )))
      yield* Effect.sleep(5)
      expect(left?.pollUnsafe()).toBeUndefined()
    }
    yield* Deferred.succeed(goes, undefined)
  })).pipe(Effect.orDie)))

// A transaction with what it leaves to `afterCommit` is cut after each count of yields. The turn is then free, and once.
for (const how of ['given up', 'cut by a restart'] as const) {
  test(`a transaction ${how} at any of its yields is stored whole or not at all, and leaves one turn`, async () => {
    const seen = new Set<string>()
    const cutAfter = (yields: number) =>
      rehearse.together(at, Effect.fnUntraced(function*(world_) {
        const { add, ids } = yield* orders(world_)
        const notes = yield* world_.handle(note, { keep })
        const whole = world_.transaction(Effect.gen(function*() {
          yield* add('o')
          yield* world_.sql.afterCommit(Effect.asVoid(Effect.orDie(notes.create('after', { requestId: 'c' }))))
          yield* notes.create('n', { requestId: 'c' })
        }))
        const fiber = yield* Effect.forkChild(Effect.provideService(whole, Scheduler.MaxOpsBeforeYield, 1), { startImmediately: true })
        yield* Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
        yield* how === 'given up' ? Fiber.interrupt(fiber) : world_.restart
        const exit = yield* Fiber.await(fiber)
        const stored = (yield* ids).length
        for (const id of ['n', 'after']) expect((yield* notes.read(id)) === null ? 0 : 1).toBe(stored)
        if (Exit.isSuccess(exit)) expect(stored).toBe(1)
        seen.add(`${Exit.isSuccess(exit) ? 'told' : 'cut'} ${stored}`)
        // An act that asks the database for nothing waits for the turn alone.
        const open = yield* Effect.forkChild(world_.transaction(Effect.never), { startImmediately: true })
        const beside = yield* Effect.forkChild(world_.handle(note, { keep }), { startImmediately: true })
        yield* Effect.replicateEffect(Effect.yieldNow, 20, { discard: true })
        expect(beside.pollUnsafe()).toBeUndefined()
        yield* Fiber.interrupt(open)
        yield* Fiber.join(beside)
      })).pipe(Effect.orDie)
    for (let yields = 0; yields < 2400; yields += 8) await Effect.runPromise(cutAfter(yields))
    expect([...seen].sort()).toEqual(['cut 0', 'cut 1', 'told 1'])
  }, 20_000)
}

// The turn passes from the first to the one that waits, which is given up after each count of yields. An interruption
// takes some yields to reach the fiber that waits, so one asked for before the turn passes comes as the turn does.
test('a transaction given up as it is given the turn keeps it from no other act', async () => {
  const seen = new Set<boolean>()
  const cutAfter = (yields: number) =>
    rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const after = (count: number) => Effect.replicateEffect(Effect.yieldNow, count, { discard: true })
      const goes = Deferred.makeUnsafe<void>()
      let began = false
      const first = yield* Effect.forkChild(world_.transaction(Deferred.await(goes)), { startImmediately: true })
      const waits = world_.transaction(Effect.sync(() => void (began = true)))
      const fiber = yield* Effect.forkChild(Effect.provideService(waits, Scheduler.MaxOpsBeforeYield, 1), { startImmediately: true })
      yield* after(300)
      yield* Effect.forkChild(Effect.andThen(after(60), Deferred.succeed(goes, undefined)), { startImmediately: true })
      yield* after(yields)
      yield* Fiber.interrupt(fiber)
      yield* Fiber.await(first)
      yield* world_.advance(0)
      seen.add(began)
    })).pipe(Effect.orDie)
  for (let yields = 0; yields < 200; yields++) await Effect.runPromise(cutAfter(yields))
  expect([...seen]).toEqual([false, true])
}, 20_000)

test('a transaction that gave its turn back gives its value, though its callback restarts the world', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    const placed = Effect.gen(function*() {
      // It waits, so that its caller waits for its end beside the act that ends the process.
      yield* Effect.sleep(1)
      yield* notes.create('n', { requestId: 'c' })
      yield* world_.sql.afterCommit(world_.restart)
      return 'placed'
    })
    expect(yield* world_.transaction(placed)).toBe('placed')
    expect((yield* notes.read('n'))?.projection).toBe('a')
  })).pipe(Effect.orDie)))
