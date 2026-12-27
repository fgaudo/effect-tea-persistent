/** The search of the carts by an article, on SQLite and on PostgreSQL. */
import { PgliteClient } from '@effect/sql-pglite'
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { type SqlClient, type SqlError } from 'effect/sql'
import { launch } from '@fgaudo/effect-tea-persistent'
import { cart, Stock } from './cart.ts'
import { cartsWith } from './recall.ts'

const databases: ReadonlyArray<readonly [string, Layer.Layer<SqlClient.SqlClient, SqlError.SqlError>]> = [
  ['SQLite', SqliteClient.layer({ filename: ':memory:' })],
  ['PostgreSQL', PgliteClient.layer({})],
]

// The shop has every article but the lamp.
const stock = Layer.succeed(
  Stock,
  Stock.of({
    reserve: ({ sku }) => sku === 'lamp' ? Effect.fail('OutOfStock') : Effect.succeed(`of-${sku}`),
    release: () => Effect.void,
  }),
)

for (const [name, database] of databases) {
  test(`the carts that hold an article are found by one of their lines, on ${name}`, () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const runtime = yield* launch({ sweep: 'none' })
      const carts = yield* Effect.provide(runtime.deploy(cart, { keep: 'forever' }), stock)
      const holding = { 'c-1': ['mug', 'pen'], 'c-2': ['pen', 'lamp'], 'c-3': ['lamp', 'mug'], 'c-4': [] }
      for (const [id, skus] of Object.entries(holding)) {
        yield* carts.create(id, { requestId: id })
        for (const sku of skus) yield* carts.send(id, { _tag: 'ItemAdded', sku, quantity: 1 }, { requestId: sku })
      }
      yield* runtime.settled
      yield* carts.send('c-3', { _tag: 'CheckoutRequested' }, { requestId: 'checkout' })
      expect(yield* cartsWith('mug')).toEqual(['c-1', 'c-3'])
      expect(yield* cartsWith('pen')).toEqual(['c-1', 'c-2'])
      // A cart that asked for the lamp holds none.
      expect(yield* cartsWith('lamp')).toEqual([])
      // A cart of another program is none of the shop's.
      const others = yield* Effect.provide(runtime.deploy({ ...cart, name: 'Wishlist' }, { keep: 'forever' }), stock)
      yield* others.create('w-1', { requestId: 'w-1' })
      yield* others.send('w-1', { _tag: 'ItemAdded', sku: 'mug', quantity: 1 }, { requestId: 'mug' })
      yield* runtime.settled
      expect(yield* cartsWith('mug')).toEqual(['c-1', 'c-3'])
      // An article under a name that PostgreSQL reads in no JSON is refused, and stops no search.
      const bad = carts.send('c-4', { _tag: 'ItemAdded', sku: 'a\0b', quantity: 1 }, { requestId: 'bad' })
      expect((yield* Effect.exit(bad))._tag).toBe('Failure')
      expect(yield* cartsWith('mug')).toEqual(['c-1', 'c-3'])
    })).pipe(Effect.provide(database), Effect.orDie)), 60_000)
}
