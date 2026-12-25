# Open questions

This file holds what is not decided on the code since the restart of 2026-11-21. Each question names the code it
rests on as it stands now, and says what would decide it: a test, a step of the [roadmap](roadmap.md), a release of a
dependency, or a program with a requirement that no example has yet. A question leaves this file when a test, a
sentence of [`design.md`](design.md) or a step of the roadmap decides it.

## For the owner

What only the owner decides, as [`AGENTS.md`](../AGENTS.md) lists under Deciding. A question gives the agent's choice
first, what each answer changes for a user of the library, and whether it can be undone. It names the step of the
roadmap that waits for it.

- **Is the library also for an application whose records and entities change together?** The agent's choice is yes. Both
  trials of 2026-12-25 refused the library first of all since a row and an entity, or two entities, change in two
  transactions. A yes adds `runtime.transaction`, within which a `create` and a `send` commit with the application's own
  rows, and two lines leave What it is not for in the README. A user then writes no mark, no reconciliation and no saga
  for what a caller asks. The user writes in the boundary the rule that joins two entities. The user also keeps each
  transaction short, since its entities wait for it, and on SQLite the whole application. The user writes the rows so
  that a transaction run again does not double them, and may meet a deadlock on PostgreSQL. A no leaves the library as
  it is, and the guide teaches the mark, a column that says that the entity of a row is still to be told. Before the
  first release a yes can be undone, and after it only by breaking who uses it. A no can be reopened at any time. Step
  92 of the [roadmap](roadmap.md) waits for the answer. Fable has reviewed the design, and what its review broke is
  corrected there, but not built yet.

## Storage and reading

- **The codes of a server that starts or is full.** `passing` of `src/storage/tables.ts` holds `57P03` and `53300`,
  since Effect's driver says that neither may be retried.
  [Effect-TS/effect#12268](https://github.com/Effect-TS/effect/issues/12268) reports it for a connection that the server
  refuses, and the comment of `passing` cites it.
  - A release of Effect that answers the issue would decide it. The two codes leave `passing` only if they may also be
    retried on a session already open, where a pooler may send them.
- **The order of the fields of a projection.** `canonical` of `src/program.ts` sorts the fields of every object, and a
  step compares the canonical text of its projection with the one before to decide whether it writes a row of the
  outbox. The columns are `TEXT` on both dialects, so PostgreSQL does not reorder what it holds. The test
  `an operation is the same whatever the order its schema writes its fields in`, of `src/machine.test.ts`, holds the
  order for work, and no test holds it for a projection.
  - A test of a step whose projection differs from the one before only in the order of its fields, which expects no
    row of the outbox, would decide it.
- **A query that pages across `reindex`.** A row no step changes is given once, on one page. `reindex` writes the rows
  of a program again with no step, after a deploy that changed an index, so a caller that pages across it may be
  given a row twice or not at all.
  - Whether the guide says that a query paged across such a deploy may repeat or skip a row, or a test that pages
    across `reindex` and counts the rows given, would decide it.
- **A set of tables the `search_path` no longer names.** `onFirstSchema` of `src/storage/tables.ts` dies where a schema
  further on the `search_path` holds the tables. A launch whose `search_path` no longer names the schema that holds
  them, as `runtime` alone where the tables are in `public`, finds no history and makes an empty set of tables, with
  no error. It would be decided by:
  - whether a launch dies where any schema of the database but the first holds `effecttea_migrations`, and what that
    costs an operator who keeps a copy of the tables in another schema;
  - a test of `src/storage.test.ts` on PGlite of the case.
- **Generated cases of a migration.** A case of a migration is recorded by hand, with the JSON a version wrote and the
  JSON the next one reads, and `src/testing.ts` checks the cases. A changed migration that keeps every recorded case
  is not seen. That a row of an older version is still read at the program's version needs no recorded reading. A
  generated value of the older version, migrated and decoded, must not die. But an arbitrary of an older version's
  JSON is a shape of that version kept in the tests for as long as the migration. It waits for a program whose
  migrations a change could break unseen. It would be decided by:
  - a program with a migration of many branches, whose recorded cases a change could keep while it reads other rows
    otherwise;
  - what an arbitrary of an older version costs to keep, next to the cases recorded of it.
- **The readings of an entity as a stream.** A handle gives one reading at a time, by `readAfter(id, step)`, and a
  screen that asks over HTTP takes one at a time. A boundary that pushes, over a socket or by server-sent events, would
  loop over `readAfter` for as long as its connection stands. No example has such a boundary. It would be decided by:
  - a boundary that pushes, and what it writes around `readAfter` to do so.
- **A screen that creates its entity, or counts down to a deadline.** The guide's page on [a screen](guide/screen.md)
  says in prose what each does, since no screen of the examples does either. A reader of the page built both on
  2026-12-22, for the waiting list of a restaurant, and guessed what the prose now says. It would be decided by:
  - an example whose page does both, from which the guide would cut its code.
- **A reading that waits across a deploy that changes `project`.** `reindex` writes a row again and leaves its
  step, so a reading that waits is not answered, and its caller holds the projection of the version before until a
  step changes the projection. The closing of the old process interrupts its readings, and a caller that asks
  `readAfter` again with the same step waits again. A caller that asks `read` is given the new row. The guide's page on
  [a screen](guide/screen.md#a-page-left-open-through-a-deploy) says so. It would be decided by:
  - a program whose open pages must show a new `project` with no step and no reload, and whether `reindex` then ends
    the waits of the rows it changes, by a count of its own on the row.
- **A record of every step.** The outbox writes a row only for a creation and a step that changes the projection, as
  `src/runtime.outbox.test.ts` checks. A message that is rejected writes no row, and neither does a message that
  changes the state and leaves the projection as it was. A rejection is not lost to the application, since its sender
  is answered `Rejected`. A fact of the state that must reach other systems is shown in the projection. What no
  application can make up for later is the past. A program deployed without the outbox writes no row, and a reader
  deletes the rows it handled, so a new read model cannot be built from the steps before it. Event sourcing keeps
  every step by construction. It waits for a program that needs a read model of a past it did not publish. It would
  be decided by:
  - a program whose new read model must hold steps that no row of the outbox holds;
  - whether such a record is the outbox written at every step, or a table of its own;
  - what the record costs a step: a row more in each transaction, and the message stored for every step.
- **A reading of one snapshot beside a step, on a pool of PostgreSQL.** `inspect`, `suspended` and each entity of
  `check` read their rows in `snapshot` of `src/storage/held.ts`, which begins at `REPEATABLE READ` on PostgreSQL, so
  that a step that commits meanwhile is read whole or not at all. A page of `query` beside a step is tested on the
  CI's server, in `src/postgres.test.ts`, and no test runs those three readings beside a step on a server.
  - A test of `src/postgres.test.ts` that holds a step between two of its statements while `inspect` reads the
    entity, and finds the step read whole or not at all, would decide it.
- **Orders of the storage no test holds.** Three premises of the read model rest on an order of the code that no test
  fails without. A step writes its entity's row before its projection, and `reindex` locks the rows of a page of entities
  with `FOR UPDATE` before it writes their projections, so the two close no cycle of locks. Every event writes its row of the
  read model in the same transaction, and a caller is answered only once its step has committed, so a read after the
  answer finds the row. And `reindex` passes over an entity whose projection's encoding dies, as it passes over one
  whose state or index dies, which `src/storage.test.ts` tests. It would be decided by:
  - a test of `src/postgres.test.ts` that holds a step after the update of its entity's row while `reindex` runs;
  - a test that checks after each history that every row of the read model is the projection of the stored state,
    and a test that reads after an answer while the commit is held;
  - a test of `src/storage.test.ts` whose projection's schema refuses to encode a state.
- **The replies and the answers of ended runs, left to the sweep.** The step that ends a run deletes what other entities
  stored for it, in `effecttea_replies` and `effecttea_answers`, by an index of the sender on each. The sweep deletes
  the same rows where that step missed them. The sweep alone would take out two deletions of each operation, the two
  indexes, and `ended` of `Written` in `src/machine.ts`. Under `sweep: 'none'` the rows would then stay until an
  operator's `expire`, and an `expire` beside sends that never pause would have more to delete at each batch. It would
  be decided by:
  - the cost of a step that ends an operation, with and without the two deletions, in `spikes/runtime-cost.test.ts`;
  - whether `expire` ends beside a steady flow of operations that send.
- **An index a program no longer declares.** `indexed` of `src/storage/projections.ts` makes an index of
  `effecttea_projections` for each index a program declares, and an index the program drops, or declares again with
  another type, is left. The comment of
  `indexed` in `src/storage.ts` says that the index left costs nothing. Each index is over every row of the table,
  with no `WHERE`, so every write of a projection, of any program, still keeps it. It costs writes and room, and
  changes no answer.
  - A reading of the cost on each dialect, and a comment or a drop of the index that follows it, would settle it.

## Running

- **A boundary's clock against the runtime's, for a reply's `keep`.** A caller's reply is kept for the window its
  boundary gives, counted on the runtime's clock alone. A boundary counts its protocol's retries on its own clock, so
  a skew between the two clocks shortens or lengthens the window by that skew. A window shortened past a retry applies
  its message twice. It would be decided by:
  - a rule of the guide that a boundary adds the skew it allows to its `keep`;
  - or a measure of the skew between the hosts of a boundary and of a runtime that the library supports.
- **A runtime under a clock moved by less than a millisecond.** The runtime reads its time from `DateTime.now`, and
  the live clock gives `Date.now()`, which is whole. `TestClock.adjust` adds its duration unrounded, and the JSDoc of
  `Clock` promises no integer. So a runtime under a `TestClock` moved by `Duration.micros(1500n)` hands the machine a
  time between two milliseconds. A timer armed from it is a defect of `checkWork` in `src/machine.ts`, where a
  rehearsal moves by whole milliseconds alone. It would be decided by:
  - a test of the runtime under `TestClock.adjust(Duration.micros(1500n))` that arms a timer from the time of a
    message;
  - a guard that floors the time where `owned` of `src/process.ts` reads it, or refuses a clock that is not whole.
- **An older release of the library launched on tables a newer release migrated.** The newest launch holds the
  database, whatever release of the library it runs. A release rolled back launches after the newer one, and steps
  on tables the newer one migrated, since `tablesMade` of `src/storage/tables.ts` makes `check` die there and a launch
  does not. The storage has one migration today, so no release meets the case yet. It would be decided by:
  - the first migration after `0001_tables`, and whether a launch dies where `effecttea_migrations` records a
    migration it does not have, as `check` does.
- **A launch that waits for a step whose connection hangs.** On PostgreSQL a launch takes alone the advisory lock
  that every step shares, by `raise` of `src/storage/tables.ts`, and so waits for each step under way. A step whose
  connection hangs with its transaction open holds the launch until the server ends that session. It holds its
  entity alike today. No test holds a launch against such a session, and no time bounds the wait. It would be
  decided by:
  - whether a launch gives up after a time, as by a `lock_timeout`, and dies, so that its platform starts it again;
  - a test on the CI's server of a launch beside a session left idle in its transaction.
- **A run that sends again at every `retry` to a suspended receiver.** A run whose receiver is suspended, or not
  deployed, sends again every `retry`, 50 ms by default, by `answered` of `entitiesOf` in `src/process.ts`, and each
  send is a transaction of the receiver. A resumption or a deploy in its process ends the wait sooner. Since one
  runtime holds a database, every resumption is in that process, save one whose commit was given as failed, of which
  the process acts on nothing. So the sends at each `retry` serve that case alone, for as long as an operator takes.
  It would be decided by:
  - whether the step the waker owes after such a commit tells the senders, so that a run waits for the signal alone;
  - a spike of `spikes/runtime-cost.test.ts` with a thousand runs that wait for one suspended receiver.
- **A droppable operation dropped, whose finalizer still acts.** A step that drops or changes a droppable operation
  leaves its interruption to the hand of `src/runtime.ts`, and waits for none of its finalizers. A droppable
  operation acts on nothing and sends nothing, so nothing the library keeps is touched, and its late completion is
  offered under an incarnation no step draws again. A runner declared droppable that acts in its finalizer would act
  beside the next step. It would be decided by:
  - whether a runner may be declared droppable and act in its finalizer, which no type and no check refuses;
  - whether a step waits for the finalizers of the operations it drops, at the cost of a wait in its transaction.
- **A wait whose operation, run again, sends elsewhere.** A step that answers an operation `Suspended` stores its
  wait, and `suspended` lists it while the run that sent holds, by `waitingOf` of `src/storage/entities.ts`. An
  operation run again after a crash keeps its incarnation, and may send to another entity than the first time, since
  what it sends is its own effect's. Its wait stays listed under the first receiver until that receiver's suspension
  ends. No test reaches the case yet. It would be decided by:
  - a test of the runtime whose operation sends to one entity, crashes, and sends to another once run again;
  - whether an operator is misled by such a wait, or reads it as the history of the run;
  - whether a run's wait could be dropped by the run's next send, at the cost of a write per send.
- **A run that closes the scope of its own runtime.** The closing waits for the fibers of the runs, the one that asked
  for it among them. So a runner that closes the scope after its first yield hangs the closing for ever, as a fiber of
  Effect that closes a scope it lives in. A review showed it on 2026-12-24, before and after step 89. It would be
  decided by:
  - a program with an operation that stops its own server, where a signal of the host does not serve;
  - whether the finalizer interrupts the fiber that asked and does not wait for it, or a line of `design.md` forbids it.
- **A send given up while it waits for its lock.** A send that waits for another step of its entity in the process ends
  as its caller gives up. The wait for the lock of the database is inside the region no interruption divides, in
  `step` of `src/process.ts`. On 2026-12-22 `Effect.timeoutOption(send, 200)` ended after three seconds, while a
  transaction that is none of the runtime's held SQLite's writer, and the message was applied. It would be decided by:
  - whether a boundary that bounds its caller's wait needs the send to end before its transaction begins.
- **A page of many late timers.** `due` of `src/storage/entities.ts` reads every timer due to give the first 256 by id.
  With 100,000 timers late, as after a long stop, a page took 70 ms on SQLite, before the 256 transactions that fire
  it. A page by the time would read 256 timers alone, but an entity whose timers catch up would hold back the later
  ones. It would be decided by:
  - a program with that many timers late at once, and what the pages add to the time its timers take to fire.
- **One entity's queue holds back the timers of a program.** The waker waits for the owner of each entity in turn. With
  5,000 sends at once to one entity whose timer was due, the timer of another entity rang 0.8 s late on SQLite and
  11.4 s late on PGlite. The design promises only that timers that catch up, and restarts, hold back no other timer. It
  would be decided by:
  - a program that bursts so on one entity, or a round that passes over an entity whose owner is held, at no cost in
    fibers.
- **`settled` where the database fails for a while.** It dies of the bare `SqlError` of its own reading, where the
  waker reads again after `retry`. It would be decided by:
  - whether a test that breaks the database wants `settled` to wait for its return, or to be told.
- **A sweep on PostgreSQL with no statistics.** `expire` read every reply past its time for each batch of 256: 100,000
  replies on one entity took 8 s on PGlite, and 1 s after `ANALYZE`. A server's autovacuum gathers statistics by
  itself. With no statistics the planner may also run the selection of a batch again for each row, as a nested loop, so
  one transaction of `expire` deletes more than a batch: 257 replies in one, on PGlite. It would be decided by:
  - a measure on a server, right after a burst of replies and before its autovacuum, beside a selection that is run once,
    as a materialized one.
- **A resumption of an entity with thousands of messages.** It handles the whole mailbox in one transaction, and each
  message computes the work again: the machine alone took 2 s for 1,000 messages, each of an operation under way. It
  would be decided by:
  - a program that holds so many operations in one entity, which the guide could advise against.
- **An answer read before the lock.** `send` and `create` of `src/process.ts` read the kept answer of an operation
  before their step. A commit that a server still ends once its connection has dropped may keep a `NotFound` after that
  reading, and the run is then given `Accepted` where another creator came between. It would be decided by:
  - a test on a server that drops a connection during its commit.
- **A world that did not end once, on a server.** In the sixth hunt a drawn world took more than the 30 seconds that a
  player allows, on PostgreSQL 18, beside three other reviewers. Some 370 replays of it ended, 330 of them under load. It
  drained into a deploy of a new version, which no drawn world does before step 89. It would be decided by:
  - a long search on a quiet server once step 89 is done, and `pg_stat_activity` read while a world hangs.

## Programs

- **The id of another entity in an example's flags.** The booking's `event`, the ride's `bike` and the parcel's `depot`
  are each a `Schema.String`. An empty one is accepted at the creation, and the operation that sends to it dies and
  suspends the entity. [`examples/transfer`](../examples/transfer) uses `Id`, which refuses it as it enters. It would
  be decided by:
  - whether an example's boundary, which decodes a caller's id with `Id`, is the place that refuses it, or its flags.

- **`Schema.optional` where TypeScript runs without `exactOptionalPropertyTypes`.** The declaration then compiles, and
  a field set to `undefined` is a defect of the state or of the message, as JSON holds no `undefined`. With the option,
  as here, the compiler refuses the schema. No page names the option. It would be decided by:
  - whether the guide asks for the option, or `isJson` of `src/program.ts` takes a field that `JSON.stringify` leaves
    out.
- **A state that a new schema decodes and does not encode back.** `check` passes such an entity, since it only decodes
  the state. Each message to the entity then dies, as the state it leaves does not encode. The sixth hunt showed it by
  `Schema.NonEmptyString` decoded to `Schema.Trim`, on a stored text of spaces, which no user is likely to write. It
  would be decided by:
  - a schema that a user would write and that does the same, for which `check` would encode the state back.
- **What `check` says of an at-most-once operation.** Its doc comment says that it covers the `unknown` of such an
  operation. The activation makes the message and `update` does not handle it, as [`design.md`](design.md) says, so an
  entity that `check` passes may suspend at its deploy. It would be decided by:
  - whether `check` steps that message too, or its comment and the guide's page for an operator say that it does not.
- **An entity that a run creates, in a rehearsal.** `world.create` gives the `Member` of an entity it creates, and dies on
  one stored already. So no call gives the `Member` of an entity that a runner or a handle created, and its operations
  cannot be run or answered. It would be decided by:
  - a scenario whose operation creates an entity that works, and the name of the call that finds it.
- **The length of a request id behind a prefix.** `RequestId` takes what a handle takes, and its comment advises the
  caller's identity before the id. The two together may pass 256 bytes, which is then the caller's defect and no bad
  request. [`examples/parcel`](../examples/parcel) bounds the caller's part by itself. It would be decided by:
  - whether the comment says so, or a schema takes the prefix.
- **New work for the entities nothing touches.** An entity that holds no operation meets a new version at its next
  transaction, as [`design.md`](design.md#what-a-deploy-may-change) says. So work that a new version adds to a stored
  state never starts on an entity that holds no timer and that no one sends to. No call of a handle activates every
  entity: `reindex` writes the read model alone. Activating each entity at every deploy would cost every launch a
  transaction for each entity stored. It waits for a program whose new version gives such entities work. It would be
  decided by:
  - whether an operator's call activates every entity of a program once, as `reindex` writes every row;
  - what that call costs beside the steps, for a program of many entities.
- **A rehearsal in a browser.** The machine computes the digest of an idempotency key with `createHash` of
  `node:crypto`, in `src/machine.ts`, so the machine runs only where that module is. `rehearse` and the runtime both
  run on Bun, which implements it, and no rehearsal in a browser is planned.
  - A requirement to rehearse a program in a browser would decide it, with a digest that the Web Crypto API
    computes, which is asynchronous.
- **A service that caps an idempotency key below 43 characters.** A runner of `IdempotentDigest` is given the digest
  of its key, 43 characters of unpadded base64url. Stripe caps a key at 255, and a service a program calls may cap it
  lower.
  - A service a user's program calls whose cap is lower than 43 would decide it, with a digest of fewer bits.
- **Two idempotency keys with one digest.** The digest of a key is its SHA-256, so two keys that share a digest would
  reach a service as one request. The 256 bits of SHA-256 leave the collision out.
  - A collision of SHA-256 found in public would decide it, with a move to another function.
- **An `Entities` a runner keeps from another run.** A droppable runner whose services hold `Entities` does not
  compile, and the runtime gives `Entities` only to a run of an operation. A runner can still keep an `Entities` of
  another run in a variable, which no type sees. `entitiesOf` of `src/process.ts` reads whether the run is droppable
  from the run that made the `Entities`, so a droppable runner that sends through a kept one would not die, and would
  send under the other run's key.
  - A test of a droppable runner that sends through an `Entities` kept in a variable would show what the runtime
    does, and whether the guide warns of it.
- **The id of its entity, given to no piece of a program.** `init` is given the flags and the time, `update` the
  message and its `meta`, and a runner the operation. A service that must know the entity, or a key that outlives a run,
  needs the id, so a program carries it in its flags and its state. The boundary of `examples/parcel` gives one id
  twice, once as the id and once in the flags, and nothing checks that the two are equal. Both applications of the
  trials of 2026-12-25 did the same, one for a key of a letter that outlives a run. It would be decided by:
  - whether a runner is given the id beside the operation, as it is given the idempotency key;
  - whether a program would then hold in its operation less than what its runner acts on.
- **One projection for every reader.** A program has one projection, which the staff, the customers and the outbox all
  read, and an index reads nothing else. In the trials of 2026-12-25 the names of leaseholders, and of the staff who
  acted, stood in it, since the staff read them, and so in the rows of the outbox. Each boundary picked by hand the
  fields that the public reads. [`design.md`](design.md#reading) chose that nothing is queried that a caller cannot
  read, and that a boundary leaves out what a caller is not shown. It would be decided by:
  - whether a reader of the outbox outside the application may see what the staff see;
  - whether an index may read the state, so that a value is searched and not published.
- **A query with no `or`.** The criteria of a query must all hold. In the trials of 2026-12-25 a list of the jobs in one
  of three stages took three queries, whose pages do not join. An index that gives whether a job is in the list serves
  it with one. It would be decided by:
  - a list whose values the caller chooses, which no index can name beforehand;
  - whether a criterion takes several values, as `is: 'in'`, and what its order and its pages cost on each dialect.
- **A defect in one work of an entity that has many.** A defect in an entity's own work suspends the entity whole. In
  the trials of 2026-12-25 a grave held its leases, its burials and its letters, so that a runner of a letter that dies
  stops the burials of that grave until an operator resumes it, and the board has none. No runner died in the trial. It
  would be decided by:
  - whether the guide says that a runner of work the rest does not need gives each failure as a message;
  - a program whose runner dies all the same, and what its other work could safely do meanwhile.
- **A defect written for each internal message that cannot arrive.** `update` handles every message in every state, so
  each internal message has a branch that is a defect. The parcel of `examples/parcel` has thirteen of them, about a
  third of its `update`. effect-tea writes them alike. It would be decided by:
  - whether a form that names the state each internal message belongs to keeps the types of `update`, and reads better
    in the parcel and the ride;
  - whether effect-tea takes the same form.
- **The type a migration is given.** A migration takes a `Json` and first narrows it to an object, with a cast in
  `examples/rental/bike.ts` and `examples/parcel/parcel-migrations.ts`. A state is always an object, and an operation
  or a projection may be another JSON. It would be decided by:
  - whether the migration of `state` alone is given an object, or each kind the JSON its schema encodes to.
- **An act of a rehearsal interrupted in the instant it tells.** A test that interrupts an act as the act is about to
  fail with a suspension is told by neither the act nor the next one. In 15,000 drawn orders 2 lost one. A mending that
  puts back what the exit of the act does not hold lost none, and no gate held it in a test. It would be decided by:
  - a test that a gate decides, or a user whose test loses a suspension so.
- **A rehearsal's crash and an operation that sends another message after it.** A run of an operation after a crash
  that sends another message under a name it used is given the first message's reply, and the receiver holds the
  first message alone. An operation that reports what it sent in its completion then says what the receiver does not
  hold, with nothing reported. A rehearsal runs the operation again at a crash, so a test is where this is found at the
  least cost. A rehearsal that failed the test would refuse what the runtime allows. It would be decided by:
  - whether the maintainer wants a rehearsal to be stricter than the runtime on what it can see;
  - whether a program has a use for a message rebuilt otherwise after a crash, as one built from the clock.
- **A source that gives each item once.** A boundary acknowledges an item once its answer is stored, and the source
  gives the item again until then. A source that keeps nothing, as a socket, gives no item again, so an item in flight
  at a crash of the boundary is lost whatever the boundary does. It would be decided by:
  - a program fed by such a source, and what its domain loses with an item;
  - whether the boundary writes each item to a table of its own before it sends it, and reads that table as the
    source, at the cost of a write for each item.

## The surface

- **The checks of the guide's code and of the quick start read only the blocks fenced `ts`.** The tests of
  `src/form.test.ts` take the blocks fenced exactly `ts`, by the patterns at lines 432 and 451. A block fenced
  `typescript` or `tsx`, or `ts` with an info string, is compared with no example and passes. No page holds such a
  block today.
  - A test that makes the check a function of the text it reads, and gives it a block fenced `typescript` that no
    example holds, would decide it.
- **A defect a receiver gives to a sender does not say whose it is.** A receiver whose program dies on an
  operation's message gives the defect to the run, by `send` of `src/process.ts`, and the sender suspends on its
  operation with that cause. The cause is the receiver's own, as `Error: boom`, and names neither the receiver nor
  the message. An operator who lists the sender reads a defect that no code of the sender throws. A creation's
  defect given to an operation reads the same. It would be decided by:
  - whether the runtime wraps the cause with the receiver's name and id before it gives it to the run;
  - an operator's reading of such a suspension in a test of `src/runtime.talk.test.ts`.
- **Many senders suspended by one receiver's defect.** Each operation that sends a receiver a message the receiver's
  program dies on suspends its own entity, where one receiver suspended before. After the fix an operator resumes
  each sender. It would be decided by:
  - a deployment whose operator meets it, and whether `resume` then takes many ids, or a deploy resumes the senders
    whose cause is a receiver's.
- **A handle divided by who uses it.** A `Handle` of `src/process.ts` gives ten calls in one interface: a caller's
  `create`, `send`, `read`, `readAfter` and `query`, and an operator's `reindex`, `expire`, `suspended`, `inspect`
  and `resume`. A boundary that serves callers holds the operator's calls too. Whether a handle is divided into
  views is not decided. An operator's script holds no handle, since only a deploy gives one. So the server of
  `examples/parcel` answers the script on routes of its own, with a key and a client. Yet `suspended` and `inspect`
  only read, as `check` does. It waits for the release, since the surface changes. It would be decided by:
  - the boundaries of the examples, and which calls each uses;
  - whether a view is a type over one handle, or a value a deployment gives, so that a boundary cannot reach what it
    was not given;
  - whether `suspended` and `inspect` are functions of a program and an `SqlClient` that launch nothing, as `check` is.

## The project's tooling and process

A reading of effect-tea (`github.com/fgaudo/effect-tea`) on 2026-11-17 compared its tooling and its process with this
repository's. The site, the skill `guide-reader` and the names of the files of the tests came from effect-tea already.
A second reading on 2026-12-13, of effect-tea at its commit `17a4139`, after its 0.12.0, compared its engine and its
testing tools too. Steps 18 and 19 of the [roadmap](roadmap.md) take what it found for a rehearsal and for the
promises of the documents. The rest is not decided, and is listed here.

- **A lint of the deprecated APIs.** effect-tea fails `bun run lint` on any API marked `@deprecated`, by Oxlint's
  type-aware rule `typescript/no-deprecated`. This repository runs `tsc` alone, so a deprecation that a new release of
  Effect adds shows only when someone reads it. The lint would cost two dependencies of development and a step of
  `ci.yml`. It would be decided by:
  - a run of Oxlint with that rule on `src/`, `examples/` and `scripts/`, which says what it finds today;
  - whether `AGENTS.md` then forbids a deprecated API, as effect-tea's does.
- **A job that runs the tests at the newest Effect.** effect-tea runs, every night, the typecheck and the tests at the
  newest Effect its range accepts, so that a premise a new release breaks is known the day after it is published. This
  repository pins `effect` and every `@effect/` package at one version, 4.2.2, and its workflows run on a push alone.
  The job would update them together, as a move of Effect's version does, and a failure would be a lead for a move,
  not a red commit. It would be decided by:
  - whether `bun update` can move `effect` and the `@effect/` packages together to their newest release within the
    major;
  - whether the job runs the spikes too, since a spike checks a premise about Effect.
- **Effect's language service in the typecheck.** effect-tea typechecks with `@effect/tsgo`, which reports an effect
  left unused, a `yield*` missing, and an import that is not a namespace. Its rule `unstableApiUsage` fails on a module
  marked `@stability unstable`. The library imports `effect/sql` and `effect/encoding`, both unstable, and the
  examples import `effect/http` and `effect/http-api`, so that rule cannot be an error here. It could check instead
  that each unstable module `src/` imports has a spike of what the code rests on, which `AGENTS.md` asks and no
  check holds. effect-tea's `prepare` runs `effect-tsgo patch --typescript`, which changes TypeScript in `node_modules`,
  while `AGENTS.md` says that a dependency is never changed there. It would be decided by:
  - whether a patch of the compiler that only the typecheck runs counts as a change of a dependency;
  - whether the language service runs without the patch, and which of its rules this repository would keep.
- **The principles of an API.** effect-tea's `AGENTS.md` says that a function earns its place by doing what Effect
  alone cannot, that a type is Effect's or the library's and never half of each, and how a key of the library is
  named. This repository has no such rules for its three entries. It waits for the release, since the surface changes
  then. It would be decided by:
  - a reading of the three entries against those rules, before the surface is published.
- **A report of the API.** effect-tea's `bun run api` writes what each entry exports to a file of `api/`, with
  `@microsoft/api-extractor`, so that a commit shows a change of the surface that no one meant. Here the site's build
  fails on an export with no doc comment, and nothing shows an export added, removed or typed otherwise. The report
  would cost a dependency of development, which the owner decides. It would be decided by:
  - whether a test of `src/form.test.ts` that lists the names each entry exports holds enough, with no dependency;
  - a change of a type of the surface that such a list misses, after the release.
- **Advice on a bug that a program can go on from.** effect-tea's guide advises, under Rejections and defects, that a
  branch for such a bug returns the state with a command that reports the bug, and throws nothing. Here a defect on
  an internal message suspends the entity until an operator resumes it, so the choice weighs more than in a browser.
  The guide's third rule says only that an internal message that cannot arrive is a defect. It would be decided by:
  - a program whose `update` meets such a branch, as a completion that carries a value the program did not expect;
  - whether its state can hold the fact, as a status the projection shows or an operation that reports it.
- **The tests on Node.** effect-tea runs its tests on Node too, through a shim of `bun:test`, since browsers run V8.
  This repository tests on Bun alone. `./testing` imports `@effect/sql-sqlite-node`, an optional peer dependency, and
  the release, parked in the [roadmap](roadmap.md), runs a rehearsal on Node in a project outside Bun. It would be decided by:
  - whether a deployment runs the runtime on Node, or a browser loads more than a module of schemas;
  - whether the release's run on Node is a job of the CI, or the tests of `src/` run on Node too.
