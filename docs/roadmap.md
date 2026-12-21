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

31. **After each commit a process reconciles the runs it holds with the keys stored, both ways.** (Opus 5.5 · high)
    It depends on nothing, and fixes bug 132, which a crossing of step 29 found. A process acts on what its own step
    changed, by the outputs `Started` and `Disarmed`, so a drop it did not act on never reaches it. `meet` of
    `src/machine.ts` mends one way only: each stored key runs or is queued. effect-tea has no such gap, since it
    reconciles its subscriptions by key at each step: a new key starts, a kept key runs on, a gone key is
    interrupted. The step does so for what a process holds. Once a step has committed, a droppable run held whose
    key and incarnation are not stored is interrupted and forgotten. A run of another delivery cannot be cut, and
    is forgotten at its end, as today. Starting stays the machine's, since a stored at-most-once run that no fiber
    holds may have started elsewhere. The step decides whether the machine or the runtime compares, and whether
    `Disarmed` stays an output. It is done when the two `test.failing` of bug 132 are tests, when a property of
    the histories holds that no droppable run is under way once the state no longer holds it, after a step that
    commits and does not act too, when `broken` of `src/runtime.interruption.test.ts` leaves out with `beside` an
    at-most-once run alone, and when a mutation of `scripts/mutations.ts` takes the comparison out.
32. **Each promise of `design.md` was chosen, follows from a choice, or is confirmed.** (Fable 5.2 · high) It
    depends on nothing. The owner asked for it on 2026-12-21: the rule that several runtimes share a database was
    written by an agent on 2026-11-21 from what the runtime did, and no one had chosen it. `644cc96` wrote the
    design again "from what exists", so other sentences may say what the code did, as a promise. Tests then hold
    such a sentence, and bugs are opened against it. The skill `promise-reading` reads a sentence against its test,
    and so confirms it. The step reads each sentence that promises a behaviour, in `design.md` before How the
    runtime keeps it, in `README.md` and in `docs/guide/`, with readers that change no file. It gives each one of
    three origins. The owner chose it, in `review-2026-11.md` or in an answer that `open-questions.md` or a commit
    records. Or it follows from such a choice, or from an axiom of `AGENTS.md`. Or it says what the code does. It
    leaves out the rule of several runtimes, which step 27 replaces. For a sentence of the third origin that costs a
    mechanism, as an option, a table, a fiber or a file of tests, the step says who uses it and what it costs. No
    one uses the library yet, and a change that breaks a caller costs nothing. So such a sentence stays only for a
    use that the README or the guide names, with its reason beside it in `design.md`, and otherwise a step of this
    file removes it. A question goes to the owner only where the answer changes who the library is for, and it asks
    by the use, not by the mechanism, since the owner said that the use cases are not the owner's to judge. The step
    adds to `AGENTS.md` the rule that keeps a behaviour no one chose from becoming a promise, and to the skill the
    origin of a sentence. It is done when each such sentence has its reason beside it or a step that removes it.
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
    depends on steps 31 and 34. The owner left the choice to the agent on 2026-12-21. `design.md` says under Where
    it runs that several runtimes may launch on one database, that each starts the operations of the other, and that
    an at-most-once operation is recorded `unknown` while it still runs elsewhere. No one chose the rule, and no use
    needs it: the guide makes a fix a deploy by a new process, and gives an operator no script beside the server. It
    costs the look, an `unknown` for work that runs, the first cause of bug 132, and four open questions. A second
    runtime that deploys beside a server gives `unknown` to the server's operations today, in silence. The step
    replaces the rule. A table of one row holds a number, which a launch raises in a transaction and keeps. A step
    reads the number after its entity's lock. A process whose number is below it is refused: its caller is given a
    defect of a class of its own, which a boundary maps, and the process stops as a closing with no drain stops it,
    since its work is the newer launch's. It then refuses as the closed runtime of step 34 does. The table joins the
    first migration, since no database of the library exists outside its tests. A reading takes no hold. For an
    entity, a newer launch is a crash of the older process, so a launcher that wants no `unknown` stops the old
    process first, by a planned stop. The rule One version of a program runs on a database at a time leaves What is
    left to you, since it is checked. The database orders the launches, so `launch` takes no `release`, which the
    text of this step asked for until 2026-12-21. A newer process has passed over no entity, so nothing is kept of a
    fire that died. The step decides the name of the defect, whether a process that steps nothing learns of a newer
    launch by a read at an interval, and whether a driven process of `rehearse` takes a number. The tests that run
    two runtimes at once become tests of the older one refused: `src/runtime.processes.test.ts`, the last test of
    `src/runtime.crash.test.ts`, those of another process in `src/runtime.talk.test.ts`, and the crossings and the
    tests of a drain marked for another runtime. The row Another runtime of Who may act, and when, becomes A newer
    launch. The histories gain the act of a launch beside a process that still runs. The step keeps the sixth of the
    review's six rules, and answers in `open-questions.md` Two versions of a program, An act on the outside world
    beside another runtime's run, and the two questions of SQLite and a second runtime. It is done when a test of
    two launches on one database shows the older one refused at its next step, with its fibers stopped, and the
    newer one served, on both dialects, and when no sentence says that runtimes share a database.
33. **The look goes.** (Opus 5.5 · high) It depends on step 27. The look ends the wait of a reading at a step of
    another runtime, and after step 27 no other runtime steps. It also ends the wait after a step whose commit was
    given as failed and had committed. The step gives that to the step itself: a transaction that fails wakes the
    readings of its entity, which costs each one read. It takes out the option `look` of `launch`, `looking` and
    the latch of `src/runtime.ts`, `steps` of the storage, the word of the glossary, the row The look of Who may
    act, and when, the paragraph of the guide on a look under the test's clock, and the question What a look
    costs beside the steps. It is done when no reading of the database runs at an interval for a reading that
    waits, and a test holds that a commit given as failed ends the wait.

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
