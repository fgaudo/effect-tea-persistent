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

The six hunts of 2026-12-22 to 2026-12-24 found 81 bugs, the seventh 13, the eighth 4 and the ninth, of 2026-12-27, 3.
All are fixed. The tenth, of 2026-12-27 too, found 5, which are open, and steps 137 and 138 fix them. The measure of a
hunt is no bug above Low, and no regression. The seventh did not meet it, by three Medium bugs, nor the eighth, by the
regressions 233 and 236, nor the tenth, by the regression 241. All five bugs of the tenth are Low.

Of the twelve bugs of the last three hunts eight are what an earlier fix left. 233 and 236 are regressions of the fix of
227, and 234 stood in the same lines. 235 and 238 are 221 by another way in, and so are 242, 244 and 245 of 239, 194 and
240. The other two of the tenth, 241 and 243, are what `c32c814` left, by which an older server learns that a newer
release migrated the tables.

No eleventh hunt comes before the release, though the tenth did not meet its measure. Its regression is in how an older
server meets a newer release. Two reviewers searched that whole, and found 241 and 243. Step 137 changes three lines of
the runtime, and runs that search again. Step 138 changes the rehearsal, which no server runs, and compares it with the
runtime. The next hunt follows the next change of what the runtime does after these two steps.

| Class | Before | Tenth hunt | What let the tenth through |
| ----- | ------ | ---------- | -------------------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201, 204, 209, 212, 221, 223, 224, 229, 235, 238, 239, 240 | 242, 244, 245 | A process that had stopped refused a call after its wait, and not before it. A send of `Entities` alone asked whether its run was cut. A service gave a run the context of the scenario |
| An end is written by each way to end | 194, 199, 207, 213, 222, 228, 233, 236 | | |
| A wait is right only beside a quiet process | 192, 203, 206, 208, 218, 219, 220, 226, 227, 234 | | |
| One value has two readings | 193, 197, 198, 216, 230 | | |
| A failure crosses a border and loses what it says | 196, 200, 211, 214, 217 | 241, 243 | A write used a table that may go before it read whether the process was replaced, and the end of a transaction read it after one kind of failure alone |
| A write lacks a guard that the gate gives | 191, 225, 231 | | |
| One act reads at two moments | 210, 215 | | |
| None | 202, 205 | | |

Several of these bugs are regressions of fixes that joined two things which look alike and ask different questions. So
a step joins only what asks one question.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed for a user, and `bun run typecheck`, `bun test`,
`bun run links` and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail.
`docs/design.md` and the code of the runtime are at their budgets, which a step raises where no line there can go
without a loss. The next number is 139.

Four trials began from a need, two on 2026-12-25 and two on 2026-12-26, at `6f864b6`. Agents that did not know the
library built an application each from the documents alone. The first two would not adopt it, since a step committed with
no row of the application, which `runtime.transaction` answers since. The last two would choose it once it is published
and stable. What weighed most against it then was the data held twice, which [the guide's page on
rows](guide/rows.md#rows-and-entities-in-one-query) answers since 2026-12-27. The promises were read against the tests on
2026-12-25, and what changed since on 2026-12-27.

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

What went is sentences on corners that no user builds on, by step 111. Each came with the fix or the analysis of a bug.
The cuts narrow what a later hunt reads as promised, and the skill `bug-hunt` names the corners.

Steps 110 to 128 and 130 to 136 are done, the last on 2026-12-28. What comes next is the first release, by steps 137, 138
and 129, in this order.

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
is unstable too. The owner's choice did not name it. The agent reads the choice as covering it, under the same range,
and step 129 names it in what it asks the owner.

No step publishes, since the owner does. A step that one of these plans stands before the next one here, and that next
one then names it among those it depends on.

- **Step 137. A process that has stopped, or was replaced, says so whatever it meets first.** (Opus 5.6 · high) It fixes
  241, 242 and 243, and depends on no step. It comes before the release, since no later one mends a server of 0.1.0 that
  runs. A change of one line for each bug was tried in a copy. The whole suite then passed on SQLite, on PGlite and on a
  server of PostgreSQL 18, but for the mutations, which quote the old lines.
  - **241.** Before it reads the number, the gate names no table but the two that every release keeps. So `entityLock`
    takes the id of `effecttea_launch` in its key, and `docs/design.md` says so beside these two tables. The key of an
    entity is of two numbers and that of a launch of one, so the two never meet. Three tests write the key of an entity
    out, and change with it: two of `src/runtime.transaction.pool.test.ts`, and one of `src/postgres.test.ts`. The last
    passes with the old key too, though it then takes a lock that no step takes.
  - **242.** `owning` asks before it waits for the owner of the entity or for a transaction, and `owned` still asks
    after the wait. The skill `bug-hunt` says why a call that waits already as the process stops is not told sooner. The
    step adds the case of a process that was replaced, which needs a server, to `src/runtime.transaction.pool.test.ts`.
  - **243.** The end of a transaction asks wherever a call or a reading within it died, whatever the transaction then
    failed by. So a condition goes, `Cause.hasDies(cause)` of `transaction`. The doc comment of `Runtime.transaction`
    and two sentences of `docs/design.md` say it: the one on how a transaction fails, and the one on when it asks.
  - **Two tests hold what 0.1.0 fixes for ever**, and what no test holds yet. One takes the lock of the launch by its
    key written out, and sees a write wait. The other is a row of `stored/0.1.0.json` whose index holds 2^60. `String`
    writes that number by other digits than its exact ones, and 2^53 + 2 by the same. So the scenario gains an index for
    it, and `bun run stored 0.1.0` writes the file again, as it may until the release.
  - It runs once more the search that found 241: eight tables renamed, by 21 acts, on both databases, in a minute. It is
    `hunt/process.matrix.ts` of the patch `docs/reports/2026-12-27-hunt.process.patch`, at `fb698fa`. On the copy it
    found nothing.
- **Step 138. A runner finds in a rehearsal the process that its run began in.** (Opus 5.6 · high) It fixes 244 and 245,
  and depends on no step. Both come from `Running` of `src/rehearse.ts`, one reference for all worlds, which says only
  who tells a fall. [`spikes/tenth-hunt/138.patch`](../spikes/tenth-hunt/138.patch) holds the change, the tests of the
  two bugs and two more. With it the tests of the rehearsal passed, and so did 651 drawn worlds and 3,398 orders. The
  change is not reviewed, and five mutations quote lines that it moved. The commit of the step deletes the folder of the
  patch.
  - Each world has a reference of its own, so the scenario needs no null. Today nobody is told at once what a runner of
    one world suspends by a handle of another. With the patch the call tells it, as one of the two tests holds.
  - Each run has a key of its own too. A service that keeps the context of a run adds that context to its caller's, and
    so says that the call is of both runs. A call is refused only where each run that it may be of, and that goes on,
    was cut. A first change had one key for all runs. It suspended the entity of a run that called a service made by an
    earlier one. Three tests of `src/rehearse.transaction.test.ts` hold this, and the second test of the patch holds a
    runner that gives up a run of another member.
  - While a run that was cut ends, a call of a handle and a transaction of its finalizers reach the process that the run
    began in, as one that has closed. That process refuses, reads and interrupts by the runtime's own code. The ten
    calls of a handle were compared on the two hosts, each after a restart and after an interruption by the test.
    `reindex` and `sweep` alone differ, after a restart: they give `Unavailable`, since the next process has raised the
    number by then. No finalizer is known to make either.
  - A finalizer within the body of an open transaction is left as it is. What it is told may differ from the runtime,
    and nothing of it is stored, since the transaction is undone.
  - The step compares random runners on both hosts, with cuts added. The search without cuts is
    `src/hunt.rehearsal.runner.test.ts` of the patch `docs/reports/2026-12-27-hunt.rehearsal.patch`, at `fb698fa`.
  - `docs/design.md`, under Testing, says that a run that was cut stores nothing by a handle or a transaction either.
- **Step 129. Make version 0.1.0 ready for the owner to publish.** (Opus 5.6 · high) It depends on steps 137 and
  138, and on no bug above Low being open.
  - The README says how to install the library. Its Status says that the library is published and experimental, that
    `effect/sql` and every driver of Effect are unstable, which range of Effect it takes, and that a new minor of Effect
    waits for a release. It says too, for each of four things, whether a minor or a patch of the library may change it
    before 1.0: the names of `surface` of `src/form.test.ts`, their types, the JSON that the schemas of `./program`
    write, as an `Answer`, which a page left open through a deploy reads by the release before, and what the design
    promises. What a release stored, every later one reads, as [the design](design.md#a-new-release-of-the-library)
    says. The step decides whether the README still says that the library is not for production, which it says today
    because of the unstable modules. No page says any more that the package is not published, as the README and
    `AGENTS.md` do.
  - `CONTRIBUTING.md` says how a release is made, with the commands that the owner runs. The command that publishes
    builds first whatever the owner's npm is set to: under `ignore-scripts` npm skips `prepack`, and would publish the
    `dist/` of an earlier commit.
  - A changelog begins. npm packs it once `files` of `package.json` names it, and `scripts/package.ts` refuses it until
    its list of files names it too. It says of each release whether it migrates the tables, with the time that it takes
    on 100,000 entities. A migration that was published stays as it is, with its file of `stored/`, and only the highest
    release adds one.
  - From the second release on, `bun run test:package` has the last one published open the file that the present code
    writes, where their lists are the same, since a server must be able to go back. `AGENTS.md` and the skill
    `upgrade-effect` say what a move of Effect asks once users hold a version.
  - The release has the tag `v0.1.0` once it is published, among the commands of the owner. `bun run stored` refuses to write
    again the file of a release that has its tag.
  - `private` leaves `package.json`, in the last commit of the step.
  - It is done when `bun run test:package`, `bun run test:release`, `bun run test:spikes`, `bun run test:orders`,
    `bun run mutations` and, on a server, `bun run test:postgres` with `SCHEDULES=all` pass, and when the push and the publication stand as one question under For the owner of
    `open-questions.md`. The question asks too for the run by hand of `ci.yml`, whose job `release-postgres` only the
    owner starts, and names the driver of `./testing`.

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
- **The spans and the metrics.** They wait for the release.
