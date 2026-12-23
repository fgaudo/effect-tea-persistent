# A draft for Effect

An issue for [Effect-TS/effect](https://github.com/Effect-TS/effect), which only the owner posts. A session that did not
write it ran it on 4.2.2 with Effect alone, and then on PostgreSQL 18.7, on 2026-12-23. A search that day found no issue
on it, and one pull request that names it as work left. The draft leaves this file once it is posted or dropped.

The draft says what fails, how to see it and why it seems wrong, and holds no analysis of the cause or of a fix. The
owner chose so, since Effect's own agents analyse each issue.

The empty table that `Migrator` leaves after a first run that fails needs no issue. The next run uses the table, the
documentation puts only the migrations in the transaction, and on PostgreSQL and SQLite a caller's own transaction
leaves no table.

Two other bugs of the fourth hunt come from outside, and need no draft. Bug 200 is
[Effect-TS/effect#11709](https://github.com/Effect-TS/effect/issues/11709), mended in 4.2.2. Bug 193 comes from SQLite:
3.46.1 reads some decimals one bit off, and 3.53.0 wrote that reading anew.

## A server that is starting or full is not retryable

Title: `@effect/sql-pg: connectRetrySchedule gives up on a server that is starting (57P03) or full (53300)`

### What version of Effect is running?

`effect@4.2.2`, `@effect/sql-pg@4.2.2`, on Bun 1.4.5 and Node 26.14.0, with PostgreSQL 18.7.

### What steps can reproduce the bug?

Run a statement with `connectRetrySchedule` set, while the server is starting or has no connection left. The script
needs no PostgreSQL. It plays a server that turns two connections away, and serves from the third on.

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

A server that is starting answers `57P03 cannot_connect_now`, and a full one answers `53300 too_many_connections`. Both
refusals usually clear by themselves, and the client has sent no statement yet. The documentation of
`connectRetrySchedule` gives a socket error, `connectTimeout` and SQLSTATE class `08` as examples of what it retries,
and these two seem to me the same kind of failure.

### What do you see instead?

```
socket closed: connected, after 3 connection(s)
57P03: failed with UnknownError, after 1 connection(s)
53300: failed with UnknownError, after 1 connection(s)
```

For the two codes `error.isRetryable` is `false`, and the client makes no second connection.

PostgreSQL 18.7 gives the same result. The client fails on its first attempt, with `sorry, too many clients already`
where every connection is taken, and with `the database system is starting up` during a start. The same server accepts
connections a few seconds later. Where the server is still off, the client retries, and connects once it is up.

### Additional information

`@effect/sql-mysql2` gives a `ConnectionError`, which is retryable, for a full server (`1040`). #11994 names `57P03`
among its follow-ups.
