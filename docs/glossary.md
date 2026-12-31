# Glossary

The words of [`design.md`](design.md), each defined once. A word used in a sense of Effect's says
so.

- **Activation.** The runtime reads an entity's state, incarnations and stored work, computes `work(state)`,
  compares it with the stored work, starts its operations and arms its timers. A process that closes starts no
  operation. An entity is activated in its first transaction of a launch, and again once the process forgets it, since
  the process remembers the last 10,000 entities it stepped. A deploy makes that transaction at once for an entity that
  holds an operation. An entity is activated too where the process runs no fiber of an operation it holds, and the
  operations the process runs go on.
- **Boundary.** The code that calls a deployment's `create`, `send` and `read` for a caller: it authenticates the
  caller, gives the sender, and makes each request id unique among the callers of an entity. The runtime trusts the
  sender the boundary gives, and `read` takes none.
- **Check.** `check(program, { limit })` reads every stored entity of a program, before its deploy, as an
  activation of the new program would, and gives the entities it would not run, with the cause of each. It launches
  nothing and writes nothing.
- **Crash.** The process dies at a point of the crash table. A transaction that fails rolls back, and stores
  nothing of its event.
- **Crossing.** A test that runs an actor's act at each yield of a step in turn: a second call, the end of an operation,
  a fire, a sweep, a deploy, the closing of the scope, a newer launch, or the interruption of the step's own caller. The
  table Who may act, and when, of [`design.md`](design.md#who-may-act-and-when) names the actors and the moments.
- **Defect.** What the program does that it should not: a function or a schema of its that throws, or a rule of the
  design it breaks. A defect on an inbound message fails its request alone, and is given to whoever sent the
  message. A defect in the entity's own work suspends the entity. A bug of the runtime's rolls back its transaction
  instead, and suspends nothing.
- **Delivery.** What a crash does to an operation, and what an idempotent one is given, declared by its runner:
  *idempotent*, run again with the same idempotency key, readable or as its digest; *at least once*, run again; *at
  most once*, not run again, its `unknown` message delivered instead; *droppable*, acting on nothing, run again, and
  interrupted when a step drops it or changes it.
- **Deploy, deployment.** `deploy(program, options)` gives a handle to one program's entities, under the program's name.
  The option `keep` says how long the replies to its callers are kept, and is required. The option `outbox` makes the
  program's steps write the outbox. A new version, a fix included, is deployed by a new process. So the deploy of a
  program in a runtime and the deployment of its version to production are one act, and the word names both.
- **Dialect.** The SQL a database speaks: SQLite or PostgreSQL, the two the storage speaks, in the same tables. A
  query finds and orders the same rows in both.
- **Door.** What the calls and the readings of one `runtime.transaction` pass, one at a time. The end of the
  transaction's body shuts it, so no call is stored in part.
- **Entity.** One long-lived thing with an id, an order or a booking, with one state, one mailbox and one message
  handled at a time.
- **Event.** What moves the machine: a message arriving, an operation completing or dying, a timer firing, a step, the
  process dying, an operator resuming.
- **Flags.** What an entity is created with, which `init` reads and nothing else keeps. `init` may reject the creation,
  and the entity is then not created.
- **Gate.** The one function of the storage that every transaction that writes passes. It refuses a transaction of the
  client, save for a call that joins one, and a process whose launch is behind, and alone gives what writes.
- **Handle.** What `deploy` gives: `create`, `send`, `read`, `readAfter` and `query` for callers, and `suspended`,
  `inspect`, `resume`, `reindex` and `sweep` for an operator.
- **Host.** What runs a process: the runtime, or a rehearsal. A host decides only when a run of an operation lives,
  when a round is taken, when a send is tried, and how long one with no reply waits. The process is the same under both.
- **Id of the database.** Twelve characters, drawn at random as the tables are made, that end every idempotency key. A
  copy of a database has the id of the original.
- **Idempotency key.** The entity's program and id, the operation's key and its incarnation, and the id of the database,
  given to an idempotent operation, which passes it to the service it calls. A restarted operation gets the same one. Its *digest*, 43
  characters whatever the id's length, is given instead to a runner declared with `operation.digest`.
- **Incarnation.** The number of a run of a key's work, drawn from one counter of the entity each time work starts
  anew under any key, so it never goes back. An internal message carries the incarnation of the work that sent it,
  and is dropped once the key's has moved on. An operation that no process has started has no run, and holds 0.
- **Index.** A pure function from the projection to a string, a number or a boolean, or null, named by the program
  and declared with its type, as `index.number(…)`. A query filters and orders by it. Its values are stored with the
  projection's row.
- **Join, joined.** A `create` or a `send` of a handle joins the `runtime.transaction` it is called within. What it stores
  commits with that transaction or not at all, and the work it starts begins after it. The entity is then joined too.
- **Key.** A name the program declares, under which `work` returns one piece of work, or one piece for each
  *parameter* of a key declared with a schema for it. Two parameters are one when they encode alike. The names are
  finite, and one the program does not declare is a defect. A key is stored as its name and its parameter's JSON,
  which no migration reads.
- **Lateness.** Of a timer: the time from the one it is due at to that of the step that fired it. The metric
  `effecttea.timer.lateness` holds it.
- **Launch, newest launch.** `launch(options)` starts a runtime on a database, and holds the database from then on: it
  raises a number the database keeps, which every transaction that writes reads. The process of an older launch is
  *replaced*: it is refused at its next write, or found so by a reading that dies, its call fails with `Unavailable`,
  and it stops as a closing with no drain stops it. For an entity a newer launch is a crash of the older process. A
  migration of the tables raises the number too.
- **Lock.** What a step's transaction takes of its entity first: an advisory lock of the transaction on PostgreSQL,
  and the one writer on SQLite. The process holds no lock of an entity of its own.
- **Machine.** The runtime's semantics as a pure state machine, in [`src/machine.ts`](../src/machine.ts): from an event
  to the next machine and the rows it writes. `rehearse` runs it, and the runtime interprets it.
- **Mailbox.** The entity's stored queue of internal messages, in order. A message is received and handled in the
  transaction that records it, so only a suspended entity holds any: the message it died on, and the completions
  recorded behind it. An inbound message is never queued.
- **Message.** *Inbound*, from a caller, with a request id, answered `Accepted`, `Rejected`, `Suspended` or
  `NotFound`; or *internal*, from the entity's own work, a completion or a firing, carrying an incarnation.
- **Migration.** A record of pure functions from the JSON a version wrote to the JSON the next one reads, by kind of
  stored value: `state`, `operation`, `internal`, `rejection` and `projection`. A program carries every migration it
  ever had, in order.
- **Migration of the tables.** What a release of the library changes, once on each database, of the tables and of what
  the runtime wrote in them, by `createTables`. A migration alone is a program's. `effecttea_migrations` lists those of
  the tables that ran.
- **Migration case.** A JSON value a version wrote of one kind, and the JSON value the next version reads of it,
  recorded by a test when the migration is written. `migrationViolations` checks a program against its cases.
- **Name.** What the runtime stores a program's entities under, and what other entities address them by. A process
  deploys a name once.
- **Operation.** Work that acts on the world, as a value of the program's own type. Its runner turns it into an effect
  that ends with an internal message. It leaves the state only through its completion, unless it is droppable: one
  that acts on nothing, which a step may drop or change while it runs.
- **Outbox.** The table `effecttea_outbox`, which a program deployed with `outbox: true` writes: one row at an
  entity's creation, and one at each step whose projection changed. A row is keyed by the entity's name, its id and
  its `step`, and holds the kind, the version, the time, the message and the projection. The rows of one entity
  commit in the order of `step`, and no order holds across entities. The library never deletes a row, and a reader
  deletes the rows it handled.
- **Owner.** Of an entity, in a process: what a step holds from before its transaction until the process has acted on
  its commit, so that no two such steps of the entity overlap in the process. A step that joins a transaction of a
  caller's takes no owner, but the lock alone. The lock is the database's, and holds off that transaction and another
  process.
- **Planned stop, drain.** The closing of the scope of a runtime launched with `drain: { millis }`: the timers and
  the sweeps stop, and the closing waits up to `millis` for the at-most-once operations under way, so that a deploy
  gives none of them `unknown`. An operation stored meanwhile is the next process's to start. Whatever runs after the
  wait stops as in a crash.
- **Probe.** A hook of the library's own tests, which runs at three points of an event's transaction: `Recorded`,
  `BeforeCommit` and `AfterCommit`. `launchProbed` of `src/runtime.ts` takes it, and no entry exports that function.
- **Program.** Everything declared in `program(schemas)(…)`: `name`, `keys`, `init`, `update`, `work`, `operations`,
  `project`, `indexes` and `migrations`.
- **Projection, read model.** `project(state)`: what a caller reads of an entity, with the actions it allows, as JSON,
  a time as its milliseconds. Stored as a row with the value of each index, which `read` and a query read. The row
  bears the `step` of the last step that changed the projection. The table of these rows, `effecttea_projections`, is
  open to the application's own SQL, for a count, a join or a search. A question about a past is a *report*.
- **Reading, a reading that waits.** What `read` gives of an entity, of the type `Reading`: its projection, and the
  `step` of the last step that changed it. `readAfter(id, step)` waits until the entity's step is past `step`, the
  step of a reading before, so a caller follows an entity with no other call while its projection stands.
- **Reference, `reference`.** A program's name with its types, and none of its code, which `send` and `create`
  name a receiver by. `reference<typeof p>(name)` makes one, and the compiler checks the name against `p`'s.
- **Release.** A published version of the library, as 0.1.0. A program has versions, and the library has releases. Of two
  releases the *older* is the one of the lower number. A *patch* changes only the last of the three numbers, and a *minor*
  the second.
- **Report.** A question that the read model does not answer: about a past that the entities show no more, as a series
  over time; of a store outside the database; or by an index that the read model does not have, as of the words of a
  text. It is answered by a store made for it, which a reader of the outbox fills.
- **Rehearsal, `rehearse`.** A scenario run on the process the runtime runs, over a database in memory, with no clock,
  where the test answers or runs the operations, fires the timers or lets time pass, kills the process and deploys
  new versions. `rehearse` runs one entity, and `rehearse.together` a world.
- **Reply.** The stored answer to a request, which a retry under the same request id reads. A caller's is kept for the
  `keep` given to `deploy`, from the step that answers, or for ever where the `keep` is `'forever'`. Another entity's is
  kept while the work that asked is stored. Another entity's `NotFound`, and its creation that `init` rejected, are kept
  the same way, though no entity stores them.
- **Request.** What identifies an inbound message among the requests to one entity: a caller's request id, or the
  run of an operation and the name it gave `send`. A request is applied once, whichever retry finds it while its
  reply is kept. A request under a request id that has a stored reply is given that reply, whatever it carries, and
  changes nothing.
- **Round.** What the waker does at each waking: it takes a share of the steps owed, reads a page of the entities with a
  timer due, and fires one timer of each. A rehearsal takes a round where the test moves the time.
- **Runner.** Of an operation: the function in `operations` that runs its kind. It is given the operation, and beside it
  the id of the entity, with the idempotency key where its delivery is idempotent. It is never given the state.
- **Sweep.** The deletion, in batches, of a program's replies past their `keep` and of what was kept for work that has
  ended. The runtime sweeps at the interval that the `sweep` of `launch` gives, and an operator by the `sweep` of a
  handle.
- **Sender.** Who sent an inbound message, or asked for a creation, as the program's schema types it, read in `update` or
  `init` as `meta.from`. A caller's sender is the identity the boundary authenticated, given with each call. Nothing
  stores it, and it is no part of a request.
- **Settled.** The runtime's wait until no operation runs in the process, no step is owed, a restart among them, and no
  stored timer is due, save one the waker passed over because its fire died, which the tests use. An operation whose end
  no step can take, as on a row no version reads, has ended and is told in the log.
- **Signal, mark.** A signal is a count of the times it was told. A wait takes its mark, the counts of its signals,
  before it checks, and ends once one of them is told again.
- **Span, link, metric.** Words of Effect's `Tracer` and `Metric`, which are OpenTelemetry's. The design says under [What
  the runtime records](design.md#what-the-runtime-records) which of them the runtime gives.
- **Spike.** A test in [`spikes/`](../spikes) that shows what a dependency does at the pinned version.
- **State.** The one truth of an entity, an object, stored after each step. Everything durable is derived from it.
- **Step.** `update` applied to one message: the next state, checked, and stored in one transaction that locks the
  entity, with the message, its reply, the work that changed, the row a query reads, and the row of the outbox
  where the program is deployed with it. That transaction is the step's own, or the one its call joined. The `step` of a row of the outbox, and of a reading, is a number: the count
  of the entity's writes, which only grows. One message may write more than once, so it is no count of messages.
- **Suspended.** An entity after a defect in its own work: on an internal message, in an operation, or at its
  activation. Its state stays, the message stays unhandled, its timers are disarmed, and nothing is handled until an
  operator resumes it. Its operations run to their end, and their completions wait behind the message. A caller
  meanwhile is answered `Suspended`, which is no reply, and nothing of the caller's message is stored.
- **Text a database holds.** A string whose JSON holds at most 256 bytes of UTF-8, with no U+0000, which PostgreSQL
  holds in no text, and no lone surrogate, which no database gives back as written. The bound is what an entry of an
  index of PostgreSQL holds. An id, a request id, a name, the name an operation sends under and a string an index
  holds are such text, or the defect of whoever gave them. An id and a program's name are not empty either. The
  schemas `Id` and `RequestId` decode a caller's.
- **Timer.** Work that delivers one internal message at its time, derived from the state. It may be dropped in any
  state, and one that changes is armed again as new work.
- **Transaction, `runtime.transaction`.** Of a caller: one transaction of the runtime's client, in which the
  application's rows and the entities joined change together. Any other transaction of the client is opened by the
  client's own `withTransaction`, and no call that writes joins it.
- **Types, `TypesOf`.** Of a program: the type of its state, flags, messages, operations, keys and their
  parameters, reasons, sender, projection, indexes and services, which `Program`, `Handle` and `Rehearsal` take.
  `TypesOf<typeof p>` gives them, of a program or of a reference to it.
- **Unavailable.** The error of a call of a handle that failed for a reason that passes: the database failed it, as
  by a connection that dropped, a server that restarts or a deadlock, or a newer launch holds the database, or a
  migration of the tables took it. The same call may succeed later, at the newer process where one took the database. It may
  have been applied, so a `create` or a `send` is called again under the same request id. Any other failure of the
  database is a defect.
- **Version.** Of a program: how many migrations it carries, plus one. Every row carries the version that wrote it,
  and is read by migrating its JSON to the program's.
- **Waker.** The fiber of a deployment that takes its rounds. Between two rounds it sleeps until the earliest time
  stored, an hour at most, or until a step arms an earlier timer or a step is owed. A step is owed to each entity that a
  deploy restarts, to each whose commit was given as failed, to each that a transaction joined, and to each that the waker
  found held with a timer due. A step or a fire that failed in the database is taken
  again after `retry`, behind the other steps owed.
- **Work.** What the state holds under its keys, operations and timers, computed by `work(state)` and compared with
  the previous state's after each step: a new key starts its work, a missing one ends it.
- **World, member.** In a rehearsal: entities on one process together, with one time and one database for all of
  them, made by `rehearse.together`. A member is one entity of a world, whose `run` runs an operation's runner, and
  what the runner sends reaches the receiver's step. The creation of the entity gives its member, and `world.member`
  gives that of an entity that exists.
