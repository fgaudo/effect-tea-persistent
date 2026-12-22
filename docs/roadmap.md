# Roadmap

The steps from here to a library, in order. The library is the server half of the Elm architecture end to end on
Effect: [effect-tea](https://github.com/fgaudo/effect-tea) in the browser, entities on the server, and one set of
schemas for both. [`review-2026-11.md`](review-2026-11.md) says why the work starts again from the pure core, and
what the owner chose on 2026-11-21. A step that is done leaves this file. The code and the roadmap before the
review are at the tag `pre-restart`. A step keeps its number once another leaves, so that a citation of it stays
true.

Each step names its model and effort, what it depends on, and how to tell it is done. The step to do is the first
of Next whose dependencies have left this file, and that waits for no answer of the owner. The steps that fix bugs
come first, since no feature is built while more than ten bugs are open.

## Next

36. **Droppable operations go.** (Opus 5.5 · high) It depends on nothing. Step 32 found that an agent added
    `operation.droppable` on 2026-11-04, that no one chose it, and that no page and no example uses it. It costs a
    delivery, the stop of a run after a commit, a refusal by the types and two open questions. Work that may be cut is
    a timer, and an operation runs to its end while the state holds its key. The step takes out the export with its
    tests and mutations, its sentences of `design.md` and the glossary, the clause of step 27 on a droppable run, and
    the questions A droppable operation dropped and An `Entities` a runner keeps from another run. It is done when
    no export, sentence or test names a droppable operation, and the runtime's budget is lowered by what left.
37. **`suspended` lists no operation that waits.** (Opus 5.5 · medium) It depends on nothing. Step 32 found that the
    guide shows no use of `waiting`: an operator resumes the suspended entity, the senders go on by their retry, and
    `inspect` of a sender shows its operation. The list costs the table `effecttea_waiting`, a write at a first answer
    `Suspended`, the type `Waiting` and the widest key of the storage. The step takes them out, the table from the
    first migration, with their sentences of `design.md` and of `docs/guide/operator.md`, and the question A wait
    whose operation, run again, sends elsewhere. It says under Texts which key is then the widest. It is done when no
    statement names `effecttea_waiting`, and a test holds what `suspended` still lists.
38. **A launch makes the tables, and the launcher keeps the database.** (Opus 5.5 · medium) It depends on nothing.
    Step 32 found three pieces of `src/storage/tables.ts` for forms no page shows. `createTables` is exported for a
    role that only reads and writes rows. `onFirstSchema` refuses one misuse of a `search_path` and leaves two open.
    The keys' table refuses a time written by hand. The step takes out the export, with its spike and its sentences,
    the guard and the check. It writes in What is left to you that every connection resolves the library's names in
    one schema, and that the client changes no name. It closes the questions on `transformQueryNames`, on a
    `search_path`, twice, on a check under a role of rows, and on a spike's comment. It is done when `src/index.ts`
    exports no `createTables` and no statement reads `pg_namespace`.
39. **`launch` takes `drain` alone, and a handle is called outside a transaction.** (Opus 5.5 · medium) It depends
    on nothing. Step 32 found that no example gives `launch` an option, and that the guide names a use for `drain`
    alone. `retry`, `sweep` and `probe` serve the library's tests, and `look` leaves with step 33. The step moves the
    three to an entry that `src/index.ts` does not export, with their sentences. It first measures a test that moves
    thirty days under `TestClock` with the sweep at its default: where it is slow, `sweep` stays, with that use in the
    guide. A reading within a transaction of the runtime's client runs at the caller's level, which no page uses. The
    step refuses `read`, `query`, `inspect`, `suspended` and `check` there, as `create` and `send`. It is done when
    `Options` holds `drain`, or `sweep` too with its use, and a test holds each refusal.
40. **A rehearsal on PGlite is measured, for one dialect.** (Opus 5.5 · medium) It depends on nothing. The two
    dialects multiply each statement, each test and each promise, and several machines are planned on PostgreSQL
    alone. The library's tests already run PostgreSQL on PGlite, so a rehearsal could run there, and SQLite could go.
    The time decides, since SQLite in memory starts in milliseconds. The step writes
    `spikes/rehearsal-on-pglite.test.ts`, which times on each the start of a database, the making of the tables and
    the steps of one scenario by the runtime, with a PGlite for each test and with one shared by a file. It changes
    no code of `src/`. It then asks the owner under For the owner of `open-questions.md`, with the measure and the
    agent's choice first, since a peer leaves either way. It is done when the spike runs and the question is written.
41. **`read` is two calls.** (Opus 5.5 · medium) It depends on nothing. `read(id, { after })` never gives null and is
    typed `Reading | null`, so a caller that follows an entity writes a check that never holds, and an overload makes
    each implementation of `Handle` cast. The step gives the reading that waits a call of its own, named by the
    glossary, and `read(id)` keeps the null of an entity not stored. The runtime, a rehearsal's world and
    `examples/seat` change with it. It is done when no implementation of `Handle` casts, and no example checks a null
    that cannot come.
42. **`keep` is given at the deploy.** (Opus 5.5 · medium) It depends on nothing. Every `send` takes a `keep`, and the
    time a protocol retries for is its boundary's, not a message's. Of the 26 calls of the examples and the guide, 19
    give `'forever'`. The step moves `keep` to the options of `deploy`, and decides whether it is required there. It
    reads each example for a handle that sends under two times: where one does, `send` takes a `keep` that overrides.
    It changes Messages of `design.md`, the guide and the examples. It is done when a boundary names its `keep` once.
43. **A failure of the storage that passes is typed.** (Opus 5.5 · high) It depends on step 40 and on the owner's
    answer to it, since the failures differ by dialect. A call of a handle turns every `SqlError` into a defect. So a
    boundary cannot tell a connection that dropped from a bug, and cannot answer that its caller may retry. The step
    decides which failures pass on each dialect that stays, and gives the calls of a handle an error for them, in
    their types. It keeps the rule that a step is one transaction, applied once, where a commit's answer is lost. It
    is done when a test drops a connection during a `send`, the caller is given the error, and a retry under the
    same request id is applied once.
44. **An application of the owner's runs on the library.** (Opus 5.5 · high) It waits for the owner's answer under For
    the owner of `open-questions.md`, which names the application. The review of 2026-11 says the library's measure
    is such an application, right after the base. Every use that step 32 weighed comes from pages that agents wrote.
    The step builds one slice of the application from the README and `docs/` alone, as a reader of `guide-reader`
    does: an entity that lives in time, its boundary and its tests, on this checkout, since nothing is published. It
    changes no code of the library. What it meets becomes a bug, a question or a step of this file, and a use it
    finds is named in the guide. It is done when the slice's tests pass, and each thing it met is written.
34. **A runtime that has stopped steps nothing, and one that closes deploys nothing.** (Opus 5.5 · high) It depends
    on nothing. Step 29 found that a closed runtime still steps a call, and that a deploy is taken during a drain
    and once the scope has closed. It wrote both into `design.md` under Deployments, and so made a promise of what
    the code did. Neither serves a use. A step of a closed runtime stores operations that run nowhere, so the next
    process gives `unknown` to an at-most-once one that never ran, in silence. A program deployed while its runtime
    closes has no waker, so its timers never fire. The step refuses both where they enter. Once the scope has
    closed, a call that steps is a defect given to its caller, and from the start of the closing a deploy is the
    launcher's defect. A call is still served during a drain, which is what a drain is for, and a fiber of the
    runtime past its commit ends its step. The step changes the sentences of Deployments, and the cells of a caller
    and of a deploy once closed, and of a deploy in the drain, of Who may act, and when, with their tests of
    `src/runtime.launch.test.ts`. It is done when a test holds each refusal, when a closed runtime runs no statement
    for a call that steps, and when a mutation of `scripts/mutations.ts` takes each check out.
27. **A database has one runtime: the newest launch holds it, and an older one is refused.** (Fable 5.2 · high) It
    depends on step 34. The owner left the choice to the agent on 2026-12-21. `design.md` says under Where it runs
    that several runtimes may launch on one database, that each starts the operations of the other, and that an
    at-most-once operation is recorded `unknown` while it still runs elsewhere. No one chose the rule, and no use
    needs it: the guide makes a fix a deploy by a new process, and gives an operator no script beside the server. It
    costs the look, an `unknown` for work that runs, a droppable run that another runtime dropped and that runs on
    until its own runtime steps the entity, and four open questions. A second runtime that deploys beside a server
    gives `unknown` to the server's operations today, in silence. The step replaces the rule. A table of one row
    holds a number, which a launch raises in a transaction and keeps. A step reads the number after its entity's
    lock. A process whose number is below it is refused: its caller is given a defect of a class of its own, which a
    boundary maps, and the process stops as a closing with no drain stops it, since its work is the newer launch's.
    It then refuses as the closed runtime of step 34 does. The table joins the first migration, since no database of
    the library exists outside its tests. A reading takes no hold. For an entity, a newer launch is a crash of the
    older process, so a launcher that wants no `unknown` stops the old process first, by a planned stop. The rule
    One version of a program runs on a database at a time leaves What is left to you, since it is checked. The
    database orders the launches, so `launch` takes no `release`, which the text of this step asked for until
    2026-12-21. A newer process has passed over no entity, so nothing is kept of a fire that died. The step decides
    the name of the defect, whether a process that steps nothing learns of a newer launch by a read at an interval,
    and whether a driven process of `rehearse` takes a number. The tests that run two runtimes at once become tests
    of the older one refused: `src/runtime.processes.test.ts`, the last test of `src/runtime.crash.test.ts`, those
    of another process in `src/runtime.talk.test.ts`, and the crossings and the tests of a drain marked for another
    runtime. The row Another runtime of Who may act, and when, becomes A newer launch. Step 31 made `beside` of
    `broken` in `src/runtime.interruption.test.ts` step the entity once in each runtime of a world, which an older
    runtime refused can no longer do. The histories gain the act of a launch beside a process that still runs. The
    step keeps the sixth of the review's six rules, and answers in `open-questions.md` Two versions of a program, An
    act on the outside world beside another runtime's run, and the two questions of SQLite and a second runtime. It
    is done when a test of two launches on one database shows the older one refused at its next step, with its
    fibers stopped, and the newer one served, on both dialects, and when no sentence says that runtimes share a
    database.
33. **The look goes.** (Opus 5.5 · high) It depends on step 27. The look ends the wait of a reading at a step of another
    runtime, and after step 27 no other runtime steps. It also ends the wait after a step whose commit was given as
    failed and had committed. The step gives that to the step itself: a transaction that fails wakes the readings of its
    entity, which costs each one read. Since step 35 the waker owes such an entity a step of no event, so the step
    weighs waking the readings in that step instead. It takes out the option `look` of `launch`, `looking` and the latch
    of `src/runtime.ts`, `steps` of the storage, the word of the glossary, the row The look of Who may act, and when,
    the paragraph of the guide on a look under the test's clock, and the question What a look costs beside the steps. It
    is done when no reading of the database runs at an interval for a reading that waits, and a test holds that a commit
    given as failed ends the wait.
45. **The query is weighed again once the dialects are decided.** (Fable 5.2 · high) It depends on step 40 and on
    the owner's answer to it. The read model costs paging by ranges of an index, an index of three expressions on
    PostgreSQL, and the promise that both dialects find and order the same rows. The examples use `=`, `<>`, `<` and
    `<=`, an order and pages, so those stay, and `>` and `>=` with them, for symmetry. With one dialect that promise
    goes, with what held it. The step lists what then serves no example and no rule of `design.md`, and takes it
    out. It is done when each piece of `src/storage/projections.ts` serves a use that an example shows, or a rule
    with its reason.

## Later

- **`Effect.tx` for the waits of a process.** `Effect.tx`, `txRetry` and the modules `Tx*` are marked stable in
  Effect 4.2.1. A wait written as a transaction that retries takes no signal before its look, which `settled`, the
  drain and a sender's retry do by hand. It was weighed on 2026-12-21 and left: what a process changes is one
  synchronous step already, the gap that bug 132 came from lies between a commit of the database and the memory,
  which no transaction of memory spans, and no bug is open in the waits. It becomes a step once a wake is lost.
- **A search of random orders of the runtime's fibers**, as the scheduler of effect-tea's tests gives,
  `test/scheduled.test_scheduler.ts`. Step 29 did not bring it over, since a crossing or a marked test reaches each
  cell of Who may act, and when. A crossing runs one act whole at each yield of one step. So no test divides both
  fibers at more than one point each, and none orders three fibers. It becomes a step once a bug shows such an
  order.
- **Several databases.** It is not planned, and no step builds it until an application needs it. It stays possible
  while a step's transaction writes its own entity's rows alone, the second rule of the review's section Where it
  must be able to go.
- **Children, weighed again.** `src/composition.test.ts` holds 1,079 lines, and a key with a parameter already gives
  work to each item of a list. Children stay for the symmetry with effect-tea, and for a part that two programs
  share. It becomes a step once the application of step 44 uses no part, or once the types of composition hold back
  a change of the API.

## Parked

Step 4 took each piece out, and git keeps it at `pre-restart`. A piece comes back as a step of this file,
once what it waits for holds. Several machines is parked too, though it was never built since the restart.

- **Several machines, on Effect Cluster and PostgreSQL**, step 22. (Fable 5.2 · high) The owner parked it on
  2026-12-20, to choose on it once step 27 is done. Nothing is decided. Step 27 builds the number of a launch for
  the whole database, which is the fence below with one shard. The proposal of that day is below, and
  [`cluster.md`](cluster.md) holds what was read of Cluster 4.2.1 for it. Before it begins, the step reads the first
  run of the job `release-postgres` of `ci.yml`, which only the owner starts. On 2026-12-20 no run is there, since
  the three runs started by hand, in November, are older than the job.
  - **Cluster assigns the shards, and no more.** A request is stepped where it arrives, under the entity's lock, as
    today. Only the holder of an entity's shard runs its operations and fires its timers. Routing a request to the
    holder would bring back Cluster's doors and a transport between runners, which the restart took out.
  - **The shards are the library's**, 300 of them. An entity's shard is a hash of its id that the library owns,
    stored on its row. The shard `k` is Cluster's shard `k`, modulo its `shardsPerGroup`.
  - **The step's transaction is the fence.** A table of the library holds an epoch for each shard, which a process
    raises as it gains the shard. A step reads the epoch in its transaction. A process whose epoch has moved is no
    holder for that step, and forgets the shard. So the step waits for no fence of Cluster's:
    [Effect-TS/effect#10058](https://github.com/Effect-TS/effect/issues/10058) is open with no answer.
  - **The claim is a mark on a key that its operation was started**, which the holder writes. `meet` of
    `src/machine.ts` is given a third fact, that the process does not hold the shard, and then starts nothing. A
    holder runs again, or gives `unknown` to, an operation started that it runs no fiber of, as after a crash. It
    starts one not started, an at-most-once one too. This ends two runtimes that start each other's operations.
  - **The holder learns of another runtime's step at a look**, which its waker makes too. No `LISTEN` of PostgreSQL
    ends the waits. `NOTIFY` takes a lock of the database at each commit, it is a premise of one driver, it needs a
    connection of its own, and a notice is lost at a reconnection, so the look would stay beside it. The cost is an
    operation that starts at the holder's next look, and a reading at each look on one machine too.
  - **A program on one machine runs without Cluster.** The runtime learns its shards from a service with a default
    that holds every shard, as `Context.Reference` gives. The newest launch on a database holds them, and an older
    process becomes no holder. Cluster's layer is a fourth entry, `./cluster`, so that one machine imports no
    module marked unstable.
  - **It is two steps.** The first builds the shards, the fence and the claim with no Cluster. It is done when two
    runtimes pass the histories of `src/machine.test_histories.ts` with a runner killed and a shard moved during
    them, by a layer of the test's that moves a shard at a word, on two connections of the CI's server. The second
    is Cluster's layer, with a spike of each fact of `cluster.md` it rests on.
  - **What a rolling deploy needs** is step 27. On 2026-12-20 Cluster has no fix for one, only a draft with no
    review since 2026-11-13, [Effect-TS/effect#10430](https://github.com/Effect-TS/effect/pull/10430).
  - Of the review's six rules the runtime of one machine keeps the first, the third for a request, and the fourth.
    It breaks the second where the storage does, and in no place of its own. Step 27 keeps the sixth.
- **The consumers of the log**: topics by reader, partitions, cursors, `fetch`, `consume`, `prune`. They wait for a
  user that reads the outbox with more than its own SQL. They come back as a module of their own.
- **`count`, `sum` and `countBy`.** They wait for a question an application cannot ask of the table of projections.
- **Renames.** They wait for a user that renames a program.
- **The release.** The owner chose on 2026-12-14 to release nothing while `src/` imports `effect/sql` and
  `effect/encoding`, which Effect marks `@stability unstable`. A minor of Effect may change them, so no user could
  count on the library. The release comes back as a step once Effect marks both stable. That step decides what
  `exports` names, writes the metadata of `package.json`, and packs the package into a project outside Bun that runs
  and typechecks it. The project runs a rehearsal on Node too, at a version that has `node:sqlite` without a flag,
  since `./testing` imports the optional peer `@effect/sql-sqlite-node`. The owner chose on 2026-12-13 to declare
  `effect` as a peer at `~4.2.1`, over a caret, for the same unstable modules, so the range is read again then.
- **The spans and the metrics.** They wait for the release.
