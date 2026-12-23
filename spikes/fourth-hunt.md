# What lies behind steps 73 to 76, 78, 80 and 82

The steps are under Next of the [roadmap](../docs/roadmap.md), and fix bugs 189 to 202. This file holds what a step does
not say: the designs dropped, what was chosen, the measures, and what nobody checked. A step reads the lines of its
number, and its section.

Five rounds of review read the plan and its prototype on 2026-12-23. The last found no grave fault, and the owner then
let the steps begin. Git keeps the table of the rounds and the brief of the reviewer, in this file at `ccde438`.

## The patches

A step has a patch of its own in [`fourth-hunt/`](fourth-hunt), named by its number. Each applies on the one before, in
the order 82, 74, 80, 73, 75, 76, which is the order of the roadmap:

```bash
git apply spikes/fourth-hunt/82.patch
```

The fifth round ran `bun run typecheck` and the suite at each patch of the series, on SQLite and PGlite and on a server. A
patch may no longer apply once a step before it was built otherwise. Its hunks are then taken by hand.

**What a patch lacks**, and its step adds:

- the sentences of `docs/design.md`, of the guide and of `AGENTS.md`;
- the spikes that the step names, and the mutations of its new rules. The patches hold the five mutations whose text they
  move;
- the tests that the step names and the table below does not;
- a home for its tests, which move to the file of what they hold.

**What fails with a patch applied**, and nothing else does:

- The `test.failing` of each bug that the step fixes, since it passes. The fix makes it a `test`.
- With 80, `every fork of src runs with the context of a deploy` of `src/form.test.ts`. The step marks the fork of a run.
- With 75, `a launch on a database that holds a table named as one of the runtime's dies` of `src/storage.test.ts`. It
  expects the empty `effecttea_migrations` that bug 202 leaves, and the step takes that out.
- With 76, `bun run typecheck` at four places. Two are the test of bug 198 and one is that of bug 197, which must no
  longer compile. The fourth is the case `dropped` of `src/testing.test.ts`, which the step takes out.

`src/runtime.interruption.test.ts` takes 80 s and `src/runtime.worlds.test.ts` 45 s, on `main` too. On a loaded host tests
pass their time and fail, and `a run that ends once the scope has closed is told in no log` fails now and then, on `main`
too. A search of worlds on such a host says that a process hangs. So look at the load before the failure.

The new files of tests, by patch:

| File of the patch | What it holds | Step |
| ----------------- | ------------- | ---- |
| `src/runtime.busy.test.ts` | A drain beside ten callers that never pause. It fails on `main` | 74 |
| `src/runtime.regressions.settled.test.ts` | A chain of work beside a slow act, which `settled` must wait for | 74 |
| `src/runtime.regressions.close.test.ts` | A scope closed within a transaction of the client | 74 |
| `src/runtime.regressions.orders.test.ts` | A restart interrupts a reading that waits, in 3,000 orders of the fibers | 80 |
| `src/runtime.regressions.restart.test.ts` | The same beside a run that sends, and a fiber that a runner leaves behind | 80 |
| `src/runtime.regressions.rehearse.test.ts` | Six correct programs that an early rule failed, and three of them on the runtime. A timer that a crash sends back, and one that fires 1,200 times | 73 |
| `src/runtime.regressions.rule.test.ts` | Four more, which the second review found | 73 |
| `src/runtime.regressions.chosen.test.ts` | The queue and the payment that the rule refuses by choice, a loop that it misses, and a chain that it ends | 73 |
| `src/runtime.regressions.timers.test.ts` | Bug 189 where the time moves, and where a message is rejected. Two timers that arm each other for ever, and two that end. 1,001 timers armed for one time, and one armed once an hour for 1,001 hours | 73 |
| `src/runtime.regressions.merged.test.ts` | A message that starts an operation again, in the transaction that steps its end | 73 |
| `src/runtime.regressions.ended.test.ts` | A send of a fiber left behind, once the rehearsal has ended. It fails on `main` | 80 |
| `src/runtime.regressions.left.test.ts` | A send that a runner's fiber left, at the end, at a restart and at a deploy. It fails on `main` | 80 |
| `src/runtime.regressions.sweep.test.ts` | A sweep over the wait of a `sendFrom`. It fails on `main`, which sweeps no wait | 75 |
| `src/runtime.regressions.migrate.test.ts` | A launch by a role that may make no table, which fails on `main`, whose error names no remedy. The reason of a server that refuses the table | 75 |
| `src/runtime.regressions.launches.test.ts` | Launches at once, on a server alone. Two of its tests fail on `main` | 75 |
| `src/storage/regressions.begin.test.ts` | A write where the caller's transactions begin by `BEGIN`. It fails on `main` | 75 |
| `src/runtime.regressions.projection.test.ts` | Two projections that a type cannot refuse, and a class that it does. It fails on `main` | 76 |
| `src/runtime.regressions.checks.test.ts` | What `keyOf` throws. It fails on `main` | 76 |

The patches also change tests that are on `main`: those of step 82, and for step 73 three of `src/rehearse.test.ts` that
hold the words or the choice of the older rule on timers. Step 80 adds a line to the list in `src/form.test.ts` of what a
rehearsal takes from the process.

## What was tried and dropped

A design of this list is not tried again without a new fact. A step reads the lines of its number before it builds. The
last column names the round by whose end the design was dropped. Where it says `1 or 2`, git does not tell them apart.

| Step | What was tried | Why it fell | How it is known | Round |
| ---- | -------------- | ----------- | --------------- | ----- |
| 73 | The state read from the storage before and after a resumption | It is a third copy of one check, and each way in would need another | Read | 1 or 2 |
| 73 | A search of a step's outputs for the operation started again, up to the next `Delivered` | An inbound message has no `Delivered`. An end and then a message, stepped by one transaction, looked like a loop | `src/runtime.regressions.merged.test.ts` | 3 |
| 73 | The same search, up to the first output of any other event | It held in 4,000 orders. The machine knows the answer, and needs no search | Run | 3 |
| 73 | A flag of the machine that says whether the work came back the same | It encodes two works at each message of the entity's own, in the runtime too, for a test alone | Read | 3 |
| 73 | A rule on timers that reads the due time of each key's last firing, and forgets it as the time moves | Bug 189 passed once the time moved. The rule guessed a loop from what fired, and each correct program found gave it one more case | `src/runtime.regressions.timers.test.ts` | 4 |
| 73 | The same rule, which keeps the states as the time moves | It closes the first fault, and is a fourth mend of one guess. It still refuses two timers due at one time | The same file | 4 |
| 73 | A bound on what fires at one time, counted anew as the time moves | It refuses a timer that catches up on 1,000 periods at one time. The count now begins anew at a later due time | Read | 4 |
| 73 | A bound on what fires, each due no later than one before | It refuses 1,001 timers armed for one time, which each fire once. The bound now counts what is armed, since a chain without end arms a timer at each turn | `src/runtime.regressions.timers.test.ts` | 5 |
| 73 | The key beside the state that a timer fired in | A state gives the order of its timers, so the same one fires first | Read | 4 |
| 74 | One form for `settled` and the drain: two looks, and no count of the facts | `settled` ended while a chain of work went on | `src/runtime.regressions.settled.test.ts` | 1 |
| 74 | A drain that waits by `until` | `until` refuses a transaction of the client. A scope closed within one died before `halt`, and the operations ran on for ever | `src/runtime.regressions.close.test.ts` | 1 |
| 74 | A drain that waits for each owner in turn | It counts the steps that began later. Ten callers held it for over 2 s | `src/runtime.busy.test.ts` | 1 or 2 |
| 74 | A drain that reads the phase, to end by it in a process that stopped | `halt` forgets the runs already. A process replaced could then keep its runs, or act on a commit, with no test failing | `bun run mutations` | 3 |
| 74 | The test of bug 199 cut down to the time of the closing | The test of `main` passes whole | Run | 3 |
| 75 | A `DROP TABLE` after a launch that died, for 202 | A launch beside it may have recorded its migrations and not committed them. The drop waits for that commit, and takes the table | Read | 1 or 2 |
| 75 | The table of `Migrator` named with its schema, for 202 | `Migrator` splits a name at its dots, and a schema may hold one | Read | 1 or 2 |
| 75 | `Migrator` in our transaction, with no savepoint around what it writes | It looks for its table again once the server refused to make it, in a transaction that has failed, and the refusal is lost | `src/runtime.regressions.migrate.test.ts` | 3 |
| 75 | A look at the role before `Migrator` runs in our transaction | It covers one refusal of several. Where a type held the name, or the role was read-only, the server's reason was still lost | `src/runtime.regressions.migrate.test.ts` | 5 |
| 75 | A deletion of the waits by the step that ends the run, for 201 | It needs an index by the sender, costs each operation a statement, and may lock two rows in the order opposite to a resumption's | Read | 1 |
| 75 | The waits as rows of `effecttea_answers`, for 201 | It takes out a table, but the listing then needs an index of its own and the name of the request apart from its JSON | Read | 1 or 2 |
| 75 | A sweep that reads a wait by the schema of the listing | That schema refuses the incarnation of a `sendFrom`, which is below 1 | `src/runtime.regressions.sweep.test.ts` | 3 |
| 76 | The check of a message inside the machine's step, for 195 | A message that does not encode was answered `NotFound` or `Suspended`, by what the entity held | The test `flags that do not encode are the caller's defect, at an entity that exists too` | 1 or 2 |
| 76 | `shownOf` that gives out the program's defect, as the other three, for 196 | `reindex` and `check` tell a program's death by the private error. Seven of their tests fail | Run | 1 or 2 |
| 76 | `Projection extends Shown` alone, for 198 | A `Schema.Class` compiled, which `main` refuses. `read` gave an instance with its getters, and the outbox its JSON | `src/runtime.regressions.projection.test.ts` | 3 |
| 78 | The words `already ended` read in the message of an error, for 200 | SQLite gives the same words after a full disk, which does not pass | `spikes/sqlite-full-volume.test.ts` | 1 or 2 |
| 80 | A restart that makes the next process before it halts the older one | A late send met the gate, and a reading that waits was given `Unavailable`, in 519 of 3,000 orders | `src/runtime.regressions.orders.test.ts` | 1 |
| 80 | A `readAfter` that takes the lock of the acts to choose its process | A reading asked during a restart is interrupted without it, as one asked just before. With it, one order in 3,000 waited for ever on Effect 4.2.2, perhaps by the fault of the test that the fifth round found | The same test, on 4.2.2 | 3 |
| 80 | A test of the orders whose reading waits before the restart is asked | It passed on both versions, and hid that the lock did nothing | Run | 3 |
| 80 | A test of the orders that restarts once | In one order of 3,000, with the patches 82, 74 and 80 alone, the reading begins once the restart is over. It then waits for ever on the new process, as it should. `main` has one such order in 24,000. A second restart ends it | Run | 5 |
| 80 | A send of a world that waits by `Effect.never` | A fiber that a runner left waited past a restart, a deploy of its receiver and the end | `src/runtime.regressions.left.test.ts` | 4 |
| 80 | The signal raced with the host's wait inside the process, for both hosts | A run that a world cuts must be interrupted in its wait, and a send of a finalizer in the runtime must not | Read | 4 |
| 80 | A fiber raced beside the runner only to hear of the interruption | It rests on the order in which `raceFirst` interrupts its fibers | Read | 1 or 2 |
| 80 | A runner forked with no `startImmediately` | A restart always came first, and `of an at-most-once operation does not call its runner once unknown was told` held nothing | Run | 1 or 2 |
| 82 | A test that waits once by `quietBeside(1)` for a step to reach its commit | A step holds its connection from its beginning, so the wait may end before the commit. The test waits again until it does | Read | 4 |
| 82 | A second launch, for the test of a reply that is left to the sweep | The newer launch refuses the older process, whose step never comes. A fiber that a runner left overlaps the two steps in one process | Run | 4 |

## Chosen so, and no fault

- A queue that a timer empties is refused in a rehearsal, for step 73, and so is a long poll. The section of the step says
  why.
- A payment or a poll whose timer never moves is refused, whatever time passes: it is the program of bug 189. It is
  refused too where its next answer would end it, or where `update` gives up by `meta.at`. An `answer` that returns the
  same operation is refused alike.
- An entity that arms 1,000 timers due no later than one that fired is refused, though it might end. They take about a
  second, so the test hears of it within its own time.
- A send that a runner's fiber left, and that has no reply, fails no act of the test, since its run has ended.
- A reading of SQLite begins as its client does. `BEGIN IMMEDIATE` would fail on a client that only reads.
- The address of a `sendFrom` is checked by nothing. A program sees it in `meta.from`, and no behaviour is left undefined.
- The drain of a stopped process waits for the steps under way. The option `drain` bounds the wait.
- An `answer` given up may still be delivered. Its end is a fact of the process once it is recorded, and the next step of
  the entity steps it, on `main` too, as in the runtime.

## Leads that nobody tried

- **For the queue of step 73.** The functions of a program are pure, so a world could step an operation's end again at a
  later time, and see whether the timer's due time moves. That would tell the queue from bug 189.
- **For the operations of step 73.** The rule on states could take the ends of operations too, and catch two operations
  that take turns. It would also refuse a program whose next answer differs.
- **For step 73.** `stepped` could be given the outputs event by event, as `owned` cuts them already.
- **For step 74.** A drain could end before the steps under way have acted, where the process has stopped.

## Attacked, and held

- **Rounds 1 and 2.** `migrate` by three clients of one SQLite file at once, and by a role that only reads and writes rows.
  The sweep of 600 waits on both dialects, and beside 100 senders. A run on its own fiber within an uninterruptible region,
  with a restart, with no reply, and with a child that never ends. The types of a projection with brands, optional keys,
  defaults, records, recursive and generic schemas. A query by `NaN` or `Infinity`. The joins that step 79 lists, by
  reading.
- **Round 3, run.** The wait for every owner at once, beside 100,000 readings that wait. A launch by a role that only reads
  and writes rows. The forms of a projection again, under the bound `Shown & Json`. Each of 20 new lines taken out. The 208
  mutations. The suite on Effect 4.2.2.
- **Round 3, read.** A chain of at-most-once runs across entities always has one held. No path of `halt` needs a phase that
  it refuses. The order of a restart beside a late step, a send of a run and a restart from a runner. The half of the
  rule on timers: no correct program was found that it refuses and `main` passes.
- **Round 4, run.** On a server of PostgreSQL 18.7: the suite on Effect 4.2.1 and 4.2.2, ten launches at once on pools of
  one connection and of four, launches in two schemas, under `SERIALIZABLE`, and by a role that only reads and writes
  rows. A step that outlasts the drain. 15 closings beside steps that store at-most-once operations. 20,000 readings that
  wait beside a drain. `expire` beside 200 senders that never pause. A run in a region that no interruption reaches, with
  a reply, with none, and with a restart. Each line of the new rule on timers, taken out.
- **Round 4, read.** The classes of the table, and the joins of step 79.
- **Round 5, run.** The three files of step 82 alone on `main`, and each rule they hold, taken out. Runs that a timeout, a
  restart, a crash or a region with no interruption cuts, and a runner that restarts the world. A sweep of 3,000 waits
  behind 20,000 live ones. Fifteen forms of a projection's schema. 963 worlds and 5,014 orders.
- **Round 5, read.** A drain beside steps that store an at-most-once operation as it ends. The joins of step 79.

## A server of PostgreSQL

PGlite has one session, so what two sessions do to each other shows on a server alone. A server needs no rights on the
machine: the packages of PostgreSQL unpacked in a folder, `initdb`, and `pg_ctl` with a port of `127.0.0.1` and
`fsync=off`. `POSTGRES_URL` then names it, as `CONTRIBUTING.md` says. The files run in groups at once, each group on a
cluster of its own, since a test reads the locks of the whole server. Four groups take about 70 s.

## Step 82: the job of PostgreSQL

- **The job.** `postgres` of `ci.yml` failed on the push of 2026-12-22 at 18:25 UTC, and each run since was cancelled at
  15 minutes. The commits say that the job is owed at the push, and none says that a session read it after.
- **Four tests of `src/postgres.test.ts`** deploy `ranked`, whose index parses the projection as JSON since `353d34a`. A
  new entity projects `start`, which is no JSON, so each creation dies. The patch begins at `null`.
- **One test of `src/runtime.test.ts`** never ends, since `8b17b9a`: `a send given up while it waits for the step before it
  ends at once`. It waits by `Effect.yieldNow`, which `quietly` runs in a microtask, so the network has no turn.
- **Two tests of `src/runtime.pool.test.ts`** wait for a step that waits for a lock of the database. Two steps of one
  entity wait for its owner in the process since `8b17b9a`, and no lock shows it.
- **Four more** overlap the step of a receiver and that of the asker, by a second runtime. Since `0639f67` the second
  launch refuses the first, so the steps never meet. In one process they still meet, by a fiber that a runner left.
- **The time.** The files of the job take some 4 minutes here, one after the other, and the CI has slower machines.

## Step 78: Effect 4.2.2

- `isTransaction` of `@effect/sql-pg` gave false for a dead session, and `SqlClient` then failed the statement with an
  `UnknownError` whose cause is undefined. [#11994](https://github.com/Effect-TS/effect/pull/11994) lets the driver give
  the error that ended the session.
- The packages `effect`, `sql-pg`, `sql-pglite` and `sql-sqlite-bun` of 4.2.2 were put in a copy of `node_modules`, with
  the other three at 4.2.1. The test of bug 200 passed with no change of ours, on PGlite and on a server. So did the
  suite on a server and the spikes, on the last form of the prototype.
- All six packages have 4.2.2 on npm. It also mends two faults of a pool: a connection lost for ever by an interruption,
  and reservations that wait.
- The set `passing` of `src/storage/tables.ts` stays. 4.2.2 classifies `57P01`, `57P02`, `57P03`, `57P05`, `25P03`,
  `25P04`, `53200` and `53300` as before, as an `UnknownError`.

## Step 74: the drain and the phases

- **Why `settled` and the drain part.** The first prototype gave both one form: look, wait for the owners, look again,
  with no count of the facts. `settled` then ended early. Its question reads three places at different moments: the runs,
  the timers and the steps owed. A run of `a` ends and arms a timer. That timer commits a second operation, and has not
  acted yet. Neither look sees anything. The count from the first look until the owners have acted is what tells.
- **Why the drain needs no count.** It asks for one thing, an at-most-once run in memory. A chain of such runs always has
  one held, by reading and not by a test.
- **Why the owners are waited for at once.** With ten entities, ten operations that never pause and ten callers, a drain
  on PGlite took 2.3, 3.5 and 4.6 s in turn, and 0.22, 0.20 and 0.32 s at once. Twenty callers did not end three drains
  in 28 s in turn, and took under 0.5 s for each at once. `main` takes the whole `drain`, which is bug 192 itself.
- **The drain of a stopped process waits for the steps under way**, whose commits it acts on nothing of. Beside a commit
  held for 420 ms it lasted 429 ms. To end sooner it would read the phase again, and `drain` bounds it. So the test of
  bug 199 passes as `main` has it. The second round had changed it for nothing.

## Step 80: a world launches and cuts its runs

- **The wait of a send with no reply** ends by the signals that the runtime's wait has: a stop, a deploy and a
  resumption. A world gives it no retry, since its run fails there. It matters for a fiber that a runner left, whose run
  has ended: the fiber is answered once its receiver is deployed, and is interrupted once the process stops.
- **The order in `restart`.** The older process is halted, then the next is made, which raises the number, then the
  programs are deployed. The other order let a late send of a run meet the gate. The older process became `Replaced`, and
  519 of 3,000 orders gave a waiting reading `Unavailable` in place of an interruption.
- **The end of a rehearsal halts its process**, before its database closes. A detached fiber that a runner left waited for
  ever at its send, where a restart or the closing of a runtime interrupts it.
- **One place cuts a run.** It sets `life.over` and then interrupts the runner's fiber, whether the run has no reply, its
  process died, or the test gave up. It does neither where the runner has ended, since a fiber that a runner left behind
  still sends in the runtime.

## Step 73: the rule on what comes back the same

The rule, as a user is told it: a timer may not fire twice in one state, unless its entity accepted a message between. An
entity may not arm 1,000 timers due no later than one that fired. The step of an operation's own end may not return the
operation.

**Why the state.** A program is pure, and its state alone says when a timer is due. So a state that comes back brings its
timer back, already due, and the round begins again for as long as the operations answer alike. The rules before this one
guessed the same from due times. They needed a case for each correct program found, and fell in four rounds.

**Why a bound beside it.** A state that counts never comes back, and `advance` would never return. The bound counts what
is armed, since many timers may be due at one time, and only a chain without end arms one at each turn. A timer due later
than every one before begins the count anew.

Each part of the rule stands for a program that is judged wrong without it:

| Part | The program |
| ---- | ----------- |
| The state is compared as its schema encodes it | A state with a bigint, on which `JSON.stringify` throws inside the act. A state that counts in a `Map`, which prints as `{}` |
| An accepted message clears, whoever sent it | Two products that touch one index |
| A rejected message clears nothing | Bug 189, beside a message that its entity rejects |
| Time that passes clears nothing | Bug 189, where the test moves the time before the payment ends |
| A restart or a deploy clears | A check at most once, whose `unknown` sends the entity back to its timer |
| A timer armed for later does not count | 1,001 subscriptions that renew at one time, each for an hour later |
| A later due time begins the count anew | A timer armed at the time of another, once an hour for 1,001 hours |
| An `unknown` is no end | An at-most-once operation that is started again after a restart |
| The world remembers an `unknown` past its step | The same, where the first version dies on the `unknown` and a fix resumes it |
| Only the step of the end counts | Two ends that a suspension kept, stepped by one `resume`. An end and then a message that starts the operation again, stepped by one transaction |

- **Refused by choice, as the design must say.** A payment tried again behind a timer whose due time stands, whatever its
  next answer. A queue that a timer empties, with the next take due at `meta.at`, and a long poll built alike.
  The time stands in a rehearsal, so the state comes back. In the runtime the take lasts, and the state is another. The
  test moves the time between two takes, and the defect says so. Bug 189 still fails then, since its due time stands.
- **Missed, as the design must say.** A loop through an operation whose state counts its tries, one through a message, as
  between two entities, and two operations that take turns.
- **The hooks.** `stepped` is called at the end of the act of `change`, once the runs are set. Before `change` a fiber may
  yield, and `watch.started` would name a run that the process does not hold.
- `passed` is a hook of its own, since a round passes an entity over in no committed step.
- The machine tells more for this: `Recorded` marks an `unknown`, and `Delivered` carries the work, the state before, and
  the work of the next state. The world compares the two works, so a step of the runtime pays nothing for it.

## Step 75: the storage

- **202, the lock.** Two launches that make one table at once end with a unique violation on PostgreSQL, which ends the
  transaction. So the advisory lock comes first. Its key is `hashtext('effecttea_migrations')`, since the key of the gate
  is the id of a table that is not made yet.
- **202, the refusal.** `Migrator` looks for its table again once the server refused to make it. In our transaction that
  look fails too, with `current transaction is aborted`, and the server's reason is lost. So each write of `Migrator` is a
  savepoint, by its option `transformWrites`. A refusal to the role is told by naming `createTables`, as the refusal of an
  index is, and any other keeps the server's reason.
- **201, the key of a wait.** `Rows.waiting` asks for an incarnation of at least 0, and a `sendFrom` draws one below. A
  listing joins the keys first and never reads such a row, but the sweep does. So the sweep has a schema of the key.
- **The beginning of a write.** `BeginTransaction` is a reference of the caller's context, so an application that sets it
  to `BEGIN` made the runtime's writes on SQLite begin with no lock. On PostgreSQL each already said its own.
- **193.** 67 numbers of 300,000 with six decimals are misread by SQLite 3.46.1, and none is where both sides go through
  `json_extract`. 3.53.4 and 3.54.1 read `109.336036` right. An index that 3.46.1 wrote and 3.54.1 reads misses the row,
  corrupts nothing, and is mended by the next write of the row or by `REINDEX`.

## Step 76: the checks of a program

- `offered` encodes each time, and does not keep what it encoded. A message changed after a send is then still refused,
  as on `main`, though the design says that no message is mutated.
- **198.** The type refuses `Schema.NumberFromString`. It lets through a union of it with a number, and
  `Schema.StringFromBase64`. The check in `shownOf` costs 34 ms against 29 ms on a projection of 5,000 rows. Brands,
  optional keys, defaults, records, recursive and generic schemas compile and run as on `main`.

## What was checked, and what was not

- On the last form of the prototype: the suite, the examples, 963 drawn worlds, 5,014 orders of the fibers and the 208
  mutations, with no fault but those above. The fourth round took out 13 lines of the rule on timers and of the wait of a
  world, in turn, and the fifth the six it wrote or moved. A test failed for each.
- One search of orders said that a process hangs, while the mutations and the spikes ran beside it. From the same seed, in
  as many processes, 5,172 worlds showed nothing, and neither did the world it printed, in 40 orders.
- On a server of PostgreSQL: the same suite, on Effect 4.2.1, at each patch. The form before the fifth round ran on 4.2.2
  too. On `main`, with the tests of step 82 mended, every test passes but the one on a log that fails now and then.
- Never run: SQLite 3.46.1 beside the whole library, PostgreSQL 17, which the CI has, and `@effect/platform-bun`,
  `@effect/platform-node-shared` and `@effect/sql-sqlite-node` at 4.2.2.
- Read, and not tested: no path needs a phase that `halt` now refuses, a drain needs no count, and a state gives the order
  of its timers, so that the rule on timers needs no key beside it.
- Not built: the joins of step 79, and what a patch lacks, as The patches says.
