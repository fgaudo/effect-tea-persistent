/**
 * What a program's schemas write, read back by another process: names that every object holds, values of types that JSON
 * lacks, classes, and an operation under way whose schema gained a field.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import type { SqlClient } from 'effect/sql'
import { check } from './check.ts'
import {
  type IdempotencyKey,
  type Json,
  key,
  type Migration,
  noWork,
  operation,
  program,
  reject,
  rejectWith,
  timer,
  type TypesOf,
} from './program.ts'
import { rehearse } from './rehearse.ts'
import { type Handle, launch } from './runtime.ts'
import { clientOf, dialects, quiet, quietly } from './runtime.test_shared.ts'
import type { Dialect } from './storage.ts'
import { onEach } from './storage.test_databases.ts'

const at = DateTime.makeUnsafe('2026-12-23T10:00:00Z')

/** Runs `effect` on a new database of each dialect. */
const run = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>, on: ReadonlyArray<Dialect> = dialects) =>
  onEach(on, (dialect) => Effect.runPromise(quietly(Effect.provide(effect, clientOf(dialect)))))

/** A shelf of items by the name a caller gives, each with a timer of its own under that name. */
const shelf = program({
  state: Schema.Struct({ items: Schema.Record(Schema.String, Schema.Int) }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Put', { item: Schema.String, count: Schema.Int }),
  internal: Schema.TaggedStruct('Spoiled', { item: Schema.String }),
  projection: Schema.Record(Schema.String, Schema.Int),
})({
  name: 'Shelf',
  keys: [key('spoil', Schema.String)],
  init: () => ({ items: {} }),
  update: (message) => ({ items }) =>
    message._tag === 'Put'
      ? { items: { ...items, [message.item]: message.count } }
      : { items: Object.fromEntries(Object.entries(items).filter(([item]) => item !== message.item)) },
  work: ({ items }) => ({
    spoil: Object.keys(items).map((item) =>
      [item, timer(DateTime.makeUnsafe('2999-01-01T00:00:00Z'), { _tag: 'Spoiled', item })] as const
    ),
  }),
  project: ({ items }) => items,
})

test('an item a caller names as a property of every object, or by digits, keeps its value and its work', () =>
  run(Effect.gen(function*() {
    const names = ['__proto__', 'constructor', '10', '2', 'b', '']
    const process = <A, E>(body: (handle: Handle<TypesOf<typeof shelf>>) => Effect.Effect<A, E>) =>
      Effect.scoped(Effect.gen(function*() {
        const runtime = yield* launch({ sweep: 'none' })
        return yield* body(yield* runtime.deploy(shelf, { keep: 'forever' }))
      }))
    yield* process((handle) => handle.create('s', { requestId: 'c' }))
    yield* process((handle) =>
      Effect.gen(function*() {
        for (const [count, item] of names.entries()) {
          yield* handle.send('s', { _tag: 'Put', item, count }, { requestId: item })
        }
      })
    )
    yield* process((handle) =>
      Effect.gen(function*() {
        const { state, work } = (yield* handle.inspect('s'))!
        const put = Object.fromEntries(names.map((item, count) => [item, count]))
        expect(Object.keys(state.items).sort()).toEqual([...names].sort())
        expect(JSON.stringify(state.items)).toBe(JSON.stringify(put))
        expect(JSON.stringify((yield* handle.read('s'))!.projection)).toBe(JSON.stringify(put))
        expect(work.map(({ key }) => key.parameter).sort()).toEqual([...names].sort())
      })
    )
  })))

test('a state of a Map, a Date and a bigint, written by toCodecJson, comes back the same in another process', () =>
  run(Effect.gen(function*() {
    const State = Schema.Struct({
      total: Schema.BigInt,
      since: Schema.Date,
      by: Schema.ReadonlyMap(Schema.String, Schema.BigInt),
    })
    const tally = program({
      state: Schema.toCodecJson(State),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Add', { who: Schema.String }),
      projection: Schema.Struct({ total: Schema.String }),
    })({
      name: 'Tally',
      init: (_, at) => ({ total: 2n ** 70n, since: DateTime.toDateUtc(at), by: new Map() }),
      update: ({ who }) => ({ by, since, total }) => ({
        since,
        total: total + 1n,
        by: new Map([...by, [who, (by.get(who) ?? 0n) + 1n]]),
      }),
      project: ({ total }) => ({ total: String(total) }),
    })
    for (const [at, who] of ['ann', 'bo', 'ann'].entries()) {
      yield* Effect.scoped(Effect.gen(function*() {
        const handle = yield* (yield* launch()).deploy(tally, { keep: 'forever' })
        yield* handle.create('t', { requestId: 'c' })
        yield* handle.send('t', { _tag: 'Add', who }, { requestId: `r-${at}` })
        const { state } = (yield* handle.inspect('t'))!
        expect(state.since).toBeInstanceOf(Date)
        expect(state.by.get(who)).toBeGreaterThan(0n)
      }))
    }
    yield* Effect.scoped(Effect.gen(function*() {
      const handle = yield* (yield* launch()).deploy(tally, { keep: 'forever' })
      expect((yield* handle.inspect('t'))!.state.by).toEqual(new Map([['ann', 2n], ['bo', 1n]]))
      expect((yield* handle.read('t'))?.projection).toEqual({ total: String(2n ** 70n + 3n) })
    }))
  }), ['sqlite']))

test('a program whose state, operation, message and reason are classes is given instances, after a restart too', () => {
  class Idle extends Schema.TaggedClass<Idle>()('Idle', {}) {}
  class Busy extends Schema.TaggedClass<Busy>()('Busy', { task: Schema.String }) {}
  class Work extends Schema.TaggedClass<Work>()('Work', { task: Schema.String }) {}
  class Done extends Schema.TaggedClass<Done>()('Done', { task: Schema.String }) {}
  class Taken extends Schema.TaggedClass<Taken>()('Taken', { by: Schema.String }) {}
  const worker = program({
    state: Schema.Union([Idle, Busy]),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Do', { task: Schema.String }),
    internal: Done,
    operation: Work,
    rejection: Taken,
    projection: Schema.String,
  })({
    name: 'Worker',
    keys: ['work'],
    init: () => new Idle(),
    update: (message) => (state) => {
      if (message._tag === 'Done') return message instanceof Done ? new Idle() : reject
      return state instanceof Busy ? rejectWith(new Taken({ by: state.task })) : new Busy({ task: message.task })
    },
    work: (state) => (state instanceof Busy ? { work: new Work({ task: state.task }) } : noWork),
    operations: { Work: operation(({ task }) => Effect.succeed(new Done({ task }))) },
    project: (state) => (state instanceof Busy ? state.task : 'idle'),
  })
  return Effect.runPromise(rehearse(
    worker,
    { at },
    Effect.fnUntraced(function*(rehearsal) {
      yield* rehearsal.send({ _tag: 'Do', task: 'a' }, { requestId: 'a' })
      const before = yield* rehearsal.pending('work')
      const refused = yield* rehearsal.send({ _tag: 'Do', task: 'b' }, { requestId: 'b' })
      yield* rehearsal.restart
      const after = yield* rehearsal.pending('work')
      expect(after.idempotencyKey).toBe(before.idempotencyKey)
      expect(after.work).toBeInstanceOf(Work)
      const again = yield* rehearsal.send({ _tag: 'Do', task: 'b' }, { requestId: 'b' })
      expect([refused, again].map((reply) => reply._tag === 'Rejected' && reply.reason instanceof Taken)).toEqual([true, true])
      expect(yield* rehearsal.answer('work', new Done({ task: 'a' }))).toBe('Delivered')
      expect(yield* rehearsal.state).toBeInstanceOf(Idle)
    }),
  ))
})

test('an operation under way whose schema gains a field with a default passes the check, and keeps its key at the deploy', () =>
  run(Effect.gen(function*() {
    const given: Array<IdempotencyKey> = []
    const mails = <Mail extends { readonly _tag: 'Mail' }>(mail: Schema.Codec<Mail, Json>, made: Mail) =>
      program({
        state: Schema.Struct({ sent: Schema.Boolean }),
        flags: Schema.Null,
        inbound: Schema.Never,
        internal: Schema.TaggedStruct('Sent', {}),
        operation: mail,
        projection: Schema.Boolean,
      })({
        name: 'Mails',
        keys: ['mail'],
        init: () => ({ sent: false }),
        update: () => () => ({ sent: true }),
        work: ({ sent }) => (sent ? noWork : { mail: made }),
        operations: {
          Mail: operation((_, key) => Effect.andThen(Effect.sync(() => given.push(key)), Effect.never)),
        } as never,
        project: ({ sent }) => sent,
      })
    const first = mails(Schema.TaggedStruct('Mail', { to: Schema.String }), { _tag: 'Mail', to: 'ann' })
    const Subject = Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('Hello')))
    const Second = Schema.TaggedStruct('Mail', { to: Schema.String, subject: Subject })
    const second = mails(Second, { _tag: 'Mail', to: 'ann', subject: 'Hello' })
    const other = mails(Second, { _tag: 'Mail', to: 'ann', subject: 'Goodbye' })
    yield* Effect.scoped(Effect.gen(function*() {
      const handle = yield* (yield* launch()).deploy(first, { keep: 'forever' })
      yield* handle.create('m', { requestId: 'c' })
      yield* quiet
    }))
    expect((yield* check(second, { limit: 1 })).active).toEqual({ checked: 1, failing: 0, failed: [] })
    expect((yield* check(other, { limit: 0 })).active).toEqual({ checked: 1, failing: 1, failed: [] })
    yield* Effect.scoped(Effect.gen(function*() {
      const handle = yield* (yield* launch()).deploy(second, { keep: 'forever' })
      yield* quiet
      expect(yield* handle.suspended).toEqual([])
    }))
    expect(given).toHaveLength(2)
    expect(given[1]).toBe(given[0]!)
  })))

/** Rejects each message with a reason, which `migrations` read. */
const refusing = (migrations: ReadonlyArray<Migration>) =>
  program({
    state: Schema.Struct({}),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Ask', {}),
    projection: Schema.Null,
    rejection: Schema.Struct({ code: Schema.String }),
  })({
    name: 'Refusing',
    keys: [],
    init: () => ({}),
    update: () => () => rejectWith({ code: 'full' }),
    project: () => null,
    migrations,
  })

// Bug 176 of docs/bugs.md.
test.failing('a reason that a version drops is given to no migration after it', () =>
  run(Effect.gen(function*() {
    const drops: Migration = { rejection: () => null }
    const renames: Migration = { rejection: (json) => ({ code: (json as Readonly<{ code: string }>).code.toUpperCase() }) }
    const asked = (migrations: ReadonlyArray<Migration>) =>
      Effect.scoped(Effect.gen(function*() {
        const handle = yield* (yield* launch({ sweep: 'none' })).deploy(refusing(migrations), { keep: 'forever' })
        yield* handle.create('r', { requestId: 'create' })
        return yield* handle.send('r', { _tag: 'Ask' }, { requestId: 'ask' })
      }))
    expect(yield* asked([])).toEqual({ _tag: 'Rejected', reason: { code: 'full' } })
    expect(yield* asked([drops])).toEqual({ _tag: 'Rejected', reason: null })
    expect(yield* asked([drops, renames])).toEqual({ _tag: 'Rejected', reason: null })
  })))
