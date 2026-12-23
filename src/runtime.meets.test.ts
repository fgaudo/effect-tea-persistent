/**
 * What a process meets in a transaction, by the machine: an operation it never started, thousands of messages that wait,
 * a parameter of any JSON, and the work a new version changes while the entity is suspended.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schema from 'effect/Schema'
import { SqlClient, SqlError } from 'effect/sql'
import * as Machine from './machine.ts'
import { defect, Entities, type IdempotencyKey, key, noWork, operation, program, timer } from './program.ts'
import { launch, launchProbed, type Point } from './runtime.ts'
import { clientOf, dialects, quiet, quietly } from './runtime.test_shared.ts'
import { onEach } from './storage.test_databases.ts'

const epoch = DateTime.makeUnsafe(0)

/** A letter sent at most once, which is `Unsure` where nobody knows whether it was sent. */
const letter = (sent: Array<string>) => {
  type Told = Readonly<{ _tag: 'Sent' }> | Readonly<{ _tag: 'Unsure' }>
  return program({
    state: Schema.Struct({ status: Schema.Literals(['Draft', 'Sending', 'Sent', 'Unsure']) }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Send', {}),
    internal: Schema.TaggedUnion({ Sent: {}, Unsure: {} }),
    operation: Schema.TaggedStruct('Mail', {}),
    projection: Schema.String,
  })({
    name: 'Letter',
    keys: ['mail'],
    init: () => ({ status: 'Draft' }),
    update: (message) => () => ({ status: message._tag === 'Send' ? 'Sending' : message._tag }),
    work: ({ status }) => status === 'Sending' ? { mail: { _tag: 'Mail' } } : noWork,
    operations: {
      Mail: operation.atMostOnce(
        () => Effect.sync((): Told => (sent.push('mail'), { _tag: 'Sent' })),
        (): Told => ({ _tag: 'Unsure' }),
      ),
    },
    project: ({ status }) => status,
  })
}

const lostConnection = new SqlError.SqlError({
  reason: new SqlError.UnknownError({ cause: null, message: 'the connection was lost' }),
})

// The process lives on and never started the operation, so it knows that the operation did not act.
test('an at-most-once operation whose step committed and was given as failed runs in the process that goes on', () =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(
      Effect.scoped(Effect.gen(function*() {
        const sent: Array<string> = []
        const lost = { next: false }
        const probe = (point: Point) =>
          Effect.suspend(() => {
            if (point !== 'AfterCommit' || !lost.next) return Effect.void
            lost.next = false
            return Effect.die(lostConnection)
          })
        const runtime = yield* launchProbed({ probe })
        const handle = yield* runtime.deploy(letter(sent), { keep: 'forever' })
        yield* handle.create('l', { requestId: 'creation' })
        lost.next = true
        expect(Exit.isFailure(yield* Effect.exit(handle.send('l', { _tag: 'Send' }, { requestId: 'send' })))).toBe(true)
        expect(yield* handle.send('l', { _tag: 'Send' }, { requestId: 'send' })).toEqual({ _tag: 'Accepted' })
        yield* runtime.settled
        expect([(yield* handle.read('l'))?.projection, sent]).toEqual(['Sent', ['mail']])
      })).pipe(Effect.provide(clientOf(dialect)), quietly),
    )), 60_000)

/** A batch of jobs, one under each number, whose job 0 ends with a message `update` dies on. */
const jobs = program({
  state: Schema.Struct({ left: Schema.Array(Schema.Int) }),
  flags: Schema.Int,
  inbound: Schema.Never,
  internal: Schema.TaggedStruct('Done', { job: Schema.Int }),
  operation: Schema.TaggedStruct('Do', { job: Schema.Int }),
  projection: Schema.Int,
})({
  name: 'Jobs',
  keys: [key('job', Schema.Int)],
  init: (count) => ({ left: Array.from({ length: count }, (_, job) => job) }),
  update: ({ job }) => ({ left }) => job === 0 ? defect('job 0 cannot end') : { left: left.filter((other) => other !== job) },
  work: ({ left }) => ({ job: left.map((job) => [job, { _tag: 'Do', job }] as const) }),
  operations: { Do: operation(({ job }) => Effect.succeed({ _tag: 'Done', job } as const)) },
  project: ({ left }) => left.length,
})

/** How many times a process that meets a suspended entity reads a message that waits, with `count` of them waiting. */
const readings = (count: number) => {
  const started = Machine.start(jobs, 'j', count, epoch, { _tag: 'Caller', id: 'creation' })
  if (started._tag !== 'Created') throw new Error('the jobs are not created')
  let { machine } = started
  for (let job = 0; job < count; job++) {
    const run = { key: { name: 'job', parameter: job }, incarnation: job + 1 }
    machine = Machine.step(jobs, machine, { _tag: 'Complete', ...run, message: { _tag: 'Done', job } }).machine
    if (job === 0) machine = Machine.step(jobs, machine, { _tag: 'Handle', at: epoch }).machine
  }
  expect([machine.stored.suspension?.on, machine.stored.mailbox.length]).toEqual([{ _tag: 'Message' }, count])
  let read = 0
  const mailbox = machine.stored.mailbox.map((envelope) => ({
    ...envelope,
    get key() {
      read++
      return envelope.key
    },
  }))
  Machine.meet(jobs, { ...machine.stored, mailbox }, [])
  return read
}

// Every transaction of a suspended entity meets it, and so does each send of an operation that waits for it.
test('meeting a suspended entity reads each message that waits a fixed number of times, however many wait', () => {
  expect(readings(200) / 200).toBeLessThanOrEqual(2 * readings(50) / 50)
})

const Mark = Schema.NullOr(Schema.Union([Schema.String, Schema.Number, Schema.Record(Schema.String, Schema.Int)]))

/** Parameters at the ends of what JSON holds: characters no column of text holds, a zero with a sign, fields in no order. */
const marks = [null, '', 'null', '\u0000', '\ud800', -0, 1e21, { 10: 1, 9: 2, b: 3, a: 4 }]

/** Counts what it hears. */
const ear = program({
  state: Schema.Struct({ heard: Schema.Int }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Hear', {}),
  projection: Schema.Int,
})({
  name: 'Ear',
  init: () => ({ heard: 0 }),
  update: () => ({ heard }) => ({ heard: heard + 1 }),
  project: ({ heard }) => heard,
})

/** Tells the ear once for each mark, by a run that waits after it is answered until `open`. */
const teller = (given: Array<IdempotencyKey>, open: boolean) =>
  program({
    state: Schema.Struct({ left: Schema.Array(Schema.Struct({ mark: Mark, at: Schema.Int })) }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.TaggedStruct('Told', { at: Schema.Int }),
    operation: Schema.TaggedStruct('Tell', { at: Schema.Int }),
    projection: Schema.Int,
  })({
    name: 'Teller',
    keys: [key('tell', Mark)],
    init: () => ({ left: marks.map((mark, at) => ({ mark, at })) }),
    update: (message) => ({ left }) => ({ left: left.filter(({ at }) => at !== message.at) }),
    work: ({ left }) => ({ tell: left.map(({ mark, at }) => [mark, { _tag: 'Tell', at }] as const) }),
    operations: {
      Tell: operation(({ at }, idempotencyKey) =>
        Effect.gen(function*() {
          given.push(idempotencyKey)
          yield* (yield* Entities).send(ear, 'e', { _tag: 'Hear' }, 'tell')
          return open ? { _tag: 'Told', at } as const : yield* Effect.never
        })),
    },
    project: ({ left }) => left.length,
  })

test('a parameter of any JSON keys one run through a crash: one idempotency key, one request, and no reply left once it ends', () =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(
      Effect.gen(function*() {
        const lived = (open: boolean) =>
          Effect.scoped(Effect.gen(function*() {
            const given: Array<IdempotencyKey> = []
            const runtime = yield* launch()
            const ears = yield* runtime.deploy(ear, { keep: 'forever' })
            yield* ears.create('e', { requestId: 'creation' })
            const tellers = yield* runtime.deploy(teller(given, open), { keep: 'forever' })
            yield* tellers.create('t', { requestId: 'creation' })
            yield* quiet
            return { given: given.sort(), left: (yield* tellers.read('t'))?.projection, heard: (yield* ears.read('e'))?.projection }
          }))
        const before = yield* lived(false)
        const after = yield* lived(true)
        expect(new Set(before.given).size).toBe(marks.length)
        expect(after).toEqual({ given: before.given, left: 0, heard: marks.length })
        const sql = yield* SqlClient.SqlClient
        expect(yield* sql`SELECT request FROM effecttea_replies WHERE sender_name IS NOT NULL`).toEqual([])
      }).pipe(Effect.provide(clientOf(dialect)), quietly),
    )), 60_000)

/** A reminder and a look-up that acts on nothing, whose first version dies on what either says. */
const desk = (version: Readonly<{ dies: boolean; at: number; query: string }>) =>
  program({
    state: Schema.Struct({ told: Schema.Array(Schema.String) }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.TaggedUnion({ Rang: {}, Found: { query: Schema.String } }),
    operation: Schema.TaggedStruct('Find', { query: Schema.String }),
    projection: Schema.Int,
  })({
    name: 'Desk',
    keys: ['reminder', 'find'],
    init: () => ({ told: [] }),
    update: (message) => ({ told }) =>
      version.dies ? defect('not yet') : { told: [...told, message._tag === 'Rang' ? 'rang' : message.query] },
    work: ({ told }) => ({
      ...(told.includes('rang') ? {} : { reminder: timer(DateTime.makeUnsafe(version.at), { _tag: 'Rang' }) }),
      ...(told.includes(version.query) ? {} : { find: { _tag: 'Find', query: version.query } as const }),
    }),
    operations: { Find: operation.droppable(({ query }) => Effect.succeed({ _tag: 'Found', query } as const)) },
    project: ({ told }) => told.length,
  })

test('a version that moves the timer and changes the look-up an entity is suspended behind starts both anew, and hears neither old message', () => {
  const first = desk({ dies: true, at: 10, query: 'old' })
  const created = Machine.start(first, 'd', null, epoch, { _tag: 'Caller', id: 'creation' })
  if (created._tag !== 'Created') throw new Error('the desk is not created')
  const reminder = { key: { name: 'reminder' }, incarnation: 1 }
  const find = { key: { name: 'find' }, incarnation: 2 }
  let { machine } = Machine.step(first, created.machine, { _tag: 'Fire', ...reminder })
  machine = Machine.step(first, machine, { _tag: 'Handle', at: epoch }).machine
  machine = Machine.step(first, machine, { _tag: 'Complete', ...find, message: { _tag: 'Found', query: 'old' } }).machine
  expect([machine.stored.suspension?.on, machine.stored.mailbox.length]).toEqual([{ _tag: 'Message' }, 2])
  const fixed = desk({ dies: false, at: 20, query: 'new' })
  const resumed = Machine.step(fixed, machine, { _tag: 'Resume' })
  expect(resumed.outputs).toMatchObject([
    { _tag: 'Armed', key: reminder.key, incarnation: 3, timer: { at: DateTime.makeUnsafe(20) } },
    { _tag: 'Started', key: find.key, incarnation: 4, operation: { query: 'new' } },
  ])
  const one = Machine.step(fixed, resumed.machine, { _tag: 'Handle', at: epoch })
  const two = Machine.step(fixed, one.machine, { _tag: 'Handle', at: epoch })
  expect([...one.outputs, ...two.outputs]).toEqual([{ _tag: 'Dropped', ...reminder }, { _tag: 'Dropped', ...find }])
  expect([two.machine.stored.state, two.machine.stored.mailbox]).toEqual([{ told: [] }, []])
})
