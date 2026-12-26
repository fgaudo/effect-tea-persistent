/**
 * What an act of a rehearsal relies on to tell a suspension. An interruption comes where a fiber yields, and a fiber may
 * yield before each operation. No JSDoc says what holds where a region that no interruption reaches ends.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Scheduler from 'effect/Scheduler'

/**
 * Runs what `body` gives on a fiber that yields before each operation, interrupted after each count of yields. Gives each
 * exit, and whether the fiber had called what `body` is given.
 */
const cuts = (body: (reached: () => void) => Effect.Effect<unknown>) =>
  Effect.runPromise(Effect.forEach(Array.from({ length: 40 }, (_, at) => at), (yields) =>
    Effect.gen(function*() {
      let reached = false
      // The service is given to the fork, since the end of a `provideService` within the fiber is a yield of its own.
      const fiber = yield* Effect.provideService(
        Effect.forkChild(body(() => void (reached = true)), { startImmediately: true }),
        Scheduler.MaxOpsBeforeYield,
        1,
      )
      yield* Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
      yield* Fiber.interrupt(fiber)
      return { exit: yield* Fiber.await(fiber), reached }
    })))

const died = (exit: Exit.Exit<unknown>) => Exit.isFailure(exit) && exit.cause.reasons.some(Cause.isDieReason)

test('an interruption comes before the last `sync` of a region, or once the caller holds its value', async () => {
  const ends = await cuts((reached) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.flatMap(Effect.exit(restore(Effect.void)), () =>
        Effect.catchCause(restore(Effect.sync(reached)), () => Effect.void))))
  expect(ends.map(({ exit }) => Exit.isSuccess(exit))).toEqual(ends.map(({ reached }) => reached))
  expect(new Set(ends.map(({ reached }) => reached))).toEqual(new Set([false, true]))
})

test('a defect that leaves a region where an interruption waits is kept beside the interruption', async () => {
  const ends = await cuts((reached) =>
    Effect.uninterruptible(Effect.flatMap(Effect.sync(reached), () => Effect.die('kept'))))
  expect(ends.map(({ exit }) => died(exit))).toEqual(ends.map(({ reached }) => reached))
  expect(ends.some(({ exit }) => died(exit) && Exit.hasInterrupts(exit))).toBe(true)
})
