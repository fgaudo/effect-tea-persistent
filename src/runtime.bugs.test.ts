/**
 * The bugs open in the runtime and in the machine it steps, each by its number in `docs/bugs.md`. A fix makes its
 * test a `test`, and moves it to the file of the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as Clock from 'effect/Clock'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError, Statement } from 'effect/sql'
import { join } from 'node:path'
import { type Entities, operation, program, send, timer } from './program.ts'
import { launch } from './runtime.ts'
import { client } from './storage.test_databases.ts'

const keep = 'forever' as const

/** Runs `body` on a new database of SQLite, in a scope of its own. */
const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(client('sqlite'))))

const dropped = () => new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: null }) })

/** Counts to `until`, by an operation for each number. `Touch` changes nothing a caller reads. */
const counter = <R = never>(
  runner: () => Effect.Effect<Readonly<{ _tag: 'Counted' }>, never, R>,
  until = 1,
  name = 'Counter',
) =>
  program({
    state: Schema.Struct({ on: Schema.Boolean, count: Schema.Int, touched: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.TaggedUnion({ Go: {}, Touch: {} }),
    internal: Schema.TaggedStruct('Counted', {}),
    operation: Schema.TaggedStruct('Count', { at: Schema.Int }),
    projection: Schema.Int,
  })({
    name,
    keys: ['count'],
    init: () => ({ on: false, count: 0, touched: 0 }),
    update: (message) => (state) => {
      if (message._tag === 'Go') return { ...state, on: true }
      if (message._tag === 'Touch') return { ...state, touched: state.touched + 1 }
      return { ...state, count: state.count + 1, on: state.count + 1 < until }
    },
    work: ({ on, count }) => (on ? { count: { _tag: 'Count', at: count } as const } : {}),
    operations: { Count: operation(runner) },
    project: ({ count }) => count,
  })

const counted = { _tag: 'Counted' } as const

// Bug 135.
test.failing('two readings that wait past a step not reached leave the process running once the entity steps', async () => {
  const child = Bun.spawn(['bun', join(import.meta.dir, 'runtime.test_wake.ts')], {
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: 5_000,
    killSignal: 'SIGKILL',
  })
  const said = await new Response(child.stdout).text()
  expect(said).toBe('waiting\nended\n')
}, 20_000)

// Bug 136.
test.failing('a chain of operations that end at once goes on to its end', () =>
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

// Bug 137.
test.failing('an operation that sends within a transaction of the client starts no work of a step the transaction rolls back', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    let ran = 0
    const receiver = counter(() => Effect.sync(() => (ran++, counted)), 1, 'Receiver')
    const sender = counter<Entities>(() =>
      sql.withTransaction(Effect.andThen(send(receiver, 'r', { _tag: 'Go' }, 'go'), Effect.fail('rolled back'))).pipe(
        Effect.exit,
        Effect.as(counted),
      )
    )
    const runtime = yield* launch()
    const receivers = yield* runtime.deploy(receiver, { keep })
    const senders = yield* runtime.deploy(sender, { keep })
    yield* receivers.create('r', { requestId: 'create' })
    yield* senders.create('s', { requestId: 'create' })
    yield* senders.send('s', { _tag: 'Go' }, { requestId: 'go' })
    yield* runtime.settled
    expect({ ran, count: (yield* receivers.read('r'))?.projection }).toEqual({ ran: 0, count: 0 })
  })))

// Bug 138. A client whose `withTransaction` fails as it is told stands for two connections of a pool.
test.failing('an operation runs where two commits of one request fail, and the first one is heard of first', () =>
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

// Bug 139.
test.failing('a timer of one entity that catches up on a day holds back no timer of another', () =>
  run(Effect.gen(function*() {
    const alarms = yield* (yield* launch()).deploy(alarm((at) => at + 1_000), { keep })
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    yield* alarms.create('b', { requestId: 'create', flags: { at: now + 50 } })
    yield* alarms.create('a', { requestId: 'create', flags: { at: now - 86_400_000 } })
    yield* Effect.sleep(500)
    expect((yield* alarms.read('b'))?.projection).toBeGreaterThan(0)
  })))

// Bug 140. A sleep of the host counts no time while the host is suspended, so its length bounds how late a timer is.
test.failing('the waker reads the clock again within an hour, however far the next timer is', () =>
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

// Bug 141.
test.failing('a deploy given up while its restarts wait on the database runs again every operation interrupted', () =>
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

/** A loan of so many days, which holds its end as a timer or as a date of its state. */
const loan = (end: 'timer' | 'state') =>
  program({
    state: Schema.Struct({
      days: Schema.Int,
      until: Schema.NullOr(Schema.DateTimeUtcFromMillis),
      touched: Schema.Int,
    }),
    flags: Schema.Null,
    inbound: Schema.TaggedUnion({ Extend: { days: Schema.Int }, Touch: {} }),
    internal: Schema.TaggedStruct('Ended', {}),
    projection: Schema.Int,
  })({
    name: 'Loan',
    keys: ['end'],
    init: () => ({ days: 1, until: null, touched: 0 }),
    update: (message, { at }) => (state) => {
      if (message._tag === 'Touch') return { ...state, touched: state.touched + 1 }
      if (message._tag === 'Ended') return state
      const until = DateTime.addDuration(at, Duration.days(message.days))
      return { ...state, days: message.days, until: end === 'state' ? DateTime.toUtc(until) : null }
    },
    work: ({ days }) =>
      end === 'state'
        ? {}
        : { end: timer(DateTime.addDuration(DateTime.makeUnsafe(0), Duration.days(days + 100_000)), { _tag: 'Ended' } as const) },
    project: ({ touched }) => touched,
  })

const extendedTooFar = (end: 'timer' | 'state') =>
  run(Effect.gen(function*() {
    const loans = yield* (yield* launch()).deploy(loan(end), { keep })
    yield* loans.create('l', { requestId: 'create' })
    // The request may be refused. The next one is another caller's.
    yield* Effect.exit(loans.send('l', { _tag: 'Extend', days: 100_000_000 }, { requestId: 'extend' }))
    const touched = yield* Effect.exit(loans.send('l', { _tag: 'Touch' }, { requestId: 'touch' }))
    expect(Exit.isSuccess(touched) ? touched.value._tag : 'died').toBe('Accepted')
  }))

// Bug 142.
test.failing('a timer armed past the last date of a DateTime leaves its entity answering', () => extendedTooFar('timer'))

// Bug 143.
test.failing('a state whose schema does not decode what it encoded leaves its entity answering', () => extendedTooFar('state'))

// Bug 144.
test.failing('an operation that dies of a value no text shows suspends its entity', () =>
  run(Effect.gen(function*() {
    const groups = /(?<code>\d+)/.exec('error 42')!.groups
    const counters = yield* (yield* launch()).deploy(counter(() => Effect.die(groups)), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* Effect.sleep(100)
    expect((yield* counters.suspended).map(({ id }) => id)).toEqual(['c'])
  })))
