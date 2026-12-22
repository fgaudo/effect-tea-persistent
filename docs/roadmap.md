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

The hunt of 2026-12-22 opened 24 bugs, listed in [`bugs.md`](bugs.md) with a cause and a fix proposed for each. Each
step below fixes the bugs it names. It is done when their tests are each a `test` in the file of the tests of what
they fix, their entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`,
`bun run links` and `bun run mutations` pass. The runtime and the storage have about as many lines as their budget
allows, so a step looks first for what it can take out. The next number is 54.

- **Step 48. The runs and the waits of a process**: bugs 135, 136, 138 and 141. (Opus 5.5 · high) It depends on no
  step. It passes `bun run test:release` too. Bug 135 comes first, since one line mends it. Bug 136 changes where a run
  is forked, on which rest the comment of `acted`, a spike on forks, and the region of the claim of bug 138.
- **Step 49. What is stored comes back**: bugs 142, 143, 144 and 157. (Opus 5.5 · high) It depends on no step. It
  measures what decoding each state costs a step, with `spikes/runtime-cost.test.ts`, before it chooses the fix of
  bug 143.
- **Step 50. What a client or an older launch may do**: bugs 137, 152 and 156. (Opus 5.5 · high) It depends on no step.
  Bug 152 also corrects the doc comment of `Handle` on a process whose launch is behind.
- **Step 51. The waker**: bugs 139, 140 and 155. (Opus 5.5 · high) It depends on step 48, which changes the same loop.
  It passes `bun run test:release` too, and measures `due` again with 100,000 entities at rest.
- **Step 52. A rehearsal that does as the runtime does**: bugs 145 to 151. (Opus 5.5 · high) It depends on step 48,
  since bug 146 changes `ended` and `answered` of `src/runtime.ts`. Bugs 145 and 146 come first, since a test of a
  user passes on them where the runtime does otherwise.
- **Step 53. Names of indexes, and programs that send both ways**: bugs 153, 154 and 158. (Opus 5.5 · medium) It
  depends on no step. An example or a test of the types shows two programs that both send.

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

- **Several machines, on Effect Cluster and PostgreSQL**, step 22. (Fable 5.2 · high) It waits for an
  application that needs a second machine. The owner parked it on 2026-12-20, and chose on 2026-12-22, once step 27 was
  done, to leave it parked. The agent had advised so, since the step adds Effect Cluster as a dependency, the largest
  source of bugs before the restart, and no example needs a second machine. Step 27 built the number of a launch for
  the whole database, in `effecttea_launch`, which is the fence below with one shard. A step reads it under an advisory
  lock that every step shares and a launch takes alone. The proposal of 2026-12-20 is below, and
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
  - **The holder learns of another runtime's step at a look**, a reading of the database at an interval, which the
    step builds for its waker and for the readings that wait. Step 33 took out the one that ended the waits of
    readings, `looking` of `src/runtime.ts`, as one runtime needs none. No `LISTEN` of PostgreSQL ends the waits.
    `NOTIFY` takes a lock of the database at each commit, it is a premise of one driver, it needs a connection of its
    own, and a notice is lost at a reconnection, so the look would stay beside it. The cost is an operation that starts
    at the holder's next look, and a reading at each look on one machine too.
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
