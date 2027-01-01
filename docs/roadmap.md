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

The six hunts of 2026-12-22 to 2026-12-24 found 81 bugs, the seventh 13, the eighth 4, the ninth 3 and the tenth, of
2026-12-27, 5. All are fixed. The eleventh, of 2027-01-01, found 12, which are open, and steps 148 to 151 fix them. The
measure of a hunt is no bug above Low, and no regression. The eleventh did not meet it, by the Medium bugs 246 and 247,
and by the regressions 246, 250, 251 and 257. Of the ones before it the ninth alone met it.

**What the eleventh says of the changes before it.** It read the first features since the release, and each of three
left a regression: the guard of a launch, the field that is `undefined`, and the spans. The fourth came of the change
that has a send wait by a signal alone. No release holds the four. The other eight are older, or came whole with the
metrics.

| Class | Before | Eleventh hunt | What let the eleventh through |
| ----- | ------ | ------------- | ----------------------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201, 204, 209, 212, 221, 223, 224, 229, 235, 238, 239, 240, 242, 244, 245 | 248, 249, 252 | The end of a transaction told its host of a step with no question whether the process had stopped. The sends of a run alone told a failure of the database. The guard of a launch named a table that may go |
| An end is written by each way to end | 194, 199, 207, 213, 222, 228, 233, 236 | | |
| A wait is right only beside a quiet process | 192, 203, 206, 208, 218, 219, 220, 226, 227, 234 | 247, 255 | One signal told every send that waits of every resumption. A launch bounded its wait by one of the three limits that end it |
| One value has two readings | 193, 197, 198, 216, 230 | 257 | An `undefined` that the schema wrote was read as one that the program left |
| A failure crosses a border and loses what it says | 196, 200, 211, 214, 217, 241, 243 | 250, 253, 254, 256 | A failure was given to a run that had ended. PostgreSQL says by one answer that a schema does not exist and that a role may not use it. A reason named no way out for one of its two readers. The driver knows no code for a server that takes no writes |
| A write lacks a guard that the gate gives | 191, 225, 231 | | |
| One act reads at two moments | 210, 215 | | |
| None | 202, 205 | 246, 251 | A line of the log is an event of the span it is written in, and a run lasts as long as an outage. The guard asked for another right than the one that a launch needs |

Several of these bugs are regressions of fixes that joined two things which look alike and ask different questions. So
a step joins only what asks one question.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed for a user, and `bun run typecheck`, `bun test`,
`bun run links` and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail.
`docs/design.md` and the code of the runtime are at their budgets, which a step raises where no line there can go
without a loss. The next number is 153.

Four trials began from a need, two on 2026-12-25 and two on 2026-12-26, at `6f864b6`. Agents that did not know the
library built an application each from the documents alone. The first two would not adopt it, since a step committed
with no row of the application, which `runtime.transaction` answers since. The last two would choose it once it is
published and stable. What weighed most against it then was the data held twice, which [the guide's page on
rows](guide/rows.md#rows-and-entities-in-one-query) answers since 2026-12-27. The promises were read against the tests
on 2026-12-25, and what changed since on 2026-12-27.

The fixes of the bugs of the seventh and the eighth hunt left four rules for a step that changes a fiber or a guard. The
owner asked for causes mended, for no patch that only closes a finding, and for no change likely to bring new bugs.

- Its review cuts what the step changes at each yield, and asks for the cut some yields before the moment it aims at,
  since an interruption takes as many to arrive.
- It slows one of the two fibers, by `Scheduler.MaxOpsBeforeYield` at 1, and then the other. Two fibers of one speed
  keep one order. A search with the wrong one slowed passed on the code that has bug 233.
- The step runs all the mutations, since a new guard may do the work of an older one, whose test then holds it no more.
- The test of a bug may hold less than the fix.

Step 110 weighed the promises of the contract on 2026-12-26, by the measure that the owner gave: a feature that may be
useful to users stays, whatever it costs. None goes. The 47 bugs of the table show in features that have their users: 12
in a rehearsal, five of them in its transactions, 10 in `runtime.transaction` on the runtime, 8 in how a process stops,
6 in the storage, 5 in the rule on loops, 5 in the checks of `./testing`, and one in `Effect.tx`.

What went is sentences on corners that no user builds on, by step 111. Each came with the fix or the analysis of a bug.
The cuts narrow what a later hunt reads as promised, and the skill `bug-hunt` names the corners.

Steps 110 to 147 are done. The owner published version 0.1.0 on 2026-12-31, from the commit of the tag `v0.1.0`. Version
0.2.0 is not published, and comes after steps 148 to 152. No user has reported anything yet. A report of a user is read
before the next step begins, and a bug it shows is fixed first.

**The owner chose on 2026-12-27 to release while `src/` imports `effect/sql`, declared unstable.** The choice undoes
the one of 2026-12-14, which was to release nothing until Effect marks that module stable. These facts are new:

- `src/`, its tests aside, typechecks unchanged at Effect 4.1.3, 4.1.7, 4.2.1 and 4.2.2, so across one minor. Every
  name that `effect/sql` exported at 4.0.0 is still exported at 4.2.2. Both facts are of the types: nothing ran at an
  older version.
- Effect 4.2.2 has no stable access to a database, and a quick search of its repository found no date for one. A
  client of the library's own would take some 1,300 lines and a driver of PostgreSQL, by a guess. Each application
  would leave Effect's client for it, and come back once Effect's is stable.
- A test of `src/form.test.ts` now fails where `src/` uses another unstable module of `effect`, or an unstable member
  of a stable one.

By Effect's policy an unstable API breaks in a minor alone. So the peer range of `effect` stays the one that the owner
chose on 2026-12-13, a tilde over a caret. It starts at 4.2.2, which mends bug 200. A new minor of Effect then reaches
a user by a release of the library. The driver `@effect/sql-sqlite-node`, an optional peer that `./testing` imports,
is unstable too, and the owner published it under the same range.

No step publishes, since the owner does. A step names another as a dependency only where it needs it.

Each change of steps 148 to 151 was tried in a copy, and its patch is in
[`spikes/eleventh-hunt`](../spikes/eleventh-hunt), by the number of its step. A patch is a start, and was reviewed as a
part of this plan alone. It changes no document and no text of `scripts/mutations.ts`, and its step deletes it. With the
four the 21 tests of the bugs pass. So does the whole suite, on SQLite, on PGlite and on a server of PostgreSQL 18, but
for the texts that the mutations quote, the budget of the lines and three tests of `src/storage.test.ts` that step 150
names.

- **Step 148. The process tells a wait, a span and a metric only what is theirs.** (Opus 5.6 · high) It fixes 246, 247
  and 248, and depends on nothing.
  - **247.** Each entity that the process holds in memory has a signal of its own for its resumption, beside the one
    that its readings wait on. A send waits first for the deploy of its program, which the process tells, and then holds
    its receiver and waits for that signal. So an act on one entity wakes the sends to it alone. With the patch the
    resumption of 400 entities, with a run that waits for each, took 0.4 s and 800 transactions on SQLite, against 6.3 s
    and 25,829. On a server it took 0.7 s.
  - **246.** The warning of a try that failed is logged beside the span of the fiber, by one function of
    `src/telemetry.ts`. The span of each try tells its failure already. With the patch 50 runs in an outage stayed at 14
    MB.
  - **248.** The end of a transaction asks whether the process has stopped before it tells its host of a call, as a step
    does. The sentence of `docs/design.md` stays: to count such a suspension would be a second rule, for a commit that
    the next process tells of by `suspended`.
  - A send that waits now holds its receiver in `entities` of the process, and the start of a drain asks the owner of
    each entity there. The step measures that with 10,000 runs that wait.
  - The four rules above for a step that changes a fiber hold for 247. The step runs again the searches of the hunt,
    `src/hunt.process.test_stress.ts`, `_relaunch.ts` and `_drop.ts`, from the patch
    `docs/reports/2027-01-01-hunt.process.patch` at `ca28fab`. On the copy a minute of each, and 5,025 orders of drawn
    worlds, found nothing.
- **Step 149. A rehearsal tells each failure of the database.** (Opus 5.6 · high) It fixes 249 and 250, and depends on
  step 148, which changes the same lines.
  - The process tells its host of each failure of the database after which it will take a step again, by one more
    function beside `passed`. The runtime logs it, as today. A rehearsal has the act or the run that the step is a part
    of fail with it, as with a suspension. An act that moves the time stops there, as at a loop.
  - The step that failed is taken again by the next act that moves the time, that steps its entity, or that is a
    transaction, a restart or a deploy. `world.advance(0)` is enough. The runtime takes it once `retry` has passed, and
    no time passes in a rehearsal until the test says so. An act that only reads sees the entity as it was left: after a
    restart that failed, `pending` finds no work until then. `docs/design.md` says so, and a test holds it. To have a
    reading take it first would fail the reading too, for as long as the database fails.
  - A send of a fiber that a runner left is told by the next act. Nothing then tells the fiber that the database answers
    again, so it sends again only once its receiver is resumed. The skill `bug-hunt` then says so under Chosen so. The
    patch asks whether the run of the fiber goes on. A send that fails after its runner has ended, and before its run
    has, may still be told by no one, and the step closes that.
  - `docs/design.md`, under Testing, says what an act does where the database fails a step of it.
- **Step 150. A launch asks for what a launch needs, and says what is wrong.** (Opus 5.6 · high) It fixes 251 to 256,
  and depends on nothing. It comes before 0.2.0, since no later release mends 252 in a server that runs.
  - **251 and 252.** The guard asks whether the role may use the schema and may update a column of `effecttea_launch`.
    That is what a launch does there, in a table that no release renames.
  - **253.** Where the path names no schema that the role may use, one reason says what is asked of it: a schema that
    exists, `USAGE` on it, and the tables, which its owner makes with `createTables`.
  - **254.** The launch still dies, since a role without the grants may be the application's own, whose owner forgot
    them. Its reason names a third way out beside the two of today: a path of its own schema alone. `docs/design.md`,
    under The tables, says that a launch dies where a schema further on the path holds the tables, and then that tables
    which the role may not write stop nothing. The second sentence is then said of a schema that the path does not name.
  - **255.** The transaction in which a launch waits sets `statement_timeout` and `transaction_timeout` to none for
    itself, as it sets `lock_timeout`. A server before PostgreSQL 17 has no `transaction_timeout`, so the statement asks
    `pg_settings` for the names. The step runs it on PostgreSQL 16 too, or says that it did not.
  - **256.** `passing` holds `25006`. A database that its host made read-only for a full disk then gives `Unavailable`
    too, and a caller that tries again loses nothing by it. The list of `docs/design.md` and the guide name the case.
  - Three tests of `src/storage.test.ts` change: two hold the reasons whole, and one grants the `INSERT` that the guard
    asked for.
- **Step 151. A value that its schema writes as `undefined` is no field left out.** (Opus 5.6 · high) It fixes 257, and
  depends on nothing.
  - `encode` leaves out a field only where the value holds that field as `undefined` itself. Any other `undefined` is a
    defect again, as it was before `2c0e566`. So the program writes `None` as `null`, by the `onNoneEncoding` of that
    schema, and the guide says so beside `Schema.optional`.
  - A field that is `undefined` within an `Option`, or under a name that the schema changes, is then refused too, since
    the value does not hold it there by that name. To refuse it loses nothing in silence. `CHANGELOG.md` promises under
    0.2.0 that such a field is left out, and the step narrows that line.
  - It runs again the search of the hunt on `encode`, random values against a model written apart, with schemas that
    write `undefined` of their own.
- **Step 152. Hunt for bugs in what steps 148 to 151 changed.** (Opus 5.6 · high) It depends on these four, and comes
  before the owner publishes 0.2.0. Each of the last four hunts found what the changes before it had left, and step 148
  changes how a send waits, which is the class with the most bugs after the first.
  - Two reviewers do it: one reads the process, the runtime and the rehearsal, and one the storage and the pure core.
    Each reads the changes since `c66ce0e` first.
  - It is done as the skill [`bug-hunt`](../.claude/skills/bug-hunt/SKILL.md) says, with its report committed.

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
  [`cluster.md`](cluster.md) holds what was read of Cluster 4.2.1 for it. Before it begins, the step reads the last
  run of the job `release-postgres` of `nightly.yml`.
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
