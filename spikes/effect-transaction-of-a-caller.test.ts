/**
 * What Effect's `SqlClient` tells of a transaction to a function called within it, at the pinned version: when it
 * commits, and when it does not, though its fiber is interrupted meanwhile. The library joins the transaction of a
 * caller on these facts, and lets a step be given up until it commits.
 */
import { PgClient } from '@effect/sql-pg'
import { PgliteClient } from '@effect/sql-pglite'
import { SqliteClient as SqliteBun } from '@effect/sql-sqlite-bun'
import { SqliteClient as SqliteNode } from '@effect/sql-sqlite-node'
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Redacted from 'effect/Redacted'
import { SqlClient } from 'effect/sql'

const url = Bun.env['POSTGRES_URL'] || undefined

const clients: ReadonlyArray<readonly [string, Layer.Layer<SqlClient.SqlClient, unknown>]> = [
  ['SQLite on Bun', SqliteBun.layer({ filename: ':memory:' })],
  ['SQLite on Node', SqliteNode.layer({ filename: ':memory:' })],
  ['PGlite', PgliteClient.layer({})],
  ...(url === undefined ? [] : [['PostgreSQL', PgClient.layer({ url: Redacted.make(url), maxConnections: 1 })] as const]),
]

describe.each(clients)('%s', (_, layer) => {
  const run = <A>(body: (sql: SqlClient.SqlClient, log: Array<string>) => Effect.Effect<A, unknown>) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      return yield* body(sql, [])
    })).pipe(Effect.provide(layer), Effect.orDie))

  test('a callback runs once the outermost transaction has committed, and outside it', () =>
    run((sql, log) =>
      Effect.gen(function*() {
        yield* sql.withTransaction(Effect.gen(function*() {
          yield* sql.withTransaction(sql.afterCommit(Effect.gen(function*() {
            log.push(`called, ${Option.isSome(yield* Effect.serviceOption(sql.transactionService)) ? 'within' : 'outside'}`)
            // It has the connection to itself, so a statement of its own runs.
            yield* Effect.orDie(sql`SELECT 1`)
          })))
          log.push('the savepoint ended')
        }))
        log.push('the transaction ended')
        expect(log).toEqual(['the savepoint ended', 'called, outside', 'the transaction ended'])
      })
    ), 60_000)

  test('a callback of a transaction that rolls back is dropped, and so is one of a savepoint that does', () =>
    run((sql, log) =>
      Effect.gen(function*() {
        const told = (what: string) => sql.afterCommit(Effect.sync(() => void log.push(what)))
        yield* Effect.exit(sql.withTransaction(Effect.andThen(told('of a transaction'), Effect.fail('no'))))
        yield* sql.withTransaction(Effect.gen(function*() {
          yield* Effect.exit(sql.withTransaction(Effect.andThen(told('of a savepoint'), Effect.fail('no'))))
          yield* told('kept')
        }))
        expect(log).toEqual(['kept'])
      })
    ), 60_000)

  test('a callback runs though the fiber is interrupted once the transaction has committed, and the fiber ends after it', () =>
    run((sql, log) =>
      Effect.gen(function*() {
        const [committed, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const fiber = yield* Effect.forkChild(sql.withTransaction(Effect.andThen(
          sql.afterCommit(Effect.andThen(Deferred.succeed(committed, undefined), Deferred.await(go))),
          sql.afterCommit(Effect.sync(() => void log.push('called'))),
        )))
        yield* Deferred.await(committed)
        const interrupting = yield* Effect.forkChild(Fiber.interrupt(fiber), { startImmediately: true })
        yield* Deferred.succeed(go, undefined)
        yield* Fiber.join(interrupting)
        const exit = yield* Fiber.await(fiber)
        expect([log, Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)]).toEqual([['called'], true])
      })
    ), 60_000)

  test('a transaction that waits for the one connection, held by another, is given up as its fiber is interrupted', () =>
    run((sql, log) =>
      Effect.gen(function*() {
        const [open, end] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const holding = yield* Effect.forkChild(sql.withTransaction(Effect.andThen(Deferred.succeed(open, undefined), Deferred.await(end))))
        yield* Deferred.await(open)
        const waiting = yield* Effect.forkChild(sql.withTransaction(Effect.sync(() => void log.push('begun'))))
        yield* Effect.sleep(20)
        yield* Fiber.interrupt(waiting)
        yield* Deferred.succeed(end, undefined)
        yield* Fiber.join(holding)
        yield* sql`SELECT 1`
        expect(log).toEqual([])
      })
    ), 60_000)

  test('two savepoints of one transaction asked for at once go one after the other', () =>
    run((sql, log) =>
      Effect.gen(function*() {
        const one = (name: string) =>
          sql.withTransaction(Effect.gen(function*() {
            log.push(`${name} begins`)
            for (let i = 0; i < 5; i++) yield* Effect.yieldNow
            yield* sql`SELECT 1`
            log.push(`${name} ends`)
          }))
        yield* sql.withTransaction(Effect.all([one('a'), one('b')], { concurrency: 'unbounded' }))
        expect(log).toEqual(['a begins', 'a ends', 'b begins', 'b ends'])
      })
    ), 60_000)

  test('the first callback of a transaction runs before any other, of a savepoint or of a fiber too', () =>
    run((sql, log) =>
      Effect.gen(function*() {
        const told = (what: string, by = sql) => by.afterCommit(Effect.sync(() => void log.push(what)))
        yield* sql.withTransaction(Effect.gen(function*() {
          yield* told('first', sql.withoutTransforms())
          yield* sql.withTransaction(sql.withTransaction(told('within two savepoints')))
          yield* Effect.all([told('of a fiber'), sql.withTransaction(told('of a savepoint of a fiber'))], { concurrency: 2 })
          yield* told('last')
        }))
        expect(log).toHaveLength(5)
        expect(log[0]).toBe('first')
      })
    ), 60_000)

  test('a statement of a fiber that outlives the transaction it was forked in fails', () =>
    run((sql) =>
      Effect.gen(function*() {
        const { promise, resolve } = Promise.withResolvers<void>()
        const fiber = yield* sql.withTransaction(
          Effect.forkDetach(Effect.andThen(Effect.promise(() => promise), Effect.exit(sql`SELECT 1`))),
        )
        resolve()
        const exit = yield* Fiber.join(fiber)
        expect(Exit.isFailure(exit)).toBe(true)
      })
    ), 60_000)
})
