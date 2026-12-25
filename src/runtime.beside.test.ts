/**
 * What `settled`, a drain, a deploy and the closing do beside other work: a step under way, a run whose end no step can
 * take, a newer launch, a transaction of the client, and a step owed that goes on failing. The waits beside callers that
 * never pause are in `runtime.busy.test.ts`. The tests run on SQLite and on the host's clock.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError } from 'effect/sql'
import { noWork, operation, program, timer } from './program.ts'
import { type Handle, launch, launchProbed, type Point, Unavailable } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { unquiet, within } from './runtime.test_shared.ts'
import { client } from './storage.test_databases.ts'

const keep = 'forever' as const

/** A timer due at `at`, and beside it an operation that `Go` starts. */
const both = (runner: Effect.Effect<void>) =>
  program({
    state: Schema.Struct({ at: Schema.Int, rang: Schema.Boolean, on: Schema.Boolean, ran: Schema.Boolean }),
    flags: Schema.Struct({ at: Schema.Int, on: Schema.Boolean }),
    inbound: Schema.TaggedStruct('Go', {}),
    internal: Schema.TaggedUnion({ Rang: {}, Ran: {} }),
    operation: Schema.TaggedStruct('Run', {}),
    projection: Schema.String,
  })({
    name: 'Both',
    keys: ['alarm', 'run'],
    init: ({ at, on }) => ({ at, rang: false, on, ran: false }),
    update: (message) => (state) =>
      message._tag === 'Go'
        ? { ...state, on: true }
        : message._tag === 'Rang'
        ? { ...state, rang: true }
        : { ...state, ran: true },
    work: ({ at, rang, on, ran }) => ({
      ...(rang ? noWork : { alarm: timer(DateTime.makeUnsafe(at), { _tag: 'Rang' } as const) }),
      ...(on && !ran ? { run: { _tag: 'Run' } as const } : noWork),
    }),
    operations: { Run: operation(() => Effect.as(runner, { _tag: 'Ran' } as const)) },
    project: ({ rang, ran }) => `${rang ? 'rang' : 'armed'} ${ran ? 'ran' : 'not ran'}`,
  })

// An entity holds an operation that runs and a timer. Its row becomes one no version reads, so the fire dies and
// the waker passes the entity over. The operation still runs.
test('settled waits for an operation that runs, though a fire of its entity died', () =>
  unquiet(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const ends = yield* Deferred.make<void>()
    const runtime = yield* launch({ sweep: 'none' })
    const handle = yield* runtime.deploy(both(Deferred.await(ends)), { keep })
    yield* handle.create('e', { requestId: 'create', flags: { at: Date.now() + 40, on: true } })
    yield* sql`UPDATE effecttea_entities SET state = '"no state"' WHERE id = 'e'`
    yield* Effect.sleep(120)
    const ended = yield* within(300, Effect.as(runtime.settled, 'ended'))
    expect([ended, yield* Deferred.isDone(ends)]).toEqual([undefined, false])
  })), 10_000)

// The fire of an entity dies on a row no version reads, and the waker passes the entity over. An operator mends the
// row, and a caller's step then starts an operation that never ends.
test('settled waits for an operation that a caller started on an entity passed over before', () =>
  unquiet(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch({ sweep: 'none' })
    const handle = yield* runtime.deploy(both(Effect.never), { keep })
    yield* handle.create('e', { requestId: 'create', flags: { at: Date.now() + 40, on: false } })
    const [row] = yield* sql<{ state: string }>`SELECT state FROM effecttea_entities WHERE id = 'e'`
    yield* sql`UPDATE effecttea_entities SET state = '"no state"' WHERE id = 'e'`
    yield* Effect.sleep(120)
    yield* sql`UPDATE effecttea_entities SET state = ${row!.state} WHERE id = 'e'`
    expect((yield* handle.send('e', { _tag: 'Go' }, { requestId: 'go' }))._tag).toBe('Accepted')
    expect(yield* within(300, Effect.as(runtime.settled, 'ended'))).toBe(undefined)
  })), 10_000)

/** The messages of the errors that `body` logs. */
const errorsOf = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) => {
  const errors: Array<string> = []
  const logger = Logger.make(({ logLevel, message }) => {
    if (logLevel === 'Error') errors.push(String(Array.isArray(message) ? message[0] : message))
  })
  return Effect.as(Effect.scoped(body), errors).pipe(Effect.provide([client('sqlite'), Logger.layer([logger])]), Effect.runPromise)
}

// The row becomes one no version reads while the run is under way, so the step of its end dies.
test('a run whose end no step can take is told in the log, and settled ends', async () => {
  const errors = await errorsOf(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const ends = yield* Deferred.make<void>()
    const runtime = yield* launch({ sweep: 'none' })
    const counters = yield* runtime.deploy(counter(() => Effect.as(Deferred.await(ends), counted)), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* sql`UPDATE effecttea_entities SET state = '"no state"' WHERE id = 'c'`
    yield* Deferred.succeed(ends, undefined)
    expect(yield* within(500, Effect.as(runtime.settled, 'ended'))).toBe('ended')
  }))
  expect(errors).toEqual(["the end of an operation of Counter 'c' died; it waits for a deploy"])
})

// The process holds the run on, so the machine does not take its operation for one that never started.
test('the end that no step could take is stepped by the next step of its entity, and the operation runs once', () =>
  unquiet(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const ends = yield* Deferred.make<void>()
    let begun = 0
    const runtime = yield* launch({ sweep: 'none' })
    const runner = () => Effect.suspend(() => (begun++, Effect.as(Deferred.await(ends), counted)))
    const counters = yield* runtime.deploy(counter(runner), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    const [row] = yield* sql<{ state: string }>`SELECT state FROM effecttea_entities WHERE id = 'c'`
    yield* sql`UPDATE effecttea_entities SET state = '"no state"' WHERE id = 'c'`
    yield* Deferred.succeed(ends, undefined)
    yield* runtime.settled
    yield* sql`UPDATE effecttea_entities SET state = ${row!.state} WHERE id = 'c'`
    yield* counters.send('c', { _tag: 'Touch' }, { requestId: 'touch' })
    yield* runtime.settled
    expect([(yield* counters.read('c'))?.projection, begun]).toEqual([1, 1])
  })))

/**
 * Closes a runtime while an entity of each of two programs is at work. The closing interrupts the run of the second
 * program first, since it began first. So `late`, which runs as that run is interrupted, runs in a process that has
 * closed, before any run of the first program is interrupted. The operation of the first program is `runner`, and the
 * scope closes once `reached` ends, as the test finds that program where it wants it.
 */
const closingBeside = (
  runner: Effect.Effect<typeof counted>,
  probe: (point: Point, entity: { readonly name: string }) => Effect.Effect<void>,
  reached: Effect.Effect<void>,
  late: Effect.Effect<unknown>,
) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed({ sweep: 'none', probe }), Scope.Scope, scope)
    const one = yield* runtime.deploy(counter(() => runner, 1, 'One'), { keep })
    const stopped = Effect.andThen(late, Effect.sleep(50))
    const running = yield* Deferred.make<void>()
    const held = Effect.onInterrupt(Effect.andThen(Deferred.succeed(running, undefined), Effect.never), () => stopped)
    const two = yield* runtime.deploy(counter(() => held, 1, 'Two'), { keep })
    yield* one.create('c', { requestId: 'create' })
    yield* two.create('c', { requestId: 'create' })
    yield* two.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* Deferred.await(running)
    const sending = yield* Effect.forkChild(Effect.exit(one.send('c', { _tag: 'Go' }, { requestId: 'go' })))
    yield* reached
    yield* Scope.close(scope, Exit.void)
    yield* Fiber.join(sending)
  })

test('a run that ends once the scope has closed is told in no log, since the next process runs it again', async () => {
  let ended = false
  const errors = await errorsOf(Effect.gen(function*() {
    const ends = yield* Deferred.make<void>()
    const running = yield* Deferred.make<void>()
    const runner = Deferred.succeed(running, undefined).pipe(
      Effect.andThen(Deferred.await(ends)),
      Effect.andThen(Effect.sync(() => (ended = true, counted))),
    )
    yield* closingBeside(runner, () => Effect.void, Deferred.await(running), Deferred.succeed(ends, undefined))
  }))
  expect([ended, errors]).toEqual([true, []])
})

test('a step under way as the scope closes starts no run, and leaves its operation to the next process', () =>
  unquiet(Effect.gen(function*() {
    const commits = yield* Deferred.make<void>()
    const committing = yield* Deferred.make<void>()
    const holding = Effect.andThen(Deferred.succeed(committing, undefined), Deferred.await(commits))
    let begun = 0
    let steps = 0
    const probe = (point: Point, { name }: { readonly name: string }) =>
      Effect.suspend(() => point === 'BeforeCommit' && name === 'One' && ++steps === 2 ? holding : Effect.void)
    const runner = Effect.sync(() => (begun++, counted))
    yield* closingBeside(runner, probe, Deferred.await(committing), Deferred.succeed(commits, undefined))
    expect([steps, begun]).toEqual([2, 0])
    const runtime = yield* launch({ sweep: 'none' })
    const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (begun++, counted)), 1, 'One'), { keep })
    yield* runtime.settled
    expect([(yield* counters.read('c'))?.projection, begun]).toEqual([1, 1])
  })), 10_000)

// The step commits long after the drain's time, and holds the owner of its entity until then.
test('a drain ends at its time, though a step under way still holds its entity', () =>
  unquiet(Effect.gen(function*() {
    let slow = false
    const probe = (point: Point) => Effect.suspend(() => point === 'BeforeCommit' && slow ? Effect.sleep(1500) : Effect.void)
    const scope = yield* Scope.make()
    const options = { sweep: 'none', drain: { millis: 100 }, probe } as const
    const runtime = yield* Effect.provideService(launchProbed(options), Scope.Scope, scope)
    const counters = yield* runtime.deploy(counter(() => Effect.never), { keep })
    yield* counters.create('c', { requestId: 'create' })
    slow = true
    const sending = yield* Effect.forkChild(counters.send('c', { _tag: 'Touch' }, { requestId: 'touch' }))
    yield* Effect.sleep(20)
    const from = Date.now()
    yield* Scope.close(scope, Exit.void)
    expect(Date.now() - from).toBeLessThan(1000)
    yield* Fiber.join(sending)
  })), 10_000)

// The drain begins while a step holds `a` and another holds `b`. A drain that asked for one owner after the other would
// come to `b` only once `a` is free, and find a later step there.
test('a drain waits for no step that begins after it, though an older one holds another entity', () =>
  unquiet(Effect.gen(function*() {
    const [first, second, later] = [yield* Deferred.make<void>(), yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const held: Array<Deferred.Deferred<void>> = []
    // Each step is held once it has committed, where it holds its entity and no connection.
    const probe = (point: Point) =>
      Effect.suspend(() => {
        const until = point === 'AfterCommit' ? held.shift() : undefined
        return until === undefined ? Effect.void : Deferred.await(until)
      })
    const scope = yield* Scope.make()
    const options = { sweep: 'none', drain: { millis: 5000 }, probe } as const
    const runtime = yield* Effect.provideService(launchProbed(options), Scope.Scope, scope)
    const counters = yield* runtime.deploy(counter(() => Effect.never), { keep })
    for (const id of ['a', 'b']) yield* counters.create(id, { requestId: 'create' })
    const touching = (id: string, requestId: string) =>
      Effect.tap(Effect.forkChild(counters.send(id, { _tag: 'Touch' }, { requestId })), Effect.sleep(20))
    held.push(first, second, later)
    const steps = [yield* touching('a', 'one'), yield* touching('b', 'one')]
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* Effect.sleep(20)
    steps.push(yield* touching('b', 'two'))
    yield* Deferred.succeed(second, undefined)
    yield* Effect.sleep(20)
    expect([held.length, closing.pollUnsafe()]).toEqual([0, undefined])
    yield* Deferred.succeed(first, undefined)
    const closed = yield* within(1000, Effect.as(Fiber.join(closing), 'closed'))
    yield* Deferred.succeed(later, undefined)
    for (const step of steps) yield* Fiber.join(step)
    expect(closed).toBe('closed')
  })), 10_000)

type Mailed = Readonly<{ _tag: 'Sent' }> | Readonly<{ _tag: 'Unsure' }>

/** A mail sent at most once, which `Go` starts. */
const mailer = (sending: Effect.Effect<void>, sent: Array<string>) =>
  program({
    state: Schema.Struct({ mail: Schema.Literals(['None', 'Sending', 'Sent', 'Unsure']) }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Go', {}),
    internal: Schema.TaggedUnion({ Sent: {}, Unsure: {} }),
    operation: Schema.TaggedStruct('Mail', {}),
    projection: Schema.String,
  })({
    name: 'Mailer',
    keys: ['mail'],
    init: () => ({ mail: 'None' }),
    update: (message) => () => ({ mail: message._tag === 'Go' ? 'Sending' : message._tag }),
    work: ({ mail }) => (mail === 'Sending' ? { mail: { _tag: 'Mail' } as const } : noWork),
    operations: {
      Mail: operation.atMostOnce(
        () => Effect.map(sending, (): Mailed => (sent.push('mail'), { _tag: 'Sent' })),
        (): Mailed => ({ _tag: 'Unsure' }),
      ),
    },
    project: ({ mail }) => mail,
  })

// The end of an at-most-once run dies on a row no version reads. Nothing runs any more, and the closing drains.
test('a drain does not wait for a run that ended and whose end no step can take', () =>
  Effect.runPromise(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const ends = yield* Deferred.make<void>()
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ sweep: 'none', drain: { millis: 1500 } }), Scope.Scope, scope)
    const handle = yield* runtime.deploy(mailer(Deferred.await(ends), []), { keep })
    yield* handle.create('m', { requestId: 'create' })
    yield* handle.send('m', { _tag: 'Go' }, { requestId: 'go' })
    yield* sql`UPDATE effecttea_entities SET state = '"no state"' WHERE id = 'm'`
    yield* Deferred.succeed(ends, undefined)
    yield* Effect.sleep(50)
    const from = Date.now()
    yield* Scope.close(scope, Exit.void)
    expect(Date.now() - from).toBeLessThan(1000)
  }).pipe(Effect.provide([client('sqlite'), Logger.layer([])]))), 10_000)

// The step commits within the drain, and the process then holds the run it started, whose mail takes a while.
test('a drain waits for the at-most-once operation that a step under way starts', () =>
  Effect.runPromise(Effect.gen(function*() {
    const sent: Array<string> = []
    const reached = yield* Deferred.make<void>()
    let armed = false
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'BeforeCommit' || !armed) return Effect.void
        armed = false
        return Effect.andThen(Deferred.succeed(reached, undefined), Effect.sleep(50))
      })
    const scope = yield* Scope.make()
    const options = { sweep: 'none', drain: { millis: 1000 }, probe } as const
    const runtime = yield* Effect.provideService(launchProbed(options), Scope.Scope, scope)
    const handle = yield* runtime.deploy(mailer(Effect.sleep(50), sent), { keep })
    yield* handle.create('m', { requestId: 'create' })
    armed = true
    const going = yield* Effect.forkChild(handle.send('m', { _tag: 'Go' }, { requestId: 'go' }))
    yield* Deferred.await(reached)
    yield* Scope.close(scope, Exit.void)
    yield* Fiber.join(going)
    const next = yield* Effect.scoped(Effect.gen(function*() {
      const again = yield* launch({ sweep: 'none' })
      const mails = yield* again.deploy(mailer(Effect.void, sent), { keep })
      yield* again.settled
      return (yield* mails.read('m'))?.projection
    }))
    expect([next, sent]).toEqual(['Sent', ['mail']])
  }).pipe(Effect.provide([client('sqlite'), Logger.layer([])]))), 10_000)

/** A letter that an operation prepares, which may run again, and that is then mailed at most once. */
const letters = (prepared: Effect.Effect<void>, sent: Array<string>) =>
  program({
    state: Schema.Struct({ letter: Schema.Literals(['Preparing', 'Sending', 'Sent', 'Unsure']) }),
    flags: Schema.Null,
    internal: Schema.TaggedUnion({ Prepared: {}, Sent: {}, Unsure: {} }),
    inbound: Schema.TaggedStruct('Nothing', {}),
    operation: Schema.TaggedUnion({ Prepare: {}, Mail: {} }),
    projection: Schema.String,
  })({
    name: 'Letter',
    keys: ['prepare', 'mail'],
    init: () => ({ letter: 'Preparing' }),
    update: (message) => (state) =>
      message._tag === 'Nothing' ? state : { letter: message._tag === 'Prepared' ? 'Sending' : message._tag },
    work: ({ letter }) =>
      letter === 'Preparing'
        ? { prepare: { _tag: 'Prepare' } as const }
        : letter === 'Sending'
        ? { mail: { _tag: 'Mail' } as const }
        : noWork,
    operations: {
      Prepare: operation(() => Effect.as(prepared, { _tag: 'Prepared' } as const)),
      Mail: operation.atMostOnce(
        (): Effect.Effect<Mailed> => Effect.sync(() => (sent.push('mail'), { _tag: 'Sent' })),
        (): Mailed => ({ _tag: 'Unsure' }),
      ),
    },
    project: ({ letter }) => letter,
  })

// No call is made once the closing begins. The end of a count is stepped as the closing begins. The preparation of a
// letter ends 10 ms later, and its step stores the mail. The process acts on each step 50 ms after its commit, so it
// has stopped once it would act on the mail's. The drain has 5 s.
test('a planned stop gives no unknown to a mail that the end of another operation starts within the drain', () =>
  unquiet(Effect.gen(function*() {
    const sent: Array<string> = []
    const [countEnds, prepared] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    let slow = false
    const probe = (point: Point) => Effect.suspend(() => point === 'AfterCommit' && slow ? Effect.sleep(50) : Effect.void)
    const scope = yield* Scope.make()
    const options = { sweep: 'none', drain: { millis: 5000 }, probe } as const
    const runtime = yield* Effect.provideService(launchProbed(options), Scope.Scope, scope)
    const counters = yield* runtime.deploy(counter(() => Effect.as(Deferred.await(countEnds), counted)), { keep })
    const handle = yield* runtime.deploy(letters(Deferred.await(prepared), sent), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* handle.create('l', { requestId: 'create' })
    yield* Effect.sleep(20)
    slow = true
    yield* Deferred.succeed(countEnds, undefined)
    yield* Effect.sleep(10)
    const from = Date.now()
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* Effect.sleep(10)
    yield* Deferred.succeed(prepared, undefined)
    yield* Fiber.join(closing)
    const took = Date.now() - from
    const again = yield* launch({ sweep: 'none' })
    const mails = yield* again.deploy(letters(Effect.void, sent), { keep })
    yield* again.settled
    expect(took).toBeLessThan(2500)
    expect([(yield* mails.read('l'))?.projection, sent]).toEqual(['Sent', ['mail']])
  }), ['sqlite', 'pg']), 20_000)

/** What the work of the entity `id` holds, as an operator reads it: the incarnation of each piece. */
const incarnations = (handle: Handle<any>, id: string) =>
  Effect.map(handle.inspect(id), (found) => found?.work.map(({ incarnation }) => incarnation))

// The drain waits for the mail of `a`. A caller asks for that of `b` meanwhile, which the process stores and does not
// start. The second process starts it, and dies as it runs. So the third one cannot tell whether the mail was sent.
test('a mail that a process leaves as it closes is started once: the next process starts it, and a crash there makes it unknown', () =>
  unquiet(Effect.gen(function*() {
    const begun: Array<string> = []
    const ends = yield* Deferred.make<void>()
    const running = (by: string, sending: Effect.Effect<void>) =>
      mailer(Effect.andThen(Effect.sync(() => begun.push(by)), sending), [])
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ sweep: 'none', drain: { millis: 5000 } }), Scope.Scope, scope)
    const handle = yield* runtime.deploy(running('first', Deferred.await(ends)), { keep })
    for (const id of ['a', 'b']) yield* handle.create(id, { requestId: 'create' })
    yield* handle.send('a', { _tag: 'Go' }, { requestId: 'go' })
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* Effect.sleep(20)
    expect((yield* handle.send('b', { _tag: 'Go' }, { requestId: 'go' }))._tag).toBe('Accepted')
    // Another step of the process that closes meets the operation it left.
    yield* handle.create('b', { requestId: 'create' })
    yield* Deferred.succeed(ends, undefined)
    yield* Fiber.join(closing)
    expect([begun, yield* incarnations(handle, 'a'), yield* incarnations(handle, 'b')]).toEqual([['first'], [], [0]])
    yield* Effect.scoped(Effect.gen(function*() {
      const mails = yield* (yield* launch({ sweep: 'none' })).deploy(running('second', Effect.never), { keep })
      yield* Effect.sleep(20)
      expect([begun, yield* incarnations(mails, 'b')]).toEqual([['first', 'second'], [1]])
    }))
    const third = yield* launch({ sweep: 'none' })
    const mails = yield* third.deploy(running('third', Effect.void), { keep })
    yield* third.settled
    const shown = [(yield* mails.read('a'))?.projection, (yield* mails.read('b'))?.projection]
    expect([begun, shown]).toEqual([['first', 'second'], ['Sent', 'Unsure']])
  }), ['sqlite', 'pg']), 20_000)

test('a creation as the process closes leaves its operation to the next process', () =>
  unquiet(Effect.gen(function*() {
    const sent: Array<string> = []
    const ends = yield* Deferred.make<void>()
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ sweep: 'none', drain: { millis: 5000 } }), Scope.Scope, scope)
    const mails = yield* runtime.deploy(mailer(Deferred.await(ends), sent), { keep })
    let prepared = 0
    const preparing = Effect.sync(() => void prepared++)
    const handle = yield* runtime.deploy(letters(preparing, sent), { keep })
    yield* mails.create('m', { requestId: 'create' })
    yield* mails.send('m', { _tag: 'Go' }, { requestId: 'go' })
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* Effect.sleep(20)
    expect((yield* handle.create('l', { requestId: 'create' }))._tag).toBe('Created')
    yield* Effect.sleep(20)
    expect([prepared, yield* incarnations(handle, 'l')]).toEqual([0, [0]])
    yield* Deferred.succeed(ends, undefined)
    yield* Fiber.join(closing)
    const again = yield* launch({ sweep: 'none' })
    const next = yield* again.deploy(letters(preparing, sent), { keep })
    yield* again.settled
    expect([prepared, (yield* next.read('l'))?.projection, sent]).toEqual([1, 'Sent', ['mail', 'mail']])
  })), 10_000)

// The answer to the commit of `a` comes once a newer launch has stopped the process, and its scope has begun to close.
test('a process a newer launch stopped stays stopped as its scope closes, and acts on no commit', () =>
  unquiet(Effect.gen(function*() {
    const committed = yield* Deferred.make<void>()
    const heard = yield* Deferred.make<void>()
    let armed = false
    const probe = (point: Point) =>
      Effect.suspend(() => {
        if (point !== 'AfterCommit' || !armed) return Effect.void
        armed = false
        return Effect.andThen(Deferred.succeed(committed, undefined), Deferred.await(heard))
      })
    const scope = yield* Scope.make()
    const older = yield* Effect.provideService(launchProbed({ drain: { millis: 1000 }, probe }), Scope.Scope, scope)
    const mailers = yield* older.deploy(mailer(Effect.never, []), { keep })
    for (const id of ['a', 'b']) yield* mailers.create(id, { requestId: 'create' })
    armed = true
    const sent = yield* Effect.forkChild(mailers.send('a', { _tag: 'Go' }, { requestId: 'go' }))
    yield* Deferred.await(committed)
    yield* launch()
    yield* Effect.exit(mailers.send('b', { _tag: 'Go' }, { requestId: 'go' }))
    const from = Date.now()
    const closed = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* Effect.sleep(20)
    const read = yield* within(200, Effect.exit(mailers.readAfter('b', 1_000)))
    yield* Deferred.succeed(heard, undefined)
    yield* Fiber.join(sent)
    yield* Fiber.join(closed)
    expect(read !== undefined && Exit.isFailure(read) && Cause.squash(read.cause)).toBeInstanceOf(Unavailable)
    expect(Date.now() - from).toBeLessThan(900)
  })), 10_000)

// The fiber that closes the scope holds the one connection of the client. The operation says at each beat that it runs.
test('a scope closed within a transaction of the client stops the operations', () =>
  unquiet(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    let beats = 0
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ drain: { millis: 100 } }), Scope.Scope, scope)
    const beating = Effect.forever(Effect.andThen(Effect.sync(() => beats++), Effect.sleep(2)))
    const counters = yield* runtime.deploy(counter(() => beating), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* Effect.sleep(20)
    yield* sql.withTransaction(Scope.close(scope, Exit.void))
    const heard = beats
    yield* Effect.sleep(50)
    expect([heard > 0, beats - heard]).toEqual([true, 0])
  })), 10_000)

// The closing holds the one connection. A closing that waited for the run would wait for its finalizer, which reads.
test('a scope closed within a transaction of the client closes, though a run reads the database as it is interrupted', () =>
  unquiet(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    let read = 0
    const reading = Effect.onInterrupt(Effect.never, () => Effect.andThen(Effect.orDie(sql`SELECT 1`), Effect.sync(() => read++)))
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), Scope.Scope, scope)
    const counters = yield* runtime.deploy(counter(() => reading), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* Effect.sleep(20)
    const closed = yield* Deferred.make<void>()
    yield* Effect.forkDetach(sql.withTransaction(
      Effect.andThen(Scope.close(scope, Exit.void), Deferred.succeed(closed, undefined)),
    ))
    expect(yield* within(2000, Effect.as(Deferred.await(closed), 'closed'))).toBe('closed')
    yield* Effect.sleep(20)
    expect(read).toBe(1)
  })), 10_000)

// The step of a caller waits for the connection of the transaction that closes the scope, and a closing interrupts no
// caller. The step begins its own transaction in a process that has closed, and stores the mail for the next one.
test('a step that waits for the connection of a closing leaves what it stores to the next process, which starts it', () =>
  unquiet(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const sent: Array<string> = []
    const [open, closes] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), Scope.Scope, scope)
    const handle = yield* runtime.deploy(mailer(Effect.void, sent), { keep })
    yield* handle.create('m', { requestId: 'create' })
    const closing = yield* Effect.forkChild(sql.withTransaction(Effect.gen(function*() {
      yield* Deferred.succeed(open, undefined)
      yield* Deferred.await(closes)
      yield* Scope.close(scope, Exit.void)
    })))
    yield* Deferred.await(open)
    const going = yield* Effect.forkChild(handle.send('m', { _tag: 'Go' }, { requestId: 'go' }))
    yield* Effect.sleep(20)
    yield* Deferred.succeed(closes, undefined)
    yield* Fiber.join(closing)
    expect((yield* Fiber.join(going))._tag).toBe('Accepted')
    expect([(yield* handle.read('m'))?.projection, sent]).toEqual(['Sending', []])
    const again = yield* launch({ sweep: 'none' })
    const mails = yield* again.deploy(mailer(Effect.void, sent), { keep })
    yield* again.settled
    expect([(yield* mails.read('m'))?.projection, sent]).toEqual(['Sent', ['mail']])
  })), 10_000)

// One entity is owed a restart, and each try fails in the database after 5 ms. The retry is 50 ms.
test('a step owed that fails in the database is taken again after the retry, and not at once', () =>
  unquiet(Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      const counters = yield* (yield* launch({ sweep: 'none' })).deploy(counter(() => Effect.never), { keep })
      yield* counters.create('e', { requestId: 'create' })
      yield* counters.send('e', { _tag: 'Go' }, { requestId: 'go' })
    }))
    const tries: Array<number> = []
    const from = Date.now()
    const runtime = yield* launchProbed({
      sweep: 'none',
      retry: { millis: 50 },
      probe: (point) =>
        Effect.suspend(() => {
          if (point !== 'BeforeCommit') return Effect.void
          tries.push(Date.now() - from)
          const failed = Effect.die(new SqlError.SqlError({ reason: new SqlError.LockTimeoutError({ cause: null }) }))
          return Effect.andThen(Effect.sleep(5), failed)
        }),
    })
    yield* Effect.forkChild(runtime.deploy(counter(() => Effect.succeed(counted)), { keep }))
    yield* Effect.sleep(600)
    expect(tries.length).toBeLessThan(14)
  })), 10_000)

// Two entities are restarted. The restart of `a` commits and its run ends at once, and the step of that end dies
// while the deploy still waits for the restart of `b`.
test('a deploy does not die of the end of a run of an entity whose restart committed', () =>
  unquiet(Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      const counters = yield* (yield* launch({ sweep: 'none' })).deploy(counter(() => Effect.never), { keep })
      for (const id of ['a', 'b']) {
        yield* counters.create(id, { requestId: 'create' })
        yield* counters.send(id, { _tag: 'Go' }, { requestId: 'go' })
      }
    }))
    const seen = { a: 0, b: 0 }
    const runtime = yield* launchProbed({
      sweep: 'none',
      probe: (point, { id }) =>
        Effect.suspend(() => {
          if (point !== 'BeforeCommit') return Effect.void
          const turn = ++seen[id as 'a' | 'b']
          if (id === 'b' && turn === 1) return Effect.sleep(200)
          return id === 'a' && turn === 2 ? Effect.die(new Error('the end of a died')) : Effect.void
        }),
    })
    const deployed = yield* Effect.exit(runtime.deploy(counter(() => Effect.succeed(counted)), { keep }))
    expect(deployed._tag).toBe('Success')
  })), 10_000)
