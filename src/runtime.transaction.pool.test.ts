/** Transactions of `runtime.transaction` that overlap, on a pool of PostgreSQL. */
import { expect, test } from 'bun:test'
import { PgClient } from '@effect/sql-pg'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError, Statement } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { check } from './check.ts'
import { createTables } from './storage.ts'
import { server } from './storage.test_databases.ts'
import { index, noWork, program, type TypesOf } from './program.ts'
import { type Handle, launch, launchProbed, type Point, Replaced, type Runtime, Unavailable } from './runtime.ts'
import { clientOf, dropped, fixed, quietBeside, quietly, within } from './runtime.test_shared.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { charge, desk, World } from './runtime.test_desk.ts'
import { first as note } from './runtime.test_note.ts'

const onServer = test.skipIf(server === undefined)
const run = <A>(body: Effect.Effect<A, unknown, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(body).pipe(Effect.provide([clientOf('pg'), Logger.layer([])])))
const keep = 'forever' as const

// Who may act: a transaction, beside an open transaction.
onServer('two transactions that take two entities in another order end in one failure that passes, and both are applied once run again', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    for (const id of ['a', 'b']) yield* notes.create(id, { requestId: 'c' })
    const failed: Array<unknown> = []
    const both = (one: string, other: string, value: string) => {
      const once = runtime.transaction(Effect.gen(function*() {
        yield* notes.send(one, { _tag: 'Set', value }, { requestId: value })
        yield* Effect.sleep(100)
        yield* notes.send(other, { _tag: 'Set', value }, { requestId: value })
      }))
      return Effect.retry(Effect.tapError(once, (error) => Effect.sync(() => failed.push(error))), {
        while: (error) => error instanceof Unavailable,
        times: 5,
      })
    }
    yield* Effect.all([both('a', 'b', 'one'), both('b', 'a', 'two')], { concurrency: 2 })
    expect(failed).toHaveLength(1)
    expect(failed[0]).toBeInstanceOf(Unavailable)
    const a = yield* notes.read('a')
    const b = yield* notes.read('b')
    expect(a).toEqual(b)
    expect(a?.step).toBe(3)
  })), 20_000)

onServer('a read within a transaction locks nothing: another caller steps the entity before the transaction ends', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* runtime.transaction(Effect.gen(function*() {
      expect((yield* notes.read('n'))?.projection).toBe('a')
      const set = notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'b' })
      // A fiber forked with no transaction of its own is another caller.
      expect(yield* Effect.promise(() => Effect.runPromise(set))).toEqual({ _tag: 'Accepted' })
      expect((yield* notes.read('n'))?.projection).toBe('b')
    }))
  })), 20_000)

// The page of `reindex` takes `a`, and leaves `b`, which the transaction holds, to a transaction of its own.
onServer('a transaction and a reindex that take two entities in another order both end, and neither fails', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    for (const id of ['a', 'b']) yield* notes.create(id, { requestId: 'c' })
    const set = (id: string) => notes.send(id, { _tag: 'Set', value: 'one' }, { requestId: 'one' })
    const [joined, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const both = yield* Effect.forkChild(Effect.exit(runtime.transaction(
      Effect.all([set('b'), Deferred.succeed(joined, undefined), Deferred.await(go), set('a')]),
    )))
    yield* Deferred.await(joined)
    const reindex = yield* Effect.forkChild(Effect.exit(notes.reindex))
    yield* Effect.sleep(200)
    expect(reindex.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(go, undefined)
    const ends: ReadonlyArray<Exit.Exit<unknown, unknown>> = [yield* Fiber.join(reindex), yield* Fiber.join(both)]
    expect(ends[0]).toEqual(Exit.succeed({ written: 2, failed: [] }))
    expect(ends[1]!._tag).toBe('Success')
  })), 20_000)

for (const nested of [false, true]) onServer(`a transaction left open holds back no timer of another entity, nor the work of another caller${nested ? ', where it joined within another transaction' : ''}`, () =>
  run(Effect.gen(function*() {
    const acts: Array<string> = []
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: (what) => Effect.sync(() => void acts.push(what)) })
    for (const id of ['a-held', 'b-free']) yield* desks.create(id, { requestId: 'c' })
    const now = yield* DateTime.now
    const at = DateTime.add(now, { milliseconds: 300 })
    for (const id of ['a-held', 'b-free']) yield* desks.send(id, { _tag: 'AlarmSet', at }, { requestId: 'alarm' })
    const joined = yield* Deferred.make<void>()
    const open = yield* Deferred.make<void>()
    const fiber = yield* Effect.forkChild(runtime.transaction(Effect.gen(function*() {
      const mail = desks.send('a-held', { _tag: 'MailRequested' }, { requestId: 'mail' })
      yield* nested ? runtime.transaction(mail) : mail
      yield* Deferred.succeed(joined, undefined)
      yield* Deferred.await(open)
    })))
    yield* Deferred.await(joined)
    yield* Effect.sleep(600)
    expect((yield* desks.read('b-free'))?.projection.rang).toBe(1)
    // A caller waits for the entity that is held, and holds its owner in the process.
    const added = yield* Effect.forkChild(desks.send('a-held', { _tag: 'Added' }, { requestId: 'added' }))
    yield* desks.send('b-free', { _tag: 'ChargeRequested' }, { requestId: 'charge' })
    yield* Effect.sleep(200)
    expect(acts).toEqual([yield* charge('b-free', 2)])
    yield* Deferred.succeed(open, undefined)
    yield* Fiber.join(fiber)
    yield* Fiber.join(added)
    yield* runtime.settled
    expect(acts.filter((act) => act === 'mail')).toHaveLength(1)
    expect((yield* desks.read('a-held'))?.projection).toMatchObject({ rang: 1, mail: 'Sent', count: 1 })
  })), 20_000)

// The first transaction commits an operation, and the second one takes the entity before any step starts it.
onServer('settled waits for the work of a transaction that committed, though another one holds the entity since', () =>
  run(Effect.gen(function*() {
    let ran = 0
    const runtime = yield* launch()
    const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (ran++, counted))), { keep })
    yield* counters.create('c', { requestId: 'c' })
    const [joined, first, second] = [yield* Deferred.make<void>(), yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const one = yield* Effect.forkChild(runtime.transaction(Effect.gen(function*() {
      yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
      yield* Deferred.succeed(joined, undefined)
      yield* Deferred.await(first)
    })))
    yield* Deferred.await(joined)
    const other = yield* Effect.forkChild(Effect.exit(runtime.transaction(Effect.gen(function*() {
      yield* counters.send('c', { _tag: 'Touch' }, { requestId: 'touch' })
      yield* Deferred.await(second)
      return yield* Effect.fail('no')
    }))))
    yield* Effect.sleep(100)
    yield* Deferred.succeed(first, undefined)
    yield* Fiber.join(one)
    const settled = yield* Effect.forkChild(Effect.map(runtime.settled, () => ran))
    yield* Effect.sleep(200)
    expect(settled.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(second, undefined)
    yield* Fiber.join(other)
    expect(yield* Fiber.join(settled)).toBe(1)
    expect((yield* counters.inspect('c'))?.state).toEqual({ on: false, count: 1, touched: 0 })
  })), 20_000)

// A step has committed and not acted yet, and acts while the transaction that joined after it is still open.
onServer('a step that acts late takes no step that a transaction after it is owed', () =>
  run(Effect.gen(function*() {
    const acts: Array<string> = []
    const committed = yield* Deferred.make<void>()
    const act = yield* Deferred.make<void>()
    let armed = false
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (!armed || point !== 'AfterCommit') return Effect.void
        armed = false
        return Effect.andThen(Deferred.succeed(committed, undefined), Deferred.await(act))
      })
    const runtime = yield* launchProbed({ probe })
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: (what) => Effect.sync(() => void acts.push(what)) })
    yield* desks.create('d', { requestId: 'c' })
    armed = true
    const step = yield* Effect.forkChild(desks.send('d', { _tag: 'Added' }, { requestId: 'added' }))
    yield* Deferred.await(committed)
    yield* runtime.transaction(desks.send('d', { _tag: 'MailRequested' }, { requestId: 'mail' }))
    yield* Deferred.succeed(act, undefined)
    yield* Fiber.join(step)
    yield* Effect.sleep(200)
    expect(acts).toEqual(['mail'])
  })), 20_000)

// The waker reads the next timer, the transaction commits an earlier one, and then the waker sleeps.
onServer('a timer of a transaction that commits while the waker reads the next one is fired in time', () =>
  run(Effect.gen(function*() {
    const open = yield* Deferred.make<void>()
    const ended = yield* Deferred.make<void>()
    let armed = false
    const blind: Statement.Transformer = (statement, sql) =>
      Effect.gen(function*() {
        const [text, params] = statement.compile()
        if (!armed || !text.includes('ORDER BY due LIMIT 1')) return statement
        armed = false
        yield* Deferred.succeed(open, undefined)
        yield* Deferred.await(ended)
        // What the reading gives where its snapshot was taken before the commit.
        return sql.unsafe(text.replace('WHERE name = ', `WHERE id <> 'd' AND name = `), params)
      })
    const runtime = yield* launch()
    const desks = yield* runtime.deploy(desk, { keep }).pipe(
      Effect.provideService(World, { act: () => Effect.void }),
      Effect.provideService(Statement.CurrentTransformer, blind),
    )
    for (const id of ['d', 'other']) yield* desks.create(id, { requestId: 'c' })
    const at = DateTime.add(yield* DateTime.now, { milliseconds: 400 })
    yield* runtime.transaction(Effect.gen(function*() {
      yield* desks.send('d', { _tag: 'AlarmSet', at }, { requestId: 'alarm' })
      yield* Effect.sleep(20)
      armed = true
      // The step of another entity, outside the transaction, has the waker read the timers.
      const sql = yield* SqlClient.SqlClient
      yield* Effect.forkDetach(Effect.updateContext(alarmed(desks, 'other', 60_000), (held: Context.Context<never>) =>
        Context.omit(sql.transactionService)(held)))
      yield* Deferred.await(open)
    }))
    yield* Deferred.succeed(ended, undefined)
    yield* Effect.sleep(700)
    expect((yield* desks.read('d'))?.projection.rang).toBe(1)
  })), 20_000)

onServer('many joined calls and many calls of their own to a few entities at once are each applied once', () =>
  run(Effect.gen(function*() {
    const acts: Array<string> = []
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: (what) => Effect.sync(() => void acts.push(what)) })
    const ids = ['a', 'b', 'c', 'd', 'e']
    for (const id of ids) yield* desks.create(id, { requestId: 'c' })
    let rolledBack = 0
    const added = (id: string, k: number) => desks.send(id, { _tag: 'Added' }, { requestId: `k${k}` })
    yield* Effect.forEach(Array.from({ length: 300 }, (_, k) => k), (k) => {
      const [one, other] = [ids[k % 5]!, ids[(k * 3 + 1) % 5]!].sort() as [string, string]
      const all = Effect.andThen(added(one, k), one === other ? Effect.void : added(other, k))
      const call = k % 3 === 0
        ? all
        : k % 7 === 0
        ? Effect.exit(runtime.transaction(Effect.andThen(all, Effect.sync(() => rolledBack++).pipe(Effect.andThen(Effect.fail('no'))))))
        : runtime.transaction(all)
      return Effect.retry(call as Effect.Effect<unknown, unknown>, { while: (error) => error instanceof Unavailable })
    }, { concurrency: 40, discard: true })
    yield* Effect.forEach(ids, (id) => runtime.transaction(desks.send(id, { _tag: 'MailRequested' }, { requestId: 'mail' })), { concurrency: 5 })
    yield* runtime.settled
    const expected = Object.fromEntries(ids.map((id) => [id, 0]))
    for (let k = 0; k < 300; k++) {
      if (k % 3 !== 0 && k % 7 === 0) continue
      const one = ids[k % 5]!
      const other = ids[(k * 3 + 1) % 5]!
      expected[one]!++
      if (one !== other) expected[other]!++
    }
    const counts = yield* Effect.forEach(ids, (id) => Effect.map(desks.read(id), (read) => [id, read?.projection.count] as const))
    expect(Object.fromEntries(counts)).toEqual(expected)
    expect(rolledBack).toBeGreaterThan(10)
    expect(acts).toEqual(ids.map(() => 'mail'))
  })), 30_000)

/** Opens a transaction that `body` begins, and leaves it open until the effect it gives has run. */
const leftOpen = (runtime: Runtime, body: Effect.Effect<unknown, unknown>) =>
  Effect.gen(function*() {
    const [joined, end] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    // In the scope of the test, so that one that fails ends: the pool closes after it, and waits for this transaction.
    const fiber = yield* Effect.forkScoped(Effect.exit(runtime.transaction(
      Effect.andThen(body, Effect.andThen(Deferred.succeed(joined, undefined), Deferred.await(end))),
    )))
    yield* Deferred.await(joined)
    return Effect.andThen(Deferred.succeed(end, undefined), Fiber.join(fiber))
  })

// A send waits in memory for a transaction that already holds its entity. So the send begins first, with the pool empty,
// and asks for the lock of `a` once a transaction has it. It then waits longest, so the server's check ends it first.
onServer('a send that waits between two transactions in a deadlock is unavailable, stores nothing, and is applied once sent again', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    for (const id of ['a', 'b']) yield* notes.create(id, { requestId: 'c' })
    const [take, close] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const both = (one: string, other: string) =>
      Effect.gen(function*() {
        const [opened, joined] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const set = (id: string) => notes.send(id, { _tag: 'Set', value: 'joined' }, { requestId: `from ${one}` })
        const fiber = yield* Effect.forkScoped(Effect.exit(runtime.transaction(Effect.all([
          Deferred.succeed(opened, undefined),
          Deferred.await(take),
          set(one),
          Deferred.succeed(joined, undefined),
          Deferred.await(close),
          set(other),
        ]))))
        yield* Deferred.await(opened)
        return { fiber, joined }
      })
    const transactions = [yield* both('a', 'b'), yield* both('b', 'a')]
    const rest = yield* Effect.replicateEffect(leftOpen(runtime, Effect.void), fixed - transactions.length)
    const alone = notes.send('a', { _tag: 'Set', value: 'alone' }, { requestId: 'alone' })
    const between = yield* Effect.forkScoped(Effect.flip(alone))
    const pool = Option.getOrThrow(yield* Effect.serviceOption(PgClient.PgClient))
    while ((yield* pool.poolStats).pending === 0) yield* Effect.sleep(5)
    yield* Deferred.succeed(take, undefined)
    for (const { joined } of transactions) yield* Deferred.await(joined)
    for (const end of rest) yield* end
    yield* Effect.sleep(200)
    expect(between.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(close, undefined)
    const error = yield* Fiber.join(between)
    expect(error).toBeInstanceOf(Unavailable)
    expect(SqlError.isSqlError(error.cause) && error.cause.reason._tag).toBe('DeadlockError')
    const ends = yield* Effect.forEach(transactions, ({ fiber }) => Fiber.join(fiber))
    expect(ends.map(({ _tag }) => _tag).sort()).toEqual(['Failure', 'Success'])
    expect(yield* notes.read('a')).toMatchObject({ step: 2, projection: 'joined' })
    expect(yield* alone).toEqual({ _tag: 'Accepted' })
    expect(yield* notes.read('a')).toMatchObject({ step: 3, projection: 'alone' })
  })), 20_000)

const alarmed = (desks: Handle<TypesOf<typeof desk>>, id: string, millis: number) =>
  Effect.flatMap(DateTime.now, (now) =>
    desks.send(id, { _tag: 'AlarmSet', at: DateTime.add(now, { milliseconds: millis }) }, { requestId: 'alarm' }))
const rung = (desks: Handle<TypesOf<typeof desk>>, id: string) => Effect.map(desks.read(id), (read) => read?.projection.rang)

for (const ends of ['commit', 'roll back'] as const) {
  // Three callers, each a transaction that adds to its own rows and to the entity, as a hot stock takes them. The waker
  // tries the entity, finds it held each time, and leaves the timer to the step after one of them.
  onServer(`a timer of an entity fires, and its work starts, while transactions that all ${ends} hold it one after the other`, () =>
    run(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const acts: Array<string> = []
      const runtime = yield* launch()
      const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, {
        act: (what) => Effect.sync(() => void acts.push(what)),
      })
      yield* desks.create('hot', { requestId: 'c' })
      yield* alarmed(desks, 'hot', 300)
      let [busy, sent] = [true, 0]
      const callers = yield* Effect.forEach([0, 1, 2], (caller) =>
        Effect.forkChild(Effect.gen(function*() {
          while (busy) {
            yield* Effect.exit(runtime.transaction(Effect.gen(function*() {
              yield* desks.send('hot', { _tag: 'Added' }, { requestId: `a${caller}-${sent++}` })
              yield* sql`SELECT pg_sleep(0.005)`
              if (ends === 'roll back') return yield* Effect.fail('no')
            })))
          }
        })))
      yield* Effect.sleep(100)
      yield* runtime.transaction(desks.send('hot', { _tag: 'MailRequested' }, { requestId: 'mail' }))
      yield* Effect.sleep(700)
      const whileBusy = { acts: [...acts], rang: yield* rung(desks, 'hot') }
      busy = false
      yield* Effect.forEach(callers, Fiber.join)
      expect(sent).toBeGreaterThan(20)
      expect(whileBusy).toEqual({ acts: ['mail'], rang: 1 })
    })), 20_000)
}

// Who may act: the waker, beside an open transaction.
onServer('the waker asks the database for no entity that a transaction of its process holds', () =>
  run(Effect.gen(function*() {
    let tries = 0
    const counting: Statement.Transformer = (statement) =>
      Effect.sync(() => {
        if (statement.compile()[0].includes('pg_try_advisory_xact_lock')) tries++
        return statement
      })
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Effect.void }).pipe(
      Effect.provideService(Statement.CurrentTransformer, counting),
    )
    const ids = Array.from({ length: 200 }, (_, at) => `e${at}`)
    yield* Effect.forEach([...ids, 'free'], (id) => desks.create(id, { requestId: 'c' }), { concurrency: 4, discard: true })
    yield* alarmed(desks, 'e0', 300)
    const end = yield* leftOpen(runtime, Effect.forEach(ids, (id) => desks.send(id, { _tag: 'Added' }, { requestId: 'added' })))
    tries = 0
    yield* alarmed(desks, 'free', 300)
    yield* Effect.sleep(1_000)
    const seen = { tries, free: yield* rung(desks, 'free'), held: yield* rung(desks, 'e0') }
    yield* end
    yield* runtime.settled
    expect(seen).toMatchObject({ free: 1, held: 0 })
    // The timer of the other entity alone.
    expect(seen.tries).toBe(1)
    expect(yield* rung(desks, 'e0')).toBe(1)
  })), 20_000)

// The step of a caller waits for the lock and holds the owner, and the launch waits for neither.
// Who may act: a newer launch, beside an open transaction.
for (const behind of ['nothing', 'a step that waits for the transaction'] as const) {
  onServer(`a launch waits for no open transaction beside ${behind}, whose commit then fails`, () =>
    run(Effect.gen(function*() {
      const older = yield* launch()
      const notes = yield* older.deploy(note, { keep })
      for (const id of ['held', 'free']) yield* notes.create(id, { requestId: 'c' })
      const [joined, end] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const open = yield* Effect.forkChild(Effect.flip(older.transaction(Effect.gen(function*() {
        yield* notes.send('held', { _tag: 'Set', value: 'undone' }, { requestId: 's' })
        yield* Deferred.succeed(joined, undefined)
        yield* Deferred.await(end)
      }))))
      yield* Deferred.await(joined)
      const step = behind === 'nothing' ? null : yield* Effect.forkChild(Effect.exit(notes.send('held', { _tag: 'Touch' }, { requestId: 't' })))
      yield* Effect.sleep(100)
      const begun = Date.now()
      const newer = yield* launch()
      const next = yield* newer.deploy(note, { keep })
      yield* next.send('free', { _tag: 'Set', value: 'newer' }, { requestId: 'n' })
      expect(Date.now() - begun).toBeLessThan(1_000)
      yield* Deferred.succeed(end, undefined)
      const error = yield* Fiber.join(open)
      expect((error as Unavailable).cause).toBeInstanceOf(Replaced)
      if (step !== null) expect(Exit.isFailure(yield* Fiber.join(step))).toBe(true)
      expect((yield* next.read('held'))?.projection).toBe('a')
      expect((yield* next.read('free'))?.projection).toBe('newer')
    })), 20_000)
}

// The older process holds the lock of the entity, so the waker of the newer one tries the entity again at each retry.
// Who may act: a deploy, beside an open transaction.
onServer('a deploy that restarts an entity waits for the transaction of the older process that holds it, which stores nothing', () =>
  run(Effect.gen(function*() {
    const acts: Array<string> = []
    const older = yield* launch()
    const before = yield* Effect.provideService(older.deploy(desk, { keep }), World, { act: () => Effect.never })
    yield* before.create('d', { requestId: 'c' })
    yield* before.send('d', { _tag: 'ChargeRequested' }, { requestId: 'charge' })
    const end = yield* leftOpen(older, before.send('d', { _tag: 'Added' }, { requestId: 'added' }))
    const newer = yield* launch({ retry: { millis: 1_000 } })
    const begun = Date.now()
    const deploying = yield* Effect.forkChild(Effect.provideService(newer.deploy(desk, { keep }), World, {
      act: (what) => Effect.sync(() => void acts.push(what)),
    }))
    yield* Effect.sleep(300)
    expect(deploying.pollUnsafe()).toBeUndefined()
    expect(acts).toEqual([])
    expect(Exit.isFailure(yield* end)).toBe(true)
    const after = yield* Fiber.join(deploying)
    // The first try found the entity held, and the next one comes after the launch's `retry`.
    expect(Date.now() - begun).toBeGreaterThan(900)
    yield* newer.settled
    expect(acts).toEqual([yield* charge('d', 1)])
    expect((yield* after.read('d'))?.projection).toMatchObject({ charge: 'Charged', count: 0 })
  })), 20_000)

// Who may act: the sweep, beside an open transaction.
onServer('a sweep waits for no open transaction, and deletes the replies of the entity that it holds', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch({ sweep: 'none' })
    const notes = yield* runtime.deploy(note, { keep: { millis: 1 } })
    yield* notes.create('n', { requestId: 'c' })
    yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'past' })
    yield* Effect.sleep(50)
    const end = yield* leftOpen(runtime, notes.send('n', { _tag: 'Set', value: 'c' }, { requestId: 'joined' }))
    const deleted = yield* Effect.timeoutOption(notes.sweep, 1_000)
    expect(Option.getOrUndefined(deleted)).toBe(1)
    expect(Exit.isSuccess(yield* end)).toBe(true)
    expect((yield* notes.read('n'))?.projection).toBe('c')
  })), 20_000)

// The end of the transaction has read the launch's number, and its `COMMIT` takes a second, by a trigger that is deferred.
// A launch that waited for no such end would deploy beside it, and read what it is about to change.
onServer('a launch waits for a transaction that is about to commit, and reads what it stored', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const older = yield* launch()
    const notes = yield* older.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* sql`CREATE TABLE slow (id TEXT)`
    yield* sql.unsafe(`CREATE FUNCTION slowly() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN PERFORM pg_sleep(1); RETURN NULL; END $$`)
    yield* sql.unsafe(`CREATE CONSTRAINT TRIGGER slowly AFTER INSERT ON slow DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION slowly()`)
    const ending = yield* Effect.forkChild(Effect.exit(older.transaction(Effect.andThen(
      sql`INSERT INTO slow VALUES ('x')`,
      notes.send('n', { _tag: 'Set', value: 'late' }, { requestId: 's' }),
    ))))
    yield* Effect.sleep(300)
    expect(ending.pollUnsafe()).toBeUndefined()
    const newer = yield* (yield* launch()).deploy(note, { keep })
    expect((yield* newer.read('n'))?.projection).toBe('late')
    expect(Exit.isSuccess(yield* Fiber.join(ending))).toBe(true)
  })), 20_000)

/** Takes the lock of the entity `id` of `name` as another process does, and gives what lets it go. */
const lockedBeside = (name: string, id: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const [locked, end] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const other = yield* Effect.forkScoped(Effect.exit(sql.withTransaction(Effect.gen(function*() {
      yield* sql`SELECT pg_advisory_xact_lock('effecttea_launch'::regclass::oid::int # hashtext(${name}), hashtext(${id}))`
      yield* Deferred.succeed(locked, undefined)
      yield* Deferred.await(end)
    }))))
    yield* Deferred.await(locked)
    return Effect.andThen(Deferred.succeed(end, undefined), Fiber.join(other))
  })

onServer('a call that steps is refused at once in a process that a newer launch replaced, though a transaction holds its entity', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const end = yield* leftOpen(runtime, notes.send('n', { _tag: 'Touch' }, { requestId: 't' }))
    yield* launch()
    // The older process learns of the newer launch by a write.
    expect(yield* Effect.flip(notes.sweep)).toBeInstanceOf(Unavailable)
    const calls: ReadonlyArray<Effect.Effect<unknown, Unavailable>> = [
      notes.create('n', { requestId: 'd' }),
      notes.send('n', { _tag: 'Touch' }, { requestId: 's' }),
      notes.resume('n'),
    ]
    const told = yield* Effect.forEach(calls, (call) => Effect.timeoutOption(Effect.flip(call), 500), { concurrency: 'unbounded' })
    // The transaction ends before the check, since the client closes once it holds none.
    yield* end
    expect(told.map((one) => Option.getOrUndefined(one) instanceof Unavailable)).toEqual(calls.map(() => true))
  })), 20_000)

// `reindex` waits for the entity as a step does, before it shares the launch's lock.
for (const by of ['a transaction', 'another process'] as const) {
  onServer(`a launch waits for no reindex that waits for an entity that ${by} holds, and replaces it`, () =>
    run(Effect.gen(function*() {
      const older = yield* launch()
      const notes = yield* older.deploy(note, { keep })
      yield* notes.create('held', { requestId: 'c' })
      const end = yield* by === 'a transaction'
        ? leftOpen(older, notes.send('held', { _tag: 'Set', value: 'b' }, { requestId: 's' }))
        : lockedBeside('Note', 'held')
      const reindex = yield* Effect.forkChild(Effect.exit(notes.reindex))
      yield* Effect.sleep(200)
      expect(reindex.pollUnsafe()).toBeUndefined()
      const newer = yield* Effect.timeout(launch(), 5_000)
      expect(Exit.isSuccess(yield* end)).toBe(by === 'another process')
      const exit = yield* Fiber.join(reindex)
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(Unavailable)
      expect((yield* (yield* newer.deploy(note, { keep })).read('held'))?.projection).toBe('a')
    })), 20_000)
}

// The deploy shares the launch's lock and waits for the table, and the launch waits for the deploy. An end that waited
// for the share behind the launch closed a ring, which the server broke after `deadlock_timeout`.
onServer('a launch behind a deploy that waits for a transaction to make an index ends, and the transaction is unavailable', () =>
  run(Effect.gen(function*() {
    const older = yield* launch()
    const notes = yield* older.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const end = yield* leftOpen(older, notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' }))
    const deploying = yield* Effect.forkChild(Effect.exit(older.deploy(ranked, { keep })))
    yield* Effect.sleep(200)
    const launching = yield* Effect.forkChild(launch())
    yield* Effect.sleep(200)
    expect([deploying.pollUnsafe(), launching.pollUnsafe()]).toEqual([undefined, undefined])
    const exit = yield* end
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(Unavailable)
    const newer = yield* Fiber.join(launching)
    yield* Fiber.join(deploying)
    expect((yield* (yield* newer.deploy(note, { keep })).read('n'))?.projection).toBe('a')
  })), 20_000)

onServer('a createTables that makes an index waits for an open transaction', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const end = yield* leftOpen(runtime, notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' }))
    // A `createTables` that makes no index waits for no transaction.
    yield* Effect.timeout(createTables([]), 3_000)
    const making = yield* Effect.forkChild(createTables([ranked]))
    yield* Effect.sleep(200)
    expect(making.pollUnsafe()).toBeUndefined()
    expect(Exit.isSuccess(yield* end)).toBe(true)
    yield* Fiber.join(making)
    expect((yield* notes.read('n'))?.projection).toBe('b')
  })), 20_000)

onServer('a reindex writes an entity that another process holds once it is let go, from the state that the other stored', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    for (const id of ['a', 'held', 'z']) yield* notes.create(id, { requestId: 'c' })
    const end = yield* lockedBeside('Note', 'held')
    const reindex = yield* Effect.forkChild(notes.reindex)
    yield* Effect.sleep(200)
    expect(reindex.pollUnsafe()).toBeUndefined()
    yield* sql`UPDATE effecttea_entities SET state = ${JSON.stringify({ last: 'b', touched: 0 })} WHERE id = 'held'`
    yield* end
    expect(yield* Fiber.join(reindex)).toEqual({ written: 3, failed: [] })
    expect((yield* Effect.forEach(['a', 'held', 'z'], notes.read)).map((read) => read?.projection)).toEqual(['a', 'b', 'a'])
  })), 20_000)

// Each waits in memory, as a step does. In the database each would keep a connection, and the pool has no more.
onServer('as many reindexes as the pool has connections, which wait for a transaction, hold back no caller', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    for (const id of ['free', 'held']) yield* notes.create(id, { requestId: 'c' })
    const end = yield* leftOpen(runtime, notes.send('held', { _tag: 'Touch' }, { requestId: '1' }))
    const reindexes = yield* Effect.forEach(Array.from({ length: fixed }), () => Effect.forkChild(notes.reindex))
    yield* Effect.sleep(200)
    const sent = yield* Effect.timeoutOption(notes.send('free', { _tag: 'Touch' }, { requestId: '1' }), 1_000)
    yield* end
    expect(Option.isSome(sent)).toBe(true)
    for (const reindex of reindexes) expect(yield* Fiber.join(reindex)).toEqual({ written: 2, failed: [] })
  })), 20_000)

// A page reads the entities it has taken by a statement after the one that takes them. A step lands before that one.
onServer('a reindex writes a row from the state that a step left before the page took the entity', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const set = notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })
    let tries = 0
    const stepping: Statement.Transformer = (statement) =>
      statement.compile()[0].includes('SELECT id, pg_try_advisory_xact_lock')
        ? Effect.as(Effect.promise(() => (tries++, Effect.runPromise(set))), statement)
        : Effect.succeed(statement)
    const reindexed = yield* Effect.provideService(notes.reindex, Statement.CurrentTransformer, stepping)
    expect([reindexed.written, tries]).toEqual([1, 1])
    expect((yield* notes.read('n'))?.projection).toBe('b')
  })), 20_000)

for (const how of ['its own', 'of a fiber it left'] as const) {
  onServer(`a transaction that its caller times out ends in time, though a call ${how} waits for a lock`, () =>
    run(Effect.gen(function*() {
      const runtime = yield* launch()
      const notes = yield* runtime.deploy(note, { keep })
      yield* notes.create('x', { requestId: 'c' })
      const end = yield* leftOpen(runtime, notes.send('x', { _tag: 'Touch' }, { requestId: '1' }))
      const call = notes.send('x', { _tag: 'Touch' }, { requestId: '2' })
      const body = how === 'its own' ? call : Effect.andThen(Effect.forkDetach(Effect.exit(call)), Effect.never)
      const begun = Date.now()
      expect(Option.isNone(yield* Effect.timeoutOption(runtime.transaction<unknown, unknown, never>(body), 200))).toBe(true)
      expect(Date.now() - begun).toBeLessThan(600)
      yield* end
      yield* runtime.settled
      expect((yield* notes.inspect('x'))?.state.touched).toBe(1)
    })), 20_000)
}

onServer('a transaction that has committed is given before another one that holds its entity since has ended', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const [joined, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const one = yield* Effect.forkChild(runtime.transaction(Effect.gen(function*() {
      yield* notes.send('n', { _tag: 'Set', value: 'one' }, { requestId: 'one' })
      yield* Deferred.succeed(joined, undefined)
      yield* Deferred.await(go)
    })))
    yield* Deferred.await(joined)
    const opening = yield* Effect.forkChild(leftOpen(runtime, notes.send('n', { _tag: 'Set', value: 'two' }, { requestId: 'two' })))
    yield* Effect.sleep(100)
    yield* Deferred.succeed(go, undefined)
    const end = yield* Fiber.join(opening)
    yield* Fiber.join(one)
    expect((yield* notes.read('n'))?.projection).toBe('one')
    yield* end
    expect((yield* notes.read('n'))?.projection).toBe('two')
  })), 20_000)

// The step of a caller holds the owner of the entity, and waits for the lock that the transaction holds.
onServer('a step that waits for a transaction holds back no timer of another entity, though a timer of its own is due', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Effect.void })
    for (const id of ['held', 'free']) yield* desks.create(id, { requestId: 'c' })
    yield* alarmed(desks, 'held', 200)
    yield* alarmed(desks, 'free', 350)
    const end = yield* leftOpen(runtime, desks.send('held', { _tag: 'Added' }, { requestId: 'one' }))
    const step = yield* Effect.forkChild(desks.send('held', { _tag: 'Added' }, { requestId: 'two' }))
    yield* Effect.sleep(700)
    const seen = [yield* rung(desks, 'held'), yield* rung(desks, 'free')]
    yield* end
    yield* Fiber.join(step)
    expect(seen).toEqual([0, 1])
    yield* runtime.settled
    expect((yield* desks.read('held'))?.projection).toMatchObject({ rang: 1, count: 2 })
  })), 20_000)

onServer('a step that met what a transaction left does all of it, and none follows it', () =>
  run(Effect.gen(function*() {
    let steps = 0
    const acts: Array<string> = []
    const probe = (point: Point) => Effect.sync(() => void (point === 'BeforeCommit' && steps++))
    const runtime = yield* launchProbed({ probe })
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: (what) => Effect.sync(() => void acts.push(what)) })
    yield* desks.create('d', { requestId: 'c' })
    const end = yield* leftOpen(runtime, desks.send('d', { _tag: 'ChargeRequested' }, { requestId: 'charge' }))
    const step = yield* Effect.forkChild(desks.send('d', { _tag: 'Added' }, { requestId: 'added' }))
    yield* Effect.sleep(100)
    steps = 0
    yield* end
    yield* Fiber.join(step)
    yield* runtime.settled
    expect(acts).toHaveLength(1)
    // The caller's step, and the one of the charge's end.
    expect(steps).toBe(2)
  })), 20_000)

// A process that a newer launch replaced, or one whose connection dropped, may hold an entity for long.
for (const waits of [false, true]) onServer(`an entity that another process holds holds back no timer of another entity, ${waits ? 'nor does a caller that waits for it' : 'and is tried at each retry'}`, () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    let tries = 0
    const counting: Statement.Transformer = (statement) =>
      Effect.sync(() => {
        if (statement.compile()[0].includes('pg_try_advisory_xact_lock')) tries++
        return statement
      })
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Effect.void }).pipe(
      Effect.provideService(Statement.CurrentTransformer, counting),
    )
    for (const id of ['held', 'free']) yield* desks.create(id, { requestId: 'c' })
    // Late enough that a loaded host locks the entity before.
    yield* alarmed(desks, 'held', 600)
    yield* alarmed(desks, 'free', 800)
    const [locked, end] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const other = yield* Effect.forkScoped(sql.withTransaction(Effect.gen(function*() {
      yield* sql`SELECT pg_advisory_xact_lock('effecttea_launch'::regclass::oid::int # hashtext('Desk'), hashtext('held'))`
      yield* Deferred.succeed(locked, undefined)
      yield* Deferred.await(end)
    })))
    yield* Deferred.await(locked)
    const caller = waits ? yield* Effect.forkChild(desks.send('held', { _tag: 'Added' }, { requestId: 'added' })) : null
    const begun = Date.now()
    while ((yield* rung(desks, 'free')) !== 1 && Date.now() - begun < 10_000) yield* Effect.sleep(20)
    yield* Effect.sleep(300)
    expect([yield* rung(desks, 'held'), yield* rung(desks, 'free')]).toEqual([0, 1])
    // One for each retry of 50 ms, and the free one. The step of a caller owns the entity, and does what is owed.
    if (waits) expect(tries).toBe(1)
    else expect(tries).toBeGreaterThan(3)
    expect(tries).toBeLessThan((Date.now() - begun) / 50 + 10)
    yield* Deferred.succeed(end, undefined)
    yield* Fiber.join(other)
    if (caller !== null) yield* Fiber.join(caller)
    yield* runtime.settled
    expect(yield* rung(desks, 'held')).toBe(1)
  })), 20_000)

// Each caller waits in memory. In the database each would keep a connection, and the pool has no more.
// Who may act: a caller, beside an open transaction.
onServer('callers that wait for as many held entities as the pool has connections hold back no other entity', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Effect.void })
    const held = Array.from({ length: fixed }, (_, at) => `held-${at}`)
    for (const id of [...held, 'free']) yield* desks.create(id, { requestId: 'c' })
    yield* alarmed(desks, 'free', 200)
    const end = yield* leftOpen(runtime, Effect.forEach(held, (id) => desks.send(id, { _tag: 'Added' }, { requestId: 'one' })))
    const callers = yield* Effect.forEach(held, (id) => Effect.forkChild(desks.send(id, { _tag: 'Added' }, { requestId: 'two' })))
    yield* Effect.sleep(400)
    const sent = yield* Effect.timeoutOption(desks.send('free', { _tag: 'Added' }, { requestId: 'one' }), 1_000)
    expect(Option.isSome(sent)).toBe(true)
    expect((yield* desks.read('free'))?.projection).toMatchObject({ rang: 1, count: 1 })
    // One of them gives up, and has stored nothing.
    yield* Fiber.interrupt(callers[0]!)
    yield* end
    yield* Effect.forEach(callers.slice(1), Fiber.join)
    expect((yield* Effect.forEach(held, desks.read)).map((read) => read?.projection.count)).toEqual([1, 2, 2, 2])
  })), 20_000)

// The mail ends while the transaction holds its entity, and the step of its end waits in memory, where it is given up.
// Who may act: an operation's fiber, beside an open transaction.
// Who may act: the closing of the scope, beside an open transaction.
onServer('the closing of the runtime waits for no transaction left open, and fires no timer that one held back', () =>
  run(Effect.gen(function*() {
    const acts: Array<string> = []
    const release = yield* Deferred.make<void>()
    const world = { act: (what: string) => Effect.andThen(Effect.sync(() => acts.push(what)), Deferred.await(release)) }
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ drain: { millis: 300 } }), Scope.Scope, scope)
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, world)
    yield* desks.create('d', { requestId: 'c' })
    yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'mail' })
    yield* alarmed(desks, 'd', 400)
    const end = yield* leftOpen(runtime, desks.send('d', { _tag: 'Added' }, { requestId: 'one' }))
    yield* Deferred.succeed(release, undefined)
    yield* Effect.sleep(500)
    const caller = yield* Effect.forkChild(Effect.exit(desks.send('d', { _tag: 'Added' }, { requestId: 'two' })))
    const begun = Date.now()
    yield* Scope.close(scope, Exit.void)
    expect(Date.now() - begun).toBeLessThan(1_000)
    expect(Exit.isSuccess(yield* end)).toBe(true)
    expect(Exit.isFailure(yield* Fiber.join(caller))).toBe(true)
    expect((yield* desks.read('d'))?.projection).toMatchObject({ rang: 0, count: 1, mail: 'Sending' })
    const next = yield* launch()
    const later = yield* Effect.provideService(next.deploy(desk, { keep }), World, world)
    yield* next.settled
    expect((yield* later.read('d'))?.projection).toMatchObject({ rang: 1, count: 1, mail: 'Unsure' })
    expect(acts).toEqual(['mail'])
  })), 20_000)

/** A program that declares an index. */
const ranked = program({ state: Schema.Struct({ rank: Schema.Int }), flags: Schema.Null, inbound: Schema.Never, projection: Schema.Int })({
  name: 'Ranked',
  keys: [],
  init: () => ({ rank: 0 }),
  update: () => (state) => state,
  work: () => noWork,
  operations: {},
  project: ({ rank }) => rank,
  indexes: { rank: index.number((rank) => rank) },
})

/** What a step of the entity `d` may wait for in the database, each held until the effect it gives has run. */
const holds: Readonly<Record<
  string,
  (runtime: Runtime, desks: Handle<TypesOf<typeof desk>>) => Effect.Effect<Effect.Effect<unknown>, unknown, SqlClient.SqlClient | Scope.Scope>
>> = {
  'a connection of the pool': (runtime, desks) =>
    Effect.map(
      Effect.forEach(Array.from({ length: fixed }, (_, at) => `e${at}`), (id) =>
        leftOpen(runtime, desks.create(id, { requestId: 'c' }))),
      (ends) => Effect.all(ends),
    ),
  'the lock of its entity, which another process holds': () => lockedBeside('Desk', 'd'),
  // The transaction has written to the table of the read model, and the deploy waits for it to make its index.
  'the table that a deploy waits to index': (runtime, desks) =>
    Effect.gen(function*() {
      const end = yield* leftOpen(runtime, desks.create('z', { requestId: 'c' }))
      const deploying = yield* Effect.forkScoped(Effect.exit(runtime.deploy(ranked, { keep })))
      yield* Effect.sleep(200)
      expect(deploying.pollUnsafe()).toBeUndefined()
      return Effect.andThen(end, Fiber.join(deploying))
    }),
}

// The mail has ended, and the step of its end waits in the database, as the step of a caller did.
// Who may act: an operation's fiber, beside an open transaction.
// Who may act: the closing of the scope, beside an open transaction.
for (const [held, hold] of Object.entries(holds)) {
  onServer(`a closing waits for no step that waits for ${held}, and neither does a caller that gives up`, () =>
    run(Effect.gen(function*() {
      const release = yield* Deferred.make<void>()
      const scope = yield* Scope.make()
      const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
      const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Deferred.await(release) })
      yield* desks.create('d', { requestId: 'c' })
      yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'mail' })
      const end = yield* hold(runtime, desks)
      const begun = Date.now()
      const sent = yield* Effect.timeoutOption(desks.send('d', { _tag: 'Added' }, { requestId: 'added' }), 200)
      yield* Deferred.succeed(release, undefined)
      yield* Effect.sleep(200)
      const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
      const closed = yield* within(1_000, Effect.as(Fiber.join(closing), true))
      const took = Date.now() - begun
      yield* end
      yield* Fiber.join(closing)
      expect([Option.isNone(sent), closed]).toEqual([true, true])
      expect(took).toBeLessThan(1_500)
      expect((yield* desks.read('d'))?.projection).toMatchObject({ count: 0, mail: 'Sending' })
    })), 20_000)
}

for (const how of ['a call', 'a statement of the body'] as const) {
  onServer(`a transaction whose connection the server ends under ${how} fails, and does not die`, () =>
    run(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const runtime = yield* launch()
      const notes = yield* runtime.deploy(note, { keep })
      yield* notes.create('n', { requestId: 'c' })
      const error = yield* Effect.flip(runtime.transaction(Effect.gen(function*() {
        yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's1' })
        const [{ pid }] = (yield* sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`) as [{ pid: number }]
        yield* Effect.updateContext(sql`SELECT pg_terminate_backend(${pid})`, (held: Context.Context<never>) =>
          Context.omit(sql.transactionService)(held))
        yield* Effect.sleep(100)
        yield* how === 'a call' ? notes.send('n', { _tag: 'Set', value: 'c' }, { requestId: 's2' }) : Effect.asVoid(sql`SELECT 1`)
      })))
      if (how === 'a call') expect(error).toBeInstanceOf(Unavailable)
      expect((yield* notes.read('n'))?.projection).toBe('a')
    })), 20_000)
}

// The timers stop first, and the drain waits for the mail. The transaction ends meanwhile, and leaves a step owed that
// would fire the timer.
// Who may act: a transaction, in the drain.
onServer('a timer that a transaction held back is left to the next process where the runtime closes meanwhile', () =>
  run(quietly(Effect.gen(function*() {
    const release = yield* Deferred.make<void>()
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ drain: { millis: 5_000 } }), Scope.Scope, scope)
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Deferred.await(release) })
    for (const id of ['d', 'mails']) yield* desks.create(id, { requestId: 'c' })
    yield* desks.send('mails', { _tag: 'MailRequested' }, { requestId: 'mail' })
    yield* alarmed(desks, 'd', 400)
    const end = yield* leftOpen(runtime, desks.send('d', { _tag: 'Added' }, { requestId: 'one' }))
    yield* Effect.sleep(500)
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* quietBeside(1)
    yield* end
    expect(yield* desks.send('d', { _tag: 'Added' }, { requestId: 'two' })).toEqual({ _tag: 'Accepted' })
    expect((yield* desks.read('d'))?.projection).toMatchObject({ rang: 0, count: 2 })
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(closing)
    const next = yield* launch()
    const later = yield* Effect.provideService(next.deploy(desk, { keep }), World, { act: () => Effect.void })
    yield* next.settled
    expect((yield* later.read('d'))?.projection.rang).toBe(1)
  }))), 20_000)

// The reading holds what the process holds of the entity from before the transaction until after the timer.
onServer('a timer of an entity fires after a transaction that joined it, while a reading of the entity waits', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Effect.void })
    yield* desks.create('d', { requestId: 'c' })
    const reading = yield* Effect.forkChild(desks.readAfter('d', 9))
    yield* runtime.transaction(alarmed(desks, 'd', 100))
    yield* Effect.sleep(300)
    expect(yield* rung(desks, 'd')).toBe(1)
    yield* Fiber.interrupt(reading)
  })), 20_000)

// More of them than the steps owed that one round takes. The clock is the test's, so that no timer is due before the
// transaction holds every entity.
onServer('the waker sleeps while a transaction holds many entities whose timers are due', () =>
  run(quietly(Effect.gen(function*() {
    let readings = 0
    const awake = yield* Deferred.make<void>()
    const counting: Statement.Transformer = (statement) =>
      Effect.suspend(() => {
        if (!statement.compile()[0].includes('WITH timer AS')) return Effect.succeed(statement)
        return Effect.as(++readings > 30 ? Deferred.succeed(awake, undefined) : Effect.void, statement)
      })
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Effect.void }).pipe(
      Effect.provideService(Statement.CurrentTransformer, counting),
    )
    const ids = Array.from({ length: 40 }, (_, at) => `e${at}`)
    for (const id of ids) yield* desks.create(id, { requestId: 'c' })
    for (const id of ids) yield* alarmed(desks, id, 1_000)
    const end = yield* leftOpen(runtime, Effect.forEach(ids, (id) => desks.send(id, { _tag: 'Added' }, { requestId: 'added' })))
    yield* quietBeside(1)
    readings = 0
    // A waker that never sleeps is never quiet, so its readings end the wait.
    const asleep = Effect.race(quietBeside(1), Deferred.await(awake))
    yield* TestClock.adjust(1_000)
    yield* asleep
    for (let retry = 0; retry < 5; retry++) {
      yield* TestClock.adjust(50)
      yield* asleep
    }
    // One reading as the timers are due, and one for each retry of 50 ms.
    expect(readings).toBe(6)
    yield* end
    yield* runtime.settled
    expect((yield* Effect.forEach(ids, (id) => rung(desks, id))).every((rang) => rang === 1)).toBe(true)
  })).pipe(Effect.provide(TestClock.layer()))), 20_000)

// The server commits after the connection was lost. The waker has read the timers before that, and the step owed is taken
// before the waker sleeps.
onServer('a timer of a transaction that commits after its commit was given as failed is fired in time', () =>
  run(Effect.gen(function*() {
    const real = yield* SqlClient.SqlClient
    const [land, read, ended] = [yield* Deferred.make<void>(), yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    let [late, armed] = [false, false]
    const withTransaction = <R, E, A>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | SqlError.SqlError, R> =>
      Effect.suspend(() => {
        if (!late) return real.withTransaction(effect)
        late = false
        return Effect.gen(function*() {
          const done = yield* Deferred.make<void>()
          yield* Effect.forkDetach(real.withTransaction(
            Effect.andThen(effect, Effect.andThen(Deferred.succeed(done, undefined), Deferred.await(land))),
          ))
          yield* Deferred.await(done)
          return yield* Effect.fail(dropped())
        })
      })
    const sql: SqlClient.SqlClient = Object.assign((...args: Parameters<typeof real>) => real(...args), real, { withTransaction })
    const blind: Statement.Transformer = (statement) =>
      Effect.gen(function*() {
        const [text, params] = statement.compile()
        if (!armed || !text.includes('ORDER BY due LIMIT 1')) return statement
        armed = false
        yield* Deferred.succeed(read, undefined)
        yield* Deferred.await(ended)
        // What the reading gives where its snapshot was taken before the commit.
        return real.unsafe(text.replace('WHERE name = ', `WHERE id <> 'd' AND name = `), params)
      })
    const runtime = yield* Effect.provideService(launch(), SqlClient.SqlClient, sql)
    const desks = yield* runtime.deploy(desk, { keep }).pipe(
      Effect.provideService(World, { act: () => Effect.void }),
      Effect.provideService(Statement.CurrentTransformer, blind),
    )
    yield* desks.create('d', { requestId: 'c' })
    late = true
    const exit = yield* Effect.exit(runtime.transaction(alarmed(desks, 'd', 400)))
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(Unavailable)
    armed = true
    yield* Deferred.await(read)
    yield* Deferred.succeed(land, undefined)
    // It takes the owner after the step owed, which has then acted.
    yield* desks.send('d', { _tag: 'Added' }, { requestId: 'after' })
    yield* Deferred.succeed(ended, undefined)
    yield* Effect.sleep(700)
    expect(yield* rung(desks, 'd')).toBe(1)
  })), 20_000)

/**
 * One transaction joins `a` and `b`, and commits. Another one that waited for `a` meanwhile then holds it, and nothing
 * holds `b`. It gives what is done of what the first one left, one second later: the mail, the alarm and a reading.
 */
const besideAnother = (what: 'operation' | 'timer', read: 'a' | 'b') =>
  Effect.gen(function*() {
    const acts: Array<string> = []
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: (did) => Effect.sync(() => void acts.push(did)) })
    for (const id of ['a', 'b']) yield* desks.create(id, { requestId: 'c' })
    const reading = yield* Effect.forkScoped(desks.readAfter(read, (yield* desks.read(read))!.step))
    const end = yield* leftOpen(runtime, Effect.andThen(
      desks.send('a', { _tag: 'Added' }, { requestId: 'one' }),
      what === 'timer' ? alarmed(desks, 'b', 400) : desks.send('b', { _tag: 'MailRequested' }, { requestId: 'one' }),
    ))
    const opening = yield* Effect.forkScoped(leftOpen(runtime, desks.send('a', { _tag: 'Added' }, { requestId: 'two' })))
    yield* Effect.sleep(100)
    yield* end
    const other = yield* Fiber.join(opening)
    yield* Effect.sleep(1_000)
    const done = { acts: [...acts], rang: yield* rung(desks, 'b'), read: reading.pollUnsafe() !== undefined }
    yield* other
    yield* runtime.settled
    return done
  })

onServer('an operation that a transaction stored starts, though another transaction holds another entity of the first', () =>
  run(Effect.map(besideAnother('operation', 'b'), ({ acts }) => expect(acts).toEqual(['mail']))), 20_000)

onServer('a timer that a transaction armed fires, though another transaction holds another entity of the first', () =>
  run(Effect.map(besideAnother('timer', 'b'), ({ rang }) => expect(rang).toBe(1))), 20_000)

onServer('a reading ends once a transaction has committed, though another transaction holds another entity of the first', () =>
  run(Effect.map(besideAnother('operation', 'b'), ({ read }) => expect(read).toBe(true))), 20_000)

onServer('a reading ends once a transaction has committed, though another transaction holds its entity since', () =>
  run(Effect.map(besideAnother('operation', 'a'), ({ read }) => expect(read).toBe(true))), 20_000)

// The transaction joins no call, and its snapshot is older than the newer launch.
onServer('a transaction that its caller set at REPEATABLE READ, and that a newer launch replaced, stores no row', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE reports (id TEXT PRIMARY KEY)`
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    const end = yield* leftOpen(runtime, Effect.andThen(
      sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`,
      Effect.andThen(notes.query({ limit: 10 }), sql`INSERT INTO reports (id) VALUES ('r')`),
    ))
    yield* launch()
    expect(Exit.isFailure(yield* end)).toBe(true)
    expect(yield* sql`SELECT id FROM reports`).toEqual([])
  })), 20_000)

// A page that waited for `x` would hold `a`, whose timer would fire once the transaction ends.
onServer('a transaction left open beside a reindex holds back no timer of an entity that neither holds', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Effect.void })
    for (const id of ['a', 'x']) yield* desks.create(id, { requestId: 'c' })
    yield* alarmed(desks, 'a', 400)
    const end = yield* leftOpen(runtime, desks.send('x', { _tag: 'Added' }, { requestId: 'one' }))
    const reindex = yield* Effect.forkScoped(desks.reindex)
    yield* Effect.sleep(200)
    expect(reindex.pollUnsafe()).toBeUndefined()
    // Created since, so that no page holds it.
    yield* desks.create('free', { requestId: 'c' })
    yield* alarmed(desks, 'free', 500)
    yield* Effect.sleep(1_500)
    const rang = [yield* rung(desks, 'a'), yield* rung(desks, 'free')]
    yield* end
    yield* Fiber.join(reindex)
    expect(rang).toEqual([1, 1])
  })), 20_000)

// The page has taken its entities, and is held back before it writes one.
// Who may act: the waker, beside an open transaction.
onServer('a timer of an entity that a page of a reindex holds as it comes due fires at a retry after the page', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch({ retry: { millis: 2_000 } })
    const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Effect.void })
    yield* desks.create('d', { requestId: 'c' })
    // Late enough that, on a loaded host, the page takes the entity before the timer is due.
    yield* alarmed(desks, 'd', 600)
    const [taken, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const holding: Statement.Transformer = (statement) =>
      statement.compile()[0].includes('INSERT INTO effecttea_projections')
        ? Effect.as(Effect.andThen(Deferred.succeed(taken, undefined), Deferred.await(go)), statement)
        : Effect.succeed(statement)
    const reindex = yield* Effect.forkScoped(Effect.provideService(desks.reindex, Statement.CurrentTransformer, holding))
    yield* Deferred.await(taken)
    yield* Effect.sleep(900)
    expect(yield* rung(desks, 'd')).toBe(0)
    yield* Deferred.succeed(go, undefined)
    expect(yield* Fiber.join(reindex)).toEqual({ written: 1, failed: [] })
    // The waker found the entity held as the timer came due, and tries the entity again a whole retry later.
    yield* Effect.sleep(200)
    expect(yield* rung(desks, 'd')).toBe(0)
    const begun = Date.now()
    while ((yield* rung(desks, 'd')) !== 1 && Date.now() - begun < 10_000) yield* Effect.sleep(20)
    expect(yield* rung(desks, 'd')).toBe(1)
  })), 20_000)

// The guide teaches it for a rule over several rows: a lock first, and then the count.
onServer('of two transactions that send to one entity and then count by a query, the second counts what the first wrote', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('lock', { requestId: 'c' })
    const signing = (id: string, then: Effect.Effect<unknown>) =>
      runtime.transaction(Effect.gen(function*() {
        yield* notes.send('lock', { _tag: 'Touch' }, { requestId: id })
        const counted = (yield* notes.query({ limit: 10 })).length
        if (counted < 2) yield* notes.create(id, { requestId: 'c' })
        yield* then
        return counted
      }))
    const [wrote, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const one = yield* Effect.forkScoped(signing('one', Effect.andThen(Deferred.succeed(wrote, undefined), Deferred.await(go))))
    yield* Deferred.await(wrote)
    const two = yield* Effect.forkScoped(signing('two', Effect.void))
    yield* Effect.sleep(200)
    expect(two.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(go, undefined)
    expect([yield* Fiber.join(one), yield* Fiber.join(two)]).toEqual([1, 2])
    expect((yield* notes.query({ limit: 10 })).map(({ id }) => id)).toEqual(['lock', 'one'])
  })), 20_000)

onServer('a check ends beside an open transaction, and a send ends beside a check', () =>
  run(Effect.gen(function*() {
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const end = yield* leftOpen(runtime, notes.send('n', { _tag: 'Touch' }, { requestId: 'open' }))
    const whole = { checked: 1, failing: 0, failed: [] }
    expect((yield* Effect.timeout(check(note, { limit: 1 }), 3_000)).active).toEqual(whole)
    expect(Exit.isSuccess(yield* end)).toBe(true)
    // Before each statement of the check, a caller outside any transaction sends. Two of these sends fall within the
    // snapshot that the check reads the entity from.
    let sent = 0
    const stepping: Statement.Transformer = (statement) =>
      Effect.as(
        Effect.promise(() => Effect.runPromise(Effect.timeout(notes.send('n', { _tag: 'Touch' }, { requestId: `t${sent++}` }), 3_000))),
        statement,
      )
    const checked = yield* Effect.provideService(check(note, { limit: 1 }), Statement.CurrentTransformer, stepping)
    expect(checked.active).toEqual(whole)
    expect(sent).toBeGreaterThan(3)
    expect((yield* notes.inspect('n'))?.state.touched).toBe(sent + 1)
  })), 20_000)

// An end that shared the launch's lock within the savepoint that the fiber has open would lose the lock by its rollback.
// The `COMMIT` takes 600 ms, by a trigger that is deferred.
onServer('a launch waits for a transaction that is about to commit, though a fiber that its body left rolls back a savepoint', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE slow (id TEXT)`
    yield* sql.unsafe(`CREATE FUNCTION slowly() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN PERFORM pg_sleep(0.6); RETURN NULL; END $$`)
    yield* sql.unsafe(`CREATE CONSTRAINT TRIGGER slowly AFTER INSERT ON slow DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION slowly()`)
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const [within, shared] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    // The end reads the launch's number once it shares the lock. The savepoint fails between the two, or after 300 ms.
    let ends = false
    const transformer: Statement.Transformer = (statement) =>
      ends && statement.compile()[0].includes('SELECT newest')
        ? Effect.as(Effect.andThen(Deferred.succeed(shared, undefined), Effect.sleep(50)), statement)
        : Effect.succeed(statement)
    const ending = yield* Effect.forkChild(Effect.exit(Effect.provideService(
      runtime.transaction(Effect.gen(function*() {
        yield* notes.send('n', { _tag: 'Set', value: 'late' }, { requestId: 's' })
        yield* sql`INSERT INTO slow VALUES ('x')`
        const failing = Effect.andThen(Effect.race(Deferred.await(shared), Effect.sleep(300)), Effect.fail('no'))
        yield* Effect.forkDetach(sql.withTransaction(Effect.andThen(Deferred.succeed(within, undefined), failing)))
        yield* Deferred.await(within)
        ends = true
      })),
      Statement.CurrentTransformer,
      transformer,
    )))
    yield* Effect.sleep(500)
    expect(ending.pollUnsafe()).toBeUndefined()
    yield* launch()
    expect((yield* notes.read('n'))?.projection).toBe('late')
    yield* Fiber.join(ending)
  })), 20_000)

// The server ends the statement that is given up, and refuses the rest of the transaction.
onServer('a transaction of which a reading was given up while the server ran it says so', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    const locked = yield* Deferred.make<void>()
    const locking = yield* Effect.forkScoped(sql.withTransaction(Effect.andThen(
      sql`LOCK TABLE effecttea_projections IN ACCESS EXCLUSIVE MODE`,
      Effect.andThen(Deferred.succeed(locked, undefined), Effect.sleep(400)),
    )))
    yield* Deferred.await(locked)
    const exit = yield* Effect.exit(runtime.transaction(Effect.timeoutOption(notes.query({ limit: 1 }), 100)))
    expect(Exit.isFailure(exit) && (Cause.squash(exit.cause) as { reason?: string }).reason).toContain('a call or a reading was given up within a transaction')
    yield* Fiber.join(locking)
  })), 20_000)

// No savepoint of the reading undoes in silence what another fiber wrote, so the server refuses the rest aloud. With no
// statement after the reading, it is the commit that is refused.
for (const [how, then] of [['given up', 'a row'], ['given up', 'nothing'], ['failed by its lock timeout', 'a row']] as const) {
  onServer(`a transaction of the client in which a reading was ${how} as the server ran it, with ${then} after it, stores no row and says so`, () =>
    run(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE reports (id TEXT PRIMARY KEY)`
      const runtime = yield* launch()
      const notes = yield* runtime.deploy(note, { keep })
      const locked = yield* Deferred.make<void>()
      const locking = yield* Effect.forkScoped(sql.withTransaction(Effect.andThen(
        sql`LOCK TABLE effecttea_projections IN ACCESS EXCLUSIVE MODE`,
        Effect.andThen(Deferred.succeed(locked, undefined), Effect.sleep(400)),
      )))
      yield* Deferred.await(locked)
      const add = (id: string) => sql`INSERT INTO reports (id) VALUES (${id})`
      const exit = yield* Effect.exit(sql.withTransaction(Effect.gen(function*() {
        yield* add('before')
        if (how !== 'given up') yield* sql`SET LOCAL lock_timeout = '50ms'`
        yield* Effect.exit(Effect.timeoutOption(notes.query({ limit: 1 }), how === 'given up' ? 100 : 5_000))
        if (then === 'a row') yield* add('after')
      })))
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(then === 'a row' ? 'current transaction is aborted' : 'COMMIT rolled back')
      yield* Fiber.join(locking)
      expect(yield* sql`SELECT id FROM reports`).toEqual([])
    })), 20_000)
}
