/**
 * What a program's schemas write, read back by another process: names that every object holds, values of types that JSON
 * lacks, classes, and an operation under way whose schema gained or lost a field.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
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
import { onHostClock, quiet } from './runtime.test_shared.ts'

const at = DateTime.makeUnsafe('2026-12-23T10:00:00Z')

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
  onHostClock(Effect.gen(function*() {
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
  onHostClock(Effect.gen(function*() {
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
      init: (_, { at }) => ({ total: 2n ** 70n, since: DateTime.toDateUtc(at), by: new Map() }),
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

// `Schema.optional` compiles where TypeScript runs without `exactOptionalPropertyTypes`, which this repository sets.
test('a field set to undefined is stored as left out, and read so by the step after and by another process', () => {
  type Noted = Readonly<{ note?: string }>
  const Noted = Schema.Struct({ note: Schema.optional(Schema.String) }) as unknown as Schema.Codec<Noted, Json>
  const unset = { note: undefined } as unknown as Noted
  const kept: Array<unknown> = []
  const noted = program({
    state: Schema.Struct({ held: Noted }),
    flags: Noted,
    inbound: Schema.TaggedStruct('Keep', { held: Noted }),
    internal: Schema.TaggedStruct('Kept', { held: Noted }),
    operation: Schema.TaggedStruct('Store', { held: Noted }),
    projection: Schema.Struct({ held: Noted }),
  })({
    name: 'Noted',
    keys: [key('store', Noted)],
    init: (held) => ({ held }),
    update: ({ held }) => (state) => {
      kept.push(state.held)
      return { held }
    },
    work: ({ held }) => ({ store: [[held, { _tag: 'Store', held }]] }),
    operations: { Store: operation(() => Effect.never) },
    project: (state) => state,
  })
  return onHostClock(Effect.gen(function*() {
    const first = yield* Effect.scoped(Effect.gen(function*() {
      const handle = yield* (yield* launch()).deploy(noted, { keep: 'forever' })
      expect(yield* handle.create('n', { requestId: 'c', flags: unset })).toEqual({ _tag: 'Created' })
      expect((yield* handle.read('n'))?.projection).toStrictEqual({ held: {} })
      return yield* handle.inspect('n')
    }))
    expect(first?.work).toMatchObject([{ key: { name: 'store', parameter: {} } }])
    expect(first?.work[0]?.key).toStrictEqual({ name: 'store', parameter: {} })
    expect(yield* check(noted, { limit: 1 })).toMatchObject({ active: { checked: 1, failing: 0 } })
    const again = yield* (yield* launch()).deploy(noted, { keep: 'forever' })
    yield* quiet
    // The operation is the one stored, since its key and its JSON are.
    expect((yield* again.inspect('n'))?.work).toEqual(first!.work)
    expect(yield* again.suspended).toEqual([])
    yield* Effect.exit(again.send('n', { _tag: 'Keep', held: unset }, { requestId: 'r' }))
    for (const held of kept) expect(held).toStrictEqual({})
    expect(kept.length).toBeGreaterThan(0)
  }))
})

// An operation and a timer are stored within an envelope of the library's, and a timer is told by a symbol.
test('a timer whose message has a field left undefined fires, and an operation with such fields runs', () => {
  const note = Schema.optional(Schema.String)
  const Left = Schema.Struct({ note, operation: note }) as unknown as Schema.Codec<Readonly<{ note?: string; operation?: string }>, Json>
  const left = { note: undefined, operation: undefined } as {}
  const given: Array<unknown> = []
  const alarm = program({
    state: Schema.Struct({ rung: Schema.Int, stored: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Never', {}),
    internal: Schema.Union([Schema.TaggedStruct('Ring', { left: Left }), Schema.TaggedStruct('Stored', {})]),
    operation: Schema.TaggedStruct('Store', { left: Left }),
    projection: Schema.Struct({ rung: Schema.Int, stored: Schema.Int }),
  })({
    name: 'Alarm',
    keys: ['ring', 'store'],
    init: () => ({ rung: 0, stored: 0 }),
    update: (message) => (state) => {
      given.push(message)
      return message._tag === 'Ring' ? { ...state, rung: 1 } : { ...state, stored: 1 }
    },
    work: ({ rung, stored }) => ({
      ...(rung === 0 && { ring: timer(at, { _tag: 'Ring', left }) }),
      ...(stored === 0 && { store: { _tag: 'Store', left } }),
    }),
    operations: {
      Store: operation((work) => Effect.sync(() => {
        given.push(work)
        return { _tag: 'Stored' } as const
      })),
    },
    project: (state) => state,
  })
  return onHostClock(Effect.gen(function*() {
    const handle = yield* (yield* launch()).deploy(alarm, { keep: 'forever' })
    yield* handle.create('a', { requestId: 'c' })
    yield* quiet
    expect((yield* handle.read('a'))?.projection).toEqual({ rung: 1, stored: 1 })
    expect(given).toContainEqual({ _tag: 'Ring', left: {} })
    expect(given).toContainEqual({ _tag: 'Store', left: {} })
  }))
})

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

/** A mail under way for ever, whose operation is `made` of the schema `mail`. Its runner records its key in `given`. */
const mails = (given: Array<IdempotencyKey>, mail: Schema.Codec<any, Json>, made: Readonly<{ to: string; subject?: string }>) =>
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
    work: ({ sent }) => (sent ? noWork : { mail: { _tag: 'Mail', ...made } }),
    operations: {
      Mail: operation((_: unknown, { idempotencyKey }) =>
        Effect.andThen(Effect.sync(() => given.push(idempotencyKey)), Effect.never)),
    },
    project: ({ sent }) => sent,
  })

describe('an operation under way passes the check, and keeps its key at the deploy, with no migration', () => {
  const Plain = Schema.TaggedStruct('Mail', { to: Schema.String })
  const Subject = Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('Hello')))
  const WithSubject = Schema.TaggedStruct('Mail', { to: Schema.String, subject: Subject })

  type Version = readonly [mail: Schema.Codec<any, Json>, made: Readonly<{ to: string; subject?: string }>]
  /** Deploys `second` over a mail of `first`. A version that computes another mail, `other`, is refused by the check. */
  const deployed = (first: Version, second: Version, other: Version) =>
    onHostClock(Effect.gen(function*() {
      const given: Array<IdempotencyKey> = []
      yield* Effect.scoped(Effect.gen(function*() {
        const handle = yield* (yield* launch()).deploy(mails(given, ...first), { keep: 'forever' })
        yield* handle.create('m', { requestId: 'c' })
        yield* quiet
      }))
      expect((yield* check(mails(given, ...second), { limit: 1 })).active).toEqual({ checked: 1, failing: 0, failed: [] })
      expect((yield* check(mails(given, ...other), { limit: 0 })).active).toEqual({ checked: 1, failing: 1, failed: [] })
      yield* Effect.scoped(Effect.gen(function*() {
        const handle = yield* (yield* launch()).deploy(mails(given, ...second), { keep: 'forever' })
        yield* quiet
        expect(yield* handle.suspended).toEqual([])
      }))
      expect(given).toHaveLength(2)
      expect(given[1]).toBe(given[0]!)
    }))

  const plain: Version = [Plain, { to: 'ann' }]
  const greeting: Version = [WithSubject, { to: 'ann', subject: 'Hello' }]

  test('where its schema gains a field with a default', () =>
    deployed(plain, greeting, [WithSubject, { to: 'ann', subject: 'Goodbye' }]))

  test('where its schema loses a field', () => deployed(greeting, plain, [Plain, { to: 'bob' }]))
})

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

test('a reason that a version drops is given to no migration after it', () =>
  onHostClock(Effect.gen(function*() {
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

// `OptionFromNullishOr` writes `None` as `undefined`, which an optional field takes. Left out, as a field that is
// `undefined` is, it would be read as no change of the email by the runner, and by whoever reads the outbox.
test('a value of an optional field that its schema writes as undefined is refused, and not stored as left out', () => {
  type Change = Readonly<{ _tag: 'Change'; email?: Option.Option<string>; within?: Option.Option<Omit<Change, '_tag' | 'within'>> }>
  const email = Schema.optional(Schema.OptionFromNullishOr(Schema.String))
  const Change = Schema.TaggedStruct('Change', {
    email,
    within: Schema.optional(Schema.OptionFromNullOr(Schema.Struct({ email }))),
  }) as unknown as Schema.Codec<Change, Json>
  const contact = program({
    state: Schema.Struct({ changes: Schema.Int }),
    flags: Schema.Null,
    inbound: Change,
    projection: Schema.Int,
  })({
    name: 'Contact',
    keys: [],
    init: () => ({ changes: 0 }),
    update: () => ({ changes }) => ({ changes: changes + 1 }),
    project: ({ changes }) => changes,
  })
  return onHostClock(Effect.gen(function*() {
    const contacts = yield* (yield* launch()).deploy(contact, { keep: 'forever', outbox: true })
    yield* contacts.create('c', { requestId: 'c' })
    const sent = (fields: Omit<Change, '_tag'>, requestId: string) =>
      Effect.exit(contacts.send('c', { _tag: 'Change', ...fields }, { requestId }))
    for (const [at, fields] of [{ email: undefined } as {}, { email: Option.some('ann@example.com') }].entries()) {
      expect(yield* sent(fields, `r${at}`)).toEqual(Exit.succeed({ _tag: 'Accepted' }))
    }
    const none = { email: Option.none() }
    for (const [at, fields] of [none, { within: Option.some(none) }].entries()) {
      const cleared = yield* sent(fields, `n${at}`)
      expect(Exit.isFailure(cleared) && Cause.pretty(cleared.cause)).toContain('encodes to what JSON does not hold')
    }
  }))
})
