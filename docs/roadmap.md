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

25. **The runtime gives the machine facts, not guesses.** (Fable 5.2 · high) It depends on nothing. Bug 128 came
    from a guess: `runningOf` of `src/runtime.ts` read a stored operation with no fiber as a crash, and stepped a
    `Restart`. A suspended entity's operation that died has no fiber either, and the restart recorded `unknown` for
    an operation still running. The machine was right, and its tests could not see the guess, since the machine's
    target derives what runs from its own state. The step finds each place where the runtime chooses an event of the
    machine from what is missing, as `lost` and `unseen` of `inEntity`. The step makes each a fact the process records,
    as a death or an activation, or a decision the machine takes from the facts it is given. A history of
    `machine.test_histories.ts` that fails is replayed by its counterexample before anyone calls it the host's. The
    step decides whether a counterexample found once becomes a fixed history. It is done when no event of the machine
    is chosen from an absence, each decision moved into the machine has a test of `src/machine.test.ts` and a mutation
    that fails without it, and `bun run mutations` passes.
24. **The tests the host decides.** (Opus 5.5 · medium) It depends on nothing, and fixes bug 127 of
    [`bugs.md`](bugs.md). Bugs 125, 128 and 129 left with their fixes: 128 was the runtime's, and 129 a test with
    Bun's limit of five seconds. A test whose work takes seconds on a fast host now declares 60 seconds, since a
    `timeout` of `bunfig.toml` is ignored and a preload sets the limit of the first file alone, under Bun 1.4.5. Bug
    127 waits to be seen again: `bun run mutations --discover` now names the tests a hung file printed. Each test
    passes or fails the same on any host: a wait is on the test's clock or on a signal, never on the host's speed. It
    is done when bug 127 leaves its file, and twenty runs of `bun run test:parallel` and of `bun run test:postgres` in
    a row pass on this machine. On 2026-12-14, after the fixes, twenty runs of the first passed, and seventeen of the
    second, side by side, before the owner stopped them.
22. **Several machines, on Effect Cluster and PostgreSQL.** (Fable 5.2 · high) It depends on steps 24 and 25, and it is why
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
    The waker's entities passed over rest on the rule too: a fire that died in a migration may not die once a runner
    of another version rewrites the row, and the process reads that entity again only at its next deploy.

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
