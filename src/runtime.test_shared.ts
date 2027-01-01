/**
 * What the tests of `runtime.ts` share, and how one waits until the runtime has nothing left to do but wait for an
 * answer or a time. The test runs under `quietly`, so every fiber runs on Effect's scheduler in its `sync` mode, which
 * runs a task in a microtask. SQLite and PGlite answer within microtasks, so the runtime's work ends within them, and a
 * task of the host's timers runs once they are all done. A server of PostgreSQL answers on the network, so on a pool
 * the wait also lasts while a connection is opened or used.
 */
import { PgClient } from '@effect/sql-pg'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Logger from 'effect/Logger'
import * as Option from 'effect/Option'
import * as Scheduler from 'effect/Scheduler'
import type * as Scope from 'effect/Scope'
import { type SqlClient, SqlError } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { client, database, onEach, pool, server } from './storage.test_databases.ts'
import type { Dialect } from './storage.ts'

const macrotask = Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

/**
 * Ends once the runtime's work has ended, for a test run by `quietly`. On a pool of `fixed` connections the pool is
 * read after each task of the host's timers. A connection being opened is counted neither idle nor used, so every
 * connection the pool holds is waited for. A transaction the test itself holds open uses its connection until the test
 * lets it go, so the test says how many it holds, and waits first until each is held.
 */
export const quietBeside = (held: number): Effect.Effect<void> => Effect.gen(function*() {
  yield* macrotask
  const found = yield* Effect.serviceOption(PgClient.PgClient)
  if (Option.isNone(found)) return
  while (true) {
    const { idle, used, pending, min } = yield* found.value.poolStats
    if (used <= held && pending === 0 && idle + used >= min) return
    yield* macrotask
  }
})

/** Ends once the runtime's work has ended, where the test holds no transaction open. */
export const quiet: Effect.Effect<void> = quietBeside(0)

/** Runs `effect` with every fiber it forks on the scheduler that `quiet` waits for. */
export const quietly = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Scheduler.Scheduler, new Scheduler.MixedScheduler('sync'))

/** How many connections the pool of a test on a server holds, from its start to its end. */
export const fixed = 4

/**
 * A client of a new database of `dialect`, as `client` of `storage.test_databases.ts` gives it. On a server it is a
 * pool of `fixed` connections, all opened at its start and kept, which `quiet` reads.
 */
export const clientOf = (dialect: Dialect): Layer.Layer<SqlClient.SqlClient> =>
  dialect === 'pg' && server !== undefined
    ? Layer.unwrap(Effect.map(database(server), (url) => pool(url, { minConnections: fixed, maxConnections: fixed })))
    : client(dialect)

/** The dialects a test of `runtime.ts` runs on. PostgreSQL is PGlite, or the server `POSTGRES_URL` names. */
export const dialects: ReadonlyArray<Dialect> = ['sqlite', 'pg']

/** A failure of the database, as a statement or a commit gives it. */
export const failure = new SqlError.SqlError({
  reason: new SqlError.UnknownError({ cause: null, message: 'the statement failed' }),
})

/** A connection the database dropped, which is a failure that passes. */
export const dropped = () => new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: null }) })

/** Ends with what `effect` gives, or with undefined where it has given nothing after `millis`. */
export const within = <A, E, R>(millis: number, effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.timeoutOption(effect, millis), Option.getOrUndefined)

/** What a test of `runtime.ts` runs: an effect on a client, in a scope that closes as the test ends. */
type Body<A, E> = Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>

/** Runs `body` under `quietly` on a new database of each dialect of `on`, by the clock of the host. */
export const onHostClock = <A, E>(body: Body<A, E>, on: ReadonlyArray<Dialect> = dialects) =>
  onEach(on, (dialect) => Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(clientOf(dialect)), quietly)))

/** `onHostClock`, by a clock that only the test moves. */
export const onTestClock = <A, E>(body: Body<A, E>, on?: ReadonlyArray<Dialect>) =>
  onHostClock(Effect.scoped(body).pipe(Effect.provide(TestClock.layer())), on)

/**
 * Runs `body` on Effect's own scheduler, on a new database of each dialect of `on`, by the clock of the host. `quiet` tells
 * nothing there, and a sleep may end before a fiber just forked has begun. So a test that forks a closing, and needs it
 * begun, runs by `onHostClock` and waits by `quiet`.
 */
export const unquiet = <A, E>(body: Body<A, E>, on: ReadonlyArray<Dialect> = ['sqlite']) =>
  onEach(on, (dialect) => Effect.runPromise(Effect.scoped(body).pipe(Effect.provide([client(dialect), Logger.layer([])]))))
