/**
 * The open bugs of the runtime, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file of
 * the tests of what it fixes.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import * as Clock from 'effect/Clock'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import type * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import * as TxRef from 'effect/TxRef'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { noWork, operation, program, timer } from './program.ts'
import { launch, launchProbed, type Point } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { unquiet, within } from './runtime.test_shared.ts'

const keep = 'forever' as const

type Mailed = Readonly<{ _tag: 'Sent' }> | Readonly<{ _tag: 'Unsure' }>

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

// 203. No call is made once the closing begins. The end of a count is stepped as the closing begins. The preparation of a
// letter ends 10 ms later, and its step stores the mail. Each step takes 50 ms, and the drain has 5 s.
test.failing('a planned stop gives no unknown to a mail that the end of another operation starts within the drain', () =>
  unquiet(Effect.gen(function*() {
    const sent: Array<string> = []
    const [countEnds, prepared] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    let slow = false
    const probe = (point: Point) => Effect.suspend(() => point === 'BeforeCommit' && slow ? Effect.sleep(50) : Effect.void)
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

/** An alarm that `Set` arms, and that rings once. */
const alarm = program({
  state: Schema.Struct({ at: Schema.NullOr(Schema.Int), rang: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Set', { at: Schema.Int }),
  internal: Schema.TaggedStruct('Rang', {}),
  projection: Schema.Boolean,
})({
  name: 'Alarm',
  keys: ['alarm'],
  init: () => ({ at: null, rang: false }),
  update: (message) => (state) => message._tag === 'Set' ? { at: message.at, rang: false } : { at: null, rang: true },
  work: ({ at }) => (at === null ? noWork : { alarm: timer(DateTime.makeUnsafe(at), { _tag: 'Rang' } as const) }),
  project: ({ rang }) => rang,
})

// 204. The signal that a step gives the waker joins the transaction of the caller, and is dropped as it runs again.
test.failing('a timer armed by a send in a transaction of TxRefs that runs again rings', () =>
  unquiet(Effect.gen(function*() {
    const alarms = yield* (yield* launch({ sweep: 'none' })).deploy(alarm, { keep })
    yield* alarms.create('a', { requestId: 'create' })
    yield* Effect.sleep(20)
    const at = yield* TxRef.make(Date.now() + 50)
    let ran = 0
    const answer = yield* Effect.tx(Effect.gen(function*() {
      const due = yield* TxRef.get(at)
      const sent = yield* alarms.send('a', { _tag: 'Set', at: due }, { requestId: 'set' })
      // Another fiber changes what the transaction read, so Effect runs the transaction again.
      if (ran++ === 0) yield* Effect.promise(() => Effect.runPromise(Effect.tx(TxRef.update(at, (time) => time + 1))))
      return sent
    }))
    expect([answer._tag, ran]).toEqual(['Accepted', 2])
    yield* Effect.sleep(1000)
    expect((yield* alarms.read('a'))?.projection).toBe(true)
  })), 10_000)

// 204. The step tells another signal than the one that the reading holds in its transaction.
test.failing('a reading that waits in a transaction of TxRefs ends at the step of its entity', () =>
  unquiet(Effect.gen(function*() {
    const alarms = yield* (yield* launch({ sweep: 'none' })).deploy(alarm, { keep })
    yield* alarms.create('a', { requestId: 'create' })
    const reading = yield* Effect.forkChild(Effect.tx(alarms.readAfter('a', 1)))
    yield* Effect.sleep(20)
    yield* alarms.send('a', { _tag: 'Set', at: Date.now() }, { requestId: 'set' })
    yield* Effect.sleep(300)
    expect((yield* alarms.read('a'))?.projection).toBe(true)
    expect(yield* within(1000, Effect.as(Fiber.join(reading), 'ended'))).toBe('ended')
  })), 10_000)

// 206. The closing holds the one connection, and waits for the step of the end of the run, which waits for it.
test.failing('a scope closed within a transaction of the client closes, though a run ends meanwhile', () =>
  unquiet(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const ends = yield* Deferred.make<void>()
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch({ sweep: 'none' }), Scope.Scope, scope)
    const counters = yield* runtime.deploy(counter(() => Effect.as(Deferred.await(ends), counted)), { keep })
    yield* counters.create('c', { requestId: 'create' })
    yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    yield* Effect.sleep(20)
    const closed = yield* Deferred.make<void>()
    yield* Effect.forkDetach(sql.withTransaction(Effect.gen(function*() {
      yield* Deferred.succeed(ends, undefined)
      yield* Effect.sleep(20)
      yield* Scope.close(scope, Exit.void)
      yield* Deferred.succeed(closed, undefined)
    })))
    expect(yield* within(2000, Effect.as(Deferred.await(closed), 'closed'))).toBe('closed')
  })), 10_000)

// 207. Another process of the host raises the number of the launch once the deploy's transaction has committed, as the waker
// begins its first round. On SQLite that round runs on the stack of the deploy, and is refused before the sweep is forked.
test.failing('a deploy that a newer launch refuses leaves no fiber asleep', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'effecttea-refused-'))
  const filename = join(folder, 'db.sqlite')
  const body = Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      const counters = yield* (yield* launch({ sweep: 'none' })).deploy(counter(() => Effect.never), { keep })
      yield* counters.create('c', { requestId: 'create' })
      yield* counters.send('c', { _tag: 'Go' }, { requestId: 'go' })
    }))
    const other = new Database(filename)
    const clock = yield* Clock.Clock
    let raised = false
    let asleep = 0
    const watched: Clock.Clock = Object.assign(Object.create(clock) as Clock.Clock, {
      currentTimeMillisUnsafe: () => {
        if (!raised) other.run('UPDATE effecttea_launch SET newest = newest + 1')
        raised = true
        return clock.currentTimeMillisUnsafe()
      },
      sleep: (duration: Duration.Duration) =>
        Effect.suspend(() => (asleep++, Effect.ensuring(clock.sleep(duration), Effect.sync(() => void asleep--)))),
    })
    const runtime = yield* launch()
    const deploying = runtime.deploy(counter(() => Effect.never), { keep })
    const deployed = yield* Effect.exit(Effect.provideService(deploying, Clock.Clock, watched))
    yield* Effect.sleep(100)
    expect([raised, deployed._tag, asleep]).toEqual([true, 'Failure', 0])
  })
  await Effect.runPromise(Effect.scoped(body).pipe(Effect.provide([SqliteClient.layer({ filename }), Logger.layer([])])))
    .finally(() => rmSync(folder, { recursive: true }))
}, 10_000)
