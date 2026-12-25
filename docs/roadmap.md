# Roadmap

The steps from here to a library, in order. The library is the server half of the Elm architecture end to end on
Effect: [effect-tea](https://github.com/fgaudo/effect-tea) in the browser, entities on the server, and one set of
schemas for both. [`review-2026-11.md`](review-2026-11.md) says why the work starts again from the pure core, and
what the owner chose on 2026-11-21. A step that is done leaves this file. The code and the roadmap before the
review are at the tag `pre-restart`. A step keeps its number once another leaves, so that a citation of it stays
true.

Each step names its model and effort, what it depends on, and how to tell it is done. A hard design is a step of its
own, before the steps that build it, and is marked so beside its level, as (Opus 5.6 · xhigh, a hard design). The step
to do is the first of Next whose dependencies have left this file, and that waits for no answer of the owner. The steps
that fix bugs come first, since no feature is built while more than ten bugs are open.

## Next

The hunts of 2026-12-22 to 2026-12-24 found 24, 16, 12, 14, 10 and 5 bugs, and all are fixed. The last 5 are 213 to
217, with one High and no Medium. So the sixth hunt did not meet its measure, which was no bug above Low, and no
regression. It found no regression of the steps 83 to 85. But 213 came with `1278e3f`, of 2026-12-23, and the fourth
and the fifth hunt missed it. The storage and the pure core had no bug.

| Class | Before | Sixth hunt | What let the sixth through |
| ----- | ------ | ---------- | -------------------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201, 204, 209, 212 | | |
| An end is written by each way to end | 194, 199, 207 | 213 | The stop ends a send by an interruption, which reads as the run's own |
| A wait is right only beside a quiet process | 192, 203, 206, 208 | | |
| One value has two readings | 193, 197, 198 | 216 | A stored reply and a new one are one output |
| A failure crosses a border and loses what it says | 196, 200, 211 | 214, 217 | A stop that throws, and a suspension that no act holds as its own |
| A write lacks a guard that the gate gives | 191 | | |
| One act reads at two moments | 210 | 215 | A run by a key is two acts |
| None | 202, 205 | | |

Several of these bugs are regressions of fixes that joined two things which look alike and ask different questions. So
a step joins only what asks one question.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail. `docs/design.md` and the code
of the runtime are at their budgets, which a step raises where no line there can go without a loss. The next number is
96.

The two trials of 2026-12-25 began from a need. Two applications were invented by agents that did not know the library,
and built by two others from the documents alone: the records and the workshop of six piano technicians, and the plots,
leases and burials of a board of seven cemeteries. Both verdicts were not to adopt the library, though both applications
passed their tests, and neither builder found a bug but the sender that step 93 mends. The first reason of both was one:
a step commits with no row of the application, and with no other entity. Step 95 is about that reason, and comes first,
since what it changes would be read and hunted again.

- **Step 95. The application's rows and entities in one transaction.** (Opus 5.6 · high) It depends on no step. The
  owner chose on 2026-12-25 that the library is also for an application whose records and entities change together.
  Step 92 was the design. Its prototype, [`92.patch`](../spikes/joined/92.patch), applies on `392de22` and has a test
  for each rule below. Fable read it twice, and what it found is mended. This step brings it to `main`, the runtime and
  the rehearsal together, since a world plays a transaction on both.
  - **What a user calls.** `runtime.transaction(effect)` runs `effect` in a transaction of the runtime's client. A
    `create` or a `send` of a handle within it joins it. What the call stores commits with the caller's rows and with
    the steps of other entities, or not at all. Within a transaction or a savepoint that the client's `withTransaction`
    opened, all three are a defect. `transaction` fails as its body does, or with `Unavailable`, and may then have
    committed.
  - **The door**, `src/door.ts`. The calls of a transaction pass it one at a time. The end of the body waits for the
    call under way, or gives it up where the body failed, and shuts the door before the commit or the rollback. The
    client tells no one that its transaction is about to end, so a call of a fiber left behind would else be stored in
    part. A `transaction` within another is a savepoint, passes the outer door as a call does, and has a door of its
    own.
  - **A call undone fails the transaction**, even where its body handled the failure. A call is a savepoint, so what
    another fiber of the body wrote beside it is undone with it, in silence. A defect of the program undoes no call. A
    body that may go on without a call makes the call in a `transaction` within.
  - **A joined step** activates the entity, stores what a process that closes stores, gives no operation `unknown`,
    takes no owner and changes no fact of the process, since its transaction may roll back and may hold the connection.
  - **How the work starts.** Each entity joined is owed a step with no event, from when the door shuts, so `settled`
    waits for it. Once the transaction has ended, however it ended, a fiber of the runtime takes these steps, each in
    its turn. In the choice before, the caller took them, and so waited after its commit for whoever held the entity
    since.
  - **A step waits in memory** for the transactions of its process that had joined its entity as the wait began. In the
    database it would keep a connection, and as many such steps as the pool has connections stopped the whole runtime.
    It waits for later ones in the database, so that transactions which follow one another do not hold it back for
    ever.
  - **The waker waits for no entity.** It owes a due timer to the entity, and then tries the owner and the lock. An
    entity that it found held counts for nothing in its share of a round, or many of them had it spin. The next step of
    the entity, whoever takes it, fires that timer before its own event, unless the process closes. A step that lets go
    tells the waker where something is still owed. A step pays only what was owed as it took the lock.
  - **A launch waits for no open transaction** on PostgreSQL, save behind a `reindex` that waits for one. A joined call
    takes no share of the launch's lock. The end of the body takes it, and reads the launch's number again, so what a
    process replaced meanwhile has stored is undone. The server breaks the ring of the three after a second.
  - **A rehearsal** has `world.transaction`, which is one turn, and `world.sql`, its database by name. Within the turn
    any act but a call of a handle that joins or reads is refused. `rehearse` of one program has neither.
  - **What it costs**, for `docs/design.md`. An entity stays locked until the transaction ends, and on SQLite every
    call of the process waits for it, as does a closing. On PostgreSQL two transactions that take two entities in
    another order deadlock, and so may one and a `reindex`: the server fails one of the two after a second. A deploy
    that restarts an entity waits for a transaction of the older process that holds it. An operation that ended while a
    transaction holds its entity is under way until its end is stored. So the drain waits for that transaction, and
    past the drain an at-most-once one is `unknown`, as after a crash. On SQLite a launch of another process fails
    after the client's wait for the writer, 5 s by default.
  - **What is left to the user**, for What is left to you. A transaction is short, and its caller bounds it, as by
    `Effect.timeout`. One that failed with `Unavailable` is run again whole, under the same request ids, with its own
    rows written so that a second run changes nothing. An answer within it is stored only by the commit, and a rollback
    forgets a `Rejected` too. A `keep` and `meta.at` count from the step, not from the commit. Rows written by another
    client than the runtime's are no part of it.
  - **What it gains.** Both applications of the trials were built again on the first prototype. Four states that
    waited, six operations between entities, a mark, a reconciliation and a race went.
  - **What it measured.** On SQLite in a file a row and a send took 7 ms together and 13 to 17 apart, and on a server
    that did not wait for its disk 1.5 together and 1.0 apart. A fire costs what it did. The runtime grows by 340
    lines.
  - **Dropped.** To join whatever transaction of the client is open, since the library cannot tell the fiber that
    opened it from one that outlives it. A call that is no savepoint, since one of the caller's beside it could undo a
    call that was answered. An effect of the caller's within a step's own transaction serves one entity. Rows derived
    by the program are what a reader of the outbox writes, later and exactly once.
  - **What the patch lacks.** Three tests of `src/form.test.ts` fail under it: the budget of the runtime, the list of
    what a rehearsal takes from the process, and the texts of 25 mutations of `main` that moved. It adds 37 mutations,
    one for each rule at least. Thirteen die only under `src/runtime.transaction.pool.test.ts`, which a run without
    `POSTGRES_URL` skips, so `scripts/mutate.ts` learns to run these where there is a server and to name them where
    there is none.
  - **It is done when** the patch is on `main` and gone from `spikes/`, but for the spike of Effect's `afterCommit`.
    `docs/design.md` says the choice in every section it touches, the table Who may act too, and "no cycle of locks
    comes of it" of `reindex` goes. The glossary has its words, and `CONTRIBUTING.md` its module. In the README two
    points leave What it is not for, the application that is mostly records and the decision over several entities in
    one transaction. `bun run test:postgres` passes on a server, and so do the mutations.
- **Step 93. The sender of a creation.** (Opus 5.6 · medium) It depends on no step. The types of `create` ask for the
  `sender` of a program that has one, and nothing reads it: `init` is given the flags and the time, and the `create` of
  `handleOf` in `src/process.ts` drops the sender. The doc comment of `Handle` says that it reaches `update`. The trial
  of the piano technicians so put who acted in the flags, beside the sender. The first choice is to give `init` who
  asked, as `update` has `meta.from`, since the same role then has the same form. The other is to take the sender out of
  `create`. A creation may come from an operation too, so `init` would be given an `Origin`. What changes with it is
  "`init` sees no sender" under Messages in `docs/design.md`, the same sentence in `docs/guide/outbox.md`, and the
  creations of a rehearsal, `{ flags, at }` and `world.create`, which take no sender. The step is done when no call
  takes a value that nothing reads, with a test that fails without it.
- **Step 94. What the guide does not teach yet.** (Opus 5.6 · medium) It depends on steps 93 and 95. Both trials wrote
  each of these by hand, or looked for a page on it. The step is done when each has a paragraph with code of an example
  that a test runs, or a line of its commit that says why not.
  - Telling another entity a value that changes while it is being told. An operation under way may not change, so the
    state holds what was told and what is being told, or a queue under one key. The page says too that a message of
    another entity may arrive before the answer to a request sent to it earlier.
  - A caller that needs the outcome in one call, where `Accepted` says only that the work began. The boundary sends,
    then reads with `readAfter` until the status is final, with a bound, since a suspended entity answers nobody.
  - Rows and entities that change together, by the `transaction` of step 95: an example whose boundary commits a row
    and an entity or neither, what it does with a `Rejected` within, and its rehearsal.
  - Entities loaded from what the application had before: the request ids, the cost, and the timers already past, which
    fire at once.
- **Step 88. The promises are read against the tests again.** (Opus 5.6 · high, and its readers as the skill says) It
  depends on steps 93 to 95, which change the design and the guide. The last reading, by
  [`promise-reading`](../.claude/skills/promise-reading/SKILL.md), read `5d67967`, of 2026-12-13. Most of the design
  and of the guide changed since, and `docs/guide/items.md` and `docs/guide/screen.md` are new. The step is done when
  each gap has its test, its bug, its cut or its line in a step of this file, and the skill names the commit read.
- **Step 91. A seventh hunt, as the measure.** (Opus 5.6 · high) It depends on step 88, and follows the skill
  [`bug-hunt`](../.claude/skills/bug-hunt/SKILL.md). Its areas are the process with the runtime, and the rehearsal. The
  storage and the pure core held in the sixth, and are areas only if a step changed them. Step 90 only split an output
  of the pure core, `Repeated` from `Replied`, and the area of the rehearsal reads that. The step is done when the hunt
  finds no bug above Low, and no regression.

## Later

- **Several databases.** It is not planned, and no step builds it until an application needs it. It stays possible
  while a step's transaction writes its own entity's rows alone, the second rule of the review's section Where it
  must be able to go.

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
  `effect/encoding`, which Effect marks `@stability unstable`. A minor of Effect may change them, so no user could
  count on the library. The release comes back as a step once Effect marks both stable. That step decides what
  `exports` names, writes the metadata of `package.json`, and packs the package into a project outside Bun that runs
  and typechecks it. The project runs a rehearsal on Node too, at a version that has `node:sqlite` without a flag,
  since `./testing` imports the optional peer `@effect/sql-sqlite-node`. The owner chose on 2026-12-13 to declare
  `effect` as a peer at `~4.2.1`, over a caret, for the same unstable modules, so the range is read again then.
  It starts at 4.2.2 or later, which mends bug 200.
- **The spans and the metrics.** They wait for the release.
