/**
 * A `FiberSet` says in its `state` whether it is open, with its fibers, or closed. The stop of the runtime reads it there,
 * since the iterator of a closed set throws in Effect 4.2.2.
 */
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as FiberSet from 'effect/FiberSet'
import * as Scope from 'effect/Scope'

test('a FiberSet holds its fibers in its state until its scope closes, which has then interrupted each', () =>
  Effect.runPromise(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const set = yield* Effect.provideService(FiberSet.make<void>(), Scope.Scope, scope)
    const fiber = yield* FiberSet.run(set, Effect.never)
    expect(set.state._tag === 'Open' && [...set.state.backing]).toEqual([fiber])
    yield* Scope.close(scope, Exit.void)
    expect(set.state._tag).toBe('Closed')
    expect(fiber.pollUnsafe()).toBeDefined()
  })))
