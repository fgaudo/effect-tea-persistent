/**
 * What a reading of PostgreSQL finds in a table that a transaction beside it writes anew. The runtime reads at
 * `REPEATABLE READ`, whose snapshot is taken as the statement begins, before the statement waits for the table. A table
 * written anew holds its rows as the transaction that wrote them left them, so that snapshot finds none, in silence. So no
 * migration of the storage's tables writes a table anew under its name. It needs two sessions, which PGlite has not, and
 * runs on the server that `POSTGRES_URL` names, by `bun run test:postgres`.
 */
import { expect, test } from 'bun:test'
import * as Context from 'effect/Context'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import { SqlClient } from 'effect/sql'
import { database, pool, server } from '../src/storage.test_databases.ts'

/** How many of the three rows of `held` a reading at `level` finds, which waits for a transaction that runs `statements`. */
const found = (level: string, ...statements: ReadonlyArray<string>) =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const url = yield* database(server!)
    const sql = Context.get(yield* Layer.build(pool(url)), SqlClient.SqlClient)
    yield* sql`CREATE TABLE held AS SELECT generate_series(1, 3)::bigint AS id`
    const [changed, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const migration = yield* Effect.forkChild(sql.withTransaction(Effect.gen(function*() {
      for (const statement of statements) yield* sql.unsafe(statement)
      yield* Deferred.succeed(changed, undefined)
      yield* Deferred.await(go)
    })))
    yield* Deferred.await(changed)
    const reading = yield* Effect.forkChild(
      sql.withTransaction(sql<{ id: bigint }>`SELECT id FROM held`).pipe(
        Effect.provideService(SqlClient.BeginTransaction, `BEGIN ISOLATION LEVEL ${level}`),
      ),
    )
    const waits = sql`SELECT 1 FROM pg_locks JOIN pg_stat_activity USING (pid) WHERE NOT granted AND datname = current_database()`
    while ((yield* waits).length === 0) yield* Effect.sleep(5)
    yield* Deferred.succeed(go, undefined)
    yield* Fiber.join(migration)
    return (yield* Fiber.join(reading)).length
  })))

const anew = {
  'another table takes its name': ['CREATE TABLE anew AS SELECT * FROM held', 'DROP TABLE held', 'ALTER TABLE anew RENAME TO held'],
  'a column takes another type': ['ALTER TABLE held ALTER COLUMN id TYPE NUMERIC'],
}
for (const [name, statements] of Object.entries(anew)) {
  test.skipIf(server === undefined)(`a reading that waited finds a table written anew empty, where ${name}`, async () => {
    expect(await found('REPEATABLE READ', ...statements)).toBe(0)
    // At `READ COMMITTED` the statement takes another snapshot once it has the table.
    expect(await found('READ COMMITTED', ...statements)).toBe(3)
  }, 20_000)
}

test.skipIf(server === undefined)('a reading that waited finds the rows of a table that is not written anew', async () => {
  expect(await found('REPEATABLE READ', 'ALTER TABLE held ADD COLUMN late BIGINT NOT NULL DEFAULT 1')).toBe(3)
}, 20_000)
