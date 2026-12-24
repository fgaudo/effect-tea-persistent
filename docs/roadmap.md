# Roadmap

The steps from here to a library, in order. The library is the server half of the Elm architecture end to end on
Effect: [effect-tea](https://github.com/fgaudo/effect-tea) in the browser, entities on the server, and one set of
schemas for both. [`review-2026-11.md`](review-2026-11.md) says why the work starts again from the pure core, and
what the owner chose on 2026-11-21. A step that is done leaves this file. The code and the roadmap before the
review are at the tag `pre-restart`. A step keeps its number once another leaves, so that a citation of it stays
true.

Each step names its model and effort, what it depends on, and how to tell it is done. A hard design is a step of its
own, before the steps that build it, and is marked so beside its level, as (Opus 5.6 · xhigh, a hard design). The step
to do is the first of Next whose dependencies have left this file, and that waits for no answer of the owner. The steps
that fix bugs come first, since no feature is built while more than ten bugs are open.

## Next

The hunts of 2026-12-22 to 2026-12-24 found 24, 16, 12, 14, 10 and 5 bugs, and all are fixed. The last 5 are 213 to
217, with one High and no Medium. So the sixth hunt did not meet its measure, which was no bug above Low, and no
regression. It found no regression of the steps 83 to 85. But 213 came with `1278e3f`, of 2026-12-23, and the fourth
and the fifth hunt missed it. The storage and the pure core had no bug.

| Class | Before | Sixth hunt | What let the sixth through |
| ----- | ------ | ---------- | -------------------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201, 204, 209, 212 | | |
| An end is written by each way to end | 194, 199, 207 | 213 | The stop ends a send by an interruption, which reads as the run's own |
| A wait is right only beside a quiet process | 192, 203, 206, 208 | | |
| One value has two readings | 193, 197, 198 | 216 | A stored reply and a new one are one output |
| A failure crosses a border and loses what it says | 196, 200, 211 | 214, 217 | A stop that throws, and a suspension that no act holds as its own |
| A write lacks a guard that the gate gives | 191 | | |
| One act reads at two moments | 210 | 215 | A run by a key is two acts |
| None | 202, 205 | | |

Several of these bugs are regressions of fixes that joined two things which look alike and ask different questions. So
a step joins only what asks one question.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail. `docs/design.md` and the code
of the runtime are at their budgets, and a fix raises neither, so a step cuts there before it adds. The next number is
95.

The two trials of 2026-12-25 began from a need. Two applications were invented by agents that did not know the library,
and built by two others from the documents alone: the records and the workshop of six piano technicians, and the plots,
leases and burials of a board of seven cemeteries. Both verdicts were not to adopt the library, though both applications
passed their tests, and neither builder found a bug but the sender that step 93 mends. The first reason of both was one:
a step commits with no row of the application, and with no other entity. Step 92 is about that reason, and comes first,
since what it changes would be read and hunted again.

- **Step 92. A step and the application's rows in one transaction.** (Opus 5.6 · xhigh, a hard design) It depends on no
  step. The piano technicians needed a table of claims, a flag of what was started, a daily reconciliation and a reader
  of the outbox, only to keep records and entities in step. Their check that no job is returned while a part taken for
  it is not refitted runs before the send, so a part labelled between the two is missed. The cemeteries wrote a saga
  over three programs to place, move and give back one burial, with three states that wait for an answer, and two fields
  of what is being given back.
  - The design weighs at least three answers. A `create` or a `send` joins the caller's transaction, and the process
    acts on it only after the commit. A step writes rows of the application that the program derives, as it writes the
    projection. Or nothing is added, and the README says whom the library is not for, as it does since the trials.
  - It says whether each answer serves both applications. Several `send`s that join one transaction would confirm a
    burial over a plot and a day at once.
  - It says what each answer does to a pure `update`, to the locks of a step and to the one writer of SQLite, and to a
    commit given as failed. It weighs the second of the six rules of
    [`review-2026-11.md`](review-2026-11.md), that a step writes its own entity's rows alone. A step over two entities
    is weighed only to say why not, or what it would cost.
  - An answer that changes whom the library is for is a question for the owner.
  - The step is done when the choice stands in `docs/design.md` with its reason, Fable has reviewed it, and each thing
    to build is a step of this file, before step 94.
- **Step 93. The sender of a creation.** (Opus 5.6 · medium) It depends on no step. The types of `create` ask for the
  `sender` of a program that has one, and nothing reads it: `init` is given the flags and the time, and the `create` of
  `handleOf` in `src/process.ts` drops the sender. The doc comment of `Handle` says that it reaches `update`. The trial
  of the piano technicians so put who acted in the flags, beside the sender. The first choice is to give `init` who
  asked, as `update` has `meta.from`, since the same role then has the same form. The other is to take the sender out of
  `create`. A creation may come from an operation too, so `init` would be given an `Origin`. What changes with it is
  "`init` sees no sender" under Messages in `docs/design.md`, the same sentence in `docs/guide/outbox.md`, and the
  creations of a rehearsal, `{ flags, at }` and `world.create`, which take no sender. The step is done when no call
  takes a value that nothing reads, with a test that fails without it.
- **Step 94. What the guide does not teach yet.** (Opus 5.6 · medium) It depends on steps 92 and 93, and on what step 92
  plans, which may change the answers. Both trials wrote each of these by hand, or looked for a page on it. The step is
  done when each has a paragraph with code of an example that a test runs, or a line of its commit that says why not.
  - Telling another entity a value that changes while it is being told. An operation under way may not change, so the
    state holds what was told and what is being told, or a queue under one key. The page says too that a message of
    another entity may arrive before the answer to a request sent to it earlier.
  - A caller that needs the outcome in one call, where `Accepted` says only that the work began. The boundary sends,
    then reads with `readAfter` until the status is final, with a bound, since a suspended entity answers nobody.
  - A row and an entity kept in step, if step 92 leaves them in two transactions: the claim, the creation and the mark.
  - Entities loaded from what the application had before: the request ids, the cost, and the timers already past, which
    fire at once.
- **Step 88. The promises are read against the tests again.** (Opus 5.6 · high, and its readers as the skill says) It
  depends on steps 92 to 94, and on what step 92 plans, which change the design and the guide. The last reading, by
  [`promise-reading`](../.claude/skills/promise-reading/SKILL.md), read `5d67967`, of 2026-12-13. Most of the design and
  of the guide changed since, and `docs/guide/items.md` and `docs/guide/screen.md` are new. The step is done when each
  gap has its test, its bug, its cut or its line in a step of this file, and the skill names the commit read.
- **Step 91. A seventh hunt, as the measure.** (Opus 5.6 · high) It depends on step 88, and follows the skill
  [`bug-hunt`](../.claude/skills/bug-hunt/SKILL.md). Its areas are the process with the runtime, and the rehearsal. The
  storage and the pure core held in the sixth, and are areas only if a step changed them. Step 90 only split an output
  of the pure core, `Repeated` from `Replied`, and the area of the rehearsal reads that. The step is done when the hunt
  finds no bug above Low, and no regression.

## Later

- **Several databases.** It is not planned, and no step builds it until an application needs it. It stays possible
  while a step's transaction writes its own entity's rows alone, the second rule of the review's section Where it
  must be able to go.

## Parked

Step 4 took each piece out, and git keeps it at `pre-restart`. A piece comes back as a step of this file,
once what it waits for holds. Several machines is parked too, though it was never built since the restart.

- **Several machines, on Effect Cluster and PostgreSQL**, step 22. (Opus 5.6 · xhigh) It waits for an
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
    starts one not started, an at-most-once one too. This ends two runtimes that start each other's operations. Step 83
    built a part of it, which may replace the mark: an operation that no process started holds the incarnation 0, the
    process that starts it draws one, and `closing` of `meet` is the fact that starts nothing.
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
  - **It is two steps, after a hard design.** The design is a step of its own, which reads this proposal again. The
    first step builds the shards, the fence and the claim with no Cluster. It is done when two runtimes pass the worlds
    of `src/runtime.test_worlds.ts` with a runner killed and a shard moved during them, by a layer of the test's that
    moves a shard at a word, on two connections of the CI's server. The second is Cluster's layer, with a spike of each
    fact of `cluster.md` it rests on.
  - **What a rolling deploy needs** was step 27: a newer launch refuses the older process. On 2026-12-20 Cluster has
    no fix for one, only a draft with no review since 2026-11-13,
    [Effect-TS/effect#10430](https://github.com/Effect-TS/effect/pull/10430).
  - Of the review's six rules the runtime of one machine keeps the first, the third for a request, and the fourth.
    It breaks the second where the storage does, and in no place of its own. Step 27 keeps the sixth.
- **The consumers of the log**: topics by reader, partitions, cursors, `fetch`, `consume`, `prune`. They wait for a
  user that reads the outbox with more than its own SQL. They come back as a module of their own.
- **`count`, `sum` and `countBy`.** They wait for a question an application cannot ask of the table of projections. The
  trials of 2026-12-25 asked theirs, and their searches and joins, of tables of their own.
- **Renames.** They wait for a user that renames a program.
- **The release.** The owner chose on 2026-12-14 to release nothing while `src/` imports `effect/sql` and
  `effect/encoding`, which Effect marks `@stability unstable`. A minor of Effect may change them, so no user could
  count on the library. The release comes back as a step once Effect marks both stable. That step decides what
  `exports` names, writes the metadata of `package.json`, and packs the package into a project outside Bun that runs
  and typechecks it. The project runs a rehearsal on Node too, at a version that has `node:sqlite` without a flag,
  since `./testing` imports the optional peer `@effect/sql-sqlite-node`. The owner chose on 2026-12-13 to declare
  `effect` as a peer at `~4.2.1`, over a caret, for the same unstable modules, so the range is read again then.
  It starts at 4.2.2 or later, which mends bug 200.
- **The spans and the metrics.** They wait for the release.
