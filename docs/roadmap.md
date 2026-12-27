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

The six hunts of 2026-12-22 to 2026-12-24 found 81 bugs, the seventh 13, the eighth 4 and the ninth, of 2026-12-27, 3. All
are fixed. The measure of a hunt is no bug above Low, and no regression. The seventh did not meet it, by three Medium
bugs, nor the eighth, by the regressions 233 and 236. The ninth met it. Its three bugs share one class: a rule stood in
each way in, and one lacked it. So each fix puts the rule in one place, or takes out what it guarded.

Of the seven bugs of the last two hunts five are what an earlier fix left: 233 and 236 are regressions of the fix of 227,
234 stood in the same lines, and 235 and 238 are 221 by another way in. A reviewer searches each fix, and the next hunt
comes before the release.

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
without a loss. The next number is 133.

Four trials began from a need, two on 2026-12-25 and two on 2026-12-26, at `6f864b6`. Agents that did not know the
library built an application each from the documents alone. The first two would not adopt it, since a step committed with
no row of the application, which `runtime.transaction` answers since. The last two would choose it once it is published
and stable. What weighed most against it then was the data held twice, which [the guide's page on
rows](guide/rows.md#rows-and-entities-in-one-query) answers since 2026-12-27. The promises were read against the tests on
2026-12-25.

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

Steps 110 to 125 are done, the last on 2026-12-27. What comes next is the first release, by steps 130 to 132 and then
126 to 129.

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

- **Step 130. Keep an older release off tables that a newer one migrated.** (Opus 5.6 · high) It depends on no step. The
  design promises it under [A new release of the library](design.md#a-new-release-of-the-library), and the code does not
  hold it. The release that must stop is the older one, so 0.1.0 settles for ever what it does. Opus and Fable read the
  design on 2026-12-27, and the rules below answer what they found. [`130.patch`](../spikes/release/130.patch) is a
  prototype of the rules, with no test of its own, and leaves with the step.
  - The fault shows on SQLite and on PostgreSQL 18, with a second migration of the tables added in a copy. After the
    `createTables` of the newer release a server of the older one goes on writing, and the older one launches again.
    Both are silent, and the newer one takes the default of its new column for a value.
  - **`createTables` alone migrates the tables**, and `launch` only makes them where the list is empty. A server that a
    rolling deploy starts would else migrate, and die of a fault of its own where the older one could start no more.
    That the list is empty is decided under the lock of `Migrator`: a look before it let a launch migrate the tables
    that an older one had just made, in 4 rounds of 40.
  - **`tablesMade` is asked wherever the list may have moved**: in the transaction that raises the number, at each end
    of `createTables`, and in the transaction that makes its indexes. An older launch, and an older `createTables`, went
    on past a migration that came between a look and the act.
  - **Each migration of the tables but the first waits for the writes under way and raises the number**, as a launch
    does, in its own transaction. So no older process writes after it.
  - **Whoever takes the list and the lock of the launch takes the list first**, as `Migrator` does. An index made under
    the lock before the list was read deadlocked with a migration 4 times in 80 rounds.
  - **The end of a `runtime.transaction` tries the lock of the launch, and does not wait for it.** It fails with
    `Unavailable` where a launch or a migration has the lock or waits for it. An end that waited closed a ring with a
    migration that waited for its tables, and the migration failed 10 times in 40 rounds. The ring behind a deploy that
    makes an index, which the design describes, then ends at once, and its test expects the failure.
  - **The locks take keys that nothing else of the database takes**, since the advisory locks of PostgreSQL are one
    space for all its sessions. The key of the launch was the id of its table, a small number as 16522, and an
    application that locks its own rows by their numbers held up every write of the runtime. Two releases take this lock
    against each other, so its key is settled by 0.1.0. The key of an entity was its name and id alone, so two
    applications in two schemas held up each other's entities.
  - **A reading that dies asks the gate whether the process was replaced**, and then fails with `Unavailable`. It dies
    of a statement that the database fails, or of a row that its schema refuses, as one that holds a new `delivery`. The
    readings of a deployment ask in one place, where it takes its storage, since a first prototype that asked call by
    call left out `readAfter`. The end of a `runtime.transaction` asks for the readings within it. An older waker whose
    column was renamed logged 20 warnings a second, for the five minutes of a sweep, and for ever under `sweep: 'none'`.
  - **The words of a refusal are those of 0.1.0 for ever.** Tables that are newer and tables that wait for
    `createTables` are told apart, each with what to do. The name of a migration holds its release, the first too, as
    `0001_0.1.0_tables`, so tables that the sources made before 0.1.0 are refused. A process that stops says that a
    newer launch or a migration of the tables took the database.
  - Launches, `createTables` and transactions of both releases were raced with their statements slowed. In 200 rounds on
    PostgreSQL and 30 on SQLite no row of the older release followed the migration, and none failed. With no remedy such
    rows came in 27 rounds of 40, and in 10 of 12.
  - One ring stays. A migration of several tables may wait for a transaction that has one of them and asks for another.
    The server fails one of the two, and a `createTables` that dies so is run again. A comment beside `migrations` says
    so, with the rules for whoever writes one, which the design has under What the storage writes.
  - The operator's page gains a section on a new release: stop the old server by its drain, copy the database, run
    `createTables` and the grants, start the new server. On SQLite a migration beside a busy server dies after 5 s with
    `database is locked`. A release that migrates is deployed with no change of a program, since its `check` reads no
    tables that wait for it. On a copy, `createTables` and `check` try both, and a launch would run the operations of
    the copy. A server that may migrate by itself calls `createTables` before `launch`. Two applications on one database
    of PostgreSQL take a schema each. The page's "it may run beside a server" changes, and so does what it says of
    `launch`, with "A launch runs the tables' migrations" under Where it runs in the design.
  - It is done when each rule has a test on both databases that fails without it, by a later release that the test
    makes, and a mutation. `docs/design.md` says how the runtime keeps them, and `bun run typecheck`, `bun test`,
    `bun run links`, `bun run mutations` and, on a server, `bun run test:postgres` pass.
- **Step 131. End the idempotency key with the id of the database.** (Opus 5.6 · high) It depends on step 130.
  - A key is made of the entity's name and id, the key of the work and a count that begins at 1. So two databases that
    hold an entity of one name and id give one key, as a file of SQLite for each customer, or a database made again. On
    2026-12-27 the second of two such orders was not charged, and nobody was told.
  - **Chosen: the tables are made with an id drawn at random, in a column of `effecttea_launch`, and the id ends every
    key**, as in `["Order","o-1","charge",4,"lu6xKovHDMBa"]`. The digest is of the whole. It comes before 0.1.0, which
    settles that table for ever. A rehearsal has a fixed id of the same length, so that a key has one shape everywhere.
    [`131.patch`](../spikes/release/131.patch) is a prototype, of 41 lines in 6 files, on the one of step 130.
  - **A copy of the database has the id of the original, and that is right.** A copy that is put back forgets the acts
    since, and the entities make many of them again, by their timers and by the retries of callers. Each is asked under
    the key that it had, so a service does not act twice, for as long as it keeps the key.
  - Two other keys were tried on the same eight cases, of a copy put back, a second database, a crash and a failover, and
    dropped. With a word drawn at random for each process, or for each run, a month that was billed since the copy was
    billed again. With a digest of the operation it was billed again too, where the operation held the time of its step.
    The chosen key does not tell apart another amount asked after a copy is put back. It leaves that to the service: one
    that compares the requests, as Stripe does, refuses it, and one that does not answers as before.
  - `inspect` gives the key of each idempotent run, so an operator can ask a service by it, and a test on the runtime
    can read it. The guide and [`examples/order`](../examples/order) write a key out by its count alone, and change. So
    do the glossary and the doc comment of `IdempotencyKey`.
  - The operator's page says what a copy that is put back asks. Every process stops before. An act that comes again
    without a key is made again, and so is one whose key the service has forgotten, as Stripe may after 24 hours. One
    that comes otherwise is refused, or answered as before. The `step` of an entity counts on from the copy, so a store
    that a reader of the outbox filled is made again. A file of SQLite that holds the tables is no template for another
    customer's, since its id goes with it.
  - It is done when a test puts a copy back under a timer that fired since, and one runs two databases beside one
    service. `docs/design.md` says what the key holds and what a copy that is put back does. The checks of step 130
    pass.
- **Step 132. Test each release on what the ones before it stored.** (Opus 5.6 · high) It depends on step 131. The rules
  that it holds are under What the storage writes in the design.
  - **A file for each change of what is stored holds a database of its release**: the statements that make the tables
    and the indexes of the programs on each database, and the rows, which are the same on both. It is text, so a review
    reads what changed, and the package leaves it out. A script plays one scenario on the runtime, by a clock and an id
    of the test's, and writes the last file. A trial stored 28 rows, 8 KB, alike at each run and on both.
  - **The scenario stores every form that the runtime writes.** A test fails for a tag or a literal of the schemas of
    `src/storage/rows.ts` or of the machine's codecs that no row holds, and for a field or a column that is not held
    both with a value and with none. It writes out the values of the columns that no schema reads, as `kind` of the
    outbox, and which of `delivery` and `due` stand together. The scenario has fields declared out of their order, and a
    parameter that is an object, since a trial without the two let a change of the idempotency key pass. Its texts hold
    U+0000 and a lone surrogate, which no statement of PostgreSQL reads in a JSON, and an id that is not ASCII.
  - **The present code stores what the last file holds.** A change of what is stored adds a file, and a migration too
    where an older release would misread the rows. Until 0.1.0 is published the one file is written again instead.
  - **An older file, once migrated, holds the rows of the last one**, for the entities that both hold. So a migration
    that forgets the rows stored before it fails a test. Where a release mended a value with no migration, the test
    writes out the rows that differ. One entity is first copied 300 times, past the batch of a migration that pages.
  - **Each file is opened on both databases as a user would.** The view that the guide teaches is made first, and reads
    the same rows after. The columns, the types and the keys of the two tables that an application reads are written out
    in the test. The work under way runs again under keys and digests that the test writes out, a retry is given its
    reply, a timer fires, a suspended entity is resumed, and a query finds each row. A deploy makes no index anew.
  - **A migration leaves nothing for an older process to misread.** Each column that keeps its name keeps the value of
    each row, save the number of the launch. A migration that changed the values of `indexes` in place let an older server
    find 0 entities of 3, in silence. Each table of PostgreSQL that keeps its name keeps its `relfilenode`, so that none is written
    anew. A spike shows why: a reading at `REPEATABLE READ` that waited for such a migration finds the table empty.
  - A test of `src/form.test.ts` refuses a migration whose name holds a patch.
  - It is done when these tests are in `bun test`. A change of the digest, of a request's text, of a timer's JSON, of a
    column of the outbox, and a migration that leaves the old rows as they were, or that changes a value under its name,
    each fails one of them. `docs/design.md` names the files, and steps 130 to 132 no more. `bun run typecheck`,
    `bun test` and `bun run links` pass.
- **Step 126. Pack the library, and run it outside this repository.** (Opus 5.6 · high) It depends on step 132.
  - `exports` names the sources today, and Node refuses TypeScript under `node_modules`. A trial of 2026-12-27 built
    `src/` with `tsc` alone, by `--declaration` and `--rewriteRelativeImportExtensions`. The quick start then ran on
    Node 26.14 and on Bun, its rehearsal and its launch on SQLite. So the build needs no new dependency.
  - The examples go on running and typechecking on the sources with no build. effect-tea runs so by the condition `bun`
    of its `exports`. That is not enough here: `tsc` reads the condition only where `customConditions` names it. And Bun
    would load the sources from the archive too, so a run on Bun would never try what was built.
  - `package.json` gains what npm shows and what the package holds, and the peers `effect` and `@effect/sql-sqlite-node`
    at `~4.2.2`, the second still optional. `effectPackagesApart` of `src/form.test.ts` refuses a range, as the skill
    `upgrade-effect` says under The packages. So the test and the skill change to ask for the peers a tilde of the
    version pinned. A version, which packing needs, joins them, and `private` stays until step 129.
  - The test `each entry exports the names listed for it, and no other` of `src/form.test.ts` compares `exports` with
    the files of `src/`, and fails once `exports` names what was built. The step changes the comparison, and keeps it.
  - It decides the question of `open-questions.md` on the tests on Node, and the lowest Node supported, which has
    `node:sqlite` without a flag.
  - It is done when a script packs the library, installs the archive in a project outside the repository, typechecks it
    there, and runs a rehearsal and a launch of what was built on Node and on Bun. A second project, without the
    optional peer, typechecks and loads `.` and `./program`. A job of `ci.yml` runs the script, `AGENTS.md` says what
    `exports` resolves to, and `bun run typecheck`, `bun test` and `bun run links` pass.
- **Step 127. Read the promises against the tests, by the skill `promise-reading`.** (Opus 5.6 · high, and its readers
  as the skill says) It depends on step 126. It reads what changed since the last reading, which the skill names. It is
  done when its report is committed, and the step that analyses the report is first here.
- **Step 128. Hunt for bugs before the release, by the skill `bug-hunt`.** (Opus 5.6 · high) It depends on step 127.
  - The areas are what changed in `src/` since the ninth hunt, at `b78f47b`: steps 121 to 124, 130 to 132, and what
    steps 126 and 127 lead to.
  - The measure is the one of the hunts before: no bug above Low, and no regression.
  - It is done when its report is committed, and the step that analyses the report is first here.
- **Step 129. Make version 0.1.0 ready for the owner to publish.** (Opus 5.6 · high) It depends on step 128, and on no
  bug above Low being open.
  - The README says how to install the library. Its Status says that the library is published and experimental, that
    `effect/sql` and every driver of Effect are unstable, which range of Effect it takes, and that a new minor of Effect
    waits for a release. It says too, for each of four things, whether a minor or a patch of the library may change it
    before 1.0: the names of `surface` of `src/form.test.ts`, their types, the JSON that the schemas of `./program`
    write, as an `Answer`, which a page left open through a deploy reads by the release before, and what the design
    promises. What a release stored, every later one reads, as [the design](design.md#a-new-release-of-the-library)
    says. The step decides whether the README still says that the library is not for production, which it says today
    because of the unstable modules. No page says any more that the package is not published, as the README and
    `AGENTS.md` do.
  - `CONTRIBUTING.md` says how a release is made, with the commands that the owner runs, and a changelog begins. It says
    of each release whether it migrates the tables, with the time that it takes on 100,000 entities. A migration that
    was published stays as it is, with its file of step 132, and only the highest release adds one. From the second
    release on, the script of step 126 has the last one published open the file that the present code writes, where
    their lists are the same, since a server must be able to go back. `AGENTS.md` and the skill `upgrade-effect` say
    what a move of Effect asks once users hold a version.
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
