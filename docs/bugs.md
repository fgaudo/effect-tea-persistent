# Bugs

The bugs open on `main`, by number. A document cites a bug by its number, as `bug 96`. A number is never given
again, so a bug that leaves this file leaves a gap in the list. Git keeps the bugs that left, and the tag
`pre-restart` keeps the list as it was before the restart.

## How a bug is kept

- Each bug has a `test.failing` on `main`, named in its entry, so that `bun test` passes while the bug holds and fails
  once a change fixes it. The fix makes that test a `test`. A bug of the types has `@ts-expect-error` in its place,
  so that `bun run typecheck` fails once a change fixes it.
- A bug that a drawn world finds has a world in [`src/runtime.worlds.test.ts`](../src/runtime.worlds.test.ts) too,
  under its number, which the fix declares by `kept` in place of `open`. A bug that only an order of the fibers shows
  has none. The form of either is in `forms` of [`scripts/worlds.ts`](../scripts/worlds.ts), and the fix takes it out.
- The agent that fixes a bug chooses its fix by the values of [`AGENTS.md`](../AGENTS.md), and says the choice in a
  line of the commit. A bug is fixed where its cause goes. The step of the [roadmap](roadmap.md) that holds a bug
  names the cause the bug shares with others. A third bug of one cause gets no fix of its own: a step takes out or
  replaces what the cause comes from.
- A bug fixed leaves this file in the commit of its fix. A bug whose piece of the library goes leaves with it.
- A bug found is added under its severity, with the next number. The next number is 159.

## The list

A hunt of 2026-12-22 found the bug below, at `7a3e5e5`, with a reviewer for each area. It was run again by the session
that wrote it here. Its number stands above its test, in `src/storage.bugs.test.ts`.

### Medium

- **155. Each reading of the due timers walks every entity of the program.** `onHold` of `src/storage/entities.ts`
  lists the suspended entities, and no index covers `suspended_on`. On SQLite the reading also walks every timer
  stored. With 100,000 entities at rest a reading took 53 ms on SQLite, which holds the process, and 15 ms on PGlite.
  A partial index of the suspended entities took the first cost out, and `NOT EXISTS` with an index on `(name, due)`
  took out both. The test is `the reading of the due timers walks neither the entities of the program nor its timers`.
