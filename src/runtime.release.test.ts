/**
 * What a release of the library does beside another one, on one database: who migrates the tables, what an older release
 * is refused, and how its process learns of a migration. `later` of `runtime.test_release.ts` makes the newer release.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Logger from 'effect/Logger'
import type * as Scope from 'effect/Scope'
import { SqlClient, Statement } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check } from './check.ts'
import { index } from './program.ts'
import { type Handle, launch, Replaced, Unavailable } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { desk, World } from './runtime.test_desk.ts'
import { first as note } from './runtime.test_note.ts'
import { added, before, later, present } from './runtime.test_release.ts'
import { dropped, onHostClock, onTestClock, quiet } from './runtime.test_shared.ts'
import { createTables } from './storage.ts'
import { database, pool, server } from './storage.test_databases.ts'

const keep = 'forever' as const
const newerSays = `a newer release of the library migrated the tables, by ${added}, and would misread what this release ` +
  `writes: run that release or a later one`
const olderSays = `the tables are of an older release of the library, and lack ${added}: createTables migrates them, ` +
  `which stops the servers of the older release, and nothing undoes it`

/** What `effect` dies of, by its message, or null where it does not die. */
const diesWith = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) => {
    const thrown = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    return thrown instanceof Error ? thrown.message : null
  })

/** Whether `exit` says that a newer launch or a newer release took the database. */
const refused = (exit: Exit.Exit<unknown, unknown>) => {
  const failed = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
  return failed instanceof Unavailable && failed.cause instanceof Replaced
}

/** The migrations recorded, and the number of the newest launch. */
const recorded = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ name: string }>`SELECT name FROM effecttea_migrations ORDER BY migration_id`
  const [launched] = yield* sql<{ newest: number | bigint }>`SELECT newest FROM effecttea_launch`
  return [...rows.map(({ name }) => name), Number(launched!.newest)]
})
const names = [...present, added].map((name) => name.slice('0001_'.length))
const older = names.slice(0, -1)
/** The number after `launches`, with one for each migration past the first, which raises it as a launch does. */
const raised = (launches: number) => older.length - 1 + launches

/** A release that adds a column, whose default no write of the older release changes. */
const marked = await later('ALTER TABLE effecttea_projections ADD COLUMN late INTEGER NOT NULL DEFAULT 0', 'UPDATE effecttea_projections SET late = 1')

const run = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  onHostClock(Effect.provide(body, Logger.layer([])))

const on = <A, E, R>(sql: SqlClient.SqlClient, effect: Effect.Effect<A, E, R>) => Effect.provideService(effect, SqlClient.SqlClient, sql)

/** `note`, with an index that a deploy makes. */
const indexed = { ...note, indexes: { last: index.string((last: string) => last) } } as unknown as typeof note

/** The indexes made of the programs. */
const indexes = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  return yield* sql.onDialectOrElse({
    pg: () => sql`SELECT relname FROM pg_class WHERE relname LIKE 'effecttea_projections %'`,
    orElse: () => sql`SELECT name FROM sqlite_master WHERE name LIKE 'effecttea_projections %'`,
  })
})

describe('who migrates the tables', () => {
  test('a launch makes the tables of its release where there are none, and migrates none that an older release made', () =>
    run(Effect.gen(function*() {
      const notes = yield* (yield* launch()).deploy(note, { keep })
      yield* notes.create('n', { requestId: 'c' })
      expect(yield* diesWith(Effect.scoped(marked.launch()))).toBe(olderSays)
      expect(yield* diesWith(marked.check(note, { limit: 1 }))).toBe(olderSays)
      expect(yield* recorded).toEqual([...older, raised(1)])
      // The older server goes on.
      expect(yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })).toEqual({ _tag: 'Accepted' })
      yield* marked.createTables([])
      expect(yield* recorded).toEqual([...names, raised(2)])
      const newer = yield* (yield* marked.launch()).deploy(note, { keep })
      expect((yield* newer.read('n'))?.projection).toBe('b')
      expect(yield* newer.send('n', { _tag: 'Set', value: 'c' }, { requestId: 't' })).toEqual({ _tag: 'Accepted' })
    })))

  test('a launch on a database with no tables runs every migration of its release', () =>
    run(Effect.gen(function*() {
      const notes = yield* (yield* marked.launch()).deploy(note, { keep })
      expect(yield* recorded).toEqual([...names, raised(2)])
      expect(yield* notes.create('n', { requestId: 'c' })).toEqual({ _tag: 'Created' })
      expect(yield* marked.check(note, { limit: 1 })).toMatchObject({ active: { checked: 1, failing: 0 } })
    })))

  test('a launch that finds no tables migrates none that an older release makes before it does', () =>
    run(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const beside = before(sql, 2, Effect.provideService(createTables([]), SqlClient.SqlClient, sql))
      const launched = Effect.provideService(Effect.scoped(marked.launch()), SqlClient.SqlClient, beside)
      expect(yield* diesWith(launched)).toBe(olderSays)
      expect(yield* recorded).toEqual([...older, raised(0)])
    })))

  // PGlite holds one session, whose role a `SET ROLE` changes for every statement after it.
  test.skipIf(server !== undefined)('on PostgreSQL a role that may only read and write rows is told who migrates the tables', () =>
    onHostClock(Effect.gen(function*() {
      yield* createTables([])
      yield* limited
      expect(yield* diesWith(Effect.scoped(marked.launch()))).toBe(olderSays)
      expect(yield* diesWith(marked.createTables([]))).toBe(
        "the tables are of an older release of the library, and the client's role may not migrate them: the owner of the " +
          'tables migrates them with createTables',
      )
      expect(yield* recorded).toEqual([...older, raised(0)])
    }), ['pg']))
})

/** Makes the role of a server that only reads and writes rows, as the operator's page grants it, and takes it. */
const limited = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql.unsafe('CREATE ROLE effecttea_rows NOLOGIN')
  yield* sql.unsafe('GRANT USAGE ON SCHEMA public TO effecttea_rows')
  yield* sql.unsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO effecttea_rows')
  yield* sql.unsafe('SET ROLE effecttea_rows')
})

describe('a migration of the tables that fails', () => {
  test('changes nothing where a statement after its first one fails, and the older server goes on', async () => {
    const broken = await later('ALTER TABLE effecttea_projections ADD COLUMN late INTEGER', 'UPDATE effecttea_missing SET late = 1')
    await run(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const notes = yield* (yield* launch()).deploy(note, { keep })
      yield* notes.create('n', { requestId: 'c' })
      const found = yield* recorded
      const exit = yield* Effect.exit(broken.createTables([]))
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain('effecttea_missing')
      expect(yield* recorded).toEqual(found)
      const [row] = yield* sql`SELECT * FROM effecttea_projections`
      expect(row).toMatchObject({ id: 'n' })
      expect(row).not.toHaveProperty('late')
      expect(yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })).toEqual({ _tag: 'Accepted' })
    }))
  }, 20_000)

  // The client waits for the writer as long as its `busyTimeout` says, which is 5 s where nobody sets it.
  test('dies on SQLite once its client has waited too long for the writer, and changes nothing', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'effecttea-busy-'))
    const opened = Effect.map(Layer.build(SqliteClient.layer({ filename: join(folder, 'one.db'), busyTimeout: 200 })), (made) =>
      Context.get(made, SqlClient.SqlClient))
    await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const [one, other] = [yield* opened, yield* opened]
      yield* on(one, createTables([]))
      const [exit, took] = yield* Effect.provideService(
        other.withTransaction(Effect.suspend(() => {
          const begun = performance.now()
          return Effect.map(Effect.exit(on(one, marked.createTables([]))), (exit) => [exit, performance.now() - begun] as const)
        })),
        SqlClient.BeginTransaction,
        'BEGIN IMMEDIATE',
      )
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause) && Cause.pretty(exit.cause)).toContain('database is locked')
      expect(took).toBeGreaterThan(150)
      expect(yield* on(one, recorded)).toEqual([...older, raised(0)])
      yield* on(one, marked.createTables([]))
      expect(yield* on(one, recorded)).toEqual([...names, raised(1)])
    }))).finally(() => rmSync(folder, { recursive: true }))
  })
})

describe('an older release on tables that a newer one migrated', () => {
  test('its launch, its createTables and its check die, name the newer release, and change nothing', () =>
    run(Effect.gen(function*() {
      yield* marked.createTables([])
      const found = yield* recorded
      expect(yield* diesWith(Effect.scoped(launch()))).toBe(newerSays)
      expect(yield* diesWith(createTables([indexed]))).toBe(newerSays)
      expect(yield* diesWith(check(note, { limit: 1 }))).toBe(newerSays)
      expect(yield* recorded).toEqual(found)
      expect(yield* indexes).toEqual([])
    })))

  // Each looks at the list first. The migration commits between that look and the transaction that acts on it.
  const acts: Readonly<Record<string, readonly [made: boolean, act: Effect.Effect<unknown, never, SqlClient.SqlClient>]>> = {
    'a launch raises no number': [true, Effect.scoped(launch())],
    'a createTables that would make the tables says so': [false, createTables([])],
    'a createTables makes no index': [true, createTables([indexed])],
  }
  for (const [name, [made, act]] of Object.entries(acts)) test(`${name}, where the migration comes after its look at the tables`, () =>
    run(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      if (made) yield* createTables([])
      const beside = before(sql, 2, Effect.provideService(marked.createTables([]), SqlClient.SqlClient, sql))
      expect(yield* diesWith(Effect.provideService(act, SqlClient.SqlClient, beside))).toBe(newerSays)
      expect(yield* recorded).toEqual([...names, raised(1)])
      expect(yield* indexes).toEqual([])
    })))
})

describe('a check of the older release that a migration of the tables overtakes', () => {
  // The migration commits after the check's look at the list, and before it reads an entity.
  const migrations: Readonly<Record<string, string>> = {
    'a column': 'ALTER TABLE effecttea_entity_keys RENAME COLUMN work TO renamed',
    // The program's schema refuses the row, as it refuses one that the program itself cannot read.
    'a field of a JSON': `UPDATE effecttea_entity_keys SET work = replace(work, '"operation"', '"renamed"')`,
  }
  for (const [name, statement] of Object.entries(migrations)) {
    test(`names the newer release, and blames no entity on the program: ${name}`, async () => {
      const newer = await later(statement)
      await run(Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        const program = counter(() => Effect.never)
        yield* Effect.scoped(Effect.gen(function*() {
          const counts = yield* (yield* launch()).deploy(program, { keep })
          yield* counts.create('c', { requestId: 'c' })
          yield* counts.send('c', { _tag: 'Go' }, { requestId: 'go' })
        }))
        expect(yield* check(program, { limit: 1 })).toMatchObject({ active: { checked: 1, failing: 0 } })
        const beside = before(sql, 1, on(sql, newer.createTables([])))
        expect(yield* diesWith(on(beside, check(program, { limit: 1 })))).toBe(newerSays)
      }))
    })
  }

  // Nothing then says whether the report blames the program for rows in a newer form.
  test('a check that read every entity, and whose second look loses its connection, gives no report', () =>
    run(Effect.gen(function*() {
      yield* createTables([])
      let looks = 0
      const dropping: Statement.Transformer = (statement) =>
        statement.compile()[0].includes('FROM effecttea_migrations') && ++looks === 2 ? Effect.die(dropped()) : Effect.succeed(statement)
      const exit = yield* Effect.exit(Effect.provideService(check(note, { limit: 1 }), Statement.CurrentTransformer, dropping))
      expect([looks, Exit.isFailure(exit) && Cause.squash(exit.cause)]).toEqual([2, dropped()])
    })), 20_000)

  // PostgreSQL refuses every statement after one that failed, the second look at the list too.
  test('a check whose statement fails for another reason dies of it, within a transaction of the caller too', () =>
    run(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* createTables([])
      yield* sql`ALTER TABLE effecttea_entities RENAME COLUMN suspended_on TO renamed`
      const exit = yield* Effect.exit(sql.withTransaction(check(note, { limit: 1 })))
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain('suspended_on')
    })))
})

/** The errors and the warnings that the runtime logged, by their message. */
const logged = { errors: [] as Array<string>, warnings: [] as Array<string> }
const logs = Logger.layer([Logger.make(({ logLevel, message }) => {
  const text = (Array.isArray(message) ? message : [message]).filter((part) => typeof part === 'string').join(' ')
  if (logLevel === 'Error') logged.errors.push(text)
  if (logLevel === 'Warn') logged.warnings.push(text)
})])

const runLogged = <A, E>(body: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  onTestClock(Effect.suspend(() => {
    logged.errors = []
    logged.warnings = []
    return Effect.provide(body, logs)
  }))
// The words themselves, since the message of `Replaced` would be equal to itself whatever it names.
const stopped = ['a newer launch or a migration of the tables took the database, and this runtime has stopped']

describe('the process of an older release, once the tables are migrated', () => {
  test('its next write is refused and stores nothing, and the process stops', () =>
    runLogged(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const notes = yield* (yield* launch()).deploy(note, { keep })
      yield* notes.create('n', { requestId: 'c' })
      yield* marked.createTables([])
      // It has not learned of it, and still reads.
      expect((yield* notes.read('n'))?.projection).toBe('a')
      expect(logged.errors).toEqual([])
      expect(refused(yield* Effect.exit(notes.create('m', { requestId: 'c' })))).toBe(true)
      expect(logged.errors).toEqual(stopped)
      expect(yield* sql`SELECT id FROM effecttea_projections WHERE late = 0 OR id = 'm'`).toEqual([])
    })))

  // On PostgreSQL a write takes the lock of its entity before it reads the number, so the key of that lock names none of
  // these tables. A later release may give another name to each of them.
  const own = ['entities', 'entity_keys', 'mailbox', 'replies', 'answers', 'waiting']
  for (const write of ['a send', 'the end of an operation'] as const) {
    test(`${write} is refused, and stops the process, whatever the newer release names the tables of its own`, async () => {
      const newer = await later(...own.map((table) => `ALTER TABLE effecttea_${table} RENAME TO effecttea_${table}_2`))
      await runLogged(Effect.gen(function*() {
        const go = yield* Deferred.make<void>()
        const runtime = yield* launch({ sweep: 'none' })
        const counts = yield* runtime.deploy(counter(() => Effect.as(Deferred.await(go), counted)), { keep })
        yield* counts.create('c', { requestId: 'c' })
        yield* counts.send('c', { _tag: 'Go' }, { requestId: 'go' })
        yield* quiet
        yield* newer.createTables([])
        if (write === 'a send') {
          expect(refused(yield* Effect.exit(counts.send('c', { _tag: 'Touch' }, { requestId: 't' })))).toBe(true)
        } else {
          yield* Deferred.succeed(go, undefined)
          yield* quiet
        }
        expect(logged).toEqual({ errors: stopped, warnings: [] })
      }))
    })
  }

  test('a transaction of a row alone fails with Unavailable, and stores no row', () =>
    runLogged(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE beside (name TEXT)`
      const runtime = yield* launch()
      yield* marked.createTables([])
      expect(refused(yield* Effect.exit(runtime.transaction(sql`INSERT INTO beside VALUES ('one')`)))).toBe(true)
      expect(yield* sql`SELECT name FROM beside`).toEqual([])
      expect(logged.errors).toEqual(stopped)
    })), 20_000)

  test('an operation under way runs on until its next write', () =>
    runLogged(Effect.gen(function*() {
      let interrupted = 0
      const counts = yield* (yield* launch()).deploy(
        counter(() => Effect.onInterrupt(Effect.never, () => Effect.sync(() => void interrupted++))),
        { keep },
      )
      yield* counts.create('c', { requestId: 'c' })
      yield* counts.send('c', { _tag: 'Go' }, { requestId: 'go' })
      yield* quiet
      yield* marked.createTables([])
      expect((yield* counts.read('c'))?.projection).toBe(0)
      yield* TestClock.adjust(200)
      yield* quiet
      expect([interrupted, logged.errors]).toEqual([0, []])
      expect(refused(yield* Effect.exit(counts.send('c', { _tag: 'Touch' }, { requestId: 't' })))).toBe(true)
      yield* quiet
      expect([interrupted, logged.errors]).toEqual([1, stopped])
    })), 20_000)

  test('a deploy dies, and stops the process', () =>
    runLogged(Effect.gen(function*() {
      const runtime = yield* launch()
      yield* marked.createTables([])
      expect(yield* diesWith(runtime.deploy(note, { keep }))).toBe(stopped[0]!)
      expect(logged.errors).toEqual(stopped)
    })), 20_000)

  type Counts = Handle<any>
  const renamed = (table: string, column: string) => `ALTER TABLE effecttea_${table} RENAME COLUMN ${column} TO renamed`
  const readings: Readonly<Record<string, readonly [string, (counts: Counts) => Effect.Effect<unknown, unknown>]>> = {
    'read': [renamed('projections', 'indexes'), (counts) => counts.read('c')],
    'readAfter': [renamed('projections', 'indexes'), (counts) => counts.readAfter('c', 9)],
    'query': [renamed('projections', 'indexes'), (counts) => counts.query({ limit: 1 })],
    'suspended': [renamed('entities', 'suspended_cause'), (counts) => counts.suspended],
    'reindex': [renamed('entities', 'suspended_on'), (counts) => counts.reindex],
    'inspect': [renamed('entity_keys', 'work'), (counts) => counts.inspect('c')],
    'inspect of a row that its schema refuses': ["UPDATE effecttea_entity_keys SET delivery = 'Later'", (counts) => counts.inspect('c')],
  }
  for (const [name, [migration, reading]] of Object.entries(readings)) {
    test(`a reading of what has changed fails with Unavailable, and stops the process: ${name}`, async () => {
      const newer = await later(migration)
      await runLogged(Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        const runtime = yield* launch()
        const counts = yield* runtime.deploy(counter(() => Effect.never), { keep })
        yield* counts.create('c', { requestId: 'c' })
        yield* counts.send('c', { _tag: 'Go' }, { requestId: 'go' })
        yield* quiet
        yield* newer.createTables([])
        // The client's own transaction tells nothing of the runtime, so the reading dies in it as it did.
        const within = yield* Effect.exit(sql.withTransaction(reading(counts)))
        expect(Exit.isFailure(within) && Cause.hasDies(within.cause)).toBe(true)
        expect(logged.errors).toEqual([])
        expect(refused(yield* Effect.exit(reading(counts)))).toBe(true)
        expect(logged.errors).toEqual(stopped)
        // Nor does one that comes once the process has stopped tell of a statement that failed.
        expect(refused(yield* Effect.exit(reading(counts)))).toBe(true)
        expect(logged).toEqual({ errors: stopped, warnings: [] })
      }))
    })
  }

  test('a reading whose connection drops asks nothing more of the database', () =>
    run(Effect.gen(function*() {
      const notes = yield* (yield* launch()).deploy(note, { keep })
      const ran: Array<string> = []
      const dropping: Statement.Transformer = (statement) =>
        Effect.suspend(() => {
          ran.push(statement.compile()[0])
          return Effect.die(dropped())
        })
      const exit = yield* Effect.exit(Effect.provideService(notes.read('n'), Statement.CurrentTransformer, dropping))
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(Unavailable)
      expect(ran).toHaveLength(1)
    })))

  test('a transaction whose body handles such a reading, and dies of the next, which lost its connection, fails with Unavailable', async () => {
    const [migration, reading] = readings['read']!
    const newer = await later(migration)
    await runLogged(Effect.gen(function*() {
      const runtime = yield* launch()
      const counts = yield* runtime.deploy(counter(() => Effect.never), { keep })
      yield* counts.create('c', { requestId: 'c' })
      yield* newer.createTables([])
      const dropping: Statement.Transformer = () => Effect.die(dropped())
      const lost = Effect.orDie(Effect.provideService(counts.read('c'), Statement.CurrentTransformer, dropping))
      expect(refused(yield* Effect.exit(runtime.transaction(Effect.andThen(Effect.exit(reading(counts)), lost))))).toBe(true)
      expect(logged.errors).toEqual(stopped)
    }))
  })

  // PostgreSQL refuses the rest of a transaction once a statement of it has failed, so the body fails by its next one.
  test('a transaction whose body handles such a reading, and fails by the statement after it, fails with Unavailable', async () => {
    const [migration, reading] = readings['read']!
    const newer = await later(migration)
    await runLogged(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const runtime = yield* launch()
      const counts = yield* runtime.deploy(counter(() => Effect.never), { keep })
      yield* counts.create('c', { requestId: 'c' })
      yield* newer.createTables([])
      expect(refused(yield* Effect.exit(runtime.transaction(Effect.andThen(Effect.exit(reading(counts)), sql`SELECT 1`))))).toBe(true)
      expect(logged.errors).toEqual(stopped)
    }))
  })

  // The caller is in a region that no interruption reaches, and a question would hold it there for a connection.
  const finalizers = { 'with no finalizer': Effect.void, 'with a finalizer that dies': Effect.die(new Error('its own')) }
  for (const [name, finalizer] of Object.entries(finalizers)) {
    test(`a transaction with such a reading that its caller gives up ends interrupted, and asks nothing: ${name}`, async () => {
      const [migration, reading] = readings['read']!
      const newer = await later(migration)
      await runLogged(Effect.gen(function*() {
        const runtime = yield* launch()
        const counts = yield* runtime.deploy(counter(() => Effect.never), { keep })
        yield* counts.create('c', { requestId: 'c' })
        yield* newer.createTables([])
        const read = yield* Deferred.make<void>()
        const waits = Effect.andThen(Effect.exit(reading(counts)), Effect.andThen(Deferred.succeed(read, undefined), Effect.never))
        const body = Effect.ensuring(waits, finalizer)
        const given = yield* Effect.forkChild(Effect.uninterruptibleMask((restore) => runtime.transaction(restore(body))))
        yield* Deferred.await(read)
        yield* Fiber.interrupt(given)
        const exit = yield* Fiber.await(given)
        expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true)
        expect(logged.errors).toEqual([])
      }))
    })
  }

  const bodies: Readonly<Record<string, (reading: Effect.Effect<unknown, unknown>) => Effect.Effect<unknown>>> = {
    'the failure itself': Effect.orDie,
    'a defect of its own': Effect.catch(() => Effect.die(new Error('its own'))),
  }
  for (const [name, body] of Object.entries(bodies)) test(`nor does a transaction with such a reading, whose body dies of ${name}`, () =>
    run(Effect.gen(function*() {
      const runtime = yield* launch()
      const notes = yield* runtime.deploy(note, { keep })
      const asked: Array<string> = []
      const dropping: Statement.Transformer = () => Effect.die(dropped())
      const listening: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          asked.push(statement.compile()[0])
          return statement
        })
      const reading = body(Effect.provideService(notes.read('n'), Statement.CurrentTransformer, dropping))
      const exit = yield* Effect.exit(Effect.provideService(runtime.transaction(reading), Statement.CurrentTransformer, listening))
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true)
      expect(asked.filter((text) => text.includes('effecttea_launch'))).toEqual([])
    })))

  test('a transaction of the runtime with such a reading fails with Unavailable, and one that dies by itself tells its defect', async () => {
    for (const name of ['read', 'inspect of a row that its schema refuses']) {
      const [migration, reading] = readings[name]!
      const newer = await later(migration)
      await runLogged(Effect.gen(function*() {
        const runtime = yield* launch()
        const counts = yield* runtime.deploy(counter(() => Effect.never), { keep })
        yield* counts.create('c', { requestId: 'c' })
        yield* counts.send('c', { _tag: 'Go' }, { requestId: 'go' })
        yield* quiet
        yield* newer.createTables([])
        expect(yield* diesWith(runtime.transaction(Effect.die(new Error('its own'))))).toBe('its own')
        expect(logged.errors).toEqual([])
        expect(refused(yield* Effect.exit(runtime.transaction(runtime.transaction(reading(counts)))))).toBe(true)
        expect(logged.errors).toEqual(stopped)
      }))
    }
  })

  // Nothing of the process writes, and its waker read the timers again at each `retry`, for ever.
  test('its waker, which reads what has changed, stops the process', async () => {
    const newer = await later(renamed('entity_keys', 'due'))
    await runLogged(Effect.gen(function*() {
      const runtime = yield* launch({ sweep: 'none' })
      const desks = yield* Effect.provideService(runtime.deploy(desk, { keep }), World, { act: () => Effect.void })
      yield* desks.create('d', { requestId: 'c' })
      yield* desks.send('d', { _tag: 'AlarmSet', at: DateTime.makeUnsafe(10) }, { requestId: 'a' })
      yield* newer.createTables([])
      for (let at = 0; at < 5; at++) {
        yield* TestClock.adjust(50)
        yield* quiet
      }
      yield* runtime.settled
      expect(logged).toEqual({ errors: stopped, warnings: [] })
    }))
  })
})

/** Runs `body` on a pool of the server. */
const onServer = (name: string, body: Effect.Effect<unknown, unknown, SqlClient.SqlClient | Scope.Scope>) =>
  test.skipIf(server === undefined)(name, () => onHostClock(Effect.provide(body, Logger.layer([])), ['pg']), 20_000)

/** Runs `effect` with each statement that `holds` names held back until `until` ends. */
const holding = (holds: (text: string) => boolean, until: Effect.Effect<unknown>) => {
  const held: Statement.Transformer = (statement) => holds(statement.compile()[0]) ? Effect.as(until, statement) : Effect.succeed(statement)
  return Effect.provideService(Statement.CurrentTransformer, held)
}

/** Ends once `count` sessions of the database wait for a lock. */
const waiting = (count: number) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const asked = sql<{ count: number }>`
      SELECT count(DISTINCT pid)::int AS count FROM pg_locks JOIN pg_stat_activity USING (pid) WHERE NOT granted AND datname = current_database()`
    while ((yield* asked)[0]!.count < count) yield* Effect.sleep(5)
  })

const alone = (text: string) => text.includes('pg_advisory_xact_lock(hashtextextended')

describe('a release beside another on a pool', () => {
  // The write has read the number, and has not reached the table that the migration changes.
  onServer('a migration of the tables waits for the writes under way, and none follows it', Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const go = yield* Deferred.make<void>()
    const begun = yield* Deferred.make<void>()
    const notes = yield* (yield* launch()).deploy(note, { keep })
    const write = yield* Effect.forkChild(notes.create('n', { requestId: 'c' }).pipe(
      holding((text) => text.includes('INSERT INTO effecttea_projections'), Effect.andThen(Deferred.succeed(begun, undefined), Deferred.await(go))),
    ))
    yield* Deferred.await(begun)
    const migration = yield* Effect.forkChild(marked.createTables([]))
    yield* Effect.raceFirst(Fiber.await(migration), waiting(1))
    yield* Deferred.succeed(go, undefined)
    expect(yield* Fiber.join(write)).toEqual({ _tag: 'Created' })
    yield* Fiber.join(migration)
    expect(yield* sql`SELECT id, late::int FROM effecttea_projections`).toEqual([{ id: 'n', late: 1 }])
  }))

  // The migration holds the list, and asks for the lock of the launch once the other waits for the list.
  const others: Readonly<Record<string, Effect.Effect<unknown, never, SqlClient.SqlClient>>> = {
    'a launch': Effect.scoped(launch()),
    'a createTables that makes an index': createTables([indexed]),
  }
  for (const [name, other] of Object.entries(others)) {
    onServer(`${name} of the older release and a migration of the tables close no ring`, Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* createTables([])
      const [looked, listed, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const beside = before(sql, 2, Effect.andThen(Deferred.succeed(looked, undefined), Deferred.await(listed)))
      const dies = yield* Effect.forkChild(diesWith(Effect.provideService(other, SqlClient.SqlClient, beside)))
      yield* Deferred.await(looked)
      const migration = yield* Effect.forkChild(Effect.exit(marked.createTables([])).pipe(
        holding(alone, Effect.andThen(Deferred.succeed(listed, undefined), Deferred.await(go))),
      ))
      yield* waiting(1)
      yield* Deferred.succeed(go, undefined)
      expect(yield* Fiber.join(migration)).toEqual(Exit.void)
      expect(yield* Fiber.join(dies)).toBe(newerSays)
    }))
  }

  // The migration has the lock of the launch, and waits for the table that the call wrote.
  onServer('a transaction that ends while a migration waits for its tables fails with Unavailable, and the migration ends', Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE beside (name TEXT)`
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    const [joined, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const open = yield* Effect.forkChild(Effect.exit(runtime.transaction(Effect.gen(function*() {
      yield* sql`INSERT INTO beside VALUES ('one')`
      yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' })
      yield* Deferred.succeed(joined, undefined)
      yield* Deferred.await(go)
    }))))
    yield* Deferred.await(joined)
    const migration = yield* Effect.forkChild(Effect.exit(marked.createTables([])))
    yield* waiting(1)
    yield* Deferred.succeed(go, undefined)
    const exit = yield* Fiber.join(open)
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(Unavailable)
    expect(yield* Fiber.join(migration)).toEqual(Exit.void)
    expect(yield* sql`SELECT name FROM beside`).toEqual([])
    expect((yield* notes.read('n'))?.projection).toBe('a')
  }))

  // The call has read the number, and shares no lock. The migration commits before it reads the keys of its entity.
  onServer('a call that joined a transaction, and that a migration passed as it read its entity, fails with Unavailable', Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const newer = yield* Effect.promise(() => later('ALTER TABLE effecttea_entity_keys RENAME COLUMN work TO renamed'))
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    // Another caller, within no transaction. The call reads the keys once, and the migration names them too.
    const migrating = Effect.promise(() => Effect.runPromise(on(sql, newer.createTables([]))))
    const call = notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 's' }).pipe(
      holding((text) => text.includes('FROM effecttea_entity_keys'), migrating),
    )
    expect(refused(yield* Effect.exit(runtime.transaction(call)))).toBe(true)
    expect((yield* sql`SELECT projection FROM effecttea_projections`)).toEqual([{ projection: '"a"' }])
  }))

  // The key is written out, since a release that took another would write beside a launch of this one.
  onServer('a write waits for whoever holds the lock of the launch, by the key that 0.1.0 gives it', Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const notes = yield* (yield* launch()).deploy(note, { keep })
    const write = yield* sql.withTransaction(Effect.gen(function*() {
      yield* sql`SELECT pg_advisory_xact_lock(hashtextextended('effecttea_launch', 'effecttea_launch'::regclass::oid::bigint))`
      // Run by itself, it is another caller, within no transaction.
      const beside = yield* Effect.sync(() => Effect.runFork(notes.create('n', { requestId: 'c' })))
      yield* Effect.raceFirst(Fiber.await(beside), waiting(1))
      expect(beside.pollUnsafe()).toBeUndefined()
      return beside
    }))
    expect(yield* Fiber.join(write)).toEqual({ _tag: 'Created' })
  }))

  // `pg_dump` holds each table for as long as it reads, and a launch that asked to lock the list would wait for it, with
  // every launch after it.
  onServer('a launch on the tables of an older release dies at once beside a reader of the database, as pg_dump, and holds up no older launch', Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* createTables([])
    const [held, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const dump = yield* Effect.forkChild(sql.withTransaction(Effect.gen(function*() {
      yield* sql`LOCK TABLE effecttea_migrations IN ACCESS SHARE MODE`
      yield* Deferred.succeed(held, undefined)
      yield* Deferred.await(go)
    })))
    yield* Deferred.await(held)
    expect(yield* Effect.timeout(diesWith(Effect.scoped(marked.launch())), 3_000)).toBe(olderSays)
    yield* Effect.timeout(Effect.scoped(launch()), 3_000)
    yield* Deferred.succeed(go, undefined)
    yield* Fiber.join(dump)
  }))

  // An application locks its rows by their numbers, and the id of a table is such a number.
  onServer('an advisory lock that an application takes by the id of a table holds up no write and no launch', Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch()
    const notes = yield* runtime.deploy(note, { keep })
    yield* sql.withTransaction(Effect.gen(function*() {
      yield* sql`SELECT pg_advisory_xact_lock(oid::bigint) FROM pg_class WHERE relname LIKE 'effecttea_%'`
      // Run by itself, it is another caller, within no transaction.
      const others = Effect.andThen(notes.create('n', { requestId: 'c' }), on(sql, Effect.scoped(launch())))
      const beside = yield* Effect.sync(() => Effect.runFork(others))
      expect(Exit.isSuccess(yield* Effect.timeout(Fiber.await(beside), 3_000))).toBe(true)
    }))
  }))
})

// Each schema has the tables of an application of its own.
test.skipIf(server === undefined)('two applications in two schemas of one database hold up neither an entity nor a launch of each other', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const url = yield* database(server!)
    const under = (schema: string) =>
      Effect.gen(function*() {
        const located = new URL(url)
        located.searchParams.set('options', `-c search_path=${schema}`)
        const made = yield* Layer.build(pool(url))
        yield* Context.get(made, SqlClient.SqlClient).unsafe(`CREATE SCHEMA ${schema}`)
        return Context.get(yield* Layer.build(pool(located.toString())), SqlClient.SqlClient)
      })
    const [one, two] = [yield* under('one'), yield* under('two')]
    const first = yield* on(one, launch())
    // One role writes both schemas, so a launch would not make the tables of the second.
    yield* on(two, createTables([]))
    const second = yield* on(two, launch())
    const [mine, theirs] = [yield* first.deploy(note, { keep }), yield* second.deploy(note, { keep })]
    const [held, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    // The write holds its entity and shares the lock of its launch.
    const write = yield* Effect.forkChild(mine.create('n', { requestId: 'c' }).pipe(
      holding((text) => text.includes('INSERT INTO effecttea_projections'), Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(go))),
    ))
    yield* Deferred.await(held)
    expect(yield* Effect.timeout(theirs.create('n', { requestId: 'c' }), 3_000)).toEqual({ _tag: 'Created' })
    yield* Effect.timeout(on(two, Effect.scoped(launch())), 3_000)
    yield* Deferred.succeed(go, undefined)
    expect(yield* Fiber.join(write)).toEqual({ _tag: 'Created' })
  })).pipe(Effect.provide(Logger.layer([])))), 20_000)

// A client of SQLite waits for the writer with its whole process, so a question that took the writer would stop it all.
test('a reading that dies beside a client that holds the writer of SQLite waits for nothing', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'effecttea-dies-'))
  const opened = Effect.map(Layer.build(SqliteClient.layer({ filename: join(folder, 'one.db'), busyTimeout: 1_000 })), (made) =>
    Context.get(made, SqlClient.SqlClient))
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const [one, other] = [yield* opened, yield* opened]
    const notes = yield* (yield* on(one, launch())).deploy(note, { keep })
    yield* notes.create('n', { requestId: 'c' })
    yield* one`UPDATE effecttea_projections SET projection = 'no JSON'`
    const [exit, took] = yield* Effect.provideService(
      other.withTransaction(Effect.suspend(() => {
        const begun = performance.now()
        return Effect.map(Effect.exit(notes.read('n')), (exit) => [exit, performance.now() - begun] as const)
      })),
      SqlClient.BeginTransaction,
      'BEGIN IMMEDIATE',
    )
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true)
    expect(took).toBeLessThan(900)
  })).pipe(Effect.provide(Logger.layer([])))).finally(() => rmSync(folder, { recursive: true }))
})
