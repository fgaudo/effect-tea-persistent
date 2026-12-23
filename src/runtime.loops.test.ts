/**
 * The loops that serve a share of the entities at a time: the steps owed, a page of the due timers and a page of
 * `reindex`. In each test all the entities before one go on failing, and are more than a share. That one is served
 * within a few rounds, and an entity that fails is tried once in each `retry`. A batch of the sweep fails whole, or skips
 * the rows a step holds, which `postgres.test.ts` tests on a server. The tests run on SQLite, under the test's clock.
 */
import { expect, test } from 'bun:test'
import * as Clock from 'effect/Clock'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import type * as Scope from 'effect/Scope'
import { type SqlClient, SqlError } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { type Address, defect, index, noWork, program, timer } from './program.ts'
import { launch, launchProbed, type Point } from './runtime.ts'
import { counter } from './runtime.test_counter.ts'
import { clientOf, quiet, quietly } from './runtime.test_shared.ts'
import { batch } from './storage.ts'

const keep = 'forever' as const
const retry = 50

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(
    Effect.scoped(body).pipe(Effect.provide([clientOf('sqlite'), TestClock.layer(), Logger.layer([])]), quietly),
  )

/** The ids of `count` entities, in their order. */
const ids = (count: number) => Array.from({ length: count }, (_, at) => `a${String(at).padStart(4, '0')}`)

/** The entity behind all the others. */
const last = 'z'

/**
 * Has each step of an entity but the last fail in the database from `starts` on, after `cost` milliseconds, as a
 * `lock_timeout` does. It keeps the time of each try.
 */
const failing = (cost: number) => {
  const tries = new Map<string, Array<number>>()
  let failing = false
  const failed = Effect.die(new SqlError.SqlError({ reason: new SqlError.LockTimeoutError({ cause: null }) }))
  return {
    starts: Effect.sync(() => void (failing = true)),
    /** Lets the step under way end, since the closing of the runtime waits for it and no time passes then. */
    ends: Effect.andThen(Effect.sync(() => void (failing = false)), Effect.suspend(() => passes(1, cost))),
    probe: (point: Point, { id }: Address) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) => {
        if (point !== 'BeforeCommit' || !failing) return Effect.void
        tries.set(id, [...(tries.get(id) ?? []), now])
        return id === last ? Effect.void : Effect.andThen(Effect.sleep(cost), failed)
      }),
    /** Whether the last entity was served, and the entities tried again before `retry` had passed since they failed. */
    seen: () => ({
      served: tries.has(last),
      hasty: [...tries].filter(([, at]) => at.some((time, nth) => nth > 0 && time - at[nth - 1]! < cost + retry))
        .map(([id]) => id),
    }),
  }
}

const passes = (times: number, millis: number) =>
  Effect.replicateEffect(Effect.andThen(TestClock.adjust(millis), quiet), times, { discard: true })

/** The restarts of `count` entities and of one more, at a deploy where those of the first ones go on failing. */
const restarting = (count: number) =>
  run(Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      const counters = yield* (yield* launch({ sweep: 'none' })).deploy(counter(() => Effect.never), { keep })
      for (const id of [...ids(count), last]) {
        yield* counters.create(id, { requestId: 'create' })
        yield* counters.send(id, { _tag: 'Go' }, { requestId: 'go' })
      }
    }))
    const { starts, ends, probe, seen } = failing(20)
    yield* starts
    const runtime = yield* launchProbed({ sweep: 'none', retry: { millis: retry }, probe })
    yield* Effect.forkScoped(runtime.deploy(counter(() => Effect.never), { keep }))
    yield* quiet
    yield* passes(3 * 16, 20)
    yield* ends
    return seen()
  }))

// 187
// A round takes 16 of the steps owed, and their failures last longer than the retry of the first.
test.failing('the steps owed: a restart is taken within three rounds, though the 24 before it go on failing', async () => {
  expect(await restarting(24)).toEqual({ served: true, hasty: [] })
}, 60_000)

// The failures of one round end before the retry of the first, so nothing but the retry holds back the next try.
test('the steps owed: two restarts that go on failing are each tried again after the retry, and not before', async () => {
  expect(await restarting(2)).toEqual({ served: true, hasty: [] })
}, 60_000)

const bell = program({
  state: Schema.Struct({ rang: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.Never,
  internal: Schema.TaggedStruct('Ring', {}),
  projection: Schema.Boolean,
})({
  name: 'Bell',
  keys: ['ring'],
  init: () => ({ rang: false }),
  update: () => () => ({ rang: true }),
  work: ({ rang }) => (rang ? noWork : { ring: timer(DateTime.makeUnsafe(10), { _tag: 'Ring' } as const) }),
  project: ({ rang }) => rang,
})

// A round reads a page of the due timers, and takes some of the failed ones as steps owed besides.
test('a page of the due timers: a timer fires within three rounds, though more than a page before it go on failing', () =>
  run(Effect.gen(function*() {
    const { starts, ends, probe, seen } = failing(1)
    const runtime = yield* launchProbed({ sweep: 'none', retry: { millis: retry }, probe })
    const bells = yield* runtime.deploy(bell, { keep })
    for (const id of [...ids(batch + 1), last]) yield* bells.create(id, { requestId: 'create' })
    yield* starts
    yield* passes(1, 10)
    yield* passes(3 * (batch + 16), 1)
    yield* ends
    expect(seen()).toEqual({ served: true, hasty: [] })
    expect((yield* bells.read(last))?.projection).toBe(true)
  })), 60_000)

test('a page of reindex: a row is written again, though more than a page before it go on failing, each read once', () =>
  run(Effect.gen(function*() {
    const read = new Map<string, number>()
    const named = (dies: boolean) =>
      program({
        state: Schema.Struct({ id: Schema.String }),
        flags: Schema.Struct({ id: Schema.String }),
        inbound: Schema.Never,
        projection: Schema.String,
      })({
        name: 'Named',
        keys: [],
        init: (flags) => flags,
        update: () => (state) => state,
        project: ({ id }) => id,
        indexes: {
          length: index.number((id: string) => {
            if (dies) read.set(id, (read.get(id) ?? 0) + 1)
            return dies && id !== last ? defect('the index dies') : id.length
          }),
        },
      })
    const all = [...ids(batch + 1), last]
    yield* Effect.scoped(Effect.gen(function*() {
      const names = yield* (yield* launch({ sweep: 'none' })).deploy(named(false), { keep })
      for (const id of all) yield* names.create(id, { requestId: 'create', flags: { id } })
    }))
    const names = yield* (yield* launch({ sweep: 'none' })).deploy(named(true), { keep })
    const { written, failed } = yield* names.reindex
    expect([written, failed.map(({ id }) => id)]).toEqual([1, all.slice(0, -1)])
    expect([...read]).toEqual(all.map((id) => [id, 1]))
  })), 60_000)
