/**
 * The tables of the storage, and what holds of a database whatever program runs on it: the dialects the storage
 * speaks, the transaction of the runtime, and the migrations that make every table.
 */
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { Migrator, SqlClient, SqlError, type Statement } from 'effect/sql'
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
 * The key of the advisory lock of PostgreSQL that holds the database: the id of the table of the launch, one key of
 * eight bytes, held apart from the two keys of four bytes that hold an entity. The gate shares it, and a launch takes
 * it alone.
 */
const launchLock = `'effecttea_launch'::regclass::oid::bigint`

/** What the gate refuses a process with: a newer launch holds the database, and its process does the work. */
export class Replaced extends Error {
  override readonly message = 'a newer launch holds the database, and this runtime has stopped'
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
 * write past it.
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
  launch: number,
  entity: Address | null,
  effect: Effect.Effect<A, never, R>,
  how: Entrance = 'waits',
): Effect.Effect<A, Replaced, R> => {
  const gated = transaction(sql, Effect.gen(function*() {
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
    yield* newestIs(sql, launch)
    return yield* effect
  }))
  return Effect.catch(how === 'joins' ? gated : outside(sql, gated), (error) =>
    error instanceof Replaced ? Effect.fail(error) : Effect.die(error))
}

/** The key of the advisory lock that holds an entity on PostgreSQL. */
const entityLock = (sql: SqlClient.SqlClient, name: Statement.Fragment | string, id: Statement.Fragment | string) =>
  sql`(hashtext(${name}), hashtext(${id}))`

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

/** Fails with `Replaced` where a launch newer than `launch` holds the database. */
const newestIs = (sql: SqlClient.SqlClient, launch: number) =>
  Effect.flatMap(Effect.flatMap(sql`SELECT newest FROM effecttea_launch`, Rows.launch), ([{ newest }]) =>
    newest > launch ? Effect.fail(new Replaced()) : Effect.void)

/**
 * The end of a `runtime.transaction`, even of one that joined no call: it shares the lock of the database until the
 * commit, and reads the number again. So a launch that raised it while the transaction was open undoes what the calls
 * stored, which the newer process may have looked for already.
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
      const [row] = yield* sql<{ level: string }>`
        SELECT pg_advisory_xact_lock_shared(${sql.literal(launchLock)}), current_setting('transaction_isolation') AS level`
      if (row!.level !== 'read committed') {
        return defect(`the transaction runs at the level '${row!.level}', and its end reads what is committed`)
      }
    }
    yield* newestIs(sql, launch)
  }))

/**
 * Raises the number of the newest launch, and gives it: what a launch holds the database by. On PostgreSQL it waits
 * for the writes under way, which share the lock it takes alone, as the one writer of SQLite makes it wait. So a write
 * of an older launch has committed before the number moves, or reads the number moved.
 */
export const raise: Effect.Effect<number, never, SqlClient.SqlClient> = Effect.gen(function*() {
  const sql = yield* client
  const raised = sql`UPDATE effecttea_launch SET newest = newest + 1 RETURNING newest`
  const alone = sql`SELECT pg_advisory_xact_lock(${sql.literal(launchLock)})`
  const held = transaction(sql, dialectOf(sql) === 'pg' ? Effect.andThen(alone, raised) : raised)
  const [launch] = yield* Effect.flatMap(held, Rows.launch)
  return launch.newest
}).pipe(Effect.orDie)

/**
 * The codes of the failures of PostgreSQL that pass and that Effect's driver gives as unknown, for no retry: a server
 * out of memory (53200) or of connections (53300), a session ended by a time limit (25P03, 25P04, 57P05), and a server
 * that stops (57P01), that crashed (57P02) or that starts (57P03). https://github.com/Effect-TS/effect/issues/12268
 * reports 53300 and 57P03, which may leave this set once a release answers it.
 */
const passing = new Set<unknown>(['25P03', '25P04', '53200', '53300', '57P01', '57P02', '57P03', '57P05'])

/**
 * Whether `thrown` is a failure of the database that passes, so that the same call may succeed later: what Effect
 * says may be retried, and the codes of `passing`. A full disk waits for a person on both dialects, and does not pass.
 */
export const passes = (thrown: unknown): boolean =>
  SqlError.isSqlError(thrown) &&
  (thrown.isRetryable || passing.has((thrown.reason.cause as { code?: unknown } | null | undefined)?.code))

/**
 * The tables, made by the migrations not yet recorded in `effecttea_migrations`. Every entity of every program sits in
 * them: the name of the program and the id are the entity's address. Every table, index, trigger and function the
 * runtime makes is named with `effecttea_`, so that the tables of an application in the same database are never taken
 * for its own. The first migration creates each object without `IF NOT EXISTS`, so that a launch on a database that
 * already holds an object under one of those names dies.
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
export const migrate: Effect.Effect<void, never, SqlClient.SqlClient> = Effect.gen(function*() {
  const sql = yield* client
  const held = yield* transaction(sql, recorded(sql), 'snapshot')
  if (Object.keys(migrations).every((name) => held.includes(name))) return
  // `Migrator` looks for its table again once the server refused to make it, since another launch may have made it. In a
  // transaction that has failed, that look would fail too, and hide the server's reason. So each write of `Migrator` is a
  // savepoint, which fails alone.
  const transformWrites = <A, E, R>(write: Effect.Effect<A, E, R>) => sql.withTransaction(write) as Effect.Effect<A, E, R>
  const migrated = Migrator.make({ transformWrites })({
    loader: Migrator.fromRecord(migrations),
    table: 'effecttea_migrations',
  })
  const making = transaction(sql, Effect.gen(function*() {
    // `Migrator` looks for its table in every schema of the `search_path`, on this connection of the pool. So the guard
    // stands here too. A name with the schema would be split at its dots.
    yield* historyMade(sql)
    yield* Effect.provideService(migrated, SqlClient.SqlClient, sql)
  }))
  // Told once `Migrator` has given up, since it goes on where another launch made the table meanwhile. The refusal of a
  // migration's own statement is the cause of its error. A role that may not read the tables died at the look.
  yield* Effect.mapError(making, (error) => {
    const cause = error._tag === 'MigrationError' ? error.cause : error
    return !SqlError.isSqlError(cause) || cause.reason._tag !== 'AuthorizationError' ? error : defect(
      `the tables are not made, and the client's role may not make them: the owner of the schema makes them with ` +
        `createTables`,
    )
  })
}).pipe(Effect.orDie)

/**
 * Whether `effecttea_migrations` is made. On PostgreSQL it dies where the table is in a schema further on the
 * `search_path` than the first that exists, in which a launch would make a set of empty tables.
 */
const historyMade = (sql: SqlClient.SqlClient) =>
  Effect.gen(function*() {
    if (dialectOf(sql) === 'sqlite') return (yield* sql`PRAGMA table_info(effecttea_migrations)`).length > 0
    const [found] = yield* sql<{ first: string | null; holder: string | null }>`
      SELECT current_schema() AS first,
        (SELECT nspname FROM pg_class JOIN pg_namespace ON pg_namespace.oid = relnamespace
         WHERE pg_class.oid = to_regclass('effecttea_migrations')) AS holder
    `
    const { first, holder } = found!
    if (holder !== null && holder !== first) {
      defect(
        `the tables are in the schema '${holder}', and the search_path names '${first}' before it, where a launch ` +
          `would make tables of its own: set the role's search_path to the schema that holds the tables, or move ` +
          `the tables into '${first}'`,
      )
    }
    return holder !== null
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
 * Dies unless the tables were made by the migrations `createTables` runs, every one and no other: `check` reads the
 * tables a launch of this release would read, and makes none.
 */
export const tablesMade: Effect.Effect<void, never, SqlClient.SqlClient> = Effect.gen(function*() {
  const held = yield* Effect.flatMap(client, recorded)
  const made = Object.keys(migrations)
  if (held.join(',') !== made.join(',')) {
    const read = made.join(', ')
    defect(`the tables are made by the migrations [${held.join(', ')}], and this release reads those of [${read}]`)
  }
}).pipe(Effect.orDie)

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
  // The number of the newest launch, in one row. A launch raises it, and the gate reads it.
  yield* sql`CREATE TABLE effecttea_launch (newest ${integer} NOT NULL)`
  yield* sql`INSERT INTO effecttea_launch (newest) VALUES (0)`
})

/** The migrations that make the tables, each by the name `Migrator` records it under. */
const migrations = { '0001_tables': tables }
