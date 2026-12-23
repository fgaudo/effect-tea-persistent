# A draft for Effect

An issue for [Effect-TS/effect](https://github.com/Effect-TS/effect), which only the owner posts. A session that did not
write it ran it on 4.2.2 with Effect alone, on 2026-12-23. A search that day found no issue on it, and one pull request
that names it as work left. The draft leaves this file once it is posted or dropped.

The empty table that `Migrator` leaves after a first run that fails needs no issue. The next run uses the table, the
documentation puts only the migrations in the transaction, and a caller's own transaction leaves no table.

Two other bugs of the fourth hunt come from outside, and need no draft. Bug 200 is
[Effect-TS/effect#11709](https://github.com/Effect-TS/effect/issues/11709), mended in 4.2.2. Bug 193 comes from SQLite:
3.46.1 reads some decimals one bit off, and 3.53.0 wrote that reading anew.

## A server that is starting or full is not retryable

Title: `@effect/sql-pg: connectRetrySchedule gives up on a server that is starting (57P03) or full (53300)`

### What version of Effect is running?

`effect@4.2.2`, `@effect/sql-pg@4.2.2`, Bun 1.4.5. `main` has the same `classifySqlState`.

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

`connectRetrySchedule` retries while `error.isRetryable`. `classifySqlState` of
`packages/sql/pg/src/internal/sqlError.ts` gives a `ConnectionError` for class `08`, and an `UnknownError` for these
two, so the schedule gives up on them. The documentation of the schedule names no code but class `08`, so this is a gap
more than a broken promise. #10789 asked for the schedule, and #10792 added it.

Would you take `57P03` and `53300` as a `ConnectionError`, with the server's own error as the `cause`? With that change
alone, the script prints what is expected.

#11994 left the class of `57P01`, `57P02` and `57P03` for a decision of its own, since a new class changes behavior on
every code path. `57P03` and `53300` are narrower than that. PostgreSQL raises them only while it admits a connection,
in `backend_startup.c`, `proc.c`, `procarray.c`, `miscinit.c` and `postinit.c`. No statement has been sent by then, so a
retry repeats nothing. `57P01` and `57P02` end a session that may have run a statement, and this issue does not ask for
them.

The MySQL client already takes a full server as a `ConnectionError`, since `mysqlConnectionErrorCodes` holds `1040` and
`1203`. Where a limit never clears, the schedule bounds the retries, as it does for a server that cannot be reached.
