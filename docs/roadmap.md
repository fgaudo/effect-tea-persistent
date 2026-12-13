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

23. **The waker passes over a row it cannot read.** (Opus 5.5 · high) It depends on nothing, and fixes bug 126 of
    [`bugs.md`](bugs.md). The waker fires due timers by id, and a fire whose row no migration reads dies in `load`,
    which `waking` does not catch. The fix keeps four things: the waker reads such a row again only when a deploy
    changes what the program can read, not at every `retry`. The timer is kept, and fires once a version that reads
    the row is deployed. The row is logged once. Every other timer of the program fires. It is done when the
    `test.failing` of bug 126 in `src/runtime.versions.test.ts` passes as a plain test, a test fails if the waker reads
    the row at every `retry`, `docs/design.md` says what the waker does with such a row, and the bug leaves its file.
24. **The tests the host decides.** (Opus 5.5 · medium) It depends on step 23, and fixes bugs 125, 127 and 128 of
    [`bugs.md`](bugs.md). Bugs 127 and 128 first find their test, by a run in a loop under load with the output on a
    file. Each test then passes or fails the same on any host: two processes overlap by construction, and a wait is
    on the test's clock or on a signal, never on the host's speed. A failure that is a bug of the library becomes a
    test that fails without its fix. It is done when the three bugs leave their file, and twenty runs of
    `bun run test:parallel` and of `bun run test:postgres` in a row pass on this machine.
22. **Several machines, on Effect Cluster and PostgreSQL.** (Fable 5.2 · high) It depends on steps 23 and 24, and it is why
    Cluster was asked for. Before it begins, it reads the first run of the job `release-postgres` of `ci.yml`, which
    runs every case of `test:postgres` on a server and which only the owner starts. Where no run is there, its report
    says so. Cluster assigns the shards, and a shard's runner runs the operations of the shard's entities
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

## Later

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
- **The release.** The owner chose on 2026-12-14 to release nothing while `src/` imports `effect/sql` and
  `effect/encoding`, which Effect marks `@stability unstable`. A minor of Effect may change them, so no user could
  count on the library. The release comes back as a step once Effect marks both stable. That step decides what
  `exports` names, writes the metadata of `package.json`, and packs the package into a project outside Bun that runs
  and typechecks it. The project runs a rehearsal on Node too, at a version that has `node:sqlite` without a flag,
  since `./testing` imports the optional peer `@effect/sql-sqlite-node`. The owner chose on 2026-12-13 to declare
  `effect` as a peer at `~4.2.1`, over a caret, for the same unstable modules, so the range is read again then.
- **The spans and the metrics.** They wait for the release.
