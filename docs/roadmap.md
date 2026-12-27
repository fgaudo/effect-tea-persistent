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

No tenth hunt follows, though steps 121 and 122 change what the runtime does. Of the seven bugs of the last two hunts
five are what an earlier fix left: 233 and 236 are regressions of the fix of 227, 234 stood in the same lines, and 235
and 238 are 221 by another way in. A reviewer searches each fix, and the next hunt comes before the release.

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
without a loss. The next number is 130.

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

Steps 110 to 123 are done, the last on 2026-12-27. What comes next is the first release, by steps 124 to 129.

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

- **Step 124. Settle the surface of the three entries.** (Opus 5.6 · xhigh) It depends on no step. After the release a
  change of the surface costs each user an edit, so what is known to be wrong changes before it.
  - It decides three questions of [`open-questions.md`](open-questions.md): a handle divided by who uses it, the
    principles of an API, and a report of the API. A report by a tool is a new dependency, which the owner decides. A
    test that lists the names that each entry exports is none.
  - What it changes beyond names and types becomes a step of its own.
  - It is done when the three questions have left that file or say what they still wait for, when a commit that adds
    or removes an exported name fails a test until the list says so, when the design, the guide and the examples
    follow what changed, and when `bun run typecheck`, `bun test`, `bun run links` and the build of the site pass.
- **Step 125. Say what a release keeps of what an earlier one stored.** (Opus 5.6 · xhigh, a hard design) It depends
  on no step. A user's database outlives each release, so this promise is the hardest to take back. A builder of the
  trials of 2026-12-26 asked for it, and no document gives it.
  - To decide: from which release on the tables are migrated and never made again, and what a release may ask of a
    user before it. The same for the two tables that an application reads, whose columns the design names, and for
    what a digest or a stored JSON holds.
  - It decides the question of `open-questions.md` on an older release launched on tables that a newer one migrated.
    The storage has one migration today, so no database in use bounds the choice.
  - To weigh: a database that the first release makes, kept as a file that the tests of each later release open.
  - It is done when the design states the promise with its reasons, when the question has left, and when what the
    promise asks of the code is a step of its own, or nothing. The skill `bug-hunt` cites the question, and changes
    with it.
- **Step 126. Pack the library, and run it outside this repository.** (Opus 5.6 · high) It depends on steps 124 and
  125.
  - `exports` names the sources today, and Node refuses TypeScript under `node_modules`. A trial of 2026-12-27 built
    `src/` with `tsc` alone, by `--declaration` and `--rewriteRelativeImportExtensions`. The quick start then ran on
    Node 26.14 and on Bun, its rehearsal and its launch on SQLite. So the build needs no new dependency.
  - The examples go on running and typechecking on the sources with no build. effect-tea runs so by the condition
    `bun` of its `exports`. That is not enough here: `tsc` reads the condition only where `customConditions` names it.
    And Bun would load the sources from the archive too, so a run on Bun would never try what was built.
  - `package.json` gains what npm shows and what the package holds, and the peers `effect` and
    `@effect/sql-sqlite-node` at `~4.2.2`, the second still optional. `effectPackagesApart` of `src/form.test.ts`
    refuses a range, as the skill `upgrade-effect` says under The packages. So the test and the skill change to ask
    for the peers a tilde of the version pinned. A version, which packing needs, joins them, and `private` stays until
    step 129.
  - It decides the question of `open-questions.md` on the tests on Node, and the lowest Node supported, which has
    `node:sqlite` without a flag.
  - It is done when a script packs the library, installs the archive in a project outside the repository, typechecks
    it there, and runs a rehearsal and a launch of what was built on Node and on Bun. A second project, without the
    optional peer, typechecks and loads `.` and `./program`. A job of `ci.yml` runs the script, `AGENTS.md` says what
    `exports` resolves to, and `bun run typecheck`, `bun test` and `bun run links` pass.
- **Step 127. Read the promises against the tests, by the skill `promise-reading`.** (Opus 5.6 · high, and its readers
  as the skill says) It depends on step 126. It reads what changed since the last reading, which the skill names. It
  is done when its report is committed, and the step that analyses the report is first here.
- **Step 128. Hunt for bugs before the release, by the skill `bug-hunt`.** (Opus 5.6 · high) It depends on step 127.
  - The areas are what changed in `src/` since the ninth hunt, at `b78f47b`: steps 121 to 123, and what steps 124 to
    127 lead to.
  - The measure is the one of the hunts before: no bug above Low, and no regression.
  - It is done when its report is committed, and the step that analyses the report is first here.
- **Step 129. Make version 0.1.0 ready for the owner to publish.** (Opus 5.6 · high) It depends on step 128, and on no
  bug above Low being open.
  - The README says how to install the library. Its Status says that the library is published and experimental, that
    `effect/sql` and every driver of Effect are unstable, which range of Effect it takes, and that a new minor of
    Effect waits for a release. It says too what a minor and a patch of the library may change before 1.0. The step
    decides whether the README still says that the library is not for production, which it says today because of the
    unstable modules. No page says any more that the package is not published, as the README and `AGENTS.md` do.
  - `CONTRIBUTING.md` says how a release is made, with the commands that the owner runs, and a changelog begins.
    `AGENTS.md` and the skill `upgrade-effect` say what a move of Effect asks once users hold a version.
  - `private` leaves `package.json`, in the last commit of the step.
  - It is done when the script of step 126 passes on the archive of that version, when `bun run test:release`,
    `bun run test:spikes`, `bun run test:orders`, `bun run mutations` and, on a server, `bun run test:postgres` with
    `SCHEDULES=all` pass, and when the push and the publication stand as one question under For the owner of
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
