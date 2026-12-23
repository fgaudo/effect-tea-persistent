# Drafts for Effect

Issues for [Effect-TS/effect](https://github.com/Effect-TS/effect), which only the owner posts. Each was run on 4.2.1
with Effect alone, and its code read again at the tag `effect@4.2.2`. A search on 2026-12-23 found neither reported. A
draft leaves this file once it is posted or dropped.

Two other bugs of the fourth hunt come from outside, and need no draft. Bug 200 is
[Effect-TS/effect#11709](https://github.com/Effect-TS/effect/issues/11709), mended in 4.2.2. Bug 193 comes from SQLite:
3.46.1 reads some decimals one bit off, and 3.53.0 wrote that reading anew.

## 1. A server that is starting or full is not retryable

Title: `@effect/sql-pg: connectRetrySchedule gives up on a server that is starting (57P03) or full (53300)`

### What version of Effect is running?

`effect@4.2.1`, `@effect/sql-pg@4.2.1`, Bun 1.4.5. `classifySqlState` is the same in 4.2.2.

### What steps can reproduce the bug?

The script plays a server that turns two connections away, and serves from the third on.

```js
import { PgClient } from "@effect/sql-pg"
import { Effect, Schedule } from "effect"
import { createServer } from "node:net"

const message = (type, body) => {
  const length = Buffer.alloc(4)
  length.writeInt32BE(body.length + 4)
  return Buffer.concat([Buffer.from(type), length, body])
}
const loggedIn = Buffer.concat([
  message("R", Buffer.alloc(4)),
  message("K", Buffer.alloc(8)),
  message("Z", Buffer.from("I"))
])
const answered = Buffer.concat([
  message("1", Buffer.alloc(0)),
  message("2", Buffer.alloc(0)),
  message("n", Buffer.alloc(0)),
  message("C", Buffer.from("SELECT 0\0")),
  message("Z", Buffer.from("I"))
])

const connecting = (refusal) =>
  Effect.gen(function*() {
    let connections = 0
    const server = createServer((socket) => {
      socket.on("error", () => {})
      socket.once("data", () => {
        if (++connections > 2) {
          socket.write(loggedIn)
          socket.on("data", () => socket.write(answered))
        } else if (refusal === "socket closed") socket.destroy()
        else socket.end(message("E", Buffer.from(`SFATAL\0VFATAL\0C${refusal}\0Mnot now\0\0`)))
      })
    })
    yield* Effect.promise(() => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve)))
    const { port } = server.address()
    const outcome = yield* Effect.flatMap(PgClient.PgClient, (sql) => sql`SELECT 1`).pipe(
      Effect.provide(PgClient.layer({
        host: "127.0.0.1",
        port,
        username: "test",
        database: "test",
        connectRetrySchedule: Schedule.recurs(5)
      })),
      Effect.match({ onSuccess: () => "connected", onFailure: (error) => `failed with ${error.reason?._tag}` })
    )
    console.log(`${refusal}: ${outcome}, after ${connections} connection(s)`)
  })

await Effect.runPromise(Effect.forEach(["socket closed", "57P03", "53300"], connecting))
process.exit(0)
```

### What is the expected behavior?

```
socket closed: connected, after 3 connection(s)
57P03: connected, after 3 connection(s)
53300: connected, after 3 connection(s)
```

A server that restarts answers `57P03 cannot_connect_now` until it is ready, and a full one answers `53300
too_many_connections`. Those are the failures that a retry of the connection is for.

### What do you see instead?

```
socket closed: connected, after 3 connection(s)
57P03: failed with UnknownError, after 1 connection(s)
53300: failed with UnknownError, after 1 connection(s)
```

### Additional information

`classifySqlState` of `packages/sql/pg/src/internal/sqlError.ts` knows class `08` as a `ConnectionError`, and gives an
`UnknownError` for these two. `connectRetrySchedule` retries while `error.isRetryable`, so it gives up on them. Both
come before any statement, so a retry repeats nothing. Would you take them as a `ConnectionError`, with the server's
own error as the `cause`? #10789 asked for the schedule, and #10792 added it.

## 2. A first run that fails leaves an empty table of migrations

This one is an improvement more than a bug, since the documentation promises nothing of the table.

Title: `Migrator: a first run that fails leaves an empty migrations table, made before the transaction`

### What version of Effect is running?

`effect@4.2.1`, `@effect/sql-sqlite-bun@4.2.1`. `Migrator.make` is the same in 4.2.2.

### What steps can reproduce the bug?

```ts
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { Effect } from "effect"
import { Migrator, SqlClient } from "effect/sql"

const failing = Migrator.make({})({
  loader: Migrator.fromRecord({
    "0001_first": Effect.flatMap(SqlClient.SqlClient, (sql) =>
      Effect.andThen(sql`CREATE TABLE users (id INTEGER)`, sql`CREATE TABLE users (id INTEGER)`))
  })
})

const program = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const error = yield* Effect.flip(failing)
  console.log(error._tag, "-", error.message)
  console.log(yield* sql`SELECT name FROM sqlite_master WHERE type = 'table'`)
})

Effect.runPromise(program.pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:" }))))
```

### What is the expected behavior?

The database is as it was before the run, since the run failed and its migrations are in one transaction.

### What do you see instead?

`users` is rolled back, and `effect_sql_migrations` stays, empty.

### Additional information

`make` runs `ensureMigrationsTable` before `sql.withTransaction(run)`. On PostgreSQL the table left behind matters
where the `search_path` changes afterwards. `to_regclass` then finds the old, empty table in the schema further on, and
the next run records its migrations there, while it makes its tables in the first schema.

Making the table in the transaction needs a lock before it on PostgreSQL, since two runs that make one table at once
end with a unique violation, which ends the transaction of the second. An advisory lock keyed by the table's name would
do. A caller can already get this by running the migrator in a transaction of its own, under such a lock.

#11892 and #11979 are open on the same part of `Migrator`, and ask for something else: a check of the history.
