/**
 * The worlds of `runtime.test_worlds.ts` that showed a bug once, played on the runtime over SQLite, on a rehearsal and
 * on the runtime over PostgreSQL. `bun run test:worlds` draws worlds by itself, and prints each one it finds. While a
 * drawn world finds an open bug, no drawn world is played here.
 *
 * A world of an open bug is declared by `open`, and the fix of the bug declares it by `kept`. A world is never declared
 * by the seed of an order that shows a bug, since a change of the runtime moves every order a seed gives.
 */
import { afterAll, expect, test } from 'bun:test'
import type { HostName } from './runtime.test_hosts.ts'
import { Player } from './runtime.test_player.ts'
import { first, type World } from './runtime.test_worlds.ts'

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

/** A caller's message that starts an operation, which says `words` to the entity `to`. */
const errand = (slot: 'once' | 'often', to: 0 | 1 | 2, words: ReadonlyArray<'Hear' | 'Refuse' | 'Break' | 'Pair'>, guarded = false) =>
  ({ _tag: 'Errand', slot, to, words, guarded }) as const

const alarm = (at: number) => ({ _tag: 'Alarm', at }) as const

/** Lets the first run that waits say its next word, or end. */
const release = (then: 'End' | 'Again' | 'Break' | 'Die' | 'DieBare' = 'End') => ({ act: 'Release', pick: 0, then }) as const

const lastDate = 8_640_000_000_000_000

// Every act, message and word is in it, so a player that plays nothing, or a host that does not answer, fails here.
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
  { act: 'Send', to: 0, say: { _tag: 'Postpone' } },
  { act: 'Retry', pick: 0 },
  { act: 'Advance', ticks: 6 },
  { act: 'Restart' },
  release(),
  release('Die'),
  { act: 'Send', to: 0, say: { _tag: 'Break' } },
  { act: 'Send', to: 0, say: { _tag: 'Refuse', reason: 'no' } },
  { act: 'Deploy', program: 0, version: { mended: true, shift: 2, unread: false } },
  { act: 'Resume', on: 0 },
  { act: 'Send', to: 1, say: { _tag: 'Hear' } },
  { act: 'Deploy', program: 1, version: { ...first, unread: true } },
  { act: 'Advance', ticks: 2 },
  { act: 'Deploy', program: 1, version: first },
  { act: 'Send', to: 1, say: errand('often', 0, ['Pair']) },
  { act: 'Release', pick: 1, then: 'End' },
  { act: 'Lossy', commits: ['committed'], acts: [{ act: 'Send', to: 1, say: { _tag: 'Hear' } }, { act: 'Retry', pick: 0 }] },
]
kept('a world of every act keeps the promises of the design, alike on every host', everyAct)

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

// Bug 135.
open('a world where two readings wait on one entity past its next step', [
  { act: 'Wait', on: 0, beyond: 1 },
  { act: 'Wait', on: 0, beyond: 1 },
  { act: 'Send', to: 0, say: { _tag: 'Hear' } },
])

// Bug 142.
open('a world where a new version moves a timer past the last date', [
  { act: 'Send', to: 0, say: alarm(lastDate) },
  { act: 'Deploy', program: 0, version: { ...first, shift: 1 } },
  { act: 'Send', to: 0, say: { _tag: 'Hear' } },
])

// Bug 143.
open('a world where a state holds a date past the last one', [
  { act: 'Send', to: 0, say: { _tag: 'Note', value: { when: lastDate, text: null, size: null } } },
  { act: 'Send', to: 0, say: { _tag: 'Postpone' } },
])

// Bug 144.
open('a world where a run dies of a value that no text shows', [
  { act: 'Send', to: 0, say: errand('once', 0, []) },
  release('DieBare'),
])

// Bug 145.
open('a world where a new version moves a timer later', [
  { act: 'Send', to: 0, say: alarm(1_000) },
  { act: 'Deploy', program: 0, version: { ...first, shift: 1 } },
  { act: 'Advance', ticks: 3 },
])

// Bug 146.
open('a world where a run that handles defects sends to a suspended entity', [
  { act: 'Send', to: 0, say: errand('often', 0, []) },
  release('Die'),
  { act: 'Send', to: 2, say: errand('often', 0, ['Hear'], true) },
  release(),
])

// Bug 147.
open('a world where a process restarts while a run is under way', [
  { act: 'Send', to: 0, say: errand('often', 0, ['Hear']) },
  { act: 'Restart' },
  release(),
])

// Bug 148.
open('a world where a run ends while its entity is suspended', [
  { act: 'Send', to: 0, say: errand('often', 0, []) },
  { act: 'Send', to: 0, say: errand('once', 0, []) },
  release('Die'),
  release(),
])

// Bug 150.
open('a world where time passes beside a program that reads nothing', [
  { act: 'Send', to: 0, say: alarm(1_000) },
  { act: 'Send', to: 2, say: alarm(2_000) },
  { act: 'Deploy', program: 0, version: { ...first, unread: true } },
  { act: 'Advance', ticks: 3 },
])

// Bug 150.
open('a world where a program that reads nothing is deployed beside an operation under way', [
  { act: 'Send', to: 0, say: errand('once', 0, []) },
  { act: 'Send', to: 2, say: errand('once', 0, []) },
  { act: 'Deploy', program: 0, version: { ...first, unread: true } },
])

// Bug 157.
open('a world where a rejection whose reason encodes to null is asked for again', [
  { act: 'Send', to: 0, say: { _tag: 'Refuse', reason: null } },
  { act: 'Retry', pick: 0 },
])
