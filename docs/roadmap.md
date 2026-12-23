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

The hunts of 2026-12-22 and 2026-12-23 opened 40 bugs, 135 to 174, and each is fixed. The owner then asked which classes
of bugs the project can make impossible. Steps 54 to 60 took out six causes of the first hunt. A reading of the 16 bugs of
the second one found five that are left, with a prototype of the remedies and a review of it by another Opus.

1. **Each wait chooses its protections by hand**: the signals that end it, the refusal of a transaction of the client, and
   what it gives once the process has stopped. Bugs 162, 166 to 168 and 173 come from it, and so does bug 175, which is
   162 again on the other host. Step 62.
2. **A rehearsal keeps copies of what its process holds**, and each act looks by hand for what died. Bugs 164 and 165, and
   150 and 151 before them. Step 62.
3. **Null is both no reason and a reason.** Bugs 157, 159, 163 and 176. Step 65.
4. **A cost grows with a size no test varies.** Bugs 170 to 172, and 155 before them. No construction is known, so a
   measure holds it. Step 66. Bugs 139 and 174 are of a loop's fairness, which it does not show.
5. **The drawn worlds do not play what users call.** None calls `settled`, `expire` or `suspended`, nor closes with a
   drain, and `settled` alone had four of the 16 bugs. Step 64.

Bugs 160, 161 and 169 share no cause with another. A commit given as failed leaves the process ignorant of what it stored,
which bugs 138 and 169 come from. No step takes that out: the entity is owed a step, and the tests of
`src/runtime.waits.test.ts` hold what a first design of step 62 lost of it.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. The runtime and the storage have about as many lines as their budget allows, so a step
looks first for what it can take out. The next number is 67.

- **Step 64. The drawn worlds play every call of the public surface.** (Opus 5.6 · high) It depends on no step. It is the
  net under step 62, so it comes first. The worlds call `settled` beside the acts, and check that it ends only with no run
  under way, and that it ends once nothing is stored to do. They call `expire` and `suspended`, and close with a drain. A
  table typed by the names of `Handle` and of `Runtime` says which act plays each call, or why none does, so a call added
  with no act does not compile.
  - On 2026-12-23 fifteen lines in `advance` of `src/runtime.test_hosts.ts` did so for `settled`. On the code before the
    fixes, at `90f16a7`, the worlds then found bug 167 with no help, in a minute, on SQLite and on PGlite.
  - `settled` is called with the clock still too, since a tick of the worlds is as long as `retry` and hides a wait that
    ends late. Two false alarms are known: a step owed after `Lossy`, which no reading of the database shows, and a
    droppable run just dropped, which `stage.waiting()` still holds.
  - It is done when the worlds find bugs 166 and 167 at `90f16a7`, or the report says what form they lack for one.
- **Step 62. One wait, and one writer of the facts, under both hosts.** (Opus 5.6 · high) It depends on step 64. Bug 175.
  [`spikes/step-62.patch`](../spikes/step-62.patch) is a prototype on `38dd007`, which the step applies, reads and removes.
  It passed `bun test` but for the texts of the mutations, and the worlds and the orders of a minute each.
  - **`until` is the wait of every call**: `settled`, a deploy's, `readAfter` and a send with no reply. It refuses a
    transaction of the client, and ends as the process stops with what its caller must say, as an argument the types
    require. It leaves the caller's region as it is. A wait made interruptible inside a region closed to interruption
    loses the send of a finalizer, and what an acquisition took is never released.
  - **`change` alone writes the facts that fibers wait on**, which have read-only types, and tells their signals. So a fact
    of the memory that changes in silence does not compile. `published`, `poked` and the end of a suspension speak of the
    database, and the act on a commit still tells them by hand.
  - **`settled` counts what it found only where no fact changed since it began to look**, in the place of `p.runs`. It
    still reads the timers in the database. A first prototype kept the earliest timer in memory for it, and broke the
    waker in four ways: a tool of the tests is no reason for the waker to keep one more fact.
  - **A world of a rehearsal holds its process alone**, without its own maps of programs and deployments. The process tells
    its host of an entity suspended or passed over by one hook, and `act` fails with whatever fell during it. Where the act
    itself failed too, it gives both causes, which the prototype does not.
  - The prototype tells `changed` after every step, which costs 4% of a step. The step tells it only where a fact
    changed, so that callers' steps that start nothing do not hold `settled` back.
  - The budget rises by about 55 lines, and the rehearsal loses 22. It is done when bug 175 is fixed, the tests of
    `src/runtime.settled.test.ts` and `src/runtime.waits.test.ts` pass unchanged, and `Fibers and locks` of `design.md`
    names the two functions.
- **Step 65. Null is no reason, by the types.** (Opus 5.6 · medium) It depends on no step. Bug 176. The `rejection` schema
  of a program refuses one whose encoded side holds null, as `Schema.OptionFromNullOr` does, by `Exclude<Json, null>`. The
  check of `replied` in `src/machine.ts` goes. A migration of `rejection` is given no null and may give one, which says that
  the version drops the reason, and `migrationOf` then reads it no further, in the place of `upReason`. On 2026-12-23 the
  type compiled over `src`, `examples`, `spikes` and `scripts`, but for the tests of that very case and `Reason` of the
  worlds.
- **Step 66. A few costs, each at two sizes.** (Opus 5.6 · medium) It depends on no step. A test times an act at a size and
  at four times it, once it has checked that the entity reached the size. It fails above 6 times for an act that reads what
  grows, and above 2 for any other. Its cells are where the code loops over stored rows: a send against the entity's keys,
  against the messages that wait on a suspended one, and against other entities' replies past their time. At `90f16a7` they
  gave 9.5 times for bug 170 and 3.0 for bug 171, and 2.8 and 1.1 at `38dd007`. A resumption grows as the square of the
  messages that wait, as an open question says, and is no cell. A test of `src/form.test.ts` refuses a list spread into the
  arguments of a call in `src/`, which was bug 172.
- **Step 63. A third hunt, over four files.** (Opus 5.6 · high) It depends on steps 62 and 64 to 66. A reviewer for each of
  `src/machine.ts`, `src/process.ts` with `src/runtime.ts`, and `src/rehearse.ts` reads as those of 2026-12-23 did. It
  begins from what they did not do: a pool of PostgreSQL, whose statements take time. Before its fix `settled` ended
  early in 15 rounds of 20 with 1 ms added to each statement, and in none of 100 with none added. The step is done when
  the hunt finds no bug above Low, and none of a class that a step above took out. The criterion of step 61 was no bug at
  all, and a bug that takes a yield at one instruction is no reason to hold the features back.

## Later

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
    runtimes pass the worlds of `src/runtime.test_worlds.ts` with a runner killed and a shard moved during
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
