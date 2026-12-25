# Roadmap

The steps from here to a library, in order. The library is the server half of the Elm architecture end to end on
Effect: [effect-tea](https://github.com/fgaudo/effect-tea) in the browser, entities on the server, and one set of
schemas for both. [`review-2026-11.md`](review-2026-11.md) says why the work starts again from the pure core, and
what the owner chose on 2026-11-21. A step that is done leaves this file. The code and the roadmap before the
review are at the tag `pre-restart`. A step keeps its number once another leaves, so that a citation of it stays
true.

Each step names its model and effort, what it depends on, and how to tell it is done. A hard design is a step of its
own, before the steps that build it, and is marked so beside its level, as (Opus 5.6 · xhigh, a hard design). The step
to do is the first of Next whose dependencies have left this file, and that waits for no answer of the owner. While
`docs/reports/` holds a report, the only step to do is the audit that still writes it, or the step that analyses it once
the owner has named its model and effort. The steps that fix bugs come next, since no feature is built while more than
ten bugs are open.

## Next

The hunts of 2026-12-22 to 2026-12-24 found 24, 16, 12, 14, 10 and 5 bugs, and all are fixed. The seventh, of
2026-12-25, read the process, `runtime.transaction` and the rehearsal, and its analysis opened 13 bugs, 219 to 231.
Three are Medium, so it did not meet its measure, which was no bug above Low, and no regression. No bug of it is a
regression. One change of behaviour is older: since `9ccaf2c` a drain waits for a step that waits for a transaction
left open, which the analysis kept as chosen. All the bugs but 229 show in `runtime.transaction`, which no hunt had
read before. Step 105 hunts there once more.

| Class | Before | Seventh hunt | What let the seventh through |
| ----- | ------ | ------------ | ---------------------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201, 204, 209, 212 | 221, 223, 224, 229 | Whatever runs within a transaction had its rules in the calls that join it alone |
| An end is written by each way to end | 194, 199, 207, 213 | 222, 228 | The end of a transaction was in five places, and the callbacks of the body came before the last |
| A wait is right only beside a quiet process | 192, 203, 206, 208, 218 | 219, 220, 226, 227 | A transaction may stay open for long, and each wait met before was short |
| One value has two readings | 193, 197, 198, 216 | 230 | A timer armed anew and one found armed are one output |
| A failure crosses a border and loses what it says | 196, 200, 211, 214, 217 | | |
| A write lacks a guard that the gate gives | 191 | 225, 231 | The end of a transaction is a second gate, and lacked two guards of the first |
| One act reads at two moments | 210, 215 | | |
| None | 202, 205 | | |

Several of these bugs are regressions of fixes that joined two things which look alike and ask different questions. So
a step joins only what asks one question.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail. `docs/design.md` and the code
of the runtime are at their budgets, which a step raises where no line there can go without a loss. The next number is
106.

The two trials of 2026-12-25 began from a need. Two applications were invented by agents that did not know the library,
and built by two others from the documents alone: the records and the workshop of six piano technicians, and the plots,
leases and burials of a board of seven cemeteries. Both verdicts were not to adopt the library, though both applications
passed their tests. The builders found one bug: nothing read the sender of `create`, which `init` is given since
2026-12-25. The first reason of both was one: a step committed with no row of the application, and with no
other entity. `runtime.transaction` answers it since 2026-12-25, and [a page of the
guide](guide/rows.md) teaches it. The promises were read against the tests on 2026-12-25.

Steps 100 to 104 are designed, by the analysis of the seventh hunt, on the level that the owner chose, Opus 5.6 ·
xhigh. The owner asked for causes mended, for no patch that only closes a finding, and for no change likely to bring
new bugs. So each step was built and tried first, and read twice by a reviewer on Fable. Its code is a patch in
[`spikes/seventh-hunt/`](../spikes/seventh-hunt), each on the one before, with the tests that it changes or adds. A
step applies its patch by `git apply --index`, before any other edit, so that a later patch whose lines moved applies
by `git apply --3way`. It turns the `test.failing` of its bugs into `test`, and their `failingOnServer` into
`onServer`. It writes what the patch lacks: the mutations, the sentences of the design, and the budget. It then deletes
the patch. The five take the runtime and the storage to 3,874 lines, where their budget is 3,800. With the five patches
on, `bun test` passed but for the lists of the mutations and of the budget, and so did `bun run test:postgres` on
PostgreSQL 18. In their last form no fault showed in 416 drawn worlds and 2,061 orders, nor in random transactions with
callbacks, beside `reindex`, restarts and killed sessions.

- **Step 100. The end of a transaction is one act, before anything that its body left.** (Opus 5.6 · high) It depends on
  no step, and fixes 219, 220 and 222.
  - What the three share: at its end the process told a host of each call by an `afterCommit` of that call, forgot the
    transaction once the client had returned, and left the readings and the entities after a held one to the steps owed.
    So what came between met half an end.
  - What the process does at the end is now the first `afterCommit` of the client's transaction, or comes as the
    transaction ends otherwise. It forgets the transaction, tells the host what each call gave, tells the readings of
    each entity whose projection changed, leaves the steps owed to the visit, and wakes the waker. The waker waits for
    no entity, so it takes the steps of those that are free.
  - It rests on a premise: the client runs the first callback registered before any other, one of a savepoint or of a
    fiber too. The patch adds its test to `spikes/effect-transaction-of-a-caller.test.ts`, which passes on the four
    clients.
  - Dropped: `concurrency: 'unbounded'` in `visiting`, with which the tests of 219 pass. After a page of 200 creations
    a caller then waited 65 ms on a server and 38 ms on SQLite in a file, where it waits 1.5 and 8 on `main`, and 2 and
    10 with the patch. Dropped too: the waker alone, with no visit, which would never find an entity free that
    transactions hold one after the other.
- **Step 101. One set of rules for whatever runs within a transaction.** (Opus 5.6 · high) It depends on step 100, and
  fixes 221, 223, 224, 225 and 231.
  - A reading of a handle follows the rule of a call. It takes its turn at the door, so an `inspect` reads no call of
    another fiber in half. One that dies, that the database fails or that is given up fails the transaction, though the
    body handled it, since its savepoint undid what another fiber wrote meanwhile.
  - It takes something away: a body of one fiber that gives up a reading, as by `Effect.timeout`, and goes on commits
    today, and will fail. The library cannot tell it from a body whose other fiber lost a row. An `effect` that can go
    on without a reading makes it in a `transaction` within. The design says so, as it does of a call.
  - Within the client's own `withTransaction` nothing changes. A reading there is a savepoint of the client, which
    undoes what another fiber wrote where it dies or is given up, as any savepoint of Effect's does. The design says so
    under Levels.
  - The process holds its client without the transforms, from `make` on, so none of its statements runs on the
    launcher's.
  - A door knows the process that opened it. A call of another runtime on the client is a defect, since what it leaves
    there is defined by no one.
  - The end asks for the level too, for a transaction that joined no call. The design then says that a caller that
    needs one snapshot reads in the client's own `withTransaction`.
  - The end is a savepoint. So it waits for one that a fiber has open, and the share of the launch's lock lasts until
    the commit. It costs two statements, and a transaction whose body leaves a savepoint open for ever ends only as its
    caller gives it up. The design says so under What it costs.
  - Dropped: the check of the level at the end alone. A joined call at another level may meet a row that changed since
    its snapshot, and fail with `Unavailable`, which names no cause.
  - Dropped: a reading with no savepoint. PostgreSQL refuses the rest of a transaction whose statement was cancelled.
    PGlite's driver then gives the commit as done, and stores nothing.
- **Step 102. `reindex` holds no entity while it waits for another.** (Opus 5.6 · high) It depends on step 101 for its
  patch alone, and fixes 226.
  - A page takes the locks that steps take, each by a try, and leaves an entity that is held to a transaction of its
    own, which waits for it as a step does. `FOR UPDATE` on the entities goes, so an entity has one lock.
  - Two costs that the design lists go with it: a transaction and a `reindex` that deadlock, and the ring of a launch, a
    `reindex` and a transaction. The three tests of them change, or go.
  - Dropped: a page that waits for its locks. It shares the launch's lock before them, and a step shares it after its
    entity's. So a step, a launch and a page would wait for one another.
  - A program with no entity passes the gate too, so that its `reindex` is refused as any other.
  - `docs/open-questions.md` names the older lock, under Orders of the storage no test holds.
- **Step 103. A transaction of a rehearsal holds its turn no longer than it lasts.** (Opus 5.6 · high) It depends on
  step 100, and fixes 227, 228, 229 and 230.
  - The transaction gives the world's lock back once the steps after it are taken, and before the callbacks of its body,
    whose calls are acts of their own. It does so by `then` of `transaction` of `src/process.ts`.
  - What ends the process of the world undoes the transactions asked for before, and only then takes its turn: a
    restart, a deploy of a new version, a run with `crash`, and the end of the scenario. So a test may stop the process
    in the middle of a transaction. It changes one thing for a test that passes now: a transaction forked and never
    joined is undone at the end of the scenario, where the end waited for it.
  - An answer `StillSuspended` tells the suspension only where the act gives it to someone. The rule on loops counts a
    timer by its incarnation, so that one found armed again counts once.
  - Two improvements are in it. `world.create` says the reason of an `init` that rejects. The comment of `Member.run`
    says that a droppable run that a step drops goes on to its end there, where the runtime interrupts it.
- **Step 104. The time of a process is a whole millisecond.** (Opus 5.6 · medium) It depends on step 100 for its patch
  alone.
  - The runtime floors the time where it reads it. That decides the question of `docs/open-questions.md` on a clock
    moved by less than a millisecond, which leaves the file. A step owed at once is owed from `-Infinity` and not from
    0, which is a time: a rehearsal that starts one millisecond before 1970 restarts no operation.
  - It writes the two tests, which the patch lacks.
- **Step 105. An eighth hunt, where the seventh found its bugs.** (Opus 5.6 · high) It depends on steps 100 to 104, and
  follows the skill [`bug-hunt`](../.claude/skills/bug-hunt/SKILL.md).
  - Its areas are two: `runtime.transaction` with its door, its end, its readings and `reindex`, and the rehearsal. The
    process apart from these held in the seventh hunt, and the storage and the pure core in the sixth.
  - The measure is no bug above Low, and no regression. Where the hunt finds another Medium in `runtime.transaction`,
    the step that analyses it first asks what the transaction may promise less: the transactions within, and the fibers
    that a body leaves behind.
  - A plain `send` that waits behind two transactions in a deadlock may be the one that the server fails. It is then
    `Unavailable`, as any call may be, so a search of the hunt's sends it again.

## Later

- **Several databases.** It is not planned, and no step builds it until an application needs it. It stays possible
  while a step's transaction writes its own entity's rows alone, the second rule of the review's section Where it
  must be able to go. `runtime.transaction` gives that up for whoever calls it, by the owner's choice of 2026-12-25: the
  entities it joins and the application's rows then lie in one database.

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
  `effect/encoding`, which Effect marks `@stability unstable`. A minor of Effect may change them, so no user could count
  on the library. `src/` imports `effect/encoding` no more since 2026-12-25, so the release comes back as a step once
  Effect marks `effect/sql` stable. Effect marks unstable the driver `@effect/sql-sqlite-node` too, which `./testing`
  imports and the owner's choice did not name. So the step first asks the owner whether the driver holds the release
  back. That step decides what `exports` names, writes the metadata of `package.json`, and packs the package into a
  project outside Bun that runs and typechecks it. The project runs a rehearsal on Node too, at a version that has
  `node:sqlite` without a flag, since `./testing` imports the optional peer `@effect/sql-sqlite-node`. The owner chose
  on 2026-12-13 to declare `effect` as a peer at `~4.2.1`, over a caret, for the same unstable modules, so the range is
  read again then. It starts at 4.2.2 or later, which mends bug 200.
- **The spans and the metrics.** They wait for the release.
