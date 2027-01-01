/**
 * The storage writes what the machine says an event writes, and decides nothing but what only it sees: another
 * entity's keys. Here it is given rows by hand, and what it holds afterwards is read back.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import { SqlClient, Statement } from 'effect/sql'
import * as Machine from './machine.ts'
import {
  InvariantDefect,
  isTimer,
  index,
  type Json,
  keyedBytes,
  type Migration,
  noWork,
  operation,
  type Program,
  type Request,
  type Scalar,
} from './program.ts'
import {
  batch,
  type Comparison,
  createTables,
  type Criterion,
  type Dialect,
  dialectOf,
  type Found,
  keptForRuns,
  migrate,
  type Query,
  type Storage,
  storage,
  tablesForLaunch,
  tablesMade,
} from './storage.ts'
import { client, onEach, session } from './storage.test_databases.ts'
import { reindexed as pageOf, writable } from './storage.test_writes.ts'
import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

type T = {
  state: Readonly<{ last: string }>
  flags: null
  inbound: string
  internal: string
  operation: Readonly<{ _tag: 'Ask' }>
  key: 'ask'
  parameter: {}
  rejection: never
  sender: null
  projection: string
  index: {}
  services: never
}

const named = (name: string): Program<T> => ({
  name,
  keys: { ask: null },
  schemas: {
    state: Schema.Struct({ last: Schema.String }),
    flags: Schema.Null,
    inbound: Schema.String,
    internal: Schema.String,
    operation: Schema.TaggedStruct('Ask', {}),
    rejection: Schema.Never,
    sender: Schema.Null,
    projection: Schema.String,
  },
  init: () => ({ last: 'start' }),
  update: (message) => () => ({ last: message }),
  work: () => noWork,
  operations: { Ask: operation(() => Effect.succeed('asked')) },
  project: ({ last }) => last,
  indexes: {},
})

const asker = named('Asker')
const receiver = named('Receiver')

/** What an event that writes nothing but `rows` gives the storage. */
const written = (rows: Partial<Machine.Written>): Machine.Written => ({
  created: false,
  entity: null,
  suspension: null,
  keys: [],
  gone: [],
  incarnations: 0,
  handled: 0,
  queued: [],
  replies: [],
  ended: [],
  waits: [],
  woken: false,
  shown: null,
  published: null,
  ...rows,
})

/** The first rows of an entity, as a creation writes them. */
const created = (rows: Partial<Machine.Written> = {}): Machine.Written =>
  written({
    created: true,
    entity: { state: { last: 'start' }, creation },
    shown: { projection: 'start', indexes: {} },
    ...rows,
  })

/** A caller's request that created the entity, as the machine encodes it. */
const creation = { _tag: 'Caller', id: 'creation' } as const
/** A limit no reading of these tests reaches: a reading says how many rows it takes. */
const all = 1_000

/** The request named `name` of the asker's work in `incarnation`, as the machine keys its reply. */
const asked = (name: string, incarnation: number) =>
  ({ _tag: 'Operation', entity: { name: 'Asker', id: 'a' }, key: { name: 'ask' }, incarnation, name }) as const

const sent = (name: string, incarnation: number) => Machine.requestKey(asked(name, incarnation))

const reply = (name: string, incarnation: number): Machine.ReplyRow => ({
  request: sent(name, incarnation),
  tag: 'Accepted',
  reason: null,
  asked: { name: 'Asker', id: 'a', key: { name: 'ask' }, incarnation },
  until: null,
})

/** A completion of the work under the key 'ask' in its first incarnation, queued in the mailbox. */
const internal = (message: string): Machine.EnvelopeRow => ({ message, key: { name: 'ask' }, incarnation: 1 })

/**
 * Runs `body` on a database of each of `dialects` whose tables are created, one after the other. A failure names the
 * dialect it failed on. The storage speaks both dialects, so a test runs on both unless it reads what only one
 * writes.
 */
const database = <A>(
  body: (sql: SqlClient.SqlClient) => Effect.Effect<A>,
  dialects: ReadonlyArray<Dialect> = ['sqlite', 'pg'],
) =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(
      Effect.flatMap(createTables([]), () => Effect.flatMap(SqlClient.SqlClient, body)).pipe(
        Effect.provide(client(dialect)),
        Effect.orDie,
      ),
    ))

test('a reply asked by work that no longer holds goes as it is stored, and one whose work holds is kept', () =>
  database((sql) =>
    Effect.gen(function*() {
      // The asker holds its work in its first incarnation: the second one has ended.
      const work = { _tag: 'Operation', operation: { _tag: 'Ask' } }
      yield* writable(asker, sql).write(
        'a',
        created({ keys: [{ key: { name: 'ask' }, incarnation: 1, work, delivery: 'Idempotent', due: null }] }),
        0,
      )
      const store = writable(receiver, sql)
      yield* store.write('r', created({ replies: [reply('held', 1), reply('ended', 2)] }), 0)
      expect(yield* store.reply('r', asked('held', 1), 0)).toEqual({ _tag: 'Accepted' })
      expect(yield* store.reply('r', asked('ended', 2), 0)).toBeNull()
    })))

// An answer no entity stores is kept by the rule of a reply: it goes as it is kept where the work that asked has
// ended, and a creation's answer and a message's under one name keep a row each.
test('an answer kept for work that no longer holds goes as it is kept, and a creation’s and a message’s are apart', () =>
  database((sql) =>
    Effect.gen(function*() {
      // The asker holds its work in its first incarnation: the second one has ended.
      const work = { _tag: 'Operation', operation: { _tag: 'Ask' } }
      yield* writable(asker, sql).write(
        'a',
        created({ keys: [{ key: { name: 'ask' }, incarnation: 1, work, delivery: 'Idempotent', due: null }] }),
        0,
      )
      const store = writable(receiver, sql)
      yield* store.keepAnswer('r', 'Message', asked('held', 1), { _tag: 'NotFound' })
      yield* store.keepAnswer('r', 'Create', asked('held', 1), { _tag: 'Rejected', reason: null })
      yield* store.keepAnswer('r', 'Message', asked('ended', 2), { _tag: 'NotFound' })
      expect(yield* store.answer('r', 'Message', asked('held', 1))).toEqual({ _tag: 'NotFound' })
      expect(yield* store.answer('r', 'Create', asked('held', 1))).toEqual({ _tag: 'Rejected', reason: null })
      expect(yield* store.answer('r', 'Message', asked('ended', 2))).toBeNull()
    })))

// A reply or an answer whose asker's step did not see it outlives its work, as two steps at once on a pool leave it.
// The test takes the asker's key out by hand, as that step does without deleting the reply, and renews it to a
// later incarnation, as a step that starts the work again does. A sweep deletes what the ended work was given, more
// rows than a batch, and keeps what the work that holds was given.
test('a sweep deletes the replies and the answers kept for work that has ended, and keeps those of work that holds', () =>
  database((sql) =>
    Effect.gen(function*() {
      const work = { _tag: 'Operation', operation: { _tag: 'Ask' } }
      const key: Machine.KeyRow = { key: { name: 'ask' }, incarnation: 1, work, delivery: 'Idempotent', due: null }
      yield* writable(asker, sql).write('a', created({ keys: [key] }), 0)
      const store = writable(receiver, sql)
      const held = Array.from({ length: 300 }, (_, at) => reply(`held-${at}`, 1))
      yield* store.write('q', created({ replies: held }), 0)
      yield* store.write('r', created({ replies: [reply('renewed', 1)] }), 0)
      yield* store.keepAnswer('r', 'Message', asked('renewed', 1), { _tag: 'NotFound' })
      yield* store.keepAnswer('r', 'Create', asked('held', 1), { _tag: 'NotFound' })
      expect(yield* store.sweep(0)).toBe(0)
      // The work starts again in its second incarnation: what the first was given goes.
      yield* sql`UPDATE effecttea_entity_keys SET incarnation = 2 WHERE name = 'Asker' AND id = 'a'`
      yield* store.write('s', created({ replies: [reply('again', 2)] }), 0)
      yield* store.keepAnswer('s', 'Message', asked('again', 2), { _tag: 'NotFound' })
      // A batch of the replies goes with the two answers, and then the rest of the replies.
      expect([yield* store.sweep(0), yield* store.sweep(0), yield* store.sweep(0)]).toEqual([batch + 2, 301 - batch, 0])
      expect(yield* store.reply('s', asked('again', 2), 0)).toEqual({ _tag: 'Accepted' })
      expect(yield* store.answer('s', 'Message', asked('again', 2))).toEqual({ _tag: 'NotFound' })
      // The work ends: its key is gone, and so is what it was given.
      yield* sql`DELETE FROM effecttea_entity_keys WHERE name = 'Asker' AND id = 'a'`
      expect(yield* store.sweep(0)).toBe(2)
      expect(yield* sql`SELECT id FROM effecttea_replies`).toEqual([])
      expect(yield* sql`SELECT id FROM effecttea_answers`).toEqual([])
    }).pipe(Effect.orDie)), 60_000)

// A key without a parameter has none, which no parameter's JSON is: its row and its parameter's never meet.
test('a key is stored as its name and its parameter, apart from a key of the same name without one', () =>
  database((sql) =>
    Effect.gen(function*() {
      const work = { _tag: 'Operation', operation: { _tag: 'Ask' } }
      const row = (key: Machine.KeyRow['key'], incarnation: number): Machine.KeyRow =>
        ({ key, incarnation, work, delivery: 'Idempotent', due: null })
      const plain = { name: 'ask' }
      const empty = { name: 'ask', parameter: '' }
      const nothing = { name: 'ask', parameter: null }
      const record = { name: 'ask', parameter: { a: 1, b: [2] } }
      const suspension = { on: { _tag: 'Operation', key: record, incarnation: 4 }, cause: 'died' } as const
      const store = writable(asker, sql)
      yield* store.write('a', created({
        keys: [row(plain, 1), row(empty, 2), row(nothing, 3), row(record, 4)],
        queued: [{ message: 'done', key: empty, incarnation: 2 }],
        incarnations: 4,
        suspension,
      }), 0)
      const loaded = yield* store.load('a')
      expect(Object.values(loaded?.keys ?? {}).map(({ key, incarnation }) => ({ key, incarnation }))).toEqual([
        { key: plain, incarnation: 1 },
        { key: empty, incarnation: 2 },
        { key: nothing, incarnation: 3 },
        { key: record, incarnation: 4 },
      ])
      expect(loaded?.mailbox).toEqual([{ _tag: 'Internal', message: 'done', key: empty, incarnation: 2 }])
      expect(loaded?.suspension?.on).toEqual(suspension.on)
      // A reply kept for the work under one of them goes with that work alone.
      const receiving = writable(receiver, sql)
      const asking = (key: Machine.KeyRow['key'], incarnation: number) =>
        ({ _tag: 'Operation', entity: { name: 'Asker', id: 'a' }, key, incarnation, name: 'n' }) as const
      const kept = (key: Machine.KeyRow['key'], incarnation: number): Machine.ReplyRow => ({
        request: Machine.requestKey(asking(key, incarnation)),
        tag: 'Accepted',
        reason: null,
        asked: { name: 'Asker', id: 'a', key, incarnation },
        until: null,
      })
      yield* receiving.write('r', created({ replies: [kept(plain, 1), kept(empty, 2), kept(record, 4)] }), 0)
      yield* store.write('a', written({ gone: [empty], incarnations: 4, ended: [{ key: empty, incarnation: 2 }] }), 0)
      expect(yield* receiving.reply('r', asking(plain, 1), 0)).toEqual({ _tag: 'Accepted' })
      expect(yield* receiving.reply('r', asking(empty, 2), 0)).toBeNull()
      expect(yield* receiving.reply('r', asking(record, 4), 0)).toEqual({ _tag: 'Accepted' })
      const after = yield* store.load('a')
      expect(Object.values(after?.keys ?? {}).map(({ key }) => key)).toEqual([plain, nothing, record])
    })))

test('an operation given the digest of its idempotency key is loaded as delivered so', () =>
  database((sql) =>
    Effect.gen(function*() {
      const work = { _tag: 'Operation', operation: { _tag: 'Ask' } }
      const store = writable(asker, sql)
      yield* store.write(
        'a',
        created({ keys: [{ key: { name: 'ask' }, incarnation: 1, work, delivery: 'IdempotentDigest', due: null }] }),
        0,
      )
      expect((yield* store.load('a'))?.keys[Machine.keyText({ name: 'ask' })]?.delivery).toBe('IdempotentDigest')
    })))

test('the work that ended takes the replies to its requests with it, and no others', () =>
  database((sql) =>
    Effect.gen(function*() {
      const work = { _tag: 'Operation', operation: { _tag: 'Ask' } }
      yield* writable(asker, sql).write(
        'a',
        created({ keys: [{ key: { name: 'ask' }, incarnation: 1, work, delivery: 'Idempotent', due: null }], incarnations: 1 }),
        0,
      )
      const store = writable(receiver, sql)
      yield* store.write('r', created({ replies: [reply('first', 1)] }), 0)
      yield* store.write('s', created({ replies: [reply('other', 1)] }), 0)
      // Work of another incarnation asked nothing that is stored.
      yield* writable(asker, sql).write('a', written({ ended: [{ key: { name: 'ask' }, incarnation: 2 }] }), 0)
      expect(yield* store.reply('r', asked('first', 1), 0)).toEqual({ _tag: 'Accepted' })
      yield* writable(asker, sql).write(
        'a',
        written({ gone: [{ name: 'ask' }], incarnations: 1, ended: [{ key: { name: 'ask' }, incarnation: 1 }] }),
        0,
      )
      expect(yield* store.reply('r', asked('first', 1), 0)).toBeNull()
      expect(yield* store.reply('s', asked('other', 1), 0)).toBeNull()
      // A key whose work is gone has no row, and the entity keeps the last incarnation it drew.
      const loaded = yield* writable(asker, sql).load('a')
      expect(loaded?.keys).toEqual({})
      expect(loaded?.incarnations).toBe(1)
    })))

test('a reply is read by its request alone, and a caller is given its own', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      const caller = (id: string) => ({ _tag: 'Caller', id }) as const
      const accepted = (id: string): Machine.ReplyRow => ({
        request: Machine.requestKey(caller(id)),
        tag: 'Accepted',
        reason: null,
        asked: null,
        until: null,
      })
      yield* store.write('r', created({ replies: [accepted('one')] }), 0)
      expect(yield* store.reply('r', caller('one'), 0)).toEqual({ _tag: 'Accepted' })
      expect(yield* store.reply('r', caller('two'), 0)).toBeNull()
      expect(yield* store.reply('s', caller('one'), 0)).toBeNull()
      // An operation's request named as the caller's request id is another request.
      expect(yield* store.reply('r', asked('one', 1), 0)).toBeNull()
    })))

/** The columns of `table`, in their order, on either dialect. */
const columnsOf = (sql: SqlClient.SqlClient, table: string) =>
  dialectOf(sql) === 'sqlite'
    ? sql<{ name: string }>`SELECT name FROM pragma_table_info(${table}) ORDER BY cid`
    : sql<{ name: string }>`
      SELECT column_name AS name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = ${table} ORDER BY ordinal_position
    `

/** A receiver whose rejection carries a reason, at the version its `migrations` give it. */
type Rejecting = Omit<T, 'rejection'> & { rejection: string }
const rejecting = (migrations: ReadonlyArray<Migration>): Program<Rejecting> => ({
  ...(receiver as unknown as Program<Rejecting>),
  schemas: { ...receiver.schemas, rejection: Schema.String },
  migrations,
})

/** A caller's reply under the request id `id`, kept for ever. */
const answered = (id: string, reply: Machine.StoredReply<string>): Machine.ReplyRow => ({
  request: Machine.requestKey({ _tag: 'Caller', id }),
  tag: reply._tag,
  reason: reply._tag === 'Rejected' ? reply.reason : null,
  asked: null,
  until: null,
})

// A request holds nothing of the program's, so its text is the same in every version, and a reply is found by it
// across a deploy. Only the reason is the program's, and is read through the migrations of `rejection`.
test('a reply a version wrote is found by its request’s text by the next version, its reason migrated', () =>
  database((sql) =>
    Effect.gen(function*() {
      const first = writable(rejecting([]), sql)
      yield* first.write('r', created({
        replies: [
          answered('why', { _tag: 'Rejected', reason: 'why' }),
          answered('bare', { _tag: 'Rejected', reason: null }),
          answered('ok', { _tag: 'Accepted' }),
        ],
      }), 0)
      const next = writable(rejecting([{ rejection: (json) => `${String(json)} (migrated)` }]), sql)
      expect(yield* next.reply('r', { _tag: 'Caller', id: 'why' }, 0)).toEqual({ _tag: 'Rejected', reason: 'why (migrated)' })
      expect(yield* next.reply('r', { _tag: 'Caller', id: 'bare' }, 0)).toEqual({ _tag: 'Rejected', reason: null })
      expect(yield* next.reply('r', { _tag: 'Caller', id: 'ok' }, 0)).toEqual({ _tag: 'Accepted' })
      expect(yield* first.reply('r', { _tag: 'Caller', id: 'why' }, 0)).toEqual({ _tag: 'Rejected', reason: 'why' })
    })))

// The key of a reply is `(name, id, request)`: two versions never hold a row each under one request.
test('a reply stored again under its request replaces the row, whatever version wrote the first', () =>
  database((sql) =>
    Effect.gen(function*() {
      yield* writable(rejecting([]), sql).write('r', created({ replies: [answered('r', { _tag: 'Accepted' })] }), 0)
      const next = writable(rejecting([{}]), sql)
      yield* next.write('r', written({ replies: [answered('r', { _tag: 'Rejected', reason: 'again' })] }), 0)
      const rows = yield* sql<{ tag: string; version: number }>`
        SELECT tag, version FROM effecttea_replies WHERE name = 'Receiver' AND id = 'r'
      `
      expect(rows.map(({ tag, version }) => [tag, Number(version)])).toEqual([['Rejected', 2]])
      expect(yield* next.reply('r', { _tag: 'Caller', id: 'r' }, 0)).toEqual({ _tag: 'Rejected', reason: 'again' })
    }).pipe(Effect.orDie)))

// An inbound message is never queued: the mailbox holds the completions and the firings of the entity's own work.
test('the mailbox holds internal messages alone, each read back with its key, parameter and incarnation', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      const queued = [
        { message: 'one', key: { name: 'ask', parameter: { a: [1, null] } }, incarnation: 3 },
        { message: 'two', key: { name: 'ask' }, incarnation: 4 },
        { message: 'three', key: { name: 'ask', parameter: '' }, incarnation: 5 },
      ] satisfies ReadonlyArray<Machine.EnvelopeRow>
      yield* store.write('r', created({ queued }), 0)
      expect((yield* store.load('r'))?.mailbox).toEqual(queued.map((row) => ({ _tag: 'Internal', ...row })))
      expect((yield* columnsOf(sql, 'effecttea_mailbox')).map(({ name }) => name)).toEqual([
        'name',
        'id',
        'seq',
        'version',
        'message',
        'key',
        'parameter',
        'incarnation',
      ])
    }).pipe(Effect.orDie)))

// A request holds nothing of the program's, so no migration reads it.
test('the request that created an entity is read back as it was written, with no migration, by a later version', () =>
  database((sql) =>
    Effect.gen(function*() {
      const requests: ReadonlyArray<Request> = [
        { _tag: 'Caller', id: 'creation' },
        { _tag: 'Operation', entity: { name: 'Asker', id: 'a' }, key: { name: 'ask', parameter: [1, 'x'] }, incarnation: 7, name: 'n' },
        { _tag: 'Self', id: 'self' },
      ]
      const first = writable(receiver, sql)
      for (const [at, request] of requests.entries()) {
        yield* first.write(`r-${at}`, created({ entity: { state: { last: 'start' }, creation: request } }), 0)
      }
      const dies = () => {
        throw new Error('no migration reads a request')
      }
      const later: Program<T> = {
        ...receiver,
        migrations: [{ internal: dies, operation: dies, rejection: dies, projection: dies }],
      }
      for (const program of [marked, later]) {
        const after = writable(program, sql)
        for (const [at, request] of requests.entries()) {
          expect((yield* after.load(`r-${at}`))?.creation).toEqual(request)
        }
      }
    })))

// A program's data may hold U+0000, and JSON stays text on both dialects: PostgreSQL's `jsonb` would refuse it.
test('a state, a message and a projection that hold U+0000 are stored and read back, on both dialects', () =>
  database((sql) =>
    Effect.gen(function*() {
      const text = 'a\u0000b'
      const store = writable(receiver, sql, true)
      yield* store.write('r', created({
        entity: { state: { last: text }, creation },
        queued: [internal(text)],
        shown: { projection: text, indexes: {} },
        published: { kind: 'Creation', message: null, projection: text },
      }), 0)
      yield* store.write('r', written({ published: { kind: 'Inbound', message: text, projection: text } }), 0)
      const loaded = yield* store.load('r')
      expect(loaded?.state).toEqual({ last: text })
      expect(loaded?.mailbox.map(({ message }) => message)).toEqual([text])
      expect(yield* store.projected('r')).toEqual({ step: 1, projection: text })
      expect(yield* store.query({ limit: all })).toEqual([{ id: 'r', step: 1, projection: text, indexes: {} }])
      const outbox = yield* sql<{ message: string | null; projection: string }>`
        SELECT message, projection FROM effecttea_outbox WHERE name = 'Receiver' AND id = 'r' ORDER BY step
      `
      expect(outbox.map(({ message, projection }) => [message === null ? null : JSON.parse(message), JSON.parse(projection)]))
        .toEqual([[null, text], [text, text]])
    }).pipe(Effect.orDie)))

describe('how long a caller’s reply is kept', () => {
  const caller = (id: string) => ({ _tag: 'Caller', id }) as const
  const until = (id: string, time: number | null): Machine.ReplyRow => ({
    request: Machine.requestKey(caller(id)),
    tag: 'Accepted',
    reason: null,
    asked: null,
    until: time,
  })

  test('a reply is read before its time only, whether its row is deleted yet or not', () =>
    database((sql) =>
      Effect.gen(function*() {
        const store = writable(receiver, sql)
        yield* store.write('r', created({ replies: [until('kept', 500), until('forever', null)] }), 0)
        expect(yield* store.reply('r', caller('kept'), 499)).toEqual({ _tag: 'Accepted' })
        expect(yield* store.reply('r', caller('kept'), 500)).toBeNull()
        expect(yield* store.reply('r', caller('forever'), Number.MAX_SAFE_INTEGER)).toEqual({ _tag: 'Accepted' })
      })))

  test('a reply a version before stored is read before its time only, as one this version stored', () =>
    database((sql) =>
      Effect.gen(function*() {
        yield* writable(receiver, sql).write('r', created({ replies: [until('kept', 500)] }), 0)
        const after = writable(marked, sql)
        expect(yield* after.reply('r', caller('kept'), 499)).toEqual({ _tag: 'Accepted' })
        expect(yield* after.reply('r', caller('kept'), 500)).toBeNull()
      })))

  test('a request stepped again past the time of its reply stores the new reply in the place of the old one', () =>
    database((sql) =>
      Effect.gen(function*() {
        const store = writable(receiver, sql)
        yield* store.write('r', created({ replies: [until('again', 500)] }), 0)
        yield* store.write('r', written({ replies: [until('again', 1_600)] }), 600)
        expect(yield* store.reply('r', caller('again'), 1_599)).toEqual({ _tag: 'Accepted' })
        expect(yield* sql`SELECT request FROM effecttea_replies`).toHaveLength(1)
      }).pipe(Effect.orDie)))

  test('a sweep deletes the replies of the program past their time, counts them, and leaves the rest', () =>
    database((sql) =>
      Effect.gen(function*() {
        const store = writable(receiver, sql)
        yield* store.write('r', created({ replies: [until('gone', 500), until('kept', 900), until('ever', null)] }), 0)
        yield* store.write('s', created({ replies: [until('gone', 500)] }), 0)
        yield* writable(asker, sql).write('a', created({ replies: [until('gone', 500)] }), 0)
        expect(yield* store.sweep(600)).toBe(2)
        expect(yield* store.reply('r', caller('kept'), 600)).toEqual({ _tag: 'Accepted' })
        expect(yield* store.reply('r', caller('ever'), 600)).toEqual({ _tag: 'Accepted' })
        expect(yield* writable(asker, sql).sweep(0)).toBe(0)
        expect(yield* writable(asker, sql).sweep(600)).toBe(1)
      })))

  test('a sweep deletes a batch of rows at a time, and counts them', () =>
    database((sql) =>
      Effect.gen(function*() {
        const store = writable(receiver, sql)
        const many = Array.from({ length: 2 * batch + 1 }, (_, i) => until(`gone ${i}`, 500))
        yield* store.write('r', created({ replies: [...many, until('kept', 900)] }), 0)
        for (const count of [batch, batch, 1]) expect(yield* store.sweep(600)).toBe(count)
        expect(yield* store.reply('r', caller('kept'), 600)).toEqual({ _tag: 'Accepted' })
        const left = (table: string) =>
          Effect.map(sql<{ count: number }>`SELECT count(*) AS count FROM ${sql(table)}`, (rows) => Number(rows[0]?.count))
        expect(yield* left('effecttea_replies')).toBe(1)
        expect(yield* store.sweep(600)).toBe(0)
      }).pipe(Effect.orDie), ['sqlite']))
})

// A process starts what holds an operation, unless an operator has to resume it first. A message is held by a
// suspended entity alone, so the mailbox starts none.
test('a process starts the entities holding an operation, and none of them suspended', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      const keys = [{
        key: { name: 'ask' },
        incarnation: 1,
        work: { _tag: 'Operation', operation: { _tag: 'Ask' } },
        delivery: 'Idempotent',
        due: null,
      }] as const
      const queued = [internal('one')]
      const suspension = { on: { _tag: 'Message' }, cause: 'broken' } as const
      yield* store.write('operation', created({ keys }), 0)
      yield* store.write('idle', created(), 0)
      yield* store.write('suspended operation', created({ keys, suspension }), 0)
      yield* store.write('suspended message', created({ queued, suspension }), 0)
      expect(yield* store.interrupted).toEqual(['operation'])
    })))

test('the mailbox keeps the order its messages were queued in, as its head is handled', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      yield* store.write('r', created({ queued: [internal('one'), internal('two')] }), 0)
      yield* store.write('r', written({ handled: 1, queued: [internal('three')] }), 0)
      yield* store.write('r', written({ queued: [internal('four')] }), 0)
      yield* store.write('r', written({ handled: 1 }), 0)
      const mailbox = (yield* store.load('r'))?.mailbox ?? []
      expect(mailbox.map((envelope) => envelope.message)).toEqual(['three', 'four'])
      // An operator reads them in the same order, each with the run that sent it.
      expect((yield* store.inspect('r'))?.stored.mailbox).toEqual(mailbox)
    })))

test('the state is written with the request that created the entity, and only when an event changed it', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      yield* store.write('r', created(), 0)
      yield* store.write('r', written({ suspension: { on: { _tag: 'Message' }, cause: 'broken' } }), 0)
      expect(yield* store.load('r')).toMatchObject({
        state: { last: 'start' },
        suspension: { on: { _tag: 'Message' }, cause: 'broken' },
      })
      yield* store.write('r', written({ entity: { state: { last: 'next' }, creation } }), 0)
      expect(yield* store.load('r')).toMatchObject({
        state: { last: 'next' },
        creation,
        suspension: null,
      })
    })))

// A row is read through its table's schema, and nothing is filled in or cast.
test('a row the runtime never writes fails the call that meets it, and is read as nothing else', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      yield* store.write('r', created({ queued: [internal('one')] }), 0)
      const caller = { _tag: 'Caller', id: 'x' } as const
      const broken = [
        [
          sql`UPDATE effecttea_entities SET suspended_on = '{"_tag":"Message"}' WHERE name = 'Receiver' AND id = 'r'`,
          store.load('r'),
        ],
        [
          sql`INSERT INTO effecttea_replies ${
            sql.insert({
              name: 'Receiver',
              id: 'r',
              request: Machine.requestKey(caller),
              tag: 'Maybe',
              version: 1,
              reason: null,
            })
          }`,
          store.reply('r', caller, 0),
        ],
        // The columns that go together: only a rejection carries a reason, and only an operation a delivery that
        // names it.
        [
          sql`INSERT INTO effecttea_entity_keys ${
            sql.insert({
              name: 'Receiver',
              id: 'r',
              key: 'ask',
              parameter: '',
              incarnation: 1,
              version: 1,
              work: '{"_tag":"Operation","operation":{"_tag":"Ask"}}',
              delivery: 'Twice',
            })
          }`,
          store.load('r'),
        ],
        [
          sql`INSERT INTO effecttea_replies ${
            sql.insert({
              name: 'Receiver',
              id: 'r',
              request: Machine.requestKey(caller),
              tag: 'Accepted',
              version: 1,
              reason: '"why"',
            })
          }`,
          store.reply('r', caller, 0),
        ],
        // A version from 1, and a count from 0, wherever they are read.
        [sql`UPDATE effecttea_entities SET version = 0 WHERE name = 'Receiver' AND id = 'r'`, store.load('r')],
        [sql`UPDATE effecttea_projections SET version = 0 WHERE name = 'Receiver' AND id = 'r'`, store.query({ limit: all })],
        [
          sql`INSERT INTO effecttea_entity_keys ${
            sql.insert({
              name: 'Receiver',
              id: 'r',
              key: 'ask',
              parameter: '',
              incarnation: -1,
              version: 1,
              work: '{"_tag":"Operation","operation":{"_tag":"Ask"}}',
              delivery: 'Idempotent',
            })
          }`,
          store.load('r'),
        ],
        [sql`UPDATE effecttea_entities SET incarnations = -1 WHERE name = 'Receiver' AND id = 'r'`, store.load('r')],
        [sql`UPDATE effecttea_mailbox SET incarnation = -1 WHERE name = 'Receiver' AND id = 'r'`, store.load('r')],
        [sql`UPDATE effecttea_mailbox SET version = 0 WHERE name = 'Receiver' AND id = 'r'`, store.load('r')],
      ] as const
      for (const [index, [breaking, reading]] of broken.entries()) {
        // Broken and read in a transaction that fails with what the reading gave, so that nothing of it stays.
        const exit = yield* Effect.flip(sql.withTransaction(
          Effect.andThen(breaking, Effect.flatMap(Effect.exit<unknown, never, never>(reading), Effect.fail)),
        ))
        // PostgreSQL refuses by the types of its columns some rows SQLite holds, such as a time that is no number.
        if (!Exit.isExit(exit) && dialectOf(sql) === 'pg') continue
        expect([index, Exit.isExit(exit) && exit._tag]).toEqual([index, 'Failure'])
        if (Exit.isExit(exit) && exit._tag === 'Failure') {
          expect(String(Cause.squash(exit.cause))).toContain('no row the runtime writes')
        }
      }
      // A write runs outside a transaction of the client, so the test mends the row it broke.
      yield* sql`UPDATE effecttea_entities SET version = 0 WHERE name = 'Receiver' AND id = 'r'`
      expect(yield* diesWith(pageOf(store, ''))).toContain('no row the runtime writes')
      yield* sql`UPDATE effecttea_entities SET version = 1 WHERE name = 'Receiver' AND id = 'r'`
      yield* sql`UPDATE effecttea_mailbox SET seq = -5 WHERE name = 'Receiver' AND id = 'r'`
      expect(yield* diesWith(store.write('r', written({ queued: [internal('two')] }), 0)))
        .toContain('no row the runtime writes')
      expect((yield* store.load('r'))?.mailbox.map((envelope) => envelope.message)).toEqual(['one'])
    }).pipe(Effect.orDie)))

// The waker reads a timer's time as an integer of milliseconds within 2^53. A time an operator writes by hand that
// the waker would not read would stop its entity's timers, so the table refuses it as it is written.
test('the table refuses a timer’s time the waker would not read, on both dialects', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      const row = (due: unknown) =>
        sql`INSERT INTO effecttea_entity_keys ${
          sql.insert({
            name: 'Receiver',
            id: 'r',
            key: 'ring',
            parameter: '',
            incarnation: 1,
            version: 1,
            work: '{"_tag":"Timer","at":1,"message":"rang"}',
            delivery: null,
            due: due as never,
          })
        }`
      // Each row is written in a transaction rolled back, so that one taken leaves no row under the key.
      const taken = (due: unknown) =>
        Effect.map(Effect.flip(sql.withTransaction(Effect.andThen(row(due), Effect.fail('taken' as const)))), (end) =>
          end === 'taken')
      // A server of PostgreSQL rounds a double given a column of integers, where PGlite refuses it, and the waker
      // reads the integer. So a time that is no integer is written on SQLite alone.
      const times = [
        'soon',
        BigInt(Number.MAX_SAFE_INTEGER) + 1n,
        -BigInt(Number.MAX_SAFE_INTEGER) - 1n,
        ...(dialectOf(sql) === 'sqlite' ? [1.5] : []),
      ]
      const refused: Array<unknown> = []
      for (const due of times) if (!(yield* taken(due))) refused.push(due)
      expect(refused).toEqual(times)
      yield* row(Number.MAX_SAFE_INTEGER)
      expect((yield* store.due(0)).next).toBe(Number.MAX_SAFE_INTEGER)
    }).pipe(Effect.orDie)))

// A request is read by the key of its table, whoever sent it and whatever version wrote its reply.
test('a reply is read by the key of its table', () =>
  database((sql) =>
    Effect.gen(function*() {
      const plan = (query: string) =>
        Effect.map(sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${query}`), (rows) =>
          rows.map(({ detail }) => detail).join(' '))
      expect(
        yield* plan(`SELECT request, tag, version, reason FROM effecttea_replies
                     WHERE name = 'Receiver' AND id = 'r' AND request = '{}'`),
      ).toContain('USING INDEX sqlite_autoindex_effecttea_replies_1 (name=? AND id=? AND request=?)')
    }).pipe(Effect.orDie), ['sqlite']))

// The tables of an application may sit in the runtime's database, so every object the runtime makes is named with
// `effecttea_`, SQLite's own excepted.
test('every table, index, trigger and function the runtime makes is named with effecttea_', () =>
  database((sql) =>
    Effect.gen(function*() {
      yield* writable(ranked, sql).indexed
      yield* writable(receiver, sql).write('r', created(), 0)
      const names = dialectOf(sql) === 'sqlite'
        ? yield* sql<{ name: string }>`
          SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_autoindex_effecttea_%' AND name <> 'sqlite_sequence'
        `
        : yield* sql<{ name: string }>`
          SELECT relname AS name FROM pg_class WHERE relnamespace = current_schema()::regnamespace
          UNION ALL SELECT proname FROM pg_proc WHERE pronamespace = current_schema()::regnamespace
          UNION ALL SELECT tgname FROM pg_trigger WHERE NOT tgisinternal
        `
      expect(names.length).toBeGreaterThan(12)
      expect(names.map(({ name }) => name).filter((name) => !name.startsWith('effecttea_'))).toEqual([])
    }).pipe(Effect.orDie)))

// Within an operator's transaction the migrations were a savepoint. On PostgreSQL its lock came after the caller's
// snapshot, which a second launch could read without the history the first had committed: bug 51 of the roadmap.
test('createTables dies within a transaction of its client and makes nothing, and runs outside one', () =>
  onEach(['sqlite', 'pg'], (dialect) =>
    Effect.runPromise(
      Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        expect(yield* diesWith(sql.withTransaction(createTables([])))).toBe(
          'the call runs within a transaction of the client of the runtime',
        )
        const made = dialect === 'sqlite'
          ? yield* sql`SELECT name FROM sqlite_master WHERE name LIKE 'effecttea%'`
          : yield* sql`SELECT relname FROM pg_class WHERE relname LIKE 'effecttea%'`
        expect(made).toEqual([])
        expect(yield* diesWith(tablesMade)).toBe('the tables are not made: a launch makes them, and so does createTables')
        yield* createTables([])
        yield* tablesMade
      }).pipe(Effect.provide(client(dialect)), Effect.orDie),
    )))

test('createTables makes the indexes of the programs it is given, and refuses a program before it makes anything', () =>
  onEach(['sqlite', 'pg'], (dialect) =>
    Effect.runPromise(
      Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        const made = Effect.map(
          dialect === 'sqlite'
            ? sql<{ name: string }>`SELECT name FROM sqlite_master WHERE name LIKE 'effecttea%'`
            : sql<{ name: string }>`SELECT relname AS name FROM pg_class WHERE relname LIKE 'effecttea%'`,
          (rows) => rows.map(({ name }) => name),
        )
        expect(yield* diesWith(createTables([ranked, { ...ranked, name: '' }]))).toContain('name')
        expect(yield* made).toEqual([])
        yield* createTables([])
        const tables = yield* made
        // Run again, it makes what is missing and nothing twice.
        yield* createTables([ranked])
        yield* createTables([ranked])
        expect((yield* made).filter((name) => !tables.includes(name)))
          .toEqual(
            Object.entries(ranked.indexes).map(([index, { type }]) =>
              expect.stringMatching(new RegExp(`^effecttea_projections ${ranked.name} ${index} ${type} by id [0-9a-f]{12}$`))
            ),
          )
      }).pipe(Effect.provide(client(dialect)), Effect.orDie),
    )))

// `Migrator` locks its table against every reader before it looks for a migration to run, and the making of an index
// locks the read model against every write. So a launch on tables that are made asks for neither.
test('createTables on tables and indexes that are made takes no lock and makes nothing', () =>
  onEach(['pg'], (dialect) =>
    Effect.runPromise(
      Effect.gen(function*() {
        yield* createTables([ranked])
        const ran: Array<string> = []
        const recording: Statement.Transformer = (statement) =>
          Effect.sync(() => {
            ran.push(statement.compile()[0].trim())
            return statement
          })
        yield* Effect.provideService(createTables([ranked]), Statement.CurrentTransformer, recording)
        expect(ran.length).toBeGreaterThan(3)
        expect(ran.filter((text) => !text.startsWith('SELECT'))).toEqual([])
      }).pipe(Effect.provide(client(dialect)), Effect.orDie),
    )))

// No statement of the storage names a schema, so a client whose search_path names one puts every object there.
test('on PostgreSQL every object the runtime makes is in the schema its client’s search_path names', () =>
  Effect.runPromise(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE SCHEMA runtime`
      yield* sql`SET search_path TO runtime`
      yield* migrate
      yield* writable(ranked, sql).indexed
      yield* writable(receiver, sql).write('r', created(), 0)
      const placed = yield* sql<{ schema: string; name: string }>`
        SELECT nspname AS schema, relname AS name FROM pg_class JOIN pg_namespace ON pg_namespace.oid = relnamespace
        WHERE starts_with(relname, 'effecttea_')
        UNION ALL SELECT nspname, proname FROM pg_proc JOIN pg_namespace ON pg_namespace.oid = pronamespace
        WHERE starts_with(proname, 'effecttea_')
        UNION ALL SELECT nspname, tgname FROM pg_trigger JOIN pg_class ON pg_class.oid = tgrelid
        JOIN pg_namespace ON pg_namespace.oid = relnamespace WHERE NOT tgisinternal
      `
      expect(placed.length).toBeGreaterThan(16)
      expect(placed.filter(({ schema }) => schema !== 'runtime')).toEqual([])
    }).pipe(Effect.provide(session), Effect.orDie),
  ))

// `Migrator` is given its table unnamed, since `sql` splits a name at each dot.
test('on PostgreSQL a launch makes the tables in a schema whose name holds a dot', () =>
  Effect.runPromise(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE SCHEMA "run.time"`
      yield* sql`SET search_path TO "run.time"`
      yield* migrate
      yield* tablesMade
      yield* writable(receiver, sql).write('r', created(), 0)
      expect((yield* objectsIn(sql, 'run.time')).length).toBeGreaterThan(16)
    }).pipe(Effect.provide(session), Effect.orDie),
  ))

/** The objects of PostgreSQL in `schema`: its relations and its functions. */
const objectsIn = (sql: SqlClient.SqlClient, schema: string) =>
  sql<{ name: string }>`
    SELECT relname AS name FROM pg_class JOIN pg_namespace ON pg_namespace.oid = relnamespace WHERE nspname = ${schema}
    UNION ALL SELECT proname FROM pg_proc JOIN pg_namespace ON pg_namespace.oid = pronamespace WHERE nspname = ${schema}
  `

/** The message `effect` dies with, or null where it does not die. */
const diesWith = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) => {
    const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    return cause instanceof Error ? cause.message : null
  })

// `Migrator` finds `effecttea_migrations` in `public`, and the schema the search_path names first would be given no
// table. Named with that schema, it made a second set of tables, empty, there. The launch dies before `Migrator`
// makes its table, and makes nothing in either schema.
test('on PostgreSQL a launch dies where a schema further on the search_path holds the tables, and makes nothing', () =>
  Effect.runPromise(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* migrate
      const held = (yield* objectsIn(sql, 'public')).length
      yield* sql`CREATE SCHEMA runtime`
      yield* sql`SET search_path TO runtime, public`
      expect(yield* diesWith(migrate)).toBe(
        "the tables are in the schema 'public', and the search_path names 'runtime' before it, where a launch would " +
          "make tables of its own: set the role's search_path to the schema that holds the tables, or move the " +
          "tables into 'runtime', or, where they are another application's, set it to 'runtime' alone",
      )
      expect(yield* objectsIn(sql, 'runtime')).toEqual([])
      expect((yield* objectsIn(sql, 'public')).length).toBe(held)
      // With the search_path set to the schema that holds the tables, the launch runs on them.
      yield* sql`SET search_path TO public`
      yield* migrate
    }).pipe(Effect.provide(session), Effect.orDie),
  ))

// Under the default search_path, a schema of the role's name made after the tables moves `current_schema()` in front
// of `public`. With the history named in `current_schema()`, the launch made new tables there, and the runtime read
// them, empty, with no error: bug 41 of the roadmap.
test('on PostgreSQL a schema of the role’s name made after the tables makes the launch die, with the entities kept', () =>
  Effect.runPromise(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* sql`SET search_path TO "$user", public`
      yield* migrate
      yield* writable(receiver, sql).write('r', created(), 0)
      expect(yield* sql`SELECT current_schema() AS schema`).toEqual([{ schema: 'public' }])
      // An operator, or the application, makes a schema for the role, as `CREATE SCHEMA AUTHORIZATION` names it.
      yield* sql`CREATE SCHEMA AUTHORIZATION CURRENT_USER`
      const role = (yield* sql<{ role: string }>`SELECT current_user AS role`)[0]?.role ?? ''
      expect(yield* diesWith(migrate)).toContain(
        `the tables are in the schema 'public', and the search_path names '${role}' before it`,
      )
      expect(yield* objectsIn(sql, role)).toEqual([])
      yield* sql`SET search_path TO public`
      expect((yield* writable(receiver, sql).load('r')) === null).toBe(false)
    }).pipe(Effect.provide(session), Effect.orDie),
  ))

// With a `search_path` that no longer named the schema of the tables, a launch made a set of empty tables, and the server
// served none of the entities stored, with no error.
test('on PostgreSQL a launch dies where another schema holds tables that its role may write, and createTables makes a second set', () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* tablesForLaunch
    yield* writable(receiver, sql).write('r', created(), 0)
    yield* sql`CREATE SCHEMA runtime`
    yield* sql`SET search_path TO runtime`
    expect(yield* diesWith(tablesForLaunch)).toBe(
      "the schema 'runtime', the first of the search_path, holds no tables of the runtime, and the client's role may " +
        "write those of 'public': set the search_path to the schema that holds the entities of this application, or make " +
        'tables apart from those with createTables',
    )
    expect(yield* objectsIn(sql, 'runtime')).toEqual([])
    // A check is told as the launch is, and so is whoever names a schema that does not exist.
    expect(yield* diesWith(tablesMade)).toContain("the client's role may write those of 'public'")
    yield* sql`SET search_path TO typo`
    for (const making of [tablesForLaunch, createTables([])]) {
      expect(yield* diesWith(making)).toBe(
        "the search_path names no schema that the client's role may use, and the role may write the tables of 'public': " +
          'set it to the schema of the tables, which has to exist, and on which the role needs USAGE. The owner of the ' +
          'schema makes the tables with createTables',
      )
    }
    yield* sql`SET search_path TO runtime`
    // `createTables` is asked for by name, and a launch then runs on what it made, as on the first set.
    const logged: Array<unknown> = []
    const logger = Logger.make(({ logLevel, message }) => void logged.push(logLevel, message))
    yield* Effect.provide(Effect.andThen(createTables([]), createTables([])), Logger.layer([logger]))
    expect(logged).toEqual(['Warn', [
      "the schema 'runtime', the first of the search_path, holds no tables of the runtime, and the client's role may " +
      "write those of 'public': createTables makes tables apart from those, with no entity",
    ]])
    yield* tablesForLaunch
    expect(yield* writable(receiver, sql).load('r')).toBeNull()
    yield* sql`SET search_path TO public`
    yield* tablesForLaunch
    expect(yield* writable(receiver, sql).load('r')).not.toBeNull()
  }).pipe(Effect.provide(session), Effect.orDie, Effect.runPromise))

// The guide has two applications on one database take a role and a schema each.
test('on PostgreSQL a launch makes its tables where another schema holds tables that its role may not write', () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const role = `effecttea_apart_${process.pid}`
    yield* tablesForLaunch
    yield* sql.unsafe(`CREATE ROLE ${role}`)
    yield* Effect.gen(function*() {
      yield* sql.unsafe(`CREATE SCHEMA runtime AUTHORIZATION ${role}`)
      yield* sql`SET search_path TO runtime`
      const asRole = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.ensuring(Effect.andThen(sql.unsafe(`SET ROLE ${role}`), effect), Effect.orDie(sql`RESET ROLE`))
      // A role that reads the tables, as for a report, is no server of theirs. One that writes them is.
      yield* sql.unsafe(`GRANT UPDATE ON public.effecttea_launch TO ${role}`)
      expect(yield* asRole(diesWith(tablesForLaunch))).toContain("the client's role may write those of 'public'")
      yield* sql.unsafe(`REVOKE UPDATE ON public.effecttea_launch FROM ${role}`)
      yield* sql.unsafe(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role}`)
      yield* asRole(tablesForLaunch)
      expect((yield* objectsIn(sql, 'runtime')).length).toBeGreaterThan(16)
    }).pipe(Effect.ensuring(Effect.orDie(Effect.andThen(sql.unsafe(`DROP OWNED BY ${role} CASCADE`), sql.unsafe(`DROP ROLE ${role}`)))))
  }).pipe(Effect.provide(session), Effect.orDie, Effect.runPromise))

// `tablesMade` reads the tables a launch would read, so it dies where the launch dies, before it reads the history.
test('on PostgreSQL tablesMade dies where a schema further on the search_path holds the tables', () =>
  Effect.runPromise(
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* migrate
      yield* tablesMade
      yield* sql`CREATE SCHEMA runtime`
      yield* sql`SET search_path TO runtime, public`
      expect(yield* diesWith(tablesMade)).toContain("the tables are in the schema 'public'")
    }).pipe(Effect.provide(session), Effect.orDie),
  ))

// Without the prefix, a launch took an application's `versions` for its own and gave it a column, and a rename moved
// the rows of its `consumers`.
test('a launch leaves alone the tables of an application named as the runtime once named its own', () =>
  database((sql) =>
    Effect.gen(function*() {
      yield* sql`CREATE TABLE versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)`
      yield* sql`CREATE TABLE consumers (name TEXT NOT NULL)`
      yield* sql`CREATE TABLE log (level TEXT NOT NULL, message TEXT NOT NULL)`
      yield* sql`INSERT INTO versions VALUES ('Receiver', 7)`
      yield* sql`INSERT INTO consumers VALUES ('Receiver')`
      yield* sql`INSERT INTO log VALUES ('info', 'started')`
      const columns = (table: string) => columnsOf(sql, table)
      yield* Effect.provideService(createTables([]), SqlClient.SqlClient, sql)
      yield* writable(receiver, sql).write('r', created(), 0)
      expect(yield* columns('versions')).toEqual([{ name: 'name' }, { name: 'version' }])
      expect(yield* columns('consumers')).toEqual([{ name: 'name' }])
      expect(yield* columns('log')).toEqual([{ name: 'level' }, { name: 'message' }])
      expect(yield* sql`SELECT name, version FROM versions`).toEqual([{ name: 'Receiver', version: 7 }])
      expect(yield* sql`SELECT name FROM consumers`).toEqual([{ name: 'Receiver' }])
      expect(yield* sql`SELECT level, message FROM log`).toEqual([{ level: 'info', message: 'started' }])
    }).pipe(Effect.orDie)))

// With `IF NOT EXISTS`, a launch took a table of the application under one of the runtime's names for its own. The
// migration runs in one transaction with the table of `Migrator`, so the objects made before the clash go with it.
for (const kind of ['table', 'view']) test(`a launch on a database that holds a ${kind} named as one of the runtime’s dies, and leaves no object of its own`, () =>
  onEach(['sqlite', 'pg'], (dialect) =>
    Effect.runPromise(
      Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        if (kind === 'view') yield* sql`CREATE VIEW effecttea_answers AS SELECT 'Receiver' AS name`
        else {
          yield* sql`CREATE TABLE effecttea_answers (name TEXT NOT NULL)`
          yield* sql`INSERT INTO effecttea_answers VALUES ('Receiver')`
        }
        const launched = yield* Effect.exit(createTables([]))
        expect(Exit.isFailure(launched) ? String(launched.cause) : null).toContain('effecttea_answers')
        const names = dialect === 'sqlite'
          ? yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE name <> 'sqlite_sequence' ORDER BY name`
          : yield* sql<{ name: string }>`
            SELECT relname AS name FROM pg_class WHERE relnamespace = current_schema()::regnamespace
            UNION ALL SELECT proname FROM pg_proc WHERE pronamespace = current_schema()::regnamespace
            UNION ALL SELECT tgname FROM pg_trigger WHERE NOT tgisinternal
            ORDER BY name
          `
        expect(names.map(({ name }) => name).filter((name) => !name.endsWith('_pkey') && !name.endsWith('_seq')))
          .toEqual(['effecttea_answers'])
        expect(yield* sql`SELECT name FROM effecttea_answers`).toEqual([{ name: 'Receiver' }])
      }).pipe(Effect.provide(client(dialect)), Effect.orDie),
    )))

// `Migrator` makes `effecttea_migrations` before its own transaction. Left by a launch that died, it told a launch in a
// schema put in front that the tables were in the schema behind.
test('a launch that died on a name the application holds holds back no launch in another schema', () =>
  Effect.runPromise(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE effecttea_answers (x TEXT)`
    expect(Exit.isFailure(yield* Effect.exit(createTables([])))).toBe(true)
    yield* sql`CREATE SCHEMA runtime`
    yield* sql`SET search_path TO runtime, public`
    yield* createTables([])
    expect((yield* objectsIn(sql, 'runtime')).length).toBeGreaterThan(16)
  }).pipe(Effect.provide(session), Effect.orDie)))

// The transactions of the application may begin by a `BeginTransaction` of its own, which reached the runtime's writes.
// Two connections of one file tell when a write takes the one writer: a write beside it is refused from then on.
test('on SQLite a write takes the one writer as it begins, however its caller begins, and a reading never waits for it', () => {
  const folder = mkdtempSync(join(tmpdir(), 'effecttea-begin-'))
  const opened = Effect.map(
    Layer.build(SqliteClient.layer({ filename: join(folder, 'one.db'), busyTimeout: 1 })),
    (context) => Context.get(context, SqlClient.SqlClient),
  )
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const one = yield* opened
    const other = yield* opened
    yield* Effect.provideService(createTables([]), SqlClient.SqlClient, one)
    yield* one`CREATE TABLE beside (name TEXT)`
    const beside = Effect.exit(other`INSERT INTO beside (name) VALUES ('other')`)
    // The gate of a write only reads before it runs the body, so the writer is held by the beginning alone.
    const written = storage(receiver, one).writing(null, null, () => beside)
    const refused = yield* Effect.provideService(written, SqlClient.BeginTransaction, 'BEGIN')
    expect(Exit.isFailure(refused)).toBe(true)
    expect(Exit.isSuccess(yield* beside)).toBe(true)
    expect(yield* one.withTransaction(Effect.andThen(one`DELETE FROM beside`, storage(receiver, other).suspended))).toEqual([])
  }))).finally(() => rmSync(folder, { recursive: true }))
})

// A table and an index share one namespace on both dialects, so a table of the application under the name of any
// table or index the first migration makes must make the launch die, and not only under `effecttea_answers`.
test('a launch dies on a table of the application under the name of any table or index the runtime makes', () =>
  onEach(['sqlite', 'pg'], async (dialect) => {
    const relations = (sql: SqlClient.SqlClient) =>
      dialect === 'sqlite'
        ? sql<{ name: string }>`
          SELECT name FROM sqlite_master WHERE type IN ('table', 'index') AND name LIKE 'effecttea\\_%' ESCAPE '\\'
          ORDER BY name
        `
        : sql<{ name: string }>`
          SELECT relname AS name FROM pg_class WHERE relnamespace = current_schema()::regnamespace
            AND relkind IN ('r', 'i') AND relname LIKE 'effecttea\\_%' AND relname NOT LIKE '%\\_pkey'
          ORDER BY name
        `
    const made = await Effect.runPromise(
      Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        yield* createTables([])
        // `effecttea_migrations` comes first, so that `bun test` tries it: `Migrator` makes it, before the migration.
        const names = (yield* relations(sql)).map(({ name }) => name)
        return ['effecttea_migrations', ...names.filter((name) => name !== 'effecttea_migrations')]
      }).pipe(Effect.provide(client(dialect)), Effect.orDie),
    )
    expect(made.length).toBeGreaterThan(10)
    // `bun test` tries one name in four, from the first, within its budget, and a release every name.
    for (const name of made.filter((_, at) => Bun.env['SCHEDULES'] === 'all' || at % 4 === 0)) {
      const died = await Effect.runPromise(
        Effect.gen(function*() {
          const sql = yield* SqlClient.SqlClient
          yield* sql.unsafe(`CREATE TABLE "${name}" (x TEXT)`)
          const launched = yield* Effect.exit(createTables([]))
          return Exit.isFailure(launched)
        }).pipe(Effect.provide(client(dialect)), Effect.orDie),
      )
      expect({ name, died }).toEqual({ name, died: true })
    }
  }), 120_000)

// PostgreSQL compares text by the collation of its column, and the database's own may order by language. Every text
// column the storage makes is `C`, which compares bytes as SQLite's `BINARY` does. PGlite's database is `C` itself,
// so the order of the read model's ids is the same without the collation, and the test reads it off the columns.
test('on PostgreSQL every text column the storage makes compares bytes', () =>
  database((sql) =>
    Effect.gen(function*() {
      yield* writable(ranked, sql).indexed
      // `effecttea_migrations` is made by `Migrator`, and nothing of the runtime compares its text.
      const columns = yield* sql<{ table_name: string; column_name: string; collation_name: string | null }>`
        SELECT table_name, column_name, collation_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND data_type = 'text' AND table_name <> 'effecttea_migrations'
      `
      expect(columns.length).toBeGreaterThan(0)
      expect(columns.filter((column) => column.collation_name !== 'C')).toEqual([])
    }).pipe(Effect.orDie), ['pg']))

// The indexes the database holds for the program Ranked once it is deployed twice with these indexes.
const madeOf = (sql: SqlClient.SqlClient, indexes: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    const program = {
      ...ranked,
      indexes: Object.fromEntries(indexes.map((index) => [index, ranked.indexes.rank])),
    } as unknown as Program<Ranked>
    yield* writable(program, sql).indexed
    yield* writable(program, sql).indexed
    return yield* dialectOf(sql) === 'sqlite'
      ? sql<{ sql: string }>`SELECT sql FROM sqlite_master WHERE name LIKE 'effecttea_projections Ranked %'`
      : sql<{ sql: string }>`SELECT indexdef AS sql FROM pg_indexes WHERE schemaname = current_schema()
          AND indexname LIKE 'effecttea_projections Ranked %'`
  }).pipe(Effect.orDie)

// SQLite compares the names of indexes without case. A version that renames an index by its case alone declares one of
// the two, so no check of a program sees both.
test('two names of an index that differ by case make two indexes, declared together or by two versions', () =>
  database((sql) =>
    Effect.gen(function*() {
      expect(yield* madeOf(sql, ['duedate', 'dueDate'])).toHaveLength(2)
      expect(yield* madeOf(sql, ['duedate', 'dueDate', 'DUEDATE'])).toHaveLength(3)
      const made = yield* madeOf(sql, ['DueDate'])
      expect(made.filter((index) => index.sql.includes('DueDate') && index.sql.includes('indexes'))).not.toEqual([])
      expect(made).toHaveLength(4)
    })))

// `null` without quotes is no text in a path of PostgreSQL.
test('an index named null, in any case, holds its values', () =>
  database((sql) =>
    Effect.gen(function*() {
      const indexes = { null: ranked.indexes.rank, NULL: ranked.indexes.rank }
      const store = writable<Sorted>({ ...ranked, indexes } as unknown as Program<Sorted>, sql)
      yield* store.indexed
      yield* store.write('a', created({ shown: { projection: '2', indexes: { null: 2, NULL: 3 } } }), 0)
      for (const [name, value] of [['null', 2], ['NULL', 3]] as const) {
        const where = [{ index: name, is: '=', value }] as unknown as Query<Sorted>['where'] & {}
        expect((yield* store.query({ limit: all, where })).map(({ id }) => id)).toEqual(['a'])
      }
    }).pipe(Effect.orDie)))

// PostgreSQL keeps the first 63 bytes of a name. Two indexes whose long names share their first bytes are two
// indexes, each named by the digest of its whole name.
test('two long names of indexes that share their first bytes name two indexes', () =>
  database((sql) =>
    Effect.gen(function*() {
      const long = 'a'.repeat(60)
      expect(yield* madeOf(sql, [`${long}1`, `${long}2`])).toHaveLength(2)
    })))

// PostgreSQL uses an index of an expression only where the statement writes the expression as the index does. The
// test records the statements the storage runs, and reads the plan of each with every other plan turned off: a scan
// of the whole table, a bitmap and a sort, which the planner prefers on three rows. An index that serves a page
// holds its order, so that no plan sorts.
test('on PostgreSQL a page and a reply are read by their indexes', () =>
  database((sql) =>
    Effect.gen(function*() {
      const plans = <A>(reading: Effect.Effect<A>) =>
        Effect.gen(function*() {
          const ran: Array<readonly [string, ReadonlyArray<unknown>]> = []
          const record: Statement.Transformer = (statement) =>
            Effect.sync(() => {
              ran.push(statement.compile())
              return statement
            })
          yield* Effect.provideService(reading, Statement.CurrentTransformer, record)
          const read: Array<string> = []
          yield* sql.withTransaction(Effect.gen(function*() {
            yield* sql`SET LOCAL enable_seqscan = off`
            yield* sql`SET LOCAL enable_bitmapscan = off`
            yield* sql`SET LOCAL enable_sort = off`
            for (const [text, params] of ran) {
              if (!text.trimStart().startsWith('SELECT')) continue
              const plan = yield* sql.unsafe<{ 'QUERY PLAN': string }>(`EXPLAIN ${text}`, params)
              read.push(plan.map((line) => line['QUERY PLAN']).join('\n'))
            }
          }))
          return read
        })
      // An index of each type has an expression of its own, and each page is read past a value and past a null.
      for (const [program, low, high] of [[ranked, 1, 2], [worded, 'a', 'x'], [flagged, false, true]] as const) {
        const store = writable<Sorted>(program, sql)
        yield* store.indexed
        for (const [id, rank] of [['a', low], ['b', high], ['c', null]] as const) {
          yield* store.write(id, created({ shown: { projection: id, indexes: { rank } } }), 0)
        }
        const type = program.indexes.rank.type
        const page = new RegExp(`Index (Only )?Scan (Backward )?using "effecttea_projections ${program.name} rank ${type} by id [0-9a-f]{12}"`)
        const pages = [
          ...yield* plans(store.query({ limit: all, order: { index: 'rank' }, after: { id: 'a', indexes: { rank: low } } })),
          ...yield* plans(store.query({ limit: all, order: { index: 'rank' }, after: { id: 'c', indexes: { rank: null } } })),
          ...yield* plans(
            store.query({ limit: all, order: { index: 'rank', descending: true }, after: { id: 'b', indexes: { rank: high } } }),
          ),
        ]
        expect(pages.length).toBeGreaterThan(5)
        for (const plan of pages) {
          expect(plan).toMatch(page)
          expect(plan).not.toContain('Sort')
        }
      }
      const replies = yield* plans(writable(receiver, sql).reply('r', { _tag: 'Caller', id: 'x' }, 0))
      expect(replies.at(-1)).toContain('effecttea_replies_pkey')
    }).pipe(Effect.orDie), ['pg']))

/**
 * Version 2 of the receiver, which marks what it reads of version 1: each kind of value is read through a migration
 * of its own, and a row version 2 wrote is read with no mark.
 */
const marked: Program<T> = {
  ...receiver,
  migrations: [{
    state: (json) => ({ ...json as Readonly<Record<string, Json>>, last: 'migrated' }),
    internal: (json) => `${String(json)} (internal)`,
    projection: (json) => `${String(json)} (projection)`,
  }],
}

/** The rows of a creation with a timer under way and two completions queued. */
const busy = created({
  keys: [{ key: { name: 'ask' }, incarnation: 1, work: { _tag: 'Timer', at: 0, message: 'rang' }, delivery: null, due: 0 }],
  queued: [internal('hello'), internal('done')],
})

test('a version reads through its migrations the work and the mailbox another version wrote', () =>
  database((sql) =>
    Effect.gen(function*() {
      const first = writable(receiver, sql)
      yield* first.write('r', busy, 0)
      const after = writable(marked, sql)
      const stored = yield* after.load('r')
      const work = stored?.keys[Machine.keyText({ name: 'ask' })]?.work
      expect(work !== undefined && isTimer(work) ? work.message : null).toBe('rang (internal)')
      expect(stored?.mailbox.map(({ message }) => message)).toEqual(['hello (internal)', 'done (internal)'])
      expect(stored?.state).toEqual({ last: 'migrated' })
      // A read gives the row through the projection's migrations, as a query does.
      expect(yield* after.projected('r')).toEqual({ step: 1, projection: 'start (projection)' })
      expect(yield* after.query({ limit: all }))
        .toEqual([{ id: 'r', step: 1, projection: 'start (projection)', indexes: {} }])
    })))

// `reindex` reads a page and writes its rows in one transaction, so a step of an entity of the page lands before the
// reading or after the writing, and its row stands.
test('a step that comes between the reading of reindex and its writes waits for them, and leaves its own row', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      for (const id of ['a', 'b']) yield* store.write(id, created({ entity: { state: { last: 'x' }, creation } }), 0)
      const read = yield* Deferred.make<void>()
      // A step holds the lock of its entity.
      const step = yield* Effect.forkChild(Effect.andThen(
        Deferred.await(read),
        Effect.orDie(store.writing(null, 'b', (to) => to.write('b', written({
          entity: { state: { last: 'y' }, creation },
          shown: { projection: 'y', indexes: {} },
          published: { kind: 'Inbound', message: 'y', projection: 'y' },
        }), 0))),
      ))
      // The first row is written once the page is read, and the step is given the time to land between the two.
      const stepping: Statement.Transformer = (statement) =>
        statement.compile()[0].includes('INSERT INTO effecttea_projections')
          ? Deferred.succeed(read, undefined).pipe(Effect.andThen(Effect.sleep(50)), Effect.as(statement))
          : Effect.succeed(statement)
      const reindexed = yield* Effect.provideService(pageOf(store, ''), Statement.CurrentTransformer, stepping)
      expect(reindexed).toEqual({ written: 2, failed: [], next: null })
      yield* Fiber.join(step)
      expect((yield* store.query({ limit: all })).map(({ id, step, projection }) => [id, step, projection]))
        .toEqual([['a', 1, 'x'], ['b', 2, 'y']])
    })))

// What the program computes of a row leaves that entity's row, and what the runtime throws fails the call.
test('reindex passes over a state a migration or the schema dies on, and fails on a text that is no JSON', () =>
  database((sql) =>
    Effect.gen(function*() {
      const first = writable(receiver, sql)
      for (const id of ['a', 'b', 'c']) {
        yield* first.write(id, created({ entity: { state: { last: id }, creation } }), 0)
      }
      // Version 2 dies on 'b' in its migration, and migrates 'c' to a state its schema refuses.
      const dying: Program<T> = {
        ...receiver,
        migrations: [{
          state: (json) => {
            const { last } = json as Readonly<{ last: string }>
            if (last === 'b') throw new Error('the migration dies')
            return last === 'c' ? { last: 3 } : json
          },
        }],
      }
      const after = writable(dying, sql)
      const reindexed = yield* pageOf(after, '')
      expect(reindexed.written).toBe(1)
      expect(reindexed.failed.map(({ id }) => id)).toEqual(['b', 'c'])
      expect(reindexed.failed[0]?.cause).toBe('Error: the migration dies')
      // The rows passed over are the ones version 1 wrote.
      expect(yield* after.query({ limit: all })).toEqual([
        { id: 'a', step: 1, projection: 'a', indexes: {} },
        { id: 'b', step: 1, projection: 'start', indexes: {} },
        { id: 'c', step: 1, projection: 'start', indexes: {} },
      ])
      yield* sql`UPDATE effecttea_entities SET state = 'no json' WHERE name = 'Receiver' AND id = 'a'`
      const exit = yield* Effect.exit(pageOf(after, ''))
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause) instanceof SyntaxError).toBe(true)
    }).pipe(Effect.orDie)))

// The projection of a state is encoded as the row is computed, so one that does not encode is the program's too.
test('reindex passes over a state whose projection does not encode, names it, and writes the rest', () =>
  database((sql) =>
    Effect.gen(function*() {
      const first = writable(receiver, sql)
      for (const id of ['a', 'b', 'c']) {
        yield* first.write(id, created({ entity: { state: { last: id === 'b' ? '' : id }, creation } }), 0)
      }
      const strict: Program<T> = { ...receiver, schemas: { ...receiver.schemas, projection: Schema.NonEmptyString } }
      const after = writable(strict, sql)
      const reindexed = yield* pageOf(after, '')
      expect(reindexed.written).toBe(2)
      expect(reindexed.failed.map(({ id }) => id)).toEqual(['b'])
      expect(reindexed.failed[0]?.cause).toContain('projection')
      expect((yield* after.query({ limit: all })).map(({ id, projection }) => [id, projection]))
        .toEqual([['a', 'a'], ['b', 'start'], ['c', 'c']])
    }).pipe(Effect.orDie)))

test('a query by an index the program does not declare dies, naming it', () =>
  database((sql) =>
    Effect.gen(function*() {
      // A name is written into the query as it is, so only the program's own are: the types say so, and a cast
      // that passes them still reaches nothing.
      for (
        const query of [{ limit: all, where: [{ index: 'nope', is: '=', value: 1 }] }, { limit: all, order: { index: 'nope' } }]
      ) {
        const exit = yield* Effect.exit(Effect.suspend(() => writable(receiver, sql).query(query as never)))
        const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
        expect(cause instanceof Error && cause.message).toBe("'nope' is no index of the program 'Receiver'")
      }
    })))

/** A receiver whose projection is its rank, as JSON: an index of numbers that tie and of nulls. */
type Ranked = Omit<T, 'index'> & { index: { rank: number | null } }
const ranked: Program<Ranked> = {
  ...(named('Ranked') as unknown as Program<Ranked>),
  indexes: { rank: index.number((projection) => JSON.parse(projection) as number | null) },
}

/** The same receiver ranked by a string. */
type Worded = Omit<T, 'index'> & { index: { rank: string | null } }
const worded: Program<Worded> = {
  ...(named('Worded') as unknown as Program<Worded>),
  indexes: { rank: index.string((projection) => JSON.parse(projection) as string | null) },
}

/** The same receiver ranked by a boolean. */
type Flagged = Omit<T, 'index'> & { index: { rank: boolean | null } }
const flagged: Program<Flagged> = {
  ...(named('Flagged') as unknown as Program<Flagged>),
  indexes: { rank: index.boolean((projection) => JSON.parse(projection) as boolean | null) },
}

/** A receiver ranked by an index of any one type, for a test that holds of each. */
type Sorted = Omit<T, 'index'> & { index: { rank: Scalar } }

test('a row that moves between two pages is given where it stands: again past the last row, and not before it', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(ranked, sql)
      const ranking = (id: string, rank: number, write: (rows: Partial<Machine.Written>) => Machine.Written) =>
        store.write(id, write({ shown: { projection: JSON.stringify(rank), indexes: { rank } } }), 0)
      for (const [id, rank] of [['a', 1], ['b', 2], ['c', 3], ['d', 4]] as const) yield* ranking(id, rank, created)
      const query = { order: { index: 'rank' }, limit: 2 } as const
      const first = yield* store.query(query)
      yield* ranking('a', 5, written)
      yield* ranking('d', 0, written)
      const second = yield* store.query({ ...query, after: first[1] })
      expect([first, second].map((page) => page.map(({ id }) => id))).toEqual([['a', 'b'], ['c', 'a']])
    }).pipe(Effect.orDie)))

test('the tables hold the same columns, in the same order, on both dialects', async () => {
  const held: Array<ReadonlyArray<ReadonlyArray<string>>> = []
  await database((sql) =>
    Effect.gen(function*() {
      const tables = dialectOf(sql) === 'sqlite'
        ? sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'effecttea%'`
        : sql<{ name: string }>`
          SELECT table_name AS name FROM information_schema.tables
          WHERE table_schema = current_schema() AND table_name LIKE 'effecttea%'
        `
      const names = (yield* tables).map(({ name }) => name).sort()
      held.push(yield* Effect.forEach(names, (table) =>
        Effect.map(columnsOf(sql, table), (columns) => [table, ...columns.map(({ name }) => name)])))
    }).pipe(Effect.orDie))
  const [sqlite, pg] = held
  expect(sqlite?.map(([table]) => table)).toContain('effecttea_outbox')
  expect(pg).toEqual(sqlite)
})

test('a query pages past the last row it gave, through ties and nulls, in either order', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(ranked, sql)
      const ranks: Readonly<Record<string, number | null>> = { a: 2, b: null, c: 1, d: 2, e: null, f: 1, g: 2, h: 3 }
      for (const [id, rank] of Object.entries(ranks)) {
        const projection = JSON.stringify(rank)
        yield* store.write(id, created({ shown: { projection, indexes: { rank } } }), 0)
      }
      /** Every page of `query`, `limit` rows at a time, each read past the last row of the page before. */
      const paged = (query: Omit<Query<Ranked>, 'limit' | 'after'>, limit: number) =>
        Effect.gen(function*() {
          const ids: Array<string> = []
          let after: Found<Ranked> | undefined
          while (true) {
            const page = yield* store.query({ ...query, limit, after })
            ids.push(...page.map(({ id }) => id))
            after = page[page.length - 1]
            // A query that reads no row past its cursor would give the same page for ever.
            if (after === undefined || ids.length > Object.keys(ranks).length) return ids
          }
        })
      // A row that holds no value comes first, and the id breaks the ties: a descending order is the ascending one
      // reversed, ids included. A criterion leaves out the rows that hold no value.
      const orders = [
        [{}, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']],
        [{ order: { index: 'rank' } }, ['b', 'e', 'c', 'f', 'a', 'd', 'g', 'h']],
        [{ order: { index: 'rank', descending: true } }, ['h', 'g', 'd', 'a', 'f', 'c', 'e', 'b']],
        [{ order: { index: 'rank' }, where: [{ index: 'rank', is: '>=', value: 1 }] }, ['c', 'f', 'a', 'd', 'g', 'h']],
      ] as const
      for (const [query, ids] of orders) {
        expect(yield* store.query({ ...query, limit: all })).toHaveLength(ids.length)
        for (const limit of [1, 2, 3]) expect(yield* paged(query, limit)).toEqual([...ids])
      }
      // A row carries the indexes the query compared, as stored: the cursor is the row itself.
      expect((yield* store.query({ limit: 1, order: { index: 'rank' } }))[0]).toEqual({
        id: 'b',
        step: 1,
        projection: 'null',
        indexes: { rank: null },
      })
    })))

// The index holds the id after the value, so that each part of a page is a range of it.
test('an index of the program holds the value and the id', () =>
  database((sql) =>
    Effect.gen(function*() {
      const column = `json_extract(indexes, '$.rank.number')`
      yield* writable(ranked, sql).indexed
      const made = yield* sql<{ name: string; sql: string }>`
        SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name LIKE 'effecttea_projections %'
      `
      expect(made.map(({ name }) => name)).toEqual([
        expect.stringMatching(/^effecttea_projections Ranked rank number by id [0-9a-f]{12}$/),
      ])
      expect(made[0]?.sql).toBe(`CREATE INDEX "${made[0]?.name}" ON effecttea_projections (name, ${column}, id)`)
    }).pipe(Effect.orDie), ['sqlite']))

test('a cursor that holds no id, or no value of the type of the index ordered by, is its caller’s defect', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(ranked, sql)
      const order = { index: 'rank' } as const
      const refused = [
        () => store.query({ limit: all, after: null as never }),
        () => store.query({ limit: all, after: { id: 1, indexes: { rank: 1 } } as never }),
        () => store.query({ limit: all, order, after: { id: 'a', indexes: {} } as never }),
        () => store.query({ limit: all, order, after: { id: 'a', indexes: { rank: Number.NaN } } }),
        () => store.query({ limit: all, order, after: { id: 'a', indexes: { rank: [] } } as never }),
        () => store.query({ limit: all, order, after: { id: 'a', indexes: { rank: 'x' } } as never }),
      ]
      for (const call of refused) {
        const exit = yield* Effect.exit(Effect.suspend(call))
        const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
        expect(cause instanceof InvariantDefect && cause.reason).toMatch(/^the (row|id|index 'rank') after is .+, which is no/)
      }
    })))

// SQLite finds no row under `NaN`, where PostgreSQL holds it a number past every other. PostgreSQL takes no U+0000 in
// a parameter of text, and casts no text of another type, where SQLite compares it. Each dialect would answer
// otherwise, so each is refused alike.
test('a criterion or a cursor that is no value a query compares with the index is its caller’s defect, on both dialects', () =>
  database((sql) =>
    Effect.gen(function*() {
      const numbers = writable<Sorted>(ranked, sql)
      const strings = writable<Sorted>(worded, sql)
      yield* numbers.write('a', created({ shown: { projection: '1', indexes: { rank: 1 } } }), 0)
      const unheld = [
        [numbers, 'number', [Number.NaN, Number.POSITIVE_INFINITY, undefined, [], '1', true]],
        [strings, 'string', ['a\u0000', '\ud800', 1, false]],
        [writable<Sorted>(flagged, sql), 'boolean', [1, 'true']],
      ] as const
      for (const [store, type, values] of unheld) {
        for (const value of values) {
          const where = [{ index: 'rank', is: '<', value: value as never }] as const
          const shown = typeof value === 'string' || typeof value === 'object' ? JSON.stringify(value) : String(value)
          const exit = yield* Effect.exit(Effect.suspend(() => store.query({ limit: all, where })))
          const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
          expect(cause instanceof InvariantDefect && cause.reason)
            .toBe(`the value compared with the index 'rank' is ${shown}, which is no ${type} a query compares`)
        }
      }
      const order = { index: 'rank' } as const
      const cursors = [
        [numbers, { id: 'a\u0000', indexes: { rank: 1 } }, 'the id after is "a\\u0000", which is no string a query compares'],
        [strings, { id: 'a', indexes: { rank: 'x\u0000' } }, `the index 'rank' after is "x\\u0000", which is no string a query compares`],
      ] as const
      for (const [store, after, reason] of cursors) {
        const exit = yield* Effect.exit(Effect.suspend(() => store.query({ limit: all, order, after })))
        const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
        expect(cause instanceof InvariantDefect && cause.reason).toBe(reason)
      }
      // A criterion every database holds still finds the row.
      expect(yield* numbers.query({ limit: all, where: [{ index: 'rank', is: '<', value: 2 }] })).toHaveLength(1)
    })))

// A query binds a criterion's value and a cursor as parameters, which no index holds, and each dialect compares a
// long string as it compares a short one: so the bound of a text that keys a row does not refuse them.
test('a criterion or a cursor whose string is past the bound of a text that keys a row is compared, on both dialects', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(worded, sql)
      yield* store.write('a', created({ shown: { projection: '1', indexes: { rank: 'b' } } }), 0)
      const long = 'c'.repeat(keyedBytes)
      expect(yield* store.query({ limit: all, where: [{ index: 'rank', is: '<', value: long }] })).toHaveLength(1)
      expect(yield* store.query({ limit: all, where: [{ index: 'rank', is: '=', value: long }] })).toHaveLength(0)
      const order = { index: 'rank', descending: true } as const
      const after = { id: long, indexes: { rank: long } }
      expect((yield* store.query({ limit: all, order, after })).map(({ id }) => id)).toEqual(['a'])
    })))

// A row holds each value under its index's name and its type. So the rows a version wrote under another type are
// none a cast dies on, and none a database orders among the values of the new type in its own way.
test('a row holds no value of an index its version declared with another type, until reindex, on both dialects', () =>
  database((sql) =>
    Effect.gen(function*() {
      const before = writable<Sorted>(ranked, sql)
      const after = writable<Sorted>({ ...worded, name: ranked.name }, sql)
      yield* before.indexed
      yield* before.write('a', created({ entity: { state: { last: '"x"' }, creation }, shown: { projection: '1', indexes: { rank: 1 } } }), 0)
      // The index of the new type is made beside the one before, over the row that holds a number.
      yield* after.indexed
      const made = dialectOf(sql) === 'sqlite'
        ? yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE name LIKE 'effecttea_projections Ranked rank %'`
        : yield* sql<{ name: string }>`SELECT relname AS name FROM pg_class WHERE relname LIKE 'effecttea_projections Ranked rank %'`
      expect(made.map(({ name }) => name).sort()).toEqual([
        expect.stringContaining('effecttea_projections Ranked rank number by id'),
        expect.stringContaining('effecttea_projections Ranked rank string by id'),
      ])
      yield* after.write('b', created({ shown: { projection: '"1"', indexes: { rank: '1' } } }), 0)
      const ranks = (store: typeof before) =>
        Effect.map(store.query({ limit: all, order: { index: 'rank' } }), (rows) => rows.map(({ id, indexes }) => [id, indexes.rank]))
      expect(yield* ranks(after)).toEqual([['a', null], ['b', '1']])
      expect(yield* ranks(before)).toEqual([['b', null], ['a', 1]])
      expect(yield* after.query({ limit: all, where: [{ index: 'rank', is: '<>', value: null }] })).toHaveLength(1)
      expect(yield* pageOf(after, '')).toMatchObject({ written: 1 })
      expect(yield* ranks(after)).toEqual([['b', '1'], ['a', 'x']])
    }).pipe(Effect.orDie)))

// `JSON.stringify` writes an integer beyond 2^53 with the fewest digits that read back as it, which SQLite reads as
// another integer: without the exact digits, the page gives the row for ever, and a criterion misses it.
test('a query pages past, and finds by its value, a row whose index is an integer beyond 2^53', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(ranked, sql)
      const nanos = 1762300123456789012
      const ranks: Readonly<Record<string, number>> = { a: nanos, b: 2 ** 60, c: 2 ** 60, d: 5 }
      for (const [id, rank] of Object.entries(ranks)) {
        yield* store.write(id, created({ shown: { projection: JSON.stringify(rank), indexes: { rank } } }), 0)
      }
      const stored = yield* sql<{ id: string; indexes: string }>`SELECT id, indexes FROM effecttea_projections ORDER BY id`
      expect(stored.map(({ indexes }) => indexes)).toEqual([
        '{"rank":{"number":1762300123456788992}}',
        '{"rank":{"number":1152921504606846976}}',
        '{"rank":{"number":1152921504606846976}}',
        '{"rank":{"number":5}}',
      ])
      const ids: Array<string> = []
      let after: Found<Ranked> | undefined
      while (ids.length <= 4) {
        const page = yield* store.query({ limit: 1, order: { index: 'rank' }, after })
        after = page[0]
        if (after === undefined) break
        ids.push(after.id)
      }
      expect(ids).toEqual(['d', 'b', 'c', 'a'])
      expect(after).toBeUndefined()
      expect((yield* store.query({ limit: all, where: [{ index: 'rank', is: '=', value: 2 ** 60 }] })).map(({ id }) => id))
        .toEqual(['b', 'c'])
      expect((yield* store.query({ limit: 1, order: { index: 'rank' }, after: { id: 'b', indexes: { rank: 2 ** 60 } } }))[0])
        .toEqual({ id: 'c', step: 1, projection: '1152921504606847000', indexes: { rank: 2 ** 60 } })
    }).pipe(Effect.orDie)))

// The outbox is the deploy's choice.
test('a step writes its row of the outbox only where the storage keeps the outbox', () =>
  database((sql) =>
    Effect.gen(function*() {
      const step = written({ published: { kind: 'Inbound', message: 'm', projection: 'projected' } })
      const kept = writable(receiver, sql, true)
      yield* kept.write('a', created(), 0)
      yield* kept.write('a', step, 0)
      const unkept = writable(receiver, sql)
      yield* unkept.write('b', created(), 0)
      yield* unkept.write('b', step, 0)
      const rows = yield* sql<{ id: string }>`SELECT id FROM effecttea_outbox ORDER BY id`
      expect(rows.map(({ id }) => id)).toEqual(['a'])
    }).pipe(Effect.orDie)))

// `reindex` writes the indexes as a step does, so a row it writes again is found by its value.
test('reindex writes an index that is an integer beyond 2^53 with its exact digits', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(ranked, sql)
      const state = { last: JSON.stringify(2 ** 60) }
      yield* store.write('a', created({ entity: { state, creation }, shown: { projection: '0', indexes: { rank: 0 } } }), 0)
      expect(yield* pageOf(store, '')).toEqual({ written: 1, failed: [], next: null })
      const stored = yield* sql<{ indexes: string }>`SELECT indexes FROM effecttea_projections`
      expect(stored).toEqual([{ indexes: '{"rank":{"number":1152921504606846976}}' }])
    }).pipe(Effect.orDie)))

// An index is computed as `project` is, inside the guard of the program's code, so one that dies on a state leaves
// that entity's row and names it, as a `project` that dies does.
test('reindex passes over a state an index dies on, names it, and writes the rest', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(ranked, sql)
      for (const [id, last] of [['a', '1'], ['b', 'no json'], ['c', '3']] as const) {
        yield* store.write(id, created({ entity: { state: { last }, creation }, shown: { projection: '0', indexes: { rank: 0 } } }), 0)
      }
      const reindexed = yield* pageOf(store, '')
      expect(reindexed.written).toBe(2)
      expect(reindexed.failed.map(({ id }) => id)).toEqual(['b'])
      expect(reindexed.failed[0]?.cause).toContain('SyntaxError')
      expect((yield* store.query({ limit: all })).map(({ id, indexes }) => [id, indexes.rank])).toEqual([
        ['a', 1],
        ['b', 0],
        ['c', 3],
      ])
    }).pipe(Effect.orDie)))

/** A text of `length` letters that compresses little, drawn from `seed`. */
const lettersOf = (length: number, seed: number) =>
  Array.from({ length }, () => {
    seed = (seed * 48_271) % 2_147_483_647
    return String.fromCharCode(97 + (seed % 26))
  }).join('')

/** A text past the 2,704 bytes an entry of an index of PostgreSQL holds, and past the bound of a text that keys a row. */
const longText = lettersOf(4_000, 7)

/** What each dialect makes of `body`: its value, or the name of what it failed with. */
const onEachDialect = async <A>(body: (sql: SqlClient.SqlClient) => Effect.Effect<A, unknown>) => {
  const outcomes: Array<unknown> = []
  await database((sql) =>
    Effect.map(Effect.exit(body(sql)), (exit) =>
      outcomes.push(Exit.isSuccess(exit) ? exit.value : String(Cause.squash(exit.cause)).slice(0, 80))))
  return outcomes
}

// An entry of a B-tree index of PostgreSQL holds 2,704 bytes, where SQLite holds any text. The widest key of the
// storage is the one of `effecttea_waiting`, with seven texts and an integer. The widest key that holds a request is
// the one of `effecttea_replies`, with two texts and a request, which holds four texts, a parameter and an integer.
// So each part at its bound fits in both.
test('every text that keys a row, at its bound, is written alike on both dialects', async () => {
  const outcomes = await onEachDialect((sql) =>
    Effect.gen(function*() {
      const store = writable(worded, sql)
      yield* store.indexed
      // A text is measured by its JSON, quotes and all.
      const at = (seed: number) => lettersOf(keyedBytes - 2, seed)
      // The widest request is an operation's, with each of its texts and its parameter at the bound.
      const widest = {
        _tag: 'Operation',
        entity: { name: at(12), id: at(13) },
        key: { name: at(14), parameter: at(15) },
        incarnation: Number.MAX_SAFE_INTEGER,
        name: at(16),
      } as const
      yield* store.write(at(1), created({ shown: { projection: '0', indexes: { rank: at(2) } } }), 0)
      yield* sql`INSERT INTO effecttea_waiting ${
        sql.insert({
          name: at(3),
          id: at(4),
          sender_name: at(5),
          sender_id: at(6),
          sender_key: at(7),
          sender_parameter: JSON.stringify(at(8)),
          sender_incarnation: Number.MAX_SAFE_INTEGER,
          request: at(9),
        })
      }`
      yield* sql`INSERT INTO effecttea_replies ${
        sql.insert({ name: at(10), id: at(11), request: Machine.requestKey(widest), tag: 'Accepted', version: 1 })
      }`
      return 'written'
    }))
  expect(outcomes).toEqual(['written', 'written'])
})

// `reindex` passes over what the program computes, and would die whole on a statement that fails. An index past the
// bound of a text is the program's, so `reindex` names its entity on both dialects.
test('reindex passes over an entity whose new index PostgreSQL cannot hold, alike on both dialects', async () => {
  const reindexed = await onEachDialect((sql) =>
    Effect.gen(function*() {
      const store = writable(worded, sql)
      yield* store.indexed
      for (const [id, last] of [['a', '"a"'], ['b', JSON.stringify(longText)], ['c', '"c"']] as const) {
        yield* store.write(id, created({ entity: { state: { last }, creation }, shown: { projection: '0', indexes: { rank: '0' } } }), 0)
      }
      const { written, failed } = yield* pageOf(store, '')
      return { written, failed: failed.map(({ id }) => id) }
    }))
  expect(reindexed[0]).toEqual(reindexed[1])
})

// Each statement of a page takes what the ones before it left of the limit, and a row found carries null for an
// index it lacks, as the query reads it.
test('a page gives at most its limit across its statements, and null for an index a row lacks', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(ranked, sql)
      for (const [id, rank] of [['a', 1], ['b', 1], ['c', 2], ['d', 2]] as const) {
        yield* store.write(id, created({ shown: { projection: String(rank), indexes: { rank } } }), 0)
      }
      yield* store.write('e', created({ shown: { projection: 'null', indexes: {} } }), 0)
      const page = yield* store.query({ limit: 2, order: { index: 'rank' }, after: { id: 'a', indexes: { rank: 1 } } })
      expect(page.map(({ id }) => id)).toEqual(['b', 'c'])
      expect((yield* store.query({ limit: 1, order: { index: 'rank' } }))[0]).toEqual({
        id: 'e',
        step: 1,
        projection: 'null',
        indexes: { rank: null },
      })
    }).pipe(Effect.orDie)))

test('a row is written at the version that writes it, and read back as it was written', () =>
  database((sql) =>
    Effect.gen(function*() {
      // Version 2 writes every row of the entity: one stamped with another version would be read through a
      // migration it never needed, and come back marked.
      const after = writable(marked, sql)
      yield* after.write('r', busy, 0)
      const stored = yield* after.load('r')
      expect(stored?.state).toEqual({ last: 'start' })
      const work = stored?.keys[Machine.keyText({ name: 'ask' })]?.work
      expect(work !== undefined && isTimer(work) ? work.message : null).toBe('rang')
      expect(stored?.mailbox.map(({ message }) => message)).toEqual(['hello', 'done'])
      expect(yield* after.query({ limit: all })).toEqual([{ id: 'r', step: 1, projection: 'start', indexes: {} }])
    })))

// The time an entity suspended is kept while it stays suspended, and read with what it died on.
test('a suspended entity is listed with what it died on, its cause and since when, kept while it stays suspended', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      const listed = Effect.map(store.suspended, (entities) =>
        entities.map(({ since, ...rest }) => ({ ...rest, since: DateTime.toEpochMillis(since) })))
      const onMessage = { on: { _tag: 'Message' }, cause: 'broken' } as const
      const onOperation = { on: { _tag: 'Operation', key: { name: 'ask' }, incarnation: 1 }, cause: 'died' } as const
      yield* store.write('fine', created(), 1)
      yield* store.write('message', created({ queued: [internal('one')], suspension: onMessage }), 5)
      yield* store.write('operation', created({ suspension: onOperation }), 3)
      // The longest suspended first, each with what it died on.
      expect(yield* listed).toEqual([
        { id: 'operation', on: onOperation.on, cause: 'died', since: 3, waiting: [] },
        { id: 'message', on: onMessage.on, cause: 'broken', since: 5, waiting: [] },
      ])
      // A step while the entity stays suspended, a completion recorded or a state written, keeps the time.
      yield* store.write('message', written({ queued: [internal('done')], suspension: onMessage }), 9)
      yield* store.write(
        'operation',
        written({ entity: { state: { last: 'again' }, creation }, suspension: onOperation }),
        10,
      )
      expect((yield* listed).map(({ id, since }) => [id, since])).toEqual([['operation', 3], ['message', 5]])
      // The step that takes the entity out of its suspension clears it, and a later suspension is timed anew.
      yield* store.write('message', written({ handled: 1 }), 12)
      expect((yield* listed).map(({ id }) => id)).toEqual(['operation'])
      yield* store.write('message', written({ suspension: onMessage }), 20)
      expect(yield* listed).toEqual([
        { id: 'operation', on: onOperation.on, cause: 'died', since: 3, waiting: [] },
        { id: 'message', on: onMessage.on, cause: 'broken', since: 20, waiting: [] },
      ])
    })))

// A time before 1970 is negative, and is read back as any other.
test('an entity suspended at a time before 1970 is loaded and listed', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      const suspension = { on: { _tag: 'Message' }, cause: 'broken' } as const
      yield* store.write('old', created({ queued: [internal('one')], suspension }), -5)
      expect((yield* store.load('old')) === null).toBe(false)
      expect((yield* store.suspended).map(({ id, since }) => [id, DateTime.toEpochMillis(since)])).toEqual([['old', -5]])
    })))

// A wait is stored by the step that answered `Suspended`, listed while the run that sent holds, and deleted by the
// step that takes the entity out of its suspension.
test('a suspended entity lists the stored waits whose run holds, and its resumption deletes them', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      const work = { _tag: 'Operation', operation: { _tag: 'Ask' } }
      const waiting = Effect.map(store.suspended, (entities) => entities.map(({ id, waiting }) => [id, waiting]))
      const run = (incarnation: number) =>
        ({ key: { name: 'ask' }, incarnation, work, delivery: 'Idempotent', due: null }) as const
      const wait = (id: string, incarnation: number, name: string): Machine.Wait => ({
        asked: { name: 'Asker', id, key: { name: 'ask' }, incarnation },
        name,
      })
      const onMessage = { on: { _tag: 'Message' }, cause: 'broken' } as const
      yield* writable(asker, sql).write('a', created({ keys: [run(1)], incarnations: 1 }), 0)
      yield* writable(asker, sql).write('b', created({ keys: [run(1)], incarnations: 1 }), 0)
      yield* store.write('r', created({ queued: [internal('one')], suspension: onMessage }), 1)
      // A wait answered twice is stored once.
      yield* store.write('r', written({ waits: [wait('b', 1, 'want'), wait('a', 1, 'want')], suspension: onMessage }), 2)
      yield* store.write('r', written({ waits: [wait('a', 1, 'want')], suspension: onMessage }), 3)
      const listedOf = (id: string) => ({ entity: { name: 'Asker', id }, key: { name: 'ask' }, incarnation: 1, name: 'want' })
      expect(yield* waiting).toEqual([['r', [listedOf('a'), listedOf('b')]]])
      expect((yield* store.inspect('r'))?.suspension?.waiting).toEqual([listedOf('a'), listedOf('b')])
      // A run restarted under another incarnation no longer waits, nor does one whose work ended.
      yield* writable(asker, sql).write('a', written({ keys: [run(2)], incarnations: 2 }), 4)
      yield* writable(asker, sql).write('b', written({ gone: [{ name: 'ask' }] }), 4)
      expect(yield* waiting).toEqual([['r', []]])
      yield* writable(asker, sql).write('b', written({ keys: [run(1)] }), 5)
      expect(yield* waiting).toEqual([['r', [listedOf('b')]]])
      // The step that takes the entity out of its suspension deletes every wait, and a later suspension lists none.
      yield* store.write('r', written({ handled: 1, woken: true }), 6)
      yield* store.write('r', written({ queued: [internal('two')], suspension: onMessage }), 7)
      expect(yield* waiting).toEqual([['r', []]])
      const [left] = yield* sql<{ held: number }>`SELECT COUNT(*) AS held FROM effecttea_waiting`
      expect(Number(left?.held)).toBe(0)
    }).pipe(Effect.orDie)))

// No step deletes the wait of a run that ended, so a run that bounds its wait and asks again left one at each try.
test('a sweep deletes the waits of runs that ended, more than a batch, and keeps those of runs that hold', () =>
  database((sql) =>
    Effect.gen(function*() {
      const store = writable(receiver, sql)
      const work = { _tag: 'Operation', operation: { _tag: 'Ask' } }
      const run = { key: { name: 'ask' }, incarnation: 400, work, delivery: 'Idempotent', due: null } as const
      yield* writable(asker, sql).write('a', created({ keys: [run], incarnations: 400 }), 0)
      const wait = (incarnation: number): Machine.Wait => ({
        asked: { name: 'Asker', id: 'a', key: { name: 'ask' }, incarnation },
        name: 'want',
      })
      const suspension = { on: { _tag: 'Message' }, cause: 'broken' } as const
      const waits = Array.from({ length: 400 }, (_, at) => wait(at + 1))
      yield* store.write('r', created({ queued: [internal('one')], suspension, waits }), 0)
      expect([yield* store.sweep(0), yield* store.sweep(0), yield* store.sweep(0)]).toEqual([batch, 399 - batch, 0])
      expect((yield* store.suspended).flatMap(({ waiting }) => waiting.map(({ incarnation }) => incarnation))).toEqual([400])
    }).pipe(Effect.orDie)), 60_000)

test('the sweep reads every table that holds a row for a run', () =>
  database((sql) =>
    Effect.gen(function*() {
      const holding: Array<string> = []
      const tables = dialectOf(sql) === 'sqlite'
        ? yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`
        : yield* sql<{ name: string }>`
          SELECT relname AS name FROM pg_class WHERE relkind = 'r' AND starts_with(relname, 'effecttea_') ORDER BY name
        `
      for (const { name } of tables) {
        if ((yield* columnsOf(sql, name)).some((column) => column.name === 'sender_incarnation')) holding.push(name)
      }
      expect(holding).toEqual(Object.keys(keptForRuns).sort())
    }).pipe(Effect.orDie)))

/**
 * The readings of the read model over rows that fast-check generates. Each property holds whatever the rows hold,
 * so none of them repeats the order of the kinds that the tests above write out.
 */
describe('readings over generated rows', () => {
  /** Text a database holds: no U+0000 and no lone surrogate, which a row never holds. */
  const text = fc.string({ unit: fc.constantFrom('a', 'b', 'B', 'é', 'ß', '😀', '0', ' '), maxLength: 3 })
  const id = fc.string({ unit: fc.constantFrom('a', 'b', 'B', 'é', '😀', '0'), minLength: 1, maxLength: 3 })
  const number = fc.oneof(fc.integer({ min: -2, max: 2 }), fc.double({ noNaN: true, noDefaultInfinity: true }))
  /** A program for each type of index, with the values an index of that type holds. */
  const types: ReadonlyArray<readonly [Program<Sorted>, fc.Arbitrary<Exclude<Scalar, null>>]> = [
    [ranked, number],
    [worded, text],
    [flagged, fc.boolean()],
  ]
  type Rank = fc.Arbitrary<Scalar | undefined>
  /** What `drawn` draws of the ranks of one type, a row that lacks the index among them, with that type's program. */
  const ofOneType = <A>(drawn: (rank: Rank) => fc.Arbitrary<A>) =>
    fc.constantFrom(...types).chain(([program, value]) =>
      fc.tuple(fc.constant(program), drawn(fc.oneof(fc.constant(null), fc.constant(undefined), value)))
    )
  const rowsOf = (rank: Rank) => fc.uniqueArray(fc.tuple(id, rank), { selector: ([id]) => id, maxLength: 12 })
  const comparison = fc.constantFrom<Comparison>('=', '<>', '<', '<=', '>', '>=')
  const criterionOf = (rank: Rank) =>
    fc.record({ is: comparison, value: rank }).map(({ is, value }) => ({ index: 'rank' as const, is, value: value ?? null }))

  type Store = ReturnType<typeof writable<Sorted>>

  const write = (store: Store, entries: ReadonlyArray<readonly [string, Scalar | undefined]>) =>
    Effect.forEach(entries, ([id, rank]) =>
      store.write(
        id,
        created({ shown: { projection: JSON.stringify(rank ?? null), indexes: rank === undefined ? {} : { rank } } }),
        0,
      ))

  /** Runs `body` on values `arbitrary` draws with their program, after the `examples` given, which every run runs. */
  const property = <A>(
    arbitrary: fc.Arbitrary<readonly [Program<Sorted>, A]>,
    body: (store: Store, value: A) => Effect.Effect<void>,
    examples: ReadonlyArray<readonly [Program<Sorted>, A]> = [],
  ) =>
    fc.assert(
      fc.asyncProperty(arbitrary, ([program, value]) => database((sql) => body(writable(program, sql), value))),
      { numRuns: Bun.env['SCHEDULES'] === 'all' ? 200 : 8, examples: examples.map((example) => [example]) },
    )

  test('the pages of a query, read one after the other, give the query read at once, in either order', () =>
    property(
      ofOneType((rank) =>
        fc.tuple(
          rowsOf(rank),
          fc.array(criterionOf(rank), { maxLength: 2 }),
          fc.option(fc.boolean(), { nil: undefined }),
          fc.integer({ min: 1, max: 4 }),
        )
      ),
      (store, [entries, where, descending, limit]) =>
        Effect.gen(function*() {
          yield* write(store, entries)
          const order = descending === undefined ? {} : { order: { index: 'rank' as const, descending } }
          const whole = yield* store.query({ where, ...order, limit: all })
          const pages: Array<Found<Sorted>> = []
          let after: Found<Sorted> | undefined
          do {
            const page = yield* store.query({ where, ...order, limit, after })
            expect(page.length).toBeLessThanOrEqual(limit)
            pages.push(...page)
            after = page.at(-1)
          } while (after !== undefined && pages.length <= entries.length)
          expect(pages).toEqual([...whole])
          if (descending !== undefined) {
            const other = yield* store.query({ where, order: { index: 'rank', descending: !descending }, limit: all })
            expect(other).toEqual([...whole].reverse())
          }
        }),
    ), 120_000)

  test('a criterion that orders finds a prefix or a suffix of the rows that hold a value, in the order of a query', () =>
    property(ofOneType((rank) => fc.tuple(rowsOf(rank), criterionOf(rank))), (store, [entries, { is, value }]) =>
      Effect.gen(function*() {
        yield* write(store, entries)
        const ids = (where: ReadonlyArray<Criterion<Sorted>>) =>
          Effect.map(store.query({ where, order: { index: 'rank' }, limit: all }), (rows) => rows.map(({ id }) => id))
        const every = yield* ids([])
        const held = yield* ids([{ index: 'rank', is: '<>', value: null }])
        const found = yield* ids([{ index: 'rank', is, value }])
        // Against null, `=` and `<>` ask whether a row holds a value, and an order finds nothing.
        if (value === null) {
          expect(found).toEqual(is === '=' ? every.filter((id) => !held.includes(id)) : is === '<>' ? held : [])
          return
        }
        if (is === '<' || is === '<=') expect(found).toEqual(held.slice(0, found.length))
        if (is === '>' || is === '>=') expect(found).toEqual(held.slice(held.length - found.length))
        const both = (left: Comparison, right: Comparison) =>
          Effect.map(
            Effect.all([ids([{ index: 'rank', is: left, value }]), ids([{ index: 'rank', is: right, value }])]),
            ([left, right]) => [...left, ...right].sort(),
          )
        // The comparisons split the rows that hold a value as an order splits them.
        const sorted = [...held].sort()
        expect(yield* both('<', '>=')).toEqual(sorted)
        expect(yield* both('<=', '>')).toEqual(sorted)
        expect(yield* both('=', '<>')).toEqual(sorted)
      })), 120_000)

  test('two criteria find the rows that each finds, in the order of a query', () =>
    property(
      ofOneType((rank) => fc.tuple(rowsOf(rank), criterionOf(rank), criterionOf(rank))),
      (store, [entries, left, right]) =>
        Effect.gen(function*() {
          yield* write(store, entries)
          const ids = (where: ReadonlyArray<Criterion<Sorted>>) =>
            Effect.map(store.query({ where, order: { index: 'rank' }, limit: all }), (rows) => rows.map(({ id }) => id))
          const either = yield* ids([right])
          expect(yield* ids([left, right])).toEqual((yield* ids([left])).filter((id) => either.includes(id)))
        }),
      [[ranked, [[['a', 1], ['b', 2], ['c', 3]], { index: 'rank', is: '>', value: 1 }, { index: 'rank', is: '<', value: 3 }]]],
    ), 120_000)

  test('numbers are ordered as numbers, text by its bytes of UTF-8 and false before true, the id breaking ties', () =>
    property(
      fc.constantFrom(...types).chain(([program, value]) =>
        fc.tuple(fc.constant(program), fc.uniqueArray(fc.tuple(id, value), { selector: ([id]) => id, maxLength: 10 }))
      ),
      (store, entries) =>
        Effect.gen(function*() {
          yield* write(store, entries)
          const bytes = (left: string, right: string) => Buffer.compare(Buffer.from(left), Buffer.from(right))
          const compare = (left: Scalar, right: Scalar) =>
            typeof left === 'string' ? bytes(left, String(right)) : Number(left) - Number(right)
          const expected = [...entries]
            .sort(([a, left], [b, right]) => compare(left, right) || bytes(a, b))
            .map(([id]) => id)
          const found = yield* store.query({ order: { index: 'rank' }, limit: all })
          expect(found.map(({ id }) => id)).toEqual(expected)
        }),
    ), 120_000)
})

// A step writes the state whole, and the runtime refuses no state for its size: the program splits a large one.
test('a state and a projection of several megabytes are stored and read back, on both dialects', () =>
  database((sql) =>
    Effect.gen(function*() {
      const large = lettersOf(5_000_000, 11)
      const store = writable(receiver, sql)
      const shown = { projection: large, indexes: {} }
      yield* store.write('r', created({ entity: { state: { last: large }, creation }, shown }), 0)
      expect((yield* store.load('r'))?.state.last).toBe(large)
      expect((yield* store.projected('r'))?.projection).toBe(large)
    })), 60_000)

// A reader of the outbox deletes by its key, and the library adds no index a reader would pay for at each step.
test('the outbox is keyed by name, id and step, with no other index, and its integers are BIGINT on PostgreSQL', () =>
  database((sql) =>
    Effect.gen(function*() {
      if (dialectOf(sql) === 'sqlite') {
        const indexes = yield* sql<{ name: string; origin: string }>`
          SELECT name, origin FROM pragma_index_list('effecttea_outbox')
        `
        expect(indexes.map(({ origin }) => origin)).toEqual(['pk'])
        const keyed = yield* sql<{ name: string }>`
          SELECT name FROM pragma_index_info(${indexes[0]?.name ?? ''}) ORDER BY seqno
        `
        expect(keyed.map(({ name }) => name)).toEqual(['name', 'id', 'step'])
        return
      }
      const indexes = yield* sql<{ indexdef: string }>`
        SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'effecttea_outbox'
      `
      expect(indexes.map(({ indexdef }) => indexdef.replace(/^.* USING btree /u, ''))).toEqual(['(name, id, step)'])
      const types = yield* sql<{ column_name: string; data_type: string }>`
        SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'effecttea_outbox'
          AND column_name IN ('step', 'version', 'written_at')
        ORDER BY column_name
      `
      expect(types.map(({ column_name, data_type }) => [column_name, data_type])).toEqual([
        ['step', 'bigint'],
        ['version', 'bigint'],
        ['written_at', 'bigint'],
      ])
    }).pipe(Effect.orDie)))

describe('a role of PostgreSQL beside tables that it did not make', () => {
  type As = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>

  /** Runs `body` on one session, with the name of a new role and with what runs an effect as that role. */
  const given = (body: (sql: SqlClient.SqlClient, role: string, as: As) => Effect.Effect<unknown, unknown, SqlClient.SqlClient>) => () =>
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const role = `effecttea_beside_${process.pid}`
      yield* sql.unsafe(`CREATE ROLE ${role}`)
      const as: As = (effect) =>
        Effect.ensuring(Effect.andThen(Effect.orDie(sql.unsafe(`SET ROLE ${role}`)), effect), Effect.orDie(sql`RESET ROLE`))
      const gone = Effect.andThen(sql.unsafe(`DROP OWNED BY ${role} CASCADE`), sql.unsafe(`DROP ROLE ${role}`))
      yield* Effect.ensuring(body(sql, role, as), Effect.orDie(gone))
    }).pipe(Effect.provide(session), Effect.orDie, Effect.runPromise)

  const grant = (sql: SqlClient.SqlClient, schema: string, role: string) =>
    sql.unsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schema} TO ${role}`)

  // Bug 251. A role that was shut out of a schema by `REVOKE USAGE` keeps the grants of its rows.
  test('makes its own where it may not use the schema of the others, though it has the grants of their rows', given((sql, role, as) =>
    Effect.gen(function*() {
      yield* sql`CREATE SCHEMA elsewhere`
      yield* sql`SET search_path TO elsewhere`
      yield* tablesForLaunch
      yield* grant(sql, 'elsewhere', role)
      yield* sql.unsafe(`CREATE SCHEMA runtime AUTHORIZATION ${role}`)
      yield* sql`SET search_path TO runtime`
      expect(yield* diesWith(as(tablesForLaunch))).toBeNull()
      expect((yield* objectsIn(sql, 'runtime')).length).toBeGreaterThan(16)
    })))

  // Bug 251. Such a role serves the tables where its `search_path` names them, since a launch updates that column alone.
  test('makes none where it may launch on the others by grants of columns', given((sql, role, as) =>
    Effect.gen(function*() {
      yield* tablesForLaunch
      yield* sql.unsafe(`GRANT SELECT, UPDATE (newest) ON effecttea_launch TO ${role}`)
      yield* sql.unsafe(`CREATE SCHEMA runtime AUTHORIZATION ${role}`)
      yield* sql`SET search_path TO runtime`
      expect(yield* diesWith(as(tablesForLaunch))).toContain("the client's role may write those of 'public'")
      expect(yield* objectsIn(sql, 'runtime')).toEqual([])
    })))

  // Bug 252. A later release may give another name to each table but `effecttea_migrations` and `effecttea_launch`.
  test('makes none where a newer release gave those that it may write other names', given((sql) =>
    Effect.gen(function*() {
      yield* tablesForLaunch
      yield* sql`ALTER TABLE effecttea_entities RENAME TO effecttea_shards`
      yield* sql`CREATE SCHEMA typo`
      yield* sql`SET search_path TO typo`
      expect(yield* diesWith(tablesForLaunch)).toContain("the client's role may write those of 'public'")
      expect(yield* objectsIn(sql, 'typo')).toEqual([])
    })))

  // Bug 253. PostgreSQL leaves a schema that the role may not use out of its path, as one that does not exist.
  for (const made of [true, false]) {
    test(`is told that it may not use its schema, and of createTables, where the tables are ${made ? '' : 'not '}made`, given((sql, role, as) =>
      Effect.gen(function*() {
        yield* sql`CREATE SCHEMA app`
        yield* sql`SET search_path TO app`
        if (made) yield* tablesForLaunch
        yield* grant(sql, 'app', role)
        const died = yield* diesWith(as(tablesForLaunch))
        expect(died).toContain("names no schema that the client's role may use")
        expect(died).toContain('createTables')
      })))
  }

  // Bug 253. PostgreSQL passes over that schema, to a later one of the path, where the role may make tables of its own.
  for (const path of ['app, public', '"$user", public', 'public, app', '"$user", "odd, ""Name"', 'APP, public']) {
    test(`is told that it may not use the schema that holds the tables, where its search_path is ${path}`, given((sql, role, as) =>
      Effect.gen(function*() {
        const holder = path.includes('odd') ? '"odd, ""Name"' : path.includes('$user') ? role : 'app'
        yield* sql.unsafe(`CREATE SCHEMA ${holder}`)
        yield* sql.unsafe(`SET search_path TO ${holder}`)
        yield* tablesForLaunch
        yield* sql.unsafe(`GRANT CREATE ON SCHEMA public TO ${role}`)
        yield* sql`SELECT set_config('search_path', ${path.includes('odd') ? `${path}, public` : path}, false)`
        for (const call of [tablesMade, tablesForLaunch, createTables([])]) {
          const died = yield* diesWith(as(call))
          expect(died).toContain(`the search_path names '${path.includes('odd') ? 'odd, "Name' : holder}', with tables of the runtime`)
          expect(died).toContain("the client's role has no USAGE there")
        }
        expect(yield* objectsIn(sql, 'public')).toEqual([])
      })))
  }

  /** Two sets of tables, in `public` and then in `app`, whose rows the role may write, with no `USAGE` on `app`. */
  const twoSets = (sql: SqlClient.SqlClient, role: string) =>
    Effect.gen(function*() {
      yield* tablesForLaunch
      yield* sql`CREATE SCHEMA app`
      yield* sql`SET search_path TO app`
      yield* createTables([])
      for (const schema of ['public', 'app']) yield* grant(sql, schema, role)
    })

  // Bug 260. An application that moved its tables to `app`, and left the old ones in `public`, lost the grant on `app`.
  test('is told that it may not use the schema that its search_path names before other tables', given((sql, role, as) =>
    Effect.gen(function*() {
      yield* twoSets(sql, role)
      yield* sql`SET search_path TO app, public`
      for (const call of [tablesMade, tablesForLaunch, createTables([])]) {
        const died = yield* diesWith(as(call))
        expect(died).toContain("the search_path names 'app', with tables of the runtime, and the client's role has no USAGE there")
      }
    })))

  // To be told of `public` there, and to set the path to it, would serve the older tables.
  test('is told so before it is told of the other tables, where a schema with none stands between them', given((sql, role, as) =>
    Effect.gen(function*() {
      yield* twoSets(sql, role)
      yield* sql.unsafe(`CREATE SCHEMA runtime AUTHORIZATION ${role}`)
      for (const path of ['app, runtime, public', 'runtime, app, public']) {
        yield* sql`SELECT set_config('search_path', ${path}, false)`
        const died = yield* diesWith(as(tablesForLaunch))
        expect(died).toContain("the search_path names 'app', with tables of the runtime")
        // `public` may hold this application's tables as well, so the reason proposes no empty schema by its name.
        expect(died).not.toContain("'runtime'")
      }
    })))

  // Bug 252. A later release may give another name to each table but `effecttea_migrations` and `effecttea_launch`.
  test('is told that it may not use the schema whose tables a newer release gave other names', given((sql, role, as) =>
    Effect.gen(function*() {
      yield* twoSets(sql, role)
      yield* sql`ALTER TABLE app.effecttea_entities RENAME TO effecttea_shards`
      yield* sql`SET search_path TO app, public`
      expect(yield* diesWith(as(tablesForLaunch))).toContain("the search_path names 'app', with tables of the runtime")
    })))

  // PostgreSQL passes over nothing there, since the first schema of the path holds tables that the role may use.
  test('runs on the tables that its search_path names first, whatever a later schema holds', given((sql, role, as) =>
    Effect.gen(function*() {
      yield* twoSets(sql, role)
      yield* sql`SET search_path TO public, app`
      expect(yield* diesWith(as(tablesForLaunch))).toBeNull()
      yield* sql.unsafe(`GRANT USAGE ON SCHEMA app TO ${role}`)
      expect(yield* diesWith(as(tablesForLaunch))).toBeNull()
    })))

  // Bug 254. An application beside one whose tables are in `public` has a schema of its own, and the default path. The way
  // out is a path of that schema alone.
  test('is told to name its own schema alone, where the search_path names theirs after it', given((sql, role, as) =>
    Effect.gen(function*() {
      yield* tablesForLaunch
      yield* sql.unsafe(`CREATE SCHEMA runtime AUTHORIZATION ${role}`)
      yield* sql`SET search_path TO runtime, public`
      expect(yield* diesWith(as(tablesForLaunch))).toContain("to 'runtime' alone")
      yield* sql`SET search_path TO runtime`
      expect(yield* diesWith(as(tablesForLaunch))).toBeNull()
    })))
})
