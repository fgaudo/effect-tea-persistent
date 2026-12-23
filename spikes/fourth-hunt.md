# The proposal for bugs 189 to 202, under review

This file is where the proposal is worked on, until a review finds no fault in it. The proposal has three parts, which
change together:

- the plan, under Next of the [roadmap](../docs/roadmap.md);
- the prototype, [`fourth-hunt.patch`](fourth-hunt.patch);
- this file: the rounds of review, the designs tried and dropped, the measures, and what nobody checked.

Nothing of `src/` changes before the owner says that the plan is settled. The steps then read their sections here, and
the last of steps 73 to 76 and 80 removes this file and the patch.

## Where the proposal stands

- Two rounds are done, on 2026-12-23, and each found faults. What the second found is mended, and **no review has read
  the proposal since**. So the next act is a third review of it as it stands.
- Bugs 189 to 202 are open, each with its `test.failing`.
- The issue of [`upstream.md`](../docs/upstream.md) is apart from the rounds, and waits for the owner's approval. No
  session posts it.

## How a round goes

The session that runs the round is an Opus at `xhigh`. It writes in the folder of its scratchpad and in the three parts of
the proposal alone.

1. **Read** the plan, this file, `AGENTS.md`, and what the owner wants changed. A change the owner asks for comes before
   the review.
2. **Make two copies.** One holds the prototype, and one is `main`:

   ```bash
   git clone -q --local . "$SCRATCH/proto" && git clone -q --local . "$SCRATCH/main"
   for copy in proto main; do ln -s "$PWD/node_modules" "$SCRATCH/$copy/node_modules"; done
   (cd "$SCRATCH/proto" && git apply spikes/fourth-hunt.patch)
   ```

3. **Give the proposal to a new agent**, with the brief below. It gets neither the conversation nor the reports before
   it. The owner names its model and effort. The first two were an Opus at `xhigh` and an Opus at `high`, and the owner's
   table names Fable 5.2 at `high` for the review of a hard design.
4. **Run each of its tests again**, on both copies, before believing it. A test that fails on both is the reviewer's own
   mistake, as one was in the first round. A finding that was only read is read again in the code.
5. **Mend the plan and the prototype.** A fault that a test shows leaves that test in the patch, as
   `src/runtime.regressions.<subject>.test.ts`. A design that falls is written in its section here, with its reason.
6. **Check the prototype whole**: the suite in groups at once, the examples, `bun run test:worlds` and
   `bun run test:orders`. What fails is the list of `How to use the prototype`, and nothing else.
7. **Write the round** in the table below, and the patch anew:

   ```bash
   (cd "$SCRATCH/proto" && git add -N src && git diff -- src) > spikes/fourth-hunt.patch
   ```

8. **Commit** the three parts, with `bun run links` and `bun test src/form.test.ts` passing. Tell the owner what the
   review found, and whether it was more than details.

**The proposal is settled** when a review finds nothing that changes the plan or the prototype. A remark of taste changes
nothing. A round that mended anything is followed by another, since both rounds so far found faults in what was mended.

### The brief of the reviewer

The words in angle brackets are filled in.

> You review a proposal before any of it is built. Look for violated constraints, missing cases and wrong premises, each
> with a concrete failure scenario. You did not write it. What it says was tested or reviewed is a claim, not a result.
> Do not praise it, and do not summarize it back.
>
> The project is `<repository>`, a TypeScript library on Effect for long-lived entities stored in SQLite or PostgreSQL.
> Read `AGENTS.md` first, for the values in their order, the rules and the budgets. Then read `docs/bugs.md`, the section
> Next of `docs/roadmap.md`, which is the plan under review, and `docs/design.md`, the specification. Then read the code:
> `src/process.ts`, `src/rehearse.ts`, `src/machine.ts`, `src/runtime.ts`, `src/testing.ts`, `src/program.ts`,
> `src/storage.ts` and `src/storage/`. The prototype is `spikes/fourth-hunt.patch`, applied in `<proto>`. `<main>` is the
> code of today. **Do not open `spikes/fourth-hunt.md` before your findings are written.** Then read it, and take out
> what it answers.
>
> Copy `<proto>` and `<main>` to folders of your own, and work there. Their `node_modules` is a link to the project's, so
> never write through it. Change no file of the project, commit nothing, and post nothing.
>
> Judge: (1) what is right on `main` and wrong with the prototype, by tests you write and run on both; (2) each remedy, and
> whether a simpler one closes the same bug; (3) the classes of the table: a bug in the wrong one, a class that is only a
> label, and one more place where its cause still stands and that the last column does not name; (4) what is written twice
> in `src/`, and a join that would be wrong; (5) the plan as a document: whether a session that knows the repository alone
> could do each step, the order, the model and effort, and any sentence that is false or that `docs/design.md` denies.
>
> Keep each command under a minute, with files of tests in groups at once. `src/runtime.interruption.test.ts` takes 80 s
> and `src/runtime.worlds.test.ts` 45 s, on `main` too. Say what you could not check.
>
> Report at most 12 findings, by severity. For each: the step and the claim it breaks, the order of events and the wrong
> outcome, whether you ran it on both copies, with the file and its output, or only read it, and the smallest change that
> answers it. Leave out what is only taste. Then say what you attacked and could not break, and whether the proposal
> stands as it is.

### The rounds so far

| Round | Reviewer | What it found | What became of it |
| ----- | -------- | ------------- | ----------------- |
| 1, 2026-12-23 | Opus 5.6 · xhigh | `settled` ends while a chain of work goes on. The rule on timers fails correct programs, and the one on operations fires on an `unknown` and past the next `Delivered`. A restart gives `Unavailable` to a reading. A closing within a transaction stops halfway. The type does not close bug 198. A fiber left behind sends no more. The test on private errors cannot hold for `shownOf`. The hook stands before the act. Loops that a rehearsal misses | All mended, or said in the plan. The deletion of the waits went to the sweep alone, for a deadlock that was only read |
| 2, 2026-12-23 | Opus 5.6 · high | The rule on timers fails four more programs: a bigint, a `Map`, an `unknown` kept by a suspension, and two products that touch one index. A queue is refused without a word. Step 75 hid a change of the design. Two tests that must change were not named. 191 was in the wrong class. Step 73 held two pieces of work | All mended. The queue is refused by choice. The replies and answers left to the sweep are an open question. Step 80 was cut out of 73 |

### Where to look next

- **The rule of step 73 fell in both rounds**, on ten programs. It is the weakest part. The next round may ask whether a
  simpler rule, or one of the two leads of its section, is worth more than a third patch of it.
- **What was only read**: that a drain needs no count, that no path needs a phase which `halt` refuses, and the lock order
  of `migrate` on a server.
- **What was never run**: the prototype on Effect 4.2.2, `bun run mutations` on it, and every pool of PostgreSQL.
- **What has no prototype**: the joins of step 79, the sentences of `docs/design.md`, and the spikes that steps name.

### Attacked, and held so far

`migrate` by three clients of one SQLite file at once, and by a role that only reads and writes rows. The sweep of 600
waits on both dialects, and beside 100 senders. A run on its own fiber within an uninterruptible region, with a restart,
with no reply, and with a child that never ends. The types of a projection with brands, optional keys, defaults, records,
recursive and generic schemas. A query by `NaN` or `Infinity`. The joins that step 79 lists, by reading.

## How to use the prototype

`git apply spikes/fourth-hunt.patch` applies it at the commit that last changed it. It holds steps 73 to 76 and 80
together. Once the plan is settled, a step takes its own functions out of it. The patch lacks the mutations, the
documents, and the new tests that the steps name. On a clean clone these fail,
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
