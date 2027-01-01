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

The six hunts of 2026-12-22 to 2026-12-24 found 81 bugs, the seventh 13, the eighth 4, the ninth 3, the tenth, of
2026-12-27, 5, and the eleventh, of 2027-01-01, 12. All are fixed. The twelfth, of the same day, found 3, which are open,
and steps 154 and 155 fix them. The measure of a hunt is no bug above Low, and no regression. The twelfth did not meet
it, by the regression of 258 alone. Of the ones before it the ninth alone met it.

**What the twelfth says of the changes before it.** It read the fixes of the eleventh. No bug of the process, of the
runtime or of the machine showed, and the three that it found are Low. The regression is in a rehearsal, and no release
holds it. An act may stop between two pages of timers since `ae6c96b`, which covered one of the three ways to take the
step that the act left. The other two bugs are as old as 0.1.0, and a sentence written since promises otherwise.

**No hunt follows before 0.2.0.** Step 154 changes a rehearsal, which no server runs, and takes out more of the process
than it adds. Step 155 changes one query of a launch. The review of each repeats the search of the hunt that found its
bugs, which is beside its patch. The next hunt reads the next change of what the runtime does.

| Class | Before | Twelfth hunt | What let the twelfth through |
| ----- | ------ | ------------ | ---------------------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201, 204, 209, 212, 221, 223, 224, 229, 235, 238, 239, 240, 242, 244, 245, 248, 249, 252 | 258, 259, 260 | An act counted the timers that its own rounds fired, and not those that other acts fired after it stopped. A rehearsal called the runner of a run that had ended, as the runtime never does. A launch asked for a schema that its role may not use only where it found no tables |
| An end is written by each way to end | 194, 199, 207, 213, 222, 228, 233, 236 | | |
| A wait is right only beside a quiet process | 192, 203, 206, 208, 218, 219, 220, 226, 227, 234, 247, 255 | | |
| One value has two readings | 193, 197, 198, 216, 230, 257 | | |
| A failure crosses a border and loses what it says | 196, 200, 211, 214, 217, 241, 243, 250, 253, 254, 256 | | |
| A write lacks a guard that the gate gives | 191, 225, 231 | | |
| One act reads at two moments | 210, 215 | | |
| None | 202, 205, 246, 251 | | |

Several of these bugs are regressions of fixes that joined two things which look alike and ask different questions. So
a step joins only what asks one question.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed for a user, and `bun run typecheck`, `bun test`,
`bun run links` and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail.
`docs/design.md` and the code of the runtime are at their budgets, which a step raises where no line there can go
without a loss. The next number is 156.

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

Steps 110 to 153 are done. The owner published version 0.1.0 on 2026-12-31, from the commit of the tag `v0.1.0`. Version
0.2.0 is not published, and comes after steps 154 and 155. No user has reported anything yet. A report of a user is read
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

Each change of steps 154 and 155 was tried in a copy. Its patch is in [`spikes/twelfth-hunt`](../spikes/twelfth-hunt), by
the number of its step, with the mutations that it moves, and with the tests of its bugs as each a `test`. The search is
a patch beside it, which adds files to `src/` and makes the pages small, and which the step takes back once it has run.
A patch is a start, and was reviewed as a part of this plan alone. It changes no document, and its step deletes it.

- **Step 154. An act of a rehearsal begins its own rounds, and a run that has ended calls no runner.** (Opus 5.6 · high)
  It fixes 258 and 259, and depends on nothing.
  - **258.** The page that the rounds have reached outlives the act that stopped there, and any act may come after it. So
    an act that moves the time begins from the first page. To count the timers in the two other ways in, as the hunt
    proposed, would leave the rule to each way in that is added later.
  - **The count of a timer that an owed step fires then goes**, in `round` of `src/process.ts`. No rehearsal needs it
    any more. On the runtime a pass that read an entity as due is followed by another one after `retry`, which finds its
    next timer.
  - **`armed` of `src/rehearse.ts` stays as it is**, kept from one round to the next. An owed step may arm a timer that
    is due at once, for an entity on a page that the rounds have read. The first draft of the patch forgot it at each
    round, and passed that timer, as the review of this plan showed. A test of `src/rehearse.acts.test.ts` holds it
    since.
  - **259.** A `run` of an operation whose end is kept takes the step of that end, and calls no runner, as the runtime
    does. To forget the end where its step fails, as the hunt proposed, would call an at-most-once runner twice.
  - An end is kept alike whether a `run` or an `answer` gave it. So a `run` after an `answer` that the database failed
    stores that answer, and calls no runner. Of a runner that died, the second `run` stores the death, and fails with
    `EntitySuspended`.
  - A step of the entity between the two runs still takes the end along, as on the runtime. The second `run` then fails
    the test, since no operation is under way.
  - `docs/design.md`, under Testing, and the comment of `World.sql` say these things in place of "To run the operation
    again calls its runner again". That stays true of a run whose own send the database failed, which has no end.
    `CHANGELOG.md` says under 0.2.0 that such a `run` calls its runner no more, since a test that passes on 0.1.0 may
    fail.
  - Its search is three files, which play random scenarios whose writes fail. `hunt.fuzz.rehearsal.ts` compares each
    with the same scenario and no failure. `hunt.fuzz.told.ts` looks for a failure that is not told once, and for a
    message applied twice. `hunt.fuzz.timers.ts` looks for a timer that fires late, among many entities and beside
    versions that move timers. The patch passed 4,700 scenarios of the first, 10,700 of the second and 7,200 of the
    third. Without it the first failed within 1,100, in each of three runs. The third failed 24 of 7,374 on the first
    draft, and is the only one to see its fault.
- **Step 155. A launch asks about the schemas of its path in one place.** (Opus 5.6 · high) It fixes 260, and depends on
  nothing. It comes before 0.2.0, since a patch may not refuse a launch that lived.
  - `historyMade` of `src/storage/tables.ts` is where a launch, a `createTables` and a `check` look for the tables. It
    asks there for a schema of the path that holds tables and gives the role no `USAGE`, unless the tables that it finds
    come first. `apart`, which only a launch that finds no tables reaches, asks no more.
  - **The code is mended, and not the sentence.** A server on older tables rings their timers and runs their operations
    again, and nothing tells it.
  - An application whose path names first the schema of another application, which its role may not use, runs on 0.1.0 and
    is then refused. The reason names the way out, a path of its own schema alone. `CHANGELOG.md` says so under 0.2.0,
    where its line speaks today of a `launch` that makes tables. The operator's page names the case, under The schema that
    holds the tables.
  - Its search, `hunt.roles.ts`, draws roles, grants and paths on a server, against what the design says. The patch gave
    the same answer in 2,200 of 2,200. The step runs it on the server that `POSTGRES_URL` names, in a database of its own.
  - The patch adds four lines to the storage, as many as step 154 takes out of the process. Done first, this step raises
    the budget.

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
