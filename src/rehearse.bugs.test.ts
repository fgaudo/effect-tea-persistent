/**
 * The open bugs of a rehearsal, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file of
 * the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schema from 'effect/Schema'
import { defect, operation, program, timer } from './program.ts'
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
