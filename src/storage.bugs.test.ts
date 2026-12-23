/**
 * The bugs open in the storage, each by its number in `docs/bugs.md`. A fix makes its test a `test`, and moves it to
 * the file of the tests of what it fixes.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import type * as Scope from 'effect/Scope'
import { SqlClient, Statement } from 'effect/sql'
import { launch } from './runtime.ts'
import { first } from './runtime.test_note.ts'
import { client } from './storage.test_databases.ts'
import { type Dialect, storage } from './storage.ts'

const keep = 'forever' as const

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>, dialect: Dialect = 'sqlite') =>
  Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(client(dialect))))

// Bug 155. The plans SQLite chooses for the two readings of `due`, with no statistics, as in a database never analyzed.
test.failing('the reading of the due timers walks neither the entities of the program nor its timers', () =>
  run(Effect.gen(function*() {
    const seen: Array<string> = []
    yield* (yield* launch()).deploy(first, { keep })
    const sql = yield* SqlClient.SqlClient
    yield* Effect.provideService(
      storage(first, sql, false).due(0),
      Statement.CurrentTransformer,
      (statement) => Effect.sync(() => (seen.push(statement.compile()[0]), statement)),
    )
    const plans: Array<string> = []
    for (const text of seen) {
      const parameters = Array.from(text.matchAll(/\?/g), () => 0)
      for (const { detail } of yield* sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${text}`, parameters)) plans.push(detail)
    }
    expect(plans.length).toBeGreaterThan(0)
    // A search by the name alone reads every row of the program.
    expect(plans.filter((detail) => detail.endsWith('(name=?)'))).toEqual([])
  })))
