/**
 * The open bugs of the storage, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file of
 * the tests of what it fixes. Both need two sessions, so they run on a server of PostgreSQL alone.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Schema from 'effect/Schema'
import { SqlClient, Statement } from 'effect/sql'
import { noWork, program } from './program.ts'
import { launch } from './runtime.ts'
import { createTables } from './storage.ts'
import { database, pool, server } from './storage.test_databases.ts'

const onServer = server === undefined ? test.skip : test.failing

const counter = program({
  state: Schema.Struct({ count: Schema.Int }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Add', {}),
  projection: Schema.Int,
})({
  name: 'Counter',
  keys: [],
  init: () => ({ count: 0 }),
  update: () => ({ count }) => ({ count: count + 1 }),
  work: () => noWork,
  project: ({ count }) => count,
})

const connect = (url: string) =>
  Effect.map(Layer.build(pool(url, { maxConnections: 2 })), (context) => Context.get(context, SqlClient.SqlClient))

// 205. `pg_dump` takes `ACCESS SHARE` on every table and holds it until the dump ends. The calls of a process that runs go on
// beside it, and a launch, on tables that are all made, waits for the end of the dump.
onServer('a launch on tables that are made does not wait for a reader of the database, as pg_dump', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const url = yield* database(server!)
    const [first, next, backup] = [yield* connect(url), yield* connect(url), yield* connect(url)]
    const launched = (sql: SqlClient.SqlClient) =>
      Effect.flatMap(Effect.provideService(launch(), SqlClient.SqlClient, sql), (runtime) => runtime.deploy(counter, { keep: 'forever' }))
    const counters = yield* launched(first)
    yield* counters.create('c', { requestId: 'creation' })
    const held = yield* Deferred.make<void>()
    const dumped = yield* Deferred.make<void>()
    const dump = yield* Effect.forkChild(backup.withTransaction(Effect.gen(function*() {
      const tables = yield* backup<{ name: string }>`SELECT relname AS name FROM pg_class WHERE relkind = 'r' AND starts_with(relname, 'effecttea_')`
      yield* backup.unsafe(`LOCK TABLE ${tables.map(({ name }) => name).join(', ')} IN ACCESS SHARE MODE`)
      yield* Deferred.succeed(held, undefined)
      yield* Deferred.await(dumped)
    })))
    yield* Deferred.await(held)
    // The process that runs is served beside the dump.
    expect(yield* counters.send('c', { _tag: 'Add' }, { requestId: 'add' })).toEqual({ _tag: 'Accepted' })
    let ended = false
    const launching = yield* Effect.forkChild(Effect.tap(launched(next), () => Effect.sync(() => void (ended = true))))
    yield* Effect.sleep(3_000)
    const besideTheDump = ended
    const waits = yield* first<{ query: string }>`SELECT query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
    yield* Deferred.succeed(dumped, undefined)
    yield* Fiber.join(dump)
    yield* Fiber.join(launching)
    expect(waits.map(({ query }) => query)).toEqual([])
    expect(besideTheDump).toBe(true)
  }))), 60_000)

// 211. `Migrator` looks for its table again once the server refused to make it, since another launch may have made it.
onServer('a launch by a role that only reads and writes rows finds the tables the owner makes as it looks', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const url = yield* database(server!)
    const owner = yield* connect(url)
    const role = `effecttea_bug_${process.pid}`
    yield* Effect.acquireRelease(
      owner.unsafe(`CREATE ROLE ${role} LOGIN PASSWORD '${role}'`),
      () => Effect.ignore(Effect.andThen(owner.unsafe(`DROP OWNED BY ${role}`), owner.unsafe(`DROP ROLE ${role}`))),
    )
    yield* owner.unsafe(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`)
    const located = new URL(url)
    located.username = role
    located.password = role
    const limited = yield* connect(located.toString())
    let made = 0
    // The owner's `createTables` commits between the look of `Migrator` for its table and its attempt to make it.
    const beside: Statement.Transformer = (statement) =>
      Effect.gen(function*() {
        if (made === 0 && /CREATE TABLE "?effecttea_migrations/.test(statement.compile()[0])) {
          made++
          yield* createTables([]).pipe(
            Effect.provideService(SqlClient.SqlClient, owner),
            Effect.provideService(Statement.CurrentTransformer, undefined),
          )
        }
        return statement
      })
    const exit = yield* Effect.exit(Effect.scoped(launch()).pipe(
      Effect.provideService(SqlClient.SqlClient, limited),
      Effect.provideService(Statement.CurrentTransformer, beside),
    ))
    expect(made).toBe(1)
    expect(Exit.isSuccess(exit) ? 'launched' : String(Cause.squash(exit.cause))).toBe('launched')
  }))), 60_000)
