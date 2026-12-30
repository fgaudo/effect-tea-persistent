# Changelog

What a user of the library notices from one release to the next. [The README](README.md#status) says what a minor and a
patch may change before 1.0.

Each release says first whether it migrates the runtime's tables, with the time that its migration takes on 100,000
entities. A release that migrates them is deployed as
[the operator's page](docs/guide/operator.md#a-new-release-of-the-library) says.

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
