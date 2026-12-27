/**
 * What the runtime does on PostgreSQL alone, on PGlite or on the server `POSTGRES_URL` names: the levels its
 * transactions begin at, read inside each transaction, and a launch by a role that may only read and write rows. A
 * client that records the level of every transaction it begins stands in for the database's log, so the levels are
 * read on PGlite as on a server.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { Migrator, SqlClient, SqlError } from 'effect/sql'
import { check } from './check.ts'
import { first, type T, toy } from './machine.test_histories.ts'
import { index, InvariantDefect, noWork, program } from './program.ts'
import { type Handle, launch } from './runtime.ts'
import { createTables } from './storage.ts'
import { client, server, session } from './storage.test_databases.ts'
import { first as note } from './runtime.test_note.ts'
import { quiet, quietly } from './runtime.test_shared.ts'

/** `sql`, whose every transaction records its level in `levels` before its first statement. */
const recording = (sql: SqlClient.SqlClient, levels: Array<string>): SqlClient.SqlClient =>
  new Proxy(sql, {
    get: (target, property, receiver) =>
      property === 'withTransaction'
        ? <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          target.withTransaction(Effect.andThen(
            Effect.flatMap(
              target<{ level: string }>`SELECT current_setting('transaction_isolation') AS level`,
              ([row]) => Effect.sync(() => levels.push(row!.level)),
            ),
            effect,
          ))
        : Reflect.get(target, property, receiver),
  })

test('on PostgreSQL a step and a transaction of the runtime begin at READ COMMITTED, and a page, inspect, suspended and check at REPEATABLE READ', () =>
  Effect.runPromise(Effect.gen(function*() {
    const levels: Array<string> = []
    const sql = recording(yield* SqlClient.SqlClient, levels)
    const scope = yield* Scope.make()
    const program = toy(first)
    const { runtime, handle } = yield* Effect.gen(function*() {
      const runtime = yield* launch()
      const handle: Handle<T> = yield* runtime.deploy(program, { keep: 'forever' })
      return { runtime, handle }
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.provideService(Scope.Scope, scope))
    yield* handle.create('e', { requestId: 'creation' })
    yield* quiet
    // A write states its level, whatever the database begins a transaction at by itself.
    yield* sql`SET default_transaction_isolation TO 'serializable'`
    const levelOf = <A, E>(effect: Effect.Effect<A, E>) =>
      Effect.gen(function*() {
        levels.length = 0
        yield* effect
        return [...new Set(levels)]
      })
    expect(yield* levelOf(handle.send('e', { _tag: 'Refuse', nonce: 'n' }, { requestId: 'r' })))
      .toEqual(['read committed'])
    yield* quiet
    expect(yield* levelOf(runtime.transaction(Effect.void))).toEqual(['read committed'])
    expect(yield* levelOf(handle.query({ limit: 10 }))).toEqual(['repeatable read'])
    expect(yield* levelOf(handle.inspect('e'))).toEqual(['repeatable read'])
    expect(yield* levelOf(handle.suspended)).toEqual(['repeatable read'])
    const checking = Effect.provideService(check(program, { limit: 10 }), SqlClient.SqlClient, sql)
    expect(yield* levelOf(checking)).toEqual(['repeatable read'])
    // Within a caller's open transaction each reads at the caller's level.
    const readings: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
      handle.query({ limit: 10 }),
      handle.inspect('e'),
      handle.suspended,
      checking,
    ]
    for (const reading of readings) {
      expect(yield* levelOf(sql.withTransaction(reading))).toEqual(['serializable'])
    }
    yield* Scope.close(scope, Exit.void)
  }).pipe(Effect.provide(client('pg')), quietly)), 60_000)

// PGlite holds one session, whose role a `SET ROLE` changes for every statement after it. On a server a pool would
// need a login of the role, as the tests of `postgres.test.ts` make.
test.skipIf(server !== undefined)(
  'on PostgreSQL a role that may only read and write rows launches, deploys and steps once the owner made the tables',
  () =>
    Effect.runPromise(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* createTables([])
      yield* sql.unsafe('CREATE ROLE effecttea_rows NOLOGIN')
      yield* sql.unsafe('GRANT USAGE ON SCHEMA public TO effecttea_rows')
      yield* sql.unsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO effecttea_rows')
      yield* sql.unsafe('SET ROLE effecttea_rows')
      const scope = yield* Scope.make()
      const handle: Handle<T> = yield* Effect.gen(function*() {
        const runtime = yield* launch()
        // The run of the creation never ends, so that no death of it suspends the entity before the send.
        return yield* runtime.deploy(toy(first, () => Effect.never), { keep: 'forever' })
      }).pipe(Effect.provideService(Scope.Scope, scope))
      expect(yield* handle.create('e', { requestId: 'creation' })).toMatchObject({ _tag: 'Created' })
      expect(yield* handle.send('e', { _tag: 'Refuse', nonce: 'n' }, { requestId: 'r' }))
        .toMatchObject({ _tag: 'Rejected' })
      yield* quiet
      // The role makes nothing: a table of its own is refused.
      expect(Exit.isFailure(yield* Effect.exit(sql.unsafe('CREATE TABLE effecttea_probe (id int)')))).toBe(true)
      yield* Scope.close(scope, Exit.void)
    }).pipe(Effect.provide(client('pg')), quietly)),
)

test.skipIf(server !== undefined)(
  'on PostgreSQL a launch by a role that may make no table names createTables, where the tables are not made',
  () =>
    Effect.runPromise(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe('CREATE ROLE effecttea_rows NOLOGIN')
      yield* sql.unsafe('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
      yield* sql.unsafe('SET ROLE effecttea_rows')
      const refused = yield* Effect.exit(Effect.scoped(launch()))
      expect(Exit.isFailure(refused) ? Cause.squash(refused.cause) : null).toEqual(
        new InvariantDefect({
          reason: "the tables are not made, and the client's role may not make them: "
            + 'the owner of the schema makes them with createTables',
        }),
      )
      // Tables that are made, and whose rows the role is not granted, are not told as missing.
      yield* sql.unsafe('RESET ROLE')
      yield* createTables([])
      yield* sql.unsafe('SET ROLE effecttea_rows')
      const ungranted = yield* Effect.exit(Effect.scoped(launch()))
      const thrown = Exit.isFailure(ungranted) ? Cause.squash(ungranted.cause) : null
      expect(SqlError.isSqlError(thrown) && String(thrown.reason.cause))
        .toContain('permission denied for table effecttea_migrations')
    }).pipe(Effect.provide(client('pg')), quietly)),
)

// The history is made and holds no migration, as where a release adds one. The role may record the migration, and the
// server refuses the migration's own statement.
test.skipIf(server !== undefined)(
  'on PostgreSQL a launch by a role that may not run a migration still to run names createTables',
  () =>
    Effect.runPromise(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* Migrator.make({})({ loader: Migrator.fromRecord({}), table: 'effecttea_migrations' })
      yield* sql.unsafe('CREATE ROLE effecttea_rows NOLOGIN')
      yield* sql.unsafe('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
      yield* sql.unsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO effecttea_rows')
      yield* sql.unsafe('SET ROLE effecttea_rows')
      const refused = yield* Effect.exit(Effect.scoped(launch()))
      expect(Exit.isFailure(refused) ? String(Cause.squash(refused.cause)) : null)
        .toContain('the owner of the schema makes them with createTables')
    }).pipe(Effect.provide(client('pg')), quietly)),
)

// `Migrator` looks for its table again once the server refused to make it. In a transaction that has failed, that look
// failed too, and the launch died of `current transaction is aborted`.
test('on PostgreSQL a launch dies of the reason for which the server refuses the table of the migrations', () =>
  Effect.runPromise(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql.unsafe("CREATE TYPE effecttea_migrations AS ENUM ('a')")
    const exit = yield* Effect.exit(Effect.scoped(launch()))
    const thrown = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    expect(SqlError.isSqlError(thrown) && String(thrown.reason.cause)).toContain('type "effecttea_migrations" already exists')
  }).pipe(Effect.provide(session), quietly)))

/** The history's program under `name`, with an index. */
const indexed = (name: string) =>
  ({ ...toy(first, () => Effect.never), name, indexes: { held: index.number(() => 1) } }) as unknown as ReturnType<typeof toy>

// PostgreSQL refuses `CREATE INDEX IF NOT EXISTS` to a role that does not own the table, though the index exists. It
// runs on PGlite alone, as the test above.
test.skipIf(server !== undefined)(
  'on PostgreSQL a role that may only read and write rows deploys a program with an index its owner made',
  () =>
    Effect.runPromise(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const deployed = Effect.scoped(Effect.gen(function*() {
        const runtime = yield* launch()
        yield* runtime.deploy(indexed('Made'), { keep: 'forever' })
      }))
      yield* deployed
      yield* sql.unsafe('CREATE ROLE effecttea_rows NOLOGIN')
      yield* sql.unsafe('GRANT USAGE ON SCHEMA public TO effecttea_rows')
      yield* sql.unsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO effecttea_rows')
      yield* sql.unsafe('SET ROLE effecttea_rows')
      yield* deployed
    }).pipe(Effect.provide(client('pg')), quietly)),
)

test.skipIf(server !== undefined)(
  'on PostgreSQL a deploy under a role that may only read and write rows takes the indexes createTables made, and dies on one missing',
  () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      // A name PostgreSQL would cut is found in the catalogue as the storage cut it.
      const long = indexed('é'.repeat(40))
      const shown = { ...note, indexes: { shown: index.string((last: string) => last) } } as unknown as typeof note
      yield* createTables([indexed('Made'), long, shown])
      yield* sql.unsafe('CREATE ROLE effecttea_rows NOLOGIN')
      yield* sql.unsafe('GRANT USAGE ON SCHEMA public TO effecttea_rows')
      yield* sql.unsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO effecttea_rows')
      // A row stored before its index, which the version before does not declare.
      yield* Effect.scoped(Effect.gen(function*() {
        yield* (yield* (yield* launch()).deploy(note, { keep: 'forever' })).create('n', { requestId: 'c' })
      }))
      yield* sql.unsafe('SET ROLE effecttea_rows')
      const runtime = yield* launch()
      yield* runtime.deploy(indexed('Made'), { keep: 'forever' })
      const notes = yield* runtime.deploy(shown, { keep: 'forever' })
      const found = notes.query({ where: [{ index: 'shown', is: '=', value: 'a' }] as never, limit: 10 })
      expect(yield* found).toEqual([])
      expect(yield* notes.reindex).toEqual({ written: 1, failed: [] })
      expect((yield* found).map(({ id }) => id)).toEqual(['n'])
      yield* runtime.deploy(long, { keep: 'forever' })
      const refused = yield* Effect.exit(runtime.deploy(indexed('Missing'), { keep: 'forever' }))
      expect(Exit.isFailure(refused) ? Cause.squash(refused.cause) : null).toEqual(
        new InvariantDefect({
          reason: "the index 'held' of the program 'Missing' is not made, and the client's role may not make it: "
            + 'the owner of the tables makes it, with createTables',
        }),
      )
      // The owner makes it beside the server, whose next deploy of the program is taken.
      yield* sql.unsafe('RESET ROLE')
      yield* createTables([indexed('Missing')])
      yield* sql.unsafe('SET ROLE effecttea_rows')
      yield* runtime.deploy(indexed('Missing'), { keep: 'forever' })
    })).pipe(Effect.provide(client('pg')), quietly)),
)

// An application reads the rows of the read model by its own SQL, as the guide's page on rows teaches. PostgreSQL reads a
// JSON whole, whatever field is asked of it, so one text it does not hold fails the list of every entity.
test('one text whose JSON PostgreSQL does not read fails a list of the projections, and the schema of the message refuses it', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch({ sweep: 'none' })
    const remark = (name: string, text: Schema.Codec<string>) =>
      program({
        state: Schema.Struct({ text: Schema.String }),
        flags: Schema.Null,
        inbound: text,
        projection: Schema.Struct({ status: Schema.String, text: Schema.String }),
      })({
        name,
        keys: [],
        init: () => ({ text: '' }),
        update: (message) => () => ({ text: message }),
        work: () => noWork,
        operations: {},
        project: ({ text }) => ({ status: 'Open', text }),
      })
    const list = (name: string, type: 'JSON' | 'JSONB') =>
      sql`SELECT id, CAST(projection AS ${sql.literal(type)}) ->> 'status' AS status
        FROM effecttea_projections WHERE name = ${name} ORDER BY id`
    const texts = { unheld: Schema.String, held: Schema.String.check(Schema.isPattern(/^[^\0\p{Cs}]*$/u)) }
    for (const [name, text] of Object.entries(texts)) {
      const remarks = yield* runtime.deploy(remark(name, text), { keep: 'forever' })
      for (const id of ['a', 'b']) yield* remarks.create(id, { requestId: id })
      yield* remarks.send('a', 'two lines\nand a 😀', { requestId: 'good' })
      for (const [requestId, bad] of Object.entries({ zero: 'a\0b', lone: 'a\ud800b' })) {
        const sent = yield* Effect.exit(remarks.send('b', bad, { requestId }))
        expect(sent._tag).toBe(name === 'held' ? 'Failure' : 'Success')
        for (const type of ['JSON', 'JSONB'] as const) {
          const read = yield* Effect.exit(list(name, type))
          if (name === 'held') expect(read).toEqual(Exit.succeed([{ id: 'a', status: 'Open' }, { id: 'b', status: 'Open' }]))
          else expect(read._tag).toBe('Failure')
        }
      }
    }
  })).pipe(Effect.provide(client('pg')), quietly)), 60_000)
