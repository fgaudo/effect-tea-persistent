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

33. **The look goes.** (Opus 5.5 · high) It depends on nothing. Since step 27 a database has one runtime, the newest
    launch's, and the look ends two waits alone. The first is the wait after a step whose commit was given as failed
    and had committed. The step gives that to the step itself: a transaction that fails wakes the readings of its
    entity, which costs each one read. Since step 35 the waker owes such an entity a step of no event, so the step
    weighs waking the readings in that step instead. The second is the wait of a reading in an older process, at a
    step of a newer launch. Step 27 chose that an older process learns of a newer launch at its next step alone, with
    no reading at an interval, since a process that steps nothing stores and starts nothing. So once the look goes,
    such a reading waits until its boundary's bound, or until the older process steps or closes. The step says so in
    `design.md`, or chooses otherwise by a new fact. It takes out the option `look` of `launch`, `looking` and the
    latch of `src/runtime.ts`, `steps` of the storage, the word of the glossary, the row The look of Who may act, and
    when, the paragraph of the guide on a look under the test's clock, and the question What a look costs beside the
    steps. The tests of the look that step 27 kept go with it, or hold the new rule: the three of a step of a newer
    launch, in `src/runtime.launch.test.ts` and `src/runtime.read.test.ts`, the look that fails in the database, and
    the crossings of the look. Step 27 raised two budgets of `AGENTS.md` for the number of a launch, and the step
    lowers them again: the runtime and the storage under 3,100 lines, and `design.md` under 720. It is done when no
    reading of the database runs at an interval for a reading that waits, and a test holds that a commit given as
    failed ends the wait.
45. **The query is weighed again.** (Fable 5.2 · high) It depends on nothing. The owner chose on 2026-12-22 to keep
    both dialects. The read model costs paging by ranges of an index, an index of three expressions on PostgreSQL, and
    the promise that both dialects find and order the same rows. The examples use `=`, `<>`, `<` and `<=`, an order
    and pages, so those stay, and `>` and `>=` with them, for symmetry. The step weighs an index that declares the
    type of its values: each dialect would then need one expression for it, and no order of mixed types, at the cost
    of a breaking change of `indexes`. The idea is not checked against the code. The step lists what then serves no
    use that makes sense for a user and no rule of `design.md`, and takes it out. It is done when each piece of
    `src/storage/projections.ts` serves such a use, or a rule with its reason.
46. **Children are weighed again.** (Fable 5.2 · high) It depends on nothing. `src/composition.test.ts` holds 1,079
    lines, and a key with a parameter already gives work to each item of a list. The parcel of `examples/parcel` was
    written from the documentation alone, and uses no part. Its label, its booking and its pickup follow one another in
    one state machine that `update` reads, so the guide's own questions make them states. A depot is shared, so it is an
    entity. `examples/cart` alone holds children. Two reasons speak for them: the symmetry with effect-tea, and a part
    that two programs share. The step looks for a use that a key with a parameter and an entity serve worse, and then
    keeps children or takes them out, with their page, their example and their words. It is done when `design.md` gives
    the use beside the rule, or when no file names a part.
47. **The guide has a page on the screen.** (Opus 5.5 · high) It depends on nothing. The guide teaches the server alone,
    and sends its reader to `examples/seat` for the browser. The writer of `examples/parcel` could not open it, and
    guessed what a page would say. The page writes a screen of effect-tea that follows an entity. It says who draws a
    request id while `update` is pure, how `readAfter` becomes a subscription, and who bounds its wait. It says what a
    screen does with an answer that was lost or is `Suspended`, how it draws with no bridge, and what a deploy means to a
    page left open. Its code is cut from `examples/seat` and `examples/parcel`, and the page says where the two differ and
    why. It is done when a reader of the skill `guide-reader` writes a screen from the pages alone, and when the
    question A caller that follows a projection, of `open-questions.md`, is decided or names what is left.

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
  2026-12-20, to choose on it once step 27 was done. Step 27 left this file on 2026-12-22, and the question is under
  For the owner of [`open-questions.md`](open-questions.md). Nothing is decided. Step 27 built the number of a launch
  for the whole database, in `effecttea_launch`, which is the fence below with one shard. A step reads it under an
  advisory lock that every step shares and a launch takes alone. The proposal of 2026-12-20 is below, and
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
  - **What a rolling deploy needs** was step 27: a newer launch refuses the older process. On 2026-12-20 Cluster has
    no fix for one, only a draft with no review since 2026-11-13,
    [Effect-TS/effect#10430](https://github.com/Effect-TS/effect/pull/10430).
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
