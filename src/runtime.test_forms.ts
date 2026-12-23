/**
 * The forms of the open bugs: what to take out of a world of `runtime.test_worlds.ts` so that it shows none of them. A
 * test that draws worlds leaves every form out, and so finds new bugs alone, while `scripts/worlds.ts` leaves out those
 * it is told to. The fix of a bug takes its form out of here. No open bug shows in a drawn world today, and the commit
 * `9ccaf2c` holds the last forms, with the functions that change each act or each order of a world.
 */
import type { World } from './runtime.test_worlds.ts'

/** The forms of the open bugs, by the bug's number. */
export const forms: Readonly<Record<string, (world: World) => World>> = {}

/** `world` without the forms of `bugs`, by default of every open one. */
export const without = (world: World, bugs: ReadonlyArray<string> = Object.keys(forms)): World =>
  bugs.reduce((held, bug) => forms[bug]!(held), world)
