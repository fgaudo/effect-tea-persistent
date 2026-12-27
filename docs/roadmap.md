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

The ninth, of 2026-12-27, read what steps 115 and 118 changed, at `b78f47b`, and its analysis opened 3 bugs, 238 to 240.
All are Low, and none is a regression, so the hunt met its measure, which was the same. The three share one class: a
rule stood in each way in, and one lacked it. So each fix puts the rule in one place, or takes out what it guarded.

No tenth hunt follows, though steps 121 and 122 change what the runtime does. Of the last seven bugs five are what an
earlier fix left: 233 and 236 are regressions of the fix of 227, 234 stood in the same lines, and 235 and 238 are 221
by another way in. A reviewer searches each fix, and the next hunt comes before the release.

| Class | Before | Ninth hunt | What let the ninth through |
| ----- | ------ | ---------- | -------------------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201, 204, 209, 212, 221, 223, 224, 229, 235 | 238, 239, 240 | A door does not stand at a savepoint of the client, the refusal of a stopped process knew one of its two phases, and a runner's acts told the runner |
| An end is written by each way to end | 194, 199, 207, 213, 222, 228, 233, 236 | | |
| A wait is right only beside a quiet process | 192, 203, 206, 208, 218, 219, 220, 226, 227, 234 | | |
| One value has two readings | 193, 197, 198, 216, 230 | | |
| A failure crosses a border and loses what it says | 196, 200, 211, 214, 217 | | |
| A write lacks a guard that the gate gives | 191, 225, 231 | | |
| One act reads at two moments | 210, 215 | | |
| None | 202, 205 | | |

Several of these bugs are regressions of fixes that joined two things which look alike and ask different questions. So
a step joins only what asks one question.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed for a user, and `bun run typecheck`, `bun test`,
`bun run links` and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail.
`docs/design.md` and the code of the runtime are at their budgets, which a step raises where no line there can go
without a loss. The next number is 124.

The two trials of 2026-12-25 began from a need. Two applications were invented by agents that did not know the library,
and built by two others from the documents alone: the records and the workshop of six piano technicians, and the plots,
leases and burials of a board of seven cemeteries. Both verdicts were not to adopt the library, though both applications
passed their tests. The builders found one bug: nothing read the sender of `create`, which `init` is given since
2026-12-25. The first reason of both was one: a step committed with no row of the application, and with no
other entity. `runtime.transaction` answers it since 2026-12-25, and [a page of the
guide](guide/rows.md) teaches it. The promises were read against the tests on 2026-12-25.

Two more trials followed on 2026-12-26, at `6f864b6`: the planned interruptions of an electricity distributor, and the
crew booking and timesheets of an events agency. Neither builder would choose the library today, since it is not
published, and both would were it published and stable. `runtime.transaction` holds up that yes. What weighs most
against it in both is that the data is held twice, in the entities and in rows that repeat them, which [the guide's
page on rows](guide/rows.md#rows-and-entities-in-one-query) answers since 2026-12-27. Steps 115 to 118 come from these
trials.

The fixes of the bugs of the seventh and the eighth hunt left four rules for a step that changes a fiber or a guard. The
owner asked for causes mended, for no patch that only closes a finding, and for no change likely to bring new bugs.

- Its review cuts what the step changes at each yield, and asks for the cut some yields before the moment it aims at,
  since an interruption takes as many to arrive.
- It slows one of the two fibers, by `Scheduler.MaxOpsBeforeYield` at 1, and then the other. Two fibers of one speed keep
  one order. A search with the wrong one slowed passed on the code that has bug 233.
- The step runs all the mutations, since a new guard may do the work of an older one, whose test then holds it no more.
- The test of a bug may hold less than the fix.

Step 110 weighed the promises of the contract on 2026-12-26, by the measure that the owner gave: a feature that may be
useful to users stays, whatever it costs. None goes. The 47 bugs of the table show in features that have their users: 12
in a rehearsal, five of them in its transactions, 10 in `runtime.transaction` on the runtime, 8 in how a process stops,
6 in the storage, 5 in the rule on loops, 5 in the checks of `./testing`, and one in `Effect.tx`.

What went is sentences on corners that no user builds on, by step 111, on 2026-12-26. Each came with the fix or the
analysis of a bug, from 2026-12-24 to 2026-12-26: the fix wrote in the contract the corner that it met, and the eighth
hunt then read one of them to the letter. So no cut would have made one of the 47 bugs impossible. The cuts narrow what
a later hunt reads as promised, and the skill `bug-hunt` names the corners.

Steps 110 to 120 are done, the last on 2026-12-27. After steps 121 to 123, which fix the bugs of the ninth hunt, comes a
need that an application shows, or a piece of Parked whose wait has ended.

- **Step 121. A reading opens no savepoint within a transaction.** (Opus 5.6 · xhigh) It fixes 238. Bugs 221, 235 and 238
  come from that savepoint, and so did a loss that the review of step 109 found. A third bug of one cause takes the cause
  out, so `snapshot` of `src/storage/held.ts` runs the statements of a reading as they are within an open transaction.
  - It reopens a decision of the eighth hunt's analysis, which dropped this remedy: on PostgreSQL a reading given up
    while the server runs it has the rest of the client's own transaction refused, which goes on today. The new facts are
    three. The savepoint lost rows in silence in that very transaction, up to 24 of 24. `read`, which has none, already
    has the rest refused. And beside a second fiber the savepoint saved nothing, since that fiber's statement was refused
    before the rollback, 23 times in 24.
  - The savepoint of a `create` and a `send` stays. It keeps a savepoint of another fiber, rolled back, from undoing a
    call that was answered.
- **Step 122. A process that has stopped begins nothing.** (Opus 5.6 · xhigh) It fixes 239. One function refuses a step, a
  call that joins and a transaction, in a process closed or replaced.
- **Step 123. A run tells what its runner's acts suspended.** (Opus 5.6 · xhigh) It fixes 240. Who tells of a suspension
  comes from the run that the caller stands in, and not from the act.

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
- **Renames.** They wait for a user that renames a program.
- **The release.** The owner chose on 2026-12-14 to release nothing while `src/` imports `effect/sql` and
  `effect/encoding`, which Effect marks `@stability unstable`. A minor of Effect may change them, so no user could count
  on the library. `src/` imports `effect/encoding` no more since 2026-12-25, so the release comes back as a step once
  Effect marks `effect/sql` stable. Effect marks unstable the driver `@effect/sql-sqlite-node` too, which `./testing`
  imports and the owner's choice did not name. So the step first asks the owner whether the driver holds the release
  back. The release fixes the columns of `effecttea_projections` that `docs/design.md` names, with the API. That step
  decides what `exports` names, writes the metadata of `package.json`, and packs the package into a
  project outside Bun that runs and typechecks it. The project runs a rehearsal on Node too, at a version that has
  `node:sqlite` without a flag, since `./testing` imports the optional peer `@effect/sql-sqlite-node`. The owner chose
  on 2026-12-13 to declare `effect` as a peer at `~4.2.1`, over a caret, for the same unstable modules, so the range is
  read again then. It starts at 4.2.2 or later, which mends bug 200. The step decides too whether a later release
  promises to read what an earlier one stored, which a builder of the trials of 2026-12-26 asked for.
- **The spans and the metrics.** They wait for the release.
