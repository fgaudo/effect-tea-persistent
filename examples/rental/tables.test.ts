/**
 * The rental on PostgreSQL, under a role that may only read and write rows. The owner of the database makes the
 * tables and the indexes at each release, the runtime's and the application's, and the server's role makes none.
 */
import { PgliteClient } from '@effect/sql-pglite'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SqlClient } from 'effect/sql'
import { createTables, launch } from '@fgaudo/effect-tea-persistent'
import { bike } from './bike.ts'
import { createCustomers, rent } from './boundary.ts'
import { Mailer, ride, Routes } from './ride.ts'

/** What the owner runs at each release, before the server's new version starts. */
const release = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  // Every program the server deploys, so that the indexes they declare are made too.
  yield* createTables([bike, ride])
  yield* createCustomers
  // A release may add a table, so the role is granted the rows of every table again.
  yield* sql`GRANT USAGE ON SCHEMA public TO rental_server`
  yield* sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rental_server`
})

const services = Layer.mergeAll(
  Layer.succeed(Mailer, Mailer.of({ send: () => Effect.void })),
  Layer.mock(Routes, {}),
)

test('a server whose role makes no table runs on the tables its owner made', () =>
  Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE ROLE rental_server`
      yield* release
      yield* sql`INSERT INTO customers (id, email) VALUES ('ann', 'ann@example.com')`

      // The database of this test holds one session, so the session takes the server's role. A server logs in as it.
      yield* sql`SET ROLE rental_server`
      const refused = yield* Effect.exit(sql`CREATE TABLE notes (id TEXT)`)
      expect(refused._tag).toBe('Failure')
      const runtime = yield* launch()
      const bikes = yield* runtime.deploy(bike, { keep: 'forever' })
      const rides = yield* Effect.provide(runtime.deploy(ride, { keep: 'forever' }), services)
      const operator = { _tag: 'Operator' } as const
      yield* bikes.create('bike-7', { flags: { centsPerMinute: 20 }, requestId: 'add-bike-7', sender: operator })
      const rented = yield* rent(rides)({ customer: 'ann', bike: 'bike-7', centsPerMinute: 20, requestId: 'r-1' })
      yield* runtime.settled
      expect(rented._tag === 'Rented' ? (yield* rides.read(rented.ride))?.projection : null)
        .toMatchObject({ status: 'Riding' })
      yield* bikes.create('bike-8', { flags: { centsPerMinute: 25 }, requestId: 'add-bike-8', sender: operator })
      const docked = yield* bikes.query({ where: [{ index: 'status', is: '=', value: 'Docked' }], limit: 10 })
      expect(docked.map(({ id }) => id)).toEqual(['bike-8'])
    })).pipe(Effect.provide(PgliteClient.layer({}))),
  ), 60_000)
