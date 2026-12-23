/**
 * What `settled` and a drain rely on in `Semaphore`: a permit goes to the fiber that has waited longest. A fiber that
 * gives its permit back and asks for it again at once waits behind those that wait already. So a look that waits once
 * for the owner of each entity ends beside callers that never pause. The JSDoc of `take` says so of a pending `take`,
 * and no JSDoc says it of `withPermit`.
 */
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Semaphore from 'effect/Semaphore'

test('a fiber that asks for the permit is served before each one that asks for it later, by withPermit', () =>
  Effect.runPromise(Effect.gen(function*() {
    const owner = Semaphore.makeUnsafe(1)
    const served: Array<string> = []
    let going = true
    /** Takes the permit again and again, with no pause between. */
    const busy = (name: string) =>
      Effect.whileLoop({
        while: () => going,
        body: () => owner.withPermit(Effect.andThen(Effect.sync(() => served.push(name)), Effect.yieldNow)),
        step: () => {},
      })
    const callers = yield* Effect.forEach(['a', 'b', 'c'], (name) => Effect.forkChild(busy(name)))
    for (let turn = 0; turn < 10; turn++) yield* Effect.yieldNow
    const from = served.length
    yield* owner.withPermit(Effect.sync(() => served.push('look')))
    going = false
    yield* Effect.forEach(callers, Fiber.join)
    // The three that waited or held the permit as the look asked for it, and no more.
    expect(served.indexOf('look') - from).toBeLessThanOrEqual(3)
    expect(from).toBeGreaterThan(3)
  })))
