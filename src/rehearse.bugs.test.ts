/**
 * The open bugs of a rehearsal, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file of
 * the tests of what it fixes.
 */
import { SqliteClient } from '@effect/sql-sqlite-node'
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Scheduler from 'effect/Scheduler'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import type { SqlClient } from 'effect/sql'
import { create, defect, type Entities, noWork, operation, program, send, timer } from './program.ts'
import { EntitySuspended, rehearse, type World } from './rehearse.ts'
import { launch } from './runtime.ts'

const start = DateTime.makeUnsafe(0)
const together = <A, E>(scenario: (world: World) => Effect.Effect<A, E>) =>
  Effect.runPromise(rehearse.together(start, (world) => Effect.asVoid(scenario(world))))
const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) : null)
const onSqlite = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' }))))

/** Reminds at `at`, and counts. The mistake: the reminder's step leaves the time as it was. */
const reminding = program({
  state: Schema.Struct({ at: Schema.DateTimeUtcFromMillis, reminded: Schema.Int }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Touch', {}),
  internal: Schema.TaggedStruct('Due', {}),
  projection: Schema.Int,
})({
  name: 'Reminder',
  keys: ['reminder'],
  init: (_, at) => ({ at: DateTime.add(at, { milliseconds: 20 }), reminded: 0 }),
  update: (message) => (state) => (message._tag === 'Touch' ? state : { ...state, reminded: state.reminded + 1 }),
  work: ({ at }) => ({ reminder: timer(at, { _tag: 'Due' } as const) }),
  project: ({ reminded }) => reminded,
})

/** Dies on `Done` while `broken`. */
const jobs = (broken: string | null) =>
  program({
    state: Schema.Struct({ done: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedStruct('Done', {}),
    operation: Schema.TaggedStruct('Do', {}),
    projection: Schema.Boolean,
  })({
    name: 'Job',
    keys: ['do'],
    init: () => ({ done: false }),
    update: (message) => (state) =>
      message._tag === 'Touch' ? state : broken !== null ? defect(broken) : { done: true },
    work: ({ done }) => (done ? noWork : { do: { _tag: 'Do' } as const }),
    operations: { Do: operation(() => Effect.succeed({ _tag: 'Done' } as const)) },
    project: ({ done }) => done,
  })

// 177
// `advance` fails on such a timer, and `fire` ends as it fires it, before it is due again.
test.failing('fire fails on a timer whose step arms it again at the same time, as advance does', () =>
  together((world) =>
    Effect.gen(function*() {
      const one = yield* world.create(reminding, 'r')
      expect(failure(yield* Effect.exit(one.fire('reminder')))).not.toBeNull()
    })
  ))

// 178
// The activation succeeds, so the resumption answers `Resumed`, and the message then suspends the entity again.
test.failing('resume fails where the message the entity died on suspends it again', () =>
  together((world) =>
    Effect.gen(function*() {
      const job = yield* world.create(jobs('first bug'), 'j')
      yield* Effect.exit(job.run('do'))
      yield* world.deploy(jobs('the fix has a bug'))
      const resumed = yield* Effect.exit(job.resume)
      expect((yield* job.suspension)?.cause).toContain('the fix has a bug')
      expect(failure(resumed)).toBeInstanceOf(EntitySuspended)
    })
  ))

const box = program({
  state: Schema.Struct({ got: Schema.Int }),
  flags: Schema.Int,
  inbound: Schema.TaggedStruct('Put', {}),
  projection: Schema.Int,
})({ name: 'Box', keys: [], init: (got) => ({ got }), update: () => ({ got }) => ({ got: got + 1 }), project: ({ got }) => got })

const lock = program({
  state: Schema.Struct({ log: Schema.Array(Schema.String) }),
  flags: Schema.Null,
  inbound: Schema.TaggedUnion({ Hold: {}, Free: {} }),
  projection: Schema.Array(Schema.String),
})({
  name: 'Lock',
  keys: [],
  init: () => ({ log: [] }),
  update: (message) => ({ log }) => ({ log: [...log, message._tag] }),
  project: ({ log }) => log,
})

/** Asks by `runner`, whose text it keeps, or `unknown` where it asks at most once and a crash cut it. */
const asker = (runner: () => Effect.Effect<string, never, Entities>, once = false) => {
  const asked = () => Effect.map(runner(), (what) => ({ _tag: 'Told', what }) as const)
  return program({
    state: Schema.Struct({ told: Schema.NullOr(Schema.String) }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedStruct('Told', { what: Schema.String }),
    operation: Schema.TaggedStruct('Ask', {}),
    projection: Schema.NullOr(Schema.String),
  })({
    name: 'Asker',
    keys: ['ask'],
    init: () => ({ told: null }),
    update: (message) => (state) => (message._tag === 'Touch' ? state : { told: message.what }),
    work: ({ told }) => (told === null ? { ask: { _tag: 'Ask' } as const } : {}),
    operations: {
      Ask: once ? operation.atMostOnce(asked, () => ({ _tag: 'Told', what: 'unknown' }) as const) : operation(asked),
    },
    project: ({ told }) => told,
  })
}

/** Holds the lock while it puts in the box. */
const holding = asker(() =>
  Effect.acquireUseRelease(
    send(lock, 'l', { _tag: 'Hold' }, 'hold'),
    () => Effect.map(send(box, 'b', { _tag: 'Put' }, 'put'), ({ _tag }): string => _tag),
    () => send(lock, 'l', { _tag: 'Free' }, 'free'),
  )
)

// 180
// The run that has no reply ends, and the release of what it acquired then sends. The runtime goes on waiting.
test.failing('a run with no reply sends nothing from its finalizers, as on the runtime', async () => {
  const seen: Array<unknown> = []
  await onSqlite(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const locks = yield* runtime.deploy(lock, { keep: 'forever' })
    yield* locks.create('l', { requestId: 'c' })
    yield* (yield* runtime.deploy(holding, { keep: 'forever' })).create('a', { requestId: 'c' })
    yield* Effect.sleep('100 millis')
    yield* Scope.close(scope, Exit.void)
    seen.push((yield* locks.read('l'))?.projection)
  }))
  await together((world) =>
    Effect.gen(function*() {
      const held = yield* world.create(lock, 'l')
      const asking = yield* world.create(holding, 'a')
      yield* Effect.exit(asking.run('ask'))
      seen.push(yield* held.projection)
    })
  )
  expect(seen).toEqual([['Hold'], ['Hold']])
})

/** `together`, whose fibers yield after `ops` operations. */
const at = <A, E>(ops: number, scenario: (world: World) => Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.provideService(
    rehearse.together(start, (world) => Effect.asVoid(scenario(world))),
    Scheduler.MaxOpsBeforeYield,
    ops,
  ))

// 182
// The act reads that no entity is stored, and a step of the run creates it before the act does.
test.failing('a creation of the test fails where a run created the entity first, wherever a fiber yields', async () => {
  const wrong: Array<string> = []
  for (let yields = 0; yields < 30; yields++) {
    await at(4, (world) =>
      Effect.gen(function*() {
        yield* world.deploy(box)
        const go = yield* Deferred.make<void>()
        const creating = asker(() => Effect.andThen(Deferred.succeed(go, undefined), Effect.map(create(box, 'b', 'c', 7), ({ _tag }): string => _tag)))
        const asking = yield* world.create(creating, 'a')
        const running = yield* Effect.forkChild(asking.run('ask'))
        yield* Deferred.await(go)
        yield* Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
        const mine = yield* Effect.exit(world.create(box, 'b', 1))
        yield* Fiber.join(running)
        if (Exit.isSuccess(mine) && (yield* mine.value.state).got !== 1) {
          wrong.push(`after ${yields} yields, created with 1 and holds ${(yield* mine.value.state).got}`)
        }
      }))
  }
  expect(wrong).toEqual([])
}, 60_000)

// 183
// The restart comes between the act that finds the operation under way and the call of its runner.
  test.failing('an at-most-once runner is not called once unknown was told, wherever a fiber yields', async () => {
    const wrong: Array<string> = []
    for (let ops = 3; ops < 400; ops++) {
      let runs = 0
      await at(ops, (world) =>
        Effect.gen(function*() {
          const asking = yield* world.create(asker(() => Effect.sync(() => (runs++, 'ran')), true), 'a')
          const running = yield* Effect.forkChild(Effect.exit(asking.run('ask')))
          const restarting = yield* Effect.forkChild(world.restart)
          const ended = yield* Fiber.join(running)
          yield* Fiber.join(restarting)
          if (runs > 0 && Exit.isSuccess(ended) && (yield* asking.projection) === 'unknown') wrong.push(`${ops}: ${ended.value}`)
        }))
    }
    expect(wrong).toEqual([])
  }, 60_000)
