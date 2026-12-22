/**
 * Draws worlds of `src/runtime.test_worlds.ts`, and plays each one on the runtime over SQLite and on a rehearsal, and
 * one in four on the runtime over PostgreSQL too, which takes four times as long. It prints one shrunk world for each
 * kind of fault it finds, and fails where it finds one. A world fails the search only by a kind not found before. A
 * bug may still hide another in one world, since a host is compared up to its first difference.
 *
 *     bun run test:worlds                      worlds for 50 seconds, from a seed that is printed
 *     --seconds=<n> --seed=<n> --jobs=<n>      for how long, from which seed, and in how many processes
 *     --without=<bug>,…                        worlds without the form that shows an open bug, one of `forms`, so that
 *                                              the bugs it covers show
 *     --world='<the world as it was printed>'  that world alone
 *
 * A world that shows a bug joins `src/runtime.worlds.test.ts`, as a `test.failing` while the bug is open.
 */
import fc from 'fast-check'
import { availableParallelism } from 'node:os'
import { parseArgs } from 'node:util'
import type { HostName } from '../src/runtime.test_hosts.ts'
import { Player } from '../src/runtime.test_player.ts'
import { drawn, type Fault, type Forked, type World } from '../src/runtime.test_worlds.ts'

const hosts: ReadonlyArray<HostName> = ['sqlite', 'rehearsal', 'pg']

/** Each act of `world` changed by `change`, those forked at once among them, and taken out where it gives null. */
const changed = (world: World, change: (act: Forked) => Forked | null): World => {
  const one = (act: Forked) => {
    const next = change(act)
    return next === null ? [] : [next]
  }
  return world.flatMap((act): World => {
    if (act.act === 'Together') return [{ ...act, acts: act.acts.flatMap(one) }]
    return act.act === 'Advance' || act.act === 'Restart' || act.act === 'Deploy' || act.act === 'Resume' ? [act] : one(act)
  })
}

/** What takes out of a world the form that shows an open bug, by the bug's number. The fix of a bug takes its line out. */
const forms: Readonly<Record<string, (world: World) => World>> = {
  // No two readings wait on one entity.
  135: (world) => {
    const waited = new Set<number>()
    return changed(world, (act) => {
      if (act.act !== 'Wait') return act
      if (waited.has(act.on)) return null
      waited.add(act.on)
      return act
    })
  },
  // No timer is due near an end of the dates.
  142: (world) =>
    changed(world, (act) =>
      act.act === 'Send' && act.say._tag === 'Alarm' && Math.abs(Number(act.say['at'])) > 1e15
        ? { ...act, say: { ...act.say, at: 0 } }
        : act),
  // No date of a state moves.
  143: (world) => changed(world, (act) => act.act === 'Send' && act.say._tag === 'Postpone' ? null : act),
  // No run dies of a value that no text shows.
  144: (world) => changed(world, (act) => act.act === 'Release' && act.then === 'DieBare' ? { ...act, then: 'Die' } : act),
  // No reason encodes to null.
  157: (world) =>
    changed(world, (act) =>
      act.act === 'Send' && act.say._tag === 'Refuse' && act.say['reason'] === null
        ? { ...act, say: { ...act.say, reason: '' } }
        : act),
}

const { values } = parseArgs({
  options: {
    seconds: { type: 'string', default: '50' },
    seed: { type: 'string', default: String(Date.now() % 1_000_000) },
    jobs: { type: 'string', default: String(Math.max(1, Math.floor(availableParallelism() / 2))) },
    without: { type: 'string', default: '' },
    world: { type: 'string' },
  },
})
const [seconds, seed, jobs] = [Number(values.seconds), Number(values.seed), Number(values.jobs)]
for (const given of [seconds, seed, jobs]) {
  if (!Number.isSafeInteger(given) || given < 0) throw new Error('the seconds, the seed and the jobs are integers')
}
const without = values.without.split(',').filter((bug) => bug !== '').map((bug) => {
  const form = forms[bug]
  if (form === undefined) throw new Error(`no form of bug ${bug} is known: ${Object.keys(forms).join(', ')}`)
  return form
})

const shown = (faults: ReadonlyArray<Fault>) =>
  faults.map(({ kind, detail }) => `${kind}\n    ${detail.split('\n').slice(0, 4).join('\n    ')}`).join('\n')

if (values.world !== undefined) {
  const player = new Player()
  const faults = await player.play(JSON.parse(values.world) as World, hosts)
  player.stop()
  console.log(faults.length === 0 ? 'the world keeps every promise' : shown(faults))
  process.exit(faults.length === 0 ? 0 : 1)
}

/** The kinds of faults found, and those of a world that a process shrinks, which no other process shrinks beside it. */
const known = new Set<string>()

let played = 0
const started = performance.now()

const search = async (job: number) => {
  const player = new Player()
  let from = seed + job * 1_000_003
  try {
    while (true) {
      const left = seconds * 1_000 - (performance.now() - started)
      if (left <= 0) return
      let last: Readonly<{ world: World; faults: ReadonlyArray<Fault> }> | undefined
      // The kinds of the world that fails first, by one of which a smaller world must fail too.
      let sought: ReadonlySet<string> | undefined
      // What the player itself failed of. No world is played after it, so that the search ends with it.
      let broken: unknown
      await fc.check(
        fc.asyncProperty(drawn, fc.constantFrom(false, false, false, true), async (one, onPostgres) => {
          const world = without.reduce((held, form) => form(held), one)
          if (broken !== undefined) throw broken
          const all = await player.play(world, onPostgres ? hosts : hosts.filter((host) => host !== 'pg'))
            .catch((thrown: unknown) => {
              throw broken = thrown
            })
          const faults = all.filter(({ kind }) => sought === undefined ? !known.has(kind) : sought.has(kind))
          played++
          if (faults.length === 0) return true
          last = { world, faults }
          if (sought === undefined) {
            sought = new Set(faults.map(({ kind }) => kind))
            for (const kind of sought) known.add(kind)
          }
          return false
        }),
        { numRuns: 1_000_000, seed: from++, interruptAfterTimeLimit: left },
      )
      if (broken !== undefined) throw broken
      if (last === undefined) return
      const { world, faults } = last
      // A kind that the smallest world does not show was another bug's, and is to be found again.
      for (const kind of sought ?? []) if (!faults.some((fault) => fault.kind === kind)) known.delete(kind)
      console.log(`${shown(faults)}\n  ${JSON.stringify(world)}\n`)
    }
  } finally {
    player.stop()
  }
}

console.log(`worlds for ${seconds}s from the seed ${seed}, in ${jobs} processes\n`)
await Promise.all(Array.from({ length: jobs }, (_, job) => search(job)))
console.log(`${known.size} kinds of faults in ${played} worlds`)
// A search that had no time to play a world found nothing out.
process.exit(known.size === 0 && played > 0 ? 0 : 1)
