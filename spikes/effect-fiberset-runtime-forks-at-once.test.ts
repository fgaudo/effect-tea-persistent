/**
 * What the runtime asks of `effect` 4.2.1 to act in one synchronous step after a commit. `FiberSet.runtime`, marked
 * stable, gives a function that forks with the context it captured, whatever fiber calls it, and adds the fiber to
 * the set. The JSDoc of `Effect.runFork` says that such a fiber starts at once and runs on the caller's stack until it
 * suspends, yields or ends, and starts interruptible. The closing of the set's scope interrupts the fibers of the set,
 * and a fork after it runs nothing. `Fiber.interruptUnsafe` interrupts a fiber without waiting for it, and
 * `Queue.offerUnsafe` offers without an effect.
 */
import { expect, test } from 'bun:test'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as FiberSet from 'effect/FiberSet'
import * as Queue from 'effect/Queue'
import * as Scope from 'effect/Scope'

const Who = Context.Reference<string>('spike/Who', { defaultValue: () => 'nobody' })

test('a fork of the runtime of a set runs with the context it captured, not the caller’s', async () => {
  const seen = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const set = yield* FiberSet.make<string>()
    const fork = yield* Effect.provideService(FiberSet.runtime(set)<never>(), Who, 'launcher')
    const fiber = yield* Effect.provideService(Effect.sync(() => fork(Effect.service(Who))), Who, 'caller')
    return yield* Fiber.join(fiber)
  })))
  expect(seen).toBe('launcher')
})

test('a fork runs on the caller’s stack until its first yield, and is interruptible from an uninterruptible region', async () => {
  const log: Array<string> = []
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const set = yield* FiberSet.make()
    const fork = yield* FiberSet.runtime(set)<never>()
    const fiber = yield* Effect.uninterruptible(Effect.sync(() => {
      const forked = fork(Effect.gen(function*() {
        log.push('first step')
        yield* Effect.yieldNow
        log.push('after the yield')
        yield* Effect.never
      }))
      log.push('fork returned')
      return forked
    }))
    expect(log).toEqual(['first step', 'fork returned'])
    // The set holds the fiber from its fork.
    expect(yield* FiberSet.size(set)).toBe(1)
    fiber.interruptUnsafe()
    expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true)
  })))
})

test('a fiber whose finalizer stands before its first yield runs the finalizer, interrupted at once after its fork', async () => {
  let finalized = false
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const set = yield* FiberSet.make()
    const fork = yield* FiberSet.runtime(set)<never>()
    const fiber = fork(Effect.ensuring(
      Effect.andThen(Effect.yieldNow, Effect.never),
      Effect.sync(() => (finalized = true)),
    ))
    fiber.interruptUnsafe()
    yield* Fiber.await(fiber)
  })))
  expect(finalized).toBe(true)
})

test('the closing of the set’s scope interrupts its fibers, and a fork after it runs nothing', async () => {
  const log: Array<string> = []
  await Effect.runPromise(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const set = yield* Effect.provideService(FiberSet.make(), Scope.Scope, scope)
    const fork = yield* FiberSet.runtime(set)<never>()
    const running = fork(Effect.onInterrupt(Effect.never, () => Effect.sync(() => log.push('interrupted'))))
    yield* Scope.close(scope, Exit.void)
    expect(running.pollUnsafe() !== undefined && Exit.hasInterrupts(running.pollUnsafe()!)).toBe(true)
    const late = fork(Effect.sync(() => log.push('ran')))
    expect(late.pollUnsafe() !== undefined && Exit.hasInterrupts(late.pollUnsafe()!)).toBe(true)
  }))
  expect(log).toEqual(['interrupted'])
})

test('an offer without an effect to a sliding queue wakes the fiber that takes', async () => {
  const taken = await Effect.runPromise(Effect.gen(function*() {
    const queue = yield* Queue.sliding<number>(1)
    const taker = yield* Effect.forkChild(Queue.take(queue))
    yield* Effect.yieldNow
    Queue.offerUnsafe(queue, 1)
    return yield* Fiber.join(taker)
  }))
  expect(taken).toBe(1)
})
