/**
 * The bugs open in the runtime and in the machine it steps, each by its number in `docs/bugs.md`. A fix makes its
 * test a `test`, and moves it to the file of the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { type Entities, program, send, timer } from './program.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { launch } from './runtime.ts'
import { client } from './storage.test_databases.ts'

const keep = 'forever' as const

/** Runs `body` on a new database of SQLite, in a scope of its own. */
const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(client('sqlite'))))

// Bug 137.
test.failing('an operation that sends within a transaction of the client starts no work of a step the transaction rolls back', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    let ran = 0
    const receiver = counter(() => Effect.sync(() => (ran++, counted)), 1, 'Receiver')
    const sender = counter<Entities>(() =>
      sql.withTransaction(Effect.andThen(send(receiver, 'r', { _tag: 'Go' }, 'go'), Effect.fail('rolled back'))).pipe(
        Effect.exit,
        Effect.as(counted),
      )
    )
    const runtime = yield* launch()
    const receivers = yield* runtime.deploy(receiver, { keep })
    const senders = yield* runtime.deploy(sender, { keep })
    yield* receivers.create('r', { requestId: 'create' })
    yield* senders.create('s', { requestId: 'create' })
    yield* senders.send('s', { _tag: 'Go' }, { requestId: 'go' })
    yield* runtime.settled
    expect({ ran, count: (yield* receivers.read('r'))?.projection }).toEqual({ ran: 0, count: 0 })
  })))

/** A loan of so many days, which holds its end as a timer or as a date of its state. */
const loan = (end: 'timer' | 'state') =>
  program({
    state: Schema.Struct({
      days: Schema.Int,
      until: Schema.NullOr(Schema.DateTimeUtcFromMillis),
      touched: Schema.Int,
    }),
    flags: Schema.Null,
    inbound: Schema.TaggedUnion({ Extend: { days: Schema.Int }, Touch: {} }),
    internal: Schema.TaggedStruct('Ended', {}),
    projection: Schema.Int,
  })({
    name: 'Loan',
    keys: ['end'],
    init: () => ({ days: 1, until: null, touched: 0 }),
    update: (message, { at }) => (state) => {
      if (message._tag === 'Touch') return { ...state, touched: state.touched + 1 }
      if (message._tag === 'Ended') return state
      const until = DateTime.addDuration(at, Duration.days(message.days))
      return { ...state, days: message.days, until: end === 'state' ? DateTime.toUtc(until) : null }
    },
    work: ({ days }) =>
      end === 'state'
        ? {}
        : { end: timer(DateTime.addDuration(DateTime.makeUnsafe(0), Duration.days(days + 100_000)), { _tag: 'Ended' } as const) },
    project: ({ touched }) => touched,
  })

const extendedTooFar = (end: 'timer' | 'state') =>
  run(Effect.gen(function*() {
    const loans = yield* (yield* launch()).deploy(loan(end), { keep })
    yield* loans.create('l', { requestId: 'create' })
    // The request may be refused. The next one is another caller's.
    yield* Effect.exit(loans.send('l', { _tag: 'Extend', days: 100_000_000 }, { requestId: 'extend' }))
    const touched = yield* Effect.exit(loans.send('l', { _tag: 'Touch' }, { requestId: 'touch' }))
    expect(Exit.isSuccess(touched) ? touched.value._tag : 'died').toBe('Accepted')
  }))

// Bug 142.
test.failing('a timer armed past the last date of a DateTime leaves its entity answering', () => extendedTooFar('timer'))

// Bug 143.
test.failing('a state whose schema does not decode what it encoded leaves its entity answering', () => extendedTooFar('state'))

// Bug 144.
test.failing('an operation that dies of a value no text shows suspends its entity', () =>
  run(Effect.gen(function*() {
    const groups = /(?<code>\d+)/.exec('error 42')!.groups
    const counters = yield* (yield* launch()).deploy(counter(() => Effect.die(groups)), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* Effect.sleep(100)
    expect((yield* counters.suspended).map(({ id }) => id)).toEqual(['c'])
  })))
