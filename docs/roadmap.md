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

- **Step 57. The process, built as the spike runs it.** (Opus 5.5 · high) It depends on no step. Bugs 135, 136, 138 to
  141 and 145 to 151. Step 56 designed the process, in Fibers and locks of `docs/design.md`, and built it beside `src/`,
  in [`spikes/process/`](../spikes/process/process.ts): `process.ts` is the process, `runtime.ts` its fibers, and
  `rehearse.ts` a rehearsal on the process alone. `instead.ts` loads them in place of `src/runtime.ts` and
  `src/rehearse.ts`, as its comment says. This step moves the three into `src/`, and deletes `spikes/process/` and
  `spikes/process.test.ts`. It passes `bun run test:release` too, and `bun run test:worlds` and `bun run test:orders`
  without the forms of the bugs that step 59 fixes, for a minute or more each.
  - **What the spike holds.** The worlds on the three hosts and the orders, by `--without=142,143,144,157`, the 37
    crossings, every test of `src/rehearse.test.ts`, and the `test.failing` of each of the thirteen bugs, which passes.
    `bun run test:spikes` plays the worlds and the orders on it. On SQLite in memory a send took 141 µs where it
    takes 132, and a run of a chain of operations 403 µs where it takes 352: the owner and the signals, not optimized.
  - **Tests to write again.** Three tests of `src/runtime.test.ts` and one of `src/runtime.talk.test.ts` step an
    entity from the probe `AfterCommit` of its own step, and now wait for the owner for ever: `a resumption while the
    process still holds a dead operation`, `a run that a step drops before the process starts its fiber`, `a commit
    given as failed while the step owed to its entity commits`, and `a resumption between the answer Suspended and the
    wait`. Each becomes a test that the second step waits for the first. `src/runtime.read.test.ts` imports `drive`,
    which went. A test of `examples/booking` and one of `examples/rental` send by a reference to a program their world
    does not run, and are answered `NotFound` today: the fix of bug 149 fails the run, so each names the program
    first. No other test of `bun test` fails on the spike. The mutations of `scripts/mutations.ts` name texts of
    `src/runtime.ts` that moved or went.
  - **What the step changes beside the code.** The first sentence of Fibers and locks goes. The moment In the
    transaction of Who may act, and when, claims no run. The glossary's Waker, Settled and Rehearsal, the diagram of
    `CONTRIBUTING.md`, and the doc comments of `World` and `Member` follow. A test of `src/form.test.ts` holds that
    `src/rehearse.ts` imports nothing of `src/runtime.ts`. `Unanswered` is the rehearsal's, so the tests import it from
    there, and the line of `runtime.ts` that gives it goes.
  - **Decided by the spike.** `answer` and `run` fail with `EntitySuspended` where a suspension keeps the end: a
    completion behind the message, or a death that the resumption runs again. That is bug 148, and the form of
    `scripts/worlds.ts` lacks its second path. A deploy waits for its restarts, which the waker takes. A run's end
    whose step failed in the database is owed after `retry`, with no loop of its own.
  - **Dropped by the spike.** Effect's `RcMap` for the owners: its map closes with its scope, and a `get` after that
    interrupts its caller. `Effect.tx` for the facts and the owner: a synchronous act is atomic at no cost, and a
    map in one `TxRef` wakes every wait at each step. A yield added on SQLite: the fiber of the jobs and the signals
    took out the orders that SQLite alone showed, and `bun run test:orders` gives SQLite the yields of a pool. The cut
    of the world's lock: without it an order shows `the state holds an operation that does not run`, within a minute
    of `bun run test:orders`, so the acts of a rehearsal stay one at a time.
  - **Left to this step.** The world deploys a program at the first send of a run, under a lock, in the spike. This
    step cuts it, as the runtime deploys nothing by itself: `World.deploy` of a name the world does not run deploys it
    in the process that runs, `onRehearsal` of `src/runtime.test_hosts.ts` deploys `late`, and the test of bug 151
    names its program first. The probe is some 24 lines that only tests use: a client that wraps `withTransaction`,
    as `losing` of the hosts does, may give `BeforeCommit` and `AfterCommit` in its place.
  - **The budget.** `process.ts` and `runtime.ts` have 1,367 lines, where `src/runtime.ts` has 1,270. The owner said on
    2026-12-22 that a budget is raised rather than fought. So this step raises the budget of the runtime and the
    storage in `AGENTS.md`, and says in its commit what the lines buy: thirteen bugs closed by construction.

  It reads again the open questions on a send given up while it waits for its lock, on a droppable operation's
  finalizer, on a run that sends again at every `retry`, and on a suspension told to another act of a rehearsal. The
  wait for the owner is the caller's to give up now, and the wait for the database's lock is not.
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
  which lets a program refuse each message of bugs 142, 143 and 157, to what each fix refuses. A fix that suspends an
  entity, as at an activation, adds its text to `causes` there, or the worlds find the suspension as a fault.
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
  look first: a chain of thousands of operations (136), a runner's own transaction (137), a timer that arms itself again
  from the time before (139), a host's clock that stands still (140), a deploy given up (141), a program not deployed
  (149), a call of a process whose launch is behind (152), the names of indexes (153, 154), the plan of a statement
  (155) and the options of a client (156).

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
