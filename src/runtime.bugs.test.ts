/**
 * The open bugs of the runtime and of the machine under it, by the number each has in `docs/bugs.md`. The fix of a bug
 * moves its test to the file of the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import type * as Scope from 'effect/Scope'
import { SqlClient, SqlError } from 'effect/sql'
import { type Json, noWork, operation, program, timer } from './program.ts'
import { launch, launchProbed, type Point } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { clientOf, dialects, quiet, quietly } from './runtime.test_shared.ts'
import { client, onEach } from './storage.test_databases.ts'

const keep = 'forever' as const

/** Runs `body` on a new database of SQLite, in a scope of its own, and logs nothing. */
const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(body).pipe(Effect.provide([client('sqlite'), Logger.layer([])])))

/**
 * `real`, whose fiber hears of a commit once `answer` ends. The commit is visible to every other fiber before that, as
 * on a pool, where the answer to a `COMMIT` and to a reading come on two connections.
 */
const slowAnswers = (real: SqlClient.SqlClient, answer: Effect.Effect<void>): SqlClient.SqlClient =>
  new Proxy(real, {
    get: (target, property) =>
      property === 'withTransaction'
        ? <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.tap(real.withTransaction(effect), answer)
        : Reflect.get(target, property),
  })

/** A timer due at the time of the flags, whose message starts an operation, which `runner` runs. */
const relay = (runner: (name: string) => Effect.Effect<void>) =>
  program({
    state: Schema.Struct({ name: Schema.String, at: Schema.Int, stage: Schema.Literals(['armed', 'running', 'done']) }),
    flags: Schema.Struct({ name: Schema.String, at: Schema.Int }),
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedUnion({ Rang: {}, Ran: {} }),
    operation: Schema.TaggedStruct('Run', { name: Schema.String }),
    projection: Schema.String,
  })({
    name: 'Relay',
    keys: ['alarm', 'run'],
    init: (flags) => ({ ...flags, stage: 'armed' as const }),
    update: (message) => (state) =>
      message._tag === 'Touch' ? state : ({ ...state, stage: message._tag === 'Rang' ? 'running' as const : 'done' as const }),
    work: ({ name, at, stage }) =>
      stage === 'armed'
        ? { alarm: timer(DateTime.makeUnsafe(at), { _tag: 'Rang' } as const) }
        : stage === 'running'
        ? { run: { _tag: 'Run', name } as const }
        : {},
    operations: { Run: operation(({ name }) => Effect.as(runner(name), { _tag: 'Ran' } as const)) },
    project: ({ stage }) => stage,
  })

// 179
// `settled` waits from the start. The operation of `a` ends while the waker waits for the answer to the commit that
// fired the timer of `b`. `settled` looks then: no run is held, no timer is due any more, and nothing is owed.
test.failing('settled waits for the run that a fire has stored, where the process has not heard of the commit', () =>
  run(Effect.gen(function*() {
    const ends = yield* Deferred.make<void>()
    let slow = false
    const answer = Effect.suspend(() => {
      if (!slow) return Effect.void
      slow = false
      return Effect.andThen(Deferred.succeed(ends, undefined), Effect.sleep(20))
    })
    const sql = slowAnswers(yield* SqlClient.SqlClient, answer)
    const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), SqlClient.SqlClient, sql)
    const relays = yield* runtime.deploy(relay((name) => name === 'a' ? Deferred.await(ends) : Effect.sleep(50)), { keep })
    const now = Date.now()
    yield* relays.create('a', { requestId: 'create', flags: { name: 'a', at: now } })
    yield* relays.create('b', { requestId: 'create', flags: { name: 'b', at: now + 60 } })
    yield* Effect.sleep(20)
    expect((yield* relays.read('a'))?.projection).toBe('running')
    slow = true
    yield* runtime.settled
    expect([(yield* relays.read('a'))?.projection, (yield* relays.read('b'))?.projection]).toEqual(['done', 'done'])
  })))

// 179
// The same gap where a test reads what the fire left, and then calls `settled`.
test.failing('settled called once a reading shows what a fire left waits for the run the fire stored', () =>
  run(Effect.gen(function*() {
    let slow = false
    const sql = slowAnswers(yield* SqlClient.SqlClient, Effect.suspend(() => slow ? Effect.sleep(20) : Effect.void))
    const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), SqlClient.SqlClient, sql)
    const relays = yield* runtime.deploy(relay(() => Effect.sleep(50)), { keep })
    yield* relays.create('r', { requestId: 'create', flags: { name: 'r', at: Date.now() + 20 } })
    slow = true
    while ((yield* relays.read('r'))?.projection === 'armed') yield* Effect.sleep(1)
    yield* runtime.settled
    expect((yield* relays.read('r'))?.projection).toBe('done')
  })))

const lostConnection = new SqlError.SqlError({
  reason: new SqlError.UnknownError({ cause: null, message: 'the connection was lost' }),
})

type Mailed = Readonly<{ _tag: 'Sent' }> | Readonly<{ _tag: 'Unsure' }>

/** An order whose charge, once done, holds a mail sent at most once, beside a stock call that may die. */
const order = (charge: Effect.Effect<void>, stock: Effect.Effect<void>, sent: Array<string>) =>
  program({
    state: Schema.Struct({
      charged: Schema.Boolean,
      stocked: Schema.Boolean,
      mail: Schema.Literals(['None', 'Sending', 'Sent', 'Unsure']),
    }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.TaggedUnion({ Charged: {}, Stocked: {}, Sent: {}, Unsure: {} }),
    operation: Schema.TaggedUnion({ Charge: {}, Stock: {}, Mail: {} }),
    projection: Schema.String,
  })({
    name: 'Order',
    keys: ['charge', 'stock', 'mail'],
    init: () => ({ charged: false, stocked: false, mail: 'None' }),
    update: (message) => (state) =>
      message._tag === 'Charged'
        ? { ...state, charged: true, mail: 'Sending' }
        : message._tag === 'Stocked'
        ? { ...state, stocked: true }
        : { ...state, mail: message._tag },
    work: ({ charged, stocked, mail }) => ({
      ...(charged ? noWork : { charge: { _tag: 'Charge' } as const }),
      ...(stocked ? noWork : { stock: { _tag: 'Stock' } as const }),
      ...(mail === 'Sending' ? { mail: { _tag: 'Mail' } as const } : noWork),
    }),
    operations: {
      Charge: operation(() => Effect.as(charge, { _tag: 'Charged' } as const)),
      Stock: operation(() => Effect.as(stock, { _tag: 'Stocked' } as const)),
      Mail: operation.atMostOnce(
        () => Effect.sync((): Mailed => (sent.push('mail'), { _tag: 'Sent' })),
        (): Mailed => ({ _tag: 'Unsure' }),
      ),
    },
    project: ({ mail }) => mail,
  })

// 184
// Two operations end within one transaction, as on a pool whose statements take time: the first one's completion starts
// the mail, and the second one dies and suspends the entity. The commit is given as failed. `meet` starts nothing of a
// suspended entity, and the resumption then takes every at-most-once operation it does not run for one that may have run.
test.failing('an at-most-once operation of a commit given as failed, which also suspended the entity, runs at the resumption in the process that goes on', () =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(
      Effect.scoped(Effect.gen(function*() {
        const sent: Array<string> = []
        const charge = yield* Deferred.make<void>()
        const stock = yield* Deferred.make<void>()
        let stocks = 0
        let opened = false
        let lose = false
        const probe = (point: Point) =>
          Effect.gen(function*() {
            if (point === 'Recorded' && !opened && (yield* Deferred.isDone(charge))) {
              // The stock call dies while the step of the charge is in its transaction.
              opened = true
              yield* Deferred.succeed(stock, undefined)
              for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow
              lose = true
            }
            if (point === 'AfterCommit' && lose) {
              lose = false
              return yield* Effect.die(lostConnection)
            }
          })
        const runtime = yield* launchProbed({ probe })
        const dying = Effect.suspend(() => stocks++ === 0 ? Effect.die('the stock service broke once') : Effect.void)
        const handle = yield* runtime.deploy(
          order(Deferred.await(charge), Effect.andThen(Deferred.await(stock), dying), sent),
          { keep: 'forever' },
        )
        yield* handle.create('o', { requestId: 'creation' })
        yield* Deferred.succeed(charge, undefined)
        yield* quiet
        yield* Effect.sleep('120 millis')
        yield* quiet
        const suspended = yield* handle.inspect('o')
        expect([suspended?.state.mail, suspended?.suspension?.on._tag, sent]).toEqual(['Sending', 'Operation', []])
        expect(yield* handle.resume('o')).toEqual({ _tag: 'Resumed' })
        yield* runtime.settled
        expect([(yield* handle.read('o'))?.projection, sent]).toEqual(['Sent', ['mail']])
      })).pipe(Effect.provide(clientOf(dialect)), quietly),
    )), 60_000)

/** Shows what a service of another company answered, as it came. */
const fetched = (answer: Json) =>
  program({
    state: Schema.Struct({ answer: Schema.Json }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Ping', {}),
    internal: Schema.TaggedStruct('Fetched', { answer: Schema.Json }),
    operation: Schema.TaggedStruct('Fetch', {}),
    projection: Schema.Json,
  })({
    name: 'Fetched',
    keys: ['fetch'],
    init: () => ({ answer: null }),
    update: (message) => (state) => message._tag === 'Ping' ? state : { answer: message.answer },
    work: ({ answer }) => (answer === null ? { fetch: { _tag: 'Fetch' } as const } : noWork),
    operations: { Fetch: operation(() => Effect.succeed({ _tag: 'Fetched', answer } as const)) },
    project: ({ answer }) => answer,
  })

const nested = (depth: number): Json => {
  let json: Json = 1
  for (let at = 0; at < depth; at++) json = { a: json }
  return json
}

// 185
// `shownOf` computes `canonical` outside `byProgram`, so a projection too deep for `ordered`, and not for its schema, is
// thrown as the runtime's and not as a defect. The end stays a fact of the process, and each later step throws again.
test.failing('a projection too deep to compare suspends its entity, as one too deep to encode does', () =>
  Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const told: Array<string> = []
      for (const depth of [10, 18_000, 40_000]) {
        const outcome = yield* Effect.scoped(Effect.gen(function*() {
          const runtime = yield* launch()
          const handle = yield* runtime.deploy(fetched(nested(depth)), { keep: 'forever' })
          yield* handle.create('f', { requestId: 'creation' })
          yield* quiet
          const answer = yield* Effect.exit(handle.send('f', { _tag: 'Ping' }, { requestId: 'ping' }))
          return answer._tag === 'Success' ? answer.value._tag : 'the call dies'
        })).pipe(Effect.provide(clientOf('sqlite')))
        told.push(`${depth}: ${outcome}`)
      }
      expect(told).toEqual(['10: Accepted', '18000: Suspended', '40000: Suspended'])
    })).pipe(quietly),
  ), 60_000)

// 187
// A step that fails keeps its place in the steps owed. Each failure takes 20 ms, as by a `lock_timeout`, so the first
// of them are past their retry of 50 ms again once a round of 16 ends, and no round reaches the last entity.
test.failing('a deploy restarts an entity though the restarts of 24 others go on failing in the database', () =>
  run(Effect.gen(function*() {
    const ids = Array.from({ length: 25 }, (_, at) => `e${String(at).padStart(2, '0')}`)
    const last = ids[24]!
    yield* Effect.scoped(Effect.gen(function*() {
      const counters = yield* (yield* launch({ sweep: 'none' })).deploy(counter(() => Effect.never), { keep })
      for (const id of ids) {
        yield* counters.create(id, { requestId: 'create' })
        yield* counters.send(id, { _tag: 'Go' }, { requestId: 'go' })
      }
    }))
    const tried = new Set<string>()
    const runtime = yield* launchProbed({
      sweep: 'none',
      probe: (point, { id }) =>
        Effect.suspend(() => {
          if (point !== 'BeforeCommit') return Effect.void
          tried.add(id)
          const failed = Effect.die(new SqlError.SqlError({ reason: new SqlError.LockTimeoutError({ cause: null }) }))
          return id === last ? Effect.void : Effect.andThen(Effect.sleep(20), failed)
        }),
    })
    yield* Effect.forkChild(runtime.deploy(counter(() => Effect.succeed(counted)), { keep }))
    yield* Effect.sleep(3000)
    expect(tried.has(last)).toBe(true)
  })), 10_000)

// 188
// The step of a run's end that dies of no failure of the database ends the fiber of the run, which tells no one. The
// waker logs such a death of a step it takes, and passes the entity over. The row is one no version reads.
test.failing('a run whose end no step can take is told in the log, and settled ends', () => {
  const logged: Array<string> = []
  const logger = Logger.make(({ message }) => void logged.push(String(message)))
  return Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const ends = yield* Deferred.make<void>()
      const runtime = yield* launch({ sweep: 'none' })
      const counters = yield* runtime.deploy(counter(() => Effect.as(Deferred.await(ends), counted)), { keep })
      yield* counters.create('c', { requestId: 'create' })
      yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
      yield* sql`UPDATE effecttea_entities SET state = '"no state"' WHERE id = 'c'`
      yield* Deferred.succeed(ends, undefined)
      const ended = yield* Effect.timeoutOption(runtime.settled, 500)
      expect([ended._tag, logged.length]).toEqual(['Some', 1])
    })).pipe(Effect.provide([client('sqlite'), Logger.layer([logger])])),
  )
})
