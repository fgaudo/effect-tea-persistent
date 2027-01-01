/**
 * `runtime.transaction`: what a `create` or a `send` within it stores commits with the caller's other writes or not at
 * all, and the work it starts begins after the commit.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Clock from 'effect/Clock'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as Scheduler from 'effect/Scheduler'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError, Statement } from 'effect/sql'
import * as Str from 'effect/String'
import { TestClock } from 'effect/testing'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check } from './check.ts'
import { noWork, program, send, type TypesOf } from './program.ts'
import * as Process from './process.ts'
import { type Handle, launch, launchProbed, type Point, Replaced, type Runtime, Unavailable } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { charge, desk, World } from './runtime.test_desk.ts'
import { first as note, note as versioned } from './runtime.test_note.ts'
import { clientOf, dropped, onHostClock, onTestClock, quiet, quietBeside, unquiet, within } from './runtime.test_shared.ts'
import { createTables } from './storage.ts'

const keep = 'forever' as const

/** The application's own table, and how many rows it holds. */
const orders = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY)`
  return {
    sql,
    add: (id: string) => sql`INSERT INTO orders (id) VALUES (${id})`,
    ids: Effect.map(sql<{ id: string }>`SELECT id FROM orders ORDER BY id`, (rows) => rows.map(({ id }) => id)),
  }
})

const defectOf = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  Effect.map(Effect.exit(effect), (exit) =>
    Exit.isFailure(exit) ? String((Cause.squash(exit.cause) as { reason?: string }).reason) : 'no defect')

test('a row and an entity commit together, or not at all', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    const placed = (id: string, then: Effect.Effect<unknown, string>) =>
      runtime.transaction(Effect.gen(function*() {
        yield* add(id)
        expect(yield* notes.create(id, { requestId: 'c' })).toEqual({ _tag: 'Created' })
        // The caller reads what its own transaction wrote.
        expect(yield* notes.read(id)).toEqual({ step: 1, projection: 'a' })
        yield* then
      }))
    yield* Effect.exit(placed('n1', Effect.fail('no')))
    expect(yield* ids).toEqual([])
    expect(yield* notes.read('n1')).toBeNull()
    yield* placed('n1', Effect.void)
    expect(yield* ids).toEqual(['n1'])
    expect(yield* notes.read('n1')).toEqual({ step: 1, projection: 'a' })
  })))

test('the work a joined call starts begins after the commit, once, and never where the transaction rolls back', () =>
  onHostClock(Effect.gen(function*() {
    const acts: Array<string> = []
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, {
      act: (what) => Effect.sync(() => void acts.push(what)),
    })
    const charged = (id: string, then: Effect.Effect<unknown, string>) =>
      runtime.transaction(Effect.gen(function*() {
        yield* desks.create(id, { requestId: 'c' })
        yield* desks.send(id, { _tag: 'ChargeRequested' }, { requestId: 'charge' })
        yield* desks.send(id, { _tag: 'MailRequested' }, { requestId: 'mail' })
        yield* Effect.sleep(20)
        expect(acts).toEqual([])
        yield* then
      }))
    yield* Effect.exit(charged('d', Effect.fail('no')))
    yield* Effect.sleep(120)
    yield* runtime.settled
    expect(acts).toEqual([])
    yield* charged('d', Effect.void)
    yield* runtime.settled
    expect([...acts].sort()).toEqual([yield* charge('d', 1), 'mail'])
    expect((yield* desks.read('d'))?.projection).toMatchObject({ charge: 'Charged', mail: 'Sent' })
  })))

test('an operation that a joined creation holds starts once, and is given no unknown', () =>
  onHostClock(Effect.gen(function*() {
    const acts: Array<string> = []
    const mailing = { ...desk, init: () => ({ count: 0, charge: 'Idle', mail: 'Sending', alarm: null, rang: 0 }) as const }
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(mailing, { keep }), World, {
      act: (what) => Effect.sync(() => void acts.push(what)),
    })
    yield* runtime.transaction(desks.create('d', { requestId: 'c' }))
    yield* runtime.settled
    expect(acts).toEqual(['mail'])
    expect((yield* desks.read('d'))?.projection.mail).toBe('Sent')
  })))

test('several sends of one transaction are applied together, or none is', () =>
  onHostClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    for (const id of ['a', 'b', 'c']) yield* notes.create(id, { requestId: 'c' })
    const all = (requestId: string, last: 'Set' | 'Refuse') =>
      runtime.transaction(Effect.gen(function*() {
        for (const id of ['a', 'b']) yield* notes.send(id, { _tag: 'Set', value: requestId }, { requestId })
        const answer = yield* notes.send('c', last === 'Set' ? { _tag: 'Set', value: requestId } : { _tag: 'Refuse' }, { requestId })
        if (answer._tag !== 'Accepted') return yield* Effect.fail(answer)
        return answer
      }))
    const shown = Effect.forEach(['a', 'b', 'c'], (id) => Effect.map(notes.read(id), (read) => read?.projection))
    expect(yield* Effect.flip(all('one', 'Refuse'))).toMatchObject({ _tag: 'Rejected' })
    expect(yield* shown).toEqual(['a', 'a', 'a'])
    // The rejection was rolled back with the rest, so the same request is decided again.
    expect(yield* all('one', 'Set')).toEqual({ _tag: 'Accepted' })
    expect(yield* shown).toEqual(['one', 'one', 'one'])
    // And a retry of the whole transaction applies nothing twice.
    expect(yield* all('one', 'Refuse')).toEqual({ _tag: 'Accepted' })
    expect(yield* shown).toEqual(['one', 'one', 'one'])
  })))

test('a transaction whose body goes on after a Rejected, or a NotFound, commits what the body wrote', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const adding = (row: string, id: string) =>
      runtime.transaction(Effect.andThen(add(row), notes.send(id, { _tag: 'Refuse' }, { requestId: row })))
    expect(yield* adding('rejected', 'n')).toEqual({ _tag: 'Rejected', reason: null })
    expect(yield* adding('unfound', 'missing')).toEqual({ _tag: 'NotFound' })
    expect(yield* ids).toEqual(['rejected', 'unfound'])
  })))

test('a call in a transaction within another that rolls back is undone, and the rest commits', () =>
  onHostClock(Effect.gen(function*() {
    let ran = 0
    const runtime = yield* launch()
    const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (ran++, counted))), { keep })
    for (const id of ['a', 'b']) yield* counters.create(id, { requestId: 'c' })
    const go = (id: string) => counters.send(id, { _tag: 'Go' }, { requestId: 'go' })
    yield* runtime.transaction(Effect.gen(function*() {
      yield* Effect.exit(runtime.transaction(Effect.andThen(go('a'), Effect.fail('no'))))
      yield* go('b')
      // The entity undone is stepped again, from what the savepoint left.
      yield* counters.send('a', { _tag: 'Touch' }, { requestId: 'touch' })
    }))
    yield* runtime.settled
    expect(ran).toBe(1)
    expect((yield* counters.read('a'))?.projection).toBe(0)
    expect((yield* counters.read('b'))?.projection).toBe(1)
  })))

test('two sends of one transaction to one entity at once are both applied', () =>
  onHostClock(Effect.gen(function*() {
    const world = { act: () => Effect.void }
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, world)
    yield* desks.create('d', { requestId: 'c' })
    yield* runtime.transaction(Effect.forEach(
      Array.from({ length: 8 }, (_, at) => at),
      (at) => desks.send('d', { _tag: 'Added' }, { requestId: `a${at}` }),
      { concurrency: 'unbounded' },
    ))
    expect((yield* desks.read('d'))?.projection.count).toBe(8)
  })))

// The transaction holds the one connection, which the step that owns the entity waits for.
test('a joined call is applied while another step owns its entity and waits for the connection', () =>
  unquiet(Effect.gen(function*() {
    const runtime = yield* launch()
    const counters = yield* runtime.deploy(counter(() => Effect.never), { keep })
    yield* counters.create('c', { requestId: 'create' })
    const touch = (requestId: string) => counters.send('c', { _tag: 'Touch' }, { requestId })
    const opened = yield* Deferred.make<void>()
    const step = yield* Effect.forkChild(Effect.andThen(Deferred.await(opened), touch('owner')))
    const exit = yield* Effect.exit(runtime.transaction(Effect.gen(function*() {
      yield* Deferred.succeed(opened, undefined)
      yield* Effect.sleep(20)
      return yield* touch('within')
    }))).pipe(Effect.timeoutOption('2 seconds'))
    expect(Option.getOrThrow(exit)).toEqual(Exit.succeed({ _tag: 'Accepted' }))
    expect(yield* Fiber.join(step)).toEqual({ _tag: 'Accepted' })
    expect((yield* counters.inspect('c'))?.state.touched).toBe(2)
  })))

test('settled ends after a transaction that rolled back, with no time passed', () =>
  onTestClock(Effect.gen(function*() {
    const runtime = yield* launch({ sweep: 'none' })
    const counters = yield* runtime.deploy(counter(() => Effect.succeed(counted)), { keep })
    yield* counters.create('c', { requestId: 'c' })
    yield* quiet
    const go = counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* Effect.exit(runtime.transaction(Effect.andThen(go, Effect.fail('no'))))
    const settled = yield* Effect.forkChild(runtime.settled)
    yield* quiet
    yield* quiet
    expect(settled.pollUnsafe()).toEqual(Exit.void)
    expect((yield* counters.read('c'))?.projection).toBe(0)
  })))

test('the work of a call is started though a later call on its entity was undone by a transaction within', () =>
  onTestClock(Effect.gen(function*() {
    const runtime = yield* launch({ sweep: 'none' })
    const counters = yield* runtime.deploy(counter(() => Effect.succeed(counted)), { keep })
    yield* counters.create('c', { requestId: 'c' })
    yield* quiet
    yield* runtime.transaction(Effect.andThen(
      counters.send('c', { _tag: 'Go' }, { requestId: 'go' }),
      Effect.exit(runtime.transaction(Effect.andThen(
        counters.send('c', { _tag: 'Touch' }, { requestId: 'touch' }),
        Effect.fail('no'),
      ))),
    ))
    yield* quiet
    yield* quiet
    expect((yield* counters.inspect('c'))?.state).toEqual({ on: false, count: 1, touched: 0 })
  })))

// The call is cut at each of its steps in turn, in a transaction of its own within one that commits all the same.
test('a transaction within another that its caller gives up stores nothing, or stores work that is started', () =>
  onTestClock(Effect.gen(function*() {
    let ran = 0
    const runtime = yield* launch({ sweep: 'none' })
    const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (ran++, counted))), { keep })
    let whole = 0
    let at = 0
    for (; whole < 5; at++) {
      const id = `c${at}`
      yield* counters.create(id, { requestId: 'c' })
      ran = 0
      yield* runtime.transaction(Effect.gen(function*() {
        const call = yield* Effect.forkChild(runtime.transaction(counters.send(id, { _tag: 'Go' }, { requestId: 'go' })).pipe(
          Effect.provideService(Scheduler.MaxOpsBeforeYield, 1),
        ), { startImmediately: true })
        for (let i = 0; i < at; i++) yield* Effect.yieldNow
        yield* Fiber.interrupt(call)
      }))
      yield* TestClock.adjust(50)
      yield* quiet
      yield* runtime.settled
      const count = (yield* counters.read(id))?.projection
      whole += count!
      expect(ran).toBe(count!)
      expect((yield* counters.inspect(id))?.work).toEqual([])
    }
    expect(at).toBeGreaterThan(100)
  }), ['sqlite']), 60_000)

test('a joined call activates its entity by the program deployed, whose defect suspends it and fails no message', () =>
  onTestClock(Effect.gen(function*() {
    const world = { act: () => Effect.void }
    const older = yield* Scope.make()
    const before = yield* Effect.provideService(launch({ sweep: 'none' }), Scope.Scope, older)
    const first = yield* Effect.provideService(before.deploy(desk, { keep }), World, world)
    for (const id of ['a', 'b']) {
      yield* first.create(id, { requestId: 'c' })
      yield* first.send(id, { _tag: 'AlarmSet', at: DateTime.makeUnsafe(5_000) }, { requestId: 'alarm' })
    }
    yield* Scope.close(older, Exit.void)
    const broken = { ...desk, work: () => { throw new Error('the new version dies') } }
    const runtime = yield* launch({ sweep: 'none' })
    const desks = yield* Effect.provideService(runtime.deploy(broken, { keep }), World, world)
    const added = (id: string) => desks.send(id, { _tag: 'Added' }, { requestId: 'added' })
    expect(yield* runtime.transaction(added('a'))).toEqual({ _tag: 'Suspended' })
    expect(yield* added('b')).toEqual({ _tag: 'Suspended' })
    expect((yield* desks.suspended).map(({ id, cause }) => [id, cause])).toEqual([
      ['a', 'Error: the new version dies'],
      ['b', 'Error: the new version dies'],
    ])
  })))

// Who may act: a transaction, in a wait.
test('a timer a joined call arms fires in time, and a reading that waits is answered', () =>
  onTestClock(Effect.gen(function*() {
    const world = { act: () => Effect.void }
    const runtime = yield* launch({ sweep: 'none' })
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, world)
    yield* desks.create('d', { requestId: 'c' })
    yield* desks.create('late', { requestId: 'c' })
    const at = (millis: number) => DateTime.makeUnsafe(millis)
    // The waker sleeps until this one.
    yield* desks.send('late', { _tag: 'AlarmSet', at: at(3_000_000) }, { requestId: 'alarm' })
    yield* quiet
    const reading = yield* Effect.forkChild(desks.readAfter('d', 1))
    yield* quiet
    yield* runtime.transaction(desks.send('d', { _tag: 'AlarmSet', at: at(5_000) }, { requestId: 'alarm' }))
    yield* quiet
    expect(yield* Fiber.join(reading)).toMatchObject({ step: 2, projection: { alarm: 5_000 } })
    yield* TestClock.adjust(5_000)
    yield* quiet
    expect((yield* desks.read('d'))?.projection.rang).toBe(1)
  })))

/** An entity whose state is the time of each message it was sent. */
const stamped = program({
  state: Schema.Array(Schema.Int),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Stamp', {}),
  projection: Schema.Array(Schema.Int),
})({
  name: 'Stamped',
  keys: [],
  init: () => [],
  update: (_, { at }) => (state) => [...state, DateTime.toEpochMillis(at)],
  work: () => noWork,
  project: (state) => state,
})

// The transaction commits at 4 s. A reply kept from then on would still answer the request at 4.5 s.
test('meta.at and the keep of a reply count from the step of a joined call, and not from the commit', () =>
  onTestClock(Effect.gen(function*() {
    const runtime = yield* launch({ sweep: 'none' })
    const stamps = yield* runtime.deploy(stamped, { keep: { millis: 3_000 } })
    yield* stamps.create('s', { requestId: 'c' })
    const stamp = stamps.send('s', { _tag: 'Stamp' }, { requestId: 'a' })
    yield* runtime.transaction(Effect.gen(function*() {
      yield* TestClock.adjust(1_000)
      yield* stamp
      yield* TestClock.adjust(3_000)
    }))
    expect((yield* stamps.read('s'))?.projection).toEqual([1_000])
    yield* TestClock.adjust(500)
    yield* stamp
    expect((yield* stamps.read('s'))?.projection).toEqual([1_000, 4_500])
  })))

// The waker waits for the one connection, and fires the timer once it has it. A pool is tried in
// `runtime.transaction.pool.test.ts`, where the waker finds the entity held.
test('a timer due while a transaction holds its entity fires once the transaction has ended', () =>
  onTestClock(Effect.gen(function*() {
    const runtime = yield* launch({ sweep: 'none' })
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Effect.void })
    yield* desks.create('d', { requestId: 'c' })
    yield* desks.send('d', { _tag: 'AlarmSet', at: DateTime.makeUnsafe(5_000) }, { requestId: 'alarm' })
    const joined = yield* Deferred.make<void>()
    const open = yield* Deferred.make<void>()
    const held = yield* Effect.forkChild(runtime.transaction(Effect.gen(function*() {
      yield* desks.send('d', { _tag: 'Added' }, { requestId: 'a' })
      yield* Deferred.succeed(joined, undefined)
      yield* Deferred.await(open)
      expect((yield* desks.read('d'))?.projection.rang).toBe(0)
    })))
    yield* Deferred.await(joined)
    yield* TestClock.adjust(5_000)
    yield* Deferred.succeed(open, undefined)
    yield* Fiber.join(held)
    yield* quiet
    expect((yield* desks.read('d'))?.projection).toMatchObject({ count: 1, rang: 1 })
  })))

// A step has committed and not acted: the process does not hold the run it started yet.
test('a joined call beside a step not acted on gives no unknown to the operation that the step started', () =>
  unquiet(Effect.gen(function*() {
    const acts: Array<string> = []
    const world = { act: (what: string) => Effect.sync(() => void acts.push(what)) }
    const committed = yield* Deferred.make<void>()
    const go = yield* Deferred.make<void>()
    let armed = false
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (!armed || point !== 'AfterCommit') return Effect.void
        armed = false
        return Effect.andThen(Deferred.succeed(committed, undefined), Deferred.await(go))
      })
    const older = yield* Scope.make()
    const before = yield* Effect.provideService(launch(), Scope.Scope, older)
    const first = yield* Effect.provideService(before.deploy(desk, { keep }), World, world)
    yield* first.create('d', { requestId: 'c' })
    yield* Scope.close(older, Exit.void)
    const runtime = yield* launchProbed({ probe })
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, world)
    armed = true
    // The first step of this process on the entity, which it does not remember yet.
    const step = yield* Effect.forkChild(desks.send('d', { _tag: 'MailRequested' }, { requestId: 'mail' }))
    yield* Deferred.await(committed)
    yield* runtime.transaction(desks.send('d', { _tag: 'Added' }, { requestId: 'added' }))
    yield* Deferred.succeed(go, undefined)
    yield* Fiber.join(step)
    yield* runtime.settled
    expect(acts).toEqual(['mail'])
    expect((yield* desks.read('d'))?.projection).toMatchObject({ count: 1, mail: 'Sent' })
  })))

test('a call that dies on its message leaves the transaction to its caller', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const broken = notes.send('n', { _tag: 'Set', value: 7 } as never, { requestId: 'b' })
    yield* runtime.transaction(Effect.andThen(add('o'), Effect.exit(broken)))
    expect(yield* ids).toEqual(['o'])
    yield* Effect.exit(runtime.transaction(Effect.andThen(add('p'), broken)))
    expect(yield* ids).toEqual(['o'])
  })))

// What a call within it stores would commit with a transaction that tells no one it is about to end.
test('a call within a transaction or a savepoint that the client opened is refused, and stores nothing', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const refused = `the call runs within a transaction of the client that the runtime's 'transaction' did not open`
    const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
      notes.create('m', { requestId: 'c' }),
      notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' }),
      runtime.transaction(notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })),
    ]
    for (const [at, call] of calls.entries()) {
      expect(yield* defectOf(sql.withTransaction(call))).toBe(refused)
      // The refusal stores nothing, so the transaction may go on.
      const within = runtime.transaction(Effect.andThen(add(`o${at}`), defectOf(sql.withTransaction(call))))
      expect(yield* within).toBe(refused)
    }
    expect(yield* ids).toEqual(['o0', 'o1', 'o2'])
    expect(yield* notes.read('m')).toBeNull()
    expect(yield* notes.read('n')).toEqual({ step: 1, projection: 'a' })
  })))

test('a call that waits, and a call of an operator, are refused within a transaction', () =>
  onHostClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const refused = 'the call runs within a transaction of the client of the runtime'
    for (const call of [notes.resume('n'), notes.reindex, notes.sweep, notes.readAfter('n', 5), runtime.settled, runtime.deploy(note, { keep })]) {
      let ran = 0
      const counting: Statement.Transformer = (statement) => Effect.sync(() => (ran++, statement))
      const counted = Effect.provideService(call as Effect.Effect<unknown, unknown>, Statement.CurrentTransformer, counting)
      expect(yield* defectOf(runtime.transaction(counted))).toBe(refused)
      expect(ran).toBe(0)
    }
    expect(yield* within(500, notes.read('n'))).toMatchObject({ projection: 'a' })
  })))

/** What the database holds of the counter `id` once a `Go` was sent to it: nothing of it, the whole of it, or a part. */
const shapeOf = (sql: SqlClient.SqlClient, id: string, ran: number) =>
  Effect.gen(function*() {
    const [entity] = yield* sql<{ state: string }>`SELECT state FROM effecttea_entities WHERE id = ${id}`
    const keys = yield* sql`SELECT key FROM effecttea_entity_keys WHERE id = ${id}`
    const replies = yield* sql`SELECT * FROM effecttea_replies WHERE id = ${id}`
    const { on, count } = JSON.parse(entity!.state) as { on: boolean; count: number }
    const seen = [on, count, keys.length, replies.length, ran].join()
    return seen === 'false,0,0,0,0' ? 'nothing' : seen === 'false,1,0,1,1' ? 'whole' : `a part: ${seen}`
  })

/**
 * What is stored of a call whose fiber outlives the transaction it runs within, for each of `cuts`: the number of turns
 * the body gives the call before the body ends. `opened` runs the body in the transaction that ends.
 */
const outlived = (
  dialect: 'sqlite' | 'pg',
  cuts: ReadonlyArray<number>,
  opened: (runtime: Runtime) => (body: Effect.Effect<Fiber.Fiber<unknown>>) => Effect.Effect<Fiber.Fiber<unknown>, unknown>,
  /** What the fiber does with its call, which it makes by itself unless this says otherwise. */
  calling: (runtime: Runtime) => (call: Effect.Effect<unknown, unknown>) => Effect.Effect<unknown, unknown> = () => (call) => call,
) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    let ran = 0
    const runtime = yield* launch({ sweep: 'none' })
    const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (ran++, counted))), { keep })
    const shapes = new Set<string>()
    const turn = dialect === 'pg' ? Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve))) : Effect.yieldNow
    for (const at of cuts) {
      const id = `c${at}`
      yield* counters.create(id, { requestId: 'c' })
      ran = 0
      const call = yield* opened(runtime)(Effect.gen(function*() {
        const sent = Effect.exit(calling(runtime)(counters.send(id, { _tag: 'Go' }, { requestId: 'go' })))
        const call = yield* Effect.forkDetach(
          dialect === 'pg' ? sent : Effect.provideService(sent, Scheduler.MaxOpsBeforeYield, 1),
          { startImmediately: true },
        )
        yield* Effect.replicateEffect(turn, at, { discard: true })
        return call
      }))
      yield* Fiber.join(call)
      // On SQLite a savepoint asked for after the commit would leave the one connection within a transaction.
      if (dialect === 'sqlite') expect(Exit.isFailure(yield* Effect.exit(sql.unsafe('ROLLBACK')))).toBe(true)
      yield* runtime.settled
      shapes.add(yield* shapeOf(sql, id, ran))
    }
    return [...shapes].sort()
  })

const upTo = (count: number, by = 1) => Array.from({ length: Math.ceil(count / by) }, (_, at) => at * by)

for (const [dialect, cuts] of [['sqlite', upTo(500, 3)], ['pg', upTo(30)]] as const) {
  // The client says of no transaction that it is about to end, so the body's end waits for the call under way.
  test(`a call of a fiber that outlives its transaction is stored whole or not at all, on ${dialect}`, () =>
    onHostClock(Effect.gen(function*() {
      const shapes = yield* outlived(dialect, cuts, (runtime) => runtime.transaction)
      expect(shapes.filter((shape) => shape.startsWith('a part'))).toEqual([])
      expect(shapes).toContain('whole')
    }), [dialect]), 60_000)

  test(`a call of a fiber that outlives a transaction within another is stored whole or not at all, on ${dialect}`, () =>
    onHostClock(Effect.gen(function*() {
      const shapes = yield* outlived(dialect, cuts, (runtime) => (body) =>
        runtime.transaction(Effect.gen(function*() {
          const call = yield* runtime.transaction(body)
          yield* Fiber.join(call)
          return call
        })))
      expect(shapes.filter((shape) => shape.startsWith('a part'))).toEqual([])
      expect(shapes).toContain('whole')
    }), [dialect]), 60_000)

  test(`a transaction within another, of a fiber that outlives the outer one, is stored whole or not at all, on ${dialect}`, () =>
    onHostClock(Effect.gen(function*() {
      const shapes = yield* outlived(dialect, cuts, (runtime) => runtime.transaction, (runtime) => runtime.transaction)
      expect(shapes.filter((shape) => shape.startsWith('a part'))).toEqual([])
      expect(shapes).toContain('whole')
    }), [dialect]), 60_000)

  test(`a call of a fiber that outlives a transaction whose body failed stores nothing, on ${dialect}`, () =>
    onHostClock(Effect.gen(function*() {
      expect(yield* outlived(dialect, cuts, (runtime) => (body) =>
        Effect.flip(runtime.transaction(Effect.flatMap(body, Effect.fail))) as Effect.Effect<Fiber.Fiber<unknown>, unknown>))
        .toEqual(['nothing'])
    }), [dialect]), 60_000)

  test(`a call of a fiber that outlives a savepoint of the client is refused, on ${dialect}`, () =>
    onHostClock(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      expect(yield* outlived(dialect, cuts.slice(0, 40), (runtime) => (body) =>
        runtime.transaction(Effect.tap(sql.withTransaction(body), Fiber.join)))).toEqual(['nothing'])
    }), [dialect]), 60_000)
}

test('a call that a fiber makes once its transaction has ended is refused before its first statement', () =>
  onHostClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const ended = yield* Deferred.make<void>()
    const late = Effect.andThen(Deferred.await(ended), defectOf(notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })))
    const call = yield* runtime.transaction(Effect.forkDetach(late))
    yield* Deferred.succeed(ended, undefined)
    expect(yield* Fiber.join(call)).toBe('the call outlives the transaction that it runs within')
    expect(yield* notes.read('n')).toEqual({ step: 1, projection: 'a' })
  })))

test('a savepoint of the client beside a call, and a transaction within beside another, each go one after the other', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    for (const id of ['a', 'b', 'c']) yield* notes.create(id, { requestId: 'c' })
    const set = (id: string) => notes.send(id, { _tag: 'Set', value: 'b' }, { requestId: 's' })
    const undone = (id: string) => Effect.exit(Effect.andThen(add(id), Effect.fail('no')))
    const done = yield* runtime.transaction(Effect.all([
      // A call stands in no savepoint of another fiber, which would undo it though it was answered.
      Effect.exit(sql.withTransaction(Effect.andThen(undone('x'), Effect.fail('no')))),
      set('a'),
      runtime.transaction(Effect.andThen(add('y'), set('b'))),
      Effect.exit(runtime.transaction(Effect.andThen(set('c'), Effect.fail('no')))),
    ], { concurrency: 'unbounded' })).pipe(Effect.timeoutOption('5 seconds'))
    expect(Option.isSome(done)).toBe(true)
    expect(yield* ids).toEqual(['y'])
    expect((yield* Effect.forEach(['a', 'b', 'c'], notes.read)).map((read) => read?.projection)).toEqual(['b', 'b', 'a'])
  })), 15_000)

/** `real`, whose outermost transactions end as `end` says, given what commits or rolls back. */
const ending = (
  real: SqlClient.SqlClient,
  end: <A, E, R>(whole: Effect.Effect<A, E, R>) => Effect.Effect<A, E | SqlError.SqlError, R>,
  before: Effect.Effect<void> = Effect.void,
): SqlClient.SqlClient =>
  new Proxy(real, {
    get: (target, property) => property !== 'withTransaction' ? Reflect.get(target, property) :
      <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.flatMap(Effect.serviceOption(real.transactionService), (open) =>
          Option.isSome(open) ? real.withTransaction(effect) : end(real.withTransaction(Effect.tap(effect, before)))),
  })

test('the work of a transaction whose commit is given as failed starts, and a reading is answered, though no one calls again', () =>
  onTestClock(Effect.gen(function*() {
    let lose = false
    const real = yield* SqlClient.SqlClient
    // The transaction has committed, and its caller is told that the connection dropped.
    const sql = ending(real, (whole) =>
      Effect.suspend(() => {
        if (!lose) return whole
        lose = false
        return Effect.andThen(whole, Effect.fail(dropped()))
      }))
    yield* Effect.gen(function*() {
      let ran = 0
      const runtime = yield* launch({ sweep: 'none' })
      const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (ran++, counted))), { keep })
      yield* counters.create('c', { requestId: 'c' })
      const reading = yield* Effect.forkChild(counters.readAfter('c', 1))
      yield* quiet
      lose = true
      const exit = yield* Effect.exit(runtime.transaction(counters.send('c', { _tag: 'Go' }, { requestId: 'go' })))
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(Unavailable)
      yield* quiet
      yield* runtime.settled
      expect(ran).toBe(1)
      expect((yield* Fiber.join(reading)).projection).toBe(1)
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql))
  })))

test('settled waits for the work of a transaction from when its body has ended', () =>
  onHostClock(Effect.gen(function*() {
    const real = yield* SqlClient.SqlClient
    const [ended, commit] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    let holds = false
    const gate = Effect.suspend(() => holds ? Effect.andThen(Deferred.succeed(ended, undefined), Deferred.await(commit)) : Effect.void)
    yield* Effect.gen(function*() {
      let ran = 0
      const runtime = yield* launch({ sweep: 'none' })
      const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (ran++, counted))), { keep })
      yield* counters.create('c', { requestId: 'c' })
      yield* runtime.settled
      holds = true
      const fiber = yield* Effect.forkChild(runtime.transaction(counters.send('c', { _tag: 'Go' }, { requestId: 'go' })))
      yield* Deferred.await(ended)
      holds = false
      const settled = yield* Effect.forkChild(Effect.map(runtime.settled, () => ran))
      yield* Effect.sleep(100)
      expect(settled.pollUnsafe()).toBeUndefined()
      yield* Deferred.succeed(commit, undefined)
      yield* Fiber.join(fiber)
      expect(yield* Fiber.join(settled)).toBe(1)
    }).pipe(Effect.provideService(SqlClient.SqlClient, ending(real, (whole) => whole, gate)))
  }), ['sqlite']))

// The transaction is cut at each of its steps in turn, from before it begins until the steps after its commit.
test('a transaction that its caller gives up stores nothing, or stores work that is started', () =>
  onTestClock(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    let ran = 0
    const runtime = yield* launch({ sweep: 'none' })
    const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (ran++, counted))), { keep })
    const shapes = new Map<string, number>()
    for (let at = 0; at < 900; at += 5) {
      const id = `c${at}`
      yield* counters.create(id, { requestId: 'c' })
      ran = 0
      const fiber = yield* Effect.forkChild(runtime.transaction(counters.send(id, { _tag: 'Go' }, { requestId: 'go' })).pipe(
        Effect.provideService(Scheduler.MaxOpsBeforeYield, 1),
      ), { startImmediately: true })
      yield* Effect.replicateEffect(Effect.yieldNow, at, { discard: true })
      yield* Fiber.interrupt(fiber)
      yield* quiet
      yield* runtime.settled
      const shape = `${yield* shapeOf(sql, id, ran)}, ${fiber.pollUnsafe()?._tag}`
      shapes.set(shape, (shapes.get(shape) ?? 0) + 1)
    }
    expect([...shapes.keys()].sort()).toEqual(['nothing, Failure', 'whole, Failure', 'whole, Success'])
  }), ['sqlite']), 60_000)

test('a body that gave a value waits for the call that a fiber of it makes, and one that failed gives it up', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const set = (requestId: string) => notes.send('n', { _tag: 'Set', value: requestId }, { requestId })
    const kept = yield* runtime.transaction(Effect.forkDetach(set('kept'), { startImmediately: true }))
    expect(yield* Fiber.join(kept)).toEqual({ _tag: 'Accepted' })
    expect((yield* notes.read('n'))?.projection).toBe('kept')
    let call: Fiber.Fiber<unknown, unknown> | undefined
    yield* Effect.exit(runtime.transaction(Effect.gen(function*() {
      yield* add('o')
      const two = Effect.andThen(set('undone'), set('late'))
      call = yield* Effect.forkDetach(Effect.provideService(two, Scheduler.MaxOpsBeforeYield, 1), { startImmediately: true })
      return yield* Effect.fail('no')
    })))
    expect(Exit.isFailure(yield* Fiber.await(call!))).toBe(true)
    expect((yield* notes.read('n'))?.projection).toBe('kept')
    expect(yield* ids).toEqual([])
  })))

// The step after the commit fails in the database, and its transaction was given before it.
test('a transaction that has committed gives what its body gave, whatever becomes of the steps after it', () =>
  onTestClock(Effect.gen(function*() {
    const real = yield* SqlClient.SqlClient
    let failing = 0
    const sql = ending(real, <A, E, R>(whole: Effect.Effect<A, E, R>): Effect.Effect<A, E | SqlError.SqlError, R> =>
      Effect.suspend((): Effect.Effect<A, E | SqlError.SqlError, R> => failing > 0 && failing-- === 1 ? Effect.fail(dropped()) : whole))
    yield* Effect.gen(function*() {
      let ran = 0
      const runtime = yield* launch({ sweep: 'none' })
      const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (ran++, counted))), { keep })
      yield* counters.create('c', { requestId: 'c' })
      yield* quiet
      // The transaction itself is the first from here, and the step after it the second.
      failing = 2
      const answer = yield* runtime.transaction(counters.send('c', { _tag: 'Go' }, { requestId: 'go' }))
      expect(answer).toEqual({ _tag: 'Accepted' })
      yield* quiet
      expect([failing, ran]).toEqual([0, 0])
      yield* TestClock.adjust(50)
      yield* quiet
      expect(ran).toBe(1)
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql))
  }), ['sqlite']))

// The commit of the step after the transaction is given as failed. Its fiber lets the entity go, and is held as it reads
// the time from which to try again. The waker steps the entity meanwhile, so nothing is owed once that fiber goes on.
test('settled ends where the waker has taken the step that the fiber after a transaction was to try again', () =>
  unquiet(Effect.gen(function*() {
    const real = yield* Clock.Clock
    const [paid, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    let [commits, holds, ran] = [-1, false, 0]
    const clock: Clock.Clock = {
      currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe(),
      currentTimeMillis: Effect.suspend(() => {
        if (!holds) return real.currentTimeMillis
        holds = false
        return Effect.andThen(Deferred.await(go), real.currentTimeMillis)
      }),
      currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
      currentTimeNanos: real.currentTimeNanos,
      monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: real.monotonicTimeNanos,
      sleep: (duration) => real.sleep(duration),
    }
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'AfterCommit' || commits < 0) return Effect.void
        if (commits++ > 0) return Effect.asVoid(Deferred.succeed(paid, undefined))
        holds = true
        return Effect.die(dropped())
      })
    yield* Effect.gen(function*() {
      const runtime = yield* launchProbed({ sweep: 'none', probe })
      const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (ran++, counted))), { keep })
      yield* counters.create('c', { requestId: 'c' })
      yield* runtime.settled
      commits = 0
      yield* runtime.transaction(counters.send('c', { _tag: 'Go' }, { requestId: 'go' }))
      yield* Deferred.await(paid)
      // The waker, which took the step, sleeps by then, on a host with other work too.
      yield* Effect.sleep(200)
      yield* Deferred.succeed(go, undefined)
      expect(yield* within(1_000, Effect.as(runtime.settled, 'settled'))).toBe('settled')
      expect(ran).toBe(1)
    }).pipe(Effect.provideService(Clock.Clock, clock))
  })))

test('a transaction of a process that a newer launch replaced fails, with no call too, and stores no row', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    // The refusal of the call may be handled, and the transaction still commits nothing. Each is the first that its process
    // refuses, since a process that has stopped refuses a transaction before its body.
    for (const how of ['a call', 'a call, handled', 'no call'] as const) {
      const runtime = yield* launch()
      const older = yield* runtime.deploy(note, { keep })
      yield* older.create('n', { requestId: 'c' })
      yield* launch()
      const call = older.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })
      const calls: Effect.Effect<unknown, unknown> = how === 'a call' ? call : how === 'no call' ? Effect.void : Effect.exit(call)
      const error = yield* Effect.flip(runtime.transaction(Effect.andThen(add('o'), calls)))
      expect(error).toBeInstanceOf(Unavailable)
      expect((error as Unavailable).cause).toBeInstanceOf(Replaced)
    }
    // The refusal of the end, with no call before it, has stopped the process: its operation runs no more.
    let interrupted = 0
    const runtime = yield* launch()
    const counters = yield* runtime.deploy(counter(() => Effect.onInterrupt(Effect.never, () => Effect.sync(() => interrupted++))), { keep })
    yield* counters.create('c', { requestId: 'c' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* Effect.sleep(20)
    yield* launch()
    expect(yield* Effect.flip(runtime.transaction(add('o')))).toBeInstanceOf(Unavailable)
    yield* Effect.sleep(20)
    expect(interrupted).toBe(1)
    expect(yield* ids).toEqual([])
  })))

// The older program has no reading of the newer row, which is no defect to give the caller of a process that is replaced.
test('a call within a transaction of a replaced process is unavailable, though a newer version wrote its entity', () =>
  onHostClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const older = yield* runtime.deploy(note, { keep })
    yield* older.create('n', { requestId: 'c' })
    const newer = yield* (yield* launch()).deploy(versioned((last) => last, [{}]), { keep })
    yield* newer.send('n', { _tag: 'Set', value: 'newer' }, { requestId: 'newer' })
    // The call itself says so to the body, and the transaction after it.
    const told: Array<unknown> = []
    const call = Effect.tapCause(older.send('n', { _tag: 'Touch' }, { requestId: 'older' }), (cause) =>
      Effect.sync(() => told.push(Cause.squash(cause))))
    told.push(yield* Effect.flip(runtime.transaction(call)))
    expect(told.map((error) => error instanceof Unavailable && error.cause instanceof Replaced)).toEqual([true, true])
    expect((yield* newer.read('n'))?.projection).toBe('newer')
  })))

test('a transaction whose caller gives up while its end waits for a call ends interrupted, and stores nothing', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    const held = yield* Deferred.make<void>()
    // The transaction within passes the outer door as a call does, and holds it.
    const within = runtime.transaction(Effect.andThen(Deferred.succeed(held, undefined), Effect.never))
    const fiber = yield* Effect.forkChild(runtime.transaction(Effect.gen(function*() {
      yield* add('o')
      yield* Effect.forkDetach(within)
      yield* Deferred.await(held)
    })))
    yield* Deferred.await(held)
    yield* Effect.sleep(20)
    yield* Fiber.interrupt(fiber)
    const exit = yield* Fiber.await(fiber)
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
    expect(yield* ids).toEqual([])
    expect(yield* notes.create('n', { requestId: 'c' })).toEqual({ _tag: 'Created' })
    expect(yield* sql`SELECT 1 AS one`).toEqual([{ one: 1 }])
  })))

// Who may act: a transaction, once closed.
test('a transaction, and a call within one, are refused once the scope has closed', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const notes = yield* runtime.deploy(note, { keep })
    const create = notes.create('n', { requestId: 'c' })
    // What the transaction stored before the closing is the next process's to go on with.
    const within = runtime.transaction(Effect.gen(function*() {
      yield* add('o')
      yield* notes.create('m', { requestId: 'c' })
      const closed = yield* Deferred.make<void>()
      // A fiber outside the transaction closes the scope, as the end of the process does.
      const closing = Effect.andThen(Scope.close(scope, Exit.void), Deferred.succeed(closed, undefined))
      yield* Effect.forkDetach(Effect.updateContext(closing, (held: Context.Context<never>) =>
        Context.omit(sql.transactionService)(held)))
      yield* Deferred.await(closed)
      return yield* defectOf(create)
    }))
    expect(yield* within).toBe('the runtime has closed, and steps no entity')
    expect(yield* defectOf(runtime.transaction(add('p')))).toBe('the runtime has closed, and opens no transaction')
    expect(yield* ids).toEqual(['o'])
    const next = yield* (yield* launch()).deploy(note, { keep })
    expect(yield* next.read('m')).toEqual({ step: 1, projection: 'a' })
    expect(yield* next.read('n')).toBeNull()
  })))

// A step asks whether the process has stopped before it waits for the transactions that hold its entity, and after.
// `runtime.transaction.pool.test.ts` has the case of a process that a newer launch replaced.
test('a call that steps is refused at once in a process that has closed, though a transaction holds its entity', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const [joined, goes] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const open = yield* Effect.forkChild(runtime.transaction(Effect.gen(function*() {
      yield* notes.send('n', { _tag: 'Touch' }, { requestId: 't' })
      yield* Deferred.succeed(joined, undefined)
      yield* Deferred.await(goes)
    })))
    yield* Deferred.await(joined)
    yield* Scope.close(scope, Exit.void)
    const calls: ReadonlyArray<Effect.Effect<unknown, Unavailable>> = [
      notes.create('n', { requestId: 'd' }),
      notes.send('n', { _tag: 'Touch' }, { requestId: 's' }),
      notes.resume('n'),
    ]
    const told = yield* Effect.forEach(calls, (call) => within(500, defectOf(call)), { concurrency: 'unbounded' })
    // The transaction ends before the check, since the client closes once it holds none.
    yield* Deferred.succeed(goes, undefined)
    yield* Fiber.join(open)
    expect(told).toEqual(calls.map(() => 'the runtime has closed, and steps no entity'))
  })), 20_000)

test('a call that waits for a transaction as its process closes is refused once the transaction has ended, and stores nothing', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const [joined, goes] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const open = yield* Effect.forkChild(runtime.transaction(Effect.gen(function*() {
      yield* notes.send('n', { _tag: 'Touch' }, { requestId: 't' })
      yield* Deferred.succeed(joined, undefined)
      yield* Deferred.await(goes)
    })))
    yield* Deferred.await(joined)
    const waits = yield* Effect.forkChild(defectOf(notes.send('n', { _tag: 'Set', value: 'late' }, { requestId: 's' })))
    yield* quietBeside(1)
    yield* Scope.close(scope, Exit.void)
    expect(waits.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(goes, undefined)
    yield* Fiber.join(open)
    expect(yield* Fiber.join(waits)).toBe('the runtime has closed, and steps no entity')
    expect((yield* notes.read('n'))?.projection).toBe('a')
  })), 20_000)

test('on PostgreSQL a call joins no transaction that its caller set at another level than READ COMMITTED', () =>
  onHostClock(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('m', { requestId: 'c' })
    const calls: ReadonlyArray<Effect.Effect<unknown, Unavailable>> = [
      notes.create('n', { requestId: 'c' }),
      notes.send('m', { _tag: 'Set', value: 'b' }, { requestId: 's' }),
    ]
    for (const level of ['REPEATABLE READ', 'SERIALIZABLE']) for (const call of calls) {
      const joined = runtime.transaction(Effect.andThen(sql.unsafe(`SET TRANSACTION ISOLATION LEVEL ${level}`), call))
      expect(yield* defectOf(joined))
        .toBe(`the call joins a transaction at the level '${level.toLowerCase()}', and a step reads what is committed`)
    }
    expect(yield* notes.read('n')).toBeNull()
    expect((yield* notes.read('m'))?.projection).toBe('a')
  }), ['pg']), 20_000)

test('on PostgreSQL a transaction that its caller set at another level than READ COMMITTED dies as it ends, though it makes no call', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    for (const level of ['REPEATABLE READ', 'SERIALIZABLE']) {
      const alone = runtime.transaction(Effect.andThen(sql.unsafe(`SET TRANSACTION ISOLATION LEVEL ${level}`), add('o')))
      expect(yield* defectOf(alone))
        .toBe(`the transaction runs at the level '${level.toLowerCase()}', and its end reads what is committed`)
    }
    expect(yield* ids).toEqual([])
  }), ['pg']), 20_000)

test('on PostgreSQL a transaction whose statement failed is not given as committed, though its body handled the failure', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const exit = yield* Effect.exit(runtime.transaction(Effect.andThen(add('o'), Effect.exit(sql`SELECT * FROM missing`))))
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause) && SqlError.isSqlError(Cause.squash(exit.cause))).toBe(true)
    expect(yield* ids).toEqual([])
  }), ['pg']))

test('a statement that the database fails is a failure of the transaction, by its own SqlError, which stores nothing', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    const failed = yield* Effect.flip(runtime.transaction(Effect.andThen(add('o'), add('o'))))
    expect(SqlError.isSqlError(failed)).toBe(true)
    expect(yield* ids).toEqual([])
  })))

test('a statement that fails in a transaction within fails there alone, and the rest commits', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    yield* add('used')
    yield* runtime.transaction(Effect.gen(function*() {
      expect(Exit.isFailure(yield* Effect.exit(runtime.transaction(add('used'))))).toBe(true)
      yield* add('after')
    }))
    expect(yield* ids).toEqual(['after', 'used'])
  })))

test('a transaction within that fails undoes the row that another fiber of the body wrote meanwhile', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    yield* runtime.transaction(Effect.gen(function*() {
      const begun = yield* Deferred.make<void>()
      const beside = yield* Deferred.make<void>()
      const failing = Effect.all([Deferred.succeed(begun, undefined), Deferred.await(beside), Effect.fail('no')])
      const inner = yield* Effect.forkChild(Effect.exit(runtime.transaction(failing)))
      yield* Deferred.await(begun)
      yield* add('meanwhile')
      yield* Deferred.succeed(beside, undefined)
      yield* Fiber.join(inner)
      yield* add('after')
    }))
    expect(yield* ids).toEqual(['after'])
  })))

test('a call that dies as it reads its entity fails the transaction, though its body handled the death', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* sql`UPDATE effecttea_entities SET version = 9 WHERE id = 'n'`
    const exit = yield* Effect.exit(runtime.transaction(Effect.andThen(
      add('o'),
      Effect.exit(notes.send('n', { _tag: 'Touch' }, { requestId: 'r' })),
    )))
    expect(Exit.isFailure(exit) && String(Cause.squash(exit.cause))).toContain("'Note' is version 1, and has no reading of version 9")
    expect(yield* ids).toEqual([])
  })))

test('the reply of a joined call is kept from its step, and not from the commit', () =>
  onTestClock(Effect.gen(function*() {
    const runtime = yield* launch({ sweep: 'none' })
    const counters = yield* runtime.deploy(counter(() => Effect.never), { keep: { millis: 100 } })
    yield* counters.create('c', { requestId: 'c' })
    const touch = counters.send('c', { _tag: 'Touch' }, { requestId: 'touch' })
    yield* runtime.transaction(Effect.andThen(touch, TestClock.adjust(60)))
    const touched = Effect.map(counters.inspect('c'), (found) => found?.state.touched)
    yield* TestClock.adjust(39)
    yield* touch
    expect(yield* touched).toBe(1)
    yield* TestClock.adjust(1)
    yield* touch
    expect(yield* touched).toBe(2)
  })))

/** `body` beside a transaction of `runtime` left open, which ends once the effect `body` is given has run. */
const beside = <A, E, R>(
  runtime: Runtime,
  joins: Effect.Effect<unknown, Unavailable>,
  body: (end: Effect.Effect<void>) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function*() {
    const joined = yield* Deferred.make<void>()
    const open = yield* Deferred.make<void>()
    const fiber = yield* Effect.forkChild(runtime.transaction(Effect.all([
      joins,
      Deferred.succeed(joined, undefined),
      Deferred.await(open),
    ])))
    yield* Deferred.await(joined)
    return yield* body(Effect.andThen(Deferred.succeed(open, undefined), Effect.asVoid(Effect.orDie(Fiber.join(fiber)))))
  })

test('on SQLite every call waits for a transaction left open, on another entity too', () =>
  onHostClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    for (const id of ['held', 'free']) yield* notes.create(id, { requestId: 'c' })
    const set = (id: string) => notes.send(id, { _tag: 'Set', value: 'b' }, { requestId: 'b' })
    yield* beside(runtime, set('held'), (end) =>
      Effect.gen(function*() {
        const calls = yield* Effect.forEach([notes.read('free'), set('free')], (call) => Effect.forkChild(call))
        yield* quiet
        expect(calls.map((call) => call.pollUnsafe())).toEqual([undefined, undefined])
        yield* end
        yield* Effect.forEach(calls, (call) => Fiber.join<unknown, unknown>(call))
      }))
    expect((yield* notes.read('free'))?.projection).toBe('b')
  }), ['sqlite']))

test('on SQLite a send given up while a transaction left open holds the connection ends in time, and is never applied', () =>
  onHostClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    for (const id of ['held', 'free']) yield* notes.create(id, { requestId: 'c' })
    const touch = (id: string) => notes.send(id, { _tag: 'Touch' }, { requestId: 't' })
    yield* beside(runtime, touch('held'), (end) =>
      Effect.gen(function*() {
        const begun = Date.now()
        expect(Option.isNone(yield* Effect.timeoutOption(touch('free'), 50))).toBe(true)
        expect(Date.now() - begun).toBeLessThan(500)
        yield* end
      }))
    yield* runtime.settled
    expect((yield* notes.inspect('free'))?.state.touched).toBe(0)
  }), ['sqlite']))

/** Whether `closing` ends within 2 seconds. A closing that waits for a transaction that its test holds open does not. */
const closesSoon = (closing: Fiber.Fiber<void>) =>
  Effect.map(within(2_000, Effect.as(Fiber.join(closing), true)), (closed) => closed === true)

/**
 * Closes a runtime with a drain of 20 milliseconds beside a transaction left open, and gives whether it has closed while
 * the transaction is open. A mail of an entity that the transaction did not join is under way, and ends before the closing
 * where `ends` says so.
 */
const closedBeside = (ends: boolean) =>
  Effect.gen(function*() {
    const release = yield* Deferred.make<void>()
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ drain: { millis: 20 } }), Scope.Scope, scope)
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Deferred.await(release) })
    yield* desks.create('mails', { requestId: 'c' })
    yield* desks.send('mails', { _tag: 'MailRequested' }, { requestId: 'mail' })
    yield* quiet
    return yield* beside(runtime, desks.create('joined', { requestId: 'c' }), (end) =>
      Effect.gen(function*() {
        if (ends) yield* Deferred.succeed(release, undefined)
        yield* quiet
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
        const closed = yield* closesSoon(closing)
        yield* end
        yield* Fiber.join(closing)
        return closed
      }))
  })

// Who may act: the closing of the scope, beside an open transaction.
test('on SQLite a closing beside a transaction left open ends by the drain, with an operation under way', () =>
  onHostClock(Effect.map(closedBeside(false), (closed) => expect(closed).toBe(true)), ['sqlite']))

test('on SQLite a closing beside a transaction left open ends by the drain, though an operation of another entity has ended meanwhile', () =>
  onHostClock(Effect.map(closedBeside(true), (closed) => expect(closed).toBe(true)), ['sqlite']))

test('a drain waits for the step of an operation that has ended, which a transaction holds back', () =>
  onHostClock(Effect.gen(function*() {
    const release = yield* Deferred.make<void>()
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ drain: { millis: 10_000 } }), Scope.Scope, scope)
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Deferred.await(release) })
    yield* desks.create('d', { requestId: 'c' })
    yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'mail' })
    yield* quiet
    yield* beside(runtime, desks.send('d', { _tag: 'Added' }, { requestId: 'one' }), (end) =>
      Effect.gen(function*() {
        yield* Deferred.succeed(release, undefined)
        yield* quietBeside(1)
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
        yield* quietBeside(1)
        expect(closing.pollUnsafe()).toBeUndefined()
        yield* end
        yield* Fiber.join(closing)
      }))
    // The closing recorded the end, so the next process has no mail to give `unknown` to.
    expect((yield* desks.read('d'))?.projection).toMatchObject({ count: 1, mail: 'Sent' })
  })), 20_000)

// The runtime steps the entity that the first transaction joined. On one connection that step waits for the second one.
test('a closing beside a transaction left open ends, though another transaction has ended just before it', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const notes = yield* runtime.deploy(note, { keep })
    const [joined, go, open] = [yield* Deferred.make<void>(), yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const first = yield* Effect.forkChild(runtime.transaction(Effect.all([
      notes.create('one', { requestId: 'c' }),
      Deferred.succeed(joined, undefined),
      Deferred.await(go),
    ])))
    yield* Deferred.await(joined)
    const second = yield* Effect.forkChild(runtime.transaction(Effect.andThen(
      notes.create('two', { requestId: 'c' }),
      Deferred.await(open),
    )))
    yield* quietBeside(2)
    yield* Deferred.succeed(go, undefined)
    yield* Fiber.join(first)
    yield* quietBeside(1)
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    const closed = yield* closesSoon(closing)
    yield* Deferred.succeed(open, undefined)
    yield* Fiber.join(second)
    yield* Fiber.join(closing)
    expect(closed).toBe(true)
  })))

// A runner that acquires a resource by a send, as by `Effect.acquireRelease`, sends in such a region.
test('on SQLite a closing beside a transaction left open ends, though an operation sends in a region that no interruption reaches', () =>
  onHostClock(Effect.gen(function*() {
    const go = yield* Deferred.make<void>()
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const notes = yield* runtime.deploy(note, { keep })
    const touching = Effect.uninterruptible(send(note, 'free', { _tag: 'Touch' }, 'touch'))
    const counters = yield* runtime.deploy(counter(() => Effect.as(Effect.andThen(Deferred.await(go), touching), counted)), { keep })
    yield* Effect.all([notes.create('free', { requestId: 'c' }), counters.create('c', { requestId: 'c' })])
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* beside(runtime, notes.create('held', { requestId: 'c' }), (end) =>
      Effect.gen(function*() {
        yield* Deferred.succeed(go, undefined)
        yield* quiet
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
        const closed = yield* closesSoon(closing)
        yield* end
        yield* Fiber.join(closing)
        expect(closed).toBe(true)
      }))
    expect([(yield* notes.inspect('free'))?.state.touched, (yield* counters.read('c'))?.projection]).toEqual([0, 0])
  }), ['sqlite']))

for (const handles of [false, true]) {
  test(`the closing of the runtime cuts a run that is in a transaction${handles ? ' and handles its failure' : ''}, and leaves its operation under way`, () =>
    onHostClock(Effect.gen(function*() {
      const within = yield* Deferred.make<void>()
      const launched = Effect.fnUntraced(function*(act: (runtime: Runtime) => Effect.Effect<void>) {
        const scope = yield* Scope.make()
        const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), Scope.Scope, scope)
        const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => act(runtime) })
        return { desks, close: Scope.close(scope, Exit.void) }
      })
      const older = yield* launched((runtime) => {
        const whole = Effect.orDie(runtime.transaction(Effect.andThen(Deferred.succeed(within, undefined), Effect.never)))
        return handles ? Effect.catchCause(whole, () => Effect.void) : whole
      })
      yield* older.desks.create('d', { requestId: 'c' })
      yield* older.desks.send('d', { _tag: 'ChargeRequested' }, { requestId: 's' })
      yield* Deferred.await(within)
      yield* older.close
      const newer = yield* launched(() => Effect.never)
      const found = yield* newer.desks.inspect('d')
      expect(found?.suspension).toBeNull()
      expect(found?.work).toMatchObject([{ key: { name: 'charge' }, incarnation: 1 }])
      yield* newer.close
    })))
}

// Each reads the database, and waits for the connection to do so. The closing ends them as it ends a wait for a step.
test('on SQLite settled and a reading that wait for the connection of a transaction left open end as the runtime closes', () =>
  onHostClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const notes = yield* runtime.deploy(note, { keep })
    yield* beside(runtime, notes.create('n', { requestId: 'c' }), (end) =>
      Effect.gen(function*() {
        const settled = yield* Effect.forkChild(runtime.settled)
        const reading = yield* Effect.forkChild(notes.readAfter('n', 0))
        yield* quiet
        expect([settled.pollUnsafe(), reading.pollUnsafe()]).toEqual([undefined, undefined])
        yield* Effect.forkChild(Scope.close(scope, Exit.void))
        yield* quiet
        const [ended, read] = [settled.pollUnsafe(), reading.pollUnsafe()]
        yield* end
        expect(ended).toEqual(Exit.void)
        expect(read !== undefined && Exit.isFailure(read) && Cause.hasInterruptsOnly(read.cause)).toBe(true)
      }))
  }), ['sqlite']))

test('on SQLite a launch of another process dies once its client has waited too long for a transaction left open', () => {
  const folder = mkdtempSync(join(tmpdir(), 'effecttea-open-'))
  const opened = Layer.build(SqliteClient.layer({ filename: join(folder, 'one.db'), busyTimeout: 20 }))
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* Effect.provideContext(launch(), yield* opened)
    const notes = yield* runtime.deploy(note, { keep })
    const other = yield* opened
    const ended = yield* beside(runtime, notes.create('n', { requestId: 'c' }), (end) =>
      Effect.andThen(Effect.exit(Effect.provideContext(launch(), other)), (exit) => Effect.as(end, exit)))
    expect(Exit.isFailure(ended) && SqlError.isSqlError(Cause.squash(ended.cause))).toBe(true)
    expect(yield* notes.send('n', { _tag: 'Touch' }, { requestId: 'r' })).toEqual({ _tag: 'Accepted' })
  }))).finally(() => rmSync(folder, { recursive: true }))
})

// The driver waits with the thread of the process, so no timeout is heard meanwhile.
test('on SQLite a send given up while another client writes ends once its client has waited too long', () => {
  const folder = mkdtempSync(join(tmpdir(), 'effecttea-writer-'))
  const opened = Layer.build(SqliteClient.layer({ filename: join(folder, 'one.db'), busyTimeout: 200 }))
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* Effect.provideContext(launch(), yield* opened)
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const other = Context.get(yield* opened, SqlClient.SqlClient)
    const begun = yield* other.withTransaction(Effect.gen(function*() {
      yield* other`UPDATE effecttea_launch SET newest = newest`
      const from = Date.now()
      yield* Effect.exit(Effect.timeoutOption(notes.send('n', { _tag: 'Touch' }, { requestId: 't' }), 20))
      return Date.now() - from
    }))
    expect(begun).toBeGreaterThanOrEqual(190)
    expect((yield* notes.inspect('n'))?.state.touched).toBe(0)
  }))).finally(() => rmSync(folder, { recursive: true }))
})

test('on SQLite a transaction whose body handled a failed statement goes on, and commits', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* runtime.transaction(Effect.gen(function*() {
      yield* add('o')
      expect(Exit.isFailure(yield* Effect.exit(sql`SELECT * FROM missing`))).toBe(true)
      expect(yield* notes.create('n', { requestId: 'c' })).toEqual({ _tag: 'Created' })
    }))
    expect(yield* ids).toEqual(['o'])
    expect(yield* notes.read('n')).toEqual({ step: 1, projection: 'a' })
  }), ['sqlite']))

test('a transaction that a body opens on another client begins as its caller says', () =>
  onHostClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const seen = Effect.map(SqlClient.BeginTransaction, (begins) => begins ?? 'none')
    expect(yield* runtime.transaction(seen)).toBe('none')
    const otherwise = Effect.provideService(seen, SqlClient.BeginTransaction, 'BEGIN OTHERWISE')
    expect(yield* runtime.transaction(otherwise)).toBe('BEGIN OTHERWISE')
  })))

test('a transaction that its caller asks to begin otherwise dies, and runs nothing', () =>
  onHostClock(Effect.gen(function*() {
    let ran = 0
    const runtime = yield* launch()
    const begins = 'BEGIN ISOLATION LEVEL SERIALIZABLE'
    const asked = Effect.provideService(runtime.transaction(Effect.sync(() => ran++)), SqlClient.BeginTransaction, begins)
    const refused = `a transaction of the runtime begins by a statement of its own, and not by '${begins}'`
    expect(yield* defectOf(asked)).toBe(refused)
    expect(yield* defectOf(runtime.transaction(asked))).toBe(refused)
    expect(ran).toBe(0)
  })))

test('what a transaction stored while its process closed is started by the next process', () =>
  onHostClock(Effect.gen(function*() {
    const acts: Array<string> = []
    const world = { act: (what: string) => Effect.sync(() => void acts.push(what)) }
    const scope = yield* Scope.make()
    const closes = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const desks = yield* Effect.provideService(closes.deploy(desk, { keep }), World, world)
    yield* desks.create('d', { requestId: 'c' })
    const joined = yield* Deferred.make<void>()
    const open = yield* Deferred.make<void>()
    const fiber = yield* Effect.forkChild(closes.transaction(Effect.gen(function*() {
      yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'mail' })
      yield* Deferred.succeed(joined, undefined)
      yield* Deferred.await(open)
    })))
    yield* Deferred.await(joined)
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* quietBeside(1)
    yield* Deferred.succeed(open, undefined)
    yield* Fiber.join(fiber)
    yield* Fiber.join(closing)
    expect(acts).toEqual([])
    const runtime = yield* launch()
    const next = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, world)
    yield* runtime.settled
    expect(acts).toEqual(['mail'])
    expect((yield* next.read('d'))?.projection.mail).toBe('Sent')
  }), ['sqlite']))

/** A counter whose creation dies where its flags say so. */
const fragile = program({
  state: Schema.Struct({ n: Schema.Int }),
  flags: Schema.Boolean,
  inbound: Schema.TaggedUnion({ Touch: {}, Break: {} }),
  projection: Schema.Int,
})({
  name: 'Fragile',
  keys: [],
  init: (dies) => {
    if (dies) throw new Error('the creation dies')
    return { n: 0 }
  },
  update: (message) => (state) => {
    if (message._tag === 'Break') throw new Error('the message dies')
    return { n: state.n + 1 }
  },
  work: () => noWork,
  operations: {},
  project: ({ n }) => n,
})

// A call is a savepoint, and the undoing of one would take with it the row that another fiber wrote meanwhile. A defect
// of the program undoes none.
test('a row that a body writes beside a call whose program dies is stored with the transaction', () =>
  unquiet(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    const fragiles = yield* runtime.deploy(fragile, { keep })
    yield* fragiles.create('f', { requestId: 'c', flags: false })
    const calls = [
      fragiles.create('g', { requestId: 'c', flags: true }),
      fragiles.send('f', { _tag: 'Break' }, { requestId: 'b' }),
    ]
    for (const [at, call] of calls.entries()) {
      const [exit] = yield* runtime.transaction(Effect.all([Effect.exit<unknown, unknown, never>(call), add(`o${at}`)], { concurrency: 2 }))
      expect(Exit.isFailure(exit)).toBe(true)
    }
    expect(yield* ids).toEqual(['o0', 'o1'])
  }), ['sqlite', 'pg']), 20_000)

test('a transaction of which a call was given up fails, though its body went on, and stores no row', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const seen = new Set<string>()
    for (let at = 0; at < 400; at += 9) {
      const exit = yield* Effect.exit(runtime.transaction(Effect.gen(function*() {
        const call = yield* Effect.forkChild(Effect.provideService(
          notes.send('n', { _tag: 'Set', value: `v${at}` }, { requestId: `r${at}` }),
          Scheduler.MaxOpsBeforeYield,
          1,
        ), { startImmediately: true })
        yield* add(`o${at}`)
        yield* Effect.replicateEffect(Effect.yieldNow, at, { discard: true })
        yield* Fiber.interrupt(call)
      })))
      const row = (yield* ids).includes(`o${at}`)
      const message = (yield* notes.read('n'))?.projection === `v${at}`
      // A call given up before it begins, or once it has ended, undoes nothing.
      expect(row).toBe(Exit.isSuccess(exit))
      if (message) expect(row).toBe(true)
      seen.add(Exit.isSuccess(exit) ? 'stored' : yield* defectOf(exit))
    }
    expect([...seen].sort()).toEqual([
      'a call or a reading was given up within a transaction, which is undone with it: give up a transaction of its own',
      'stored',
    ])
  }), ['sqlite']), 60_000)

test('a call joins the transaction of its own runtime, within one of a runtime on another client', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const made = Effect.gen(function*() {
      const runtime = yield* launch()
      return { runtime, notes: yield* runtime.deploy(note, { keep }) }
    })
    const on = Effect.flatMap(Layer.build(clientOf('sqlite')), (context) => Effect.provideContext(made, context))
    const [one, other] = [yield* on, yield* on]
    yield* Effect.exit(one.runtime.transaction(Effect.gen(function*() {
      yield* one.notes.create('undone', { requestId: 'c' })
      yield* other.runtime.transaction(Effect.andThen(
        other.notes.create('kept', { requestId: 'c' }),
        one.notes.send('undone', { _tag: 'Set', value: 'b' }, { requestId: 's' }),
      ))
      return yield* Effect.fail('no')
    })))
    expect(yield* one.notes.read('undone')).toBeNull()
    expect(yield* other.notes.read('kept')).toEqual({ step: 1, projection: 'a' })
  }))))

test('a check that finds an entity that no migration reads tells of it within a transaction, which commits', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* sql`UPDATE effecttea_entities SET version = 9 WHERE id = 'n'`
    const { active } = yield* runtime.transaction(Effect.andThen(add('o'), check(note, { limit: 1 })))
    expect(active).toMatchObject({ checked: 1, failing: 1, failed: [{ id: 'n', on: 'Load' }] })
    expect(yield* ids).toEqual(['o'])
  })))

// PostgreSQL refuses every statement from the failure of one to the rollback of its savepoint, and a reading is one. A
// reading with a savepoint of its own would wait for that rollback, which waits here for the reading, and hang the test.
test('a reading beside a savepoint of another fiber that has failed dies on PostgreSQL, and fails its transaction', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* add('taken')
    const failed = yield* Deferred.make<void>()
    const goes = yield* Deferred.make<void>()
    const told = Effect.andThen(Deferred.succeed(failed, undefined), Deferred.await(goes))
    const fails = Effect.exit(sql.withTransaction(Effect.tapError(add('taken'), () => told)))
    const reads = Effect.andThen(Deferred.await(failed), Effect.ensuring(Effect.exit(notes.inspect('n')), Deferred.succeed(goes, undefined)))
    const exit = yield* Effect.exit(runtime.transaction(Effect.andThen(add('o'), Effect.all([fails, reads], { concurrency: 2 }))))
    expect(Exit.isFailure(exit)).toBe(true)
    expect(yield* ids).toEqual(['taken'])
  }), ['pg']), 20_000)

// The client's transaction has no door that would fail it. The row is written at a moment that moves over the whole query.
test('a query that dies on a row that no migration reads undoes nothing in a transaction that the client opened', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* sql`UPDATE effecttea_projections SET version = 9 WHERE id = 'n'`
    const slowly = Effect.provideService(Statement.CurrentTransformer, (statement) => Effect.as(Effect.sleep(8), statement))
    const written = Array.from({ length: 30 }, (_, at) => `o${at + 10}`)
    for (const [at, id] of written.entries()) {
      const [exit] = yield* sql.withTransaction(Effect.all([
        Effect.exit(slowly(notes.query({ limit: 9 }))),
        Effect.andThen(Effect.sleep(at), add(id)),
      ], { concurrency: 2 }))
      expect(Exit.isFailure(exit)).toBe(true)
    }
    expect(yield* ids).toEqual(written)
  })), 20_000)

// Bug 238. No door leads to either place, so nothing there would fail a transaction that lost a row. The row is written as
// the reading stands between two of its statements.
for (const where of ['a transaction that the client opened', 'a savepoint of the client within a transaction'] as const) {
  for (const how of ['dies', 'is given up'] as const) {
    test(`a reading that ${how} in ${where} undoes no row that another fiber wrote there`, () =>
      onHostClock(Effect.gen(function*() {
        const { sql, add, ids } = yield* orders
        const runtime = yield* launch()
        const notes = yield* runtime.deploy(note, { keep })
        yield* notes.create('n', { requestId: 'c' })
        // No migration reads the entity.
        if (how === 'dies') yield* sql`UPDATE effecttea_entities SET version = 9 WHERE id = 'n'`
        const [stands, goes] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        let statements = 0
        const standing: Statement.Transformer = (statement) =>
          Effect.suspend(() =>
            ++statements === 2
              ? Effect.as(Effect.andThen(Deferred.succeed(stands, undefined), Deferred.await(goes)), statement)
              : Effect.succeed(statement)
          )
        const body = sql.withTransaction(Effect.gen(function*() {
          const inspecting = Effect.provideService(notes.inspect('n'), Statement.CurrentTransformer, standing)
          const reading = yield* Effect.forkChild(inspecting, { startImmediately: true })
          yield* Deferred.await(stands)
          yield* add('o')
          yield* how === 'dies' ? Deferred.succeed(goes, undefined) : Fiber.interrupt(reading)
          expect(Exit.isFailure(yield* Fiber.await(reading))).toBe(true)
        }))
        yield* where === 'a transaction that the client opened' ? body : runtime.transaction(body)
        expect(yield* ids).toEqual(['o'])
      })), 20_000)
  }
}

/** What becomes of `after`, which a body leaves to run once its transaction has committed, by the client's `afterCommit`. */
const leftToTheCommit = (after: (counters: Handle<TypesOf<ReturnType<typeof counter>>>) => Effect.Effect<unknown, unknown>) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch()
    const counters = yield* runtime.deploy(counter(() => Effect.succeed(counted)), { keep })
    yield* counters.create('c', { requestId: 'c' })
    // Detached, since no interruption ends the callback.
    const fiber = yield* Effect.forkDetach(runtime.transaction(Effect.andThen(
      counters.send('c', { _tag: 'Go' }, { requestId: 'go' }),
      sql.afterCommit(Effect.asVoid(Effect.exit(after(counters)))),
    )))
    yield* Effect.sleep(500)
    const served = yield* Effect.timeoutOption(counters.send('c', { _tag: 'Touch' }, { requestId: 'other' }), 500)
    return { ended: fiber.pollUnsafe() !== undefined, served: Option.isSome(served), count: (yield* counters.read('c'))?.projection }
  })

test('a send that a body leaves to run after the commit, by the client’s afterCommit, ends', () =>
  onHostClock(Effect.gen(function*() {
    expect(yield* leftToTheCommit((counters) => counters.send('c', { _tag: 'Touch' }, { requestId: 'after' })))
      .toEqual({ ended: true, served: true, count: 1 })
  })), 20_000)

test('a reading of the work’s end that a body leaves to run after the commit, by the client’s afterCommit, ends', () =>
  onHostClock(Effect.gen(function*() {
    expect(yield* leftToTheCommit((counters) => counters.readAfter('c', 1))).toEqual({ ended: true, served: true, count: 1 })
  })), 20_000)

test('a transaction commits on a client that renames the columns of its results', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    expect(yield* runtime.transaction(notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' }))).toEqual({ _tag: 'Accepted' })
  })).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:', transformResultNames: Str.snakeToPascal })), Effect.orDie)))

test('a call within a transaction of another runtime on the client is refused, and its entity goes on firing its timers', () =>
  onHostClock(Effect.gen(function*() {
    const older = yield* launch()
    const newer = yield* launch()
    const desks = yield* Effect.provideService(newer.deploy(desk, { keep }), World, { act: () => Effect.void })
    yield* desks.create('d', { requestId: 'c' })
    const mixed = older.transaction(desks.send('d', { _tag: 'Added' }, { requestId: 'a' }))
    expect(yield* defectOf(mixed)).toBe('the call runs within a transaction of another runtime')
    const creating = older.transaction(desks.create('e', { requestId: 'c' }))
    expect(yield* defectOf(creating)).toBe('the call runs within a transaction of another runtime')
    expect(yield* desks.read('e')).toBeNull()
    expect(yield* defectOf(older.transaction(newer.transaction(Effect.void)))).toBe('the call runs within a transaction of another runtime')
    const at = DateTime.add(yield* DateTime.now, { milliseconds: 50 })
    yield* desks.send('d', { _tag: 'AlarmSet', at }, { requestId: 'alarm' })
    yield* Effect.sleep(500)
    expect((yield* desks.read('d'))?.projection).toMatchObject({ count: 0, rang: 1 })
  })), 20_000)

test('a reading within a transaction waits for the call that another fiber of the body makes, and reads what it wrote', () =>
  onHostClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const readings: Readonly<Record<string, Effect.Effect<unknown, Unavailable>>> = {
      read: Effect.map(notes.read('n'), (read) => read?.projection),
      query: Effect.map(notes.query({ limit: 1 }), ([row]) => row?.projection),
      inspect: Effect.map(notes.inspect('n'), (found) => found?.state.last),
      // No call of a note suspends it, so the order of the ends alone tells that this one waited.
      suspended: notes.suspended,
    }
    for (const [name, reading] of Object.entries(readings)) {
      const begun = yield* Deferred.make<void>()
      const ends: Array<string> = []
      const slowly = Effect.provideService(Statement.CurrentTransformer, (statement) =>
        Effect.as(Effect.andThen(Deferred.succeed(begun, undefined), Effect.sleep(20)), statement))
      const [, read] = yield* runtime.transaction(Effect.all([
        Effect.tap(slowly(notes.send('n', { _tag: 'Set', value: name }, { requestId: name })), () => Effect.sync(() => ends.push('send'))),
        Effect.andThen(Deferred.await(begun), Effect.tap(reading, () => Effect.sync(() => ends.push(name)))),
      ], { concurrency: 2 }))
      expect(ends).toEqual(['send', name])
      expect(read).toEqual(name === 'suspended' ? [] : name)
    }
  })), 20_000)

test('a reading refused for what its caller gave undoes nothing, and the transaction commits', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    const refused: ReadonlyArray<Effect.Effect<unknown, Unavailable>> = [
      notes.read(''),
      notes.inspect(''),
      notes.query({ limit: -1 }),
      notes.query({ limit: 1, after: null as never }),
      notes.query({ limit: 1, where: [{ index: 'none', is: '=', value: 1 }] as never }),
      notes.query({ limit: 1, order: { index: 'none' } as never }),
    ]
    yield* runtime.transaction(Effect.gen(function*() {
      yield* add('o')
      for (const reading of refused) expect(yield* defectOf(reading)).not.toBe('no defect')
    }))
    expect(yield* ids).toEqual(['o'])
  })), 20_000)

test('a call of a fiber that outlives the body, and that dies as it reads its entity, fails the transaction', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* sql`UPDATE effecttea_entities SET version = 9 WHERE id = 'n'`
    const slowly = (begun: Deferred.Deferred<void>) =>
      Effect.provideService(Statement.CurrentTransformer, (statement) =>
        Effect.as(Effect.andThen(Deferred.succeed(begun, undefined), Effect.sleep(20)), statement))
    const exit = yield* Effect.exit(runtime.transaction(Effect.gen(function*() {
      const begun = yield* Deferred.make<void>()
      yield* Effect.forkDetach(Effect.exit(slowly(begun)(notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' }))))
      yield* Deferred.await(begun)
      yield* add('o')
    })))
    expect(Exit.isFailure(exit)).toBe(true)
    expect(yield* ids).toEqual([])
  })), 20_000)

test('a transaction of which a reading was given up fails, as one of which a call was, and stores no row', () =>
  onHostClock(Effect.gen(function*() {
    const { add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const slowly = Effect.provideService(Statement.CurrentTransformer, (statement) => Effect.as(Effect.sleep(50), statement))
    const readings: ReadonlyArray<Effect.Effect<unknown, Unavailable>> = [notes.query({ limit: 1 }), notes.read('n'), notes.inspect('n'), notes.suspended]
    for (const reading of readings) {
      expect(yield* defectOf(runtime.transaction(Effect.andThen(add('o'), Effect.timeoutOption(slowly(reading), 10)))))
        .toBe('a call or a reading was given up within a transaction, which is undone with it: give up a transaction of its own')
    }
    expect(yield* ids).toEqual([])
  })), 20_000)

test('a reading that dies on a row that no migration reads fails its transaction, though the body handled the death', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* sql`UPDATE effecttea_entities SET version = 9 WHERE id = 'n'`
    yield* sql`UPDATE effecttea_projections SET version = 9 WHERE id = 'n'`
    const readings: ReadonlyArray<Effect.Effect<unknown, Unavailable>> = [notes.inspect('n'), notes.read('n'), notes.query({ limit: 1 })]
    for (const reading of readings) {
      expect(yield* defectOf(runtime.transaction(Effect.andThen(Effect.exit(reading), add('o'))))).not.toBe('no defect')
      expect(yield* ids).toEqual([])
    }
    // One that may fail alone is made in a transaction within.
    yield* runtime.transaction(Effect.andThen(Effect.exit(runtime.transaction(notes.inspect('n'))), add('o')))
    expect(yield* ids).toEqual(['o'])
  })), 20_000)

test('the end of a transaction waits for a savepoint that a fiber of its body has open, and its caller may give the wait up', () =>
  onHostClock(Effect.gen(function*() {
    const { sql, add, ids } = yield* orders
    const runtime = yield* launch()
    const leaving = (id: string, ends: Effect.Effect<unknown>) =>
      runtime.transaction(Effect.gen(function*() {
        const within = yield* Deferred.make<void>()
        yield* Effect.forkDetach(sql.withTransaction(Effect.andThen(Deferred.succeed(within, undefined), Effect.andThen(ends, add(id)))))
        yield* Deferred.await(within)
      }))
    yield* leaving('whole', Effect.sleep(50))
    expect(Option.isNone(yield* Effect.timeoutOption(leaving('never', Effect.never), 100))).toBe(true)
    expect(yield* ids).toEqual(['whole'])
  })), 20_000)

test('a reindex of a program with no entity passes the gate, as one with entities does', () =>
  onHostClock(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const older = yield* launch()
    const notes = yield* older.deploy(note, { keep })
    expect(Exit.isFailure(yield* Effect.exit(sql.withTransaction(notes.reindex)))).toBe(true)
    expect(yield* notes.reindex).toEqual({ written: 0, failed: [] })
    yield* launch()
    expect(yield* Effect.flip(notes.reindex)).toBeInstanceOf(Unavailable)
  })))

// The runtime gives nothing for `then`, and a rehearsal gives its turn back there. So the test hosts a process itself.
test('what a host does at the end of a transaction is done once, before the callbacks of the body, however it ended', () =>
  onHostClock(Effect.gen(function*() {
    yield* createTables([])
    const sql = yield* SqlClient.SqlClient
    const process = yield* Process.make({
      sql,
      now: DateTime.now,
      retry: 1,
      probe: () => Effect.void,
      perform: () => {},
      stepped: () => Effect.void,
      passed: () => {},
      failed: () => Effect.void,
      stop: () => {},
    })
    for (const end of [Effect.void, Effect.fail('no')]) {
      const log: Array<string> = []
      const says = (what: string) => Effect.sync(() => void log.push(what))
      const exit = yield* Effect.exit(Process.transaction(process, Effect.andThen(sql.afterCommit(says('body')), end), says('host')))
      expect(log).toEqual(Exit.isSuccess(exit) ? ['host', 'body'] : ['host'])
    }
  })))

// Bug 239. The process has stopped, and so has the reader of the jobs that a transaction leaves to its host.
test('a process that a newer launch replaced refuses a call that steps and a transaction before any statement, and leaves no job', () =>
  onHostClock(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* createTables([note])
    const jobs: Array<string> = []
    const process = yield* Process.make({
      sql,
      now: DateTime.now,
      retry: 1,
      probe: () => Effect.void,
      perform: ({ _tag }) => void jobs.push(_tag),
      stepped: () => Effect.void,
      passed: () => {},
      failed: () => Effect.void,
      stop: () => {},
    })
    const d = yield* Process.deployed(process, note, false)
    const notes = Process.handleOf(process, d, undefined)
    yield* launch()
    const create = notes.create('n', { requestId: 'c' })
    expect(yield* Effect.flip(create)).toBeInstanceOf(Unavailable)
    let statements = 0
    let ran = 0
    const counting: Statement.Transformer = (statement) => Effect.sync(() => (statements++, statement))
    const calls: Readonly<Record<string, Effect.Effect<unknown, unknown>>> = {
      create,
      send: notes.send('n', { _tag: 'Touch' }, { requestId: 's' }),
      resume: notes.resume('n'),
      transaction: Process.transaction(process, Effect.andThen(Effect.sync(() => ran++), Effect.exit(create))),
    }
    for (const [name, call] of Object.entries(calls)) {
      const error = yield* Effect.flip(Effect.provideService(call, Statement.CurrentTransformer, counting))
      expect([name, (error as Unavailable).cause]).toEqual([name, new Replaced()])
    }
    expect({ statements, ran, jobs, owed: d.owed.size }).toEqual({ statements: 0, ran: 0, jobs: [], owed: 0 })
  })))
