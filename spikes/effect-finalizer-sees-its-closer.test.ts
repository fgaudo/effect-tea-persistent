/**
 * What the closing of a runtime relies on: a finalizer that `Effect.addFinalizer` adds runs with the context of the fiber
 * that closes the scope, under the context it was added with. So a finalizer added outside a transaction sees that of
 * the fiber that closes, and does not wait there for a connection that the fiber holds. No JSDoc says so.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'

test('a finalizer added outside a transaction sees the transaction of the fiber that closes its scope', () =>
  Effect.runPromise(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    /** Whether a finalizer finds a transaction open, where `closing` closes its scope. */
    const found = (closing: (close: Effect.Effect<void>) => Effect.Effect<unknown, unknown>) =>
      Effect.gen(function*() {
        let open: boolean | undefined
        const scope = yield* Scope.make()
        const finalizer = Effect.map(Effect.serviceOption(sql.transactionService), (held) => void (open = Option.isSome(held)))
        yield* Effect.provideService(Effect.addFinalizer(() => finalizer), Scope.Scope, scope)
        yield* closing(Scope.close(scope, Exit.void))
        return open
      })
    expect([yield* found((close) => close), yield* found((close) => sql.withTransaction(close))]).toEqual([false, true])
  }).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' })))))
