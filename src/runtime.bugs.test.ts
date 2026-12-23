/**
 * The open bugs of the runtime, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file of
 * the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { noWork, operation, program } from './program.ts'
import { launch, launchProbed, Unavailable } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { client } from './storage.test_databases.ts'

const keep = 'forever' as const

/** Runs `body` on a new database of SQLite, in a scope of its own, and logs nothing. */
const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(body).pipe(Effect.provide([client('sqlite'), Logger.layer([])])))

/** How long the closing of `scope` lasts, in milliseconds. */
const closing = (scope: Scope.Closeable) =>
  Effect.suspend(() => {
    const from = Date.now()
    return Effect.map(Scope.close(scope, Exit.void), () => Date.now() - from)
  })

// 192. A commit takes 3 ms, as on a server, so that some step of an entity is always under way.
test.failing('a drain waits for no operation that may run again, beside entities that go on starting some', () =>
  run(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* launchProbed({
      drain: { millis: 1_000 },
      probe: (point) => point === 'BeforeCommit' ? Effect.sleep(3) : Effect.void,
    }).pipe(Effect.provideService(Scope.Scope, scope))
    const counters = yield* runtime.deploy(counter(() => Effect.as(Effect.sleep(3), counted), 1_000_000), { keep })
    for (const id of ['a', 'b', 'c', 'd']) {
      yield* counters.create(id, { requestId: 'create' })
      yield* counters.send(id, { _tag: 'Go' }, { requestId: 'go' })
    }
    yield* Effect.sleep(50)
    expect(yield* closing(scope)).toBeLessThan(500)
  })))

type Mailed = Readonly<{ _tag: 'Sent' | 'Unsure' }>

/** Sends a mail that never ends, at most once. */
const mailer = program({
  state: Schema.Struct({ sending: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Go', {}),
  internal: Schema.TaggedUnion({ Sent: {}, Unsure: {} }),
  operation: Schema.TaggedStruct('Mail', {}),
  projection: Schema.Boolean,
})({
  name: 'Mailer',
  keys: ['mail'],
  init: () => ({ sending: false }),
  update: (message) => () => ({ sending: message._tag === 'Go' }),
  work: ({ sending }) => (sending ? { mail: { _tag: 'Mail' } as const } : noWork),
  operations: { Mail: operation.atMostOnce((): Effect.Effect<Mailed> => Effect.never, (): Mailed => ({ _tag: 'Unsure' })) },
  project: ({ sending }) => sending,
})

// 199. The answer to a commit comes once a newer launch has stopped the process, and once its scope has begun to close.
test.failing('a process a newer launch stopped stays stopped as its scope closes, and acts on no commit', () =>
  run(Effect.gen(function*() {
    const committed = yield* Deferred.make<void>()
    const heard = yield* Deferred.make<void>()
    let armed = false
    const scope = yield* Scope.make()
    const older = yield* launchProbed({
      drain: { millis: 1_000 },
      probe: (point) => Effect.suspend(() => {
        if (point !== 'AfterCommit' || !armed) return Effect.void
        armed = false
        return Effect.andThen(Deferred.succeed(committed, undefined), Deferred.await(heard))
      }),
    }).pipe(Effect.provideService(Scope.Scope, scope))
    const mailers = yield* older.deploy(mailer, { keep })
    for (const id of ['a', 'b']) yield* mailers.create(id, { requestId: 'create' })
    armed = true
    const sent = yield* Effect.forkChild(mailers.send('a', { _tag: 'Go' }, { requestId: 'go' }))
    yield* Deferred.await(committed)
    yield* launch()
    yield* Effect.exit(mailers.send('b', { _tag: 'Go' }, { requestId: 'go' }))
    const closed = yield* Effect.forkChild(closing(scope))
    yield* Effect.sleep(20)
    const reading = yield* Effect.forkChild(Effect.exit(mailers.readAfter('b', 1_000)))
    yield* Effect.sleep(50)
    const read = reading.pollUnsafe()
    yield* Deferred.succeed(heard, undefined)
    yield* Fiber.join(sent)
    const took = yield* Fiber.join(closed)
    const end = read !== undefined && Exit.isSuccess(read) ? read.value : undefined
    const failed = end !== undefined && Exit.isFailure(end) ? Cause.squash(end.cause) : undefined
    expect({ read: failed instanceof Unavailable, soon: took < 500 }).toEqual({ read: true, soon: true })
  })))

// 198. The bound of the projection's type asks JSON of each side, and not that the two agree.
test.failing('a projection reads the same in the outbox and by read', () =>
  run(Effect.gen(function*() {
    const total = program({
      state: Schema.Struct({ total: Schema.Int }),
      flags: Schema.Null,
      inbound: Schema.Never,
      projection: Schema.Struct({ total: Schema.NumberFromString }),
    })({ name: 'Total', init: () => ({ total: 1 }), project: ({ total }) => ({ total }) })
    const totals = yield* (yield* launch()).deploy(total, { keep, outbox: true })
    yield* totals.create('a', { requestId: 'create' })
    const sql = yield* SqlClient.SqlClient
    const [row] = yield* Effect.orDie(sql<{ projection: string }>`SELECT projection FROM effecttea_outbox`)
    expect(JSON.parse(row!.projection)).toEqual((yield* totals.read('a'))!.projection)
  })))
