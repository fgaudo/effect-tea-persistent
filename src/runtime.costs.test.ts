/**
 * What a send costs as what is stored grows, on both dialects. Each cell is a kind of stored rows that the code loops
 * over. A cell times the send at a size and at four times it, and bounds how many times longer the second takes. The
 * bound of a send that reads what grows stands between 4 times, for one reading of it, and 16, for a reading of it all at
 * each of its rows. A resumption is no cell: it grows as the square of the messages that wait, which an open question of
 * `docs/open-questions.md` holds.
 */
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Schema from 'effect/Schema'
import type * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import * as Machine from './machine.ts'
import { key, operation, program, type TypesOf } from './program.ts'
import { type Handle, launch } from './runtime.ts'
import { dialects } from './runtime.test_shared.ts'
import { client, onEach } from './storage.test_databases.ts'
import type { Dialect } from './storage.ts'
import { writable } from './storage.test_writes.ts'

/** Holds as many operations as its flags say, each of which waits for ever. `Touch` changes the state alone. */
const crowd = program({
  state: Schema.Struct({ size: Schema.Int, touched: Schema.Int }),
  flags: Schema.Int,
  inbound: Schema.TaggedStruct('Touch', {}),
  internal: Schema.TaggedStruct('Ended', {}),
  operation: Schema.TaggedStruct('Wait', {}),
  projection: Schema.Int,
})({
  name: 'Crowd',
  keys: [key('wait', Schema.Int)],
  init: (size) => ({ size, touched: 0 }),
  update: (message) => (state) => (message._tag === 'Touch' ? { ...state, touched: state.touched + 1 } : state),
  work: ({ size }) => ({ wait: Array.from({ length: size }, (_, at) => [at, { _tag: 'Wait' }] as const) }),
  operations: { Wait: operation(() => Effect.never) },
  project: ({ size }) => size,
})

type Crowds = Handle<TypesOf<typeof crowd>>

/** A size that grows: how `made` stores the entity `id` beside `size` of it, and how many `reached` counts there. */
type Cell = Readonly<{
  size: number
  most: number
  made: (crowds: Crowds, id: string, size: number) => Effect.Effect<unknown, unknown, SqlClient.SqlClient>
  reached: (crowds: Crowds, id: string) => Effect.Effect<number | undefined, unknown, SqlClient.SqlClient>
}>

const cells: Readonly<Record<string, Cell>> = {
  "the entity's keys": {
    size: 500,
    most: 6,
    made: (crowds, id, size) => crowds.create(id, { requestId: 'create', flags: size }),
    reached: (crowds, id) => Effect.map(crowds.inspect(id), (found) => found?.work.length),
  },
  // Written by hand, since each end of an operation recorded in a suspended entity is a step that reads them all.
  'the messages that wait on a suspended entity': {
    size: 500,
    most: 6,
    made: (_, id, size) =>
      Effect.flatMap(SqlClient.SqlClient, (sql) => {
        const wait = (at: number) => ({ key: { name: 'wait', parameter: at }, incarnation: at + 1 })
        const waits = Array.from({ length: size }, (_, at) => wait(at))
        const state = { size, touched: 0 }
        return writable(crowd, sql).write(id, {
          created: true,
          entity: { state, creation: { _tag: 'Caller', id: 'create' } },
          suspension: { on: { _tag: 'Message' }, cause: 'died' },
          keys: waits.map((run) => ({ ...run, work: { _tag: 'Operation', operation: { _tag: 'Wait' } }, delivery: 'Idempotent', due: null })),
          gone: [],
          incarnations: size,
          handled: 0,
          queued: waits.map((run) => ({ ...run, message: { _tag: 'Ended' } })),
          replies: [],
          ended: [],
          waits: [],
          woken: false,
          shown: { projection: size, indexes: {} },
          published: null,
        } satisfies Machine.Written, 0)
      }),
    reached: (crowds, id) => Effect.map(crowds.inspect(id), (found) => found?.mailbox.length),
  },
  // The sweep deletes them, and this launch sweeps nothing. So no send may read them.
  "other entities' replies past their time": {
    size: 20_000,
    most: 2,
    made: (crowds, id, size) =>
      Effect.gen(function*() {
        yield* crowds.create(id, { requestId: 'create', flags: 1 })
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO effecttea_replies (name, id, request, tag, version, until)
          WITH RECURSIVE made(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM made WHERE i < ${size})
          SELECT 'Crowd', 'other' || i, 'q', 'Accepted', 1, i FROM made
        `
      }),
    reached: () =>
      Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        const [found] = yield* sql<{ many: number | string }>`
          SELECT COUNT(*) AS many FROM effecttea_replies WHERE name = 'Crowd' AND id <> 'e'
        `
        return Number(found?.many)
      }),
  },
}

/** Sends made before any is timed, which the engine compiles the code in. */
const warming = 10
/** Sends timed at each size. */
const timed = 20

/** A send to an entity beside `size` of what the cell grows, in a database of its own. */
const sender = (cell: Cell, dialect: Dialect, size: number) =>
  Effect.gen(function*() {
    const context = yield* Layer.build(client(dialect))
    const at = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) => Effect.provide(effect, context)
    const runtime = yield* at(launch({ sweep: 'none' }))
    const crowds = yield* runtime.deploy(crowd, { keep: 'forever' })
    yield* at(cell.made(crowds, 'e', size))
    expect(yield* at(cell.reached(crowds, 'e'))).toBe(size)
    let sent = 0
    return Effect.gen(function*() {
      const started = performance.now()
      yield* crowds.send('e', { _tag: 'Touch' }, { requestId: `touch ${sent++}` })
      return performance.now() - started
    })
  })

/**
 * How many times longer a send takes at four times the size of the cell. The least time of each size is compared,
 * since what else the machine does only adds to a time. The two sizes take turns, so that a slow while falls on both.
 */
const growth = (cell: Cell, dialect: Dialect) =>
  Effect.gen(function*() {
    const small = yield* sender(cell, dialect, cell.size)
    const large = yield* sender(cell, dialect, 4 * cell.size)
    yield* Effect.replicateEffect(Effect.andThen(small, large), warming, { discard: true })
    const times = yield* Effect.replicateEffect(Effect.all([small, large]), timed)
    const least = (which: 0 | 1) => times.reduce((all, time) => Math.min(all, time[which]), Infinity)
    return least(1) / least(0)
  })

test.each(Object.entries(cells))('a send at four times the size takes no longer than its bound: %s', (_, cell) =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(Effect.scoped(Effect.map(growth(cell, dialect), (times) => {
      expect(times).toBeLessThan(cell.most)
    })))), 60_000)
