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

The hunt of 2026-12-22 opened 24 bugs, listed in [`bugs.md`](bugs.md), a day after no bug was open. The owner then
asked what the bugs share. A reading of the 46 bugs numbered since the restart found six causes, so each step below
takes out a cause, and a bug is fixed where its cause goes. The fix proposed in a bug's entry is a lead. The
`test.failing` of a bug is the test that its step turns into a `test`.

1. **The process is written twice.** A rehearsal shares the step, and writes again what is around it: the waker's
   loop as `fireBy`, the life of a run, the restart and the deploy. `src/runtime.ts` branches four times on
   `p.driver`. Bugs 145 to 151 come from it, and four closed before them, after steps 5 and 18 had closed the class.
2. **A step has no one owner in the process.** The database's lock ends at the commit, and the process acts after
   it. Claims made before the commit and undone, steps owed, and forks and wakes on the caller's stack fill that gap.
   Bugs 135, 136, 138 and 141 come from it. So did bugs 130 to 133, each closed by a rule of its own.
3. **Each entrance chooses its guards by hand.** Bugs 137, 152 and 156 are a guard that one entrance left out.
4. **What enters is not held against what the database gives back.** Each kind of value has a check of its own. Bugs
   142, 143, 144, 153, 154 and 157 come from it, and five closed before them.
5. **A loop has no bound, and a statement no plan.** Bugs 139, 140 and 155 come from it.
6. **Each check verifies a list, and the bugs stood outside the lists.** The histories play one entity, its acts one
   after another, on a toy that holds integers and strings. The bugs are two of one thing at once, a feature met by a
   deploy, a restart or a suspension, a value at its end, and a size. effect-tea said the same of its own hunt of
   that day, in its commit `580e661`. The worlds of `src/runtime.test_worlds.ts` answer the first three.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. The runtime and the storage have about as many lines as their budget allows, so a step
looks first for what it can take out. The next number is 62.

- **Step 55. A search of the orders of the runtime's fibers.** (Opus 5.5 · high) It depends on no step. It brings over
  the scheduler of effect-tea's tests, `test/scheduled.test_scheduler.ts`, which rests only on what Effect's `Scheduler`
  documents, and plays the worlds of `src/runtime.test_worlds.ts` under orders drawn by a seed. Step 29 did not bring it
  over. A crossing runs one act whole at each yield of one step, so no test divides two fibers at more than one point
  each, and none orders three. Bugs 138 and 151 are such orders. The search is an alarm and holds no check: it runs by a
  script of its own and by a job of the CI, and an order it finds becomes a test that a gate decides. It is done when a
  seed finds bug 151, and another finds bug 138 on a client whose commits fail as told. The worlds lack two forms that
  these need: a run whose requests at once are the first to reach a program, and a commit given as failed. After acts at
  once that do not commute, a world checks its promises alone, and no longer that the hosts show the same.
- **Step 56. One owner of a step, and one process under the runtime and a rehearsal: the design and its spike.**
  (Fable 5.2 · high) It depends on no step. It writes Fibers and locks of `docs/design.md` again, and builds a spike
  before anything is deleted. The reading proposed what follows, and no test holds any of it yet.
  - **An owner of each entity in the process**, held from before the transaction until the process has acted on the
    commit. No claim is then made before a commit and undone. The review of November took the locks of the process
    out, and the chain of bugs 130 to 133 and 138 is the new fact.
  - **A step performs nothing itself.** It changes the facts of the process, and queues each fork, wake and poke for
    one fiber of the runtime, as effect-tea's engine queues its jobs. effect-tea did not bound its yields. Its step
    is one synchronous thunk, and an entry made during a step acts as the same entry made once the step has returned.
  - **One primitive for a check that waits**, in place of the four written by hand that the open question lists.
    `Effect.tx` and the modules `Tx*`, stable in Effect 4.2.1, were weighed on 2026-12-21 and left, since no bug was
    open in the waits. Bug 135 is the new fact.
  - **The same yields on both dialects.** A statement of SQLite is synchronous, so SQLite hides the orders of a pool,
    and shows orders no pool has. Bugs 135 and 136 are SQLite's alone, and bug 151 needs yields that SQLite lacks.
  - **One round of the waker and one life of a run**, which the runtime loops over and a rehearsal calls, so that a
    host decides only when. effect-tea first ran its tools on the whole engine, and went back: a tool that waited for
    a fiber of the engine hung. Its tools share the store and the function that runs a command, and a lint refuses
    them any other import. Here a test of `src/form.test.ts` would hold what `src/rehearse.ts` imports.
  - **Promises to cut**: the acts of a rehearsal from two fibers, which effect-tea left unspecified, and the deploy of
    a program at the first send of a run in a world.

  It is done when the spike passes the worlds, without the forms of the bugs it leaves open, and the crossings with no
  claim before a commit, the runtime and the storage have fewer lines than today, and step 57 holds what the spike found
  and what it dropped.
- **Step 57. The process, built as step 56 designed it.** (Opus 5.5 · high) It depends on steps 55 and 56. Bugs 135,
  136, 138 to 141 and 145 to 151. It passes `bun run test:release` too, the search of step 55, and `bun run test:worlds`
  without the forms of the bugs that step 59 fixes. It reads again the open questions on a send given up while it waits
  for its lock, on a droppable operation's finalizer, on a run that sends again at every `retry`, and on a suspension
  told to another act of a rehearsal.
- **Step 58. One gate for every write.** (Opus 5.5 · high) It depends on no step. Bugs 137, 152 and 156. Every
  transaction that writes passes one function of the storage, which reads the launch, refuses a transaction of the
  client, and runs on a client that renames nothing. A function that writes takes a value that only the gate gives,
  so that an entrance added later leaves no guard out. Bug 152 also corrects the doc comment of `Handle` on a process
  whose launch is behind. The step reads again the open question on `transformQueryNames`.
- **Step 59. What is stored comes back.** (Opus 5.5 · high) It depends on no step. Bugs 142, 143, 144, 153, 154 and 157.
  One function of `src/machine.ts` admits what a step stores: it decodes what it encoded, and compares the two, for the
  state, the work, a reason and a projection. The step measures what that costs a step, with
  `spikes/runtime-cost.test.ts`, before it chooses. `checkProgram` refuses a name that becomes an identifier or a path
  of SQL outside one grammar, and two names that differ by case alone, in place of a quoting for each dialect. The step
  reads again the open question on the name of a long index. It narrows `refusable` of `src/runtime.test_worlds.ts`,
  which lets a program refuse each message of bugs 142, 143 and 157, to what each fix refuses.
- **Step 60. A plan for each statement.** (Opus 5.5 · medium) It depends on step 57, which changes the waker's
  reading. Bug 155. A test reads the plan of each statement that a step or a round runs, on both dialects, with rows
  enough to tell a scan from an index. A test of `src/form.test.ts` checks that it leaves out no statement of
  `src/storage/`. The step reads again the open question on the sweep.
- **Step 61. A second hunt, as the measure.** (Opus 5.5 · high) It depends on steps 57 to 60. A hunt as that of
  2026-12-22 reads the six areas again, with a reviewer for each, and each reviewer keeps the programs it writes as
  tests. The step is done when the hunt finds no bug in `src/machine.ts`, `src/runtime.ts` and `src/rehearse.ts`. A bug
  it finds there names its cause, among the six or a seventh, and the step that takes the cause out comes before any
  feature.

  The drawn worlds join `bun test`, in the place of the histories of one entity on the runtime and on a rehearsal, which
  two mutations name. The worlds found 10 bugs of the first hunt, and lack the form of the others, where the reviewers
  look first: a chain of thousands of operations (136), a runner's own transaction (137), a commit given as failed
  (138), a timer that arms itself again from the time before (139), a host's clock that stands still (140), a deploy
  given up (141), a program not deployed (149), an order of fibers (151), a call of a process whose launch is behind
  (152), the names of indexes (153, 154), the plan of a statement (155) and the options of a client (156).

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
