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

22. **Several machines, on Effect Cluster and PostgreSQL.** (Fable 5.2 · high) It depends on nothing, and it is why
    Cluster was asked for. Before it begins, it reads the first run of the job `release-postgres` of `ci.yml`, which
    runs every case of `test:postgres` on a server and which only the owner starts. Where no run is there, its report
    says so. Cluster assigns the shards, and a shard's runner runs the operations of the shard's entities
    and fires their timers. The step's own transaction is the fence, so the step waits for no change of Cluster. On
    2026-12-20 the fence asked for in [Effect-TS/effect#10058](https://github.com/Effect-TS/effect/issues/10058) is
    still open with no answer, and nothing after 4.2.1 adds one. Nothing
    of the library's is persisted in Cluster, and no statement of the library reads Cluster's tables. The step decides
    three things: how an operation that acts at most once is claimed, which version of a program steps a row during a
    rolling deploy, and whether a request is routed to the shard's runner or stepped where it arrives. It also weighs
    whether a program on one machine runs on Cluster too, with `SingleRunner`, or without it, as a process that holds
    every shard. Cluster in every program would give one mechanism for one job. Without it, a program on one machine
    needs no table of Cluster, no `RunnerStorage` and no module marked unstable. Its runtime then learns its shards
    from a layer, as all of them or as Cluster's, and `deploy` stays as it is. A planned stop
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
    On 2026-12-20 Cluster has no fix for a rolling deploy, only a draft by a contributor with no review since
    2026-11-13, [Effect-TS/effect#10430](https://github.com/Effect-TS/effect/pull/10430). In that draft a runner leaves
    a persisted message it cannot decode in storage for a runner that can, where 4.2.1 answers the message with a
    defect. The draft gives a runner no version, so a shard can still move to an older runner.
    The waker's entities passed over rest on the rule too: a fire that died in a migration may not die once a runner
    of another version rewrites the row, and the process reads that entity again only at its next deploy.
    Step 25 left the runtime no event to choose: a transaction gives `meet` of `src/machine.ts` the runs its process
    holds, or that it has not activated the entity, and the machine decides. So a shard gained is a process that has
    activated none of the shard's entities, and a shard lost forgets their runs and that it activated them. Two
    runners that step one entity still start each other's operations, which the claim of this step ends.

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
