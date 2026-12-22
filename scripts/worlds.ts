/**
 * Draws worlds of `src/runtime.test_worlds.ts`, and plays each one on the runtime over SQLite and on a rehearsal, and
 * one in four on the runtime over PostgreSQL too, which takes four times as long. It prints one shrunk world for each
 * kind of fault it finds, and fails where it finds one. A world fails the search only by a kind not found before. A
 * bug may still hide another in one world, since a host is compared up to its first difference.
 *
 *     bun run test:worlds                      worlds for 50 seconds, from a seed that is printed
 *     --seconds=<n> --seed=<n> --jobs=<n>      for how long, from which seed, and in how many processes
 *     --without=<bug>,…                        worlds without the form that shows an open bug, one of `forms`, so that
 *                                              the bugs it covers show, or without every form, by `--without=open`
 *     --world='<the world as it was printed>'  that world alone
 *
 *     bun run test:orders                      each world on one host, in an order of its fibers that a seed decides
 *     --world='…' --host=<host> --seed=<n>     that world alone, on that host, in the order of that seed
 *
 * A search of orders checks the promises alone, and compares no host with another: an order may rightly change what a
 * resumption or a restart does first. It is an alarm, since a change of the runtime moves every order a seed gives. So
 * an order that shows a bug becomes a test that a gate decides, and never a test by its seed.
 *
 * A world that shows a bug joins `src/runtime.worlds.test.ts`, as a `test.failing` while the bug is open.
 */
import fc from 'fast-check'
import { availableParallelism } from 'node:os'
import { parseArgs } from 'node:util'
import type { HostName, InOrder } from '../src/runtime.test_hosts.ts'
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
    if (act.act === 'Together' || act.act === 'Lossy') return [{ ...act, acts: act.acts.flatMap(one) }]
    return act.act === 'Advance' || act.act === 'Restart' || act.act === 'Deploy' || act.act === 'Resume' ? [act] : one(act)
  })
}

/** `world` with no new process. */
const oneProcess = (world: World): World => world.filter(({ act }) => act !== 'Restart' && act !== 'Deploy')

/** `world` whose runs never say `word`. */
const unsaid = (world: World, word: string): World =>
  changed(world, (act) =>
    act.act === 'Send' && act.say._tag === 'Errand'
      ? { ...act, say: { ...act.say, words: (act.say['words'] as ReadonlyArray<string>).filter((said) => said !== word) } }
      : act)

/** What takes the form that shows an open bug out of a world. */
type Form = Readonly<{
  without: (world: World) => World
  /** Whether a rehearsal alone has the bug, so that a search of orders keeps the form on the runtime. */
  ofRehearsals?: true
}>

/** The forms of the open bugs, by the bug's number. The fix of a bug takes its form out. */
const forms: Readonly<Record<string, Form>> = {
  // No two readings wait on one entity.
  135: {
    without: (world) => {
      const waited = new Set<number>()
      return changed(world, (act) => {
        if (act.act !== 'Wait') return act
        if (waited.has(act.on)) return null
        waited.add(act.on)
        return act
      })
    },
  },
  // No two commits are lost at once.
  138: { without: (world) => world.map((act) => (act.act === 'Lossy' ? { ...act, commits: act.commits.slice(0, 1) } : act)) },
  // No timer is due near an end of the dates.
  142: {
    without: (world) =>
      changed(world, (act) =>
        act.act === 'Send' && act.say._tag === 'Alarm' && Math.abs(Number(act.say['at'])) > 1e15
          ? { ...act, say: { ...act.say, at: 0 } }
          : act),
  },
  // No date of a state moves.
  143: { without: (world) => changed(world, (act) => (act.act === 'Send' && act.say._tag === 'Postpone' ? null : act)) },
  // No run dies of a value that no text shows.
  144: {
    without: (world) =>
      changed(world, (act) => (act.act === 'Release' && act.then === 'DieBare' ? { ...act, then: 'Die' } : act)),
  },
  // No version moves a timer.
  145: {
    ofRehearsals: true,
    without: (world) =>
      world.map((act) => (act.act === 'Deploy' ? { ...act, version: { ...act.version, shift: 0 } } : act)),
  },
  // No process ends, so none ends during a run.
  147: { ofRehearsals: true, without: oneProcess },
  // No run suspends its own entity, so none ends beside another that did.
  148: {
    ofRehearsals: true,
    without: (world) =>
      changed(unsaid(world, 'Break'), (act) =>
        act.act === 'Release' && act.then !== 'End' && act.then !== 'Again' ? { ...act, then: 'End' } : act),
  },
  // No program reads nothing.
  150: {
    ofRehearsals: true,
    without: (world) =>
      world.map((act) => (act.act === 'Deploy' ? { ...act, version: { ...act.version, unread: false } } : act)),
  },
  // No run creates two entities at once.
  151: { ofRehearsals: true, without: (world) => unsaid(world, 'Pair') },
  // No reason encodes to null.
  157: {
    without: (world) =>
      changed(world, (act) =>
        act.act === 'Send' && act.say._tag === 'Refuse' && act.say['reason'] === null
          ? { ...act, say: { ...act.say, reason: '' } }
          : act),
  },
}

const { values } = parseArgs({
  options: {
    seconds: { type: 'string', default: '50' },
    seed: { type: 'string', default: String(Date.now() % 1_000_000) },
    jobs: { type: 'string', default: String(Math.max(1, Math.floor(availableParallelism() / 2))) },
    without: { type: 'string', default: '' },
    world: { type: 'string' },
    orders: { type: 'boolean', default: false },
    host: { type: 'string', default: 'sqlite' },
  },
})
const [seconds, seed, jobs] = [Number(values.seconds), Number(values.seed), Number(values.jobs)]
for (const given of [seconds, seed, jobs]) {
  if (!Number.isSafeInteger(given) || given < 0) throw new Error('the seconds, the seed and the jobs are integers')
}
if (values.host !== 'sqlite' && values.host !== 'rehearsal') throw new Error('the host is sqlite or rehearsal')
const host: InOrder = values.host
const bugs = values.without === 'open' ? Object.keys(forms) : values.without.split(',').filter((bug) => bug !== '')
const without = bugs.map((bug) => {
  const form = forms[bug]
  if (form === undefined) throw new Error(`no form of bug ${bug} is known: ${Object.keys(forms).join(', ')}`)
  return form
})

const shown = (faults: ReadonlyArray<Fault>) =>
  faults.map(({ kind, detail }) => `${kind}\n    ${detail.split('\n').slice(0, 4).join('\n    ')}`).join('\n')

if (values.world !== undefined) {
  const player = new Player()
  const world = JSON.parse(values.world) as World
  const faults = await (values.orders ? player.playInOrder(world, host, seed) : player.play(world, hosts))
  player.stop()
  console.log(faults.length === 0 ? 'the world keeps every promise' : shown(faults))
  process.exit(faults.length === 0 ? 0 : 1)
}

/** A world as it is drawn: played on `hosts`, or on `host` in the order of `seed`. */
type Drawn = Readonly<{ world: World } & ({ hosts: ReadonlyArray<HostName> } | { host: InOrder; seed: number })>

const compared: fc.Arbitrary<Drawn> = fc.record({
  world: drawn,
  hosts: fc.constantFrom(false, false, false, true).map((all) => all ? hosts : hosts.filter((one) => one !== 'pg')),
})

const inOrder: fc.Arbitrary<Drawn> = fc.record({
  world: drawn,
  host: fc.constantFrom<InOrder>('sqlite', 'rehearsal'),
  seed: fc.noShrink(fc.nat()),
})

/** How many orders a smaller world is played in, since a seed gives another order to another world. */
const tries = 20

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
      let last: Readonly<{ found: Drawn; faults: ReadonlyArray<Fault> }> | undefined
      // The kinds of the world that fails first, by one of which a smaller world must fail too.
      let sought: ReadonlySet<string> | undefined
      // What the player itself failed of. No world is played after it, so that the search ends with it.
      let broken: unknown
      await fc.check(
        fc.asyncProperty(values.orders ? inOrder : compared, async (one) => {
          if (broken !== undefined) throw broken
          const world = without.reduce(
            (held, form) => ('hosts' in one || one.host === 'rehearsal' || !form.ofRehearsals ? form.without(held) : held),
            one.world,
          )
          // The first world is played in one order, and a smaller one in several.
          for (let order = 0; order < ('seed' in one && sought !== undefined ? tries : 1); order++) {
            const found: Drawn = 'seed' in one ? { ...one, world, seed: one.seed + order } : { ...one, world }
            const playing = 'seed' in found
              ? player.playInOrder(world, found.host, found.seed)
              : player.play(world, found.hosts)
            const all = await playing.catch((thrown: unknown) => {
              throw broken = thrown
            })
            const faults = all.filter(({ kind }) => sought === undefined ? !known.has(kind) : sought.has(kind))
            played++
            if (faults.length === 0) continue
            last = { found, faults }
            if (sought === undefined) {
              sought = new Set(faults.map(({ kind }) => kind))
              for (const kind of sought) known.add(kind)
            }
            return false
          }
          return true
        }),
        { numRuns: 1_000_000, seed: from++, interruptAfterTimeLimit: left },
      )
      if (broken !== undefined) throw broken
      if (last === undefined) return
      const { found, faults } = last
      // A kind that the smallest world does not show was another bug's, and is to be found again.
      for (const kind of sought ?? []) if (!faults.some((fault) => fault.kind === kind)) known.delete(kind)
      const order = 'seed' in found ? `--host=${found.host} --seed=${found.seed} ` : ''
      console.log(`${shown(faults)}\n  ${order}--world='${JSON.stringify(found.world)}'\n`)
    }
  } finally {
    player.stop()
  }
}

console.log(`worlds${values.orders ? ' in an order each' : ''} for ${seconds}s from the seed ${seed}, in ${jobs} processes\n`)
await Promise.all(Array.from({ length: jobs }, (_, job) => search(job)))
console.log(`${known.size} kinds of faults in ${played} worlds`)
// A search that had no time to play a world found nothing out.
process.exit(known.size === 0 && played > 0 ? 0 : 1)
