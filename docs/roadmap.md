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

The hunts of 2026-12-22 to 2026-12-24 found 24, 16, 12, 14, 10 and 5 bugs. The last 5, 213 to 217, are open, with one
High and no Medium. So the sixth hunt did not meet its measure, which was no bug above Low, and no regression. It found
no regression of the steps 83 to 85. But 213 came with `1278e3f`, of 2026-12-23, and the fourth and the fifth hunt
missed it. The storage and the pure core had no bug.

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
of the runtime are at their budgets, and a fix raises neither, so a step cuts there before it adds. The next number is
92.

Steps 89 and 90 are designed. On 2026-12-24 two reviewers read the design with its code, and their findings are mended.
Each step has its patch in [`spikes/sixth-hunt/`](../spikes/sixth-hunt), with its tests, its mutations and its sentences
of the design, and 90 applies on 89. A step applies its patch, runs the checks, closes its bugs and deletes the patch.
At each patch the suite passed on SQLite and PGlite, and with both every mutation and `bun run test:postgres` on
PostgreSQL 18.

- **Step 89. The stop of a process.** (Opus 5.6 · high) It depends on no step, and fixes 213 and 214.
  - What the two share: the stop was three paths, a closing, a closing within a transaction and a newer launch, each
    made of pieces in an order of its own. Each deployment had two sets of fibers. So a fiber could meet half a stop.
  - The stop is one. `halt` moves the phase, forgets the runs, ends the waits and then interrupts every fiber, whoever
    asks for it. A closing then only waits. The runtime has two sets of fibers in all, so no run goes on while the runs
    of another program clean up, as each did, for as long as they took.
  - What a run ends with once its process has stopped is no event, by a check of `ran`. The one stop is not enough: the
    finalizer of a run may let another run go before the stop reaches its fiber.
  - `stop` reads the `state` of a `FiberSet`, which a spike holds. Its comment takes the link to the report,
    [Effect-TS/effect#12403](https://github.com/Effect-TS/effect/issues/12403).
  - A `Drain` of the drawn worlds may give a program a new version.
  - Dropped: to tell the interruption of the stop from the run's own, since a runner may turn it into a message; and a
    `finish` that writes no end, since the three paths would stay.
- **Step 90. A turn of a rehearsal.** (Opus 5.6 · high) It depends on step 89, and fixes 215, 216 and 217.
  - What 215 and 217 share: an act of the test holds the lock of the world, and a send of a run did not. So a send
    stepped an entity in the middle of an act, and what fell was told by whichever act ended next.
  - Every step of the world is taken in a turn, under the lock: an act, or one attempt of a send. The host gives `ran` a
    `turn` beside its `wait`. A turn happens whole, though the test interrupts it.
  - What falls is marked with who took the turn. An act and a run tell their own. The next act tells what is left by one
    that is over: interrupted, or a run whose runner left a fiber. The end of the scenario tells the rest.
  - 216: a stored reply given again is an output of its own of the machine, `Repeated`, which forgets no timer fired.
  - It mends two faults found on the way. An `advance` interrupted in a full page of due timers left 255 of 256 silent
    after the next one. A suspension with no act after it was lost.
  - What it costs: no send of a run comes between two timers of one `advance`, and `Effect.timeout` no longer cuts an
    act short. Five tests go, of orders that cannot happen now, and so do the wait of `fireBy` for the steps under way
    and the owner in `machineOf`.
  - Dropped: to join the two acts of `run` alone, since a send still comes between two readings of one act; a service in
    the context of the fibers that says who began a step, since the class would stay; and to read the stored reply
    before the machine, since a rule of the contract would leave the pure core.
- **Step 87. A trial, which begins from a need.** (Opus 5.6 · medium, and so each of its agents) It depends on no step.
  A hunt and a review begin from the code, so neither says whether the library serves what an application asks. The one
  trial so far wrote `examples/parcel` from the documents alone. It used no child, and children then left the library.
  - An agent that does not know the library invents an application with a server, and writes its requirement as a
    business would. The prompt names neither the library nor what the library is good at. The agent is an `Explore`
    subagent told to use no tool. Tried on 2026-12-24, one was given no `AGENTS.md`, and saw of the library only the
    path of the folder and the descriptions of the skills.
  - The step asks for two applications, and asks again only for one that an example of `examples/` holds, or that
    [`guide-reader`](../.claude/skills/guide-reader/SKILL.md) lists as taken. An application that suits the library
    badly stays, since the verdict is what the trial is for.
  - For each, a second agent builds the application from the README and `docs/` alone, under the rules of the brief of
    `guide-reader`. It may leave the library out of a part that the library does not fit.
  - Its report opens with a verdict, adopt the library or not, and with the facts that decide it: what was missing, too
    narrow, too specific or never used. The gaps of the documents come after.
  - Each fact becomes a bug, a question or a step of this file. A feature that no trial used stays, as `AGENTS.md` says.
  - The step is done when both verdicts are in the body of its commit, each fact has its place, and `guide-reader`
    lists both applications as taken.
- **Step 88. The promises are read against the tests again.** (Opus 5.6 · high, and its readers as the skill says) It
  depends on step 87, whose gaps change the guide. The last reading, by
  [`promise-reading`](../.claude/skills/promise-reading/SKILL.md), read `5d67967`, of 2026-12-13. Most of the design and
  of the guide changed since, and `docs/guide/items.md` and `docs/guide/screen.md` are new. The step is done when each
  gap has its test, its bug, its cut or its line in a step of this file, and the skill names the commit read.
- **Step 91. A seventh hunt, as the measure.** (Opus 5.6 · high) It depends on steps 87 to 90, and follows the skill
  [`bug-hunt`](../.claude/skills/bug-hunt/SKILL.md). Its areas are the process with the runtime, and the rehearsal. The
  storage and the pure core held in the sixth, and are areas only if a step changed them. The step is done when the hunt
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
- **`count`, `sum` and `countBy`.** They wait for a question an application cannot ask of the table of projections.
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
