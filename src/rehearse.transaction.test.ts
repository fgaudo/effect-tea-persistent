/** The `transaction` and the `sql` of a world, by which a scenario rehearses a boundary that commits rows with entities. */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import type * as Context from 'effect/Context'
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
import { noWork, operation, program, reject, send, timer, type TypesOf } from './program.ts'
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

// Bug 240. The runner is a caller as any other, and is answered as on the runtime. Its run tells the test what fell.
for (const how of ['a call of a handle', 'a transaction'] as const) {
  test(`an operation whose runner suspends another entity by ${how} completes, and its run alone tells of it`, () =>
    Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const notes = yield* world_.handle(note, { keep })
      yield* notes.create('n', { requestId: 'c' })
      const one = yield* world_.create(desk, 'd')
      yield* one.send({ _tag: 'ChargeRequested' })
      yield* world_.deploy({ ...note, work: () => { throw new Error('the new version dies') } })
      const answers: Array<string> = []
      const touch = Effect.map(notes.send('n', { _tag: 'Touch' }, { requestId: 't' }), ({ _tag }) => void answers.push(_tag))
      const act = () => Effect.orDie(how === 'a transaction' ? world_.transaction(touch) : touch)
      const exit = yield* Effect.exit(Effect.provideService(one.run('charge'), World, { act }))
      expect(Exit.isFailure(exit) && Cause.prettyErrors(exit.cause).map(({ message }) => message))
        .toEqual(["Note 'n' is suspended: Error: the new version dies"])
      expect(answers).toEqual(['Suspended'])
      expect((yield* one.state).charge).toBe('Charged')
      expect(yield* one.suspension).toBeNull()
    })).pipe(Effect.orDie)))
}

// Bug 240. Nobody was told what the deploy suspended, since its caller gave it up.
test('an operation whose runner reads by a handle is told nothing of what a deploy given up suspended', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const [one, other] = [yield* world_.create(desk, 'd'), yield* world_.create({ ...desk, name: 'Other' }, 'e')]
    for (const each of [one, other]) yield* each.send({ _tag: 'ChargeRequested' })
    const notes = yield* world_.handle(note, { keep })
    const deploy = world_.deploy({ ...desk, name: 'Other', work: () => { throw new Error('the new version dies') } })
    const deploying = yield* Effect.forkChild(slowly(deploy), { startImmediately: true })
    yield* Effect.replicateEffect(Effect.yieldNow, 60, { discard: true })
    yield* Fiber.interrupt(deploying)
    const act = () => Effect.orDie(Effect.asVoid(notes.read('none')))
    expect(yield* Effect.provideService(one.run('charge'), World, { act })).toBe('Delivered')
    // The next act of the test tells it.
    expect(String(yield* Effect.exit(one.state))).toContain("Other 'e' is suspended")
    expect((yield* one.state).charge).toBe('Charged')
  })).pipe(Effect.orDie)))

// The runner was told, and the test was not.
test('a run whose runner is answered StillSuspended fails with that suspension', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const one = yield* world_.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    yield* world_.deploy({ ...note, work: () => { throw new Error('the new version dies') } })
    // The test is told here, and the resumption by the runner suspends the entity again.
    yield* Effect.exit(notes.send('n', { _tag: 'Touch' }, { requestId: 't' }))
    const answers: Array<string> = []
    const act = () => Effect.orDie(Effect.map(notes.resume('n'), ({ _tag }) => void answers.push(_tag)))
    const exit = yield* Effect.exit(Effect.provideService(one.run('charge'), World, { act }))
    expect(answers).toEqual(['StillSuspended'])
    expect(String(exit)).toContain("Note 'n' is suspended")
    expect((yield* one.state).charge).toBe('Charged')
  })).pipe(Effect.orDie)))

// On the runtime the process has stopped by then, and refuses both. A run that goes on beside it changes nothing.
for (const how of ['a call of a handle', 'a transaction'] as const) {
  for (const cut of ['a restart', 'the test'] as const) {
    test(`a run that ${cut} cuts stores nothing from its finalizer by ${how}`, () =>
      Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
        const { add, ids } = yield* orders(world_)
        const notes = yield* world_.handle(note, { keep })
        yield* notes.create('n', { requestId: 'c' })
        const [one, other] = [yield* world_.create(desk, 'd'), yield* world_.create(desk, 'e')]
        for (const each of [one, other]) yield* each.send({ _tag: 'ChargeRequested' })
        const begun = yield* Deferred.make<void>()
        const set = notes.send('n', { _tag: 'Set', value: 'late' }, { requestId: 'last' })
        // A transaction with no call of a handle is refused too.
        const last = how === 'a transaction'
          ? Effect.andThen(Effect.exit(world_.transaction(add('o'))), Effect.exit(world_.transaction(set)))
          : Effect.exit(set)
        const act = () => Effect.ensuring(Effect.andThen(Deferred.succeed(begun, undefined), Effect.never), last)
        const running = yield* Effect.forkChild(Effect.provideService(one.run('charge'), World, { act }))
        yield* Deferred.await(begun)
        yield* Effect.forkChild(Effect.provideService(other.run('charge'), World, { act: () => Effect.never }), { startImmediately: true })
        yield* cut === 'a restart' ? world_.restart : Fiber.interrupt(running)
        yield* Fiber.await(running)
        expect((yield* notes.read('n'))?.projection).toBe('a')
        expect(yield* ids).toEqual([])
      })).pipe(Effect.orDie)))
  }
}

// The reading would wait on the next process, and hold up the end of the run that was cut.
test('a reading that waits, asked for by the finalizer of a run that a restart cuts, is interrupted as on the runtime', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const one = yield* world_.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    const [begun, told] = [yield* Deferred.make<void>(), yield* Deferred.make<Exit.Exit<unknown, unknown>>()]
    // The step 0 has passed, so that the reading ends where nothing interrupts it.
    const last = Effect.flatMap(Effect.exit(notes.readAfter('n', 0)), (exit) => Deferred.succeed(told, exit))
    const act = () => Effect.ensuring(Effect.andThen(Deferred.succeed(begun, undefined), Effect.never), last)
    yield* Effect.forkChild(Effect.provideService(one.run('charge'), World, { act }))
    yield* Deferred.await(begun)
    yield* world_.restart
    const exit = yield* Deferred.await(told)
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
  })).pipe(Effect.orDie)))

test('a reading that waits in a region no interruption reaches ends as the test cuts its run', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const one = yield* world_.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    const begun = yield* Deferred.make<void>()
    const act = () => Effect.uninterruptible(Effect.andThen(Deferred.succeed(begun, undefined), Effect.orDie(Effect.asVoid(notes.readAfter('n', 9)))))
    const running = yield* Effect.forkChild(Effect.provideService(one.run('charge'), World, { act }))
    yield* Deferred.await(begun)
    yield* Fiber.interrupt(running)
    expect(yield* one.underWay('charge')).not.toBeNull()
  })).pipe(Effect.orDie)))

test('a run that a runner asks for and gives up stores nothing from its finalizer', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const [one, two] = [yield* world_.create(desk, 'd'), yield* world_.create(desk, 'e')]
    for (const each of [one, two]) yield* each.send({ _tag: 'ChargeRequested' })
    const last = Effect.exit(notes.send('n', { _tag: 'Set', value: 'late' }, { requestId: 'last' }))
    const inner = Effect.provideService(two.run('charge'), World, { act: () => Effect.ensuring(Effect.never, last) })
    const act = () => Effect.asVoid(Effect.timeoutOption(inner, 10))
    expect(yield* Effect.provideService(one.run('charge'), World, { act })).toBe('Delivered')
    expect((yield* notes.read('n'))?.projection).toBe('a')
  })).pipe(Effect.orDie)))

test('the finalizer of a run that is cut stores nothing by a service that a run it asked for made', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const [one, two] = [yield* world_.create(desk, 'd'), yield* world_.create(desk, 'e')]
    for (const each of [one, two]) yield* each.send({ _tag: 'ChargeRequested' })
    const [begun, made] = [yield* Deferred.make<void>(), yield* Deferred.make<Context.Context<never>>()]
    const makes = () => Effect.flatMap(Effect.context<never>(), (context) => Effect.asVoid(Deferred.succeed(made, context)))
    const set = notes.send('n', { _tag: 'Set', value: 'late' }, { requestId: 'last' })
    const last = Effect.flatMap(Deferred.await(made), (context) => Effect.exit(Effect.provideContext(set, context)))
    const act = () =>
      Effect.provideService(two.run('charge'), World, { act: makes }).pipe(
        Effect.andThen(Deferred.succeed(begun, undefined)),
        Effect.andThen(Effect.never),
        Effect.ensuring(last),
      )
    const running = yield* Effect.forkChild(Effect.provideService(one.run('charge'), World, { act }))
    yield* Deferred.await(begun)
    yield* Fiber.interrupt(running)
    expect((yield* notes.read('n'))?.projection).toBe('a')
  })).pipe(Effect.orDie)))

// The transaction that is open commits, as on the runtime, since its region lets no interruption in.
test('a run that the test cuts adds nothing to its open transaction by one within it', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const { add, ids } = yield* orders(world_)
    const one = yield* world_.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    const [begun, goes] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const act = () => Effect.uninterruptible(Effect.asVoid(Effect.orDie(world_.transaction(Effect.gen(function*() {
      yield* add('before')
      yield* Deferred.succeed(begun, undefined)
      yield* Deferred.await(goes)
      yield* Effect.exit(world_.transaction(add('nested')))
    })))))
    const running = yield* Effect.forkChild(Effect.provideService(one.run('charge'), World, { act }))
    yield* Deferred.await(begun)
    const cutting = yield* Effect.forkChild(Fiber.interrupt(running), { startImmediately: true })
    yield* Effect.replicateEffect(Effect.yieldNow, 60, { discard: true })
    yield* Deferred.succeed(goes, undefined)
    yield* Fiber.join(cutting)
    expect(yield* ids).toEqual(['before'])
  })).pipe(Effect.orDie)))

// The program is deployed once the process that the run began in has ended.
test('the finalizer of a run that a restart cuts reads by a handle of a program deployed since', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const one = yield* world_.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    const [begun, given] = [yield* Deferred.make<void>(), yield* Deferred.make<Handle<TypesOf<typeof note>>>()]
    const found: Array<unknown> = []
    const last = Effect.flatMap(Deferred.await(given), (notes) =>
      Effect.map(Effect.orDie(notes.read('n')), (read) => void found.push(read)))
    const act = () => Effect.ensuring(Effect.andThen(Deferred.succeed(begun, undefined), Effect.never), last)
    const running = yield* Effect.forkChild(Effect.provideService(one.run('charge'), World, { act }))
    yield* Deferred.await(begun)
    yield* world_.restart
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* Deferred.succeed(given, notes)
    yield* Fiber.await(running)
    expect(found).toEqual([{ step: 1, projection: 'a' }])
  })).pipe(Effect.orDie)))

// A process that has closed still reads, on both hosts.
test('the finalizer of a run that is cut reads by a handle, as on the runtime', () =>
  Effect.runPromise(Effect.forEach(['a restart', 'the test'], (cut) =>
    rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const notes = yield* world_.handle(note, { keep })
      yield* notes.create('n', { requestId: 'c' })
      const one = yield* world_.create(desk, 'd')
      yield* one.send({ _tag: 'ChargeRequested' })
      const begun = yield* Deferred.make<void>()
      const found: Array<unknown> = []
      const last = Effect.map(Effect.exit(Effect.all([notes.read('n'), notes.query({ limit: 1 }), notes.inspect('n'), notes.suspended])), (exit) =>
        void found.push(Exit.isSuccess(exit) ? exit.value[0] : exit))
      const act = () => Effect.ensuring(Effect.andThen(Deferred.succeed(begun, undefined), Effect.never), last)
      const running = yield* Effect.forkChild(Effect.provideService(one.run('charge'), World, { act }))
      yield* Deferred.await(begun)
      yield* cut === 'a restart' ? world_.restart : Fiber.interrupt(running)
      yield* Fiber.await(running)
      expect(found).toEqual([{ step: 1, projection: 'a' }])
    })).pipe(Effect.orDie), { discard: true })))

// The service keeps the context of the run that made it. By the time of the second run the first has ended, or was cut and
// has ended, or was cut and still ends.
for (const first of ['ended', 'was cut', 'is ending'] as const) {
  test(`a service that a run made, which ${first}, calls a handle for a run after a restart`, () =>
    Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const notes = yield* world_.handle(note, { keep })
      yield* notes.create('n', { requestId: 'c' })
      const touching = yield* Effect.cached(Effect.map(Effect.context<never>(), (context) => (requestId: string) =>
        Effect.provideContext(Effect.orDie(notes.send('n', { _tag: 'Touch' }, { requestId })), context)))
      const members = [yield* world_.create(desk, 'd'), yield* world_.create(desk, 'e')] as const
      for (const each of members) yield* each.send({ _tag: 'ChargeRequested' })
      const [touched, goes] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const act = (requestId: string, then: Effect.Effect<void>) => () =>
        Effect.andThen(Effect.flatMap(touching, (touch) => touch(requestId)), Effect.andThen(Deferred.succeed(touched, undefined), then))
      const then = first === 'ended' ? Effect.void : Effect.ensuring(Effect.never, Deferred.await(goes))
      if (first === 'was cut') yield* Deferred.succeed(goes, undefined)
      const running = yield* Effect.forkChild(Effect.provideService(members[0].run('charge'), World, { act: act('one', then) }))
      yield* first === 'ended' ? Fiber.await(running) : Deferred.await(touched)
      yield* world_.restart
      if (first !== 'is ending') yield* Fiber.await(running)
      expect(yield* Effect.provideService(members[1].run('charge'), World, { act: act('two', Effect.void) })).toBe('Delivered')
      yield* Deferred.succeed(goes, undefined)
      yield* Fiber.await(running)
      // The test calls the service too, once no run goes on.
      yield* Effect.flatMap(touching, (touch) => touch('three'))
      expect((yield* notes.inspect('n'))?.state.touched).toBe(3)
    })).pipe(Effect.orDie)))
}

// The call may be of either run, since the service keeps the context of the first.
test('a run that calls a service made by a run under way tells what the call suspended', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* world_.deploy({ ...note, work: () => { throw new Error('the new version dies') } })
    const [one, two] = [yield* world_.create(desk, 'd'), yield* world_.create(desk, 'e')]
    for (const each of [one, two]) yield* each.send({ _tag: 'ChargeRequested' })
    const [made, goes] = [yield* Deferred.make<Context.Context<never>>(), yield* Deferred.make<void>()]
    const makes = () =>
      Effect.andThen(Effect.flatMap(Effect.context<never>(), (context) => Deferred.succeed(made, context)), Deferred.await(goes))
    const first = yield* Effect.forkChild(Effect.provideService(one.run('charge'), World, { act: makes }))
    const context = yield* Deferred.await(made)
    const act = () => Effect.provideContext(Effect.orDie(Effect.asVoid(notes.send('n', { _tag: 'Touch' }, { requestId: 't' }))), context)
    expect(String(yield* Effect.exit(Effect.provideService(two.run('charge'), World, { act })))).toContain("Note 'n' is suspended")
    yield* Deferred.succeed(goes, undefined)
    expect(yield* Fiber.join(first)).toBe('Delivered')
  })).pipe(Effect.orDie)))

test('a fiber that a runner left is answered by a handle as on the runtime, and the next act tells what it suspended', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* world_.deploy({ ...note, work: () => { throw new Error('the new version dies') } })
    const one = yield* world_.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    const [goes, told] = [yield* Deferred.make<void>(), yield* Deferred.make<string>()]
    const touch = Effect.orDie(notes.send('n', { _tag: 'Touch' }, { requestId: 't' }))
    const left = Effect.andThen(Deferred.await(goes), Effect.flatMap(Effect.exit(touch), (exit) =>
      Deferred.succeed(told, Exit.isSuccess(exit) ? exit.value._tag : 'died')))
    const act = () => Effect.asVoid(Effect.forkDetach(left))
    expect(yield* Effect.provideService(one.run('charge'), World, { act })).toBe('Delivered')
    yield* Deferred.succeed(goes, undefined)
    expect(yield* Deferred.await(told)).toBe('Suspended')
    expect(String(yield* Effect.exit(one.state))).toContain("Note 'n' is suspended")
  })).pipe(Effect.orDie)))

// The run hears late that its process ended, since its fiber yields at each operation, and its runner's does not. The
// call waits for its turn behind the restart.
test('a runner that acts between the end of its process and its own cut stores nothing by a handle', () => {
  const [held, goes] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()]
  let holds = false
  const probe = () => Effect.suspend(() => {
    if (!holds) return Effect.void
    holds = false
    return Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(goes))
  })
  return Effect.runPromise(watched(at, { probe }, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const one = yield* world_.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    const [begun, calls] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const set = Effect.exit(notes.send('n', { _tag: 'Set', value: 'late' }, { requestId: 'last' }))
    const act = () => Effect.uninterruptible(Effect.andThen(Deferred.succeed(begun, undefined), Effect.andThen(Deferred.await(calls), set))).pipe(
      Effect.asVoid,
      Effect.provideService(Scheduler.MaxOpsBeforeYield, 2_048),
    )
    const running = yield* Effect.forkChild(slowly(Effect.provideService(one.run('charge'), World, { act })))
    yield* Deferred.await(begun)
    holds = true
    yield* Effect.forkChild(notes.send('n', { _tag: 'Touch' }, { requestId: 't' }), { startImmediately: true })
    yield* Deferred.await(held)
    const restarting = yield* Effect.forkChild(world_.restart, { startImmediately: true })
    yield* Deferred.succeed(calls, undefined)
    yield* Effect.replicateEffect(Effect.yieldNow, 60, { discard: true })
    yield* Deferred.succeed(goes, undefined)
    yield* Fiber.join(restarting)
    yield* Fiber.await(running)
    expect((yield* notes.read('n'))?.projection).toBe('a')
  })).pipe(Effect.orDie))
})

// A service with dependencies gives its methods the context that it was made in, which here is the scenario's.
test('an operation whose runner calls a service that keeps the context of the scenario is answered as on the runtime', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const one = yield* world_.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    yield* world_.deploy({ ...note, work: () => { throw new Error('the new version dies') } })
    const context: Context.Context<never> = yield* Effect.context<never>()
    const answers: Array<string> = []
    const touch = Effect.map(notes.send('n', { _tag: 'Touch' }, { requestId: 't' }), ({ _tag }) => void answers.push(_tag))
    const act = () => Effect.provideContext(Effect.orDie(touch), context)
    const exit = yield* Effect.exit(Effect.provideService(one.run('charge'), World, { act }))
    expect(String(exit)).toContain("Note 'n' is suspended")
    expect(answers).toEqual(['Suspended'])
    expect(yield* one.suspension).toBeNull()
  })).pipe(Effect.orDie)))

test('a runner of one world that calls a handle of another is told what the call suspended there', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(outer) {
    const notes = yield* outer.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* outer.deploy({ ...note, work: () => { throw new Error('the new version dies') } })
    const told: Array<string> = []
    yield* rehearse.together(at, Effect.fnUntraced(function*(inner) {
      const one = yield* inner.create(desk, 'd')
      yield* one.send({ _tag: 'ChargeRequested' })
      const touch = notes.send('n', { _tag: 'Touch' }, { requestId: 't' })
      const act = () => Effect.map(Effect.exit(touch), (exit) => void told.push(String(exit)))
      expect(yield* Effect.provideService(one.run('charge'), World, { act })).toBe('Delivered')
    })).pipe(Effect.orDie)
    expect(told).toEqual([expect.stringContaining("Note 'n' is suspended")])
    // It was told, and no act after it tells it again.
    expect((yield* notes.read('n'))?.projection).toBe('a')
  })).pipe(Effect.orDie)))

test('a runner that gives up a run of another member goes on', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const notes = yield* world_.handle(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const [one, two] = [yield* world_.create(desk, 'd'), yield* world_.create(desk, 'e')]
    for (const each of [one, two]) yield* each.send({ _tag: 'ChargeRequested' })
    const other = Effect.provideService(two.run('charge'), World, { act: () => Effect.never })
    const set = notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })
    const act = () => Effect.andThen(Effect.timeoutOption(other, 10), Effect.orDie(Effect.asVoid(set)))
    expect(yield* Effect.provideService(one.run('charge'), World, { act })).toBe('Delivered')
    expect((yield* notes.read('n'))?.projection).toBe('b')
  })).pipe(Effect.orDie)))

test('a scenario that a runner of another scenario runs fails with what fell in it', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(outer) {
    const one = yield* outer.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    const told: Array<string> = []
    const inner = rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const notes = yield* world_.handle(note, { keep })
      yield* notes.create('n', { requestId: 'c' })
      yield* world_.deploy({ ...note, work: () => { throw new Error('the new version dies') } })
      yield* Effect.orDie(notes.send('n', { _tag: 'Touch' }, { requestId: 't' }))
    }, Effect.orDie))
    const act = () => Effect.map(Effect.exit(inner), (exit) => void told.push(String(exit)))
    expect(yield* Effect.provideService(one.run('charge'), World, { act })).toBe('Delivered')
    expect(told).toEqual([expect.stringContaining("Note 'n' is suspended")])
  })).pipe(Effect.orDie)))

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
      member.resume, desks.resume('d'), desks.reindex, desks.sweep, desks.readAfter('d', 9),
      world_.createFrom(desk, 'e', { name: 'Desk', id: 'd' }), world_.handle(desk, { keep }),
      member.sendFrom({ _tag: 'Added' }, { name: 'Desk', id: 'other' }), member.projection, member.suspension,
      member.pending('mail'), member.underWay('mail'),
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

/** A contract that ends with one bill, which its runner writes as a row of the application. */
const contract = (ran: Array<string>) =>
  program({
    state: Schema.Struct({ billed: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.TaggedStruct('Billed', {}),
    operation: Schema.TaggedStruct('Bill', {}),
    projection: Schema.Boolean,
  })({
    name: 'Contract',
    keys: ['bill'],
    init: () => ({ billed: false }),
    update: () => () => ({ billed: true }),
    work: ({ billed }) => (billed ? noWork : { bill: { _tag: 'Bill' } as const }),
    operations: {
      Bill: operation.atLeastOnce((_, { id }) =>
        Effect.gen(function*() {
          const sql = yield* SqlClient.SqlClient
          ran.push(id)
          yield* sql.withTransaction(sql`INSERT INTO bills (id) VALUES (${id}) ON CONFLICT (id) DO NOTHING`)
          return { _tag: 'Billed' } as const
        }).pipe(Effect.orDie)),
    },
    project: ({ billed }) => billed,
  })

test('the row that a runner writes by the client of the world is kept through a crash, and the run after it writes no other', () =>
  Effect.runPromise(rehearse.together(at, (world_) =>
    Effect.gen(function*() {
      const { sql } = world_
      yield* sql`CREATE TABLE bills (id TEXT PRIMARY KEY)`
      const ran: Array<string> = []
      const one = yield* world_.create(contract(ran), 'c-1')
      yield* one.run('bill', { crash: true })
      // The row is stored, and the message of the runner is not.
      expect(yield* sql`SELECT id FROM bills`).toEqual([{ id: 'c-1' }])
      expect(yield* one.projection).toBe(false)
      expect(yield* one.run('bill')).toBe('Delivered')
      expect(ran).toEqual(['c-1', 'c-1'])
      expect(yield* sql`SELECT id FROM bills`).toEqual([{ id: 'c-1' }])
      expect(yield* one.projection).toBe(true)
    }).pipe(Effect.orDie, Effect.provideService(SqlClient.SqlClient, world_.sql)))))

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

test('a transaction that its caller gave up is undone before a finalizer of the caller acts', async () => {
  const gaveUp = rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const { add, ids } = yield* orders(world_)
    const open = Deferred.makeUnsafe<void>()
    const found = Deferred.makeUnsafe<ReadonlyArray<string>, unknown>()
    const body = Effect.andThen(add('o'), Effect.andThen(Deferred.succeed(open, undefined), Effect.never))
    const caller = yield* Effect.forkChild(Effect.ensuring(
      world_.transaction(body),
      Effect.exit(Deferred.into(Effect.andThen(world_.advance(1), ids), found)),
    ))
    yield* Deferred.await(open)
    yield* Fiber.interrupt(caller)
    expect(yield* Deferred.await(found)).toEqual([])
  }))
  expect(await ended(gaveUp)).toBe(String(Exit.void))
})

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

/**
 * What `effect` came to, as text, or that it has not ended after 15 seconds. Only a test that fails waits so long. A
 * shorter wait would fail a test on a loaded machine, since some run 40 worlds at once.
 */
const ended = (effect: Effect.Effect<unknown, unknown>): Promise<string> =>
  Promise.race([Effect.runPromiseExit(effect).then(String), Bun.sleep(15_000).then(() => 'it has not ended')])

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
  let left: Fiber.Fiber<unknown, unknown> | undefined
  const leaving = rehearse.together(at, (world_) =>
    Effect.gen(function*() {
      left = yield* Effect.forkDetach(world_.transaction(Effect.never))
      yield* Effect.sleep(20)
      expect(left.pollUnsafe()).toBeUndefined()
    }))
  expect(await ended(leaving)).toBe(String(Exit.void))
  const undone = await Effect.runPromise(Fiber.await(left!))
  expect(Exit.isFailure(undone) && Cause.hasInterruptsOnly(undone.cause)).toBe(true)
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

/** A service of a runner that opens a transaction of its host and leaves it open, and that says when it is in it. */
const leavesOpen = (host: Pick<Runtime, 'transaction'>, handles: boolean) => {
  const within = Deferred.makeUnsafe<void>()
  const whole = Effect.orDie(host.transaction(Effect.andThen(Deferred.succeed(within, undefined), Effect.never)))
  return { within, act: () => (handles ? Effect.catchCause(whole, () => Effect.void) : whole) }
}

// Bug 233. The run was told of its transaction while the process went on, and so it ended as if by itself.
for (const handles of [false, true]) {
  for (const ends of ['a restart', 'a deploy', 'a crash of another run'] as const) {
    test(`${ends} cuts a run that is in a transaction${handles ? ' and handles its failure' : ''}, and leaves its operation under way`, () =>
      Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
        const [one, other] = [yield* world_.create(desk, 'd'), yield* world_.create(desk, 'e')]
        for (const each of [one, other]) yield* each.send({ _tag: 'ChargeRequested' })
        const before = yield* one.pending('charge')
        const crashes = Deferred.makeUnsafe<void>()
        const crashing = yield* Effect.forkChild(
          Effect.provideService(other.run('charge', { crash: true }), World, { act: () => Deferred.await(crashes) }),
        )
        // The other run begins by a turn, which it takes before the transaction does.
        yield* Effect.sleep(1)
        const service = leavesOpen(world_, handles)
        const running = yield* Effect.forkChild(Effect.provideService(one.run('charge'), World, service))
        yield* Deferred.await(service.within)
        // With no yield here the restart takes its turn before the run hears of its transaction.
        yield* Effect.yieldNow
        if (ends === 'a restart') yield* world_.restart
        else if (ends === 'a deploy') yield* world_.deploy({ ...desk })
        else yield* Effect.andThen(Deferred.succeed(crashes, undefined), Fiber.join(crashing))
        const exit = yield* Fiber.await(running)
        expect(yield* one.suspension).toBeNull()
        expect(yield* one.underWay('charge')).toEqual(before)
        expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      })).pipe(Effect.orDie)))
  }
}

// Bug 233.
test('a run that a restart cuts in its transaction sends nothing from its finalizer', () => {
  let service = { act: (): Effect.Effect<void> => Effect.void }
  const sender = program({
    state: Schema.Struct({ done: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.TaggedStruct('Done', {}),
    operation: Schema.TaggedStruct('Go', {}),
    projection: Schema.Boolean,
  })({
    name: 'Sender',
    keys: ['go'],
    init: () => ({ done: false }),
    update: () => () => ({ done: true }),
    work: ({ done }) => (done ? noWork : { go: { _tag: 'Go' as const } }),
    operations: {
      Go: operation.atLeastOnce(() =>
        Effect.suspend(() => service.act()).pipe(
          Effect.ensuring(send(note, 'n', { _tag: 'Set', value: 'sent' }, 'last')),
          Effect.as({ _tag: 'Done' as const }),
        )),
    },
    project: ({ done }) => done,
  })
  return Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const open = leavesOpen(world_, false)
    service = open
    const receiver = yield* world_.create(note, 'n')
    const running = yield* Effect.forkChild(Effect.flatMap(world_.create(sender, 's'), (one) => one.run('go')))
    yield* Deferred.await(open.within)
    yield* Effect.yieldNow
    yield* world_.restart
    yield* Fiber.await(running)
    expect(yield* receiver.projection).toBe('a')
  })).pipe(Effect.orDie))
})

const slowly = Effect.provideService(Scheduler.MaxOpsBeforeYield, 1)

// Bug 236. The run with a crash is slow to go on once its runner has ended, and a restart ends its process meanwhile.
test('a run with a crash whose process a restart has ended undoes no transaction of the next process', () =>
  Effect.runPromise(Effect.forEach(Array.from({ length: 40 }, (_, yields) => yields), (yields) =>
    rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const [one, other] = [yield* world_.create(desk, 'd'), yield* world_.create(desk, 'e')]
      for (const each of [one, other]) yield* each.send({ _tag: 'ChargeRequested' })
      const ran = Deferred.makeUnsafe<void>()
      const crash = Effect.provideService(other.run('charge', { crash: true }), World, { act: () => Effect.asVoid(Deferred.succeed(ran, undefined)) })
      const crashing = yield* Effect.forkChild(slowly(crash), { startImmediately: true })
      yield* Deferred.await(ran)
      const charge = yield* one.pending('charge')
      yield* Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
      yield* world_.restart
      const act = () => Effect.orDie(world_.transaction(Effect.replicateEffect(Effect.yieldNow, 40, { discard: true })))
      expect(yield* Effect.provideService(one.run(charge), World, { act })).toBe('Delivered')
      yield* Fiber.await(crashing)
    })).pipe(Effect.orDie), { concurrency: 20, discard: true })), 20_000)

test('a run with a crash whose process a restart has ended is given up as any act, while it waits for its turn', async () => {
  const beside = (yields: number) =>
    ended(rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const one = yield* world_.create(desk, 'd')
      yield* one.send({ _tag: 'ChargeRequested' })
      const ran = Deferred.makeUnsafe<void>()
      const crash = Effect.provideService(one.run('charge', { crash: true }), World, { act: () => Effect.asVoid(Deferred.succeed(ran, undefined)) })
      const crashing = yield* Effect.forkChild(slowly(crash), { startImmediately: true })
      yield* Deferred.await(ran)
      yield* Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
      yield* world_.restart
      const open = yield* Effect.forkChild(Effect.exit(world_.transaction(Effect.never)), { startImmediately: true })
      yield* Effect.replicateEffect(Effect.yieldNow, 60, { discard: true })
      yield* Fiber.interrupt(crashing)
      yield* Fiber.interrupt(open)
    })).pipe(Effect.orDie))
  expect(new Set(await Promise.all(Array.from({ length: 40 }, (_, yields) => beside(yields))))).toEqual(new Set([String(Exit.void)]))
}, 20_000)

// Bug 234.
test('two acts end the process at once, though another fiber asks for a transaction that never ends', async () => {
  const beside = (yields: number) =>
    ended(rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const first = yield* Effect.forkChild(slowly(world_.restart), { startImmediately: true })
      yield* Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
      yield* world_.restart
      yield* Effect.forkDetach(Effect.exit(world_.transaction(Effect.never)), { startImmediately: true })
      yield* Fiber.join(first)
    })))
  expect(new Set(await Promise.all(Array.from({ length: 40 }, (_, yields) => beside(yields))))).toEqual(new Set([String(Exit.void)]))
}, 20_000)

test('an act that ends the process is carried out though its caller gives it up', () =>
  Effect.runPromise(rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const one = yield* world_.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    const [runs, open] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()]
    const act = () => Effect.andThen(Deferred.succeed(runs, undefined), Effect.never)
    const running = yield* Effect.forkChild(Effect.provideService(one.run('charge'), World, { act }))
    yield* Deferred.await(runs)
    // The transaction holds the turn a while after it is undone, so that the restart waits for it as it is given up.
    const slow = Effect.onInterrupt(Effect.andThen(Deferred.succeed(open, undefined), Effect.never), () => Effect.sleep(20))
    const undone = yield* Effect.forkChild(world_.transaction(slow))
    yield* Deferred.await(open)
    const restarting = yield* Effect.forkChild(world_.restart, { startImmediately: true })
    yield* Effect.yieldNow
    yield* Fiber.interrupt(restarting)
    for (const fiber of [undone, running]) {
      const exit = yield* Effect.timeoutOption(Fiber.await(fiber), 1_000)
      expect(Option.isSome(exit) && Exit.isFailure(exit.value) && Cause.hasInterruptsOnly(exit.value.cause)).toBe(true)
    }
  })).pipe(Effect.orDie)))

test('a restart that fails is told, and holds back no later act nor the end of the scenario', async () => {
  const after = (goesOn: boolean) =>
    ended(rehearse.together(at, Effect.fnUntraced(function*(world_) {
      const rename = (from: string, to: string) => world_.sql`ALTER TABLE ${world_.sql(from)} RENAME TO ${world_.sql(to)}`
      yield* rename('effecttea_launch', 'elsewhere')
      const failed = yield* Effect.exit(world_.restart)
      expect(Exit.isFailure(failed) && !Cause.hasInterrupts(failed.cause)).toBe(true)
      if (!goesOn) return
      yield* rename('elsewhere', 'effecttea_launch')
      yield* world_.restart
      expect(yield* world_.transaction(Effect.succeed('goes on'))).toBe('goes on')
    })))
  expect(await Promise.all([after(true), after(false)])).toEqual([String(Exit.void), String(Exit.void)])
})

// The deploy is given up, so its caller tells nobody what it suspended. What it cuts is slow to be told, and tells it to no
// one either, since its caller may drop its exit.
for (const who of ['a run', 'a transaction of the test'] as const) {
  test(`${who} that a deploy given up cuts in its transaction leaves the suspensions of the deploy to the next act`, () =>
    Effect.runPromise(Effect.forEach([0, 1, 5, 20, 60], (yields) =>
      rehearse.together(at, Effect.fnUntraced(function*(world_) {
        const [one, other] = [yield* world_.create(desk, 'd'), yield* world_.create(desk, 'e')]
        for (const each of [one, other]) yield* each.send({ _tag: 'ChargeRequested' })
        const open = Deferred.makeUnsafe<void>()
        const act = () => Effect.orDie(world_.transaction(Effect.andThen(Deferred.succeed(open, undefined), Effect.never)))
        const cut = who === 'a run' ? Effect.provideService(one.run('charge'), World, { act }) : act()
        const running = yield* Effect.forkChild(slowly(Effect.asVoid(cut)))
        yield* Deferred.await(open)
        const broken = world_.deploy({ ...desk, work: () => { throw new Error('the new version dies') } })
        const deploying = yield* Effect.forkChild(broken, { startImmediately: true })
        yield* Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
        yield* Fiber.interrupt(deploying)
        const exit = yield* Fiber.await(deploying)
        yield* Fiber.await(running)
        const next = yield* Effect.exit(other.suspension)
        expect([String(exit), String(next)].filter((told) => told.includes("Desk 'e' is suspended"))).toHaveLength(1)
      })).pipe(Effect.orDie), { discard: true })))
}

test('no process begins once the scenario has ended, though a fiber asks for one as the end waits for its turn', async () => {
  const asked: Array<Exit.Exit<void>> = []
  const scenario = rehearse.together(at, Effect.fnUntraced(function*(world_) {
    const one = yield* world_.create(desk, 'd')
    yield* one.send({ _tag: 'ChargeRequested' })
    const open = Deferred.makeUnsafe<void>()
    const slow = Effect.onInterrupt(Effect.andThen(Deferred.succeed(open, undefined), Effect.never), () => Effect.sleep(20))
    yield* Effect.forkDetach(world_.transaction(slow))
    yield* Deferred.await(open)
    const broken = world_.deploy({ ...desk, work: () => { throw new Error('the new version dies') } })
    for (const ends of [world_.restart, broken]) {
      const later = Effect.andThen(Effect.sleep(5), Effect.exit(ends))
      yield* Effect.forkDetach(Effect.map(later, (exit) => void asked.push(exit)))
    }
  }))
  expect(await ended(scenario)).toBe(String(Exit.void))
  await Bun.sleep(20)
  expect(asked.map((exit) => Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause))).toEqual([true, true])
})

// Bug 234. The act that ends the process yields after each of its operations, so that the other fiber comes between two.
for (const who of ['the caller of a transaction that it undoes asks for another', 'another fiber asks for a transaction meanwhile'] as const) {
  test(`a restart and the end of the scenario come, though ${who}`, async () => {
    const again = who.startsWith('the caller')
    const beside = (restarts: boolean, yields: number) => {
      const after = Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
      const scenario = rehearse.together(at, Effect.fnUntraced(function*(world_) {
        yield* world_.handle(note, { keep })
        const open = Effect.exit(world_.transaction(Effect.never))
        const asks = again ? Effect.replicateEffect(open, 5, { discard: true }) : Effect.andThen(after, open)
        yield* Effect.forkDetach(Effect.provideService(Effect.asVoid(asks), Scheduler.MaxOpsBeforeYield, 2048), { startImmediately: true })
        if (again) yield* after
        if (restarts) yield* slowly(world_.restart)
      }))
      return ended(restarts ? scenario : slowly(scenario))
    }
    const all = Array.from({ length: 20 }, (_, yields) => [beside(true, yields), beside(false, yields)]).flat()
    expect(new Set(await Promise.all(all))).toEqual(new Set([String(Exit.void)]))
  }, 20_000)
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
