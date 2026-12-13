/**
 * What a deploy of another version meets on the runtime: the rows the version before wrote, read through the
 * migrations, and the rows of a version the program does not have. Each test runs on SQLite and on PostgreSQL,
 * under the test's clock.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import type { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { type IdempotencyKey, type Json, type Migration, noWork, operation, program, timer } from './program.ts'
import { launch, type Runtime } from './runtime.ts'
import { clientOf, dialects, quiet, quietly } from './runtime.test_shared.ts'
import { onEach } from './storage.test_databases.ts'

const keep = 'forever' as const

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(
      Effect.scoped(Effect.orDie(body)).pipe(Effect.provide([clientOf(dialect), TestClock.layer()]), quietly),
    ))

/** The message of the defect `effect` dies with, or 'no defect'. */
const defect = (effect: Effect.Effect<unknown>) =>
  Effect.map(Effect.exit(effect), (exit) =>
    Exit.isFailure(exit) ? String((Cause.squash(exit.cause) as { message?: string }).message) : 'no defect')

/** A runtime launched in a scope of its own, which `die` closes as a crash does. */
const process = Effect.gen(function*() {
  const scope = yield* Scope.make()
  const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
  const deploy: Runtime['deploy'] = (program, options) =>
    Effect.provideService(runtime.deploy(program, options), Scope.Scope, scope)
  return { deploy, die: Scope.close(scope, Exit.void) }
})

/**
 * A bell that rings once at the time its flags give, indexed by whether it rang where `indexed` says so, at the
 * version its `migrations` give it.
 */
const bell = (migrations: ReadonlyArray<Migration>, indexed = false) =>
  program({
    state: Schema.Struct({ at: Schema.Int, rang: Schema.Boolean }),
    flags: Schema.Struct({ at: Schema.Int }),
    inbound: Schema.TaggedStruct('Ping', {}),
    internal: Schema.TaggedStruct('Ring', {}),
    projection: Schema.Struct({ rang: Schema.Boolean }),
  })({
    name: 'Bell',
    keys: ['ring'],
    init: ({ at }) => ({ at, rang: false }),
    update: (message) => (state) => message._tag === 'Ring' ? { ...state, rang: true } : state,
    work: (state) => state.rang ? noWork : { ring: timer(DateTime.makeUnsafe(state.at), { _tag: 'Ring' }) },
    project: ({ rang }) => ({ rang }),
    indexes: indexed ? { rang: ({ rang }: { rang: boolean }) => rang } : {},
    migrations,
  })

/** A time no test reaches, so that a bell created for it never rings. */
const never = 2 ** 40

test('a row of a version the program does not have fails each call that meets it, and the process serves the rest', () =>
  run(Effect.gen(function*() {
    const later = yield* process
    const laterBells = yield* later.deploy(bell([{}]))
    yield* laterBells.create('a', { requestId: 'c', flags: { at: never } })
    yield* later.die
    const before = yield* (yield* launch()).deploy(bell([]))
    yield* before.create('b', { requestId: 'c', flags: { at: 20 } })
    const unread = "'Bell' is version 1, and has no reading of version 2"
    expect(yield* defect(before.send('a', { _tag: 'Ping' }, { requestId: 'p', keep }))).toBe(unread)
    expect(yield* defect(before.read('a'))).toBe(unread)
    expect(yield* defect(before.query({ limit: 10 }))).toBe(unread)
    expect(yield* before.send('b', { _tag: 'Ping' }, { requestId: 'p', keep })).toEqual({ _tag: 'Accepted' })
    yield* TestClock.adjust(30)
    yield* quiet
    expect((yield* before.read('b'))?.projection).toEqual({ rang: true })
  })))

// Bug of docs/bugs.md: the waker fires the due timers by id, and the fire of `a` dies of the row it cannot read. The
// defect ends the waker's fiber, which logs nothing, and no timer of the program fires again in the process.
test.failing('a due timer of a row of a version the program does not have stops no other timer of the program', () =>
  run(Effect.gen(function*() {
    const later = yield* process
    const laterBells = yield* later.deploy(bell([{}]))
    yield* laterBells.create('a', { requestId: 'c', flags: { at: 10 } })
    yield* later.die
    const before = yield* (yield* launch()).deploy(bell([]))
    yield* before.create('b', { requestId: 'c', flags: { at: 20 } })
    yield* TestClock.adjust(30)
    yield* quiet
    expect((yield* before.read('b'))?.projection).toEqual({ rang: true })
  })))

type Runs = Array<Readonly<{ operation: Json; key: IdempotencyKey }>>

/** A runner that records each run in `runs` and waits for ever, so that a run is under way when its process dies. */
const recorded = (runs: Runs) =>
  operation((ship: Json, key) => Effect.andThen(Effect.sync(() => runs.push({ operation: ship, key })), Effect.never))

/** A parcel shipped to the address its state holds, at its first version: the operation holds the address as `to`. */
const parcel = (runs: Runs) =>
  program({
    state: Schema.Struct({ address: Schema.String }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Ping', {}),
    internal: Schema.TaggedStruct('Shipped', {}),
    operation: Schema.TaggedStruct('Ship', { to: Schema.String }),
    projection: Schema.Null,
  })({
    name: 'Parcel',
    keys: ['ship'],
    init: () => ({ address: 'Rome' }),
    update: () => (state) => state,
    work: (state) => ({ ship: { _tag: 'Ship', to: state.address } }),
    operations: { Ship: recorded(runs) },
    project: () => null,
  })

/**
 * The parcel at its second version, whose operation holds the address as `address`. Its migration of `operation`
 * reads a stored `to` as the address `migrated` gives.
 */
const relabelled = (runs: Runs, migrated: (to: string) => string) =>
  program({
    state: Schema.Struct({ address: Schema.String }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Ping', {}),
    internal: Schema.TaggedStruct('Shipped', {}),
    operation: Schema.TaggedStruct('Ship', { address: Schema.String }),
    projection: Schema.Null,
  })({
    name: 'Parcel',
    keys: ['ship'],
    init: () => ({ address: 'Rome' }),
    update: () => (state) => state,
    work: (state) => ({ ship: { _tag: 'Ship', address: state.address } }),
    operations: { Ship: recorded(runs) },
    project: () => null,
    migrations: [{ operation: (json) => ({ _tag: 'Ship', address: migrated((json as { to: string }).to) }) }],
  })

test('a migration of operation that gives the operation work derives keeps the run under way, under its key', () =>
  run(Effect.gen(function*() {
    const runs: Runs = []
    const first = yield* process
    yield* (yield* first.deploy(parcel(runs))).create('p', { requestId: 'c' })
    yield* quiet
    yield* first.die
    // The deploy runs again the operation a crash interrupted, as the migration reads it.
    const second = yield* process
    const parcels = yield* second.deploy(relabelled(runs, (to) => to))
    yield* quiet
    expect(runs.map((ran) => ran.operation)).toEqual([{ _tag: 'Ship', to: 'Rome' }, { _tag: 'Ship', address: 'Rome' }])
    expect(runs[0]?.key).toBeString()
    expect(runs[1]?.key).toBe(runs[0]!.key)
    expect(yield* parcels.suspended).toEqual([])
    yield* second.die
    // A migration that gives other work than the state derives is a defect at the activation.
    const third = yield* process
    const astray = yield* third.deploy(relabelled(runs, () => 'Paris'))
    yield* quiet
    expect(runs).toHaveLength(2)
    expect((yield* astray.suspended).map(({ id, on }) => [id, on._tag])).toEqual([['p', 'Activation']])
    yield* third.die
  })))

test('a deploy that restarts an entity of a version the program does not have dies', () =>
  run(Effect.gen(function*() {
    const runs: Runs = []
    const later = yield* process
    yield* (yield* later.deploy(relabelled(runs, (to) => to))).create('p', { requestId: 'c' })
    yield* quiet
    yield* later.die
    const before = yield* launch()
    expect(yield* defect(before.deploy(parcel(runs)))).toBe("'Parcel' is version 1, and has no reading of version 2")
  })))

test('read gives the defect of a migration that dies on the row', () =>
  run(Effect.gen(function*() {
    const first = yield* process
    yield* (yield* first.deploy(bell([]))).create('a', { requestId: 'c', flags: { at: never } })
    yield* first.die
    const dying = yield* (yield* launch()).deploy(bell([{
      projection: () => {
        throw new Error('the migration dies')
      },
    }]))
    expect(yield* defect(dying.read('a'))).toBe('the migration dies')
  })))

test('a query by an index a deploy adds misses the rows the version before wrote, until reindex writes them', () =>
  run(Effect.gen(function*() {
    const first = yield* process
    yield* (yield* first.deploy(bell([]))).create('a', { requestId: 'c', flags: { at: never } })
    yield* first.die
    const indexed = yield* (yield* launch()).deploy(bell([], true))
    yield* indexed.create('b', { requestId: 'c', flags: { at: never } })
    const unrung = Effect.map(
      indexed.query({ where: [{ index: 'rang', is: '=', value: false }], limit: 10 }),
      (rows) => rows.map(({ id }) => id),
    )
    expect(yield* unrung).toEqual(['b'])
    expect(yield* indexed.reindex).toEqual({ written: 2, failed: [] })
    expect(yield* unrung).toEqual(['a', 'b'])
  })))
