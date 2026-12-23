/**
 * The forms of the open bugs: what to take out of a world of `runtime.test_worlds.ts` so that it shows none of them. A
 * test that draws worlds leaves every form out, and so finds new bugs alone, while `scripts/worlds.ts` leaves out those
 * it is told to. The fix of a bug takes its form out of here.
 */
import type { Forked, World } from './runtime.test_worlds.ts'

/** Each act of `world` changed by `change`, those forked at once among them, and taken out where it gives null. */
const changed = (world: World, change: (act: Forked) => Forked | null): World => {
  const one = (act: Forked) => {
    const next = change(act)
    return next === null ? [] : [next]
  }
  return world.flatMap((act): World => {
    if ('acts' in act) return [{ ...act, acts: act.acts.flatMap(one) }]
    switch (act.act) {
      case 'Advance':
      case 'Fire':
      case 'Slow':
      case 'Restart':
      case 'Crash':
      case 'Deploy':
      case 'Resume':
        return [act]
      default:
        return one(act)
    }
  })
}

type Order = Readonly<Record<string, unknown>>

/** Each order of `world` changed by `change`, whether a message starts it at once or a timer does. */
const reordered = (world: World, change: (order: Order) => Order): World =>
  changed(world, (act) => {
    if (!('say' in act)) return act
    const { say } = act
    if (say._tag === 'Errand') return { ...act, say: { ...say, ...change(say) } }
    const { starts } = say
    return say._tag !== 'Alarm' || starts === null ? act : { ...act, say: { ...say, starts: change(starts as Order) } }
  })

/** The forms of the open bugs, by the bug's number. */
export const forms: Readonly<Record<string, (world: World) => World>> = {
  // An entity suspended on its run's message is suspended by it again.
  178: (world) => changed(world, (act) => act.act === 'Release' && act.then === 'Break' ? { ...act, then: 'End' } : act),
  // The timer's message starts an operation.
  179: (world) =>
    changed(world, (act) => 'say' in act && act.say._tag === 'Alarm' ? { ...act, say: { ...act.say, starts: null } } : act),
  // A run releases what it acquired.
  180: (world) => reordered(world, (order) => ({ ...order, holds: null })),
}

/** `world` without the forms of `bugs`, by default of every open one. */
export const without = (world: World, bugs: ReadonlyArray<string> = Object.keys(forms)): World =>
  bugs.reduce((held, bug) => forms[bug]!(held), world)
