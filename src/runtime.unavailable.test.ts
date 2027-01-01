/**
 * A call of a handle that the database failed: `Unavailable` where the failure passes, and a defect where it does not.
 * The connection to PostgreSQL is dropped by `storage.test_wire.ts`, so the errors are those of the driver of a server.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as Schema from 'effect/Schema'
import { SqlClient, SqlError, Statement } from 'effect/sql'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { noWork, program } from './program.ts'
import { launch, Unavailable } from './runtime.ts'
import { dialects } from './runtime.test_shared.ts'
import { client, onEach, session } from './storage.test_databases.ts'
import { type Drop, droppedBy } from './storage.test_wire.ts'

/** A count of the messages applied, so that a message applied twice shows. */
const counter = program({
  state: Schema.Struct({ count: Schema.Int }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Add', {}),
  projection: Schema.Int,
})({
  name: 'Counter',
  keys: [],
  init: () => ({ count: 0 }),
  update: () => ({ count }) => ({ count: count + 1 }),
  work: () => noWork,
  project: ({ count }) => count,
})

const add = { _tag: 'Add' } as const

/** The text of a commit in the protocol, with its end, since `READ COMMITTED` begins a transaction. */
const commit = 'COMMIT\u0000'


/** What a call that ended with `exit` failed with, or died of. */
const thrown = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) return 'succeeded'
  const failed = Cause.squash(exit.cause)
  if (!Cause.hasDies(exit.cause)) return failed instanceof Unavailable ? 'Unavailable' : failed
  return SqlError.isSqlError(failed) ? 'a defect of the database' : failed
}

/**
 * Creates a counter and sends to it over a connection that ends by each of `drops` in turn, each at the first
 * statement that holds its text. It gives how the send ended, what each of its retries was answered, and the count. It
 * gives too the count between the send and its retries, or null where a drop is still to come.
 */
const dropping = (drops: ReadonlyArray<readonly [text: string, drop: Drop]>, retries = 1) => {
  const plan: Array<readonly [string, Drop]> = []
  const layer = droppedBy((text) => plan[0] !== undefined && text.includes(plan[0][0]) ? plan.shift()?.[1] : undefined)
  return Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const counters = yield* (yield* launch()).deploy(counter, { keep: 'forever' })
      yield* counters.create('c', { requestId: 'creation' })
      plan.push(...drops)
      const sent = Effect.exit(counters.send('c', add, { requestId: 'add' }))
      const count = Effect.map(counters.read('c'), (found) => found?.projection)
      const ends = [thrown(yield* sent)]
      const between = plan.length === 0 ? yield* count : null
      for (let retry = 0; retry < retries; retry++) {
        const again = yield* sent
        ends.push(Exit.isSuccess(again) ? again.value._tag : thrown(again))
      }
      expect(plan).toEqual([])
      return { ends, between, count: yield* count }
    })).pipe(Effect.provide(layer)),
  )
}

test('a send whose connection drops before its commit is given Unavailable, and its retry applies it once', async () => {
  for (const at of ['BEGIN', 'UPDATE effecttea_entities', commit]) {
    expect({ at, ...await dropping([[at, 'Unsent']]) })
      .toEqual({ at, ends: ['Unavailable', 'Accepted'], between: 0, count: 1 })
  }
}, 30_000)

// The row stands for what the body of the transaction writes itself.
test('a transaction that the database fails at its beginning or in a call is given Unavailable, and stores nothing', async () => {
  for (const handled of [false, true]) {
    for (const at of ['BEGIN', 'UPDATE effecttea_entities']) {
      let armed = false
      const layer = droppedBy((text) => {
        if (!armed || !text.includes(at)) return undefined
        armed = false
        return 'Unsent'
      })
      await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        yield* sql`CREATE TABLE orders (id TEXT PRIMARY KEY)`
        const runtime = yield* launch()
        const counters = yield* runtime.deploy(counter, { keep: 'forever' })
        yield* counters.create('c', { requestId: 'creation' })
        const placed = runtime.transaction(Effect.gen(function*() {
          yield* sql`INSERT INTO orders (id) VALUES ('o')`
          const sent = counters.send('c', add, { requestId: 'add' })
          yield* handled ? Effect.exit(sent) : sent
        }))
        armed = true
        expect({ handled, at, ended: thrown(yield* Effect.exit(placed)) }).toEqual({ handled, at, ended: 'Unavailable' })
        expect(armed).toBe(false)
        expect(yield* sql`SELECT id FROM orders`).toEqual([])
        yield* placed
        expect(yield* sql`SELECT id FROM orders`).toHaveLength(1)
        expect((yield* counters.read('c'))?.projection).toBe(1)
      })).pipe(Effect.provide(layer)))
    }
  }
}, 30_000)

test('a send whose commit loses its answer is given Unavailable, and its retry the reply stored, applied once', async () => {
  expect(await dropping([[commit, 'Unanswered']])).toEqual({ ends: ['Unavailable', 'Accepted'], between: 1, count: 1 })
}, 30_000)

test('a resume whose commit loses its answer is given Unavailable, and called again finds the entity not suspended', () => {
  let armed = false
  let dies = true
  const layer = droppedBy((text) => {
    if (!armed || !text.includes(commit)) return undefined
    armed = false
    return 'Unanswered'
  })
  const activated = {
    ...counter,
    project: (state: { count: number }) => {
      if (dies) throw new Error('the projection dies')
      return state.count
    },
  }
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    yield* Effect.scoped(Effect.flatMap(launch(), (before) =>
      Effect.flatMap(before.deploy(counter, { keep: 'forever' }), (counters) => counters.create('c', { requestId: 'c' }))))
    const counters = yield* (yield* launch()).deploy(activated, { keep: 'forever' })
    expect(yield* counters.send('c', add, { requestId: 'add' })).toEqual({ _tag: 'Suspended' })
    dies = false
    armed = true
    expect(thrown(yield* Effect.exit(counters.resume('c')))).toBe('Unavailable')
    expect(yield* counters.resume('c')).toEqual({ _tag: 'NotSuspended' })
    expect(yield* counters.send('c', add, { requestId: 'add' })).toEqual({ _tag: 'Accepted' })
  })).pipe(Effect.provide(layer)))
}, 30_000)

test('a server that ends the session, or refuses a new one for now, gives Unavailable', async () => {
  for (const code of ['08006', '25P03', '25P04', '53200', '57P01', '57P02', '57P05']) {
    expect({ code, ...await dropping([[commit, { code }]]) })
      .toEqual({ code, ends: ['Unavailable', 'Accepted'], between: 0, count: 1 })
  }
  for (const code of ['53300', '57P03']) {
    expect({ code, ...await dropping([[commit, 'Unsent'], ['startup', { code }]], 2) })
      .toEqual({ code, ends: ['Unavailable', 'Unavailable', 'Accepted'], between: null, count: 1 })
  }
}, 60_000)

test('a reading fails with Unavailable where the session ended between two statements of its transaction', () => {
  let armed = false
  const layer = droppedBy((text) => {
    if (!armed || !text.includes('SELECT 1 AS held')) return undefined
    armed = false
    return { code: '57P01', answered: true }
  })
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const counters = yield* (yield* launch()).deploy(counter, { keep: 'forever' })
    yield* counters.create('c', { requestId: 'creation' })
    armed = true
    let read: unknown
    yield* Effect.exit(sql.withTransaction(Effect.gen(function*() {
      yield* sql`SELECT 1 AS held`
      // The driver reads the end of the session, which follows the answer, before the next statement.
      yield* Effect.sleep(30)
      read = thrown(yield* Effect.exit(counters.read('c')))
    })))
    expect(armed).toBe(false)
    expect(read).toBe('Unavailable')
  })).pipe(Effect.provide(layer)))
}, 30_000)

test('a server whose disk is full, or that refuses the password, gives a defect', async () => {
  expect((await dropping([[commit, { code: '53100' }]])).ends[0]).toBe('a defect of the database')
  expect((await dropping([[commit, 'Unsent'], ['startup', { code: '28P01' }]])).ends)
    .toEqual(['Unavailable', 'a defect of the database'])
}, 30_000)

test('a send that waits too long for the write lock of SQLite is given Unavailable, and its retry applies it once', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'effecttea-locked-'))
  const filename = join(folder, 'counters.db')
  const opened = () => Layer.build(SqliteClient.layer({ filename, busyTimeout: 0 }))
  try {
    await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const own = yield* opened()
      const other = yield* Effect.provideContext(SqlClient.SqlClient, yield* opened())
      const runtime = yield* Effect.provideContext(launch(), own)
      const counters = yield* runtime.deploy(counter, { keep: 'forever' })
      yield* counters.create('c', { requestId: 'creation' })
      const send = counters.send('c', add, { requestId: 'add' })
      expect(thrown(yield* other.withTransaction(Effect.exit(send)))).toBe('Unavailable')
      expect(yield* send).toEqual({ _tag: 'Accepted' })
      expect((yield* counters.read('c'))?.projection).toBe(1)
    })))
  } finally {
    rmSync(folder, { recursive: true })
  }
})

test('each call of a handle fails with Unavailable where the failure passes, and dies of any other', () =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(
      Effect.scoped(Effect.gen(function*() {
        const counters = yield* (yield* launch()).deploy(counter, { keep: 'forever' })
        yield* counters.create('c', { requestId: 'creation' })
        const calls: Record<keyof typeof counters, Effect.Effect<unknown, Unavailable>> = {
          create: counters.create('d', { requestId: 'creation' }),
          send: counters.send('c', add, { requestId: 'add' }),
          read: counters.read('c'),
          readAfter: counters.readAfter('c', 1),
          query: counters.query({ limit: 1 }),
          reindex: counters.reindex,
          sweep: counters.sweep,
          suspended: counters.suspended,
          inspect: counters.inspect('c'),
          resume: counters.resume('c'),
        }
        const failing = (reason: SqlError.SqlErrorReason): Statement.Transformer => () =>
          Effect.die(new SqlError.SqlError({ reason }))
        for (const [name, call] of Object.entries(calls)) {
          const ended = (reason: SqlError.SqlErrorReason) =>
            Effect.map(Effect.exit(Effect.provideService(call, Statement.CurrentTransformer, failing(reason))), thrown)
          expect({
            name,
            passes: yield* ended(new SqlError.ConnectionError({ cause: null })),
            stays: yield* ended(new SqlError.UnknownError({ cause: null })),
          }).toEqual({ name, passes: 'Unavailable', stays: 'a defect of the database' })
        }
      })).pipe(Effect.provide(client(dialect))),
    )), 30_000)

// Bug 256. A server that failed over refuses each write for a while, as the standby that it has become.
test.failing('a call that PostgreSQL refuses as it takes no writes fails with Unavailable, and its retry is applied', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const counters = yield* (yield* launch()).deploy(counter, { keep: 'forever' })
    yield* counters.create('c', { requestId: 'creation' })
    yield* sql`SET default_transaction_read_only = on`
    const refused = yield* Effect.exit(counters.send('c', add, { requestId: 'add' }))
    yield* sql`SET default_transaction_read_only = off`
    expect(yield* counters.send('c', add, { requestId: 'add' })).toEqual({ _tag: 'Accepted' })
    expect(thrown(refused)).toBe('Unavailable')
  })).pipe(Effect.provide(session))))
