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

No ninth hunt follows. Of the runtime itself the hunt found one bug, in a call that nobody makes within a transaction.
The other three have one cause, in some 40 lines of the rehearsal, and lose no data of a user. The review of step 108,
which fixed them, searched those lines. Step 109 fixed the one in `check`. The next hunt follows the next change of
what the runtime does, or comes before the release.

| Class | Before | Eighth hunt | What let the eighth through |
| ----- | ------ | ----------- | --------------------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201, 204, 209, 212, 221, 223, 224, 229 | 235 | The turn of a reading stood in the calls of a handle, and not where a reading opens its savepoint |
| An end is written by each way to end | 194, 199, 207, 213, 222, 228 | 233, 236 | The end of a transaction and the end of its process were two acts, with fibers that ran between |
| A wait is right only beside a quiet process | 192, 203, 206, 208, 218, 219, 220, 226, 227 | 234 | The act that ends the process waited for a turn that a new transaction could take first |
| One value has two readings | 193, 197, 198, 216, 230 | | |
| A failure crosses a border and loses what it says | 196, 200, 211, 214, 217 | | |
| A write lacks a guard that the gate gives | 191, 225, 231 | | |
| One act reads at two moments | 210, 215 | | |
| None | 202, 205 | | |

Several of these bugs are regressions of fixes that joined two things which look alike and ask different questions. So
a step joins only what asks one question.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail. `docs/design.md` and the code
of the runtime are at their budgets, which a step raises where no line there can go without a loss. The next number is
113.

The two trials of 2026-12-25 began from a need. Two applications were invented by agents that did not know the library,
and built by two others from the documents alone: the records and the workshop of six piano technicians, and the plots,
leases and burials of a board of seven cemeteries. Both verdicts were not to adopt the library, though both applications
passed their tests. The builders found one bug: nothing read the sender of `create`, which `init` is given since
2026-12-25. The first reason of both was one: a step committed with no row of the application, and with no
other entity. `runtime.transaction` answers it since 2026-12-25, and [a page of the
guide](guide/rows.md) teaches it. The promises were read against the tests on 2026-12-25.

The fixes of the last two hunts' bugs left four rules for a step that changes a fiber or a guard. The owner asked for
causes mended, for no patch that only closes a finding, and for no change likely to bring new bugs.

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

What goes is sentences on corners that no user builds on, by step 111. Each came with the fix or the analysis of a bug,
from 2026-12-24 to 2026-12-26: the fix wrote in the contract the corner that it met, and the eighth hunt then read one
of them to the letter. So no cut would have made one of the 47 bugs impossible. The cuts narrow what the next hunt reads
as promised.

- **Step 111. Take out of the contract the corners that no user builds on.** (Opus 5.6 · medium) It depends on no step.
  It changes documents, comments and the budget of the design, and nothing that runs. The code of these corners works,
  and its tests hold it, so both stay. A change of it would save few lines and risk a new bug.
  - In `docs/design.md`, under Rows and entities in one transaction, four sentences go:
    - An `effect` within that waits for a call or a reading of a fiber outside it ends only as its caller gives it up.
      The rule that covers it stays: a transaction is bounded by its caller.
    - The end of a transaction waits for a savepoint that a fiber left open for ever. The same rule covers it. That the
      end costs two statements stays.
    - A `check` within a `runtime.transaction`, in the list of the readings and at the end of the rule on a call that is
      undone. A check comes before a deploy, so it has no use there. It is served as any reading, and nobody is told so.
      Bug 235 came from it. A `check` within the client's own transaction, at the caller's level, stays, since it gives
      one snapshot.
    - A `read` is no savepoint, but PostgreSQL refuses the rest. It is a reason and no promise, and `src/door.ts` gives
      it.
  - Under Reading, that `reindex` leaves the entities held for the end, and waits for one after the other, is an order
    that no one needs. It becomes: `reindex` holds back no entity while it waits for one that a step or a
    `runtime.transaction` holds. That a caller rests on a row only once `reindex` has ended stays.
  - Under Databases, which reading undoes what within a transaction that the client opened becomes one sentence, on
    those that are a savepoint there, a `query`, an `inspect`, `suspended` and an entity of `check`: one that dies or is
    given up may undo what another fiber wrote meanwhile, and the transaction goes on. A `read` is none of them.
  - Under Testing:
    - Of what ends the process, all goes from "Its caller is told once the process has ended" on. That the transactions
      asked for before are undone, and end interrupted, stays. The rule on a run stays as it is, and gains: a run that
      the end of its process cuts records no end. A run that its test interrupts may have recorded its end. Bugs 233,
      234 and 236 showed in these corners, and 233 would be a bug still, by that rule.
    - An act interrupted just as it fails has told its suspension, and `Effect.timeout` drops it. The sentence before
      stays: a caller that drops the failure it was given hides the suspension.
    - A fiber left by a runner that ended sends on. The contract says nothing of such a fiber on the runtime either.
  - Under What is left to you, a rule is added, since nothing checks it and a row is lost in silence without it: a body
    that makes a `transaction` within, which may fail alone, writes its rows from one fiber. The doc comment of
    `Runtime.transaction` says it too. The section on rows and entities says it already.
  - The doc comments say the same as the contract: those of `check`, in `src/check.ts`, and of `reindex`, in
    `src/process.ts`, change with it. That of `World` stays, since it says the rule and no corner. So do the comments
    inside the code, which say what the code keeps.
  - The skill `bug-hunt` names these corners under Chosen so, and no bug. Its brief asks for the application in which a
    user meets the bug, and the analysis opens none where no application that makes sense meets it.
  - In `AGENTS.md`, the rule that a promise is chosen ends so: a corner no user builds on gets no sentence and no bug,
    and a fix that meets one says it in a comment of the code, beside the test that holds it. In this file, a step that
    fixes bugs is done when `docs/design.md` says what changed for a user.
  - Weighed, and kept, so that no one cuts them with the rest:
    - Calls and readings made at once, which `Effect.all` makes in a body. A `transaction` within another, for a call or
      a statement that may fail alone, and for a function that has a `transaction` of its own.
    - An undone call fails the transaction, and a call after its end is a defect. Without them a row is lost, or a call
      is stored in part, and nobody is told.
    - The client's `afterCommit`, where an application clears a cache or wakes a reader. Without the rule a call made
      there never ended, as bugs 222 and 228 showed.
    - A restart of a world undoes a transaction left open, which is how a test shows a crash between two writes.
    - A closing within a transaction of the client waits for nothing, and logs it. A drain is then skipped, and an
      operation given `unknown`, which nobody would expect.
    - A call within an `Effect.tx` commits by itself. It cannot be refused, and without the rule a timer was lost, as
      bug 204 showed.
    - The rule on loops of a rehearsal, with its three programs refused though they may end. Such a loop ran a payment
      441 times in 400 ms, as bug 189 showed.
    - A process that closes goes on serving calls, and one that a newer launch replaced goes on reading. Both are what a
      deploy beside open pages meets.
  - It is done when these sentences are gone, the budget of the design is what is left of it, and `bun run typecheck`,
    `bun test` and `bun run links` pass, with the build of the site. In `src/process.ts` and `src/runtime.ts` a doc
    comment alone changes, so the commit runs no mutation and says so, as `c0904d3` did.

- **Step 112. Teach the features that no page names.** (Opus 5.6 · medium) It depends on no step. Step 110 kept them for
  a use that no user can read of today.
  - The page on [rows and entities](guide/rows.md), with its code in `examples/lease`:
    - Two contracts signed together, or neither. What `sign` writes becomes a function of its own, which `sign` and the
      signing of two each run in one `transaction`, bounded and run again whole. `sign` called twice within a
      `transaction` holds too, as step 110 saw on SQLite. But its own retry would keep the locks of the outer one while
      it waits, so the page does not teach it.
    - A page of the loading in which one contract cannot be loaded. Its creations run in a `transaction` within, which
      fails alone. The body then writes the contract in a table of problems, and the rest of the page commits. Step 110
      ran such a page on SQLite, in a world and on the runtime, and the step runs it on a server too.
    - Calls that a body makes at once, by `Effect.all`. Beside them, the rule that a body with a `transaction` within
      writes from one fiber: what another fiber wrote meanwhile goes with the one that fails, and the outer transaction
      commits without it. A call that the body gives up fails the whole, unless it is made in a `transaction` within.
    - What the client's `afterCommit` runs, and that a call made there is no part of the transaction.
    - The scenario of a crash between the room and the lease: a signing whose lease is never created, and
      `world.restart` beside it. Step 110 ran it on SQLite: no row is stored, the room is vacant, and the contract is
      then signed.
  - The [first page](guide/README.md), under Rehearsing, then running: `run` with `{ crash: true }`, `sendFrom` and
    `EntitySuspended`, by the examples that use them, and `digestOf`, by which a test on the runtime knows the key that
    a service was given. The page on [the outbox](guide/outbox.md): `versionOf`, by which a reader knows the rows of its
    own version.
  - It is done when each has a test in an example, the pages show that code, a reader who has not seen the code has
    checked the pages, as the skill `guide-reader` says, and the site builds.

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
- **`count`, `sum` and `countBy`.** They wait for a question an application cannot ask of the table of projections. The
  trials of 2026-12-25 asked theirs, and their searches and joins, of tables of their own.
- **Renames.** They wait for a user that renames a program.
- **The release.** The owner chose on 2026-12-14 to release nothing while `src/` imports `effect/sql` and
  `effect/encoding`, which Effect marks `@stability unstable`. A minor of Effect may change them, so no user could count
  on the library. `src/` imports `effect/encoding` no more since 2026-12-25, so the release comes back as a step once
  Effect marks `effect/sql` stable. Effect marks unstable the driver `@effect/sql-sqlite-node` too, which `./testing`
  imports and the owner's choice did not name. So the step first asks the owner whether the driver holds the release
  back. That step decides what `exports` names, writes the metadata of `package.json`, and packs the package into a
  project outside Bun that runs and typechecks it. The project runs a rehearsal on Node too, at a version that has
  `node:sqlite` without a flag, since `./testing` imports the optional peer `@effect/sql-sqlite-node`. The owner chose
  on 2026-12-13 to declare `effect` as a peer at `~4.2.1`, over a caret, for the same unstable modules, so the range is
  read again then. It starts at 4.2.2 or later, which mends bug 200.
- **The spans and the metrics.** They wait for the release.
