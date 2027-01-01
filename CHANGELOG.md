# Changelog

What a user of the library notices from one release to the next. [The README](README.md#status) says what a minor and a
patch may change before 1.0.

Each release says whether it migrates the runtime's tables, and then what to do **before you update**, what is **new**
and what is **fixed**. A release that migrates the tables gives the time that its migration takes on 100,000 entities,
and is deployed as [the operator's page](docs/guide/operator.md#a-new-release-of-the-library) says.

## 0.2.0 (not published yet)

Traces and metrics of what the entities do, and a server on PostgreSQL that refuses to start on the wrong tables.

**Tables:** it migrates none.

### Before you update

- **PostgreSQL, where the `search_path` of the server's role names a schema that the role may not use:** if that schema
  holds tables of the runtime, `launch`, `createTables` and `check` now die, unless the tables that the role may use
  come first. PostgreSQL passes over such a schema in silence, so a server of 0.1.0 may run on the tables of a later
  one. [More on the schema](docs/guide/operator.md#the-schema-that-holds-the-tables).
  - First find the schema that the server of 0.1.0 runs on. `SELECT current_schema()` names it, asked as the server's
    role and with the server's settings of the connection, which may set the path too.
  - If your entities are there, take the schema that the role may not use out of the `search_path`. Do not grant the
    role `USAGE` on it, since PostgreSQL would move the server to its tables at once.
  - If your entities are in the schema that the role may not use, stop the server, and have the owner of that schema
    grant `USAGE`. What the server stored meanwhile stays in the other schema.
- **PostgreSQL, where the first schema of the `search_path` holds no tables of the runtime:** a `launch` now dies if its
  role may write such tables in another schema. In 0.1.0 it made an empty set of tables, and served none of the entities
  stored. If the path is wrong, set it back. If the role is meant to have two sets of tables, run `createTables` once
  under the new path.
- **An application that already exports the traces or the metrics of Effect:** those of the runtime now go out too. The
  spans show the ids of your entities, the parameters of keys, and the error that a call, a run or an entity died of.
  They show no state and no message.
  [What the runtime records](docs/guide/operator.md#what-the-runtime-records).
- **An alarm on the log:** each suspension of an entity is now logged as an error, so the alarm may ring where it was
  silent.
- **Tests with `rehearse` in which the database fails, as by a trigger of yours:** a test that was green may now fail.
  - A step that the database fails now fails the act or the run that it is a part of. In 0.1.0 an `advance`, a `fire`, a
    `restart` or a `transaction` went on, and told nothing. A run whose send failed so now ends with the failure of the
    database, and in 0.1.0 ended with `Unanswered`.
  - A `run` of an operation that has ended, but whose end the database failed to store, now stores the end and calls no
    runner. In 0.1.0 such a `run` called the runner again, and a message that the runner sent could be applied twice.

### New

- **Traces and metrics.** The runtime records spans of what each entity does, and three metrics: the suspensions, how
  late the timers fire, and the operations under way. Effect's own layers export them, and with no such layer they stay
  in the process. [How to export them](docs/guide/operator.md#what-the-runtime-records).
- **A field set to `undefined` is stored as left out**, as `Schema.optional` lets a program set it where TypeScript runs
  without `exactOptionalPropertyTypes`. In 0.1.0 such a field was a defect, which failed the call of a caller, and
  suspended the entity where its own work brought the field. Some cases are still a defect, as a field within an
  `Option`. [The design](docs/design.md#the-tables) lists them, under What JSON holds.

### Fixed

- **PostgreSQL, after a failover:** a call that the server refuses since it takes no writes now fails with
  `Unavailable`. In 0.1.0 such a call died of a defect.
- **PostgreSQL, where a session hangs in the middle of a step:** a new `launch` no longer stops the server that it is to
  replace. The launch logs a warning and tries again until the session ends, whatever `statement_timeout` or
  `transaction_timeout` its role has. [How to end such a session](docs/guide/operator.md#a-session-that-hangs).
- **Many operations that wait for one suspended entity no longer slow the whole server.** In 0.1.0 each tried its `send`
  again at every `retry` of `launch`, in a transaction. Each now waits for the resumption, and one whose receiver has a
  program that is not deployed waits for the deploy.
  - If you raised `retry` to lighten that load, you can take it back to its default.
    [What `retry` still does](docs/guide/operator.md#how-often-a-wait-is-tried-again).
  - A process that a newer launch replaced may learn of it later than before, at its next sweep, where nothing else of
    the process writes.

## 0.1.0 (2026-12-31)

The first release.

**Tables:** it makes them, and migrates none.

### New

- A program as pure functions: `program` with its schemas, `init`, `update`, `work`, `operations`, `project`, `indexes`
  and `migrations`.
- The runtime on SQLite and on PostgreSQL: `launch`, `deploy`, the calls of a handle, `runtime.transaction`, and the
  outbox.
- The calls of an operator: `check`, `createTables`, `inspect`, `suspended`, `resume` and `reindex`.
- The tests of a program, with no database to set up and no clock: `rehearse`, `projectionViolations` and
  `migrationViolations`.
