/**
 * What the fibers of `runtime.ts` keep where a run, a step or a timer meets another, or where a caller
 * gives up. The tests run on SQLite and on the host's clock, since each rests on what one stack or one sleep of the host
 * does.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import * as Clock from 'effect/Clock'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError, Statement } from 'effect/sql'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Process from './process.ts'
import { create, Entities, operation, program, reference, timer } from './program.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { dropped, unquiet } from './runtime.test_shared.ts'
import { launch, launchProbed } from './runtime.ts'
import { batch, createTables } from './storage.ts'
import { client } from './storage.test_databases.ts'

const keep = 'forever' as const

// One fiber starts the runs, on its own stack, so a chain of steps and runs that never wait nests nothing. A run ends
// in a step of its own entity, which waits for the step that started it, so only a chain across entities would nest.
test('a chain of operations that end at once goes on to its end', () =>
  unquiet(Effect.gen(function*() {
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
  unquiet(Effect.gen(function*() {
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
  unquiet(Effect.gen(function*() {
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
  unquiet(Effect.gen(function*() {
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
  unquiet(Effect.gen(function*() {
    const alarms = yield* (yield* launch()).deploy(alarm((at) => at + 1_000), { keep })
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    yield* alarms.create('b', { requestId: 'create', flags: { at: now + 50 } })
    yield* alarms.create('a', { requestId: 'create', flags: { at: now - 86_400_000 } })
    yield* Effect.sleep(500)
    expect((yield* alarms.read('b'))?.projection).toBeGreaterThan(0)
  })))

// A round reads one page of the due timers, and the next round the page after it.
test('more entities that catch up than a page of the due timers hold back no other timer', () =>
  unquiet(Effect.gen(function*() {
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
  unquiet(Effect.gen(function*() {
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
  unquiet(Effect.gen(function*() {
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
  unquiet(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const counters = yield* (yield* launch()).deploy(counter(() => Effect.never), { keep })
    yield* counters.create('c', { requestId: 'create' })
    const touch = (requestId: string) => counters.send('c', { _tag: 'Touch' }, { requestId })
    const opened = yield* Deferred.make<void>()
    const step = yield* Effect.forkChild(Effect.andThen(Deferred.await(opened), touch('owner')))
    // Two checks refuse them, since a `send` may join a transaction of the runtime's and a `resume` joins none.
    const failed = yield* sql.withTransaction(Effect.gen(function*() {
      yield* Deferred.succeed(opened, undefined)
      yield* Effect.sleep(20)
      const sent = yield* Effect.exit(touch('within'))
      return [Exit.isFailure(sent), Exit.isFailure(yield* Effect.exit(counters.resume('c')))]
    })).pipe(Effect.timeoutOption('2 seconds'))
    expect(Option.getOrUndefined(failed)).toEqual([true, true])
    expect(yield* Fiber.join(step)).toEqual({ _tag: 'Accepted' })
  })))

/** Sends one `Give` to each entity of `to` in turn, `left` in all, and counts what it is given. */
const peer = program({
  state: Schema.Struct({ to: Schema.Array(Schema.String), left: Schema.Int, got: Schema.Int }),
  flags: Schema.Struct({ to: Schema.Array(Schema.String), left: Schema.Int }),
  inbound: Schema.TaggedStruct('Give', {}),
  internal: Schema.TaggedStruct('Sent', {}),
  operation: Schema.TaggedStruct('Send', { to: Schema.String, at: Schema.Int }),
  projection: Schema.Struct({ left: Schema.Int, got: Schema.Int }),
})({
  name: 'Peer',
  keys: ['send'],
  init: ({ to, left }) => ({ to, left, got: 0 }),
  update: (message) => (state) =>
    message._tag === 'Give' ? { ...state, got: state.got + 1 } : { ...state, left: state.left - 1 },
  work: ({ to, left }) => (left > 0 ? { send: { _tag: 'Send', to: to[left % to.length]!, at: left } as const } : {}),
  operations: {
    Send: operation(({ to }): Effect.Effect<Readonly<{ _tag: 'Sent' }>, never, Entities> =>
      Effect.gen(function*() {
        yield* (yield* Entities).send(reference<typeof peer>('Peer'), to, { _tag: 'Give' }, 'give')
        return { _tag: 'Sent' } as const
      })
    ),
  },
  project: ({ left, got }) => ({ left, got }),
})

// A step of one entity never waits for the owner of another, so two that send to each other close no cycle.
test('two entities that send to each other and to themselves at once give each message once, while commits are given as failed', () =>
  unquiet(Effect.gen(function*() {
    let commits = 0
    const runtime = yield* launchProbed({
      retry: { millis: 1 },
      probe: (point) =>
        Effect.suspend(() => (point === 'AfterCommit' && ++commits % 5 === 0 ? Effect.die(dropped()) : Effect.void)),
    })
    const peers = yield* runtime.deploy(peer, { keep })
    const create = (id: string) =>
      Effect.retry(peers.create(id, { requestId: 'create', flags: { to: ['a', 'b'], left: 40 } }), { times: 5 })
    yield* Effect.all([create('a'), create('b')], { concurrency: 'unbounded' })
    yield* runtime.settled
    expect(commits).toBeGreaterThan(160)
    expect((yield* peers.read('a'))?.projection).toEqual({ left: 0, got: 40 })
    expect((yield* peers.read('b'))?.projection).toEqual({ left: 0, got: 40 })
  })))

// A message to an entity that is not stored is a step of the process too, and the cheapest one.
test('an at-most-once operation that runs while the process steps more entities than it remembers is given no unknown', () =>
  unquiet(Effect.gen(function*() {
    const go = yield* Deferred.make<void>()
    let ran = 0
    const once = program({
      state: Schema.Struct({ ended: Schema.NullOr(Schema.String), touched: Schema.Int }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Touch', {}),
      internal: Schema.TaggedUnion({ Done: {}, Unknown: {} }),
      operation: Schema.TaggedStruct('Act', {}),
      projection: Schema.NullOr(Schema.String),
    })({
      name: 'Once',
      keys: ['act'],
      init: () => ({ ended: null, touched: 0 }),
      update: (message) => (state) =>
        message._tag === 'Touch' ? { ...state, touched: state.touched + 1 } : { ...state, ended: message._tag },
      work: ({ ended }) => (ended === null ? { act: { _tag: 'Act' } as const } : {}),
      operations: {
        Act: operation.atMostOnce(
          () => Effect.suspend(() => (ran++, Effect.as(Deferred.await(go), { _tag: 'Done' } as const))),
          (): Readonly<{ _tag: 'Done' | 'Unknown' }> => ({ _tag: 'Unknown' }),
        ),
      },
      project: ({ ended }) => ended,
    })
    const runtime = yield* launch()
    const acts = yield* runtime.deploy(once, { keep })
    yield* acts.create('o', { requestId: 'create' })
    for (let other = 0; other <= 10_000; other++) {
      yield* acts.send(`n${other}`, { _tag: 'Touch' }, { requestId: 'touch' })
    }
    yield* acts.send('o', { _tag: 'Touch' }, { requestId: 'touch' })
    expect((yield* acts.read('o'))?.projection).toBe(null)
    yield* Deferred.succeed(go, undefined)
    yield* runtime.settled
    expect({ ran, ended: (yield* acts.read('o'))?.projection }).toEqual({ ran: 1, ended: 'Done' })
  })), 20_000)

// What a process holds of its entities shows in no answer, so the test reads it off a process with no host.
test('a thousand sends given up while they wait for the owner of their entity leave nothing in the process', () =>
  unquiet(Effect.gen(function*() {
    yield* createTables([])
    const go = yield* Deferred.make<void>()
    const held = yield* Deferred.make<void>()
    let holding = false
    const process = yield* Process.make({
      sql: yield* SqlClient.SqlClient,
      now: DateTime.now,
      retry: 1,
      probe: () => holding ? Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(go)) : Effect.void,
      perform: () => {},
      stepped: () => Effect.void,
      passed: () => {},
      failed: () => Effect.void,
      stop: () => {},
    })
    const deployment = yield* Process.deployed(process, counter(() => Effect.never), false)
    const counters = Process.handleOf(process, deployment, undefined)
    yield* counters.create('c', { requestId: 'create' })
    holding = true
    const owner = yield* Effect.forkChild(counters.send('c', { _tag: 'Touch' }, { requestId: 'owner' }))
    yield* Deferred.await(held)
    const waiting: Array<Fiber.Fiber<unknown, unknown>> = []
    for (let one = 0; one < 1_000; one++) {
      waiting.push(yield* Effect.forkChild(counters.send('c', { _tag: 'Touch' }, { requestId: `w${one}` })))
    }
    yield* Effect.sleep(20)
    expect([...process.entities.values()].map(({ holders }) => holders)).toEqual([1_001])
    yield* Fiber.interruptAll(waiting)
    expect([...process.entities.values()].map(({ holders }) => holders)).toEqual([1])
    yield* Deferred.succeed(go, undefined)
    yield* Fiber.join(owner)
    expect({ entities: process.entities.size, owed: deployment.owed.size }).toEqual({ entities: 0, owed: 0 })
    expect((yield* counters.inspect('c'))?.state).toEqual({ on: false, count: 0, touched: 1 })
  })))

// Another process of the host raises the number of the launch once the deploy's transaction has committed, as the waker
// begins its first round. On SQLite that round runs on the stack of the deploy, and is refused before the sweep is forked.
test('a deploy that a newer launch refuses leaves no fiber asleep', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'effecttea-refused-'))
  const filename = join(folder, 'db.sqlite')
  const body = Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      const counters = yield* (yield* launch({ sweep: 'none' })).deploy(counter(() => Effect.never), { keep })
      yield* counters.create('c', { requestId: 'create' })
      yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    }))
    const other = new Database(filename)
    const clock = yield* Clock.Clock
    let raised = false
    let asleep = 0
    const watched: Clock.Clock = Object.assign(Object.create(clock) as Clock.Clock, {
      currentTimeMillisUnsafe: () => {
        if (!raised) other.run('UPDATE effecttea_launch SET newest = newest + 1')
        raised = true
        return clock.currentTimeMillisUnsafe()
      },
      sleep: (duration: Duration.Duration) =>
        Effect.suspend(() => (asleep++, Effect.ensuring(clock.sleep(duration), Effect.sync(() => void asleep--)))),
    })
    const runtime = yield* launch()
    const deploying = runtime.deploy(counter(() => Effect.never), { keep })
    const deployed = yield* Effect.exit(Effect.provideService(deploying, Clock.Clock, watched))
    yield* Effect.sleep(100)
    expect([raised, deployed._tag, asleep]).toEqual([true, 'Failure', 0])
  })
  await Effect.runPromise(Effect.scoped(body).pipe(Effect.provide([SqliteClient.layer({ filename }), Logger.layer([])])))
    .finally(() => rmSync(folder, { recursive: true }))
}, 10_000)
