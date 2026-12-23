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

The hunts of 2026-12-22 and 2026-12-23 found 24, 16 and 12 bugs, all fixed. The fourth, of 2026-12-23, found 14, 189 to
202 of [`bugs.md`](bugs.md), of which one is High and four are Medium. Four of them lie in `src/storage/`, which the
third hunt did not read. So the measure is not met: two classes that the plan of the third hunt called closed by
construction came back. More than ten bugs are open, so no feature is built.

| Class | Bugs | Why it came back, or what it is | What closes it |
| ----- | ---- | ------------------------------- | -------------- |
| A strict rule of a rehearsal holds in one act and not in its twin | 189, 190, as 177 and 178 | The twins were joined two by two, and the rule stayed in an act | The world holds the rule where it hears of each step, whichever act took it |
| One job is written twice, and one copy lacks a rule of the other | 191, 195, 201, as 180 to 183 | A list held what a rehearsal takes, and not the launch it does without | A rehearsal launches as the runtime does, and one list names the tables a run leaves rows in |
| What has stopped goes on by another way | 194, 199 | The end of a run, and of a process, is written by each way to end it | A phase never goes back, and a run's life ends wherever its fiber does |
| A regression of the fixes | 192, 196 | Each test held the case of its bug alone | A test beside work that goes on, and one on the class of what is thrown |

The other bugs, 193, 197, 198, 200 and 202, share no cause.

A sketch of every fix lies in `spikes/fourth-hunt.patch`, for `git apply` at the commit that added it. With it the test
of each bug passes, except that of 198, which no longer compiles. Of the other tests of `src/` and of the examples three
fail: the text of the mutations, the plans of the statements, and the test that expects the table bug 202 leaves. A step
takes from the sketch what its lines below say, and writes the mutations, the documents and the tests in their files.
The last of steps 73 to 76 removes the patch.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail, and looks for the other places
where the cause of the bug lies. The next number is 78.

- **Step 73. The world of a rehearsal holds its strict rules, and launches.** (Opus 5.6 · high) It depends on no step.
  Bugs 189, 190, 191 and 194.
  - The last firing of each key is the world's, and is forgotten as the time moves. The sketch does no more. A key that
    a caller's message arms again at a time already passed is no loop, so the step decides how such a message clears it,
    and tests that.
  - The check of an operation that comes back the same leaves `complete`, for a place that every step reaches. The
    sketch reads the storage before and after a resumption, which is a third copy, and is not to be kept.
  - Each process of the world takes a number by `raise`, as a launch does, and the gate then refuses the older one. The
    sketch holds this whole. The comment on `making` says otherwise, and changes. What becomes of a suspension that a
    late step of the older process made is read again, since `acted` tells no act of it.
  - A run's life is over before its finalizers run, whoever ends it. The sketch does it by a fiber raced beside the
    runner, and a shorter form is looked for.
  - `run` with `{ crash: true }` of a runner that dies suspends the entity and restarts nothing. Its comment says so.
- **Step 74. A drain waits for what it asks, and a phase never goes back.** (Opus 5.6 · high) It depends on no step.
  Bugs 192 and 199.
  - After the owners, a drain asks again whether an at-most-once operation runs, and does not compare the count of the
    facts. `settled` goes on comparing it, since the start of any run matters there.
  - With the sketch, ten callers on PGlite still held a drain for 1.7 s. The step finds out whether that is the wait for
    each owner in turn, on one connection.
- **Step 75. The storage compares, sorts and clears by one rule each.** (Opus 5.6 · high) It depends on no step. Bugs
  193, 200, 201 and 202.
  - 193: a number is bound by its digits and read by `json_extract(?, '$')`, as a row's is. On 3.46.1 this left no
    mismatch in 300,000. A spike holds that the two are read alike. An index that an older SQLite wrote still holds what
    it misread, and the step says so in the design or makes the index again. The plans of a page are read again.
  - 200: the error has no code, and Effect gives the same after a full disk of SQLite, by
    `spikes/sqlite-full-volume.test.ts`. The sketch reads its message, which a spike must hold if the step keeps it.
  - 201: a step deletes the row as it ends the run, and `expire` takes one that a receiver stored after that. One list
    of the tables serves both. The plan of the deletion needs an index by the sender, or a word on why the table is
    small.
  - 202: the test at the words `leaves no object of its own` of `src/storage.test.ts` expects the table, and the
    design says that none is left. The sketch drops the table where it records nothing. Two launches at once are the
    case to test, since one may drop the table of the other.
- **Step 76. The checks of a program see what the runtime sees.** (Opus 5.6 · medium) It depends on no step. Bugs 195,
  196, 197 and 198.
  - The sketch holds the four. For 195 the step looks first for one function that takes a caller's message, for `send`
    and for `candidate`. `keyOf` lets out the same private error as 196, to a rehearsal's `pending`.
  - 198 is a type: the projection extends what its schema encodes to, so a brand compiles and `NumberFromString` does
    not. The fixtures and the examples compile with it.
- **Step 77. A fifth hunt, as the measure.** (Opus 5.6 · high) It depends on steps 73 to 76. A reviewer for each of the
  four areas of the fourth hunt. A worktree made for a subagent starts from `origin/main`, so each reviewer first checks
  out the commit of the local `main`. A reviewer begins from each rule of `docs/design.md`, looks for a second place
  that should keep it, and reads the commits of steps 73 to 76 for regressions. The step is done when the hunt finds no
  bug above Low, and none of a class the table says is closed.
  - The fourth hunt left these suspicions, with no test. In a rehearsal, an `answer` interrupted between the record of
    its end and the owner may be delivered by the next step. An `advance` may pass a timer that a run beside it arms, in
    a program the round has read. In the runtime, a deploy that a newer launch refuses may leave a sweep running until
    its next interval. A call within the caller's own `Effect.tx` may hang. In the storage, only `migrate` asks for
    `BEGIN IMMEDIATE` by name, and the gate relies on the driver's default.
  - These stay apart, each for a reason. The four forms of a retry differ in who lives on through a drain. A deploy and
    the waker ask for other facts than `settled`. What SQL finds by an index the machine decides again under the lock.
    `send` and `create` tell a defect at different moments. `checkWork` refuses a time that `workCodec` refuses too, to
    name the time in its reason. A finding that such a pair differs is a bug only where the reason does not cover it.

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
