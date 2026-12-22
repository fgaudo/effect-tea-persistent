/**
 * Children on the runtime: a parent deployed, whose children's steps, messages, ids, work and runners the runtime
 * stores and runs as the parent's. Each test runs on SQLite and on PostgreSQL, under `TestClock`.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { InvariantDefect, type Json } from './program.ts'
import { launch } from './runtime.ts'
import {
  type BinId,
  type Charge,
  type Charged,
  rangFirst,
  rangSecond,
  ringsAt,
  shelf,
  unstored,
} from './runtime.test_children.ts'
import { clientOf, dialects, quietly } from './runtime.test_shared.ts'
import { onEach } from './storage.test_databases.ts'

const a: BinId = { shelf: 's', slot: '1' }
const b: BinId = { shelf: 's', slot: '2' }
const empty = { bumps: 0, seen: [], charge: 'None', ringing: false, rung: [] } as const

const charged = (_: Charge): Effect.Effect<Charged> => Effect.succeed({ _tag: 'Charged', known: true })
const first = shelf(rangFirst, charged)

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(
      Effect.scoped(Effect.orDie(body)).pipe(Effect.provide(TestClock.layer()), Effect.provide(clientOf(dialect)), quietly),
    ))

/** The reason of the defect `exit` failed with. */
const reasonOf = (exit: Exit.Exit<unknown, unknown>) => {
  const died = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
  return died instanceof InvariantDefect ? died.reason : String(died)
}

/** Every table of the runtime, each row as JSON. */
const tables = [
  'effecttea_entities',
  'effecttea_entity_keys',
  'effecttea_mailbox',
  'effecttea_replies',
  'effecttea_answers',
  'effecttea_waiting',
  'effecttea_projections',
  'effecttea_outbox',
  'effecttea_migrations',
]
const everyRow = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const rows: Array<string> = []
  for (const table of tables) {
    for (const row of yield* sql.unsafe(`SELECT * FROM ${table}`)) {
      rows.push(JSON.stringify(row, (_, value: unknown) => (typeof value === 'bigint' ? Number(value) : value)))
    }
  }
  return rows
}).pipe(Effect.orDie)

test("a child's step stores the child's state in the parent's, its row of the outbox holds the wrapped message, and no table holds its event", () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch()
    const shelves = yield* runtime.deploy(first, { keep: 'forever', outbox: true })
    yield* shelves.create('s', { requestId: 'c', sender: 'ann' })
    yield* shelves.send('s', { _tag: 'Add', id: a }, { requestId: 'r1', sender: 'ann' })
    const bump = { _tag: 'Bin', id: a, message: { _tag: 'Bump' } } as const
    expect(yield* shelves.send('s', bump, { requestId: 'r2', sender: 'ann' })).toEqual({ _tag: 'Accepted' })
    yield* runtime.settled
    const stored = yield* shelves.inspect('s')
    expect(stored?.state.bins).toEqual([[a, { ...empty, bumps: 1, seen: [{ at: 0, from: 'ann' }] }]])
    expect(stored?.state.heard).toBe(1)
    const rows = yield* sql<{ kind: string; message: string | null }>`
      SELECT kind, message FROM effecttea_outbox ORDER BY step`
    expect(rows.map(({ kind, message }) => [kind, message === null ? null : JSON.parse(message)]))
      .toEqual([['Creation', null], ['Inbound', { _tag: 'Add', id: a }], ['Inbound', bump]])
    expect((yield* everyRow).filter((row) => row.includes(unstored))).toEqual([])
  })))

test("a migration of internal reads a child's message as it is stored, wrapped under the child's name", () =>
  run(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const before = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const older = yield* Effect.provideService(before.deploy(first, { keep: 'forever' }), Scope.Scope, scope)
    yield* older.create('s', { requestId: 'c', sender: 'ann' })
    yield* older.send('s', { _tag: 'Add', id: a }, { requestId: 'r1', sender: 'ann' })
    yield* older.send('s', { _tag: 'Open' }, { requestId: 'r2', sender: 'ann' })
    yield* older.send('s', { _tag: 'Bin', id: a, message: { _tag: 'Ring' } }, { requestId: 'r3', sender: 'ann' })
    yield* older.send('s', { _tag: 'Spare', message: { _tag: 'Ring' } }, { requestId: 'r4', sender: 'ann' })
    const armed = (yield* older.inspect('s'))?.work.map(({ key, incarnation }) => [key, incarnation])
    expect(armed).toHaveLength(2)
    yield* Scope.close(scope, Exit.void)
    // The second version writes `loud` under its own name, so the stored messages of the first need a migration.
    const renamed = (json: Json): Json => {
      const { message, ...wrapper } = json as Readonly<Record<string, Json>>
      const { noisy, ...rest } = message as Readonly<Record<string, Json>>
      return { ...wrapper, message: noisy === undefined ? rest : { ...rest, loud: noisy } }
    }
    const later = yield* launch()
    const newer = yield* later.deploy(shelf(rangSecond, charged, [{ internal: renamed }]), { keep: 'forever' })
    // A step activates the entity by the new version, which keeps each timer whose migrated message `work` gives.
    yield* newer.send('s', { _tag: 'Add', id: b }, { requestId: 'r5', sender: 'ann' })
    expect((yield* newer.inspect('s'))?.work.map(({ key, incarnation }) => [key, incarnation])).toEqual(armed)
    yield* TestClock.setTime(DateTime.toEpochMillis(ringsAt))
    yield* later.settled
    const state = (yield* newer.inspect('s'))?.state
    expect(state?.bins.map(([, bin]) => bin.rung)).toEqual([[false], []])
    expect(state?.spare).toMatchObject({ value: { rung: [false] } })
  })))

test("a child is given the parent's meta, for a message routed to it and for one its parent tells it", () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const shelves = yield* runtime.deploy(first, { keep: 'forever' })
    yield* shelves.create('s', { requestId: 'c', sender: 'ann' })
    yield* shelves.send('s', { _tag: 'Add', id: a }, { requestId: 'r1', sender: 'ann' })
    yield* TestClock.adjust(1_000)
    yield* shelves.send('s', { _tag: 'Bin', id: a, message: { _tag: 'Bump' } }, { requestId: 'r2', sender: 'bob' })
    yield* TestClock.adjust(1_000)
    yield* shelves.send('s', { _tag: 'PokeAll' }, { requestId: 'r3', sender: 'cy' })
    expect((yield* shelves.inspect('s'))?.state.bins).toEqual([[a, {
      ...empty,
      bumps: 1,
      seen: [{ at: 1_000, from: 'bob' }, { at: 2_000, from: 'cy' }],
    }]])
  })))

test("a handler of children by id tells another child through its children, with the parent's meta", () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const shelves = yield* runtime.deploy(first, { keep: 'forever' })
    yield* shelves.create('s', { requestId: 'c', sender: 'ann' })
    yield* shelves.send('s', { _tag: 'Add', id: a }, { requestId: 'r1', sender: 'ann' })
    yield* shelves.send('s', { _tag: 'Open' }, { requestId: 'r2', sender: 'ann' })
    yield* TestClock.adjust(1_000)
    yield* shelves.send('s', { _tag: 'Bin', id: a, message: { _tag: 'Bump' } }, { requestId: 'r3', sender: 'bob' })
    const state = (yield* shelves.inspect('s'))?.state
    expect(state?.heard).toBe(1)
    expect(state?.spare).toMatchObject({ value: { seen: [{ at: 1_000, from: 'bob' }] } })
    expect((yield* shelves.read('s'))?.projection).toEqual({ bins: [1], spare: 0, heard: 1 })
  })))

test('two ids of a child that encode alike are one child, and its work is held under one key', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const shelves = yield* runtime.deploy(first, { keep: 'forever' })
    yield* shelves.create('s', { requestId: 'c', sender: 'ann' })
    yield* shelves.send('s', { _tag: 'Add', id: a }, { requestId: 'r1', sender: 'ann' })
    // The fields of the id in the other order, which a caller's JSON may give.
    const reordered = { slot: a.slot, shelf: a.shelf }
    const charge = { _tag: 'Bin', id: reordered, message: { _tag: 'Charge' } } as const
    expect(yield* shelves.send('s', charge, { requestId: 'r2', sender: 'ann' })).toEqual({ _tag: 'Accepted' })
    expect(yield* shelves.send('s', charge, { requestId: 'r3', sender: 'ann' }))
      .toEqual({ _tag: 'Rejected', reason: null })
    yield* runtime.settled
    expect((yield* shelves.inspect('s'))?.state.bins).toEqual([[a, { ...empty, charge: 'Charged' }]])
  })))

test('a child that leaves the state with an operation under way is a defect, which stores nothing', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const shelves = yield* runtime.deploy(shelf(rangFirst, () => Effect.never), { keep: 'forever' })
    yield* shelves.create('s', { requestId: 'c', sender: 'ann' })
    yield* shelves.send('s', { _tag: 'Add', id: a }, { requestId: 'r1', sender: 'ann' })
    yield* shelves.send('s', { _tag: 'Bin', id: a, message: { _tag: 'Charge' } }, { requestId: 'r2', sender: 'ann' })
    const before = yield* shelves.inspect('s')
    const dropped = yield* Effect.exit(shelves.send('s', { _tag: 'Drop', id: a }, { requestId: 'r3', sender: 'ann' }))
    expect(reasonOf(dropped))
      .toBe(`the step dropped the operation under '["Bin.charge",{"shelf":"s","slot":"1"}]' before its completion`)
    expect(yield* shelves.inspect('s')).toEqual(before)
  })))

test('a child focused by Optic.some is absent until its parent puts it in the state, and holds work while present', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const shelves = yield* runtime.deploy(first, { keep: 'forever' })
    yield* shelves.create('s', { requestId: 'c', sender: 'ann' })
    const ring = { _tag: 'Spare', message: { _tag: 'Ring' } } as const
    expect(yield* shelves.send('s', ring, { requestId: 'r1', sender: 'ann' }))
      .toEqual({ _tag: 'Rejected', reason: null })
    expect((yield* shelves.read('s'))?.projection.spare).toBeNull()
    yield* shelves.send('s', { _tag: 'Open' }, { requestId: 'r2', sender: 'ann' })
    expect(yield* shelves.send('s', ring, { requestId: 'r3', sender: 'ann' })).toEqual({ _tag: 'Accepted' })
    expect((yield* shelves.read('s'))?.projection.spare).toBe(0)
    expect((yield* shelves.inspect('s'))?.work.map(({ key }) => key)).toEqual([{ name: 'Spare.ring' }])
    // A timer may be dropped in any state, so the spare leaves with its timer.
    yield* shelves.send('s', { _tag: 'Close' }, { requestId: 'r4', sender: 'ann' })
    expect((yield* shelves.inspect('s'))?.work).toEqual([])
    expect(yield* shelves.send('s', ring, { requestId: 'r5', sender: 'ann' }))
      .toEqual({ _tag: 'Rejected', reason: null })
  })))

test("a child's runner keeps its delivery: an at-most-once operation a crash interrupted delivers its unknown, wrapped", () =>
  run(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const before = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const older = yield* Effect.provideService(before.deploy(shelf(rangFirst, () => Effect.never), { keep: 'forever' }), Scope.Scope, scope)
    yield* older.create('s', { requestId: 'c', sender: 'ann' })
    yield* older.send('s', { _tag: 'Add', id: a }, { requestId: 'r1', sender: 'ann' })
    yield* older.send('s', { _tag: 'Bin', id: a, message: { _tag: 'Charge' } }, { requestId: 'r2', sender: 'ann' })
    yield* Scope.close(scope, Exit.void)
    const runs: Array<Charge> = []
    const later = yield* launch()
    const newer = yield* later.deploy(shelf(rangFirst, (charge) => {
      runs.push(charge)
      return charged(charge)
    }), { keep: 'forever' })
    yield* later.settled
    expect(runs).toEqual([])
    expect((yield* newer.inspect('s'))?.state.bins).toEqual([[a, { ...empty, charge: 'Unknown' }]])
  })))
