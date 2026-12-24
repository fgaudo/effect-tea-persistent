/**
 * The open bugs of the runtime, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file of
 * the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import type * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { program } from './program.ts'
import { launch } from './runtime.ts'
import { client } from './storage.test_databases.ts'

const keep = 'forever' as const

/** Runs `body` on a new database of SQLite, in a scope of its own, and logs nothing. */
const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(body).pipe(Effect.provide([client('sqlite'), Logger.layer([])])))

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
