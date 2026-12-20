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

28. **After a commit the process acts in one synchronous step, and a deploy checks and registers in one.**
    (Opus 5.5 · high) It depends on nothing. It fixes bugs 130 and 131. A sweep found them on 2026-12-21, when the owner
    asked whether the runtime bounds its interleavings as effect-tea does. effect-tea keeps a rule that the runtime
    states and does not keep, under How a check is built of its `docs/invariants.md`. A check of what another fiber may
    change, and the act it guards, are one synchronous thunk, and a fiber and what stops it are one primitive.
    `design.md` says under Fibers and locks that the process's bookkeeping never changes across a yield. That is false
    in two places, since Effect may make a fiber yield between any two of its steps, at the end of its budget. After a
    commit, `inEntity` of `src/runtime.ts` checks that a run is still held, forks its fiber and records the fiber, with
    a `yield*` between each two. `deployed` checks the name, reads the database, and registers after the reading. The
    step makes one thunk of all that `inEntity` does after the commit: the runs forgotten, the fibers forked and
    recorded, the droppable runs interrupted, the waker poked, and the senders and the readings told. Effect 4.2.1 has a
    synchronous form of each. `FiberSet.runtime`, marked stable, gives a function that forks with the context it
    captured and adds the fiber to the set. `Queue.offerUnsafe` offers, and `interruptUnsafe` of a fiber interrupts. A
    fork from a captured context holds no transaction of the caller, so `untransacted` may go. A set that holds each
    fiber from its fork may answer the question of `open-questions.md` under Running, An operation's fiber interrupted
    before its first step. A spike holds each fact of Effect the step rests on, and where a forked fiber begins. If a
    runner's first steps run on the stack of the thunk, the thunk records every run before it forks one, since a runner
    that ends at once steps its entity from there. The probe of `AfterCommit` stays before the thunk. The step moves the
    check of `deployed` into the region that registers. It writes effect-tea's rule in `design.md` in place of the
    sentence that is false, and mends the mutations whose text moved. Two things of effect-tea were weighed and are not
    taken. One fiber that does the work after every commit would order what two transactions of one entity do after
    their commits. That order stays free here, since the claim before the commit covers it, and mutations hold the
    claim. A lock of the entity in the process would be a second lock beside the database's. It is done when the two
    tests of `src/runtime.interruption.test.ts` that hold the bugs are plain tests, the bugs have left `docs/bugs.md`,
    and no `yield*` stands between the probe of `AfterCommit` and the end of `inEntity`.
29. **Each actor of the runtime, at each moment it may act, is a cell of a table that names its test.**
    (Fable 5.2 · high) It depends on 28. effect-tea bounds its interleavings by a table, Who may act, and when, of its
    `docs/invariants.md`. It has four actors and seven moments, and each cell names the test that reaches it, or says
    "unspecified" or "no entry". The runtime has no such table, so nothing says which crossings of two fibers were
    thought of. Its tests cross little. `src/runtime.interruption.test.ts` interrupts one caller at each of its yields,
    the histories play their acts one after another, and `src/runtime.pool.test.ts` crosses a few calls at a server's
    own times. The step writes the table under Fibers and locks of `design.md`. The actors are a caller, an operation's
    fiber, the waker, the look, the sweep, a deploy, the closing of the scope, and another runtime on the database. The
    moments are those of `inEntity` and of a wait: before the lock, in the transaction, between the commit and the thunk
    after it, while a reading or a sender waits, during the drain, and once the scope has closed. The step merges or
    splits either list as the code shows. A cell is held by a sweep of `crossed` in `src/runtime.interruption.test.ts`,
    which runs a second call whole at each yield of a first on SQLite, or by a test the cell names. Where the second
    actor needs more than one turn, as a transaction that waits for the lock, both fibers yield after each step. What a
    sweep finds is a bug of `docs/bugs.md` with its `test.failing`, and the step is done with that bug open. effect-tea
    also searches random orders under a scheduler of its tests, `test/scheduled.test_scheduler.ts`, which picks the
    fiber that runs at each yield. The step brings that scheduler over only where the sweeps leave a crossing they
    cannot reach, and says which. `design.md` is at 665 lines of 670, so the table takes the place of prose it makes
    redundant, or the step raises the budget and says what the lines buy. The step adds a row to Where it departs from
    effect-tea: a step is a transaction under the database's lock, no thunk, and the process holds facts the machine
    decides from. It comes before step 27, which adds acts of the waker and of an operation's fiber, so that they enter
    the table as they are built. It is done when every cell names a test, "unspecified" or "no entry", and a test of
    `src/form.test.ts` checks that each test a cell names exists.
27. **A launch names its release, and no older release steps a row a newer one wrote.** (Opus 5.5 · high) It
    depends on nothing. `design.md` leaves it to the launcher that one version of a program runs on a database at a
    time, under What is left to you, and nothing checks it. A runtime holds no database, so a deploy that starts the
    new process before it stops the old one runs both. The sixth of the review's six rules asks that no process
    writes over a newer one. A program's version is its count of migrations, which a deploy that changes `update`
    alone does not move, so the version cannot order two processes. The step gives `launch` a `release`, a number
    the launcher's pipeline raises at each deploy. A step writes it on its entity's row, which it reads already, and
    a step of a process whose release is below the row's is refused, as a defect given to its caller. The check is
    by entity, so an older process still serves the entities no newer one has stepped. The step decides whether
    `release` is required, or is 0 where left out, with the rule of today kept for such a launch. It decides what
    an operation's fiber does with an end it may not record, and what the waker does with a fire refused. The
    waker's entities passed over rest on the rule too. A fire that died in a migration may not die once a process
    of another release rewrites the row, and the process reads that entity again only at its next deploy. So the
    step keeps, with an entity passed over, the count of writes of its row when the fire died, and fires it again
    once the row was written. It changes the rule of What is left to you, and answers the question of
    `open-questions.md` under Running, Two versions of a program. The owner asked for it on 2026-12-20, with the
    planned stop, which is done, and before any choice on several machines. A step refused, an end an operation's
    fiber may not record and a fire that fires again are cells of the table of step 29, each with its test. It is
    done when a test of two runtimes of two releases on one database shows the older one refused at an entity the
    newer one stepped, and served at one it did not, and when a fire passed over fires once its row is written
    again.

## Later

- **Several databases.** It is not planned, and no step builds it until an application needs it. It stays possible
  while a step's transaction writes its own entity's rows alone, the second rule of the review's section Where it
  must be able to go.

## Parked

Step 4 took each piece out, and git keeps it at `pre-restart`. A piece comes back as a step of this file,
once what it waits for holds. Several machines is parked too, though it was never built since the restart.

- **Several machines, on Effect Cluster and PostgreSQL**, step 22. (Fable 5.2 · high) The owner parked it on
  2026-12-20, to choose on it once step 27 is done. Nothing is decided. The proposal of that day is below, and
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
