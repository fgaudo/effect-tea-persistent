/**
 * What only a server of PostgreSQL runs: many connections, each a session of its own, where PGlite runs one
 * statement at a time on one session. Each test makes a new database on the server `POSTGRES_URL`
 * names, and opens pools of connections to it, as the runtimes of several processes would. Without a server the
 * tests are skipped: `bun run test:postgres` runs them where one is given, and so does the CI on Linux.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { Migrator, SqlClient, SqlError, Statement } from 'effect/sql'
import { check } from './check.ts'
import * as Machine from './machine.ts'
import { index, InvariantDefect, noWork, operation, type Program } from './program.ts'
import { type Handle, launch } from './runtime.ts'
import { batch, createTables, migrate, storage, type Writer } from './storage.ts'
import { database, pool, server } from './storage.test_databases.ts'
import { writable } from './storage.test_writes.ts'

type T = {
  state: Readonly<{ last: string }>
  flags: null
  inbound: string
  internal: string
  operation: Readonly<{ _tag: 'Ask' }>
  key: 'ask'
  parameter: {}
  rejection: never
  sender: null
  projection: string
  index: { rank: number | null }
  services: never
}

/**
 * A receiver whose index is its rank. The storage's tests give it by hand, and a step of the runtime ranks an entity by
 * its projection.
 */
const ranked: Program<T> = {
  name: 'Ranked',
  keys: { ask: null },
  schemas: {
    state: Schema.Struct({ last: Schema.String }),
    flags: Schema.Null,
    inbound: Schema.String,
    internal: Schema.String,
    operation: Schema.TaggedStruct('Ask', {}),
    rejection: Schema.Never,
    sender: Schema.Null,
    projection: Schema.String,
  },
  init: () => ({ last: 'null' }),
  update: (message) => () => ({ last: message }),
  work: () => noWork,
  operations: { Ask: operation(() => Effect.succeed('asked')) },
  project: ({ last }) => last,
  indexes: { rank: index.number((projection) => JSON.parse(projection) as number | null) },
}

/** What an event that writes nothing but `rows` gives the storage. */
const written = (rows: Partial<Machine.Written>): Machine.Written => ({
  created: false,
  entity: null,
  suspension: null,
  keys: [],
  gone: [],
  incarnations: 0,
  handled: 0,
  queued: [],
  replies: [],
  ended: [],
  waits: [],
  woken: false,
  shown: null,
  published: null,
  ...rows,
})

const creation = { _tag: 'Caller', id: 'creation' } as const

/** The first rows of an entity of rank `rank`, as a creation writes them. */
const created = (rank: number | null = 1): Machine.Written =>
  written({
    created: true,
    entity: { state: { last: 'start' }, creation },
    shown: { projection: JSON.stringify(rank), indexes: { rank } },
  })

/** A step that handled `message`, which changed the projection, so that it is written in the outbox. */
const handled = (message: string): Machine.Written =>
  written({
    entity: { state: { last: message }, creation },
    shown: { projection: '1', indexes: { rank: 1 } },
    published: { kind: 'Inbound', message, projection: '1' },
  })

/** A limit no reading of these tests reaches. */
const all = 1_000

/**
 * Runs `body` on a new database of the server, given by its URL, with a client of the database's own: its pool. The
 * test is skipped without a server.
 */
const onServer = (
  name: string,
  body: (url: string, sql: SqlClient.SqlClient) => Effect.Effect<unknown, unknown, Scope.Scope>,
  // `fails` marks the test of an open bug, which passes while the bug holds.
  now: 'passes' | 'fails' = 'passes',
) =>
  (server === undefined ? test.skip : now === 'fails' ? test.failing : test)(name, () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const url = yield* database(server ?? '')
      return yield* body(url, yield* connect(url))
    })).pipe(Effect.orDie)), 60_000)

/** A pool of its own to the database at `url`, as another process opens one, for the scope. */
const connect = (url: string, options: Parameters<typeof pool>[1] = {}) =>
  Effect.map(Layer.build(pool(url, options)), (context) => Context.get(context, SqlClient.SqlClient))

const on = (sql: SqlClient.SqlClient) => <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provideService(effect, SqlClient.SqlClient, sql)

/** Waits until `count` sessions of the database wait for a lock another holds. */
const waitingOnLocks = (sql: SqlClient.SqlClient, count: number) =>
  Effect.gen(function*() {
    for (;;) {
      const [waiting] = yield* sql<{ count: number }>`
        SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
      `
      if ((waiting?.count ?? 0) >= count) return
      yield* Effect.sleep('10 millis')
    }
  })

/** The URL of `url` as the role `role`, whose password is its name. */
const as = (url: string, role: string) => {
  const located = new URL(url)
  located.username = role
  located.password = role
  return located.toString()
}

let roles = 0

/**
 * A role that logs in, whose `search_path` is a schema of its own, set by `ALTER ROLE`, as a launcher sets the role of
 * the runtime's for Cluster. Dropped with what it owns when the scope closes.
 */
const roleWithSchema = (sql: SqlClient.SqlClient) =>
  Effect.acquireRelease(
    Effect.gen(function*() {
      const role = `effecttea_role_${process.pid}_${roles++}`
      yield* sql.unsafe(`CREATE ROLE ${role} LOGIN PASSWORD '${role}'`)
      yield* sql.unsafe(`CREATE SCHEMA ${role} AUTHORIZATION ${role}`)
      yield* sql.unsafe(`ALTER ROLE ${role} SET search_path = ${role}`)
      return role
    }),
    (role) => Effect.ignore(Effect.andThen(sql.unsafe(`DROP OWNED BY ${role}`), sql.unsafe(`DROP ROLE ${role}`))),
  )

const reasonOf = (exit: Exit.Exit<unknown, unknown>) => {
  const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
  return cause instanceof InvariantDefect ? cause.reason : null
}

const sqlReasonOf = (exit: Exit.Exit<unknown, unknown>) => {
  const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
  return SqlError.isSqlError(cause) ? cause.reason._tag : null
}

describe('the level of a step’s transaction', () => {
  // A step's first statement waits for the lock of its entity, which another step holds. At a level above
  // `READ COMMITTED` the step reads the snapshot taken as it began to wait, and its update of the entity's row, which
  // the other step wrote and committed meanwhile, fails. Only a server runs two transactions at once.
  onServer('a step that waits for its entity commits under a database whose default level is serializable', (url, sql) =>
    Effect.gen(function*() {
      yield* on(sql)(createTables([]))
      const [{ name } = { name: '' }] = yield* sql<{ name: string }>`SELECT current_database() AS name`
      yield* sql.unsafe(`ALTER DATABASE ${name} SET default_transaction_isolation TO 'serializable'`)
      // Each connection of a new pool takes the database's default.
      const serializable = yield* connect(url)
      const [level] = yield* serializable<{ level: string }>`SELECT current_setting('transaction_isolation') AS level`
      expect(level?.level).toBe('serializable')
      const store = writable(ranked, serializable)
      for (const id of ['a', 'b']) yield* store.write(id, created(), 0)
      /** Runs `waiting` while a step of `id` holds its lock, and ends that step once `waiting` waits. */
      const race = <E>(id: string, waiting: Effect.Effect<unknown, E>) =>
        Effect.gen(function*() {
          const locked = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          const first = yield* Effect.forkChild(store.writing(null, id, (to) =>
            Effect.gen(function*() {
              yield* to.write(id, handled('one'), 0)
              yield* Deferred.succeed(locked, undefined)
              yield* Deferred.await(release)
            })))
          yield* Deferred.await(locked)
          const second = yield* Effect.forkChild(Effect.exit(waiting))
          yield* waitingOnLocks(serializable, 1)
          yield* Deferred.succeed(release, undefined)
          yield* Fiber.join(first)
          return yield* Fiber.join(second)
        })
      // A transaction begun at the role's default fails as it writes the row the first step committed.
      const failed = yield* race('a', serializable.withTransaction(Effect.andThen(
        serializable`SELECT pg_advisory_xact_lock('effecttea_launch'::regclass::oid::int # hashtext('Ranked'), hashtext('a'))`,
        serializable`UPDATE effecttea_entities SET steps = steps + 1 WHERE name = 'Ranked' AND id = 'a'`,
      )))
      expect(sqlReasonOf(failed)).toBe('SerializationError')
      expect((yield* store.load('a'))?.state).toEqual({ last: 'one' })
      // The runtime's begins at `READ COMMITTED`, where each statement after the lock reads what the first committed.
      const committed = yield* race('b', store.writing(null, 'b', (to) => to.write('b', handled('two'), 0)))
      expect(Exit.isSuccess(committed)).toBe(true)
      expect((yield* store.load('b'))?.state).toEqual({ last: 'two' })
    }))
})

describe('a step that meets a deadlock', () => {
  // The step takes its entity's row, then waits for its projection's, which a third transaction holds. Another
  // transaction holds the key of the step's row of the outbox and waits for the entity's row. The step then closes
  // the cycle as it writes its row of the outbox, and PostgreSQL ends the transaction that closes it once its own
  // `deadlock_timeout` has passed. The other transaction is undone, so that it writes nothing either.
  onServer('a step whose transaction is ended by a deadlock dies with DeadlockError, and writes nothing', (url, sql) =>
    Effect.gen(function*() {
      yield* on(sql)(createTables([]))
      const store = writable(ranked, sql, true)
      yield* store.write('a', created(), 0)
      yield* store.write('b', created(), 0)
      yield* store.write('a', handled('zero'), 0)
      const other = yield* connect(url)
      const gate = yield* Deferred.make<void>()
      const gated = yield* Deferred.make<void>()
      const holding = yield* Effect.forkChild(other.withTransaction(Effect.gen(function*() {
        yield* other`SELECT 1 FROM effecttea_projections WHERE name = 'Ranked' AND id = 'b' FOR UPDATE`
        yield* Deferred.succeed(gated, undefined)
        yield* Deferred.await(gate)
      })))
      yield* Deferred.await(gated)
      const step = yield* Effect.forkChild(Effect.exit(store.writing(null, 'b', (to) =>
        Effect.andThen(Effect.orDie(sql`SET LOCAL deadlock_timeout = '100ms'`), to.write('b', handled('one'), 0)))))
      yield* waitingOnLocks(sql, 1)
      const keyHeld = yield* Deferred.make<void>()
      const blocker = yield* Effect.forkChild(Effect.exit(other.withTransaction(Effect.gen(function*() {
        yield* other`SET LOCAL deadlock_timeout = '10s'`
        // The step's row of the outbox is the second write of 'b', after its creation.
        yield* other`
          INSERT INTO effecttea_outbox (name, id, step, kind, version, written_at, message, projection)
          VALUES ('Ranked', 'b', 2, 'Inbound', 1, 0, '"held"', '1')
        `
        yield* Deferred.succeed(keyHeld, undefined)
        yield* other`SELECT 1 FROM effecttea_entities WHERE name = 'Ranked' AND id = 'b' FOR UPDATE`
        return yield* Effect.fail('undone' as const)
      }))))
      yield* Deferred.await(keyHeld)
      yield* waitingOnLocks(sql, 2)
      yield* Deferred.succeed(gate, undefined)
      yield* Fiber.join(holding)
      const exit = yield* Fiber.join(step)
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true)
      expect(sqlReasonOf(exit)).toBe('DeadlockError')
      yield* Fiber.join(blocker)
      expect((yield* store.load('b'))?.state).toEqual({ last: 'start' })
      const rows = yield* sql<{ id: string; step: number }>`SELECT id, step FROM effecttea_outbox ORDER BY id, step`
      expect(rows.map(({ id, step }) => [id, Number(step)])).toEqual([['a', 2]])
    }))
})

describe('a page of the read model', () => {
  /**
   * Reads the page of the ranks past `a`, in `begin`, while another connection moves `b` from rank 1 to rank 2 and
   * commits between the page's first statement and its second.
   */
  const pageWhileMoved = (
    url: string,
    sql: SqlClient.SqlClient,
    begin: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E | SqlError.SqlError>,
  ) =>
    Effect.gen(function*() {
      const store = writable(ranked, sql)
      yield* store.indexed
      yield* store.write('a', created(1), 0)
      yield* store.write('b', created(1), 0)
      const other = yield* connect(url)
      let selects = 0
      const moving: Statement.Transformer = (statement) =>
        Effect.gen(function*() {
          const [text] = statement.compile()
          if (text.trimStart().startsWith('SELECT') && ++selects === 2) {
            yield* other`UPDATE effecttea_projections SET indexes = '{"rank":{"number":2}}' WHERE name = 'Ranked' AND id = 'b'`.pipe(
              Effect.provideService(Statement.CurrentTransformer, undefined),
              Effect.orDie,
            )
          }
          return statement
        })
      const page = yield* begin(store.query({ limit: all, order: { index: 'rank' }, after: { id: 'a', indexes: { rank: 1 } } }))
        .pipe(Effect.provideService(Statement.CurrentTransformer, moving))
      expect(selects).toBeGreaterThan(1)
      return page.map(({ id }) => id)
    })

  onServer('a page read in its own transaction gives a row once though a step moves it between its parts', (url, sql) =>
    Effect.gen(function*() {
      yield* on(sql)(createTables([]))
      expect(yield* pageWhileMoved(url, sql, (effect) => effect)).toEqual(['b'])
    }))

  // Inside a transaction the caller left open, the page reads at the caller's level.
  onServer('a page read in a caller’s transaction gives a row twice at READ COMMITTED, and once at REPEATABLE READ', (url, sql) =>
    Effect.gen(function*() {
      yield* on(sql)(createTables([]))
      expect(yield* pageWhileMoved(url, sql, (effect) => sql.withTransaction(effect))).toEqual(['b', 'b'])
    }))

  onServer('a page read in a caller’s transaction at REPEATABLE READ gives a row once', (url, sql) =>
    Effect.gen(function*() {
      yield* on(sql)(createTables([]))
      const repeatable = <A, E>(effect: Effect.Effect<A, E>) =>
        sql.withTransaction(effect).pipe(
          Effect.provideService(SqlClient.BeginTransaction, 'BEGIN ISOLATION LEVEL REPEATABLE READ'),
        )
      expect(yield* pageWhileMoved(url, sql, repeatable)).toEqual(['b'])
    }))
})

// A step commits between two statements of a reading, at each place in turn. The step suspends the entity, or takes it out
// of its suspension, and so writes every table that the reading reads.
describe('a reading of several statements beside a step', () => {
  const asking: Program<T> = {
    ...ranked,
    work: ({ last }) => (last === 'asking' ? { ask: { _tag: 'Ask' } } : noWork),
    project: () => '1',
  }
  const ask = {
    key: { name: 'ask' },
    incarnation: 1,
    work: { _tag: 'Operation', operation: { _tag: 'Ask' } },
    delivery: 'Idempotent',
    due: null,
  } as const
  const asks = { entity: { state: { last: 'asking' }, creation }, keys: [ask], incarnations: 1 } as const
  /** The step that suspends `r`, with a message in its mailbox and the wait of `s`, and the step of its resumption. */
  const suspends = written({
    entity: { state: { last: 'idle' }, creation },
    incarnations: 1,
    gone: [ask.key],
    queued: [{ message: 'one', key: ask.key, incarnation: 1 }],
    suspension: { on: { _tag: 'Message' }, cause: 'broken' },
    waits: [{ asked: { name: 'Ranked', id: 's', key: ask.key, incarnation: 1 }, name: 'want' }],
  })
  const resumes = written({ ...asks, handled: 1, woken: true })

  const readings: Readonly<Record<string, (sql: SqlClient.SqlClient) => Effect.Effect<unknown>>> = {
    inspect: (sql) => writable(asking, sql).inspect('r'),
    suspended: (sql) => writable(asking, sql).suspended,
    check: (sql) => on(sql)(check(asking, { limit: all })),
  }

  for (const [name, reading] of Object.entries(readings)) {
    onServer(`${name} reads a step that commits between two of its statements whole, or not at all`, (url, sql) =>
      Effect.gen(function*() {
        yield* on(sql)(createTables([]))
        const other = writable(asking, yield* connect(url))
        yield* other.write('r', { ...created(), ...asks }, 0)
        yield* other.write('s', { ...created(), ...asks }, 0)
        /** What the reading gives, as text, with `step` committed before its statement `at`, and how many it runs. */
        const read = (at: number, step: Machine.Written) =>
          Effect.gen(function*() {
            let selects = 0
            const stepping: Statement.Transformer = (statement) =>
              statement.compile()[0].trimStart().startsWith('SELECT') && ++selects === at
                ? Effect.as(Effect.provideService(other.write('r', step, 0), Statement.CurrentTransformer, undefined), statement)
                : Effect.succeed(statement)
            const given = yield* Effect.provideService(reading(sql), Statement.CurrentTransformer, stepping)
            return { given: JSON.stringify(given), selects }
          })
        const alone = Effect.map(read(0, resumes), ({ given }) => given)
        const { given: resumed, selects } = yield* read(0, resumes)
        yield* other.write('r', suspends, 0)
        const suspended = yield* alone
        expect(suspended).not.toBe(resumed)
        expect(selects).toBeGreaterThan(1)
        const wholes = [resumed, suspended]
        for (let at = 1; at <= selects; at++) {
          for (const [step, after] of [[resumes, resumed], [suspends, suspended]] as const) {
            expect(wholes).toContain((yield* read(at, step)).given)
            // The step has committed, whatever the reading beside it gave.
            expect(yield* alone).toBe(after)
          }
        }
      }))
  }
})

// The host of a process that vanished sends nothing, and the server keeps its session until it learns of it.
describe('a step whose session hangs in its transaction', () => {
  /** Runs `body` beside a step of `a` that hangs, given a runtime launched before, on a role whose idle transactions end so. */
  const beside = (
    timeout: string,
    body: (url: string, sql: SqlClient.SqlClient, older: Handle<T>) => Effect.Effect<unknown, unknown, Scope.Scope>,
  ) =>
  (url: string, sql: SqlClient.SqlClient) =>
    Effect.gen(function*() {
      const role = yield* roleWithSchema(sql)
      yield* sql.unsafe(`ALTER ROLE ${role} SET idle_in_transaction_session_timeout = '${timeout}'`)
      const older = yield* (yield* on(yield* connect(as(url, role)))(launch())).deploy(ranked, { keep: 'forever' })
      const hung = yield* connect(as(url, role))
      const held = yield* Deferred.make<void>()
      yield* Effect.forkScoped(Effect.exit(storage(ranked, hung).writing(null, 'a', () =>
        Effect.andThen(Deferred.succeed(held, undefined), Effect.never))))
      yield* Deferred.await(held)
      yield* body(as(url, role), sql, older)
    })

  onServer('holds up a launch, which warns of it, and neither the older server nor the launch once it ends', beside('0', (url, sql, older) =>
    Effect.gen(function*() {
      const logged: Array<string> = []
      const logger = Logger.make(({ message }) => void logged.push(String(message)))
      const launching = yield* Effect.forkScoped(
        Effect.scoped(on(yield* connect(url))(launch())).pipe(Effect.provide(Logger.layer([logger]))),
      )
      yield* waitingOnLocks(sql, 1)
      // The first of the two waits behind the launch until it gives up its first wait.
      for (const id of ['b', 'c']) {
        expect(yield* Effect.timeout(older.create(id, { requestId: 'c', sender: null }), '4 seconds')).toEqual({ _tag: 'Created' })
      }
      expect(launching.pollUnsafe()).toBeUndefined()
      expect(logged.length).toBeGreaterThan(0)
      for (const line of logged) expect(line).toContain('the launch waits for a transaction of the runtime that is still open')
      yield* sql`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
        WHERE datname = current_database() AND state = 'idle in transaction'`
      yield* Effect.timeout(Fiber.join(launching), '20 seconds')
    })))

  onServer('holds up neither a launch nor its entity once idle_in_transaction_session_timeout ends it', beside('500ms', (url) =>
    Effect.gen(function*() {
      const runtime = yield* Effect.timeout(on(yield* connect(url))(launch()), '20 seconds')
      const handle = yield* runtime.deploy(ranked, { keep: 'forever' })
      expect(yield* handle.create('a', { requestId: 'c', sender: null })).toEqual({ _tag: 'Created' })
    })))

  // Bug 255. The server ends the wait of the launch by a limit of its role, and not by the one that the launch sets. A server
  // before PostgreSQL 17 has no `transaction_timeout`.
  for (const limit of ['statement_timeout', 'transaction_timeout']) {
    onServer(`holds up a launch whose role has a ${limit} shorter than its wait, and does not end it`, beside('3s', (url, sql) =>
      Effect.gen(function*() {
        yield* sql.unsafe(`ALTER ROLE ${new URL(url).username} SET ${limit} = '500ms'`)
        const exit = yield* Effect.exit(Effect.timeout(Effect.scoped(on(yield* connect(url))(launch())), '20 seconds'))
        expect(Exit.isSuccess(exit)).toBe(true)
      })), 'fails')
  }
})

describe('a role whose search_path is set by ALTER ROLE', () => {
  onServer('every connection of the pool finds the tables of the runtime in the role’s schema', (url, sql) =>
    Effect.gen(function*() {
      const role = yield* roleWithSchema(sql)
      const connections = 4
      const roleUrl = as(url, role)
      const owned = yield* connect(roleUrl, { maxConnections: connections })
      yield* on(owned)(createTables([]))
      const schemas = yield* sql<{ schema: string; tables: number }>`
        SELECT nspname AS schema, count(*)::int AS tables FROM pg_class JOIN pg_namespace ON pg_namespace.oid = relnamespace
        WHERE relkind = 'r' AND starts_with(relname, 'effecttea_')
        GROUP BY nspname
      `
      expect(schemas.map(({ schema }) => schema)).toEqual([role])
      // Each of the pool's connections is held at once, so that each is read apart.
      const all = yield* Deferred.make<void>()
      let entered = 0
      const seen = yield* Effect.forEach(
        Array.from({ length: connections }, (_, index) => index),
        () =>
          owned.withTransaction(Effect.gen(function*() {
            const [row] = yield* owned<{ pid: number; schema: string; runtime: string | null }>`
              SELECT pg_backend_pid() AS pid, current_schema() AS schema,
                to_regclass('effecttea_entities')::text AS runtime
            `
            if (++entered === connections) yield* Deferred.succeed(all, undefined)
            yield* Deferred.await(all)
            return row
          })),
        { concurrency: 'unbounded' },
      )
      expect(new Set(seen.map((row) => row?.pid)).size).toBe(connections)
      expect(seen.map((row) => [row?.schema, row?.runtime])).toEqual(
        Array.from({ length: connections }, () => [role, 'effecttea_entities']),
      )
      // A runtime launched on the role writes through every connection of the pool.
      yield* Effect.scoped(Effect.gen(function*() {
        const runtime = yield* on(owned)(launch({}))
        const handle = yield* runtime.deploy(ranked, { keep: 'forever' })
        yield* Effect.forEach(
          ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
          (id) => handle.create(id, { requestId: `create-${id}`, sender: null }),
          { concurrency: 'unbounded' },
        )
        expect(yield* handle.query({ limit: 100 })).toHaveLength(8)
      }))
    }))
})

describe('a role under the default search_path', () => {
  // Under `"$user", public`, a schema of the role's name made after the tables moves `current_schema()` of every
  // connection of the pool, those already open included. Bug 41 of the roadmap: the launch made empty tables there.
  onServer('a schema of the role’s name made after the tables makes the launch die on every connection of the pool', (url, sql) =>
    Effect.gen(function*() {
      const role = `effecttea_role_${process.pid}_${roles++}`
      yield* Effect.acquireRelease(
        Effect.andThen(
          sql.unsafe(`CREATE ROLE ${role} LOGIN PASSWORD '${role}'`),
          sql.unsafe(`GRANT CREATE ON SCHEMA public TO ${role}`),
        ),
        () => Effect.ignore(Effect.andThen(sql.unsafe(`DROP OWNED BY ${role}`), sql.unsafe(`DROP ROLE ${role}`))),
      )
      const connections = 4
      const owned = yield* connect(as(url, role), { maxConnections: connections })
      yield* Effect.scoped(Effect.gen(function*() {
        const runtime = yield* on(owned)(launch({}))
        const handle = yield* runtime.deploy(ranked, { keep: 'forever' })
        yield* handle.create('a', { requestId: 'create-a', sender: null })
      }))
      yield* sql.unsafe(`CREATE SCHEMA ${role} AUTHORIZATION ${role}`)
      // Each of the pool's connections is held at once, so that each is read apart. `createTables` dies within a
      // transaction, so each runs `migrate`, which holds the check of a schema further on the `search_path`.
      const all = yield* Deferred.make<void>()
      let entered = 0
      const seen = yield* Effect.forEach(
        Array.from({ length: connections }, (_, index) => index),
        () =>
          owned.withTransaction(Effect.gen(function*() {
            const reason = reasonOf(yield* Effect.exit(on(owned)(migrate)))
            const [row] = yield* owned<{ pid: number }>`SELECT pg_backend_pid() AS pid`
            if (++entered === connections) yield* Deferred.succeed(all, undefined)
            yield* Deferred.await(all)
            return { pid: row?.pid, reason }
          })),
        { concurrency: 'unbounded' },
      )
      expect(new Set(seen.map((row) => row.pid)).size).toBe(connections)
      for (const { reason } of seen) {
        expect(reason).toContain(`the tables are in the schema 'public', and the search_path names '${role}' before it`)
      }
      const made = yield* sql<{ name: string }>`
        SELECT relname AS name FROM pg_class JOIN pg_namespace ON pg_namespace.oid = relnamespace WHERE nspname = ${role}
      `
      expect(made).toEqual([])
      expect(yield* sql`SELECT id FROM public.effecttea_entities`).toEqual([{ id: 'a' }])
    }))
})

describe('a call that waits for a step, within a transaction of a pool', () => {
  // Each transaction below holds a connection of the pool. A create within one commits its step on another
  // connection, and would wait for ever where the transactions hold every connection a step could take. So each is
  // refused, and once the transactions end a create is answered.
  onServer('creates within transactions that hold every connection of the pool are refused, and the runtime goes on', (url) =>
    Effect.gen(function*() {
      const transactions = 2
      const owned = yield* connect(url, { maxConnections: transactions + 1 })
      const runtime = yield* on(owned)(launch({}))
      const handle = yield* runtime.deploy(ranked, { keep: 'forever' })
      const all = yield* Deferred.make<void>()
      let entered = 0
      const exits = yield* Effect.forEach(
        Array.from({ length: transactions }, (_, index) => index),
        (index) =>
          Effect.exit(owned.withTransaction(Effect.gen(function*() {
            yield* owned`SELECT 1`
            if (++entered === transactions) yield* Deferred.succeed(all, undefined)
            yield* Deferred.await(all)
            return yield* handle.create(`held-${index}`, { requestId: `held-${index}`, sender: null })
          }))),
        { concurrency: 'unbounded' },
      )
      expect(exits.map(reasonOf)).toEqual(
        Array.from({ length: transactions }, () => `the call runs within a transaction of the client that the runtime's 'transaction' did not open`),
      )
      expect(yield* handle.create('free', { requestId: 'free', sender: null })).toEqual({ _tag: 'Created' })
      expect(yield* handle.query({ limit: 100 })).toHaveLength(1)
    }))

  onServer('creates within transactions of the runtime that hold every connection of the pool are applied', (url) =>
    Effect.gen(function*() {
      const transactions = 2
      const owned = yield* connect(url, { maxConnections: transactions })
      const runtime = yield* on(owned)(launch({}))
      const handle = yield* runtime.deploy(ranked, { keep: 'forever' })
      const all = yield* Deferred.make<void>()
      let entered = 0
      const answers = yield* Effect.forEach(
        Array.from({ length: transactions }, (_, index) => index),
        (index) =>
          runtime.transaction(Effect.gen(function*() {
            if (++entered === transactions) yield* Deferred.succeed(all, undefined)
            yield* Deferred.await(all)
            return yield* handle.create(`held-${index}`, { requestId: `held-${index}`, sender: null })
          })),
        { concurrency: 'unbounded' },
      )
      expect(answers).toEqual([{ _tag: 'Created' }, { _tag: 'Created' }])
      expect(yield* handle.query({ limit: 100 })).toHaveLength(2)
    }))

  // A transaction of another pool on the same database holds a connection the runtime's steps do not use, so a call
  // within it is answered.
  onServer('a create within a transaction of another pool on the same database is answered', (url) =>
    Effect.gen(function*() {
      const owned = yield* connect(url)
      const other = yield* connect(url)
      const runtime = yield* on(owned)(launch({}))
      const handle = yield* runtime.deploy(ranked, { keep: 'forever' })
      expect(yield* other.withTransaction(Effect.andThen(
        other`SELECT 1`,
        handle.create('other', { requestId: 'other', sender: null }),
      ))).toEqual({ _tag: 'Created' })
    }))
})

describe('the migrations of createTables', () => {
  // `createTables` dies within a transaction, so the test holds the lock of `effecttea_migrations`
  // itself, on a table `Migrator` made with no migration, and two runs of `createTables` wait on it.
  onServer('two runs that wait on the lock of effecttea_migrations make the tables once, and both succeed', (url, sql) =>
    Effect.gen(function*() {
      yield* on(sql)(Migrator.make({})({ loader: Migrator.fromRecord({}), table: 'effecttea_migrations' }))
      const runners = [yield* connect(url), yield* connect(url)]
      const locked = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const holder = yield* Effect.forkChild(sql.withTransaction(Effect.gen(function*() {
        yield* sql`LOCK TABLE effecttea_migrations IN ACCESS EXCLUSIVE MODE`
        yield* Deferred.succeed(locked, undefined)
        yield* Deferred.await(release)
      })))
      yield* Deferred.await(locked)
      const runs = yield* Effect.forEach(runners, (runner) => Effect.forkChild(Effect.exit(on(runner)(createTables([])))))
      yield* waitingOnLocks(sql, 2)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(holder)
      // A second run of the first migration would die on a table the first made already.
      for (const run of runs) expect(Exit.isSuccess(yield* Fiber.join(run))).toBe(true)
      expect(yield* sql`SELECT migration_id FROM effecttea_migrations`).toEqual([{ migration_id: 1 }])
    }))

  /** What each launch dies of, or null, all begun at once, each on a pool of its own to the URL given. */
  const launches = (urls: ReadonlyArray<string>, maxConnections?: number) =>
    Effect.forEach(
      urls,
      (url) =>
        Effect.gen(function*() {
          const sql = yield* connect(url, { maxConnections })
          const exit = yield* Effect.exit(Effect.scoped(on(sql)(launch())))
          return Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : null
        }),
      { concurrency: 'unbounded' },
    )
  const times = <A>(count: number, one: A) => Array.from({ length: count }, () => one)

  for (const connections of [1, 4]) {
    onServer(`ten launches at once on a new database make its tables once, on pools of ${connections}`, (url, sql) =>
      Effect.gen(function*() {
        expect(yield* launches(times(10, url), connections)).toEqual(times(10, null))
        expect(yield* sql`SELECT migration_id FROM effecttea_migrations`).toEqual([{ migration_id: 1 }])
      }))
  }

  onServer('ten launches at once make the tables where the database begins at SERIALIZABLE', (url, sql) =>
    Effect.gen(function*() {
      yield* sql.unsafe(`ALTER DATABASE ${new URL(url).pathname.slice(1)} SET default_transaction_isolation TO serializable`)
      expect(yield* launches(times(10, url))).toEqual(times(10, null))
    }))

  onServer('launches at once in two schemas make the tables of each', (url, sql) =>
    Effect.gen(function*() {
      const [one, two] = [as(url, yield* roleWithSchema(sql)), as(url, yield* roleWithSchema(sql))]
      expect(yield* launches([one, two, one, two])).toEqual(times(4, null))
    }))

  /** The URL of a new role that logs in and makes nothing, given the rows of every table the owner makes from then on. */
  const reader = (url: string, sql: SqlClient.SqlClient) =>
    Effect.gen(function*() {
      const role = `effecttea_role_${process.pid}_${roles++}`
      yield* Effect.acquireRelease(
        sql.unsafe(`CREATE ROLE ${role} LOGIN PASSWORD '${role}'`),
        () => Effect.ignore(Effect.andThen(sql.unsafe(`DROP OWNED BY ${role}`), sql.unsafe(`DROP ROLE ${role}`))),
      )
      yield* sql.unsafe(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`)
      return as(url, role)
    })

  for (const made of [false, true]) {
    const tables = made ? 'the owner made are served' : 'nobody made are told of createTables'
    onServer(`launches at once by a role that only reads and writes rows, on tables ${tables}`, (url, sql) =>
      Effect.gen(function*() {
        const limited = yield* reader(url, sql)
        if (made) yield* on(sql)(createTables([]))
        const told = yield* launches(times(5, limited))
        if (made) expect(told).toEqual(times(5, null))
        else for (const one of told) expect(one).toContain('the owner of the schema makes them with createTables')
      }))
  }

  // `Migrator` looks for its table again once the server refused to make it. The refusal was told before that look.
  onServer('a launch by a role that only reads and writes rows finds the tables the owner makes as it looks', (url, sql) =>
    Effect.gen(function*() {
      const limited = yield* connect(yield* reader(url, sql))
      let made = 0
      // The owner's `createTables` commits between the look of `Migrator` for its table and its attempt to make it.
      const beside: Statement.Transformer = (statement) =>
        Effect.gen(function*() {
          if (made === 0 && /CREATE TABLE "?effecttea_migrations/.test(statement.compile()[0])) {
            made++
            yield* on(sql)(createTables([])).pipe(Effect.provideService(Statement.CurrentTransformer, undefined))
          }
          return statement
        })
      const exit = yield* Effect.exit(Effect.scoped(on(limited)(launch())).pipe(
        Effect.provideService(Statement.CurrentTransformer, beside),
      ))
      expect(made).toBe(1)
      expect(Exit.isSuccess(exit) ? 'launched' : String(Cause.squash(exit.cause))).toBe('launched')
    }))

  // `pg_dump` takes `ACCESS SHARE` on every table and holds it until the dump ends. `Migrator` locks its table against
  // every reader before it looks for a migration to run, so the launch waited for the dump.
  onServer('a launch and a deploy on tables that are made do not wait for a reader of the database, as pg_dump', (url, sql) =>
    Effect.gen(function*() {
      yield* on(sql)(createTables([ranked]))
      const backup = yield* connect(url)
      const held = yield* Deferred.make<void>()
      const dump = yield* Effect.forkChild(backup.withTransaction(Effect.gen(function*() {
        const tables = yield* backup<{ name: string }>`
          SELECT relname AS name FROM pg_class WHERE relkind = 'r' AND starts_with(relname, 'effecttea_')
        `
        yield* backup.unsafe(`LOCK TABLE ${tables.map(({ name }) => name).join(', ')} IN ACCESS SHARE MODE`)
        yield* Deferred.succeed(held, undefined)
        yield* Effect.never
      })))
      yield* Deferred.await(held)
      const next = yield* connect(url)
      const deployed = Effect.flatMap(on(next)(launch()), (runtime) => runtime.deploy(ranked, { keep: 'forever' }))
      const beside = yield* Effect.raceFirst(
        Effect.as(Effect.scoped(deployed), 'deployed'),
        Effect.as(waitingOnLocks(sql, 1), 'waits'),
      )
      yield* Fiber.interrupt(dump)
      expect(beside).toBe('deployed')
    }))

  // Each found the index missing and began to make it, and the second died of its name in the catalogue.
  onServer('two runs at once with an index missing make it once, and both succeed', (url, sql) =>
    Effect.gen(function*() {
      yield* on(sql)(createTables([]))
      const both = yield* Deferred.make<void>()
      // The first run waits as it makes the index, until the second waits for a lock or makes the index too.
      const watching = yield* Effect.forkChild(waitingOnLocks(sql, 1))
      let making = 0
      const holding: Statement.Transformer = (statement) =>
        Effect.gen(function*() {
          if (!statement.compile()[0].startsWith('CREATE INDEX')) return statement
          if (++making === 2) yield* Deferred.succeed(both, undefined)
          else yield* Effect.raceFirst(Deferred.await(both), Fiber.await(watching))
          return statement
        })
      const runners = [yield* connect(url), yield* connect(url)]
      const runs = yield* Effect.forEach(runners, (runner) => Effect.exit(on(runner)(createTables([ranked]))), {
        concurrency: 'unbounded',
      }).pipe(Effect.provideService(Statement.CurrentTransformer, holding))
      expect(runs.map((run) => Exit.isSuccess(run) ? 'made' : String(Cause.squash(run.cause)))).toEqual(['made', 'made'])
      expect(making).toBe(1)
    }))

  // The history stands in `public` with a migration still to run, as at a release that adds one. The check of the
  // `search_path` and the migration run on one connection. On two, the check passed on the first, and the migration made
  // its tables in the schema that the second names before `public`.
  onServer('a launch makes no tables on a connection of the pool that names another schema first', (url, sql) =>
    Effect.gen(function*() {
      yield* on(sql)(Migrator.make({})({ loader: Migrator.fromRecord({}), table: 'effecttea_migrations' }))
      yield* sql`CREATE SCHEMA runtime`
      const mixed = yield* connect(url, { minConnections: 2, maxConnections: 2 })
      const both = yield* Deferred.make<void>()
      let held = 0
      const holding = (path: string) =>
        mixed.withTransaction(Effect.gen(function*() {
          yield* mixed.unsafe(`SET SESSION search_path TO ${path}`)
          if (++held === 2) yield* Deferred.succeed(both, undefined)
          yield* Deferred.await(both)
        }))
      yield* Effect.all([holding('public'), holding('runtime, public')], { concurrency: 'unbounded' })
      yield* Effect.forEach(times(20, on(mixed)(migrate)), Effect.exit, { concurrency: 'unbounded' })
      const made = sql`SELECT relname FROM pg_class JOIN pg_namespace ON pg_namespace.oid = relnamespace WHERE nspname = 'runtime'`
      expect(yield* made).toEqual([])
    }))
})

describe('a reply to work that ends while its receiver stores it', () => {
  const asker: Program<T> = { ...ranked, name: 'Asker' }
  const receiver: Program<T> = { ...ranked, name: 'Receiver' }
  const asked = { _tag: 'Operation', entity: { name: 'Asker', id: 'a' }, key: { name: 'ask' }, incarnation: 1, name: 'n' } as const
  const work = { _tag: 'Operation', operation: { _tag: 'Ask' } }
  // The receiver's step stores the reply where the asker's key holds, and the asker's step that ends the work
  // deletes the replies to it. Each statement reads the other's row only once it is committed, so the two steps run at
  // once on two connections, one of them held open while the other runs, and both commit with the row left. A sweep
  // that runs while the first is open waits for neither, and deletes nothing the work still holds. The sweep after
  // both commit deletes the row. Before that note no sweep did, so the row stayed for ever.
  const cases = [
    ['a reply', 'the receiver first'],
    ['a reply', 'the asker first'],
    ['an answer', 'the receiver first'],
    ['an answer', 'the asker first'],
  ] as const
  for (const [kept, first] of cases) {
    onServer(`${kept} kept while the work ends at once, ${first}, goes at the next sweep`, (url, sql) =>
      Effect.gen(function*() {
        yield* on(sql)(createTables([]))
        const other = yield* connect(url)
        yield* writable(asker, sql).write('a', {
          ...created(),
          keys: [{ key: { name: 'ask' }, incarnation: 1, work, delivery: 'Idempotent', due: null }],
        }, 0)
        yield* writable(receiver, sql).write('r', created(), 0)
        /** A step of `program` on `client`, whose transaction stays open after its write until `last` ends. */
        const stepOf = (program: Program<T>, id: string, write: (to: Writer<T>) => Effect.Effect<void>) =>
        (client: SqlClient.SqlClient, last: Effect.Effect<unknown> = Effect.void) =>
          storage(program, client).writing(null, id, (to) => Effect.andThen(write(to), last))
        const receiving = stepOf(receiver, 'r', (to) =>
          kept === 'a reply'
            ? to.write('r', written({
              replies: [{
                request: Machine.requestKey(asked),
                tag: 'Accepted',
                reason: null,
                asked: { name: 'Asker', id: 'a', key: { name: 'ask' }, incarnation: 1 },
                until: null,
              }],
            }), 0)
            : to.keepAnswer('r', 'Message', asked, { _tag: 'NotFound' }))
        const ending = stepOf(asker, 'a', (to) =>
          to.write('a', written({ gone: [{ name: 'ask' }], ended: [{ key: { name: 'ask' }, incarnation: 1 }] }), 0))
        const [opened, then] = first === 'the receiver first' ? [receiving, ending] : [ending, receiving]
        const stepped = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const opening = yield* Effect.forkChild(
          opened(sql, Effect.andThen(Deferred.succeed(stepped, undefined), Deferred.await(release))),
        )
        yield* Deferred.await(stepped)
        // The second step runs while the first is open: it commits, or waits for a lock the first holds.
        const second = yield* Effect.forkChild(then(other))
        yield* Effect.raceFirst(Fiber.await(second), waitingOnLocks(sql, 1))
        const sweeping = writable(receiver, yield* connect(url))
        expect(yield* sweeping.sweep(0).pipe(Effect.timeout('5 seconds'))).toBe(0)
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(opening)
        yield* Fiber.join(second)
        const table = kept === 'a reply' ? 'effecttea_replies' : 'effecttea_answers'
        const left = sql`SELECT request FROM ${sql(table)} WHERE name = 'Receiver'`
        expect(yield* left).toHaveLength(1)
        expect(yield* sweeping.sweep(0)).toBe(1)
        expect(yield* left).toEqual([])
      }))
  }
})

// The rows of a whole batch, the first by their time, are held by another transaction, as by the steps of their
// entities. A batch reads past them, so the row behind them is deleted at once, and they are at the next sweep.
onServer('a batch of the sweep deletes a reply though more than a batch before it are held by a step', (url, sql) =>
  Effect.gen(function*() {
    yield* on(sql)(createTables([]))
    const until = (id: string, time: number) =>
      ({ request: Machine.requestKey({ _tag: 'Caller', id }), tag: 'Accepted', reason: null, asked: null, until: time }) as const
    const held = Array.from({ length: batch + 1 }, (_, at) => until(`held ${at}`, 1))
    const store = writable(ranked, sql)
    yield* store.write('r', { ...created(), replies: [...held, until('behind', 2)] }, 0)
    const locked = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const step = yield* Effect.forkChild(sql.withTransaction(Effect.gen(function*() {
      expect(yield* sql`SELECT 1 FROM effecttea_replies WHERE until = 1 FOR UPDATE`).toHaveLength(held.length)
      yield* Deferred.succeed(locked, undefined)
      yield* Deferred.await(release)
    })))
    yield* Deferred.await(locked)
    const sweeping = writable(ranked, yield* connect(url))
    expect(yield* sweeping.sweep(10).pipe(Effect.timeout('5 seconds'))).toBe(1)
    expect(yield* sweeping.sweep(10).pipe(Effect.timeout('5 seconds'))).toBe(0)
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(step)
    // The planner may run the selection of a batch again for each row, and one sweep then deletes more than a batch.
    expect((yield* sweeping.sweep(10)) + (yield* sweeping.sweep(10))).toBe(held.length)
  }))
