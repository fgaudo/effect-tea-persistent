---
name: bug-hunt
description: Hunt for bugs in @fgaudo/effect-tea-persistent — reviewers in copies of their own, one for each area of src/, look for a program or an order of events that breaks what docs/design.md promises, and show each bug by a test that fails. Holds the brief of a reviewer, what was chosen so and is no bug, what earlier hunts attacked in vain, and what becomes of the findings, which the session that hunts writes in a report and never fixes. Use when a step of the roadmap asks for a hunt, or when the owner asks for one.
---

# A hunt for bugs

A hunt reads the code for what the tests miss. A finding is a test that fails, and never a reading alone. The step of
[`docs/roadmap.md`](../../../docs/roadmap.md) that asks for a hunt names its areas. A hunt is an audit, as
[`AGENTS.md`](../../../AGENTS.md) calls it: the session that runs it collects, and decides nothing.

## Before it starts

1. **One reviewer reads each area**: the rehearsal, the process with the runtime, the storage, and the pure core. A step
   may leave out an area that nothing changed since the last hunt. The reviewers are subagents on Opus · high.
2. **Each reviewer works in a worktree of its own.** A worktree made for a subagent starts from `origin/main`, so the
   reviewer first checks out the commit of the local `main`, and its report names that commit.
3. **Fill the brief**: the area, the path of the main checkout, the commit, the commits since the last hunt, and the
   classes of bugs that the roadmap lists. Give the reviewers one server of PostgreSQL, by `POSTGRES_URL`, and tell
   each to bound its connections and to touch no database but its own.

**The last hunt, the twelfth, read `63dd628`**, on 2027-01-01. A hunt names here the commit it read, in the commit of
its report.

## The brief of a reviewer

```text
You look for bugs in an area of a library, and you fix none. The repository is your working directory, a worktree of
your own. First run `git rev-parse --show-toplevel`: where it prints <the path of the main checkout>, stop, and report
that you have no worktree. Then run `git checkout --detach <the commit>`, check it by `git rev-parse HEAD`, and run
`bun install`. Read AGENTS.md, docs/design.md and docs/glossary.md, then the code of your area: <the area, with its
files>.

A BUG is a behaviour that differs from what docs/design.md, README.md or docs/guide/ promises, a rehearsal that answers
otherwise than the runtime, a failure that no one is told of, or a cost that grows with no need. You show each one by a
test that fails, in src/hunt.<area>.test.ts. A suspicion with no test is told apart.

WHERE TO LOOK, in this order:
1. Each class of bugs in this list, for a way in that its remedy does not cover: <the classes of the roadmap>.
2. Each rule of docs/design.md, for a second place in the code that should keep the rule and does not.
3. The commits since the last hunt, for regressions: <the commits>. A fix that joined two things which look alike may
   have joined two questions.

HOW:
- Compare random programs with the commit before a change. Set `batch` of src/storage/rows.ts and `share` of
  src/process.ts to 2 in your copy, so that a page and a round end early. A review found a page skipped so.
- Make each statement of a pool take time, as 1 ms added to each. An order that a fast database hides then shows.
- Draw worlds and orders of the fibers of your own, by `bun run test:worlds` and `bun run test:orders`.
- Other reviewers work beside you, and a file of the runtime's tests takes 800 MB. Run one process of tests at a time,
  under a limit of memory, never `bun test --parallel`.

ALREADY KNOWN, not to report: the open bugs of docs/bugs.md, docs/open-questions.md, and the sections "Chosen so, and no
bug" and "Alike, and kept apart" of .claude/skills/bug-hunt/SKILL.md. The section "Attacked, and held" there says what
to try last.

GRADE each bug High, Medium or Low by its likeness to the bugs that earlier hunts graded, which you read first by
`git show f7ee1ec:docs/bugs.md`, `git show 5489c6d:docs/bugs.md` and docs/bugs.md. Name the bug that yours is graded like.

YOUR REPORT: the commit you read; each bug with its test, the rule it breaks, its cause in the code, the application in
which a user meets it, and its grade; each suspicion with what would show it; and what you attacked in vain, with how
many cases you tried. Leave in the worktree your tests and the edits of the code that they need, and put back every
other edit. Say which test needs which edit. Commit nothing.
```

## What the session does with the reports

It opens no bug, fixes none, and plans no step. It leaves the three lists below as they are.

1. Run each test again in a copy of `main`, with the edits of the code that it needs, and note what it showed. A test
   that fails for a mistake of its own stays in the report, with the mistake.
2. Write `docs/reports/<date>-hunt.md`. It opens with the commit and the areas read, and with the measure, where the
   step names one. It then copies the report of each reviewer whole. Each bug is given a name by its area and a number,
   as `process-1`, and beside it stands what the run on `main` showed. The grade is the reviewer's.
3. Keep each worktree's tests and edits beside the report, as a patch. In the worktree, run `git add -A`, then
   `git diff --cached --binary <the commit> > <the main checkout>/docs/reports/<date>-hunt.<area>.patch`. Nothing runs a
   patch, so a test that fails breaks no check, and `git apply` gives it back.
4. Name above the commit that the hunt read, and put first in the roadmap the step that analyses the report. Commit.
5. Remove the worktrees of the hunt, once their patches are committed.

## What the step that analyses the report does

- Decide each finding: a bug, a choice, a question, or none. The reviewer's grade is a proposal. A finding that no
  application that makes sense meets is no bug.
- Write each bug in [`docs/bugs.md`](../../../docs/bugs.md) as that file says, with its number above its `test.failing`.
- Plan the fixes in the roadmap by cause, and not by bug, and mend the table of the classes there.
- A suspicion that nothing shows goes in [`docs/open-questions.md`](../../../docs/open-questions.md), with what would
  decide it.
- Say in the roadmap whether the hunt met its measure, and whether another one follows.
- Mend the three lists below, and delete the report with its patches, in the commit that writes the bugs.

## Chosen so, and no bug

- A fiber left by a runner that ended sends on in a rehearsal, until a restart or the end. A send of it that has no
  reply fails no act, since its run has ended. By a handle it sends after a restart too, where the runtime refuses it. A
  rehearsal knows of what run a call is by the context of its fiber alone. The test has that context too where it calls a
  service that the run made, and a refusal would fail it.
- A send of such a fiber that the database fails is told by the next act, and is made again only once its receiver is
  resumed. Nothing tells the fiber that the database answers again, and no time passes for it.
- An act that moves the time may tell twice of one entity whose step the database fails again: once as the step is owed,
  and once as its timer is due.
- An `effect` of a `transaction` within that waits for a call or a reading of a fiber outside it ends only as its caller
  gives it up.
- The end of a `runtime.transaction` waits for a savepoint that a fiber left open, until its caller gives the
  transaction up.
- A `check` within a `runtime.transaction` is served as any reading there, and no document says so, since a check comes
  before a deploy.
- On PostgreSQL a reading that the database fails, or that is given up while the server runs it, has the rest of a
  transaction that the client opened refused. One beside another fiber's savepoint dies where that savepoint has failed
  and is not rolled back yet, as a plain statement does. A savepoint for each reading would spare both, and lost rows of
  another fiber in silence, as bugs 221, 235 and 238 showed.
- A runner that is answered `StillSuspended` has its run fail with the suspension, since the test was not told of it.
- A runner that sends to a suspended entity by a member of the world, and not by a handle, dies of `EntitySuspended`.
- What ends the process of a rehearsal tells the callers of the transactions it undid once the process has ended. A
  transaction asked for meanwhile waits for that end, the process ends though the caller gives the act up while it waits
  for its turn, and no process begins once the scenario has ended. None of it is promised. A run that the end of its
  process cuts, and that records an end or sends, is a bug still.
- An act or a run of a rehearsal interrupted just as it fails has told its suspension, and `Effect.timeout` drops it. A
  run interrupted just as the database fails its send may tell that failure twice, by its exit and by the next act.
- The drain of a stopped process waits for the steps under way, one that waits for a transaction left open among them,
  and `drain` bounds it. So a drain may last its whole time with no operation under way. A drain that told the two apart
  would need a fact of its own, where bugs 192, 203 and 218 came from the waits of a closing.
- An at-most-once operation is given `unknown`, though it never ran, where the first step of its entity in a process
  stored it and the commit of that step was given as failed. The process cannot tell it from one that ran. So it is too
  where a `runtime.transaction` that committed stored it, and the commit of the step after that was given as failed.
- An `answer` given up may still be delivered.
- A call given up before its commit stores nothing. So a caller, or a runner, that allows less than a step takes is
  never served.
- The projection's types let through a schema whose two sides have one type, and the step refuses what it gives.
- A `sendFrom` to a suspended entity shows in no `suspended`.
- A closing within a transaction of the client drains nothing.
- A `send`, or a `runtime.transaction` of rows alone, that was asked for before the scope closed, and that then waited for a
  connection, commits after the closing. Its caller is given the success, as the caller of a transaction that had begun is.
  Once a newer launch holds the database, nothing of the closed process commits. One asked for once the scope has closed is
  refused.
- A call that already waits for a transaction of the process, as the process stops, is refused once that transaction has
  ended, and not at the stop. It waits no longer than it would have in a process that goes on, and the limit of the
  transaction bounds the wait. To end it at the stop, each such wait would need a race with the stop.
- An operation that a process stored before its closing, and never started, is left as by a crash. It comes from a
  commit given as failed, or from a step that outlasts the drain.
- The incarnation 0 of an operation that waits for the next process shows in `inspect`.
- A `send` within an `Effect.tx` commits at once, and is made again as that transaction runs again.
- A launch with a migration to run waits for a `pg_dump`, as the lock of `Migrator` asks.
- A migration that gives `undefined` under a field, past the types, is refused, though the schema would drop the field.
- `encode` refuses a value with a field left `undefined` where that field lies within any other object than a record, an
  array or an instance of a class of Schema. To copy any object broke a `BigDecimal`, which holds itself. It refuses too
  one where a schema writes as `null` another such field, as `Schema.toCodecJson` does, since to keep that null takes a
  comparison of the two encodings that no user has asked for. Each is told, and nothing is lost.
- A deploy that makes an index waits for a transaction left open, and each step that changes a state waits behind it.
- An entity that no version reads is logged again at each transaction that calls it, since each of them fails.
- A droppable run that a step drops goes on to its end in a rehearsal, where the test runs it.
- In the drawn worlds the host of a rehearsal moves the tick of a `Drain` after the restart, since a process that
  drains fires no timer there, and that of the runtime before it. So a time taken during the drain, as by the `meta` of
  an `init`, differs between the two.
- A `reindex` waits for the entities held one after the other. So one let go keeps its old row while `reindex` waits for
  another. A wait for all at once is possible, in memory, and gains nothing, since a caller rests on the rows only once
  `reindex` has ended.
- A plain `send` that waits behind two transactions in a deadlock may be the one that the server fails, and is then
  `Unavailable`.
- Thousands of sends to one entity in one transaction take on PostgreSQL a time that grows faster than their number, 1.2 s
  for 1,000 and 9.4 s for 4,000. In part at least it is the server's cost of a savepoint for each call, which the design
  needs. With no library, a savepoint that reads and writes one row and inserts another took 0.2 s for 1,000, 0.7 for 2,000 and 3.0 for
  4,000.
- In a rehearsal an act waits behind a transaction that never ends, and only an act that ends the process ends it. A
  deploy asked for before the first use of its program has taken its turn is no such act.
- A transaction that a test opens by `world.sql.withTransaction`, and leaves open, holds up a restart and the end of the
  scenario, as it would a launch on the same connection.
- A run with `crash` that ends after a restart was asked for, and before that restart has had its turn, undoes a
  transaction asked for between the two, though the restart is what ends the process. No run can have opened that
  transaction, and its caller is told.
- Of two acts of a rehearsal that end the process, asked for at once, the second waits for the first before it asks for
  its turn. So an act that another fiber asks for after both may come between them.
- A run with `crash` asked for while a transaction of the world is open waits for it, as any act, since a run begins by
  reading its work. It undoes the transactions asked for between its beginning and its crash. No document names it among
  the acts that end the process.
- A struct left with no field, `Schema.Struct({})`, takes any value but null and undefined, and gives it back whole, as
  Effect says of it. So a nested record that loses its last field, and stays, keeps the field taken out. In an operation
  under way it is a change, which `check` tells before the deploy.
- A constraint that the database checks at the commit makes a `runtime.transaction` die of the `SqlError`, since the
  commit is no statement of its body. Nothing is stored.
- A body or a `transaction` that is no effect, past the types, dies on the runtime and hangs a rehearsal.
- A call left to `afterCommit` that suspends an entity of a rehearsal is told by Effect's log alone, which hears the
  failure of the callback.
- Two runs of one `pending` at once, in a rehearsal, may apply a message twice. The runtime calls no runner twice at once
  in one process.
- Four corners are left alone: a state nested at the very edge of the stack, `-Number.MAX_VALUE` in an index on SQLite
  3.46.1, which reads it as `-Infinity`, a rehearsal moved past the last date, whose next act dies of it, and an optional
  field whose key is a symbol, which JSON does not hold and the first step loses.
- An act of a member and `world.create` are the test's own, whoever calls them, so a run that was cut stores by them. They
  stand for the world outside, whose acts no process of the runtime refuses. A double of a boundary acts by a handle.
- Two runs may be under way at once in a rehearsal, and one may call a service that the other made. The context of that
  call holds both runs, so the call may be of either. What it suspends fails the one that began last.
- A tracer or a logger of the application's that throws as the runtime records a step fails that step after its act. Its
  entity is then passed over, as one whose step died, and a deploy that restarts it dies. None of Effect's throws.
- A step that is owed for two things links the last of them alone.
- The gauge of the runs under way falls once the fiber of the run has ended. So it may stand for a moment after another
  step has stored the end.
- A suspension keeps the name and the message of what was thrown, since a cause may hold a client or a response. So the
  cause of a value that is no error, or of an error with no message, may say little. The operator's page says so.
- A limit that the role sets on its sessions holds for the library too, save while a launch waits for a step of the
  older one. So the second of two first launches dies under a short `lock_timeout` or `statement_timeout`, and finds the
  tables made once it is run again.
- A launch dies where the `search_path` names a schema before the one that holds the tables, whether its role may write
  them or not, and for `pg_catalog` too. A role without the grants may be the application's own, whose owner forgot them.
- A `createTables` warns of the tables that it makes apart from others before it dies, where its role may make none.
- A server that takes no writes gives `Unavailable` for as long as it does, though a person made it read-only for good.
- A `world.transaction` that the database failed, and beside which a restart was asked for, may fail with `Unavailable`, as
  a transaction of a process that was replaced. Nothing of it is stored, and the next process serves it. The failure of
  the database is then told by no one.

## Alike, and kept apart

Two places that look alike and ask different questions stay two, each for a reason. A pair that differs is a bug only
where the reason does not cover the difference.

- `settled` counts the facts, and a drain asks for one kind of run.
- The four forms of a retry differ in who lives on through a drain.
- A deploy and the waker ask for other facts than `settled`.
- What SQL finds by an index the machine decides again under the lock.
- `send` and `create` tell a defect at different moments.
- `checkWork` refuses a time that `workCodec` refuses too, to name the time in its reason.
- The checks of an integer are each one call of `Number`, with a reason of its own.

## Attacked, and held

The fifth to the twelfth hunts attacked these.

- `check` against the deploy and the `resume` after it, on 36,000 entities of random versions.
- 11,000 orders of runs beside the acts of a rehearsal.
- The rule on loops against the truth, on 8,513 graphs.
- Sessions of a server killed every 15 to 40 ms, beside sends, sweeps, `reindex` and new launches. No message was lost
  or applied twice, and no operation ran twice.
- Histories of the machine with a process that closes, 240,000, against its rules and against the machine before the
  fact `closing`. Seven of eight mutants fell at once, and the eighth once a process closed before it met the entity.
- Launches, `createTables` and `check` at once on a new database, by an owner and by a role with the least grants, 455
  rounds on a server, and 35 rounds of five processes on one file of SQLite.
- Queries by random criteria against a model, 83,650 on both databases.
- Planned stops in a row beside callers that never pause: no job was lost, applied twice or given `unknown`.
- Orders of repeating timers beside runs and `advance`, 17,684, with small pages.
- Orders of callers that give up, 100,000 on SQLite, with commits given as failed and closings with and without a drain,
  and the same load on a server whose sessions were killed.
- Transactions of five callers against a model, nested up to three deep, beside plain calls: 670 runs, with a pool
  of four and of one, deadlocks, sessions killed, closings and newer launches.
- Drawn worlds with creations and readings within transactions, 8,184 on a rehearsal and the runtime, and 29,807 orders
  of their fibers. Random programs of five states whose sends were made alone and then within transactions, 5,000.
- Random transactions against a model with `afterCommit`, calls given up, `reindex` and a screen that follows each entity:
  some 340 runs of 60 tasks on pools of 1 to 8, with sessions killed, planned stops and newer launches.
- Cuts of a transaction at each of its yields, 6,000 on the runtime and 5,100 in a rehearsal.
- Drawn worlds with transactions within that are kept, undone or two deep, 14,540 on a rehearsal and the runtime, and
  40,230 orders of them.
- Scenarios of five acts of a rehearsal at once, 60,000 in drawn orders, half with acts given up. The ninth hunt drew
  87,000 more, with transactions that never end, timers beside `advance` and callbacks that restart the world.
- A caller that provides `BeginTransaction`, around every call and within one, 18 cases on each host.
- Random bodies of `runtime.transaction` with rows, savepoints of the client, readings and calls given up, 7,500 runs on
  both databases, on pools of 1 to 8.
- What a new version reads of stored work against a model of the design's table, 72,000 scenarios of drawn schemas, and
  8,000 of reasons and projections.
- An older process against 66 migrations, one for each table and each column that a release may rename, by 20 acts, on both
  databases, and under load while two `createTables` migrate at once, 795 rounds. A migration cut at some 940 points.
- Mixes of 30 tasks around a closing, a newer launch or a migration, 2,331 runs, on pools of 1 to 8.
- Who tells what fell in a rehearsal, 40,000 scenarios with 100,455 falls. What a runner is answered by a handle, 5,000
  programs on the runtime and on a rehearsal.
- The idempotency key across launches, deploys, suspensions and both hosts, 6,300 histories, and with odd texts in every
  part of it on the three databases.
- Random worlds of the machine with every delivery, and a runner that a deploy turns droppable, 25,500, against a model of
  the tables. Eight of nine mutants fell. The ninth, `take` that forgets no run it dropped, falls to `src/machine.test.ts`.
- Programs written with the names of the three entries alone, one of 60 states among them, against the types. All the
  examples with `declaration: true`, read by a second project.
- Each way in which a suspension ends, or its signal is lost: senders beside receivers that suspend, with commits given as
  failed, calls cut up to 200 yields after their start, and sessions killed, 12,000 seeds on SQLite and 2,500 on a server.
  The same with four processes in a row, 3,600. A signal taken out failed 1 of 549 alone, so that search is weak on it.
  The twelfth hunt drew 21,000 more, with pages of two entities, and cut a send 4,000 times beside a resumption or a late
  deploy.
- Statements that fail at random. On the runtime, 9,400 worlds with 230,000 failures: each was logged or given to a caller,
  no work was lost, and every timer fired. One mutant of the waker lived: an owed step that does not wake it. In a
  rehearsal, 29,600 scenarios against the same with no failure, and 31,600 for who tells each failure. Once bugs 258 and
  259 were fixed, 13,050 and 26,085 more, and 31,635 for a timer that fires late, among many entities and beside versions
  that move timers.
- Droppable runs changed and dropped at random, 3,378 seeds.
- A send that suspends cut at each of its yields, a run dropped at each of 60 turns after its start, entities held on a
  server while a deploy restarts them, and a tracer that throws at each of its calls.
- Launches under random roles and paths against what the server answers, 500 cases, and given up at 160 moments of their
  wait. Launches, sessions that hold the lock, `createTables` and callers at once, 611 launches and 76,778 messages, and
  788 launches behind a pooler that gives each transaction another session. The twelfth hunt drew 2,800 more worlds of
  roles and paths, and 70 launches of a role with random limits beside a session that held an entity.
- A failover from a primary of PostgreSQL 18 to a standby that took no writes for 3 s, four times under load: some 3,100
  messages were applied once each, and no operation ran twice under one key.
- A rehearsal against the one of `3f348b1`, 6,400 random scenarios with restarts, crashes, transactions and a database that
  fails. Runs cut whose sends suspend, fail or both, 3,960. A deferred constraint that fails as `world.transaction` commits.
- An older process after each of 34 renames of a migration, by 13 acts, 442 cases on each database.
- `encode` against a model, 300,000 values with `undefined` in every place. The same after bug 257, by 360,000 random
  schemas that rename fields, are classes, lie in an envelope, and write `undefined` or `null` of their own. The twelfth
  hunt drew 160,000 values more. Programs with fields that are `undefined` against the same with them left out, 60,000
  pairs on the machine and 1,500 pairs of versions on the runtime.

Never run: PostgreSQL 16, and 17 but by the CI, SQLite 3.46.1 beside the whole library, and PgBouncer itself.
