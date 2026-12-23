# What lies behind steps 73 to 80

The [roadmap](../docs/roadmap.md) says what each step does. This file holds what the sessions of 2026-12-23 found on the
way and the roadmap has no room for: how to use the prototype, what was tried and dropped, the measures, and what nobody
checked. A session that takes one of the steps reads its section here. The step that removes
[`fourth-hunt.patch`](fourth-hunt.patch) removes this file too.

## Where the work stands

- Nothing of `src/` has changed. Bugs 189 to 202 are open, each with its `test.failing`.
- The plan is reviewed twice, by an Opus at `xhigh` and by another at `high`. What they found is in the plan, in the
  patch and here.
- The next step is 78. Then come 74, 80 and 73, in that order, since they change the same functions. 75 and 76 depend on
  nothing. 79 and 77 come last.
- The owner is having the two issues of [`upstream.md`](../docs/upstream.md) analysed. No session posts them.

## How to use the prototype

`git apply spikes/fourth-hunt.patch` applies it at the commit that last changed it. It holds steps 73 to 76 and 80
together. A step takes its own functions out of it, and reads the rest as what comes later. On a clean clone these fail,
and nothing else does:

- The tests of bugs 189 to 196, 199, 201 and 202, as `test.failing` that pass.
- `bun run typecheck`, at four places. Two are the test of bug 198 and one is that of bug 197, which must no longer
  compile. The fourth is the case `dropped` of `src/testing.test.ts`, which step 76 takes out.
- `every fork of src runs with the context of a deploy` of `src/form.test.ts`. Step 80 marks the fork of a run.
- `every mutation finds its text once in its file` of `src/form.test.ts`. Each step mends its mutations.
- `a launch on a database that holds a table named as one of the runtime's dies` of `src/storage.test.ts`. It expects the
  empty `effecttea_migrations` that bug 202 leaves, and step 75 takes that out.

Bug 200 stays open with the patch, since it is Effect's. `src/runtime.interruption.test.ts` takes 80 s and
`src/runtime.worlds.test.ts` 45 s, on `main` too. The test `a run that ends once the scope has closed is told in no log`
fails now and then on a loaded host, on `main` too.

| File of the patch | What it holds | Step |
| ----------------- | ------------- | ---- |
| `src/runtime.busy.test.ts` | A drain beside ten callers that never pause. It fails on `main` | 74 |
| `src/runtime.regressions.settled.test.ts` | A chain of work beside a slow act, which `settled` must wait for | 74 |
| `src/runtime.regressions.close.test.ts` | A scope closed within a transaction of the client | 74 |
| `src/runtime.regressions.orders.test.ts` | A restart interrupts a reading that waits, in 3,000 orders of the fibers | 80 |
| `src/runtime.regressions.restart.test.ts` | The same beside a run that sends, and a fiber that a runner leaves behind | 80 |
| `src/runtime.regressions.rehearse.test.ts` | Six correct programs that an early rule failed, and three of them on the runtime | 73 |
| `src/runtime.regressions.rule.test.ts` | Four more, which the second review found | 73 |
| `src/runtime.regressions.chosen.test.ts` | What the rule refuses by choice, and two loops it misses | 73 |
| `src/runtime.regressions.projection.test.ts` | Two projections that a type cannot refuse. It fails on `main` | 76 |

## Step 78: Effect 4.2.2

- `isTransaction` of `@effect/sql-pg` gave false for a dead session, and `SqlClient` then failed the statement with an
  `UnknownError` whose cause is undefined. [#11994](https://github.com/Effect-TS/effect/pull/11994) lets the driver give
  the error that ended the session.
- That change was imitated by hand in a copy of `node_modules`, and the test of bug 200 passed with no change of ours.
  The packages of 4.2.2 themselves were never installed here.
- The set `passing` of `src/storage/tables.ts` stays. 4.2.2 classifies `57P01`, `57P02`, `57P03`, `57P05`, `25P03`,
  `25P04`, `53200` and `53300` as before, as an `UnknownError`.
- Dropped: reading the words `already ended` in the message, as the first sketch did. SQLite gives the same words after a
  full disk, which does not pass.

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
- **Why the drain does not use `until`.** `until` refuses a transaction of the client. A scope closed within one died
  before `halt` and before the scope of the operations closed, and the operations ran on for ever. The closing is no call.
- **The test of bug 199 changed.** Its reading waited while the drain did. The drain of a replaced process now ends at
  once, so the reading meets a closed process and is interrupted. The test holds the time of the closing alone.

## Step 80: a world launches and cuts its runs

- **The order in `restart`.** The older process is halted, then the next is made, which raises the number, then the
  programs are deployed. The other order let a late send of a run meet the gate. The older process became `Replaced`, and
  519 of 3,000 orders gave a waiting reading `Unavailable` in place of an interruption.
- **`readAfter` takes the lock of the acts to choose its process**, and gives it back before it waits. Otherwise a
  reading asked during a restart meets the older process.
- **One place cuts a run.** It sets `life.over` and then interrupts the runner's fiber, whether the run has no reply, its
  process died, or the test gave up. It does neither where the runner has ended, since a fiber that a runner left behind
  still sends in the runtime.
- The runner is forked with `startImmediately`. Without it a restart always came first in the test `of an at-most-once
  operation does not call its runner once unknown was told`, which then held nothing.
- Dropped: a fiber raced beside the runner only to hear of the interruption, as in the first sketch. It rested on the
  order in which `raceFirst` interrupts its fibers.

## Step 73: the rule on what comes back the same

The rule, as a user is told it: at one time, a timer fires again only if it is due later, or if a message has reached its
entity since. After the end of an operation it may also fire again in a state it has not fired in. An operation may not
come back the same on its own end.

Each part of the rule stands for a correct program that failed without it:

| Part | The program |
| ---- | ----------- |
| The state, after an operation's end | Two reminders due at one time, mailed one after the other. An answer that gives a time already past |
| The state is compared as its schema encodes it | A state with a bigint, on which `JSON.stringify` throws inside the act. A state that counts in a `Map`, which prints as `{}` |
| Any message clears, whoever sent it | Two customers whose operations each send to one batcher. Two products that touch one index |
| A restart or a deploy clears | A new version with a shorter interval, whose timer is due in the past |
| An `unknown` is no end | An at-most-once operation that is started again after a restart |
| The world remembers an `unknown` past its step | The same, where the first version dies on the `unknown` and a fix resumes it |
| The search stops at the next `Delivered` | Two ends that a suspension kept, stepped by one `resume` |

- **Refused by choice.** A queue that a timer empties, with the next take due at `meta.at`. The time stands, so it looks
  like bug 189, whose due time never moves. The test moves the time between two takes, and the defect says so.
- **Missed, as the design must say.** A loop through an operation whose state counts its tries, one through two entities,
  two operations that take turns, and a chain of new parameters. An endless chain makes `advance` never return.
- **Leads not followed.** The functions of a program are pure, so a world could step an operation's end again at a later
  time, and see whether the timer's due time moves. That would tell the queue from bug 189. A bound on the firings of one
  entity at one time would end the endless chain. Neither was tried.
- **The hook.** `stepped` is called at the end of the act of `change`, once the runs are set. Before `change` a fiber may
  yield, and `watch.started` would name a run that the process does not hold.
- The machine tells more for this: `Recorded` marks an `unknown`, and `Delivered` carries the work and the state before.

## Step 75: the storage

- **202, dropped: a `DROP TABLE` after a launch that died.** A launch beside it may have recorded its migrations and not
  committed them. The count of rows then reads 0, the drop waits for that commit, and takes the table with it.
- **202, dropped: the table named with its schema.** `Migrator` splits a name at its dots, and a schema may hold one.
- **202, the lock.** Two launches that make one table at once end with a unique violation on PostgreSQL, which ends the
  transaction. So the advisory lock comes first. Its key is `hashtext('effecttea_migrations')`, since the key of the gate
  is the id of a table that is not made yet.
- **201, dropped: a deletion by the step that ends the run.** It needs an index by the sender, costs each operation a
  statement, and may lock two rows of one run in the order opposite to a resumption's. The sweep took 600 waits on both
  dialects.
- **201, dropped: the waits as rows of `effecttea_answers`** under a tag of their own. It takes out a table, but the
  listing then needs an index of its own and the name of the request apart from its JSON.
- **193.** 67 numbers of 300,000 with six decimals are misread by SQLite 3.46.1, and none is where both sides go through
  `json_extract`. 3.53.4 and 3.54.1 read `109.336036` right. An index that 3.46.1 wrote and 3.54.1 reads misses the row,
  corrupts nothing, and is mended by the next write of the row or by `REINDEX`.

## Step 76: the checks of a program

- **195, dropped: the check inside the machine's step.** It read well beside `start`, which checks the flags there. But a
  message that does not encode was then answered `NotFound` or `Suspended`, by what the entity held. The test `flags that
  do not encode are the caller's defect, at an entity that exists too` holds the other choice.
- `offered` encodes each time, and does not keep what it encoded. A message changed after a send is then still refused,
  as on `main`, though the design says that no message is mutated.
- **196.** With `shownOf` unwrapped too, seven tests of `check` and `storage` fail.
- **198.** The type refuses `Schema.NumberFromString`. It lets through a union of it with a number, and
  `Schema.StringFromBase64`. The check in `shownOf` costs 34 ms against 29 ms on a projection of 5,000 rows. Brands,
  optional keys, defaults, records, recursive and generic schemas compile and run as on `main`.

## What was checked, and what was not

- On the last form of the prototype: the suite, the examples, 688 drawn worlds and 3,684 orders of the fibers, with no
  fault but those above.
- Not checked: a server of PostgreSQL, so two launches at once and every pool. The packages of Effect 4.2.2.
  `bun run mutations`, and the spikes but five. SQLite 3.46.1 beside the whole library.
- Read, and not tested: no path needs a phase that `halt` now refuses.
