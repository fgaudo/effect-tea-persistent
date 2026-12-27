/**
 * What the id of the database, which ends each idempotency key, gives a service that knows a charge by its key. Two
 * databases that hold an entity of one name and id ask it for two charges. A copy of a database that is put back asks
 * again for the charges made since, under the keys they had where the work starts in the same order.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import type { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type IdempotencyKey, operation, program, timer } from './index.program.ts'
import { launch, type Runtime } from './runtime.ts'
import { databaseId } from './runtime.test_desk.ts'
import { clientOf, dialects, quietly } from './runtime.test_shared.ts'
import { onEach } from './storage.test_databases.ts'

/** A service that charges once for each key, and answers a key that it knows as before. */
class Payments extends Context.Service<Payments, {
  readonly charge: (key: IdempotencyKey) => Effect.Effect<number>
}>()('@fgaudo/effect-tea-persistent/test/Payments') {}

const payments = () => {
  /** The charges made, by their key, and every key asked for. */
  const made = new Map<IdempotencyKey, number>()
  const asked: Array<IdempotencyKey> = []
  const charge = (key: IdempotencyKey) =>
    Effect.sync(() => {
      asked.push(key)
      if (!made.has(key)) made.set(key, made.size + 1)
      return made.get(key)!
    })
  return { made, asked, charge }
}

const hour = 3_600_000

/** A plan that a timer renews an hour after its creation, by a charge whose operation holds the time of the renewal. */
const plan = program({
  state: Schema.TaggedUnion({
    Active: { until: Schema.DateTimeUtcFromMillis },
    Charging: { at: Schema.DateTimeUtcFromMillis },
    Renewed: { charge: Schema.Int },
  }),
  flags: Schema.Null,
  inbound: Schema.Never,
  internal: Schema.TaggedUnion({ Ended: {}, Charged: { charge: Schema.Int } }),
  operation: Schema.TaggedStruct('Charge', { at: Schema.DateTimeUtcFromMillis }),
  projection: Schema.String,
})({
  name: 'Plan',
  keys: ['renewal', 'charge'],
  init: (_, { at }) => ({ _tag: 'Active', until: DateTime.add(at, { milliseconds: hour }) }),
  update: (message, { at }) => () =>
    message._tag === 'Ended' ? { _tag: 'Charging', at } : { _tag: 'Renewed', charge: message.charge },
  work: (state) => ({
    ...(state._tag === 'Active' ? { renewal: timer(state.until, { _tag: 'Ended' }) } : {}),
    ...(state._tag === 'Charging' ? { charge: { _tag: 'Charge', at: state.at } } : {}),
  }),
  operations: {
    Charge: operation((_, { idempotencyKey }) =>
      Effect.gen(function*() {
        return { _tag: 'Charged', charge: yield* (yield* Payments).charge(idempotencyKey) }
      })),
  },
  project: ({ _tag }) => _tag,
})

/** Runs `body` on a runtime of its own, on the client given, with the plans deployed. It ends with the runtime closed. */
const serving = <A, E>(
  charge: (key: IdempotencyKey) => Effect.Effect<number>,
  body: (plans: Effect.Success<ReturnType<typeof deployed>>, runtime: Runtime) => Effect.Effect<A, E, SqlClient.SqlClient>,
) =>
  Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch({ sweep: 'none' })
    return yield* body(yield* Effect.provideService(deployed(runtime), Payments, { charge }), runtime)
  }))
const deployed = (runtime: Runtime) => runtime.deploy(plan, { keep: 'forever' })

/** Runs `body` by a clock that only the test moves. */
const run = <A, E>(body: Effect.Effect<A, E>) => Effect.runPromise(quietly(Effect.provide(body, TestClock.layer())))

test('two databases that hold an entity of one name and id ask one service for two charges', () =>
  onEach(dialects, async (dialect) => {
    const service = payments()
    const ids = await run(Effect.gen(function*() {
      const ids: Array<string> = []
      for (const client of [clientOf(dialect), clientOf(dialect)]) {
        ids.push(yield* Effect.provide(serving(service.charge, (plans, runtime) =>
          Effect.gen(function*() {
            yield* plans.create('p', { requestId: 'c' })
            yield* TestClock.adjust(hour)
            yield* runtime.settled
            expect((yield* plans.read('p'))?.projection).toBe('Renewed')
            return yield* databaseId
          })), client))
      }
      return ids
    }))
    expect(service.asked.map(String)).toEqual(ids.map((id) => `["Plan","p","charge",2,"${id}"]`))
    expect(service.made.size).toBe(2)
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{12}$/)
  }))

// The operation asked for after the copy holds another time, so nothing but the key tells the service that it is one.
test('a copy put back under a timer that fired since asks for its charge again under the key it had', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'effect-tea-persistent-copy-'))
  const [live, copy] = [join(directory, 'live.db'), join(directory, 'copy.db')]
  const service = payments()
  // A client of its own for each process, so that the file is whole once it has closed.
  const on = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    Effect.provide(effect, SqliteClient.layer({ filename: live }))
  const renewed = on(serving(service.charge, (plans, runtime) =>
    Effect.gen(function*() {
      yield* runtime.settled
      expect((yield* plans.read('p'))?.projection).toBe('Renewed')
    })))
  try {
    await run(Effect.gen(function*() {
      yield* on(serving(service.charge, (plans) => plans.create('p', { requestId: 'c' })))
      yield* Effect.sync(() => copyFileSync(live, copy))
      yield* TestClock.adjust(hour)
      yield* renewed
      expect(service.asked).toHaveLength(1)
      yield* Effect.sync(() => {
        for (const file of [live, `${live}-wal`, `${live}-shm`]) rmSync(file, { force: true })
        copyFileSync(copy, live)
      })
      yield* TestClock.adjust(hour)
      yield* renewed
    }))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
  expect(service.asked).toHaveLength(2)
  expect(service.asked[1]).toBe(service.asked[0]!)
  expect(service.made.size).toBe(1)
})
