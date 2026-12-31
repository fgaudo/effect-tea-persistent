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
The tenth, of 2026-12-27 too, found 5. All are fixed. The measure of a hunt is no bug above Low, and no regression. The
seventh did not meet it, by three Medium bugs, nor the eighth, by the regressions 233 and 236, nor the tenth, by the
regression 241. All five bugs of the tenth are Low.

Of the twelve bugs of the last three hunts eight are what an earlier fix left. 233 and 236 are regressions of the fix of
227, and 234 stood in the same lines. 235 and 238 are 221 by another way in, and so are 242, 244 and 245 of 239, 194 and
240. The other two of the tenth, 241 and 243, are what `c32c814` left, by which an older server learns that a newer
release migrated the tables.

No eleventh hunt came before the release, though the tenth did not meet its measure. Its regression is in how an older
server meets a newer release. Two reviewers searched that whole, and found 241 and 243. Step 137 fixed them and
242 by a change of a line each, and that search then found nothing. Step 138 changed the rehearsal, which no server
runs. Random runners, each cut or not, were then answered alike on both hosts. The next hunt follows the next change of
what the runtime does after these two steps, and is step 145.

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
without a loss. The next number is 146.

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

Steps 110 to 139 are done. The owner published version 0.1.0 on 2026-12-31, from the commit of the tag `v0.1.0`. No user
has reported anything yet. A report of a user is read before the next step begins, and a bug it shows is fixed first.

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

No step publishes, since the owner does. What is correct comes before what is new, so the steps that follow first hold
0.1.0 to its promises, and then add what an operator misses. A step names another as a dependency only where it needs it.

- **Step 140. Run by night what a push does not run.** (Opus 5.6 · medium) It depends on nothing.
  - A user who installs 0.1.0 gets the newest patch of Effect 4.2, and the CI runs the pinned one alone.
  - The jobs `release` and `release-postgres` run by hand alone. So two faults in the test of the drawn worlds, which
    `release-postgres` found on 2026-12-30, showed only on the eve of the release.
  - A workflow of its own, at an interval, runs two things. At the pinned versions it runs `bun audit` and every case of
    the two jobs. At the newest patch it runs the typecheck, `bun test`, the spikes and `bun run test:postgres`.
  - The newest patch is of `effect` and of every `@effect/` package together, within the range of the peers, with the
    `@electric-sql/pglite` that the driver takes. On 2026-12-30 all of these but `bun run test:postgres` passed at 4.2.3,
    in a copy whose `devDependencies` were moved. The test of the pins in `src/form.test.ts` alone failed, since it wants
    the peers to follow the pins. So the workflow leaves that test out by its name, or installs without a change of
    `package.json`.
  - A failure is a lead that the next session reads by `gh run list`, as `AGENTS.md` then says. GitHub stops such a
    workflow in a public repository that rests for some 60 days, which the step checks and writes beside it.
  - It answers "A job that runs the tests at the newest Effect" of [`open-questions.md`](open-questions.md). It mends what
    `AGENTS.md`, `CONTRIBUTING.md` and Parked below say of the jobs that only the owner starts.
  - It is done when each command has passed on this machine as the workflow writes it, and `src/form.test.ts` checks that
    the workflow runs them. The owner pushes it.
- **Step 141. Settle what a user meets with no word of it.** (Opus 5.6 · high) It depends on nothing, and first reads the
  first run of the workflow of step 140, if the owner has pushed it.
  - It decides these questions of `open-questions.md` by the values of `AGENTS.md`: a set of tables the `search_path` no
    longer names, `Schema.optional` where TypeScript runs without `exactOptionalPropertyTypes`, what `check` says of an
    at-most-once operation, a launch that waits for a step whose connection hangs, and a query that pages across `reindex`.
  - The first one weighs most: a server that starts on empty tables looks sound, and serves no entity it had. So it leaves
    by a change, and not by a sentence alone. A launch cannot die merely because another schema holds the tables, since
    [the operator's page](guide/operator.md) lets two applications take a schema each on one database.
  - The second one is what a new user is likely to meet, since `strict` does not turn that option on, and no page names it.
  - It is done when each has left the file, by a change with its test or by a sentence of the design and of the page its
    reader reads, and `CHANGELOG.md` has a line for each change that a user notices.
- **Step 142. Hold by a test what no test holds.** (Opus 5.6 · high) It depends on nothing.
  - It takes four questions of `open-questions.md`: a reading of one snapshot beside a step, which a server of PostgreSQL
    alone shows, orders of the storage no test holds, a wait whose operation, run again, sends elsewhere, and an
    `Entities` a runner keeps from another run. The last two ask for a choice too, and not for a test alone.
  - A bug that a test shows joins `bugs.md` with its `test.failing`, and has a step of its own before 143.
  - It is done when each has left the file: by a test that fails without the rule it holds, by a bug, or by a sentence of
    the design or of the guide that says what was chosen, with its reason.
- **Step 143. Design the spans and the metrics.** (Opus 5.6 · xhigh, a hard design) It depends on nothing.
  - They waited for the release. An operator of 0.1.0 has the logs, `suspended` and `inspect`, and no measure of the
    steps, of the operations or of the timers that are late.
  - It reads what was built before the restart, `git show
    pre-restart:docs/decisions/0220-the-runtime-records-a-span-for-each-step-and-each-operation.md`, against the runtime
    of today, and keeps what an operator would act on. The names it gives are a promise to users from then on.
  - It measures what a span costs a step where no tracer is given, since every user pays that. It says at which places a
    span lets a fiber yield, since many bugs of the hunts lay at one.
  - It is done when `docs/design.md` says what is recorded, under which names, and what each is for, and step 144 says how
    to tell that it is built.
- **Step 144. Build the spans and the metrics.** (Opus 5.6 · high) It depends on step 143.
  - It is done as step 143 writes here, with the guide's page for an operator and the line of `CHANGELOG.md`.
- **Step 145. Hunt for bugs in what the runtime does since the tenth hunt.** (Opus 5.6 · high) It depends on steps 141 and
  144, which change the launch, the steps and the operations.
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
  run of the job `release-postgres` of `ci.yml`, which only the owner starts.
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
