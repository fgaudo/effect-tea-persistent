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
read before.

The eighth, of 2026-12-26, read `runtime.transaction` and the rehearsal once more, and its analysis opened 4 bugs, 233 to
236. All are Low. But 233 and 236 are regressions, both of `e6d2d92`, so the hunt did not meet its measure, which was the
same. A transaction that promised less, with none within it and no fiber left behind, would have had each of the four.

No ninth hunt follows. Of the runtime itself the hunt found one bug, in a call that nobody makes within a transaction.
The other three have one cause, in some 40 lines of the rehearsal, and lose no data of a user. A search of those lines
is a part of step 108, whose review tries what the step names. The next hunt follows the next change of what the runtime
does, or comes before the release.

| Class | Before | Eighth hunt | What let the eighth through |
| ----- | ------ | ----------- | --------------------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201, 204, 209, 212, 221, 223, 224, 229 | 235 | The turn of a reading stood in the calls of a handle, and not where a reading opens its savepoint |
| An end is written by each way to end | 194, 199, 207, 213, 222, 228 | 233, 236 | The end of a transaction and the end of its process were two acts, with fibers that ran between |
| A wait is right only beside a quiet process | 192, 203, 206, 208, 218, 219, 220, 226, 227 | 234 | The act that ends the process waited for a turn that a new transaction could take first |
| One value has two readings | 193, 197, 198, 216, 230 | | |
| A failure crosses a border and loses what it says | 196, 200, 211, 214, 217 | | |
| A write lacks a guard that the gate gives | 191, 225, 231 | | |
| One act reads at two moments | 210, 215 | | |
| None | 202, 205 | | |

Several of these bugs are regressions of fixes that joined two things which look alike and ask different questions. So
a step joins only what asks one question.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail. `docs/design.md` and the code
of the runtime are at their budgets, which a step raises where no line there can go without a loss. The next number is
110.

The two trials of 2026-12-25 began from a need. Two applications were invented by agents that did not know the library,
and built by two others from the documents alone: the records and the workshop of six piano technicians, and the plots,
leases and burials of a board of seven cemeteries. Both verdicts were not to adopt the library, though both applications
passed their tests. The builders found one bug: nothing read the sender of `create`, which `init` is given since
2026-12-25. The first reason of both was one: a step committed with no row of the application, and with no
other entity. `runtime.transaction` answers it since 2026-12-25, and [a page of the
guide](guide/rows.md) teaches it. The promises were read against the tests on 2026-12-25.

The fixes of the last two hunts' bugs left four rules for a step that changes a fiber or a guard. The owner asked for
causes mended, for no patch that only closes a finding, and for no change likely to bring new bugs.

- Its review cuts what the step changes at each yield, and asks for the cut some yields before the moment it aims at,
  since an interruption takes as many to arrive.
- It slows one of the two fibers, by `Scheduler.MaxOpsBeforeYield` at 1, and then the other. Two fibers of one speed keep
  one order. A search with the wrong one slowed passed on the code that has bug 233.
- The step runs all the mutations, since a new guard may do the work of an older one, whose test then holds it no more.
- The test of a bug may hold less than the fix.

Steps 108 and 109 are designed, by the analysis of the eighth hunt. Each was built, tried and reviewed, and its code is a
patch in [`spikes/eighth-hunt/`](../spikes/eighth-hunt). A step applies its patch by `git apply --index`, before any
other edit, and turns the `test.failing` of its bugs into `test`. It writes what the patch lacks: the mutations, the
sentences of the design and the budget. It then deletes the patch. With both patches on, the 222 tests of the
rehearsal passed, and so did those of `check`, of `runtime.transaction` and of the readings, the ones that need a server
on PostgreSQL 18. In their last form 412 drawn worlds and 2,592 orders showed no fault.

- **Step 108. A rehearsal ends its process in one act.** (Opus 5.6 · high) It depends on no step, and fixes 233, 234 and
  236.
  - What the three share: an act that ends the process undid the transactions and told their callers, and then asked for
    its turn. Until that turn the callers went on in a process that was about to end.
  - In the patch the caller of a transaction undone is told once the process has ended. The stop of the process then cuts
    a run, as on the runtime. A transaction asked for meanwhile begins once the act is over.
  - Acts that end the process at once take their turns in the order they were asked for. A run with `crash` whose process
    has ended is a turn as any other, and may be given up. The review of the patch found that its first forms had
    neither, and tests hold both.
  - Left: a crash asked for after a restart, and before that restart has had its turn, undoes a transaction asked for
    between the two, though the restart is what ends the process. Its caller is told. No run can have opened it.
  - The end of the scenario halts the process in its own turn, so `told` and `ended` of `src/rehearse.ts` are one.
  - Decision: an act that ends the process is not given up once it is asked for, as by `Effect.timeout`. It would else
    tell the callers of an end that never came. So it waits for the act before it, however long that one takes.
  - Its review tries several acts that end the process at once, each fiber slowed in turn, beside transactions that never
    end and runs that begin in the next process.
  - `docs/design.md` says it under Testing, where it tells what ends the process.
- **Step 109. A reading takes its turn where it opens its savepoint.** (Opus 5.6 · high) It depends on no step, and fixes
  235.
  - The rule of a reading within a `runtime.transaction` stood in `handleOf`, for each call of a handle. In the patch it
    stands in `snapshot` of `src/storage/held.ts`, which alone opens the savepoint of a reading, and in `projected`,
    which opens none. So `check` keeps it too, and so does any reading of several statements that comes later. The page
    of ids and the look at the tables, which `check` reads too, open no savepoint, and take no turn.
  - `examine` catches what the program dies on within the savepoint, which then ends well and undoes nothing. So a
    `check` that finds an entity that no migration reads goes on, and its transaction too. `query` decodes its rows
    within the savepoint, so that a row that no migration reads fails the transaction, as in `read` and `inspect`.
  - Dropped: the turn around `examine` alone, which the report proposed. A `check` that found such an entity still lost
    25 rows in 50 tries.
  - Dropped: no savepoint for a reading within an open transaction. On PostgreSQL a reading given up within the client's
    own `withTransaction` would then fail that transaction, which goes on today.
  - `docs/design.md` names `check` among the readings that take their turn, and the doc comment of `check` says so.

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
