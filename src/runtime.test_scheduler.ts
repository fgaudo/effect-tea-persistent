/**
 * A scheduler whose order a seed decides, for the worlds of `runtime.test_worlds.ts`. It holds every task that Effect
 * gives it, and runs the oldest one by hand, on one stack. It rests on what `Scheduler` documents alone: Effect asks it
 * whether a fiber yields, and gives it the fibers' tasks to run. It comes from `test/scheduled.test_scheduler.ts` of
 * effect-tea (`github.com/fgaudo/effect-tea`), without the searches of every order.
 *
 * Effect starts and resumes some fibers on the stack of another. A fiber made to yield there gives that stack back,
 * which reaches the orders in which it would have run later.
 */
import * as Effect from 'effect/Effect'
import type * as Exit from 'effect/Exit'
import * as Scheduler from 'effect/Scheduler'

/** A generator of numbers in [0, 1) from a seed (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/**
 * Runs what `body` gives in the order of `seed`, and gives its exit, or undefined where it waits for ever. A run that
 * waits for a timer or a promise of the host waits for ever, since no turn of the host passes.
 *
 * Each step of a fiber may lower it, by a chance the seed draws, from one step in two to one in 4,096. A fiber lowered
 * yields at each step while a task is ready. So a rare lowering holds one fiber back while others run whole, and a
 * frequent one divides the fibers at every step.
 *
 * `body` is given `idle`, which ends once no other fiber has a task ready: each of them has ended, or waits for what
 * the fiber that runs `idle` gives, or for ever.
 */
export const scheduled = <A, E>(
  body: (idle: Effect.Effect<void>) => Effect.Effect<A, E>,
  seed: number,
): Exit.Exit<A, E> | undefined => {
  const next = random(seed)
  const chance = 2 ** -(1 + Math.floor(next() * 12))
  const ready: Array<() => void> = []
  const lowered = new Set<number>()
  const scheduler: Scheduler.Scheduler = {
    executionMode: 'async',
    shouldYield: ({ id }) => {
      if (next() >= chance) return ready.length > 0 && lowered.has(id)
      lowered.add(id)
      return true
    },
    makeDispatcher: () => ({
      scheduleTask: (task) => void ready.push(task),
      // Effect flushes only the dispatcher of its own `runSync`.
      flush: () => {
        throw new Error('the tasks of an order drawn by a seed are run by hand, and never flushed')
      },
    }),
  }
  const idle: Effect.Effect<void> = Effect.flatMap(
    Effect.yieldNow,
    () => Effect.suspend(() => (ready.length === 0 ? Effect.void : idle)),
  )
  const fiber = Effect.runFork(body(idle), { scheduler })
  while (fiber.pollUnsafe() === undefined) {
    const task = ready.shift()
    if (task === undefined) return undefined
    task()
  }
  return fiber.pollUnsafe()
}
