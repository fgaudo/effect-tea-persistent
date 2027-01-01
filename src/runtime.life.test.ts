/**
 * What a launch, a deploy, a drain and the waker keep beside a database that fails, a clock set back, a closing, or an
 * option or a time at its end. Each test runs on both dialects.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Clock from 'effect/Clock'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, Statement } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { create, type Entities, InvariantDefect, noWork, operation, program, reference, send, timer } from './program.ts'
import { launch, type Runtime } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { dialects, dropped, onHostClock, quiet, unquiet, within } from './runtime.test_shared.ts'

const keep = 'forever' as const

/** Runs `body` on a new database of each dialect, in a scope of its own, and logs nothing. */
const run = <A, E>(body: () => Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  unquiet(Effect.suspend(body), dialects)

const now = Effect.map(DateTime.now, DateTime.toEpochMillis)

/** Rings at the time of its flags, and `left` times in all, a millisecond of its own time apart. */
const alarm = program({
  state: Schema.Struct({ at: Schema.Int, left: Schema.Int }),
  flags: Schema.Struct({ at: Schema.Int, left: Schema.Int }),
  inbound: Schema.TaggedStruct('Touch', {}),
  internal: Schema.TaggedStruct('Rang', {}),
  projection: Schema.Int,
})({
  name: 'Alarm',
  keys: ['alarm'],
  init: (flags) => flags,
  update: (message) => (state) => (message._tag === 'Touch' ? state : { at: state.at + 1, left: state.left - 1 }),
  work: ({ at, left }) => (left > 0 ? { alarm: timer(DateTime.makeUnsafe(at), { _tag: 'Rang' } as const) } : noWork),
  project: ({ left }) => left,
})

type Mailed = Readonly<{ _tag: 'Sent' }> | Readonly<{ _tag: 'Unknown' }>

/** Sends `left` mails, one after the other, each at most once, and shows what became of each. */
const post = <const Name extends string, R = never>(name: Name, runner: () => Effect.Effect<Readonly<{ _tag: 'Sent' }>, never, R>) =>
  program({
    state: Schema.Struct({ left: Schema.Int, seen: Schema.Array(Schema.String) }),
    flags: Schema.Struct({ left: Schema.Int }),
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedUnion({ Sent: {}, Unknown: {} }),
    operation: Schema.TaggedStruct('Mail', { left: Schema.Int }),
    projection: Schema.Array(Schema.String),
  })({
    name,
    keys: ['mail'],
    init: ({ left }) => ({ left, seen: [] }),
    update: (message) => (state) =>
      message._tag === 'Touch' ? state : { left: state.left - 1, seen: [...state.seen, message._tag] },
    work: ({ left }) => (left > 0 ? { mail: { _tag: 'Mail', left } as const } : noWork),
    operations: { Mail: operation.atMostOnce((): Effect.Effect<Mailed, never, R> => runner(), (): Mailed => ({ _tag: 'Unknown' })) },
    project: ({ seen }) => seen,
  })
const sent = { _tag: 'Sent' } as const

/** Leaves the counter `c` in the database, with its operation under way as a crash leaves it. */
const interruptedCounter = Effect.gen(function*() {
  const scope = yield* Scope.make()
  const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
  const counters = yield* runtime.deploy(counter(() => Effect.never), { keep })
  yield* counters.create('c', { requestId: 'create' })
  yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
  yield* Scope.close(scope, Exit.void)
})

// A step owed at once was owed from 0, which is later than this clock, and so waited for a retry that no one let pass.
test('a launch one millisecond before 1970 restarts at once the entities that hold an operation', () =>
  run(() => Effect.gen(function*() {
    yield* TestClock.setTime(-1)
    const mail = post('Mail', () => Effect.never)
    const scope = yield* Scope.make()
    const older = yield* (yield* Effect.provideService(launch(), Scope.Scope, scope)).deploy(mail, { keep })
    yield* older.create('m', { requestId: 'create', flags: { left: 1 } })
    yield* Scope.close(scope, Exit.void)
    const mails = yield* (yield* launch()).deploy(mail, { keep })
    expect((yield* mails.read('m'))?.projection).toEqual(['Unknown'])
  }).pipe(Effect.provide(TestClock.layer()))))

// The waker begins another round at once while a timer fired in the last one, and that round fires `bad` again.
test('a fire that fails in the database is tried again after the retry, though another entity catches up', () =>
  run(() => Effect.gen(function*() {
    let tried = 0
    const failing: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        const [text, parameters] = statement.compile()
        if (!text.includes('UPDATE effecttea_entities') || !parameters.includes('bad')) return Effect.succeed(statement)
        tried++
        return Effect.die(dropped())
      })
    const runtime = yield* launch({ retry: { millis: 60_000 } })
    const alarms = yield* runtime.deploy(alarm, { keep }).pipe(Effect.provideService(Statement.CurrentTransformer, failing))
    yield* alarms.create('good', { requestId: 'create', flags: { at: 0, left: 20 } })
    yield* alarms.create('bad', { requestId: 'create', flags: { at: 0, left: 1 } })
    while ((yield* alarms.read('good'))?.projection !== 0) yield* Effect.sleep(10)
    // The creation of `bad` may wake the waker once more.
    expect(tried).toBeLessThanOrEqual(2)
  })))

test('a clock set back fires no timer early, and fires each at its time, at the first and the last dates too', () =>
  run(() => Effect.gen(function*() {
    const real = yield* Clock.Clock
    let back = 0
    const clock: Clock.Clock = {
      currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe() - back,
      currentTimeMillis: Effect.map(real.currentTimeMillis, (millis) => millis - back),
      currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe() - BigInt(back) * 1_000_000n,
      currentTimeNanos: Effect.map(real.currentTimeNanos, (nanos) => nanos - BigInt(back) * 1_000_000n),
      monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: real.monotonicTimeNanos,
      sleep: (duration) => real.sleep(duration),
    }
    yield* Effect.gen(function*() {
      const alarms = yield* (yield* launch()).deploy(alarm, { keep })
      const make = (id: string, at: number) => alarms.create(id, { requestId: 'create', flags: { at, left: 1 } })
      const rang = Effect.map(
        Effect.forEach(['first', 'before', 'after', 'last'], (id) => alarms.read(id)),
        (read) => read.map((reading) => reading?.projection === 0),
      )
      yield* make('first', -8.64e15)
      yield* make('last', 8.64e15)
      yield* make('before', (yield* now) + 50)
      back = 300
      yield* make('after', (yield* now) + 50)
      yield* Effect.sleep(200)
      expect(yield* rang).toEqual([true, false, true, false])
      yield* Effect.sleep(300)
      expect(yield* rang).toEqual([true, true, true, false])
    }).pipe(Effect.provideService(Clock.Clock, clock))
  })))

test('a retry, a sweep, a drain and a keep of the longest time are served, and close at once', () =>
  run(() => Effect.gen(function*() {
    const longest = { millis: Number.MAX_SAFE_INTEGER }
    const scope = yield* Scope.make()
    const launching = launch({ retry: longest, sweep: longest, drain: longest })
    const runtime = yield* Effect.provideService(launching, Scope.Scope, scope)
    const counters = yield* runtime.deploy(counter(() => Effect.succeed(counted)), { keep: longest })
    yield* counters.create('c', { requestId: 'create' })
    // The retry of a request is given its reply, and applies nothing.
    for (let time = 0; time < 2; time++) yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* runtime.settled
    expect([yield* counters.sweep, (yield* counters.read('c'))?.projection]).toEqual([0, 1])
    expect(yield* within(2_000, Effect.as(Scope.close(scope, Exit.void), 'closed'))).toBe('closed')
  })))

test('a deploy that waits for its restarts dies once the scope closes, and the next process deploys', () =>
  run(() => Effect.gen(function*() {
    yield* interruptedCounter
    const failing: Statement.Transformer = (statement) =>
      statement.compile()[0].includes('due IS NULL') ? Effect.die(dropped()) : Effect.succeed(statement)
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const deploying = yield* Effect.forkChild(Effect.exit(runtime.deploy(counter(() => Effect.never), { keep })).pipe(
      Effect.provideService(Statement.CurrentTransformer, failing),
    ))
    yield* Effect.sleep(80)
    expect(deploying.pollUnsafe()).toBeUndefined()
    yield* Scope.close(scope, Exit.void)
    const exit = yield* within(1_000, Fiber.join(deploying))
    const died = exit !== undefined && Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
    expect(died instanceof InvariantDefect && died.reason).toBe("the runtime has closed, and restarts no entity of 'Counter'")
    const next = yield* launch()
    const counters = yield* next.deploy(counter(() => Effect.succeed(counted)), { keep })
    yield* next.settled
    expect((yield* counters.read('c'))?.projection).toBe(1)
  })))

// The mail of the first entity creates the second, whose own mails the process stores and leaves. The next process sends
// them, one after the other.
test('a planned stop loses no mail of a chain across two entities, and leaves none unknown, while the database fails', () =>
  onHostClock(Effect.gen(function*() {
    const Second = reference<ReturnType<typeof post<'Second'>>>('Second')
    const database = { down: false, refused: 0 }
    const failing: Statement.Transformer = (statement) =>
      Effect.suspend(() => (database.down ? (database.refused++, Effect.die(dropped())) : Effect.succeed(statement)))
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ drain: { millis: 10_000 } }), Scope.Scope, scope)
    const starting: Effect.Effect<typeof sent, never, Entities> = Effect.sleep(20).pipe(
      Effect.andThen(create(Second, 's', 'create', { left: 3 })),
      Effect.as(sent),
    )
    let mails = 0
    const mailing = Effect.andThen(Effect.sleep(20), Effect.sync(() => (mails++, sent)))
    const deploys = (on: Runtime) =>
      Effect.all([on.deploy(post('First', () => starting), { keep }), on.deploy(post('Second', () => mailing), { keep })])
    const [first, second] = yield* Effect.provideService(deploys(runtime), Statement.CurrentTransformer, failing)
    yield* first.create('f', { requestId: 'create', flags: { left: 1 } })
    database.down = true
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* quiet
    // The closing has begun, so only the creation that the mail makes is left to ask the database.
    database.refused = 0
    while (database.refused === 0 && closing.pollUnsafe() === undefined) yield* Effect.sleep(1)
    database.down = false
    yield* Fiber.join(closing)
    const shown = Effect.map(Effect.all([first.read('f'), second.read('s')]), (read) => read.map((one) => one?.projection))
    expect([yield* shown, mails]).toEqual([[['Sent'], []], 0])
    expect(database.refused).toBeGreaterThan(0)
    const next = yield* launch()
    yield* deploys(next)
    yield* next.settled
    expect([yield* shown, mails]).toEqual([[['Sent'], ['Sent', 'Sent', 'Sent']], 3])
  })))

// A layer builds the runtime in a region no interruption divides, and its operations and its waker are still stopped.
test('a runtime launched and deployed in an uninterruptible region closes, and interrupts its operations', () =>
  run(() => Effect.gen(function*() {
    const scope = yield* Scope.make()
    const begun = yield* Deferred.make<void>()
    let interrupted = 0
    const waits = Effect.andThen(Deferred.succeed(begun, undefined), Effect.never)
    const runner = () => Effect.onInterrupt(waits, () => Effect.sync(() => interrupted++))
    yield* Effect.uninterruptible(Effect.gen(function*() {
      const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
      const counters = yield* runtime.deploy(counter(runner), { keep })
      yield* counters.create('c', { requestId: 'create' })
      yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    }))
    yield* Deferred.await(begun)
    expect(yield* within(1_000, Effect.as(Scope.close(scope, Exit.void), 'closed'))).toBe('closed')
    expect(interrupted).toBe(1)
  })))
