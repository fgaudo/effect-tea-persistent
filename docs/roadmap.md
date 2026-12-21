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

31. **A droppable run that another runtime dropped stops at the next step of the process that runs it.** (Opus 5.5
    · high) It depends on nothing, and fixes bug 132, which a crossing of step 29 found. `meet` of `src/machine.ts`
    asks that each stored key runs or is queued, and never that each run the process holds is still stored. The step
    decides who disarms such a run, the machine by an output or the runtime as it reads the facts. It decides what
    becomes of an at-most-once run held whose key another runtime gave `unknown`: it cannot be cut, and the machine
    already drops its end. It is done when the `test.failing` of bug 132 is a `test`, when `broken` of
    `src/runtime.interruption.test.ts` leaves out with `beside` an at-most-once run alone, and when a mutation of
    `scripts/mutations.ts` takes the new check out.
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
    fiber may not record and a fire that fires again are acts of the table Who may act, and when, of `design.md`.
    Each has a crossing of `src/runtime.interruption.test.ts`, built on its `world`, which launches several
    processes on one database, or a test marked for its cell, as `src/form.test.ts` checks. It is done when a test
    of two runtimes of two releases on one database shows the older one refused at an entity the newer one stepped,
    and served at one it did not, and when a fire passed over fires once its row is written again.

## Later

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
