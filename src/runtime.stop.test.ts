/**
 * What the stop of a process does to the runs under way: a closing, a closing that drains, and a newer launch. The stop
 * interrupts every run at once, and records the end of none.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, Statement } from 'effect/sql'
import { type Entities, operation, program, reference, send } from './program.ts'
import * as Process from './process.ts'
import { launch, Unavailable } from './runtime.ts'
import { unquiet } from './runtime.test_shared.ts'
import { createTables } from './storage.ts'

const receiver = program({
  state: Schema.Struct({ told: Schema.Int }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Tell', {}),
  projection: Schema.Struct({ told: Schema.Int }),
})({
  name: 'Receiver',
  init: () => ({ told: 0 }),
  update: () => ({ told }) => ({ told: told + 1 }),
  project: (state) => state,
})

/** Holds one operation from its creation, which sends to the receiver and may run again. `ends` makes its end of the send. */
const askerThat = (ends: (sent: Effect.Effect<unknown, never, Entities>) => Effect.Effect<unknown, never, Entities>) => program({
  state: Schema.Struct({ seen: Schema.Int, known: Schema.NullOr(Schema.Boolean) }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('See', {}),
  internal: Schema.TaggedStruct('Asked', { known: Schema.Boolean }),
  operation: Schema.TaggedStruct('Ask', {}),
  projection: Schema.Struct({ seen: Schema.Int, known: Schema.NullOr(Schema.Boolean) }),
})({
  name: 'Asker',
  keys: ['ask'],
  init: () => ({ seen: 0, known: null }),
  update: (message) => (state) =>
    message._tag === 'See' ? { ...state, seen: state.seen + 1 } : { ...state, known: message.known },
  work: ({ known }) => known === null ? { ask: { _tag: 'Ask' } as const } : {},
  operations: {
    Ask: operation.atLeastOnce(() =>
      Effect.map(ends(send(reference<typeof receiver>('Receiver'), 'r', { _tag: 'Tell' }, 'tell')), (how) =>
        ({ _tag: 'Asked', known: how !== 'given up' }) as const)
    ),
  },
  project: (state) => state,
})

/** Holds one operation from its creation, whose runner cleans up by `cleaning` once it is interrupted. */
const cleanerBy = (cleaning: Effect.Effect<unknown, never, Entities>) => program({
  state: Schema.Struct({ busy: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Nothing', {}),
  internal: Schema.TaggedStruct('Cleaned', {}),
  operation: Schema.TaggedStruct('Clean', {}),
  projection: Schema.Struct({ busy: Schema.Boolean }),
})({
  name: 'Cleaner',
  keys: ['clean'],
  init: () => ({ busy: true }),
  update: (message) => (state) => message._tag === 'Nothing' ? state : { busy: false },
  work: ({ busy }) => busy ? { clean: { _tag: 'Clean' } as const } : {},
  operations: {
    Clean: operation.atLeastOnce(() => Effect.onInterrupt(Effect.never, () => cleaning)),
  },
  project: (state) => state,
})

const cleaner = cleanerBy(Effect.sleep('50 millis'))

// A stop that interrupted the fibers of a process still running would let their finalizers send.
test('a run that a closing cuts sends nothing from its finalizers', () =>
  unquiet(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const receiving = yield* runtime.deploy(receiver, { keep: 'forever' })
    yield* receiving.create('r', { requestId: 'c' })
    const telling = Effect.exit(send(reference<typeof receiver>('Receiver'), 'r', { _tag: 'Tell' }, 'tell'))
    const cleaning = yield* runtime.deploy(cleanerBy(telling), { keep: 'forever' })
    yield* cleaning.create('b', { requestId: 'c' })
    yield* Effect.sleep('20 millis')
    yield* Scope.close(scope, Exit.void)
    expect((yield* receiving.read('r'))?.projection).toEqual({ told: 0 })
  }), ['sqlite', 'pg']))

test('the closing waits for the finalizer of an operation that it interrupts', () =>
  unquiet(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    let cleaned = false
    const cleaning = Effect.andThen(Effect.sleep('50 millis'), Effect.sync(() => void (cleaned = true)))
    const cleaners = yield* runtime.deploy(cleanerBy(cleaning), { keep: 'forever' })
    yield* cleaners.create('b', { requestId: 'c' })
    yield* Effect.sleep('20 millis')
    yield* Scope.close(scope, Exit.void)
    expect(cleaned).toBe(true)
  })))

// The commit answers once the process has stopped. No host starts a run of it, and the process holds none.
test('a process that stopped acts on no commit that answers late', () =>
  unquiet(Effect.gen(function*() {
    yield* createTables([])
    const jobs: Array<Process.Job> = []
    const p: Process.Process = yield* Process.make({
      sql: yield* SqlClient.SqlClient,
      now: DateTime.now,
      retry: 1,
      probe: (point) => Effect.suspend(() => point === 'AfterCommit' ? Process.halt(p) : Effect.void),
      perform: (job) => void jobs.push(job),
      stepped: () => Effect.void,
      passed: () => {},
      failed: () => Effect.void,
      stop: () => {},
    })
    const d = yield* Process.deployed(p, mailer, false)
    expect(yield* Process.handleOf(p, d, undefined).create('m', { requestId: 'c' })).toEqual({ _tag: 'Created' })
    expect({ jobs, held: p.operations.size }).toEqual({ jobs: [], held: 0 })
  }), ['sqlite', 'pg']))

/** A step that is slow to read its entity, as on a busy server: it says that it `reached` the reading, and waits. */
const slowly = Effect.gen(function*() {
  const reached = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  const slow: Statement.Transformer = (statement) =>
    statement.compile()[0].includes('FROM effecttea_mailbox')
      ? Effect.as(Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(release)), statement)
      : Effect.succeed(statement)
  return { slow, reached, release }
})

// The stop ends the send of the run, whose fiber would then record an end. A step of the entity under way took the run
// before the stop, and steps an end that it finds. The asker suspended so, or kept the message of a send given up.
test.each([
  ['dies of it', (sent: Effect.Effect<unknown, never, Entities>) => sent],
  ['handles it', (sent: Effect.Effect<unknown, never, Entities>) => Effect.map(Effect.exit(sent), (exit) => Exit.isSuccess(exit) ? 'sent' : 'given up')],
] as const)('a closing beside a step of an entity records no end of its send, where its runner %s', (_, ends) =>
  unquiet(Effect.gen(function*() {
    const asker = askerThat(ends)
    const first = yield* Scope.make()
    const old = yield* Effect.provideService(launch(), Scope.Scope, first)
    // The receiver is not deployed yet, so the send waits.
    const asking = yield* old.deploy(asker, { keep: 'forever' })
    const cleaning = yield* old.deploy(cleaner, { keep: 'forever' })
    yield* asking.create('a', { requestId: 'c' })
    yield* cleaning.create('b', { requestId: 'c' })
    yield* Effect.sleep('20 millis')
    // The step of a caller is slow, and the scope closes meanwhile.
    const { slow, reached, release } = yield* slowly
    const seeing = yield* Effect.forkChild(
      asking.send('a', { _tag: 'See' }, { requestId: 's' }).pipe(Effect.provideService(Statement.CurrentTransformer, slow)),
    )
    yield* Deferred.await(reached)
    const closing = yield* Effect.forkChild(Scope.close(first, Exit.void))
    yield* Effect.sleep('20 millis')
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(closing)
    const answered = yield* Fiber.join(seeing)
    const next = yield* launch()
    const again = yield* next.deploy(asker, { keep: 'forever' })
    yield* next.deploy(receiver, { keep: 'forever' })
    expect((yield* again.suspended).map(({ id, on, cause }) => ({ id, on, cause }))).toEqual([])
    expect(answered).toEqual({ _tag: 'Accepted' })
    yield* next.settled
    expect((yield* again.read('a'))?.projection).toEqual({ seen: 1, known: true })
  }), ['sqlite', 'pg']))

// The finalizer of the first run completes the `Deferred` on the stack of the stop. The second goes on there, before the
// stop has reached its fiber, and its send ends. Two runs that share a lock may do the same.
test('a closing records no end of a run that another one lets go as it is interrupted', () =>
  unquiet(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const old = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const gate = yield* Deferred.make<void>()
    const holding = yield* old.deploy(cleanerBy(Deferred.succeed(gate, undefined)), { keep: 'forever' })
    const asker = askerThat((sent) => Effect.andThen(Deferred.await(gate), sent))
    const asking = yield* old.deploy(asker, { keep: 'forever' })
    yield* holding.create('b', { requestId: 'c' })
    yield* asking.create('a', { requestId: 'c' })
    yield* Effect.sleep('20 millis')
    const { slow, reached, release } = yield* slowly
    const seeing = yield* Effect.forkChild(
      asking.send('a', { _tag: 'See' }, { requestId: 's' }).pipe(Effect.provideService(Statement.CurrentTransformer, slow)),
    )
    yield* Deferred.await(reached)
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* Effect.sleep('20 millis')
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(closing)
    expect(yield* Fiber.join(seeing)).toEqual({ _tag: 'Accepted' })
    const again = yield* (yield* launch()).deploy(asker, { keep: 'forever' })
    expect(yield* again.suspended).toEqual([])
    expect((yield* again.read('a'))?.projection).toEqual({ seen: 1, known: null })
  }), ['sqlite', 'pg']))

/** Holds one operation from its creation, which counts for as long as it runs. */
const ticker = (ticks: { count: number }) => program({
  state: Schema.Struct({ ticks: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Nothing', {}),
  internal: Schema.TaggedStruct('Ticked', {}),
  operation: Schema.TaggedStruct('Tick', {}),
  projection: Schema.Struct({ ticks: Schema.Boolean }),
})({
  name: 'Ticker',
  keys: ['tick'],
  init: () => ({ ticks: true }),
  update: (message) => (state) => message._tag === 'Nothing' ? state : { ticks: false },
  work: ({ ticks }) => ticks ? { tick: { _tag: 'Tick' } as const } : {},
  operations: {
    Tick: operation.atLeastOnce(() => Effect.forever(Effect.andThen(Effect.sync(() => ticks.count++), Effect.sleep('2 millis')))),
  },
  project: (state) => state,
})

// The runs of a program went on until those of the programs deployed after it had cleaned up, one program after another.
test('a closing interrupts every run at once, whatever another takes to clean up', () =>
  unquiet(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const ticks = { count: 0 }
    const ticking = yield* runtime.deploy(ticker(ticks), { keep: 'forever' })
    const cleaning = yield* runtime.deploy(cleaner, { keep: 'forever' })
    yield* ticking.create('t', { requestId: 'c' })
    yield* cleaning.create('b', { requestId: 'c' })
    yield* Effect.sleep('20 millis')
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* Effect.sleep('10 millis')
    const { count } = ticks
    yield* Fiber.join(closing)
    expect(ticks.count).toBe(count)
  }), ['sqlite']))

/** Holds one operation that acts at most once from its creation, which a drain waits for. */
const mailer = program({
  state: Schema.Struct({ count: Schema.Int, mails: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Count', {}),
  internal: Schema.TaggedStruct('Mailed', { known: Schema.Boolean }),
  operation: Schema.TaggedStruct('Mail', {}),
  projection: Schema.Struct({ count: Schema.Int }),
})({
  name: 'Mailer',
  keys: ['mail'],
  init: () => ({ count: 0, mails: true }),
  update: (message) => (state) => message._tag === 'Count' ? { ...state, count: state.count + 1 } : { ...state, mails: false },
  work: ({ mails }) => mails ? { mail: { _tag: 'Mail' } as const } : {},
  operations: {
    Mail: operation.atMostOnce(() => Effect.never, () => ({ _tag: 'Mailed', known: false }) as const),
  },
  project: ({ count }) => ({ count }),
})

// The closing has closed the set of the wakers by then, and the iterator of a closed `FiberSet` throws in Effect 4.2.2. A
// stop that walked it threw in the place of the refusal.
test('a call at a process that drains, once a newer launch holds the database, fails with Unavailable', () =>
  unquiet(Effect.gen(function*() {
    const first = yield* Scope.make()
    const old = yield* Effect.provideService(launch({ drain: { millis: 300 } }), Scope.Scope, first)
    const mails = yield* old.deploy(mailer, { keep: 'forever' })
    yield* mails.create('m', { requestId: 'c' })
    yield* Effect.sleep('20 millis')
    const closing = yield* Effect.forkChild(Scope.close(first, Exit.void))
    yield* Effect.sleep('50 millis')
    // The process drains, and serves calls.
    expect(yield* mails.send('m', { _tag: 'Count' }, { requestId: 'before' })).toEqual({ _tag: 'Accepted' })
    yield* launch()
    const refused = yield* Effect.exit(mails.send('m', { _tag: 'Count' }, { requestId: 'after' }))
    yield* Fiber.join(closing)
    const thrown: unknown = Exit.isFailure(refused) ? Cause.squash(refused.cause) : null
    expect(thrown).toBeInstanceOf(Unavailable)
  }), ['sqlite', 'pg']))
