/**
 * What the waits of the process keep for a timer, a send and a reading: a timer that a commit given as failed stored, or
 * that is armed beside a retry, rings at its time, a send in a region its runner closed to interruption is made to its
 * end, and a reading that waits reads nothing until a step commits. A first design of `until` and `change` broke each,
 * and no test told it. A fiber that a runner left is answered too, and so is a call within an `Effect.tx`. Each runs on both dialects and on the test's clock.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import * as TxRef from 'effect/TxRef'
import { SqlClient, Statement } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { create, noWork, operation, program, send, timer } from './program.ts'
import { launch, launchProbed } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { dropped, onTestClock, quiet } from './runtime.test_shared.ts'

const keep = 'forever' as const

/** Runs `body` on a new database of each dialect, on the test's clock, in a scope of its own, and logs nothing. */
const run = <A, E>(body: () => Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  onTestClock(Effect.scoped(Effect.suspend(body)).pipe(Effect.provide(Logger.layer([]))))

/** Rings `shift` after the time a message gives, and counts its rings. */
const alarm = (shift = 0) =>
  program({
    state: Schema.Struct({ at: Schema.NullOr(Schema.Int), rang: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.TaggedUnion({ Arm: { at: Schema.Int }, Drop: {} }),
    internal: Schema.TaggedStruct('Rang', {}),
    projection: Schema.Int,
  })({
    name: 'Alarm',
    keys: ['alarm'],
    init: () => ({ at: null, rang: 0 }),
    update: (message) => (state) =>
      message._tag === 'Arm' ? { ...state, at: message.at } : { at: null, rang: state.rang + (message._tag === 'Rang' ? 1 : 0) },
    work: ({ at }) => (at === null ? {} : { alarm: timer(DateTime.makeUnsafe(at + shift), { _tag: 'Rang' } as const) }),
    project: ({ rang }) => rang,
  })

/** Leaves the alarm `a` in the database, armed for `at`, by a process that has closed. */
const armedBefore = (at: number) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), Scope.Scope, scope)
    const alarms = yield* runtime.deploy(alarm(), { keep })
    yield* alarms.create('a', { requestId: 'create' })
    yield* alarms.send('a', { _tag: 'Arm', at }, { requestId: 'arm' })
    yield* Scope.close(scope, Exit.void)
  })

// The round has read the timers due when the commit stores the timer. The caller's retry then takes the step owed, and
// arms nothing anew, so only the commit given as failed can tell the waker.
test('a timer stored by a commit given as failed rings, though the caller’s retry takes the step owed in the same round', () =>
  run(() =>
    Effect.gen(function*() {
      const blocked = yield* Deferred.make<void>()
      const go = yield* Deferred.make<void>()
      const armed = { round: false, commit: false }
      const holding: Statement.Transformer = (statement) =>
        Effect.suspend(() => {
          if (!armed.round || !statement.compile()[0].includes('ORDER BY due LIMIT 1')) return Effect.succeed(statement)
          armed.round = false
          return Effect.as(Effect.andThen(Deferred.succeed(blocked, undefined), Deferred.await(go)), statement)
        })
      const runtime = yield* launchProbed({
        sweep: 'none',
        probe: (point) =>
          Effect.suspend(() => {
            if (point !== 'AfterCommit' || !armed.commit) return Effect.void
            armed.commit = false
            return Effect.die(dropped())
          }),
      })
      const alarms = yield* runtime.deploy(alarm(), { keep }).pipe(
        Effect.provideService(Statement.CurrentTransformer, holding),
      )
      for (const id of ['a', 'b']) yield* alarms.create(id, { requestId: 'create' })
      yield* quiet
      // The timer of `b` is dropped before its time, which takes the waker through a round that fires nothing.
      yield* alarms.send('b', { _tag: 'Arm', at: 100 }, { requestId: 'arm' })
      yield* quiet
      yield* alarms.send('b', { _tag: 'Drop' }, { requestId: 'drop' })
      yield* quiet
      armed.round = true
      yield* TestClock.adjust(100)
      yield* Deferred.await(blocked)
      armed.commit = true
      const arm = Effect.exit(alarms.send('a', { _tag: 'Arm', at: 100 }, { requestId: 'arm' }))
      expect(Exit.isFailure(yield* arm)).toBe(true)
      expect(yield* arm).toEqual(Exit.succeed({ _tag: 'Accepted' }))
      yield* Deferred.succeed(go, undefined)
      yield* quiet
      expect((yield* alarms.read('a'))?.projection).toBe(1)
    })), 10_000)

test('settled ends with the clock still, where a new version moved a timer that was due', () =>
  run(() =>
    Effect.gen(function*() {
      yield* armedBefore(100)
      yield* TestClock.adjust(200)
      const runtime = yield* launch({ sweep: 'none' })
      yield* runtime.deploy(alarm(10_000), { keep })
      const settling = yield* Effect.forkChild(runtime.settled)
      yield* quiet
      expect(settling.pollUnsafe()).toBeDefined()
    })), 10_000)

test('a timer armed while the step of another entity waits for its retry rings at its time', () =>
  run(() =>
    Effect.gen(function*() {
      const fails = { now: false }
      const runtime = yield* launchProbed({
        sweep: 'none',
        retry: { millis: 3_000 },
        probe: (point, { id }) => Effect.suspend(() => fails.now && id === 'a' && point === 'BeforeCommit' ? Effect.die(dropped()) : Effect.void),
      })
      const alarms = yield* runtime.deploy(alarm(), { keep })
      for (const id of ['a', 'b']) yield* alarms.create(id, { requestId: 'create' })
      yield* alarms.send('a', { _tag: 'Arm', at: 100 }, { requestId: 'arm' })
      yield* quiet
      fails.now = true
      yield* TestClock.adjust(100)
      yield* quiet
      yield* alarms.send('b', { _tag: 'Arm', at: 200 }, { requestId: 'arm' })
      yield* quiet
      yield* TestClock.adjust(100)
      yield* quiet
      expect((yield* alarms.read('b'))?.projection).toBe(1)
    })), 10_000)

// The fire of the timer is given as failed, and owes its entity a step, which waits for the reading of the restarts.
test('a waker whose reading of the restarts fails reads it once a retry, though a step is owed', () =>
  run(() =>
    Effect.gen(function*() {
      yield* armedBefore(100)
      let readings = 0
      let lost = false
      const failing: Statement.Transformer = (statement) =>
        Effect.suspend(() => {
          if (!statement.compile()[0].includes('due IS NULL AND')) return Effect.succeed(statement)
          readings++
          return Effect.die(dropped())
        })
      const runtime = yield* launchProbed({
        sweep: 'none',
        probe: (point) =>
          Effect.suspend(() => {
            if (point !== 'AfterCommit' || lost) return Effect.void
            lost = true
            return Effect.die(dropped())
          }),
      })
      yield* Effect.forkScoped(
        Effect.provideService(runtime.deploy(alarm(), { keep }), Statement.CurrentTransformer, failing),
      )
      yield* quiet
      for (let retry = 0; retry < 10; retry++) yield* Effect.andThen(TestClock.adjust(50), quiet)
      expect(lost).toBe(true)
      expect(readings).toBeGreaterThan(9)
      expect(readings).toBeLessThan(15)
    })), 10_000)

/** Counts the `Go` it is sent. */
const target = counter(() => Effect.succeed(counted), 1, 'Target')

test('a send that a runner makes as it gives up is made again, where the receiver’s transaction fails', () =>
  run(() =>
    Effect.gen(function*() {
      const fails = { now: false }
      const runtime = yield* launchProbed({
        sweep: 'none',
        probe: (point, { name }) =>
          Effect.suspend(() => {
            if (!fails.now || name !== 'Target' || point !== 'BeforeCommit') return Effect.void
            fails.now = false
            return Effect.die(dropped())
          }),
      })
      const targets = yield* runtime.deploy(target, { keep })
      yield* targets.create('t', { requestId: 'create' })
      const releasing = Effect.ensuring(Effect.never, send(target, 't', { _tag: 'Go' }, 'release'))
      const senders = yield* runtime.deploy(
        counter(() => Effect.as(Effect.timeoutOption(releasing, 50), counted), 1, 'Sender'),
        { keep },
      )
      yield* senders.create('s', { requestId: 'create' })
      yield* senders.send('s', { _tag: 'Go' }, { requestId: 'go' })
      yield* quiet
      fails.now = true
      for (let retry = 0; retry < 2; retry++) yield* Effect.andThen(TestClock.adjust(50), quiet)
      expect(fails.now).toBe(false)
      expect([(yield* targets.read('t'))?.projection, (yield* senders.read('s'))?.projection]).toEqual([1, 1])
    })), 10_000)

test('what an acquisition took before its send is released, though the runner gives up while the send waits', () =>
  run(() =>
    Effect.gen(function*() {
      const runtime = yield* launch({ sweep: 'none' })
      const log: Array<string> = []
      const booking = Effect.acquireUseRelease(
        Effect.andThen(Effect.sync(() => void log.push('taken')), create(target, 't', 'open')),
        () => Effect.void,
        () => Effect.sync(() => void log.push('released')),
      )
      const senders = yield* runtime.deploy(
        counter(() => Effect.as(Effect.timeoutOption(booking, 50), counted), 1, 'Sender'),
        { keep },
      )
      yield* senders.create('s', { requestId: 'create' })
      yield* senders.send('s', { _tag: 'Go' }, { requestId: 'go' })
      for (let retry = 0; retry < 3; retry++) yield* Effect.andThen(TestClock.adjust(50), quiet)
      expect(log).toEqual(['taken'])
      yield* runtime.deploy(target, { keep })
      yield* quiet
      expect(log).toEqual(['taken', 'released'])
    })), 10_000)

/** Holds an operation that acts at most once and never ends, which a drain waits for. */
const endless = program({
  state: Schema.Struct({}),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Touch', {}),
  internal: Schema.TaggedStruct('Done', {}),
  operation: Schema.TaggedStruct('Run', {}),
  projection: Schema.Null,
})({
  name: 'Endless',
  keys: ['run'],
  init: () => ({}),
  update: () => (state) => state,
  work: () => ({ run: { _tag: 'Run' } as const }),
  operations: { Run: operation.atMostOnce(() => Effect.never, () => ({ _tag: 'Done' } as const)) },
  project: () => null,
})

// A rehearsal's half is `a fiber that a runner left` of `rehearse.acts.test.ts`.
test('a fiber that a runner left is answered, once its run has ended and its receiver is deployed', () =>
  run(() =>
    Effect.gen(function*() {
      const go = yield* Deferred.make<void>()
      const answered = yield* Deferred.make<string>()
      const counters = counter(() => Effect.succeed(counted))
      const late = Deferred.await(go).pipe(
        Effect.andThen(create(counters, 'late', 'c')),
        Effect.flatMap(({ _tag }) => Deferred.succeed(answered, _tag)),
      )
      const leaver = program({
        state: Schema.Struct({ told: Schema.Boolean }),
        flags: Schema.Null,
        inbound: Schema.Never,
        internal: Schema.TaggedStruct('Told', {}),
        operation: Schema.TaggedStruct('Ask', {}),
        projection: Schema.Boolean,
      })({
        name: 'Leaver',
        keys: ['ask'],
        init: () => ({ told: false }),
        update: () => () => ({ told: true }),
        work: ({ told }) => (told ? noWork : { ask: { _tag: 'Ask' } as const }),
        operations: { Ask: operation(() => Effect.as(Effect.forkDetach(late), { _tag: 'Told' } as const)) },
        project: ({ told }) => told,
      })
      const runtime = yield* launch()
      const leavers = yield* runtime.deploy(leaver, { keep })
      yield* leavers.create('one', { requestId: 'c' })
      yield* runtime.settled
      expect((yield* leavers.read('one'))?.projection).toBe(true)
      yield* Deferred.succeed(go, undefined)
      yield* quiet
      expect(yield* Deferred.isDone(answered)).toBe(false)
      yield* runtime.deploy(counters, { keep })
      expect(yield* Deferred.await(answered)).toBe('Created')
    })))

test('the start of a drain has no reading that waits read the database again', () =>
  run(() =>
    Effect.gen(function*() {
      const scope = yield* Scope.make()
      let readings = 0
      const counting: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          if (statement.compile()[0].includes('effecttea_projections')) readings++
          return statement
        })
      const runtime = yield* Effect.provideService(launch({ sweep: 'none', drain: { millis: 300 } }), Scope.Scope, scope)
      const targets = yield* runtime.deploy(target, { keep })
      yield* targets.create('t', { requestId: 'create' })
      yield* (yield* runtime.deploy(endless, { keep })).create('e', { requestId: 'create' })
      const waiting = yield* Effect.forkChild(
        Effect.provideService(targets.readAfter('t', 100), Statement.CurrentTransformer, counting),
      )
      yield* quiet
      const closing = yield* Effect.forkDetach(Scope.close(scope, Exit.void))
      yield* quiet
      expect([readings, waiting.pollUnsafe(), closing.pollUnsafe()]).toEqual([1, undefined, undefined])
      yield* TestClock.adjust(300)
      yield* quiet
      expect([readings, closing.pollUnsafe()]).toEqual([1, Exit.void])
    })), 10_000)

// What the step told the waker joined the caller's transaction, which dropped it as it ran again. The send made again was
// given the stored reply, and told nothing.
test('a timer armed by a send in a transaction of TxRefs that runs again rings', () =>
  run(() =>
    Effect.gen(function*() {
      const alarms = yield* (yield* launch({ sweep: 'none' })).deploy(alarm(), { keep })
      yield* alarms.create('a', { requestId: 'create' })
      yield* quiet
      const at = yield* TxRef.make(DateTime.toEpochMillis(yield* DateTime.now) + 50)
      let ran = 0
      const answer = yield* Effect.tx(Effect.gen(function*() {
        const due = yield* TxRef.get(at)
        const sent = yield* alarms.send('a', { _tag: 'Arm', at: due }, { requestId: 'arm' })
        // Another fiber changes what the transaction read, so Effect runs the transaction again.
        if (ran++ === 0) yield* Effect.promise(() => Effect.runPromise(TxRef.update(at, (time) => time + 1)))
        return sent
      }))
      expect([answer._tag, ran]).toEqual(['Accepted', 2])
      yield* quiet
      yield* TestClock.adjust(50)
      yield* quiet
      expect((yield* alarms.read('a'))?.projection).toBe(1)
    })))

// The step told another signal than the one that the reading held in its transaction.
test('a reading that waits in a transaction of TxRefs ends at the step of its entity', () =>
  run(() =>
    Effect.gen(function*() {
      const at = DateTime.toEpochMillis(yield* DateTime.now)
      const alarms = yield* (yield* launch({ sweep: 'none' })).deploy(alarm(), { keep })
      yield* alarms.create('a', { requestId: 'create' })
      const reading = yield* Effect.forkChild(Effect.tx(alarms.readAfter('a', 1)))
      yield* quiet
      yield* alarms.send('a', { _tag: 'Arm', at }, { requestId: 'arm' })
      yield* quiet
      const read = reading.pollUnsafe()
      yield* Fiber.interrupt(reading)
      expect(read).toEqual(Exit.succeed((yield* alarms.read('a'))!))
    })))
