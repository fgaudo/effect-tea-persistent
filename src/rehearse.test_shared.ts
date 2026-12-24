/** What the tests of `rehearse.ts` share. */
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { rehearse, type World } from './rehearse.ts'

/** The time at which the world of `together` starts. */
export const start = DateTime.makeUnsafe(0)

/** Runs `scenario` on a world that starts at `start`. */
export const together = <A, E>(scenario: (world: World) => Effect.Effect<A, E>) =>
  Effect.runPromise(rehearse.together(start, (world) => Effect.asVoid(scenario(world))))

/** What an act failed with, or null for one that did not fail. */
export const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) : null)
