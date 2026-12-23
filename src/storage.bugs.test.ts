/**
 * The open bugs of the storage, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file of
 * the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import { SqlClient, Statement } from 'effect/sql'
import { index, noWork, operation, program, send, timer } from './program.ts'
import { launch, Unavailable } from './runtime.ts'
import { createTables } from './storage.ts'
import { client, session } from './storage.test_databases.ts'
import { droppedBy } from './storage.test_wire.ts'

const keep = 'forever' as const

/** An entity at a place, which a query finds by. */
const place = program({
  state: Schema.Struct({ x: Schema.Number }),
  flags: Schema.Number,
  inbound: Schema.Never,
  projection: Schema.Number,
})({ name: 'Place', init: (x) => ({ x }), project: ({ x }) => x, indexes: { x: index.number((x) => x) } })

// 193. SQLite 3.46.1 reads the text `109.336036` as the double beside it, and the SQLite of the pinned Bun reads it
// exactly. So the test holds the cause: a row's number is read off its digits, and a query binds the double itself.
test.failing('SQLite compares a number as it reads the number of a row, off its digits', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const places = yield* (yield* launch()).deploy(place, { keep })
    yield* places.create('a', { flags: 109.336036, requestId: 'create' })
    const doubles: Array<unknown> = []
    const recording: Statement.Transformer = (statement) =>
      Effect.sync(() => {
        doubles.push(...statement.compile()[1].filter((bound) => typeof bound === 'number' && !Number.isInteger(bound)))
        return statement
      })
    const recorded = Effect.provideService(Statement.CurrentTransformer, recording)
    const [found] = yield* recorded(places.query({ where: [{ index: 'x', is: '=', value: 109.336036 }], limit: 1 }))
    yield* recorded(places.query({ order: { index: 'x' }, after: found, limit: 1 }))
    expect(found?.id).toBe('a')
    expect(doubles).toEqual([])
  })).pipe(Effect.provide(client('sqlite')))))

// 200. The driver marks the connection as ended, and the next statement fails with no code and no retry.
test.failing('a reading fails with Unavailable where the session ended between two statements of its transaction', () => {
  let armed = false
  const layer = droppedBy((text) => {
    if (!armed || !text.includes('SELECT 1 AS held')) return undefined
    armed = false
    return { code: '57P01', answered: true }
  })
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const places = yield* (yield* launch()).deploy(place, { keep })
    yield* places.create('a', { flags: 1, requestId: 'create' })
    armed = true
    let failed: unknown
    yield* Effect.exit(sql.withTransaction(Effect.gen(function*() {
      yield* sql`SELECT 1 AS held`
      yield* Effect.sleep(30)
      const read = yield* Effect.exit(places.read('a'))
      if (Exit.isFailure(read)) failed = Cause.squash(read.cause)
    })))
    expect(armed).toBe(false)
    expect(failed).toBeInstanceOf(Unavailable)
  })).pipe(Effect.provide(layer)))
}, 30_000)

/** Dies on the first ring of its bell. */
const shop = program({
  state: Schema.Struct({ ringAt: Schema.DateTimeUtcFromMillis }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Reserve', {}),
  internal: Schema.TaggedStruct('Rang', {}),
  projection: Schema.Null,
})({
  name: 'Shop',
  keys: ['bell'],
  init: (_, at) => ({ ringAt: at }),
  update: (message) => (state) => {
    if (message._tag === 'Rang') throw new Error('a bug of the shop')
    return state
  },
  work: ({ ringAt }) => ({ bell: timer(ringAt, { _tag: 'Rang' } as const) }),
  project: () => null,
})

/** Asks the shop, waits a few milliseconds for its answer, and asks again behind a timer. */
const buyer = program({
  state: Schema.Struct({ tries: Schema.Int, next: Schema.NullOr(Schema.DateTimeUtcFromMillis) }),
  flags: Schema.Null,
  inbound: Schema.Never,
  internal: Schema.TaggedUnion({ Reserved: {}, NoAnswer: {}, Retry: {} }),
  operation: Schema.TaggedStruct('Reserve', { attempt: Schema.Int }),
  projection: Schema.Int,
})({
  name: 'Buyer',
  keys: ['reserve', 'backoff'],
  init: () => ({ tries: 1, next: null }),
  update: (message, { at }) => ({ tries }) =>
    message._tag === 'Retry' ? { tries: tries + 1, next: null } : { tries, next: DateTime.add(at, { milliseconds: 1 }) },
  work: ({ tries, next }) =>
    next === null
      ? { reserve: { _tag: 'Reserve', attempt: tries } as const }
      : { backoff: timer(next, { _tag: 'Retry' } as const) },
  operations: {
    Reserve: operation(() =>
      send(shop, 's', { _tag: 'Reserve' }, 'reserve').pipe(
        Effect.as({ _tag: 'Reserved' } as const),
        Effect.timeoutOrElse({ duration: 5, orElse: () => Effect.succeed({ _tag: 'NoAnswer' } as const) }),
      )),
  },
  project: ({ tries }) => tries,
})

// 201.
test.failing('the waits of runs that ended leave the storage while their receiver is suspended', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch()
    const shops = yield* runtime.deploy(shop, { keep })
    const buyers = yield* runtime.deploy(buyer, { keep })
    yield* shops.create('s', { requestId: 'create' })
    yield* runtime.settled
    yield* buyers.create('b', { requestId: 'create' })
    while ((yield* buyers.read('b'))!.projection < 10) yield* Effect.sleep(2)
    yield* shops.expire
    yield* buyers.expire
    const sql = yield* SqlClient.SqlClient
    const waits = yield* Effect.orDie(sql`SELECT * FROM effecttea_waiting`)
    // One operation is under way at most. A run may have asked since the sweep.
    expect(waits.length).toBeLessThanOrEqual(2)
  })).pipe(Effect.provide([client('sqlite'), Logger.layer([])]))), 20_000)

// 202. `Migrator` makes `effecttea_migrations` before its transaction, so the launch that dies leaves it.
test.failing('a launch that died on a name the application holds holds back no launch in another schema', () =>
  Effect.runPromise(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE effecttea_answers (x TEXT)`
    expect(Exit.isFailure(yield* Effect.exit(createTables([])))).toBe(true)
    yield* sql`CREATE SCHEMA runtime`
    yield* sql`SET search_path TO runtime, public`
    expect(Exit.isSuccess(yield* Effect.exit(createTables([])))).toBe(true)
  }).pipe(Effect.provide(session), Effect.orDie)))
