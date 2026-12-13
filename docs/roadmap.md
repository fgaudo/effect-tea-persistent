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

18. **A rehearsal writes again nothing the runtime does.** (Opus 5.5 · high) It depends on no step. A reading of
    effect-tea 0.12 on 2026-12-13 found that its testing tools now play a program on its engine's own store, a form it
    reached in several stages. A rehearsal has stepped the runtime's own transaction since the restart, through
    `drive`, so the two engines are one here already. Three pieces of the runtime are still written twice. Each
    becomes one function of `src/runtime.ts` that a launched process and a rehearsal both call, and a rehearsal keeps
    only when it happens.
    - **The run of an operation.** `operating` of `src/runtime.ts` and `run` of `src/rehearse.ts` each choose the
      runner, give it the idempotency key its delivery asks for, provide `Entities`, and turn the run's exit into
      `Complete` or `Die`, with the sentence of a run that ended interrupted copied. One function gives the event a
      run ends with. The runtime's fiber persists the event. A rehearsal steps it under its lock, or drops it at a
      crash.
    - **The timer that fires next.** The waker finds the entities by `storage.due`, and reads `Machine.nextTimer`
      inside the entity's transaction. `fireBy` loads every entity of the world for each firing, and reads
      `Machine.nextTimer` outside the transaction. One function fires an entity's next due timer in its transaction,
      and gives the timer it fired. `fireBy` finds the entities by `storage.due`, and keeps the test's time and its
      check of a key that fires again.
    - **The entities a deploy restarts.** `deploy` of `launch` and `restart` of a rehearsal each step the entities of
      `storage.interrupted`.
    - A test of `src/form.test.ts` checks that `src/rehearse.ts` calls no `Machine.step`, no `Machine.start` and no
      write of a storage, as effect-tea's lint keeps its testing tools from its core's transitions.
    - `Driver` stays, and this is decided. effect-tea took the hooks out of its engine because they ran in the
      engine's fiber of effects, and a driven process forks nothing. A rehearsal learns of a receiver's step that a
      runner's `send` makes by the hook alone.
    - The runtime and the storage hold 2,932 of their 3,000 lines, so the step takes out as much as it moves in.

    It is done when each of the three has one body, the histories and `src/rehearse.test.ts` pass with no test
    changed, and the test of form fails on a rehearsal that steps the machine itself.
19. **A reading of the promises against the tests.** (Opus 5.5 · high) It depends on step 18, which moves what the
    tests of a rehearsal hold. Readers that change no file list each sentence that says what the library does, in
    `design.md` up to Where it runs, in the README, in the guide and in the doc comments of the three entries. For
    each sentence a reader names the test that fails if the sentence is false. The procedure is effect-tea's skill
    `promise-reading`, at `.agents/skills/promise-reading/SKILL.md` of its repository, and it comes here as a skill.
    effect-tea's first reading found 65 of 488 sentences with no test, and one false. `design.md` was written again
    on 2026-12-08, and no reading has matched it with the tests.
    - One gap is known. No test interrupts a caller of `send`, `create` or `deploy`. `design.md` says what such a
      caller leaves, under Fibers and locks and under Deployments. effect-tea holds such a rule by a sweep, the call
      interrupted at each of its yields in turn.
    - A sentence with no test gets one, becomes a bug of `bugs.md` with a `test.failing`, or leaves its document.
    - The count of sentences whose test did not hold them decides the question of the mutations, in
      `open-questions.md` under The project's tooling and process.

    It is done when every sentence read has a test, a bug or has left, and the skill names the commit read, so that
    the reading before a later release reads what changed since.
11. **The release, experimental.** (Opus 5.5 · medium) It depends on steps 10, 15 and 19, and on ten open bugs at
    most. It decides what `exports` names, writes the metadata of `package.json`, and packs the package into a
    project outside Bun that runs and typechecks it. It publishes nothing, since a release is the owner's.
    - No spike sees the runtime on a full volume since the consumers went. A spike of it is owed before the release.
    - `./testing` imports `@effect/sql-sqlite-node`, an optional peer dependency on `node:sqlite`. The project outside
      Bun runs a rehearsal on Node too, at a version that has `node:sqlite` without a flag.
    - The job `release-postgres` of `ci.yml` runs every case of `test:postgres` on a server, by hand. No run of it
      was seen before the owner's push, so the release reads its first run.
    - The release declares `effect` as a peer at `~4.1.7`, the patch releases of the minor the tests ran on. The
      owner chose it on 2026-12-13, over a caret, since `src/` imports `effect/sql` and `effect/encoding`, which
      Effect marks `@stability unstable`. `package.json` names `effect` among the dependencies of development alone
      today. The optional peer `@effect/sql-sqlite-node` takes the same range, since the two move together.

## Later

- **Several machines, on Effect Cluster and PostgreSQL.** (Fable 5.2 · high) It depends on the release, and it is why
  Cluster was asked for. Cluster assigns the shards, and a shard's runner runs the operations of the shard's entities
  and fires their timers. The step's own transaction is the fence, so the step waits for no change of Cluster. Nothing
  of the library's is persisted in Cluster, and no statement of the library reads Cluster's tables. The step decides
  three things: how an operation that acts at most once is claimed, which version of a program steps a row during a
  rolling deploy, and whether a request is routed to the shard's runner or stepped where it arrives. A planned stop
  comes back with it. It begins from [`cluster.md`](cluster.md), and from how the runtime learned its shards before the
  restart, at the tag `pre-restart`: a singleton per shard, whose start is a shard gained and whose finalizer a shard
  lost. It is done when two runners on two
  connections of the CI's server pass the histories of step 3, with a runner killed and a shard moved during them. A
  reading that waits learns of another runtime's step by a look at an interval, `looking` of `src/runtime.ts`. On
  several machines most steps are another runner's, so the step decides whether a `LISTEN` of PostgreSQL ends the
  waits in place of the look. Of the review's six rules the runtime of one machine keeps the first, the third for a
  request, and the fourth. It breaks the second where the storage does, and in no place of its own. `design.md` leaves
  it to the launcher that one version of a program runs on a database at a time, under What is left to you. A rolling
  deploy breaks that rule, so this step lifts it or keeps it, with the question of `open-questions.md` under Running.
- **Several databases.** It is not planned, and no step builds it until an application needs it. It stays possible
  while a step's transaction writes its own entity's rows alone, the second rule of the review's section Where it
  must be able to go.

## Parked

Step 4 took each piece out, and git keeps it at `pre-restart`. A piece comes back as a step of this file,
once what it waits for holds.

- **The consumers of the log**: topics by reader, partitions, cursors, `fetch`, `consume`, `prune`. They wait for a
  user that reads the outbox with more than its own SQL. They come back as a module of their own.
- **`count`, `sum` and `countBy`.** They wait for a question an application cannot ask of the table of projections.
- **Renames.** They wait for a user that renames a program.
- **The planned stop.** It comes back with several machines.
- **The spans and the metrics.** They wait for the release.
