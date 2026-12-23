/**
 * What `settled`, a drain, a deploy and the closing do beside other work: callers that never pause, a step under way, a
 * run whose end no step can take, and a step owed that goes on failing. The tests run on SQLite and on the host's clock.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError } from 'effect/sql'
import { noWork, operation, program, timer } from './program.ts'
import { launch, launchProbed, type Point } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { client } from './storage.test_databases.ts'

const keep = 'forever' as const

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(body).pipe(Effect.provide([client('sqlite'), Logger.layer([])])))

const within = <A, E, R>(millis: number, effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.timeoutOption(effect, millis), Option.getOrUndefined)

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

// Three callers send without a pause, each to an entity of its own. None of their steps starts anything.
test('settled ends beside callers whose steps start nothing', () =>
  run(Effect.gen(function*() {
    // A commit takes 3 ms, as on a server, so the steps of the callers overlap.
    const runtime = yield* launchProbed({
      sweep: 'none',
      probe: (point) => point === 'BeforeCommit' ? Effect.sleep(3) : Effect.void,
    })
    const counters = yield* runtime.deploy(counter(() => Effect.never), { keep })
    let going = true
    let sent = 0
    for (const id of ['a', 'b', 'c']) {
      yield* counters.create(id, { requestId: 'create' })
      yield* Effect.forkChild(Effect.gen(function*() {
        while (going) yield* counters.send(id, { _tag: 'Touch' }, { requestId: `${sent++}` })
      }))
    }
    yield* Effect.sleep(20)
    const ended = yield* within(1000, Effect.as(runtime.settled, 'ended'))
    going = false
    expect(ended).toBe('ended')
  })), 10_000)

// An entity holds an operation that runs and a timer. Its row becomes one no version reads, so the fire dies and
// the waker passes the entity over. The operation still runs.
test('settled waits for an operation that runs, though a fire of its entity died', () =>
  run(Effect.gen(function*() {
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
  run(Effect.gen(function*() {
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
  run(Effect.gen(function*() {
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
 * Closes a runtime while an entity of each of two programs is at work. The closing stops the operations of a program
 * whole before those of the program deployed before it. So `late`, which runs as the operation of the second program is
 * interrupted, runs in a process that has closed, beside the first program's fibers. `first` begins the work of the
 * first program, whose operation is `runner`.
 */
const closingBeside = (
  runner: Effect.Effect<typeof counted>,
  probe: (point: Point, entity: { readonly name: string }) => Effect.Effect<void>,
  late: Effect.Effect<unknown>,
) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed({ sweep: 'none', probe }), Scope.Scope, scope)
    const one = yield* runtime.deploy(counter(() => runner, 1, 'One'), { keep })
    const stopped = Effect.andThen(late, Effect.sleep(50))
    const two = yield* runtime.deploy(counter(() => Effect.onInterrupt(Effect.never, () => stopped), 1, 'Two'), { keep })
    yield* one.create('c', { requestId: 'create' })
    yield* two.create('c', { requestId: 'create' })
    yield* two.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* Effect.sleep(20)
    const sending = yield* Effect.forkChild(Effect.exit(one.send('c', { _tag: 'Go' }, { requestId: 'go' })))
    yield* Effect.sleep(20)
    yield* Scope.close(scope, Exit.void)
    yield* Fiber.join(sending)
  })

test('a run that ends once the scope has closed is told in no log, since the next process runs it again', async () => {
  let ended = false
  const errors = await errorsOf(Effect.gen(function*() {
    const ends = yield* Deferred.make<void>()
    const runner = Effect.as(Deferred.await(ends), counted).pipe(Effect.tap(Effect.sync(() => void (ended = true))))
    yield* closingBeside(runner, () => Effect.void, Deferred.succeed(ends, undefined))
  }))
  expect([ended, errors]).toEqual([true, []])
})

test('a step under way as the scope closes starts no run, and leaves its operation to the next process', () =>
  run(Effect.gen(function*() {
    const commits = yield* Deferred.make<void>()
    let begun = 0
    let steps = 0
    const probe = (point: Point, { name }: { readonly name: string }) =>
      Effect.suspend(() => point === 'BeforeCommit' && name === 'One' && ++steps === 2 ? Deferred.await(commits) : Effect.void)
    yield* closingBeside(Effect.sync(() => (begun++, counted)), probe, Deferred.succeed(commits, undefined))
    expect([steps, begun]).toEqual([2, 0])
    const runtime = yield* launch({ sweep: 'none' })
    const counters = yield* runtime.deploy(counter(() => Effect.sync(() => (begun++, counted)), 1, 'One'), { keep })
    yield* runtime.settled
    expect([(yield* counters.read('c'))?.projection, begun]).toEqual([1, 1])
  })), 10_000)

// The step commits long after the drain's time, and holds the owner of its entity until then.
test('a drain ends at its time, though a step under way still holds its entity', () =>
  run(Effect.gen(function*() {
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

// The step commits within the drain, and the process then holds the run it started.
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
    const handle = yield* runtime.deploy(mailer(Effect.void, sent), { keep })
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

// One entity is owed a restart, and each try fails in the database after 5 ms. The retry is 50 ms.
test('a step owed that fails in the database is taken again after the retry, and not at once', () =>
  run(Effect.gen(function*() {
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
  run(Effect.gen(function*() {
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
