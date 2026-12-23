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
import { client, onEach } from './storage.test_databases.ts'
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


/** What a call that ended with `exit` failed with, or died of. */
const thrown = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) return 'succeeded'
  const failed = Cause.squash(exit.cause)
  if (!Cause.hasDies(exit.cause)) return failed instanceof Unavailable ? 'Unavailable' : failed
  return SqlError.isSqlError(failed) ? 'a defect of the database' : failed
}

/**
 * Creates a counter and sends to it over a connection that ends by each of `drops` in turn, each at the first
 * statement that holds its text. It gives how the send ended, what each of its retries was answered, and the count.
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
      const ends = [thrown(yield* sent)]
      for (let retry = 0; retry < retries; retry++) {
        const again = yield* sent
        ends.push(Exit.isSuccess(again) ? again.value._tag : thrown(again))
      }
      expect(plan).toEqual([])
      return { ends, count: (yield* counters.read('c'))?.projection }
    })).pipe(Effect.provide(layer)),
  )
}

test('a send whose connection drops before its commit is given Unavailable, and its retry applies it once', async () => {
  for (const at of ['BEGIN', 'UPDATE effecttea_entities', 'COMMIT']) {
    expect({ at, ...await dropping([[at, 'Unsent']]) }).toEqual({ at, ends: ['Unavailable', 'Accepted'], count: 1 })
  }
}, 30_000)

test('a send whose commit loses its answer is given Unavailable, and its retry the reply stored, applied once', async () => {
  expect(await dropping([['COMMIT', 'Unanswered']])).toEqual({ ends: ['Unavailable', 'Accepted'], count: 1 })
}, 30_000)

test('a server that ends the session, or refuses a new one for now, gives Unavailable', async () => {
  for (const code of ['08006', '25P03', '25P04', '53200', '57P01', '57P02', '57P05']) {
    expect({ code, ...await dropping([['COMMIT', { code }]]) })
      .toEqual({ code, ends: ['Unavailable', 'Accepted'], count: 1 })
  }
  for (const code of ['53300', '57P03']) {
    expect({ code, ...await dropping([['COMMIT', 'Unsent'], ['startup', { code }]], 2) })
      .toEqual({ code, ends: ['Unavailable', 'Unavailable', 'Accepted'], count: 1 })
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
  expect((await dropping([['COMMIT', { code: '53100' }]])).ends[0]).toBe('a defect of the database')
  expect((await dropping([['COMMIT', 'Unsent'], ['startup', { code: '28P01' }]])).ends)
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
          expire: counters.expire,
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
