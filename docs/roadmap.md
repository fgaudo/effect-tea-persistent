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

10. **What a deploy may change of a program.** (Fable 5.2 · high) It depends on step 4. It is the rule of bugs 1 and
    96. A table lists each piece a program declares and each way a deploy changes it, against an entity stored
    or suspended, and against a browser that still holds the schemas of the version before. Each case has a test, or
    a sentence that says why it holds. It is done when the table is in `docs/design.md` and the two bugs are
    closed.
    - A deploy activates only the entities with an operation, so a deploy that makes a stored timer an
      operation starts it late. `docs/open-questions.md` asks it under Programs. The runtime's target of the
      histories retries the creation after each deploy, so that the histories do not check it. A rehearsal's
      `restart` and `deploy` step every entity, in `restart` of `src/rehearse.ts`, until this step decides.
    - The screen of `examples/seat` dies on a reading its contract does not decode, and its page asks for a reload.
      It is what a browser that holds the schemas of the version before meets today.
    - The JSON of a key's parameter holds at most 256 bytes, which `keyBy` of `src/machine.ts` checks, since an
      index of PostgreSQL bounds a key. A kind `parameter` of `Migration` meets the same bound.
    - Since step 8 nothing stores an inbound message, the flags or a sender, and `Migration` has five kinds. A
      deploy that changes one of those three schemas meets no stored row, and the table says so for each.

11. **The release, experimental.** (Opus 5.5 · medium) It depends on steps 10 and 15, and on ten open bugs at
    most. It decides what `exports` names, writes the metadata of `package.json`, and packs the package into a
    project outside Bun that runs and typechecks it. It publishes nothing, since a release is the owner's.
    - No spike sees the runtime on a full volume since the consumers went. A spike of it is owed before the release.
    - `./testing` imports `@effect/sql-sqlite-node`, an optional peer dependency on `node:sqlite`. The project outside
      Bun runs a rehearsal on Node too, at a version that has `node:sqlite` without a flag.
    - The job `release-postgres` of `ci.yml` runs every case of `test:postgres` on a server, by hand. No run of it
      was seen before the owner's push, so the release reads its first run.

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
  request, and the fourth. It breaks the second where the storage does, and in no place of its own.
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
