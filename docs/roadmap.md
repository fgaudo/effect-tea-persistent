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

The hunts of 2026-12-22 to 2026-12-24 found 24, 16, 12, 14 and 10 bugs. The last 10, 203 to 212, are open, with three
Medium and no High. So the fifth hunt did not meet its measure, which was no bug above Low, and none of a class that
the steps before had closed. The pure core had none: `src/machine.ts`, `src/program.ts` and `src/check.ts` held
against random pairs of versions, but for 212.

| Class | Fourth hunt | Fifth hunt | What let the fifth through |
| ----- | ----------- | ---------- | -------------------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201 | 204, 209, 212 | The refusal of a transaction knows the client's alone, a resumption is no restart, and what a migration gives is only decoded |
| An end is written by each way to end | 194, 199 | 207 | A fiber is forked after the process stopped the others |
| A wait is right only beside a quiet process | 192 | 203, 206, 208 | The second look of a drain, a closing that holds the one connection, and a round that reads the programs in turn |
| One value has two readings | 193, 197, 198 | | |
| A failure crosses a border and loses what it says | 196, 200 | 211 | A refusal is made a defect before `Migrator` has done with it |
| A write lacks a guard that the gate gives | 191 | | |
| None | 202 | 205, 210 | A lock of `Migrator`, and one act that reads at two moments |

Three of the 10 are regressions of the fixes of the fourth hunt: 209 and 211, and 203 in part. Two of the 14 before
were regressions too, of fixes that joined two things which look alike and ask different questions. So a step joins
only what asks one question.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail. `docs/design.md` has one
line left, so a step cuts there before it adds. The ways named below are proposals that no one has built. The next
number is 87.

- **Step 83. The closing.** (Opus 5.6 · xhigh, since a fix at `high` fell short on the same drain) It depends on no
  step, and fixes 203, 206 and 207.
  - 203: a drain cannot wait for a quiet process, which is bug 192, so it needs a moment after which no step stores an
    at-most-once operation. One way is a phase before `Closed` in which a step that would store one rolls back, asked
    again just before the commit. The drain then waits for the steps past that check, and for the runs they started.
    An end rolled back is stepped by the next process, which runs its operation again. A caller's step is refused, as
    by a closed runtime. Such a phase ends the wait, since nothing new joins it.
  - 206: `drained` does not wait by `until`, so that a scope closed within a transaction still stops its process, and
    the closing of `work` then waits for the step. Either the closing waits for no step there, or the sentence of
    `docs/design.md` goes and such a closing is refused. The step chooses by whether a user can meet it.
  - 207: a fork of a process that stopped runs nothing.
- **Step 84. What a call and a launch are given.** (Opus 5.6 · high) It depends on no step, and fixes 204, 205, 211
  and 212.
  - 204: `outside` is asked by every call that writes or waits, so it can refuse a transaction of Effect's `TxRef`s as
    it refuses one of the client. The entry of `docs/design.md` under Databases then names both.
  - 205 and 211: a launch that finds this release's migrations recorded, as `tablesMade` reads them, has nothing to
    ask of `Migrator`. The refusal of the role becomes a defect once `Migrator` has looked again. `Migrator` alone
    shows the lock on Effect 4.2.2, so a workaround says so in a comment, with the link to the report once there is
    one.
  - 212: `migrated` of `src/program.ts` refuses what `isJson` refuses.
  - Two calls of `createTables(programs)` at once, with an index missing, leave one of them dead of `UniqueViolation`
    on `pg_class_relname_nsp_index`: ten times of ten on a server, with both held at their first `CREATE INDEX`. The
    step orders the two by a lock, or says in `docs/design.md` that one owner makes the tables at a time, and tests
    it.
- **Step 85. A rehearsal beside a run.** (Opus 5.6 · high) It depends on no step, and fixes 208, 209 and 210.
  - 208: `settled` ends only where no fact changed since its first look, by the count of `change`. `fireBy` can ask
    the same before it moves the time.
  - 209: a `resume` forgets the timers that its entity fired. The rule must still fail 190, a resumption whose message
    returns the same operation.
  - 210: the storage and the runs of an entity are read as of one moment, as under its owner. A run that reads its own
    entity must not wait for itself.
- **Step 86. A sixth hunt, as the measure.** (Opus 5.6 · high) It depends on every step above. A reviewer for each of
  the rehearsal, the process with the runtime, and the storage. The pure core gets one only if a step changed more of
  it than 212 asks. A worktree made for a subagent starts from `origin/main`, so each reviewer first checks out the
  commit of the local `main`. A reviewer begins from each class of the table, and reads the commits of the steps for
  regressions. The step is done when the hunt finds no bug above Low, and no regression.
  - These are chosen so, and no fault. A send that a runner's fiber left, and that has no reply, fails no act of a
    rehearsal, since its run has ended. The drain of a stopped process waits for the steps under way, and `drain`
    bounds it. An `answer` given up may still be delivered. The projection's types let through a schema whose two
    sides have one type, and the step refuses what it gives. A `sendFrom` to a suspended entity shows in no
    `suspended`. Two corners are left alone: a state nested at the very edge of the stack, and `-Number.MAX_VALUE` in
    an index on SQLite 3.46.1, which reads it as `-Infinity`.
  - The fifth hunt attacked these, and they held. `check` against the deploy and the `resume` after it, on 36,000
    entities of random versions. 11,000 orders of runs beside the acts of a rehearsal. The rule on loops against the
    truth on 8,513 graphs. Sessions of a server killed every 15 to 40 ms, beside sends, sweeps, `reindex` and new
    launches: no message was lost or applied twice, and no operation ran twice.
  - Never run: PostgreSQL 17, which only the CI has, and SQLite 3.46.1 beside the whole library.
  - These stay apart, each for a reason. `settled` counts the facts, and a drain asks for one kind of run. The closing
    is no call, so it waits by no `until`. The four forms of a retry differ in who lives on through a drain. A deploy
    and the waker ask for other facts than `settled`. What SQL finds by an index the machine decides again under the
    lock. `send` and `create` tell a defect at different moments. `checkWork` refuses a time that `workCodec` refuses
    too, to name the time in its reason. The checks of an integer are each one call of `Number` with a reason of its
    own. Such a pair that differs is a bug only where the reason does not cover it.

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
  It starts at 4.2.2 or later, which mends bug 200.
- **The spans and the metrics.** They wait for the release.
