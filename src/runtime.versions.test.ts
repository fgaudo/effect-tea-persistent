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
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { check } from './check.ts'
import { create, type Entities, type IdempotencyKey, type Index, index, type Json, type Migration, noWork, operation, program, timer, type TypesOf } from './program.ts'
import { type Handle, launch, launchProbed, type Point, type Runtime } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { databaseId } from './runtime.test_desk.ts'
import { onTestClock, quiet } from './runtime.test_shared.ts'
import { batch } from './storage.ts'

const keep = 'forever' as const

/** The messages of the errors logged while a test runs. */
const errors: Array<string> = []

/** A logger that keeps the messages of the errors, so that a test reads what the runtime's fibers logged. */
const kept = Logger.make(({ logLevel, message }) => {
  if (logLevel !== 'Error') return
  const parts = Array.isArray(message) ? message : [message]
  errors.push(parts.filter((part): part is string => typeof part === 'string').join(' '))
})

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  onTestClock(Effect.suspend(() => {
    errors.length = 0
    return Effect.scoped(body)
  }).pipe(Effect.provide(Logger.layer([kept]))))

/** The message of the defect `effect` dies with, or 'no defect'. */
const defect = (effect: Effect.Effect<unknown, unknown>) =>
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
    // The version without the index is typed as the one with it, so that one handle's type queries both.
    indexes: (indexed ? { rang: index.boolean(({ rang }: { rang: boolean }) => rang) } : {}) as {
      rang: Index<{ rang: boolean }, 'boolean'>
    },
    migrations,
  })

/** The ids of the bells that a query by the index finds, rung or not. */
const found = (bells: Handle<TypesOf<ReturnType<typeof bell>>>, rang: boolean) =>
  Effect.map(bells.query({ where: [{ index: 'rang', is: '=', value: rang }], limit: 10 }), (rows) => rows.map(({ id }) => id))

/** A time no test reaches, so that a bell created for it never rings. */
const never = 2 ** 40

test('a row of a version the program does not have fails each call that meets it, and the process serves the rest', () =>
  run(Effect.gen(function*() {
    const later = yield* process
    const laterBells = yield* later.deploy(bell([{}]), { keep })
    yield* laterBells.create('a', { requestId: 'c', flags: { at: never } })
    yield* later.die
    const before = yield* (yield* launch()).deploy(bell([]), { keep })
    yield* before.create('b', { requestId: 'c', flags: { at: 20 } })
    const unread = "'Bell' is version 1, and has no reading of version 2"
    expect(yield* defect(before.send('a', { _tag: 'Ping' }, { requestId: 'p' }))).toBe(unread)
    expect(yield* defect(before.read('a'))).toBe(unread)
    expect(yield* defect(before.query({ limit: 10 }))).toBe(unread)
    expect(yield* defect(before.inspect('a'))).toBe(unread)
    expect(yield* before.send('b', { _tag: 'Ping' }, { requestId: 'p' })).toEqual({ _tag: 'Accepted' })
    yield* TestClock.adjust(30)
    yield* quiet
    expect((yield* before.read('b'))?.projection).toEqual({ rang: true })
  })), 60_000)

test('a stored state that the new schema refuses fails each call that meets it, and the process serves the rest', () =>
  run(Effect.gen(function*() {
    const first = yield* process
    const bells = yield* first.deploy(bell([]), { keep })
    yield* bells.create('a', { requestId: 'c', flags: { at: never } })
    yield* bells.send('a', { _tag: 'Ping' }, { requestId: 'answered' })
    yield* bells.create('b', { requestId: 'c', flags: { at: 20 } })
    yield* first.die
    const soon = Schema.Struct({ at: Schema.Int.check(Schema.isLessThan(1_000)), rang: Schema.Boolean })
    const strict = { ...bell([{}]), schemas: { ...bell([{}]).schemas, state: soon } }
    const later = yield* (yield* launch()).deploy(strict, { keep })
    const calls = [
      later.send('a', { _tag: 'Ping' }, { requestId: 'p' }),
      later.send('a', { _tag: 'Ping' }, { requestId: 'answered' }),
      later.create('a', { requestId: 'c', flags: { at: 1 } }),
      later.resume('a'),
      later.inspect('a'),
    ]
    for (const call of calls) expect(yield* defect(call)).toContain('at ["at"]')
    // `read` gives the row of the read model, and does not meet the state.
    expect(yield* later.read('a')).toEqual({ step: 1, projection: { rang: false } })
    yield* TestClock.adjust(30)
    yield* quiet
    expect((yield* later.read('b'))?.projection).toEqual({ rang: true })
  })))

test('a program deployed under another name finds no entity, and the old name finds each as it was', () =>
  run(Effect.gen(function*() {
    const first = yield* process
    yield* (yield* first.deploy(bell([]), { keep })).create('a', { requestId: 'c', flags: { at: 10 } })
    yield* first.die
    const runtime = yield* launch()
    const renamed = yield* runtime.deploy({ ...bell([]), name: 'Chime' }, { keep })
    yield* TestClock.adjust(30)
    yield* quiet
    expect(yield* renamed.read('a')).toBeNull()
    expect(yield* renamed.send('a', { _tag: 'Ping' }, { requestId: 'p' })).toEqual({ _tag: 'NotFound' })
    const bells = yield* runtime.deploy(bell([]), { keep })
    yield* quiet
    expect((yield* bells.read('a'))?.projection).toEqual({ rang: true })
  })))

test('a due timer of a row of a version the program does not have waits for a deploy that reads it, and the rest fire', () =>
  run(Effect.gen(function*() {
    const later = yield* process
    const laterBells = yield* later.deploy(bell([{}]), { keep })
    yield* laterBells.create('a', { requestId: 'c', flags: { at: 10 } })
    yield* later.die
    const earlier = yield* process
    const before = yield* earlier.deploy(bell([]), { keep })
    yield* before.create('b', { requestId: 'c', flags: { at: 20 } })
    yield* TestClock.adjust(30)
    yield* quiet
    expect((yield* before.read('b'))?.projection).toEqual({ rang: true })
    expect(errors).toEqual(["a step of Bell 'a' died; it waits for a deploy"])
    yield* earlier.die
    const again = yield* (yield* launch()).deploy(bell([{}]), { keep })
    yield* quiet
    expect((yield* again.read('a'))?.projection).toEqual({ rang: true })
  })))

test('the waker reads a row whose fire died once in a deploy, however often it wakes, and settled ends', () =>
  run(Effect.gen(function*() {
    const first = yield* process
    yield* (yield* first.deploy(bell([]), { keep })).create('a', { requestId: 'c', flags: { at: 10 } })
    yield* first.die
    let reads = 0
    const runtime = yield* launch()
    const dying = yield* runtime.deploy(bell([{
      state: () => {
        reads++
        throw new Error('the migration dies')
      },
    }]), { keep })
    yield* dying.create('b', { requestId: 'c', flags: { at: 20 } })
    // Each step of the clock passes the retry, after which the waker reads again a timer due that did not fire.
    for (let round = 0; round < 6; round++) {
      yield* TestClock.adjust(60)
      yield* quiet
    }
    yield* runtime.settled
    expect((yield* dying.read('b'))?.projection).toEqual({ rang: true })
    expect(reads).toBe(1)
    expect(errors).toEqual(["a step of Bell 'a' died; it waits for a deploy"])
  })))

// The test steps a page of entities and one more on each dialect, which takes seconds on a fast host. The fire of `c`
// fails once in the database, so `c` is due past a page of entities passed over until the retry, and `settled` waits.
test('more entities passed over than a page of the due timers hold back no other timer', () =>
  run(Effect.gen(function*() {
    const later = yield* process
    const laterBells = yield* later.deploy(bell([{}]), { keep })
    const ids = Array.from({ length: batch + 1 }, (_, at) => `a${String(at).padStart(4, '0')}`)
    yield* Effect.forEach(ids, (id) => laterBells.create(id, { requestId: 'c', flags: { at: 10 } }), { discard: true })
    yield* later.die
    const fails = { now: false }
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'BeforeCommit' || !fails.now) return Effect.void
        fails.now = false
        return Effect.die(new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: null }) }))
      })
    const runtime = yield* launchProbed({ probe })
    const before = yield* runtime.deploy(bell([]), { keep })
    yield* before.create('b', { requestId: 'c', flags: { at: 20 } })
    yield* TestClock.adjust(30)
    yield* quiet
    expect((yield* before.read('b'))?.projection).toEqual({ rang: true })
    expect(errors).toHaveLength(batch + 1)
    yield* before.create('c', { requestId: 'c', flags: { at: 40 } })
    fails.now = true
    yield* TestClock.adjust(10)
    const settling = yield* Effect.forkChild(runtime.settled)
    yield* quiet
    expect([fails.now, settling.pollUnsafe()]).toEqual([false, undefined])
    yield* TestClock.adjust(50)
    yield* quiet
    expect((yield* before.read('c'))?.projection).toEqual({ rang: true })
    expect(settling.pollUnsafe()).toBeDefined()
  })), 60_000)

type Runs = Array<Readonly<{ operation: Json; key: IdempotencyKey }>>

/** A runner that records each run in `runs` and waits for ever, so that a run is under way when its process dies. */
const recorded = (runs: Runs) =>
  operation((ship: Json, { idempotencyKey: key }) => Effect.andThen(Effect.sync(() => runs.push({ operation: ship, key })), Effect.never))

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
    yield* (yield* first.deploy(parcel(runs), { keep })).create('p', { requestId: 'c' })
    yield* quiet
    yield* first.die
    // The deploy runs again the operation a crash interrupted, as the migration reads it.
    const second = yield* process
    const parcels = yield* second.deploy(relabelled(runs, (to) => to), { keep })
    yield* quiet
    expect(runs.map((ran) => ran.operation)).toEqual([{ _tag: 'Ship', to: 'Rome' }, { _tag: 'Ship', address: 'Rome' }])
    expect(runs[0]?.key).toBeString()
    expect(runs[1]?.key).toBe(runs[0]!.key)
    expect(yield* parcels.suspended).toEqual([])
    yield* second.die
    // A migration that gives other work than the state derives is a defect at the activation.
    const third = yield* process
    const astray = yield* third.deploy(relabelled(runs, () => 'Paris'), { keep })
    yield* quiet
    expect(runs).toHaveLength(2)
    expect((yield* astray.suspended).map(({ id, on }) => [id, on._tag])).toEqual([['p', 'Activation']])
    yield* third.die
  })))

test('a deploy that restarts an entity of a version the program does not have dies', () =>
  run(Effect.gen(function*() {
    const runs: Runs = []
    const later = yield* process
    yield* (yield* later.deploy(relabelled(runs, (to) => to), { keep })).create('p', { requestId: 'c' })
    yield* quiet
    yield* later.die
    const before = yield* launch()
    expect(yield* defect(before.deploy(parcel(runs), { keep }))).toBe("'Parcel' is version 1, and has no reading of version 2")
    expect(yield* defect(before.deploy(parcel(runs), { keep }))).toBe("the program 'Parcel' is deployed already")
    // The operation of another entity still reaches the program.
    const makes = counter<Entities>(() => Effect.as(create(parcel(runs), 'q', 'make'), counted))
    const counters = yield* before.deploy(makes, { keep })
    yield* counters.create('c', { requestId: 'c' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* quiet
    expect((yield* counters.read('c'))?.projection).toBe(1)
    expect(runs.at(-1)?.key).toBe(`["Parcel","q","ship",1,"${yield* databaseId}"]` as IdempotencyKey)
  })))

test('an operation under way that the new schema refuses fails the check on Load, and its deploy dies, droppable or not', () =>
  run(Effect.gen(function*() {
    const runs: Runs = []
    const droppable = { Ship: operation.droppable(() => Effect.never) }
    const unmigrated = { ...relabelled(runs, (to) => to), migrations: [{}] }
    const pairs = [
      [parcel(runs), unmigrated],
      [
        { ...parcel(runs), name: 'Draft', operations: droppable },
        { ...unmigrated, name: 'Draft', operations: droppable },
      ],
    ] as const
    for (const [stored, next] of pairs) {
      const first = yield* process
      yield* (yield* first.deploy(stored, { keep })).create('p', { requestId: 'c' })
      yield* quiet
      yield* first.die
      const { active } = yield* check(next, { limit: 10 })
      expect(active).toEqual({
        checked: 1,
        failing: 1,
        failed: [{ id: 'p', on: 'Load', cause: expect.stringContaining('["address"]') }],
      })
      const second = yield* process
      expect(yield* defect(second.deploy(next, { keep }))).toContain('["address"]')
      yield* second.die
    }
  })))

// A deploy restarts no suspended entity, so nothing but the check tells of the operation before a call meets it.
test('an operation of a suspended entity that the new schema refuses fails the check on Load and each call that loads the entity, and no deploy', () =>
  run(Effect.gen(function*() {
    const runs: Runs = []
    const first = yield* process
    yield* (yield* first.deploy(parcel(runs), { keep })).create('p', { requestId: 'c' })
    yield* quiet
    yield* first.die
    const second = yield* process
    const astray = yield* second.deploy(relabelled(runs, () => 'Paris'), { keep })
    yield* quiet
    expect((yield* astray.suspended).map(({ id }) => id)).toEqual(['p'])
    yield* second.die
    const next = { ...relabelled(runs, (to) => to), migrations: [{}] }
    const { active, suspended } = yield* check(next, { limit: 10 })
    expect(active.checked).toBe(0)
    expect(suspended).toEqual({
      checked: 1,
      failing: 1,
      failed: [{ id: 'p', on: 'Load', cause: expect.stringContaining('["address"]') }],
    })
    const third = yield* process
    const parcels = yield* third.deploy(next, { keep })
    for (const call of [parcels.resume('p'), parcels.inspect('p'), parcels.send('p', { _tag: 'Ping' }, { requestId: 's' })]) {
      expect(yield* defect(call)).toContain('["address"]')
    }
    expect((yield* parcels.suspended).map(({ id }) => id)).toEqual(['p'])
    yield* third.die
  })))

type Ring = Readonly<{ _tag: 'Ring'; loud?: boolean }>

/** An alarm whose timer sends `rings` at 10. `ring` is the schema of that message. The alarm ships a parcel too where its flags say so. */
const alarm = (ring: Schema.Codec<Ring, Json>, rings: Ring, migrations: ReadonlyArray<Migration> = []) =>
  program({
    state: Schema.Struct({ ships: Schema.Boolean, rang: Schema.Boolean }),
    flags: Schema.Struct({ ships: Schema.Boolean }),
    inbound: Schema.TaggedStruct('Ping', {}),
    internal: ring,
    operation: Schema.TaggedStruct('Ship', {}),
    projection: Schema.Struct({ rang: Schema.Boolean }),
  })({
    name: 'Alarm',
    keys: ['ring', 'ship'],
    init: ({ ships }) => ({ ships, rang: false }),
    update: (message) => (state) => (message._tag === 'Ring' ? { ...state, rang: true } : state),
    work: ({ ships, rang }) => ({
      ...(rang ? {} : { ring: timer(DateTime.makeUnsafe(10), rings) }),
      ...(ships ? { ship: { _tag: 'Ship' } as const } : {}),
    }),
    operations: { Ship: operation(() => Effect.never) },
    project: ({ rang }) => ({ rang }),
    migrations,
  })

/** The first version of the alarm, and a second one whose message has a field more. No migration gives the field. */
const quietAlarm = alarm(Schema.TaggedStruct('Ring', {}), { _tag: 'Ring' })
const loudAlarm = alarm(Schema.TaggedStruct('Ring', { loud: Schema.Boolean }) as unknown as Schema.Codec<Ring, Json>, { _tag: 'Ring', loud: true }, [{}])

test('a timer’s message that the new schema refuses fails the check on Load and each call that loads the entity, and a deploy that restarts it', () =>
  run(Effect.gen(function*() {
    const failed = { active: { checked: 1, failing: 1, failed: [{ id: 'a', on: 'Load', cause: expect.stringContaining('["loud"]') }] } }
    const first = yield* process
    const alarms = yield* first.deploy(quietAlarm, { keep })
    yield* alarms.create('a', { requestId: 'c', flags: { ships: false } })
    yield* first.die
    expect(yield* check(loudAlarm, { limit: 10 })).toMatchObject(failed)
    // The entity holds a timer alone, so the deploy does not restart it.
    const second = yield* process
    const later = yield* second.deploy(loudAlarm, { keep })
    const calls = [
      later.send('a', { _tag: 'Ping' }, { requestId: 'p' }),
      later.create('a', { requestId: 'again', flags: { ships: false } }),
      later.resume('a'),
      later.inspect('a'),
    ]
    for (const call of calls) expect(yield* defect(call)).toContain('["loud"]')
    // Each step of the clock passes the retry.
    for (let round = 0; round < 3; round++) {
      yield* TestClock.adjust(60)
      yield* quiet
    }
    expect((yield* later.read('a'))?.projection).toEqual({ rang: false })
    expect(errors).toEqual(["a step of Alarm 'a' died; it waits for a deploy"])
    yield* second.die
    // A migration of the message lets it ring.
    const third = yield* process
    const mended = yield* third.deploy({ ...loudAlarm, migrations: [{ internal: () => ({ _tag: 'Ring', loud: false }) }] }, { keep })
    yield* quiet
    expect((yield* mended.read('a'))?.projection).toEqual({ rang: true })
    yield* third.die
  })), 20_000)

test('a timer’s message that the new schema refuses fails the deploy where the entity holds an operation too', () =>
  run(Effect.gen(function*() {
    const first = yield* process
    const alarms = yield* first.deploy(quietAlarm, { keep })
    yield* alarms.create('a', { requestId: 'c', flags: { ships: true } })
    yield* quiet
    yield* first.die
    expect(yield* defect((yield* launch()).deploy(loudAlarm, { keep }))).toContain('["loud"]')
  })), 20_000)

/** A box whose state and projection both have the schema of `fields`. Its first state is `init`, and `Add` adds one to `n`. */
const box = <Fields extends Schema.Struct.Fields & { n: typeof Schema.Int }>(
  fields: Fields,
  init: Schema.Struct<Fields>['Type'],
  migrations: ReadonlyArray<Migration> = [],
) => {
  const state = Schema.Struct(fields) as unknown as Schema.Codec<Readonly<{ n: number; label?: string }>, Json>
  return program({ state, flags: Schema.Null, inbound: Schema.TaggedStruct('Add', {}), projection: state })({
    name: 'Box',
    keys: [],
    init: () => init as Readonly<{ n: number }>,
    update: () => (held) => ({ ...held, n: held.n + 1 }),
    work: () => noWork,
    operations: {},
    project: (held) => held,
    migrations,
  })
}

test('a field taken out needs no migration and stays stored until a step, and a later version that names it again reads the old value where no migration drops it', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const labelled = { n: Schema.Int, label: Schema.String }
    const first = yield* process
    const boxes = yield* first.deploy(box(labelled, { n: 0, label: 'first' }), { keep })
    for (const id of ['left', 'stepped']) yield* boxes.create(id, { requestId: 'c' })
    yield* first.die

    const second = yield* process
    const without = yield* second.deploy(box({ n: Schema.Int }, { n: 0 }, [{}]), { keep })
    expect((yield* without.inspect('left'))?.state).toEqual({ n: 0 })
    expect((yield* without.read('left'))?.projection).toEqual({ n: 0 })
    expect(yield* without.send('stepped', { _tag: 'Add' }, { requestId: 'a' })).toEqual({ _tag: 'Accepted' })
    const stored = sql<{ state: string; projection: string }>`
      SELECT state, projection FROM effecttea_entities JOIN effecttea_projections USING (name, id) ORDER BY id`
    expect((yield* stored).map((row) => [JSON.parse(row.state), JSON.parse(row.projection)])).toEqual([
      [{ n: 0, label: 'first' }, { n: 0, label: 'first' }],
      [{ n: 1 }, { n: 1 }],
    ])
    yield* second.die

    // The third version means another thing by `label`.
    const fresh = (json: Json) => ({ ...(json as { n: number }), label: 'third' })
    const third = (migration: Migration) => box(labelled, { n: 0, label: 'third' }, [{}, migration])
    const labels = (migration: Migration) =>
      Effect.gen(function*() {
        const later = yield* process
        const handle = yield* later.deploy(third(migration), { keep })
        const seen = [(yield* handle.inspect('left'))?.state.label, (yield* handle.read('left'))?.projection.label]
        yield* later.die
        return seen
      })
    expect(yield* labels({})).toEqual(['first', 'first'])
    expect(yield* labels({ state: fresh, projection: fresh })).toEqual(['third', 'third'])
  })), 20_000)

test('read gives the defect of a migration that dies on the row', () =>
  run(Effect.gen(function*() {
    const first = yield* process
    yield* (yield* first.deploy(bell([]), { keep })).create('a', { requestId: 'c', flags: { at: never } })
    yield* first.die
    const dying = yield* (yield* launch()).deploy(bell([{
      projection: () => {
        throw new Error('the migration dies')
      },
    }]), { keep })
    expect(yield* defect(dying.read('a'))).toBe('the migration dies')
  })))

test('read gives the defect of a schema of the projection that refuses the row', () =>
  run(Effect.gen(function*() {
    const first = yield* process
    yield* (yield* first.deploy(bell([]), { keep })).create('a', { requestId: 'c', flags: { at: never } })
    yield* first.die
    const next = bell([{}])
    const refusing = { ...next, schemas: { ...next.schemas, projection: Schema.Never as unknown as typeof next.schemas.projection } }
    expect(yield* defect((yield* (yield* launch()).deploy(refusing, { keep })).read('a'))).toContain('Expected never')
  })))

test('a query by an index a deploy adds misses the rows the version before wrote, until reindex writes them', () =>
  run(Effect.gen(function*() {
    const first = yield* process
    yield* (yield* first.deploy(bell([]), { keep })).create('a', { requestId: 'c', flags: { at: never } })
    yield* first.die
    const indexed = yield* (yield* launch()).deploy(bell([], true), { keep })
    yield* indexed.create('b', { requestId: 'c', flags: { at: never } })
    const unrung = found(indexed, false)
    expect(yield* unrung).toEqual(['b'])
    expect(yield* indexed.reindex).toEqual({ written: 2, failed: [] })
    expect(yield* unrung).toEqual(['a', 'b'])
  })))

test('a step of a version that declares a new index writes its value in the row the version before wrote', () =>
  run(Effect.gen(function*() {
    const first = yield* process
    const bells = yield* first.deploy(bell([]), { keep })
    yield* bells.create('rings', { requestId: 'c', flags: { at: 20 } })
    yield* bells.create('waits', { requestId: 'c', flags: { at: never } })
    yield* first.die
    const indexed = yield* (yield* launch()).deploy(bell([{}], true), { keep })
    expect([yield* found(indexed, true), yield* found(indexed, false)]).toEqual([[], []])
    yield* TestClock.adjust(30)
    yield* quiet
    expect([yield* found(indexed, true), yield* found(indexed, false)]).toEqual([['rings'], []])
  })), 20_000)

// The version before knows no index, so rows its `reindex` wrote would be missed by a query of the version after.
test('reindex of a process whose launch is behind writes no row over the ones of the newer version', () =>
  run(Effect.gen(function*() {
    const older = yield* (yield* launch()).deploy(bell([]), { keep })
    yield* older.create('a', { requestId: 'c', flags: { at: never } })
    const newer = yield* (yield* launch()).deploy(bell([], true), { keep })
    yield* newer.reindex
    expect(yield* defect(older.reindex)).toBe('the call failed for a reason that passes')
    const found = yield* newer.query({ where: [{ index: 'rang', is: '=', value: false }], limit: 10 })
    expect(found.map(({ id }) => id)).toEqual(['a'])
  })))
