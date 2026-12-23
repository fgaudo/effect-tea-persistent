/**
 * What the fibers of `runtime.ts` keep where a run, a step or a timer meets another, or where a caller
 * gives up. The tests run on SQLite and on the host's clock, since each rests on what one stack or one sleep of the host
 * does.
 */
import { expect, test } from 'bun:test'
import * as Clock from 'effect/Clock'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError, Statement } from 'effect/sql'
import { create, type Entities, operation, program, reference, timer } from './program.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { launch } from './runtime.ts'
import { batch } from './storage.ts'
import { client } from './storage.test_databases.ts'

const keep = 'forever' as const

/** Runs `body` on a new database of SQLite, in a scope of its own. */
const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(client('sqlite'))))

const dropped = () => new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: null }) })

// One fiber starts the runs, on its own stack, so a chain of steps and runs that never wait nests nothing. A run ends
// in a step of its own entity, which waits for the step that started it, so only a chain across entities would nest.
test('a chain of operations that end at once goes on to its end', () =>
  run(Effect.gen(function*() {
    const until = 8_000
    const counters = yield* (yield* launch()).deploy(counter(() => Effect.succeed(counted), until), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    // The chain is over once two readings, a wait apart, give one count.
    let before = -1
    let count = (yield* counters.read('c'))!.projection
    while (count !== before) {
      yield* Effect.sleep(200)
      before = count
      count = (yield* counters.read('c'))!.projection
    }
    expect(count).toBe(until)
  })), 60_000)

test('a chain of entities that each create the next goes on to its end', () =>
  run(Effect.gen(function*() {
    const last = 5_000
    const Link = reference<Linked>('Link')
    const link = linked((at) =>
      at === last ? Effect.succeed(counted) : Effect.as(create(Link, `l${at + 1}`, 'next', { at: at + 1 }), counted))
    const runtime = yield* launch()
    const links = yield* runtime.deploy(link, { keep })
    yield* links.create('l0', { requestId: 'create', flags: { at: 0 } })
    yield* runtime.settled
    expect((yield* links.read(`l${last}`))?.projection).toBe(true)
  })), 60_000)

test('a runner that throws, and gives no effect, suspends its entity, and the operations of others run on', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const throwing = yield* runtime.deploy(
      counter(() => {
        throw new Error('the runner throws')
      }, 1, 'Throwing'),
      { keep },
    )
    const counters = yield* runtime.deploy(counter(() => Effect.succeed(counted)), { keep })
    yield* throwing.create('t', { requestId: 'create' })
    yield* counters.create('c', { requestId: 'create' })
    yield* throwing.send('t', { _tag: 'Go' }, { requestId: 'go' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* runtime.settled
    expect((yield* throwing.suspended).map(({ id }) => id)).toEqual(['t'])
    expect((yield* counters.read('c'))?.projection).toBe(1)
  })))

// The second step waits for the first, whose commit fails, and finds no run the first one claimed. A client whose
// `withTransaction` fails as it is told stands for two connections of a pool.
test('an operation runs where two commits of one request fail, and the first one is heard of first', () =>
  run(Effect.gen(function*() {
    const real = yield* SqlClient.SqlClient
    const first = yield* Deferred.make<void>()
    const second = yield* Deferred.make<void>()
    const plan: Array<'rolled back' | 'committed'> = []
    const withTransaction = <R, E, A>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | SqlError.SqlError, R> =>
      Effect.suspend(() => {
        const next = plan.shift()
        if (next === undefined) return real.withTransaction(effect)
        return next === 'rolled back'
          ? Effect.exit(real.withTransaction(Effect.andThen(effect, Effect.fail(dropped())))).pipe(
            Effect.andThen(Deferred.await(first)),
            Effect.andThen(Effect.fail(dropped())),
          )
          : real.withTransaction(effect).pipe(
            Effect.andThen(Deferred.await(second)),
            Effect.andThen(Effect.fail(dropped())),
          )
      })
    const sql = new Proxy(real, {
      get: (target, property) => property === 'withTransaction' ? withTransaction : Reflect.get(target, property),
    })
    let ran = 0
    yield* Effect.gen(function*() {
      const counters = yield* (yield* launch()).deploy(counter(() => Effect.sync(() => (ran++, counted))), { keep })
      yield* counters.create('c', { requestId: 'create' })
      plan.push('rolled back', 'committed')
      const go = Effect.exit(counters.send('c', { _tag: 'Go' }, { requestId: 'go' }))
      const one = yield* Effect.forkChild(go)
      yield* Effect.sleep(20)
      const two = yield* Effect.forkChild(go)
      yield* Effect.sleep(20)
      yield* Deferred.succeed(first, undefined)
      yield* Fiber.join(one)
      yield* Deferred.succeed(second, undefined)
      yield* Fiber.join(two)
      // The waker owes the entity a step, which it takes within `retry`.
      yield* Effect.sleep(300)
      expect({ ran, count: (yield* counters.read('c'))?.projection }).toEqual({ ran: 1, count: 1 })
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql))
  })))

/** An entity of a chain, which runs one operation at its creation, given its place in the chain. */
const linked = (runner: (at: number) => Effect.Effect<Readonly<{ _tag: 'Counted' }>, never, Entities>) =>
  program({
    state: Schema.Struct({ at: Schema.Int, done: Schema.Boolean }),
    flags: Schema.Struct({ at: Schema.Int }),
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedStruct('Counted', {}),
    operation: Schema.TaggedStruct('Next', { at: Schema.Int }),
    projection: Schema.Boolean,
  })({
    name: 'Link',
    keys: ['next'],
    init: ({ at }) => ({ at, done: false }),
    update: (message) => (state) => (message._tag === 'Touch' ? state : { ...state, done: true }),
    work: ({ at, done }) => (done ? {} : { next: { _tag: 'Next', at } as const }),
    operations: { Next: operation(({ at }) => runner(at)) },
    project: ({ done }) => done,
  })
type Linked = ReturnType<typeof linked>

/** Rings at the time of its flags, and then at each time `next` gives, until it gives none. */
const alarm = (next: (at: number) => number | null) =>
  program({
    state: Schema.Struct({ at: Schema.NullOr(Schema.Int), rung: Schema.Int }),
    flags: Schema.Struct({ at: Schema.Int }),
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedStruct('Rang', {}),
    projection: Schema.Int,
  })({
    name: 'Alarm',
    keys: ['alarm'],
    init: ({ at }) => ({ at, rung: 0 }),
    update: (message) => (state) =>
      message._tag === 'Touch' || state.at === null ? state : { at: next(state.at), rung: state.rung + 1 },
    work: ({ at }) => (at === null ? {} : { alarm: timer(DateTime.makeUnsafe(at), { _tag: 'Rang' } as const) }),
    project: ({ rung }) => rung,
  })

// A round fires one timer of each entity.
test('a timer of one entity that catches up on a day holds back no timer of another', () =>
  run(Effect.gen(function*() {
    const alarms = yield* (yield* launch()).deploy(alarm((at) => at + 1_000), { keep })
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    yield* alarms.create('b', { requestId: 'create', flags: { at: now + 50 } })
    yield* alarms.create('a', { requestId: 'create', flags: { at: now - 86_400_000 } })
    yield* Effect.sleep(500)
    expect((yield* alarms.read('b'))?.projection).toBeGreaterThan(0)
  })))

// A round reads one page of the due timers, and the next round the page after it.
test('more entities that catch up than a page of the due timers hold back no other timer', () =>
  run(Effect.gen(function*() {
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    const alarms = yield* (yield* launch()).deploy(alarm((at) => at + 1_000), { keep })
    yield* alarms.create('z', { requestId: 'create', flags: { at: now + 2_000 } })
    for (let one = 0; one <= batch; one++) {
      yield* alarms.create(`a${one}`, { requestId: 'create', flags: { at: now - 86_400_000 } })
    }
    yield* Effect.sleep(2_500)
    expect((yield* alarms.read('z'))?.projection).toBeGreaterThan(0)
  })), 20_000)

// A sleep of the host counts no time while the host is suspended, so its length bounds how late a timer is.
test('the waker reads the clock again within an hour, however far the next timer is', () =>
  run(Effect.gen(function*() {
    const real = yield* Clock.Clock
    const slept: Array<number> = []
    const clock: Clock.Clock = {
      currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe(),
      currentTimeMillis: real.currentTimeMillis,
      currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
      currentTimeNanos: real.currentTimeNanos,
      monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: real.monotonicTimeNanos,
      sleep: (duration) => Effect.suspend(() => (slept.push(Duration.toMillis(duration)), Effect.never)),
    }
    yield* Effect.gen(function*() {
      const alarms = yield* (yield* launch({ sweep: 'none' })).deploy(alarm(() => null), { keep })
      const now = DateTime.toEpochMillis(yield* DateTime.now)
      yield* alarms.create('a', { requestId: 'create', flags: { at: now + 86_400_000 } })
    }).pipe(Effect.provideService(Clock.Clock, clock))
    yield* Effect.sleep(50)
    expect(slept.length).toBeGreaterThan(0)
    expect(Math.max(...slept)).toBeLessThanOrEqual(3_600_000)
  })))

// The restarts are steps the waker owes, so they are none of the deploy's caller to give up.
test('a deploy given up while its restarts wait on the database runs again every operation interrupted', () =>
  run(Effect.gen(function*() {
    const before = yield* Scope.make()
    const old = yield* Effect.flatMap(launch(), (runtime) => runtime.deploy(counter(() => Effect.never), { keep })).pipe(
      Effect.provideService(Scope.Scope, before),
    )
    for (const id of ['a', 'b', 'c']) {
      yield* old.create(id, { requestId: 'create' })
      yield* old.send(id, { _tag: 'Go' }, { requestId: 'go' })
    }
    yield* Scope.close(before, Exit.void)
    let ran = 0
    // The database is down from the restart of `b` on, until the deploy is given up.
    const database = { down: false, met: false }
    const failing: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        const [text, parameters] = statement.compile()
        if (!database.met && text.includes('SELECT state, version') && parameters.includes('b')) {
          database.down = database.met = true
        }
        return database.down ? Effect.die(dropped()) : Effect.succeed(statement)
      })
    const runtime = yield* launch()
    const next = counter(() => Effect.sync(() => (ran++, counted)))
    const deployed = yield* Effect.exit(Effect.timeout(runtime.deploy(next, { keep }), 200)).pipe(
      Effect.provideService(Statement.CurrentTransformer, failing),
    )
    expect({ given: deployed._tag, met: database.met }).toEqual({ given: 'Failure', met: true })
    database.down = false
    yield* Effect.sleep(500)
    expect(ran).toBe(3)
  })))

// The transaction holds the one connection, which the step that owns the entity waits for.
test('a call within a transaction of the client is refused while another step owns its entity and waits for the connection', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const counters = yield* (yield* launch()).deploy(counter(() => Effect.never), { keep })
    yield* counters.create('c', { requestId: 'create' })
    const touch = (requestId: string) => counters.send('c', { _tag: 'Touch' }, { requestId })
    const opened = yield* Deferred.make<void>()
    const step = yield* Effect.forkChild(Effect.andThen(Deferred.await(opened), touch('owner')))
    const exit = yield* Effect.exit(sql.withTransaction(Effect.gen(function*() {
      yield* Deferred.succeed(opened, undefined)
      yield* Effect.sleep(20)
      return yield* touch('within')
    }))).pipe(Effect.timeoutOption('2 seconds'))
    expect(Option.isSome(exit) && Exit.isFailure(exit.value)).toBe(true)
    expect(yield* Fiber.join(step)).toEqual({ _tag: 'Accepted' })
  })))
