/**
 * The worlds of `runtime.test_worlds.ts`: those that showed a bug once, and worlds drawn anew at each run. Each one is
 * played on the runtime over SQLite, on a rehearsal and on the runtime over PostgreSQL, and most drawn ones on the first
 * two alone, which are faster. A drawn world that fails is printed as `scripts/worlds.ts` plays it again, and that
 * script draws many more.
 *
 * A world of an open bug is declared by `open`, and the fix of the bug declares it by `kept`. A world is never declared
 * by the seed of an order that shows a bug, since a change of the runtime moves every order a seed gives.
 */
import { afterAll, expect, test } from 'bun:test'
import fc from 'fast-check'
import { without } from './runtime.test_forms.ts'
import type { HostName } from './runtime.test_hosts.ts'
import { Player } from './runtime.test_player.ts'
import { type Act, drawn, first, type Forked, playedBy, type World } from './runtime.test_worlds.ts'

const hosts: ReadonlyArray<HostName> = ['sqlite', 'rehearsal', 'pg']

const player = new Player()
afterAll(() => player.stop())

/** A world that keeps every promise, alike on every host. */
const kept = (name: string, world: World) =>
  test(name, async () => expect(await player.play(world, hosts)).toEqual([]), 60_000)

/**
 * A world that breaks a promise while its bug is open. A player that fails is read as no fault, so that the test then
 * fails as it does once the bug is fixed, and not in silence as the bug.
 */
const open = (name: string, world: World) =>
  test.failing(name, async () => expect(await player.play(world, hosts).catch(() => [])).toEqual([]), 60_000)

const all = Bun.env['SCHEDULES'] === 'all'

/** How many processes play the drawn worlds of a test at once. */
const lanes = 4

/** Plays `runs` drawn worlds on `on`, dealt among the lanes. */
const playedDrawn = (runs: number, on: ReadonlyArray<HostName>) =>
  Promise.all(Array.from({ length: lanes }, async () => {
    const own = new Player()
    try {
      await fc.assert(
        fc.asyncProperty(drawn.map((world) => without(world)), async (world) => {
          const faults = await own.play(world, on)
          if (faults.length === 0) return
          const kinds = faults.map(({ kind, detail }) => `${kind}\n${detail}`).join('\n')
          throw new Error(`${kinds}\nbun run test:worlds --world='${JSON.stringify(world)}'`)
        }),
        { numRuns: Math.ceil(runs / lanes), includeErrorInReport: true },
      )
    } finally {
      own.stop()
    }
  }))

test('a drawn world keeps the promises of the design, on the runtime over SQLite as on a rehearsal', () =>
  playedDrawn(all ? 4_000 : 240, ['sqlite', 'rehearsal']), all ? 900_000 : 60_000)

test('a drawn world keeps the promises of the design, on the runtime over PostgreSQL as over SQLite', () =>
  playedDrawn(all ? 600 : 24, ['sqlite', 'pg']), all ? 900_000 : 60_000)

/** An order, whose operation says `words` to the entity `to`. */
const order = (slot: 'once' | 'often', to: 0 | 1 | 2, words: ReadonlyArray<'Hear' | 'Refuse' | 'Break' | 'Pair'>, guarded = false) =>
  ({ slot, to, words, guarded, holds: null }) as const

/** A caller's message that starts the operation of an order. */
const errand = (...given: Parameters<typeof order>) => ({ _tag: 'Errand', ...order(...given) }) as const

const alarm = (at: number) => ({ _tag: 'Alarm', at, starts: null }) as const

/** Lets the first run that waits say its next word, or end. */
const release = (then: 'End' | 'Again' | 'Break' | 'Die' | 'DieBare' = 'End') => ({ act: 'Release', pick: 0, then }) as const

const lastDate = 8_640_000_000_000_000

// Every act, message and word is in it but those of the next world, so a player that plays nothing, or a host that does not answer, fails here.
const everyAct: World = [
  { act: 'Send', to: 0, say: errand('often', 2, ['Hear', 'Refuse']) },
  { act: 'Send', to: 2, say: errand('once', 0, ['Hear', 'Break'], true) },
  release(),
  release(),
  { act: 'Wait', on: 0, beyond: 0 },
  {
    act: 'Together',
    acts: [
      { act: 'Send', to: 1, say: { _tag: 'Note', value: { when: lastDate, text: 'a', size: 1.5 } } },
      { act: 'Send', to: 0, say: alarm(4_000) },
      { act: 'Reindex', program: 0 },
    ],
  },
  { act: 'Joined', sends: [{ to: 0, say: { _tag: 'Hear' } }, { to: 1, say: { _tag: 'Hear' } }], rolls: false },
  { act: 'Send', to: 0, say: { _tag: 'Postpone' } },
  { act: 'Retry', pick: 0 },
  { act: 'Advance', ticks: 6 },
  { act: 'Restart' },
  release(),
  release('Die'),
  { act: 'Slow', yields: 3 },
  { act: 'Send', to: 0, say: { _tag: 'Break' } },
  { act: 'Send', to: 0, say: { _tag: 'Refuse', reason: 'no' } },
  { act: 'Deploy', program: 0, version: { ...first, mended: true, shift: 2 } },
  { act: 'Resume', on: 0 },
  { act: 'Send', to: 1, say: { _tag: 'Hear' } },
  { act: 'Deploy', program: 1, version: { ...first, unread: true } },
  { act: 'Advance', ticks: 2 },
  { act: 'Deploy', program: 1, version: first },
  { act: 'Send', to: 1, say: errand('often', 0, ['Pair']) },
  { act: 'Release', pick: 1, then: 'End' },
  { act: 'Lossy', commits: ['committed'], acts: [{ act: 'Send', to: 1, say: { _tag: 'Hear' } }, { act: 'Retry', pick: 0 }] },
  { act: 'Sweep', program: 0 },
  { act: 'Drain', acts: [{ act: 'Send', to: 1, say: { _tag: 'Hear' } }] },
  { act: 'Send', to: 1, say: alarm(20_000) },
  { act: 'Fire', on: 1 },
  { act: 'Crash', pick: 0 },
]
kept('a world of every act keeps the promises of the design, alike on every host', everyAct)

test('the world of every act has each act that plays a call of the public surface', () => {
  const acts = everyAct.flatMap((act): ReadonlyArray<Act | Forked> => 'acts' in act ? [act, ...act.acts] : [act])
  const played = new Set<string>(acts.map(({ act }) => act))
  const byItself = ['the start', 'each look', 'each act']
  expect(Object.values(playedBy).filter((by) => !byItself.includes(by) && !played.has(by))).toEqual([])
})

// The run sends again under the new program, and the entity that gives it the stored reply suspends in that step. The run
// is still under way as the world ends.
kept('a world that ends while a run is under way whose send suspended its receiver', [
  { act: 'Send', to: 2, say: errand('often', 0, ['Hear', 'Break']) },
  release(),
  { act: 'Send', to: 0, say: alarm(8_639_999_999_999_000) },
  { act: 'Deploy', program: 0, version: { ...first, shift: 4 } },
])

kept('a world of droppable runs, a request sent otherwise, launches beside a process and an idle version', [
  { act: 'Send', to: 0, say: { _tag: 'Watch' } },
  { act: 'Send', to: 0, say: { _tag: 'Stop', slot: 'loose' } },
  { act: 'Reuse', pick: 1, say: { _tag: 'Watch' } },
  { act: 'Send', to: 0, say: { _tag: 'Watch' } },
  { act: 'Send', to: 0, say: errand('often', 2, ['Hear']) },
  { act: 'Wait', on: 0, beyond: 0 },
  { act: 'Restart', beside: true },
  { act: 'Send', to: 0, say: { _tag: 'Stop', slot: 'often' } },
  { act: 'Deploy', program: 0, version: { ...first, shift: 1, idle: true }, beside: true },
  { act: 'Deploy', program: 0, version: { ...first, shift: 1 } },
  { act: 'Resume', on: 0 },
  release(),
  release(),
  release(),
])

// The run holds an entity as its process dies with its message, and the test of a rehearsal answers it once.
kept('a world where a run that holds an entity is lost as it ends, starts again, and is answered', [
  { act: 'Send', to: 0, say: { ...errand('often', 2, ['Hear']), holds: 1 } },
  release(),
  { act: 'Crash', pick: 0 },
  { ...release('Again'), answered: true },
  release(),
  { ...release(), answered: true },
])

kept('a world where a timer starts an operation, and another timer is due at the same time', [
  { act: 'Send', to: 0, say: { ...alarm(2_000), starts: order('often', 2, ['Hear']) } },
  { act: 'Send', to: 2, say: alarm(2_000) },
  { act: 'Fire', on: 0 },
  release(),
])

// Bug 178, once by the member of the entity and once by the handle.
for (const own of [true, false]) {
  kept(`a world where the message an entity died on suspends it again, resumed by the ${own ? 'member' : 'handle'}`, [
    { act: 'Send', to: 0, say: errand('often', 0, []) },
    release('Break'),
    { act: 'Resume', on: 0, own },
  ])
}

// Bug 179. A call of `settled` is made as each step opens its transaction.
kept('a world where settled is called while a timer fires, whose commit is heard of late', [
  { act: 'Slow', yields: 3 },
  { act: 'Send', to: 0, say: { ...alarm(1_000), starts: order('often', 0, []) } },
  { act: 'Advance', ticks: 1 },
])

// Bug 180.
kept('a world where a run that holds an entity sends to a suspended one', [
  { act: 'Send', to: 2, say: errand('often', 0, []) },
  release('Die'),
  { act: 'Send', to: 0, say: { ...errand('often', 2, ['Hear']), holds: 1 } },
  release(),
])

// Bugs 132 and 133.
kept('a world where the commit of a step that drops a droppable run is given as failed', [
  { act: 'Send', to: 0, say: { _tag: 'Watch' } },
  { act: 'Lossy', commits: ['committed'], acts: [{ act: 'Send', to: 0, say: { _tag: 'Stop', slot: 'loose' } }] },
])

// The step owed starts the run at the tick, while `settled` reads what is due.
kept('a world where settled is called while a step owed starts a run', [
  { act: 'Lossy', commits: ['committed', 'rolled back'], acts: [{ act: 'Send', to: 0, say: errand('often', 0, []) }] },
])

kept('a world where settled waits for a step owed, which a caller’s step takes', [
  {
    act: 'Lossy',
    commits: ['rolled back', 'rolled back'],
    acts: [{ act: 'Send', to: 0, say: { _tag: 'Hear' } }],
    touched: true,
  },
])

// The first drain ends as its last run at most once does. The second one cuts such a run, which is then unknown. The run
// that the caller of the second drain asks for is left to the next process, which starts it.
kept('a world where a process drains', [
  { act: 'Send', to: 0, say: errand('once', 2, ['Hear']) },
  { act: 'Send', to: 1, say: errand('often', 2, ['Hear']) },
  { act: 'Send', to: 2, say: alarm(1_000) },
  {
    act: 'Drain',
    acts: [
      { act: 'Send', to: 0, say: { _tag: 'Hear' } },
      release(),
      release(),
      { act: 'Send', to: 0, say: { _tag: 'Hear' } },
    ],
  },
  { act: 'Send', to: 0, say: errand('once', 2, ['Hear']) },
  { act: 'Drain', acts: [{ act: 'Send', to: 2, say: errand('once', 0, []) }, release()] },
])

// A process that drains leaves a timer due already to the next one, a tick later. The first request never took place, so
// the drain is where it arms its timer.
kept('a world where a process drains while a message rolled back is sent again', [
  { act: 'Joined', sends: [{ to: 0, say: alarm(0) }], rolls: true },
  { act: 'Send', to: 0, say: errand('once', 0, []) },
  { act: 'Drain', acts: [{ act: 'Retry', pick: 0 }] },
])

// A version that moves a timer earlier has it due already at the entity's first step, which the deploy takes where the
// entity holds an operation.
kept('a world where a process drains while a step finds a timer that a new version moved earlier', [
  { act: 'Deploy', program: 0, version: { ...first, shift: 5 } },
  { act: 'Send', to: 0, say: alarm(1_000) },
  { act: 'Advance', ticks: 3 },
  { act: 'Deploy', program: 0, version: first },
  { act: 'Send', to: 1, say: errand('once', 0, []) },
  { act: 'Drain', acts: [{ act: 'Send', to: 0, say: { _tag: 'Hear' } }] },
])

kept('a world where a process drains for a new version that moves a timer earlier', [
  { act: 'Deploy', program: 0, version: { ...first, shift: 5 } },
  { act: 'Send', to: 0, say: alarm(1_000) },
  { act: 'Send', to: 0, say: errand('once', 0, []) },
  { act: 'Advance', ticks: 3 },
  { act: 'Drain', acts: [], deploys: { program: 0, version: first } },
])

kept('a world where a process drains with a timer due of a program that reads nothing, for a version that reads it', [
  { act: 'Send', to: 0, say: alarm(1_000) },
  { act: 'Deploy', program: 0, version: { ...first, unread: true } },
  { act: 'Drain', acts: [], deploys: { program: 0, version: first } },
])

// The operation that the drain stores has no run yet, so each step of its entity tells of the timer again.
kept('a world where a process drains with a timer due beside an operation that waits for the next process', [
  { act: 'Send', to: 2, say: errand('once', 0, []) },
  { act: 'Drain', acts: [{ act: 'Send', to: 0, say: errand('often', 0, []) }, { act: 'Send', to: 0, say: alarm(0) }] },
])

kept('a world where a sweep leaves the replies that a run started again is given', [
  { act: 'Send', to: 0, say: errand('often', 2, ['Hear', 'Hear']) },
  release(),
  { act: 'Sweep', program: 1 },
  { act: 'Restart' },
  release(),
  release(),
])

kept('a world where two entities of a program are suspended, the second by its id first', [
  { act: 'Send', to: 1, say: errand('often', 1, []) },
  release('Die'),
  { act: 'Advance', ticks: 1 },
  { act: 'Send', to: 0, say: errand('often', 0, []) },
  release('Die'),
])

// Bug 128.
kept('a world where an entity is resumed while an at-most-once run is under way', [
  { act: 'Send', to: 0, say: errand('once', 0, []) },
  { act: 'Send', to: 0, say: { _tag: 'Watch' } },
  { act: 'Release', pick: 0, then: 'Die' },
  { act: 'Resume', on: 0 },
])

// It says that a world is played in an order at all. `bun run test:orders` searches the orders.
test('a world of every act keeps the promises of the design in the orders of some seeds', async () => {
  for (let seed = 0; seed < 10; seed++) expect(await player.playInOrder(everyAct, 'sqlite', seed)).toEqual([])
}, 60_000)

// The resumption wakes the run that waits to send, and starts again the run that died. That run waits where it died, so
// no order of the two is the scheduler's choice.
const resumedBeside: World = [
  { act: 'Send', to: 2, say: errand('often', 0, []) },
  release('Die'),
  { act: 'Send', to: 0, say: errand('once', 2, ['Hear']) },
  release(),
  { act: 'Resume', on: 2 },
  { act: 'Release', pick: 1, then: 'End' },
]
kept('a world where an entity is resumed while a run waits to send to it', resumedBeside)

test('a rehearsal keeps the promises of the design in the orders of some seeds', async () => {
  for (let seed = 0; seed < 10; seed++) expect(await player.playInOrder(resumedBeside, 'rehearsal', seed)).toEqual([])
}, 60_000)

kept('a world where two readings wait on one entity past its next step', [
  { act: 'Wait', on: 0, beyond: 1 },
  { act: 'Wait', on: 0, beyond: 1 },
  { act: 'Send', to: 0, say: { _tag: 'Hear' } },
])

kept('a world where a new version moves a timer past the last date', [
  { act: 'Send', to: 0, say: alarm(lastDate) },
  { act: 'Deploy', program: 0, version: { ...first, shift: 1 } },
  { act: 'Send', to: 0, say: { _tag: 'Hear' } },
])

kept('a world where a state holds a date past the last one', [
  { act: 'Send', to: 0, say: { _tag: 'Note', value: { when: lastDate, text: null, size: null } } },
  { act: 'Send', to: 0, say: { _tag: 'Postpone' } },
])

kept('a world where a run dies of a value that no text shows', [
  { act: 'Send', to: 0, say: errand('once', 0, []) },
  release('DieBare'),
])

kept('a world where a new version moves a timer later', [
  { act: 'Send', to: 0, say: alarm(1_000) },
  { act: 'Deploy', program: 0, version: { ...first, shift: 1 } },
  { act: 'Advance', ticks: 3 },
])

kept('a world where a run that handles defects sends to a suspended entity', [
  { act: 'Send', to: 0, say: errand('often', 0, []) },
  release('Die'),
  { act: 'Send', to: 2, say: errand('often', 0, ['Hear'], true) },
  release(),
])

kept('a world where a process restarts while a run is under way', [
  { act: 'Send', to: 0, say: errand('often', 0, ['Hear']) },
  { act: 'Restart' },
  release(),
])

kept('a world where a run ends while its entity is suspended', [
  { act: 'Send', to: 0, say: errand('often', 0, []) },
  { act: 'Send', to: 0, say: errand('once', 0, []) },
  release('Die'),
  release(),
])

kept('a world where time passes beside a program that reads nothing', [
  { act: 'Send', to: 0, say: alarm(1_000) },
  { act: 'Send', to: 2, say: alarm(2_000) },
  { act: 'Deploy', program: 0, version: { ...first, unread: true } },
  { act: 'Advance', ticks: 3 },
])

kept('a world where a program that reads nothing is deployed beside an operation under way', [
  { act: 'Send', to: 0, say: errand('once', 0, []) },
  { act: 'Send', to: 2, say: errand('once', 0, []) },
  { act: 'Deploy', program: 0, version: { ...first, unread: true } },
])

kept('a world where a rejection with no reason is asked for again', [
  { act: 'Send', to: 0, say: { _tag: 'Refuse', reason: null } },
  { act: 'Retry', pick: 0 },
])

// On a server the two transactions may deadlock, and the send that waits between them may be the call that fails.
kept('a world where a send waits between two transactions that take two entities in opposite orders', [
  {
    act: 'Together',
    acts: [
      { act: 'Joined', sends: [{ to: 1, say: { _tag: 'Hear' } }, { to: 0, say: { _tag: 'Hear' } }], rolls: false },
      { act: 'Joined', sends: [{ to: 0, say: { _tag: 'Hear' } }, { to: 1, say: { _tag: 'Hear' } }], rolls: false },
      { act: 'Send', to: 0, say: { _tag: 'Hear' } },
    ],
  },
])

// A run that holds an entity that no version reads dies by itself, before or after what else its act began.
const holding = (slot: 'once' | 'often', on: 0 | 2) => ({ ...errand(slot, 0, []), holds: on })
const unread = { program: 1, version: { ...first, unread: true } } as const

kept('a world where a process begins with a timer due beside a run that dies by itself', [
  { act: 'Send', to: 2, say: errand('once', 0, []) },
  { act: 'Drain', acts: [{ act: 'Send', to: 0, say: holding('once', 2) }, { act: 'Send', to: 0, say: alarm(0) }], deploys: unread },
])

kept('a world where a process begins with a run that dies by itself beside one that holds its entity', [
  { act: 'Send', to: 2, say: errand('once', 0, []) },
  {
    act: 'Drain',
    acts: [{ act: 'Send', to: 0, say: holding('once', 2) }, { act: 'Send', to: 1, say: holding('once', 0) }],
    deploys: unread,
  },
])

kept('a world where a transaction leaves a timer due beside a run that dies by itself', [
  { act: 'Deploy', ...unread },
  {
    act: 'Joined',
    sends: [{ to: 0, say: errand('once', 0, []) }, { to: 0, say: alarm(0) }, { to: 0, say: holding('often', 2) }],
    rolls: false,
  },
])

kept('a world where a transaction starts a run that dies by itself beside one that holds its entity', [
  { act: 'Deploy', ...unread },
  { act: 'Slow', yields: 5 },
  { act: 'Joined', sends: [{ to: 1, say: holding('once', 0) }, { to: 0, say: holding('once', 2) }], rolls: false },
])
