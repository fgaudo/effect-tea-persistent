/**
 * The open bugs of a rehearsal, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file of
 * the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import { defect, type Entities, noWork, operation, program, send, timer } from './program.ts'
import { EntitySuspended, rehearse, type World } from './rehearse.ts'

const start = DateTime.makeUnsafe(0)
const together = <A, E>(scenario: (world: World) => Effect.Effect<A, E>) =>
  Effect.runPromise(rehearse.together(start, (world) => Effect.asVoid(scenario(world))))
const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) : null)

/** Tries a payment at `retryAt`. The mistake: a payment that fails leaves `retryAt` as it was. */
const payment = program({
  state: Schema.Struct({ paying: Schema.Boolean, retryAt: Schema.DateTimeUtcFromMillis }),
  flags: Schema.Null,
  inbound: Schema.Never,
  internal: Schema.TaggedUnion({ RetryDue: {}, Failed: {} }),
  operation: Schema.TaggedStruct('Pay', {}),
  projection: Schema.Boolean,
})({
  name: 'Payment',
  keys: ['pay', 'retry'],
  init: (_, at) => ({ paying: false, retryAt: DateTime.add(at, { milliseconds: 20 }) }),
  update: (message) => ({ retryAt }) => ({ paying: message._tag === 'RetryDue', retryAt }),
  work: ({ paying, retryAt }) =>
    paying ? { pay: { _tag: 'Pay' } as const } : { retry: timer(retryAt, { _tag: 'RetryDue' } as const) },
  operations: { Pay: operation(() => Effect.succeed({ _tag: 'Failed' } as const)) },
  project: ({ paying }) => paying,
})

// 189. The runtime pays without end: 441 times in 400 ms.
test.failing('a timer armed again at the same time by the end of an operation fails the test, by fire and by advance', () =>
  together((world) =>
    Effect.gen(function*() {
      const one = yield* world.create(payment, 'one')
      const fired = Effect.andThen(one.fire('retry'), one.answer('pay', { _tag: 'Failed' }))
      expect(String(failure(yield* Effect.exit(Effect.andThen(fired, fired))))).toContain('time would never pass')
      const two = yield* world.create(payment, 'two')
      yield* world.advance(20)
      yield* two.run('pay')
      expect(String(failure(yield* Effect.exit(world.advance(0))))).toContain('time would never pass')
    })))

/** Charges for ever. The first version dies on the end of a charge, and its fix counts it, and charges again. */
const charging = (fixed: boolean) =>
  program({
    state: Schema.Struct({ told: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.TaggedStruct('Charged', {}),
    operation: Schema.TaggedStruct('Charge', {}),
    projection: Schema.Int,
  })({
    name: 'Charging',
    keys: ['charge'],
    init: () => ({ told: 0 }),
    update: () => ({ told }) => fixed ? { told: told + 1 } : defect('no branch for it'),
    work: () => ({ charge: { _tag: 'Charge' } as const }),
    operations: { Charge: operation(() => Effect.succeed({ _tag: 'Charged' } as const)) },
    project: ({ told }) => told,
  })

// 190. The runtime charges without end once the entity is resumed: 918 times in 300 ms.
test.failing('a resume whose message returns the same operation fails the test, as an answer does', () =>
  together((world) =>
    Effect.gen(function*() {
      const resumes = [
        () => one.resume,
        () => Effect.flatMap(world.handle(fixed, { keep: 'forever' }), (handle) => handle.resume('two')),
      ]
      const broken = charging(false)
      const [one, two] = [yield* world.create(broken, 'one'), yield* world.create(broken, 'two')]
      for (const member of [one, two]) {
        const answered = yield* Effect.exit(member.answer('charge', { _tag: 'Charged' }))
        expect(failure(answered)).toBeInstanceOf(EntitySuspended)
      }
      const fixed = charging(true)
      yield* world.deploy(fixed)
      const ends = []
      for (const resume of resumes) ends.push(String(failure(yield* Effect.exit(resume()))))
      expect(ends).toEqual([expect.stringContaining('came back the same'), expect.stringContaining('came back the same')])
    })))

/** Works on one thing at a time. */
const box = program({
  state: Schema.Struct({ busy: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Start', {}),
  internal: Schema.TaggedStruct('Done', {}),
  operation: Schema.TaggedStruct('Do', {}),
  projection: Schema.Boolean,
})({
  name: 'Box',
  keys: ['do'],
  init: () => ({ busy: false }),
  update: (message) => () => ({ busy: message._tag === 'Start' }),
  work: ({ busy }) => (busy ? { do: { _tag: 'Do' } as const } : noWork),
  operations: { Do: operation(() => Effect.succeed({ _tag: 'Done' } as const)) },
  project: ({ busy }) => busy,
})

/** Asks other entities by `runner`, in one operation. */
const asker = (runner: () => Effect.Effect<unknown, never, Entities>) =>
  program({
    state: Schema.Struct({ told: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.TaggedStruct('Told', {}),
    operation: Schema.TaggedStruct('Ask', {}),
    projection: Schema.Boolean,
  })({
    name: 'Asker',
    keys: ['ask'],
    init: () => ({ told: false }),
    update: () => () => ({ told: true }),
    work: ({ told }) => (told ? noWork : { ask: { _tag: 'Ask' } as const }),
    operations: { Ask: operation(() => Effect.as(runner(), { _tag: 'Told' } as const)) },
    project: ({ told }) => told,
  })

/** Takes `steps` steps of a fiber, which yields after so many. */
const passing = (steps: number) =>
  Effect.gen(function*() {
    for (let at = 0; at < steps; at++) yield* Effect.suspend(() => Effect.void)
  })

// 191. The step of the run falls at each point of the restart. It takes the older process's word that nothing newer
// holds the database, and commits once the new process has read what to restart.
test.failing('an operation stored by a run beside a restart is under way after it, wherever a fiber yields', async () => {
  const lost: Array<number> = []
  for (let at = 0; at < 1_100; at += 5) {
    await together((world) =>
      Effect.gen(function*() {
        const began = yield* Deferred.make<void>()
        const one = yield* world.create(box, 'one')
        const asking = yield* world.create(
          asker(() =>
            Deferred.succeed(began, undefined).pipe(
              Effect.andThen(passing(at)),
              Effect.andThen(send(box, 'one', { _tag: 'Start' }, 'start')),
            )
          ),
          'asker',
        )
        const running = yield* Effect.forkChild(asking.run('ask'))
        yield* Deferred.await(began)
        yield* Effect.yieldNow
        yield* world.restart
        yield* Fiber.await(running)
        if ((yield* one.projection) && (yield* one.underWay('do')) === null) lost.push(at)
      }))
  }
  expect(lost).toEqual([])
}, 30_000)

/** Keeps the messages it was sent. */
const lock = program({
  state: Schema.Struct({ log: Schema.Array(Schema.String) }),
  flags: Schema.Null,
  inbound: Schema.TaggedUnion({ Hold: {}, Free: {} }),
  projection: Schema.Array(Schema.String),
})({
  name: 'Lock',
  init: () => ({ log: [] }),
  update: (message) => ({ log }) => ({ log: [...log, message._tag] }),
  project: ({ log }) => log,
})

// 194.
test.failing('a run the test interrupts sends nothing from its finalizers, as one a restart interrupts', () =>
  together((world) =>
    Effect.gen(function*() {
      const held = yield* Deferred.make<void>()
      const one = yield* world.create(lock, 'one')
      const asking = yield* world.create(
        asker(() =>
          Effect.acquireUseRelease(
            send(lock, 'one', { _tag: 'Hold' }, 'hold'),
            () => Effect.andThen(Deferred.succeed(held, undefined), Effect.never),
            () => send(lock, 'one', { _tag: 'Free' }, 'free'),
          )
        ),
        'asker',
      )
      const running = yield* Effect.forkChild(asking.run('ask'))
      yield* Deferred.await(held)
      yield* Fiber.interrupt(running)
      expect(yield* one.projection).toEqual(['Hold'])
    })))
