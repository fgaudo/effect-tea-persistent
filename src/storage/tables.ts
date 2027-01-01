/**
 * The tables of the storage, and what holds of a database whatever program runs on it: the dialects the storage
 * speaks, the transaction of the runtime, and the migrations that make every table.
 */
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Schedule from 'effect/Schedule'
import { Migrator, SqlClient, SqlError, type Statement } from 'effect/sql'
import { randomBytes } from 'node:crypto'
import { type Address, defect } from '../program.ts'
import { Rows } from './rows.ts'

/** The dialects the storage speaks. */
export type Dialect = 'sqlite' | 'pg'

/** The client's dialect. One the storage does not speak is the launcher's defect, and is named. */
export const dialectOf = (sql: SqlClient.SqlClient): Dialect => {
  const dialect = sql.onDialect({
    sqlite: () => 'sqlite',
    pg: () => 'pg',
    mysql: () => 'mysql',
    mssql: () => 'mssql',
    clickhouse: () => 'clickhouse',
  })
  if (dialect === 'sqlite' || dialect === 'pg') return dialect
  return defect(`the storage speaks SQLite and PostgreSQL, and the client speaks ${dialect}`)
}

/** The client of the runtime, which renames nothing: `transformQueryNames` would rename the storage's own tables. */
const client = Effect.map(SqlClient.SqlClient, (sql) => sql.withoutTransforms())

/**
 * Runs `effect` outside any transaction of `sql`, and within one is its caller's defect. What `effect` stores would
 * commit with the caller's transaction, or not at all, after the process acted on it. And a wait would hold the
 * connection, and on SQLite the one writer, that the step waited for may need. So what waits asks before it waits.
 */
export const outside = <A, E, R>(sql: SqlClient.SqlClient, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.flatMap(Effect.serviceOption(sql.transactionService), (open) =>
    Option.isSome(open) ? defect('the call runs within a transaction of the client of the runtime') : effect)

/**
 * Runs `effect` in a transaction of the runtime's, whose beginning says by name how it begins, whatever the role, the
 * database or a `BeginTransaction` of the application sets.
 *
 * On PostgreSQL a write begins at `READ COMMITTED`. A step's first statement waits for the lock of its entity, and each
 * statement after it then reads what the transaction that held the lock committed. At a higher level the step would read
 * the snapshot taken before it waited, and its write over a row the other transaction wrote would fail with
 * `SerializationError`. A snapshot begins at `REPEATABLE READ`.
 *
 * On SQLite a write takes the one writer as it begins, since one that takes it later fails where another wrote
 * meanwhile. A snapshot never takes it, and so waits for no write. The client would take it for both.
 */
export const transaction = <A, E, R>(
  sql: SqlClient.SqlClient,
  effect: Effect.Effect<A, E, R>,
  kind: 'write' | 'snapshot' = 'write',
): Effect.Effect<A, E | SqlError.SqlError, R> => {
  const begins = dialectOf(sql) === 'pg'
    ? { write: 'BEGIN ISOLATION LEVEL READ COMMITTED', snapshot: 'BEGIN ISOLATION LEVEL REPEATABLE READ' }
    : { write: 'BEGIN IMMEDIATE', snapshot: 'BEGIN' }
  return Effect.provideService(sql.withTransaction(effect), SqlClient.BeginTransaction, begins[kind])
}

/**
 * The key of the advisory lock of PostgreSQL that holds the database: one of eight bytes, held apart from the two of
 * four bytes that hold an entity. The gate shares it, and a launch or a migration of the tables takes it alone. It is a
 * hash, since the id of a table is a small number, by which an application may lock rows of its own. The id is in it, so
 * that two schemas do not share it. Two releases take it against each other, so it never changes.
 */
const launchLock = `hashtextextended('effecttea_launch', 'effecttea_launch'::regclass::oid::bigint)`

/** What the gate refuses a process with: a newer launch or a migration of the tables raised the number it holds. */
export class Replaced extends Error {
  override readonly message = 'a newer launch or a migration of the tables took the database, and this runtime has stopped'
}

/** What the gate gives a transaction that only tries an entity, whose lock another transaction holds. */
export class Taken extends Error {
  override readonly message = 'another transaction holds the entity'
}

/**
 * How a transaction passes the gate. One that `waits` waits for the lock of its entity, and one that `tries` dies of
 * `Taken` where another holds it. One that `joins` is a part of the caller's transaction that `runtime.transaction`
 * opened, which passes the rest of the gate as it ends, by `sealed`.
 */
export type Entrance = 'waits' | 'tries' | 'joins'

/**
 * The gate: every transaction that writes a row or an index of a program is one of these. It fails with `Replaced`, with
 * nothing written, where a launch newer than `launch` holds the database. It runs outside any transaction of its caller,
 * save one that `joins`. Only `Migrator`, which makes the table the gate reads, and `raise`, which moves its number,
 * write past it. A `launch` of null is the owner's, which no launch replaces, and which dies on the tables of another
 * release. It reads the list of the migrations before it shares the lock of the database, as whoever takes both does.
 *
 * Where `entity` is given, the transaction first takes its lock until it ends, whether the entity is stored or not. On
 * PostgreSQL that is an advisory lock, so that two creations of one id wait for each other. The transaction shares the
 * lock of the database after it, and then reads the number, so a launch that raised it meanwhile has committed. One that
 * waits for its entity does not hold the share yet, so a launch does not wait for it. On SQLite the transaction's `BEGIN
 * IMMEDIATE` already holds the one writer.
 *
 * One that `joins` takes no share, since a launch would wait for the caller. It refuses another level than `READ
 * COMMITTED`, which the caller may have set, since its step would then read a snapshot older than the lock.
 */
export const gate = <A, R>(
  sql: SqlClient.SqlClient,
  launch: number | null,
  entity: Address | null,
  effect: Effect.Effect<A, never, R>,
  how: Entrance = 'waits',
): Effect.Effect<A, Replaced, R> => {
  const gated = transaction(sql, Effect.gen(function*() {
    if (launch === null) yield* readable(sql)
    if (dialectOf(sql) === 'pg') {
      const share = sql`pg_advisory_xact_lock_shared(${sql.literal(launchLock)})`
      const lock = entity === null ? sql`` : entityLock(sql, entity.name, entity.id)
      const [row] = yield* sql<{ level?: string; free?: boolean }>`SELECT ${
        entity === null
          ? share
          : how === 'waits'
          ? sql`pg_advisory_xact_lock${lock}, ${share}`
          : how === 'tries'
          ? sql`CASE WHEN pg_try_advisory_xact_lock${lock} THEN ${share} IS NOT NULL ELSE false END AS free`
          : sql`pg_advisory_xact_lock${lock}, current_setting('transaction_isolation') AS level`
      }`
      if (row?.free === false) return yield* Effect.die(new Taken())
      if (row?.level !== undefined && row.level !== 'read committed') {
        return defect(`the call joins a transaction at the level '${row.level}', and a step reads what is committed`)
      }
    }
    if (launch !== null) yield* newestIs(sql, launch)
    return yield* effect
  }))
  return Effect.catch(how === 'joins' ? gated : outside(sql, gated), (error) =>
    error instanceof Replaced ? Effect.fail(error) : Effect.die(error))
}

/**
 * The key of the advisory lock that holds an entity on PostgreSQL. It holds the id of a table, as `launchLock` does. The
 * gate takes it before it reads the number, so it names a table that no later release renames.
 */
const entityLock = (sql: SqlClient.SqlClient, name: Statement.Fragment | string, id: Statement.Fragment | string) =>
  sql`('effecttea_launch'::regclass::oid::int # hashtext(${name}), hashtext(${id}))`

/**
 * Takes the locks of the entities `ids` of `name` that no other transaction holds, until its transaction ends, and gives
 * their ids. It waits for none, since a transaction that holds some and waits for another holds back whoever wants these.
 */
export const taking = (sql: SqlClient.SqlClient, name: string, ids: ReadonlyArray<string>) =>
  dialectOf(sql) === 'sqlite' || ids.length === 0 ? Effect.succeed(ids) : Effect.map(
    sql<{ id: string; free: boolean }>`
      SELECT id, pg_try_advisory_xact_lock${entityLock(sql, sql.literal('name'), sql.literal('id'))} AS free
      FROM effecttea_entities WHERE name = ${name} AND ${sql.in('id', ids)}`,
    (rows) => rows.flatMap(({ id, free }) => free ? [id] : []),
  )

/**
 * Fails with `Replaced` where a launch newer than `launch` holds the database. It takes no lock, so what it reads may
 * change at once, save within a transaction that shares the lock of the database.
 */
export const newestIs = (sql: SqlClient.SqlClient, launch: number) =>
  Effect.flatMap(Effect.flatMap(sql`SELECT newest FROM effecttea_launch`, Rows.launch), ([{ newest }]) =>
    newest > launch ? Effect.fail(new Replaced()) : Effect.void)

/**
 * The end of a `runtime.transaction`, even of one that joined no call: it shares the lock of the database until the
 * commit, and reads the number again. So a launch that raised it while the transaction was open undoes what the calls
 * stored, which the newer process may have looked for already.
 *
 * It fails, as by a lock waited for too long, where a launch or a migration has that lock or waits for it. A migration
 * that has it may wait for a table that the transaction wrote, so an end that waited would close a ring.
 *
 * It refuses another level than `READ COMMITTED`, which the caller may have set by its first statement. The number and
 * the steps would then be read from a snapshot older than their locks.
 *
 * It is a savepoint, which waits for one that a fiber of the caller's has open. That one, rolled back after the lock was
 * shared, would let the share go before the commit. A savepoint that ends well leaves its locks to the transaction.
 */
export const sealed = (sql: SqlClient.SqlClient, launch: number) =>
  sql.withTransaction(Effect.gen(function*() {
    if (dialectOf(sql) === 'pg') {
      const [row] = yield* sql<{ free: boolean; level: string }>`
        SELECT pg_try_advisory_xact_lock_shared(${sql.literal(launchLock)}) AS free, current_setting('transaction_isolation') AS level`
      if (row!.level !== 'read committed') {
        return defect(`the transaction runs at the level '${row!.level}', and its end reads what is committed`)
      }
      if (!row!.free) {
        const message = 'a launch or a migration of the tables is taking the database'
        return yield* new SqlError.SqlError({ reason: new SqlError.LockTimeoutError({ cause: null, message }) })
      }
    }
    yield* newestIs(sql, launch)
  }))

/**
 * Raises the number of the newest launch, and gives it, what a launch holds the database by, with the database's id. It
 * dies on the tables of another release, which it asks here, where no migration can commit before the number is raised.
 *
 * On PostgreSQL each step that begins while this waits for the lock of the database waits behind it. So beside a step
 * whose session hangs, a launch that waited on would stop the server that it is to replace. It gives up its wait after a
 * second instead, logs a warning, and asks again five seconds later, for as long as it takes.
 */
export const raise: Effect.Effect<Readonly<{ newest: number; database: string }>, never, SqlClient.SqlClient> = Effect.gen(function*() {
  const sql = yield* client
  const pg = dialectOf(sql) === 'pg'
  // Set once the list of the migrations is read, since the wait for a migration under way holds up no step. A shorter
  // limit of the role would end the launch in place of its wait. PostgreSQL has a `transaction_timeout` from 17 on.
  const bounded = pg
    ? Effect.asVoid(sql`
      SELECT set_config(name, CASE name WHEN 'lock_timeout' THEN '1s' ELSE '0' END, true)
      FROM pg_settings WHERE name IN ('lock_timeout', 'statement_timeout', 'transaction_timeout')`)
    : Effect.void
  // SQLite gives a wait for its writer past the client's `busyTimeout` by the same tag, and its launch dies of it.
  const heldUp = (error: unknown) => pg && SqlError.isSqlError(error) && error.reason._tag === 'LockTimeoutError'
  const raising = transaction(sql, Effect.andThen(Effect.andThen(readable(sql), bounded), raised(sql)))
  const [launched] = yield* raising.pipe(
    Effect.tapError((error) => heldUp(error) ? Effect.logWarning(waits) : Effect.void),
    Effect.retry({ while: heldUp, schedule: Schedule.spaced('5 seconds') }),
  )
  return launched
}).pipe(Effect.orDie)

const waits = 'the launch waits for a transaction of the runtime that is still open, as one whose session hangs, and ' +
  'tries again: pg_stat_activity shows the sessions, and idle_in_transaction_session_timeout ends one that hangs'

/**
 * Raises the number in the transaction that is open. On PostgreSQL it waits for the writes under way, which share the
 * lock it takes alone, as the one writer of SQLite makes it wait. So a write of an older launch has committed before the
 * number moves, or reads the number moved.
 */
const raised = (sql: SqlClient.SqlClient) => {
  const next = Effect.flatMap(sql`UPDATE effecttea_launch SET newest = newest + 1 RETURNING newest, database`, Rows.raised)
  const alone = sql`SELECT pg_advisory_xact_lock(${sql.literal(launchLock)})`
  return dialectOf(sql) === 'pg' ? Effect.andThen(alone, next) : next
}

/**
 * The codes of the failures of PostgreSQL that pass and that Effect's driver gives as unknown, for no retry: a server
 * out of memory (53200) or of connections (53300), a session ended by a time limit (25P03, 25P04, 57P05), a server that
 * takes no writes, as one that failed over (25006), and one that stops (57P01), that crashed (57P02) or that starts
 * (57P03). https://github.com/Effect-TS/effect/issues/12268 reports 53300 and 57P03, which may leave this set once a
 * release answers it.
 */
const passing = new Set<unknown>(['25006', '25P03', '25P04', '53200', '53300', '57P01', '57P02', '57P03', '57P05'])

/**
 * Whether `thrown` is a failure of the database that passes, so that the same call may succeed later: what Effect
 * says may be retried, and the codes of `passing`. A full disk waits for a person on both dialects, and does not pass,
 * save where the host of the server made it read-only for that, which PostgreSQL tells as a failover.
 */
export const passes = (thrown: unknown): boolean =>
  SqlError.isSqlError(thrown) &&
  (thrown.isRetryable || passing.has((thrown.reason.cause as { code?: unknown } | null | undefined)?.code))

/**
 * Makes the tables, and brings those of an older release to this one, by the migrations not yet recorded in
 * `effecttea_migrations`: what `createTables` runs. Every entity of every program sits in them: the name of the program
 * and the id are the entity's address. Every table, index, trigger and function the runtime makes is named with
 * `effecttea_`, so that the tables of an application in the same database are never taken for its own. The first migration
 * creates each object without `IF NOT EXISTS`, so that a launch on a database that already holds an object under one of
 * those names dies.
 *
 * `Migrator` runs only where a migration is not recorded. On PostgreSQL it locks its table against every reader before
 * it looks for a migration to run, as https://github.com/Effect-TS/effect/issues/11110 says, so a launch would wait for
 * the end of a `pg_dump`. The look before it is a transaction of its own, since two launches that kept its lock would
 * each wait for the other's.
 *
 * `Migrator` makes `effecttea_migrations` before it begins its own transaction. So the runtime begins one around it, in
 * which that of `Migrator` is a savepoint, and a launch that dies leaves nothing. Of two launches at once the second
 * waits, as its transaction begins on SQLite, and on PostgreSQL to make the table or for the lock `Migrator` takes on it.
 * It then reads what the first recorded, as the statements of `READ COMMITTED` do.
 *
 * `createTables` runs it outside a transaction, and only a test within one, which holds each connection of a pool.
 */
export const migrate: Effect.Effect<void, never, SqlClient.SqlClient> = Effect.suspend(() => migrating(true))

/**
 * Makes the tables where there are none, and migrates none: what a launch runs. A server that a rolling deploy starts
 * would else migrate them, and die of a fault of its own where the older one could start no more.
 */
export const makeTables: Effect.Effect<void, never, SqlClient.SqlClient> = Effect.suspend(() => migrating(false))

/** What `migrate` runs, and `makeTables` where `upgrades` is false. Both die on tables that a newer release migrated. */
const migrating = (upgrades: boolean): Effect.Effect<void, never, SqlClient.SqlClient> => Effect.gen(function*() {
  const sql = yield* client
  const held = yield* transaction(sql, recorded(sql), 'snapshot')
  const { lacking } = told(held)
  if (lacking.length === 0) return
  // Told before `Migrator` asks for its lock, behind which each launch of the older release would wait too.
  if (held.length > 0 && !upgrades) behind(lacking)
  // Whether this transaction made the tables. Another launch may have made them since the look, as an older release
  // does, so it is known under the lock of `Migrator` alone.
  let made = false
  const loader = Migrator.fromRecord(Object.fromEntries(names.map((name, at) => {
    const run = migrations[name]!
    if (at === 0) return [name, Effect.andThen(run, Effect.sync(() => void (made = true)))]
    // The tables it changes may have a process of an older release, whose writes end first, and which writes none after.
    return [name, Effect.suspend(() => upgrades || made ? Effect.andThen(raised(sql), run) : behind(names.slice(at)))]
  })))
  // `Migrator` looks for its table again once the server refused to make it, since another launch may have made it. In a
  // transaction that has failed, that look would fail too, and hide the server's reason. So each write of `Migrator` is a
  // savepoint, which fails alone.
  const transformWrites = <A, E, R>(write: Effect.Effect<A, E, R>) => sql.withTransaction(write) as Effect.Effect<A, E, R>
  const migrated = Migrator.make({ transformWrites })({ loader, table: 'effecttea_migrations' })
  const making = transaction(sql, Effect.gen(function*() {
    // `Migrator` looks for its table in every schema of the `search_path`, on this connection of the pool. So the guard
    // stands here too. A name with the schema would be split at its dots.
    if (!(yield* historyMade(sql))) yield* apart(sql, upgrades)
    yield* Effect.provideService(migrated, SqlClient.SqlClient, sql)
    // A newer release may have made or migrated the tables since the look, and `Migrator` then runs nothing.
    yield* readable(sql)
  }))
  // Told once `Migrator` has given up, since it goes on where another launch made the table meanwhile. The refusal of a
  // migration's own statement is the cause of its error. A role that may not read the tables died at the look.
  yield* Effect.mapError(making, (error) => {
    const cause = error._tag === 'MigrationError' ? error.cause : error
    if (!SqlError.isSqlError(cause) || cause.reason._tag !== 'AuthorizationError') return error
    return defect(
      held.length === 0
        ? `the tables are not made, and the client's role may not make them: the owner of the schema makes them with ` +
          `createTables`
        : `the tables are of an older release of the library, and the client's role may not migrate them: the owner of ` +
          `the tables migrates them with createTables`,
    )
  })
}).pipe(Effect.orDie)

/**
 * Whether `effecttea_migrations` is made, in the first schema of the `search_path` that the role may use. On PostgreSQL it
 * dies where a schema further on holds it, before which a launch would make a set of empty tables.
 *
 * PostgreSQL passes over a schema that the role may not use, as one that does not exist. So this reads the names of the
 * path itself, and dies where such a schema holds tables that the path names before any others, which a launch would miss.
 */
const historyMade = (sql: SqlClient.SqlClient) =>
  Effect.gen(function*() {
    if (dialectOf(sql) === 'sqlite') return (yield* sql`PRAGMA table_info(effecttea_migrations)`).length > 0
    const [found] = yield* sql<{ first: string | null; holder: string | null; shut: string | null }>`
      SELECT current_schema() AS first, holder, (
        WITH path AS (
          SELECT at, CASE name WHEN '$user' THEN current_user ELSE name::name END AS name
          FROM (
            SELECT at, coalesce(replace(part[1], '""', '"'), lower(part[2] COLLATE "C")) AS name
            FROM regexp_matches(current_setting('search_path'), '"((?:[^"]|"")*)"|([^",[:space:]][^,[:space:]]*)', 'g')
              WITH ORDINALITY AS found (part, at)
          ) AS named
        )
        SELECT string_agg(DISTINCT '''' || nspname || '''', ', ')
        FROM path JOIN pg_namespace ON nspname = path.name JOIN pg_class ON relnamespace = pg_namespace.oid
        WHERE relname = 'effecttea_launch' AND NOT has_schema_privilege(pg_namespace.oid, 'USAGE')
          AND NOT EXISTS (SELECT FROM path AS before WHERE before.name = holder AND before.at < path.at)
      ) AS shut
      FROM (SELECT (SELECT nspname FROM pg_class JOIN pg_namespace ON pg_namespace.oid = relnamespace
        WHERE pg_class.oid = to_regclass('effecttea_migrations')) AS holder) AS held
    `
    const { first, holder, shut } = found!
    // Asked first, since the next refusal would send the operator to tables that the path names after these.
    if (first !== null && shut !== null) {
      defect(`the search_path names ${shut}, with tables of the runtime, and the client's role has no USAGE there: ` +
        `the owner of the schema grants it, or, where the tables are another application's, the search_path ` +
        `names this application's own schema alone`)
    }
    if (holder !== null && holder !== first) {
      defect(`the tables are in the schema '${holder}', and the search_path names '${first}' before it, where a launch ` +
        `would make tables of its own: set the role's search_path to the schema that holds the tables, or move ` +
        `the tables into '${first}', or, where they are another application's, set it to '${first}' alone`)
    }
    return holder !== null
  })

/**
 * Asks, before a first set of tables is made in a schema of PostgreSQL, whether the role may launch on a set that another
 * schema holds. Such a set is likely the application's own, which a changed `search_path` no longer names, and a server
 * on empty tables would look sound and serve none of its entities. So a launch dies. `createTables` is the act that makes
 * a second set for one role, and logs a warning. A set that the role may not launch on is another application's. Two first
 * launches at once see no set of each other, and make both, since neither has lost any entity.
 *
 * It asks for what a launch does there: it uses the schema, and updates `effecttea_launch`, which no release renames.
 */
const apart = (sql: SqlClient.SqlClient, asked: boolean) =>
  Effect.gen(function*() {
    if (dialectOf(sql) === 'sqlite') return
    const [found] = yield* sql<{ here: string | null; there: string | null }>`
      SELECT current_schema() AS here, string_agg('''' || nspname || '''', ', ' ORDER BY nspname) AS there
      FROM pg_class JOIN pg_namespace ON pg_namespace.oid = relnamespace
      WHERE relname = 'effecttea_launch' AND nspname IS DISTINCT FROM current_schema()
        AND has_schema_privilege(pg_namespace.oid, 'USAGE') AND has_any_column_privilege(pg_class.oid, 'UPDATE')
    `
    const { here, there } = found!
    if (here === null) {
      defect(`the search_path names no schema that the client's role may use` +
        (there === null ? '' : `, and the role may write the tables of ${there}`) +
        `: set it to the schema of the tables, which has to exist, and on which the role needs USAGE. The owner of the ` +
        `schema makes the tables with createTables`)
    }
    if (there === null) return
    const beside = `the schema '${here}', the first of the search_path, holds no tables of the runtime, and the ` +
      `client's role may write those of ${there}`
    if (!asked) {
      defect(`${beside}: set the search_path to the schema that holds the entities of this application, or make tables ` +
        `apart from those with createTables`)
    }
    yield* Effect.logWarning(`${beside}: createTables makes tables apart from those, with no entity`)
  })

/** The migrations the database records, by the names of `migrations`, in their order. */
const recorded = (sql: SqlClient.SqlClient) =>
  Effect.gen(function*() {
    if (!(yield* historyMade(sql))) return []
    const read = sql`SELECT migration_id, name FROM effecttea_migrations ORDER BY migration_id`
    const rows = yield* Effect.flatMap(read, Rows.migration)
    return rows.map(({ migration_id, name }) => `${String(migration_id).padStart(4, '0')}_${name}`)
  })

/**
 * The migrations of this release that `held`, the list of a database, lacks. It dies where the list holds one that this
 * release has not. The words of a refusal are those of this release for ever, since a newer release cannot change them.
 */
const told = (held: ReadonlyArray<string>) => {
  const newer = held.filter((name) => !names.includes(name))
  if (newer.length > 0) {
    defect(`a newer release of the library migrated the tables, by ${newer.join(', ')}, and would misread what this ` +
      `release writes: run that release or a later one`)
  }
  return { lacking: names.filter((name) => !held.includes(name)) }
}

/** Dies on tables that wait for the migrations `lacking` of this release. */
const behind = (lacking: ReadonlyArray<string>): never =>
  defect(`the tables are of an older release of the library, and lack ${lacking.join(', ')}: createTables migrates ` +
    `them, which stops the servers of the older release, and nothing undoes it`)

/** Dies unless the tables were made by the migrations of this release, every one and no other. */
const readable = (sql: SqlClient.SqlClient): Effect.Effect<void> =>
  Effect.orDie(Effect.gen(function*() {
    const held = yield* recorded(sql)
    if (held.length === 0) {
      // A launch would die of the same.
      yield* apart(sql, false)
      defect('the tables are not made: a launch makes them, and so does createTables')
    }
    const { lacking } = told(held)
    if (lacking.length > 0) behind(lacking)
  }))

/** `readable`, for `check`, which reads the tables that a launch of this release would read, and makes none. */
export const tablesMade: Effect.Effect<void, never, SqlClient.SqlClient> = Effect.flatMap(client, readable)

// The schema of the first release. A later change of a table is a migration of its own, after this one.
const tables = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const dialect = dialectOf(sql)
  // An integer of SQLite holds 64 bits, and one of PostgreSQL 32: a time, a `seq` and a count are bigints there.
  const integer = sql.literal(dialect === 'pg' ? 'BIGINT' : 'INTEGER')
  // Text of PostgreSQL is compared by its bytes, as SQLite compares it, so that ids are ordered alike in both dialects.
  const text = sql.literal(dialect === 'pg' ? 'TEXT COLLATE "C"' : 'TEXT')
  // The state, the request that created the entity, and the suspension: one row per entity. `suspended_at` is the
  // time the entity suspended, kept while it stays suspended, which an operator reads.
  // `incarnations` is the last incarnation the entity drew, which never goes back. `steps` counts the entity's
  // writes, its creation the first, and numbers its rows of the outbox.
  yield* sql`
    CREATE TABLE effecttea_entities (
      name ${text} NOT NULL,
      id ${text} NOT NULL,
      state ${text} NOT NULL,
      version ${integer} NOT NULL,
      creation ${text} NOT NULL,
      incarnations ${integer} NOT NULL,
      suspended_on ${text},
      suspended_cause ${text},
      suspended_at ${integer},
      steps ${integer} NOT NULL DEFAULT 0,
      PRIMARY KEY (name, id)
    )
  `
  // The suspended entities, which each round leaves out, and which `suspended` lists by the time they suspended.
  yield* sql`CREATE INDEX effecttea_entities_suspended ON effecttea_entities (name, suspended_at, id) WHERE suspended_on IS NOT NULL`
  // One row per key the state holds work under, with its incarnation. A key whose work is gone has no row, since the
  // entity's counter keeps its incarnations from going back. `due` is a timer's time, by which an entity nothing else
  // holds loaded is woken. `key` is the key's name and `parameter` the JSON of its parameter, or '' for a key without
  // one: no JSON is empty, and a NULL in a primary key would let two rows of one key coexist. The table refuses a time
  // the waker would not read, so that a row an operator writes by hand stops no timer. A time is an integer of
  // milliseconds within 2^53, as a driver gives it to the reading. An integer column of SQLite holds any value, so its
  // check names the type.
  const time = sql.literal(
    dialect === 'pg'
      ? `CHECK (due BETWEEN ${-Number.MAX_SAFE_INTEGER} AND ${Number.MAX_SAFE_INTEGER})`
      : `CHECK (due IS NULL OR (typeof(due) = 'integer' AND due BETWEEN ${-Number.MAX_SAFE_INTEGER} AND ${Number.MAX_SAFE_INTEGER}))`,
  )
  yield* sql`
    CREATE TABLE effecttea_entity_keys (
      name ${text} NOT NULL,
      id ${text} NOT NULL,
      key ${text} NOT NULL,
      parameter ${text} NOT NULL,
      incarnation ${integer} NOT NULL,
      version ${integer} NOT NULL,
      work ${text} NOT NULL,
      delivery ${text},
      due ${integer} ${time},
      PRIMARY KEY (name, id, key, parameter)
    )
  `
  yield* sql`CREATE INDEX effecttea_entity_keys_due ON effecttea_entity_keys (name, due, id)`
  // The mailbox, in order: `seq` is given as a message is queued, and the first message is the lowest. Every message
  // is an internal one, of a suspended entity or of the transaction that handles it, and holds the key of its work
  // as `effecttea_entity_keys` does. An inbound message is never queued.
  yield* sql`
    CREATE TABLE effecttea_mailbox (
      name ${text} NOT NULL,
      id ${text} NOT NULL,
      seq ${integer} NOT NULL,
      version ${integer} NOT NULL,
      message ${text} NOT NULL,
      key ${text} NOT NULL,
      parameter ${text} NOT NULL,
      incarnation ${integer} NOT NULL,
      PRIMARY KEY (name, id, seq)
    )
  `
  // The read model: what callers read of each entity, and the values of the program's indexes on it, written in the
  // step's transaction. An application reads it by its own SQL, so its columns but `indexes` are of the contract.
  // `step` is the entity's `steps` after the last step that changed the projection, its creation the first: the
  // `step` of that step's row of the outbox, which orders two readings of the entity.
  yield* sql`
    CREATE TABLE effecttea_projections (
      name ${text} NOT NULL,
      id ${text} NOT NULL,
      projection ${text} NOT NULL,
      indexes ${text} NOT NULL,
      version ${integer} NOT NULL,
      step ${integer} NOT NULL,
      PRIMARY KEY (name, id)
    )
  `
  // What other systems learn of the entities of a program deployed with the outbox: a row for its creation, and one
  // for each step whose projection changed, written in the step's own transaction. `step` is the entity's `steps`
  // after the step, so an entity's rows are in the order of its steps, and no order holds across entities. `kind` is
  // `Creation`, `Inbound` or `Internal`, and `message` is null for a creation. The library never deletes a row: a
  // reader deletes by key the rows it handled.
  yield* sql`
    CREATE TABLE effecttea_outbox (
      name ${text} NOT NULL,
      id ${text} NOT NULL,
      step ${integer} NOT NULL,
      kind ${text} NOT NULL,
      version ${integer} NOT NULL,
      written_at ${integer} NOT NULL,
      message ${text},
      projection ${text} NOT NULL,
      PRIMARY KEY (name, id, step)
    )
  `
  // The replies, by request: a retry gets the one stored. The request is its JSON as the machine keys it, which no
  // version of a program writes otherwise, so a reply is found by its text across a deploy. `version` says how the
  // reason is read. A reply to another entity's operation holds the work that asked, its program, id, key and
  // incarnation, and is deleted once that work no longer holds. The key is held as
  // `effecttea_entity_keys` holds it. A caller's reply with an `until` is read before that time only.
  yield* sql`
    CREATE TABLE effecttea_replies (
      name ${text} NOT NULL,
      id ${text} NOT NULL,
      request ${text} NOT NULL,
      tag ${text} NOT NULL,
      version ${integer} NOT NULL,
      reason ${text},
      until ${integer},
      sender_name ${text},
      sender_id ${text},
      sender_key ${text},
      sender_parameter ${text},
      sender_incarnation ${integer},
      PRIMARY KEY (name, id, request)
    )
  `
  // A caller's reply has no sender, and is in neither index of those that do: a step reads them by the sender, and a
  // sweep by the receiver.
  yield* sql`CREATE INDEX effecttea_replies_sender ON effecttea_replies (sender_name, sender_id) WHERE sender_name IS NOT NULL`
  yield* sql`CREATE INDEX effecttea_replies_asked ON effecttea_replies (name, id, request) WHERE sender_name IS NOT NULL`
  yield* sql`CREATE INDEX effecttea_replies_until ON effecttea_replies (name, until) WHERE until IS NOT NULL`
  // The answers another entity's operation was given that no entity stores: a creation `init` rejected, and a
  // message to no entity. Each is kept under the receiver and the request while the work
  // that asked holds, so that a run after a crash is given it again. `kind` tells a creation's answer
  // from a message's, which an operation may send under the same name.
  yield* sql`
    CREATE TABLE effecttea_answers (
      name ${text} NOT NULL,
      id ${text} NOT NULL,
      request ${text} NOT NULL,
      kind ${text} NOT NULL,
      tag ${text} NOT NULL,
      version ${integer} NOT NULL,
      reason ${text},
      sender_name ${text} NOT NULL,
      sender_id ${text} NOT NULL,
      sender_key ${text} NOT NULL,
      sender_parameter ${text} NOT NULL,
      sender_incarnation ${integer} NOT NULL,
      PRIMARY KEY (name, id, request, kind)
    )
  `
  yield* sql`CREATE INDEX effecttea_answers_sender ON effecttea_answers (sender_name, sender_id)`
  // The operations a suspended entity answered `Suspended`, by their run and the name each sent under, written by
  // the step that answered. The step that takes the entity out of its suspension deletes them.
  yield* sql`
    CREATE TABLE effecttea_waiting (
      name ${text} NOT NULL,
      id ${text} NOT NULL,
      sender_name ${text} NOT NULL,
      sender_id ${text} NOT NULL,
      sender_key ${text} NOT NULL,
      sender_parameter ${text} NOT NULL,
      sender_incarnation ${integer} NOT NULL,
      request ${text} NOT NULL,
      PRIMARY KEY (name, id, sender_name, sender_id, sender_key, sender_parameter, sender_incarnation, request)
    )
  `
  // The number of the newest launch, in one row. A launch raises it, and the gate reads it. `database` is the id of the
  // database, which ends each idempotency key, and which nothing changes. A copy of the database holds it too, so what is
  // asked again after a copy is put back is asked under the key it had. It is not drawn by Effect's `Random`, which an
  // application may seed: two databases would then have one id.
  yield* sql`CREATE TABLE effecttea_launch (newest ${integer} NOT NULL, database ${text} NOT NULL)`
  yield* sql`INSERT INTO effecttea_launch (newest, database) VALUES (0, ${randomBytes(9).toString('base64url')})`
})

/**
 * The migrations of the tables, in their order, each by the name `Migrator` records it under, which holds the release that
 * added it. What each one keeps is under What the storage writes in `docs/design.md`.
 *
 * One that changes a table waits for each transaction that holds it, with the lock of the launch. On PostgreSQL such a
 * transaction may wait for the migration in turn: a reading that asks for another table that the migration changed, or a
 * `runtime.transaction` that asks for an entity whose step waits for the lock of the launch. The server then fails one of
 * them. A `createTables` that dies so changed nothing, and is run again.
 */
const migrations: Readonly<Record<string, typeof tables>> = { '0001_0.1.0_tables': tables }

/** The names of `migrations`. */
const names = Object.keys(migrations)
