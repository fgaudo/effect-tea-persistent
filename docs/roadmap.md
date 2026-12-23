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

The third hunt, of 2026-12-23, read `src/machine.ts`, `src/process.ts` with `src/runtime.ts`, and `src/rehearse.ts`. The
hunts of 2026-12-22 and 2026-12-23 before it found 24 and 16 bugs, all fixed. This one found 12, 177 to 188 of
[`bugs.md`](bugs.md), of which one is High and four are Medium. The machine and the process hold five of them, one above
Low. The rehearsal and the checks of a program hold the others. The owner asked for a plan that closes their classes, by
construction where it can be, and that joins the parts that do one job apart. The owner approved steps 67 to 72 on
2026-12-23.

| Class | Bugs | What closes it | How |
| ----- | ---- | -------------- | --- |
| One job is written twice, and one copy lacks a rule of the other | 180 to 183, 186, 188 | The process and the machine do each job whole, and a rehearsal takes no part that it could join by hand | construction, and a list of what it takes that a test holds |
| A strict rule of a rehearsal holds in one act and not in its twin | 177, 178 | `fire` is `advance` to the timer's time, and the two resumptions are one | construction |
| What the process does not hold is read as what never was | 179, 184 | A look that finds nothing left waits for the owner of each entity under way. `unknown` is told where the process cannot tell | construction for 179, a sentence for 184 |
| A loop takes a share, and what fails keeps its place in it | 187, as 139 and 174 | One function owes a step, behind every other | construction for this loop, a test for each loop |
| A value of the program is handled outside the guard that makes its defects | 185, as 144 | One function of the machine orders a value, inside the guard | construction |

A sixth cause is behind all: the drawn worlds play none of the forms that the reviewers wrote by hand. Step 67 mends
that first, so that the open bugs measure it.

A prototype of steps 68 to 70 lies in `spikes/step-68.patch`, `spikes/step-69.patch` and `spikes/step-70.patch`, for
`git apply` in that order. It turns the tests of every bug but 184, and 29,000 drawn worlds and orders kept their
promises on it. The tests of `src/` and of the examples pass, save those a step names and the mutations whose text
moved. A step begins from its patch, removes it, and writes what the patch lacks: its mutations, its documents, and the
bugs' tests in their files. Another model reviewed the plan and the first prototype. It found four regressions, whose
tests are in `src/runtime.beside.test.ts` of the first patch, and a check that step 70 made weaker, whose test step 70
writes.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. The runtime and the storage have about as many lines as their budget allows, so a step
looks first for what it can take out. The next number is 73.

- **Step 67. The checks draw what the reviewers wrote by hand.** (Opus 5.6 · high) It depends on no step.
  - The runtime's host of `src/runtime.test_hosts.ts` hears of a commit late, by a drawn number of yields, as a pool
    does. `settledChecked` of `src/runtime.test_worlds.ts` judges a call only where the process was busy as the call was
    made. It judges one beside a fire too.
  - The rehearsal's host plays a member's `fire`, `resume`, `answer` and `{ crash: true }` where the world has such an
    act, and not the handle alone. A runner of the worlds acquires by a send, and sends again as it releases.
  - A test takes each loop that serves a share: the steps owed, a page of the due timers, a batch of the sweep and a
    page of `reindex`. All before one entity go on failing. That one is served within a number of rounds, and an entity
    that goes on failing is tried once in each `retry`. The first prototype was fair, and tried 69 times where it owed
    11.
  - It is done when drawn worlds find bugs 178, 179 and 180, and the test of the loops finds 187, with no help of their
    `test.failing`. The commit names the form the worlds lack for each other bug.
- **Step 68. A look waits for the owners, and a step's death is told.** (Opus 5.6 · high) It depends on step 67. Bugs
  179, 184, 187 and 188.
  - A step holds the owner of its entity from before its transaction until the process has acted on it. So `still` of
    `src/process.ts`, once a look found nothing left, takes each owner once, and looks at the count of the facts again.
    `settled` and the drain both wait by it. The drain then waits for the operation that a step under way starts.
  - Dropped: a set of the steps under way, on which `settled` never ended beside callers that never pause. The owners
    serve their waiters in order, so a look waits for no step that begins after it. The step holds that by a spike.
  - `owe` alone writes a step owed, behind every other, and a round takes each entity once.
  - `alone` is the death of a step that no caller hears of, for the waker and for the end of a run alike. A run whose
    end no step can take is `stuck`: the process goes on holding it, since the machine starts again an operation that no
    run is held of, and no wait counts it. It passes no entity over, so no deploy dies of it. The guard of a closed
    process in `alone` has no test yet: the step finds one, or takes the guard out.
  - 184 stays as it behaves, and its test turns to hold `unknown`. The design says one rule in place of a case. An
    at-most-once operation is given `unknown` wherever the process holds no run of it and cannot tell that it never
    started: after a crash, at a resumption, and at the first transaction of an entity the process does not remember.
    The comments of `remembered` and of `meet` say so too. An entity forgotten among 10,000 others, while the step it is
    owed goes on failing, shows the last case.
  - The process grows by about 60 lines with step 69, so the budget rises to 3,400 if nothing goes.
- **Step 69. A rehearsal's acts are the process's.** (Opus 5.6 · high) It depends on step 68. Bugs 177, 178, 180, 182
  and 183.
  - `ran` of `src/process.ts` is the life of a runner on both hosts. It calls the runner only where the process still
    holds the run, with no yield between, and makes its `Entities`. A run whose host ended its life sends nothing more.
    A process that stopped holds no run.
  - The host gives the process its time, so the clock and the second `Entities` of a rehearsal go.
  - `fire` moves the time as `advance` does, and fires every timer due by then. It reopens a decision of `38dd007`, that
    `fire` ends as its timer fires. The new fact is bug 177, which that end hides. The test `ends as its timer fires,
    and leaves one due at the same time to the next act that moves the time` goes. A test can then do nothing between
    two timers due at one time, which the runtime may, and the design and the comment of `fire` say so.
  - A resumption forgives a suspension only where it answers `StillSuspended`, by one function for the member and the
    handle.
  - `fire` of a timer no longer under way is `Dropped` with no step. So `src/rehearse.ts` takes no `Process.step`, and a
    test of `src/form.test.ts` lists what it takes. The open question on such a `fire` is read again.
- **Step 70. A program's value has one way through the machine.** (Opus 5.6 · high) It depends on step 67. Bugs 181, 185
  and 186.
  - `candidate` of `src/machine.ts` is an entity in a state, and what a caller's message does to it.
    `projectionViolations` asks it. A message whose step dies is a new violation, `Failed` with its reason, whether the
    projection allows the message or not. An `update` that throws was told by a throw of the check, and stays told.
  - The state is read back as the storage gives it, so the test on `-0` changes. A state on which `work` dies throws,
    where it passed, and the comment says so, since generated states meet it. A message accepted costs a step: 200 of
    them on a state of 2,000 items took 0.2 s.
  - `compared` of the machine orders a value, inside `byProgram`. `requestKey` alone orders one outside, which is the
    runtime's and is bounded. One `textOf`, in `src/program.ts`, shows what was thrown.
- **Step 71. The parts that agree today are joined.** (Opus 5.6 · high) It depends on steps 69 and 70. No test shows a
  difference in them. It is done when the commit says of each part below that it is joined, or why it stays, and the
  histories, the worlds and `bun run mutations` pass. A part is joined where the code gets shorter.
  - `check` steps the event `Restart`, and the runtime calls `meet`, which a property holds equal. `check` calls `meet`
    too, and `Restart` leaves the machine if its tests get no longer.
  - The JSON of a piece of work is written by hand in `encodeWork` and read by `workOf` of `src/storage/rows.ts`. One
    codec serves both. `checkWork` then loses its check of the last date, where bug 142 was.
  - The name of a run, the address of an entity, the reading of a migrated value and the exact digits of a number past
    2^53 are each written two or three times. Each gets one function.
  - What of the stored work should run and does not is found by `heldBy`, `activate` and `meet`, each by itself. It is
    the last, since bugs 169 and 184 lie there and no test guides the change.
  - These stay apart, each for a reason. The four forms of a retry differ in who lives on through a drain. A deploy and
    the waker ask for other facts than `settled`. What SQL finds by an index the machine decides again under the lock.
    `send` and `create` tell a defect at different moments.
- **Step 72. A fourth hunt, as the measure.** (Opus 5.6 · high) It depends on steps 67 to 71. A reviewer for each of the
  three areas of the third hunt, and one for `src/storage/`, which that hunt left out. A worktree made for a subagent
  starts from `origin/main`, so each reviewer first checks out the commit of the local `main`. A reviewer begins from
  each rule of `docs/design.md`, and looks for a second place that should keep it. The step is done when the hunt finds
  no bug above Low, and none of a class the table says is closed by construction. The `unknown` of step 68 is told, not
  closed.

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
