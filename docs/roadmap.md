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

19. **A reading of the promises against the tests.** (Opus 5.5 · high) It depends on no step. The skill
    [`promise-reading`](../.claude/skills/promise-reading/SKILL.md) is the procedure. Its readers read `5d67967`:
    some 640 sentences, some 180 with no test or a test of a part, and a dozen false. The false sentences are written
    again, and a sweep interrupts `send`, `create` and `deploy` at each yield, which found and closed a deploy that
    registered its program and then gave up before its waker started. Each gap below gets a test, a bug of `bugs.md`
    with a `test.failing`, or leaves its document, as the skill says. A gap is searched for once more before its test
    is written, since a reader may have missed the test. The groups are done one or a few per commit.
    - **Types**, `@ts-expect-error` in `src/program.test.ts`: `state`, `flags`, `inbound` and `projection` are required;
      an `update` with no return type is refused, naming `string`; a runner sees no state and no piece an entity's id;
      a caller sends no child's external message, and the inbound schema refuses one cast; a sender or flags that are
      not null are required; `send` needs `keep`; `init` gets no sender; `update` cannot send; `deploy` needs the
      runners' services; `read` takes no sender; a part takes no name, indexes or migrations; `limit` is required; a
      state, inbound or internal schema whose encoded side is no JSON is refused; `Handle` has no way to drop a message.
    - **The machine**: `meta.from` is `Self` for an internal message; a declared key whose value is `undefined` holds
      no work; `meta.at` is read once, before `update`.
    - **Children on the runtime**, which no test deploys. A parent with an outbox stores the child's state in the
      step, writes the wrapped message in its row and stores no event, and a migration reads a child's wrapped
      internal message. A child gets the parent's `meta`. Two child ids that encode alike are one. A child that leaves
      with an operation under way is a defect. A `child` focused by `Optic.some` is absent or present. Also
      `projectionViolations` keyed by a child's name, a by-id `onEvent` that uses `children`, a child's runner that
      keeps its delivery, and `onEvent` required exactly where a child raises.
    - **The handle**, in `src/runtime.test.ts`: a creation `init` rejects or dies on stores nothing, and a retry under
      its request id runs `init` again; a caller's `NotFound` is not stored, and its retry after the creation is
      applied; `send` and `query` refuse a transaction and a query that is no object; a refused call reads and stores
      nothing; no table holds a sender's JSON; `'forever'` outlives `expire` and a large move of the clock; a retry
      after a fix is deployed is applied; `resume` answers `NotSuspended` and `NotFound`, two at once, and `Resumed`
      with no fix, then suspends again; `inspect` gives the work oldest first, reads through the migrations, and
      activates no entity of another process; `reindex` ends no wait; `Id` and the handle refuse one table of cases,
      and a request id may be empty there; `settled` ends with a later timer armed.
    - **`launch`'s options**, under `TestClock`: the defaults of `retry` (50, and not at 49), `look` (1 000) and
      `sweep` (300 000, none before one interval); a sweep and a retry that fail log a warning; the waker, the sweep
      and the operations stop when the scope closes; the bound of 10 000 entities remembered.
    - **Versions and storage**: an `operation` migration that gives the derived work keeps it; a state migration on
      load; a query through the projection's migrations; a new index misses rows until `reindex`; a row of a newer
      version fails the call that meets it while the process serves the rest, and a deploy that must restart such an
      entity dies, which the table of design.md's What a deploy may change says once decided; `read` gives a
      migration's defect; two criteria give the intersection; no outbox row for a step whose probe dies before the
      commit; the sweep keeps the outbox's rows, and a check of `src/form.test.ts` that no statement deletes them; a
      state of several megabytes is stored.
    - **`check`**: `Load` on a schema that dies; `Activation` on an operation or a delivery changed, and on an index
      that dies; a suspension on a message passes with a fix that dies on the message; more than a page; failures by
      name, then id; the limits 1.5, NaN and 2^53; no table changes and no runner runs.
    - **`rehearse` and `./testing`**: `pending` fails with no work; `EntitySuspended`'s reason is the suspension's
      cause; `pending` gives the digest for `operation.digest`; `fire` fires another entity's earlier timer first; a
      deploy that drops an operation, or delivers it otherwise, suspends; a deploy ends a reading that waits; timers
      with parameters fire by their key's JSON; a dropped droppable run is not interrupted; the cause of flags `init`
      rejects; `Failed` with its reason where a migration dies; a candidate is sent at `at`.
    - **Talk**: a runner that catches its `send`'s defect completes, and its entity is not suspended, or `Defects` of
      design.md says otherwise than the guide's operator page; a send's retry by the default of 50.
    - **The entries**, in `src/form.test.ts`: `.` exports every name of `./program`; what `./testing` exports;
      `src/program.ts` and `src/machine.ts` import no `effect/sql`, as the README promises.
    - **Sentences to weigh**, cut or held: a launch on a third dialect; a commit given as failed that had committed; a
      caller's transaction not retried; a look of one statement per 256 entities; the outbox's key and its `BIGINT`s;
      a role with no DDL; `check`'s snapshots, pages and level; `sendFrom`, in no page; the README's diagram, which
      answers no `Suspended` and no `NotFound`; an idempotency key that nothing reads back.
    - **On a server alone**, owed at the push: one message at a time, a retry's lock and its time, readings that hold
      no connection, the levels of PostgreSQL, two launches at once.

    It is done when every group is closed, and the skill names `5d67967` as the commit read.
20. **The mutations, back.** (Opus 5.5 · high) It depends on no step. Of the sentences step 19 read, some 180 of 640
    had no test or a test of a part, and the rule of a deploy left whole had a test that did not hold it. effect-tea
    keeps some 250 mutations after a first reading that found 65 of 488. So the runner comes back from
    `scripts/mutate.ts` at the tag `pre-restart`, with one mutation for each check of `src/machine.ts` and each region,
    lock and fork of `src/runtime.ts` that a rule of `design.md` rests on, each with the tests that must fail under it.
    The runner refuses a mutation whose text it does not find exactly once. It is done when every mutation fails a
    test it names, or a test or a bug is added for it, and the step's commit says what a run of the list costs.
11. **The release, experimental.** (Opus 5.5 · medium) It depends on step 19, and on ten open bugs at most. It
    decides what `exports` names, writes the metadata of `package.json`, and packs the package into a project outside
    Bun that runs and typechecks it. It publishes nothing, since a release is the owner's.
    - No spike sees the runtime on a full volume since the consumers went. A spike of it is owed before the release.
    - `./testing` imports `@effect/sql-sqlite-node`, an optional peer dependency on `node:sqlite`. The project outside
      Bun runs a rehearsal on Node too, at a version that has `node:sqlite` without a flag.
    - The job `release-postgres` of `ci.yml` runs every case of `test:postgres` on a server, by hand. No run of it
      was seen before the owner's push, so the release reads its first run.
    - The release declares `effect` as a peer at `~4.1.7`, the patch releases of the minor the tests ran on. The
      owner chose it on 2026-12-13, over a caret, since `src/` imports `effect/sql` and `effect/encoding`, which
      Effect marks `@stability unstable`. `package.json` names `effect` among the dependencies of development alone
      today. The optional peer `@effect/sql-sqlite-node` takes the same range, since the two move together.

## Later

- **Several machines, on Effect Cluster and PostgreSQL.** (Fable 5.2 · high) It depends on the release, and it is why
  Cluster was asked for. Cluster assigns the shards, and a shard's runner runs the operations of the shard's entities
  and fires their timers. The step's own transaction is the fence, so the step waits for no change of Cluster. Nothing
  of the library's is persisted in Cluster, and no statement of the library reads Cluster's tables. The step decides
  three things: how an operation that acts at most once is claimed, which version of a program steps a row during a
  rolling deploy, and whether a request is routed to the shard's runner or stepped where it arrives. A planned stop
  comes back with it. It begins from [`cluster.md`](cluster.md), and from how the runtime learned its shards before the
  restart, at the tag `pre-restart`: a singleton per shard, whose start is a shard gained and whose finalizer a shard
  lost. It is done when two runners on two
  connections of the CI's server pass the histories of step 3, with a runner killed and a shard moved during them. A
  reading that waits learns of another runtime's step by a look at an interval, `looking` of `src/runtime.ts`. On
  several machines most steps are another runner's, so the step decides whether a `LISTEN` of PostgreSQL ends the
  waits in place of the look. Of the review's six rules the runtime of one machine keeps the first, the third for a
  request, and the fourth. It breaks the second where the storage does, and in no place of its own. `design.md` leaves
  it to the launcher that one version of a program runs on a database at a time, under What is left to you. A rolling
  deploy breaks that rule, so this step lifts it or keeps it, with the question of `open-questions.md` under Running.
- **Several databases.** It is not planned, and no step builds it until an application needs it. It stays possible
  while a step's transaction writes its own entity's rows alone, the second rule of the review's section Where it
  must be able to go.

## Parked

Step 4 took each piece out, and git keeps it at `pre-restart`. A piece comes back as a step of this file,
once what it waits for holds.

- **The consumers of the log**: topics by reader, partitions, cursors, `fetch`, `consume`, `prune`. They wait for a
  user that reads the outbox with more than its own SQL. They come back as a module of their own.
- **`count`, `sum` and `countBy`.** They wait for a question an application cannot ask of the table of projections.
- **Renames.** They wait for a user that renames a program.
- **The planned stop.** It comes back with several machines.
- **The spans and the metrics.** They wait for the release.
