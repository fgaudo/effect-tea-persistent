# Changelog

What a user of the library notices from one release to the next. [The README](README.md#status) says what a minor and a
patch may change before 1.0.

Each release says first whether it migrates the runtime's tables, with the time that its migration takes on 100,000
entities. A release that migrates them is deployed as
[the operator's page](docs/guide/operator.md#a-new-release-of-the-library) says.

## 0.2.0

**Tables:** it migrates none.

- The runtime records spans of what each entity does, and three metrics: the suspensions, how late the timers fire, and the
  operations under way. It logs each suspension as an error. An application exports them by Effect's own layers, as
  [the operator's page](docs/guide/operator.md#what-the-runtime-records) says, and with no such layer the spans and the
  metrics stay in the process. An error line that did not come before now does, so an alarm on the log may ring.
- On PostgreSQL a `launch` dies where the first schema of its `search_path` holds no tables of the runtime, and its role
  may write those of another schema. It made an empty set there before, and the server served none of the entities stored.
  Where one role is meant to have two sets of tables, run `createTables` once under the new `search_path`.
- On PostgreSQL a `launch` dies where its `search_path` names a schema that holds tables of the runtime and on which its
  role lacks `USAGE`, unless the tables that it may use come first. So do `createTables` and `check`. PostgreSQL passes over
  such a schema, so the server ran on the tables of a later one, or on an empty set that it made. The owner of the schema
  grants `USAGE`. Where those tables are another application's, set the `search_path` to your application's own schema
  alone. So an application whose path names the other schema first, and which ran on 0.1.0, changes its path before this
  release.
- On PostgreSQL a call that the server refuses since it takes no writes, as after a failover, fails with `Unavailable`. It
  was a defect.
- A field that a program sets to `undefined`, as `Schema.optional` lets it where TypeScript runs without
  `exactOptionalPropertyTypes`, is stored as left out. It was a defect, which failed the call of a caller, and suspended
  the entity where its own work brought the field. It still is one where the field lies within any other object than a
  record, an array or an instance of a class of Schema, as within an `Option` or a `Map`. It is one too where the schema
  itself writes the `undefined`, as `Schema.OptionFromNullishOr` writes `None`, and where a schema writes as `null` another
  field left `undefined`, as `Schema.toCodecJson` does.
- On PostgreSQL a `launch` beside a step whose session hangs no longer stops the server that it is to replace. It logs a
  warning and tries again, until the session ends, whatever `statement_timeout` or `transaction_timeout` its role has.
- An operation whose `send` meets a suspended entity waits for the resumption, and no longer tries at every `retry` of
  `launch`. An operation whose `send` or `create` names a program that is not deployed waits for the deploy alike. Each
  try was a transaction, so one suspended entity that many operations waited for slowed the whole server. A process
  that a newer launch replaced may so learn of it later than before, at its next sweep, where nothing else of it writes.
- In a rehearsal, a step that the database fails, as by a trigger of the application's, fails the act or the run that it
  is a part of. An `advance`, a `fire`, a `restart` or a `transaction` went on and told nothing, so a test that was green
  may now fail. A run whose send the database failed ended with `Unanswered`, and ends with that failure.
- In a rehearsal, a `run` of an operation that has ended, where the database failed the step of that end, stores the end
  and calls no runner. It called the runner again, and a message that the runner sent could be applied twice. A test that
  waits for that second call may now fail.

## 0.1.0

**Tables:** it makes them, and migrates none.

The first release:

- A program as pure functions: `program` with its schemas, `init`, `update`, `work`, `operations`, `project`, `indexes`
  and `migrations`.
- The runtime on SQLite and on PostgreSQL: `launch`, `deploy`, the calls of a handle, `runtime.transaction`, and the
  outbox.
- The calls of an operator: `check`, `createTables`, `inspect`, `suspended`, `resume` and `reindex`.
- The tests of a program, with no database to set up and no clock: `rehearse`, `projectionViolations` and
  `migrationViolations`.
