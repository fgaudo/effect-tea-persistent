# Roadmap

The steps from here to a library, in order. The library is the server half of the Elm architecture end to end on
Effect: [effect-tea](https://github.com/fgaudo/effect-tea) in the browser, entities on the server, and one set of
schemas for both. [`review-2026-11.md`](review-2026-11.md) says why the work starts again from the pure core, and
what the owner chose on 2026-11-21. A step that is done leaves this file. The code and the roadmap before the
review are at the tag `pre-restart`. A step keeps its number once another leaves, so that a citation of it stays
true.

Each step names its model and effort, what it depends on, and how to tell it is done. The step to do is the first
of Next whose dependencies have left this file, and that waits for no answer of the owner. The steps that fix bugs
come first, since no feature is built while more than ten bugs are open.

## Next

The hunts of 2026-12-22 and 2026-12-23 found 24, 16, 12 and 14 bugs. The last 14, 189 to 202 of [`bugs.md`](bugs.md),
are open: one is High and four are Medium. More than ten bugs are open, so no feature is built. A second reading of the
14, on 2026-12-23, found that each but 202 belongs to a class, and that each class had bugs before.

| Class | Bugs | Before | What closes it | What stays open |
| ----- | ---- | ------ | -------------- | --------------- |
| A rule stands in one way in, and another way in lacks it | 189, 190, 195, 201 | 145 to 151, 177, 178, 181 to 183 | The rule moves to what every way passes: the act on a commit, one check of what a caller gives, the list of the sweep | A rehearsal misses the loops that step 73 names. Nothing checks the address a test gives to `sendFrom`, which leaves no behaviour undefined |
| An end is written by each way to end | 194, 199 | 162, 175, 180 | A phase only rises, one place cuts a run, and the end of a rehearsal stops its process | Nothing known |
| A wait is right only beside a quiet process | 192 | 166, 167, 179, 187 | Each wait asks its own question, and a test runs each beside work that never pauses | A wait added later needs its line in that test |
| One value has two readings | 193, 197, 198 | 142, 143, 153, 154, 157, 159, 163, 176 | One parser reads a number, a type refuses a null reason, and a projection that is not its own JSON is a defect | An index that an older SQLite wrote |
| A failure crosses a border and loses what it says | 196, 200 | 144, 185, 186, 188 | The machine lets out the program's own defect, and Effect 4.2.2 mends 200 | `reindex` and `check` need the private error |
| A write lacks a guard that the gate gives | 191 | 137, 152, 156 | No process exists without the number of a launch | The migrations and `raise` make and move what the gate reads, and `createTables(programs)` passes it with no number |
| None: a table is made outside the transaction of its migrations | 202 | | The migrations run in one transaction of ours | Nothing known |

Two of the 14, 192 and 196, are regressions of fixes that joined two things which look alike and ask different
questions. So a step joins only what asks one question.

**This plan is a proposal under review, and nothing of it is built.** `spikes/fourth-hunt.patch` holds a prototype of
steps 73 to 76, 80 and 82, and `spikes/fourth-hunt.md` what lies behind it. Each first reads its section there and the
designs dropped for it, and moves its tests from the patch to the file of what they hold. The last removes both files.

A step that fixes bugs is done when their tests are each a `test` in the file of the tests of what they fix, their
entries have left `bugs.md`, `docs/design.md` says what changed, and `bun run typecheck`, `bun test`, `bun run links`
and `bun run mutations` pass. A step takes out each fix in a copy and sees its test fail. `docs/design.md` has one line
left, so a step cuts there before it adds. The next number is 83.

- **Step 81. The plan is reviewed until a review finds nothing.** (Opus 5.6 · xhigh) Every step below depends on it. A
  round goes as [`spikes/fourth-hunt.md`](../spikes/fourth-hunt.md) says. The step is done when the owner says so.
- **Step 82. The job of PostgreSQL passes again.** (Opus 5.6 · high) It depends on step 81.
  - The job `postgres` of `ci.yml` last passed on 2026-12-22, and each step since left it to the push. On a server,
    `main` fails ten tests and never ends one, each over what a commit changed. The patch mends the eleven.
  - It is done when `bun run test:postgres` passes on a server, well within the 15 minutes of the job. `AGENTS.md` then
    says who reads the job after a push, in the place of a line it has.
- **Step 78. Effect moves to 4.2.2.** (Opus 5.6 · medium) It depends on step 82, whose job runs the driver. Bug 200.
  - 4.2.2 mends [Effect-TS/effect#11709](https://github.com/Effect-TS/effect/issues/11709): a statement of an ended
    session fails with the error that ended it, which `passes` of `src/storage/tables.ts` knows.
  - It is a move as `AGENTS.md` says. Where a spike fails on it, it moves to Later, and step 77 goes on without it.
- **Step 74. A drain asks its own question, and a phase only rises.** (Opus 5.6 · high) It depends on step 81. Bugs 192
  and 199.
  - `drained` of `src/process.ts` looks for an at-most-once run, waits for the steps under way to act, and looks again.
    It compares no count of the facts. `settled` goes on comparing it, since work that passes from a run to a timer
    shows in neither of two looks.
  - The two share only the wait for the steps under way, by every owner at once. In turn, it counts later ones.
  - `halt` takes a phase only after the one the process is in: `Running`, `Closing`, `Replaced`, `Closed`. A process
    that stopped holds no run, so `drained` reads no phase.
  - `drained` waits by no `until`, since a closing within a transaction of the client would then stop halfway.
  - A new file of tests runs each wait beside entities and callers that never pause, on both dialects, with commits that
    take time: a send, `readAfter`, a deploy, `settled` and the drain.
- **Step 80. A world launches and cuts its runs as the runtime does.** (Opus 5.6 · high) It depends on step 74, which
  changes the same functions. Bugs 191 and 194.
  - `Process.make` takes the number of a launch itself, so no process exists without one, and the gate refuses the older
    process of a world. A restart halts the older process before it makes the next.
  - The end of a rehearsal halts its process too, and a send that waits in a world ends by the runtime's signals.
  - A run lives on a fiber of its own. One place cuts it: it says that the life is over, and then interrupts. A runner
    that ended by itself was not cut, and a fiber it left may send, as in the runtime. The test of the forks in
    `src/form.test.ts` learns of this fork, whose context holds no transaction of the world's client.
  - `run` with `{ crash: true }` of a runner that dies suspends the entity and restarts nothing. Its comment says so.
- **Step 73. The world of a rehearsal hears each commit.** (Opus 5.6 · xhigh) It depends on step 80. Bugs 189 and 190.
  - The process tells its host what each committed step gave, by the hook `stepped`, inside the act of `change`. The
    world holds its strict rules there, whichever act took the step. `stepped` and `passed` take the place of `fell`:
    the second tells of an entity that a round passes over, which no committed step does.
  - A timer fails the test where it fires twice in one state, compared as it is stored, with no message accepted between.
    A program is pure, so the timer fires on for as long as its operations answer alike. The world forgets at a restart
    or a deploy. An entity that arms 1,000 timers due no later than one that fired fails too, so that a chain ends.
  - An operation fails the test only where the step of its own end returns it. The machine says so: `Delivered` holds
    the work of the next state. An `unknown` is no end. The world remembers its run, which a suspension may keep.
  - A key whose second deadline is earlier than its first now passes, which a test refuses today. A queue that a timer
    empties at the time of each step fails by choice, since an operation takes no time in a rehearsal.
  - The design names what a rehearsal refuses by choice: that queue, a retry whose due time stands, and the 1,000 timers.
    It names the loops that a rehearsal misses: one through a message, one whose operation counts its tries, and two
    operations that take turns. The open question on a chain of keys closes.
- **Step 75. The storage has one transaction, one list and one parser.** (Opus 5.6 · high) It depends on step 81. Bugs
  193, 201 and 202.
  - 202: `migrate` opens the transaction, takes an advisory lock on PostgreSQL, checks the schema and runs `Migrator`
    in it, whose own transaction is then a savepoint. So a launch that dies leaves nothing, and a test of
    `src/storage.test.ts` expects no `effecttea_migrations`. Each write of `Migrator` is a savepoint, so that a refusal
    keeps the server's reason, and a role that may not make the tables is told of `createTables`. The
    design's sentence on the level of the migrations changes, and so does the open question on a pool's `search_path`.
  - `transaction` says by name how a write begins, and a snapshot on PostgreSQL. A reading of SQLite begins as its client
    does. Today a `BeginTransaction` that the application sets reaches the runtime's writes.
  - 201: the sweep takes the waits of runs that ended, by one list of the tables that hold a row for a run. The list
    says which of them the step that ends the run deletes too, and the waits are not among them. A test finds every
    table with a `sender_incarnation` in the list. Under `sweep: 'none'` they stay until the resumption or an `expire`. The design's
    section The sweep and the operator's page say so.
  - 193: a query binds the digits of a number, and `json_extract` reads them as it reads a row's, by a spike. SQLite
    3.46.1 misreads some digits, and 3.53.0 wrote the reading anew. So an index of the older one is stale under the
    newer one, and the guide tells an operator to run `REINDEX` after such a move.
- **Step 76. The checks of a program see what the runtime sees.** (Opus 5.6 · high) It depends on step 81. Bugs 195,
  196, 197 and 198.
  - 195: `offered` of `src/machine.ts` checks what a caller gives, for `send`, `create` and `candidate`, before anything
    is read. So a message that does not encode is a defect whatever the entity holds.
  - 196: `candidate`, `keyOf` and `offered` are called outside a step, and give out the program's own defect, by a test
    of each. `shownOf` goes on throwing the private error, by which `reindex` and `check` tell a program's death.
  - 197: the type of a case refuses a null reason, and so the case `dropped` of `src/testing.test.ts` goes.
  - 198: the projection is JSON and extends what its schema encodes to, so a class still does not compile. A type cannot
    tell a text from its Base64, so `shownOf` also refuses a projection that is not its own JSON.
- **Step 79. The parts that agree today are joined.** (Opus 5.6 · medium) It depends on steps 73 to 76 and 80. No bug is
  in them. A part is joined where the code gets shorter, and the commit says of each that it is joined, or why it stays.
  - `reconcile` and `take` of `src/machine.ts` each say which operation a program may not drop or change. `start` checks
    the flags that `create` has checked by `offered`.
  - The five columns of a sender are written by hand for a reply, an answer and a wait, in `src/storage/entities.ts`.
  - `answered`, `owing` and `round` of `src/process.ts` each turn a failure of the database into a warning and null.
  - Four places check a non-negative integer: `given`, `asked` and `readAfter` of `src/process.ts`, and `src/check.ts`.
    Three check a whole millisecond: `startsAt` and `advance` of `src/rehearse.ts`, and `checkWork`. Only the predicate
    is joined, since `given` may ask for a positive one and `checkWork` refuses a time past the last date.
  - `failure`, `run`, `within` and `together` are declared in up to 18 files of tests.
- **Step 77. A fifth hunt, as the measure.** (Opus 5.6 · high) It depends on every step above. A reviewer for each of
  the four areas of the fourth hunt. A worktree made for a subagent starts from `origin/main`, so each reviewer first
  checks out the commit of the local `main`. A reviewer begins from each class of the table, looks for a way in that its
  remedy does not cover, and reads the commits of the steps for regressions. The step is done when the hunt finds no bug
  above Low, and none of a class but what its last column names.
  - The fourth hunt left these suspicions, with no test. In a rehearsal, an `advance` may pass a timer that a run beside
    it arms, in a program the round has read. In the runtime, a deploy that a newer launch refuses may leave a sweep
    running until its next interval. A call within the caller's own `Effect.tx` may hang.
  - These stay apart, each for a reason. `settled` counts the facts, and a drain asks for one kind of run. The closing
    is no call, so it waits by no `until`. The four forms of a retry differ in who lives on through a drain. A deploy
    and the waker ask for other facts than `settled`. What SQL finds by an index the machine decides again under the
    lock. `send` and `create` tell a defect at different moments. `checkWork` refuses a time that `workCodec` refuses
    too, to name the time in its reason. Such a pair that differs is a bug only where the reason does not cover it.

## Later

- **Several databases.** It is not planned, and no step builds it until an application needs it. It stays possible
  while a step's transaction writes its own entity's rows alone, the second rule of the review's section Where it
  must be able to go.

## Parked

Step 4 took each piece out, and git keeps it at `pre-restart`. A piece comes back as a step of this file,
once what it waits for holds. Several machines is parked too, though it was never built since the restart.

- **Several machines, on Effect Cluster and PostgreSQL**, step 22. (Fable 5.2 · high) It waits for an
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
    starts one not started, an at-most-once one too. This ends two runtimes that start each other's operations.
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
  - **It is two steps.** The first builds the shards, the fence and the claim with no Cluster. It is done when two
    runtimes pass the worlds of `src/runtime.test_worlds.ts` with a runner killed and a shard moved during
    them, by a layer of the test's that moves a shard at a word, on two connections of the CI's server. The second
    is Cluster's layer, with a spike of each fact of `cluster.md` it rests on.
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
- **The spans and the metrics.** They wait for the release.
