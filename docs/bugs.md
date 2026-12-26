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
  has none. The form of either is in `forms` of
  [`src/runtime.test_forms.ts`](../src/runtime.test_forms.ts), which `bun test` leaves out of the worlds it draws, and
  the fix takes it out.
- The agent that fixes a bug chooses its fix by the values of [`AGENTS.md`](../AGENTS.md), and says the choice in a
  line of the commit. A bug is fixed where its cause goes. The step of the [roadmap](roadmap.md) that holds a bug
  names the cause the bug shares with others. A third bug of one cause gets no fix of its own: a step takes out or
  replaces what the cause comes from.
- A bug fixed leaves this file in the commit of its fix. A bug whose piece of the library goes leaves with it.
- A bug found is added under its severity, with the next number. A bug that an audit finds waits in the audit's report,
  and the step that analyses the report adds it here. The next number is 237.

## The list

The eighth hunt, of 2026-12-26, found bugs 233 to 235 at `a02462a`, and the review of its analysis found 236. The number
of a bug stands above its test. Step 109 of the [roadmap](roadmap.md), which fixes the one left, says what its cause is.

### Low

- **235. A `check` within a transaction undoes a row that another fiber of the body wrote, and the transaction
  commits.** `check` reads each entity in a savepoint, by `examine` of `src/storage/entities.ts`. It rolls the savepoint
  back where it is given up, and where it finds an entity that no migration reads, though it then ends well. Nothing tells
  the door of it. It is bug 221 by another way in, as old as `runtime.transaction`. That one was Medium. This one is Low,
  since a `check` comes before a deploy, and has no known use within a transaction. Step 109 fixes it. The tests are two
  of `src/runtime.transaction.test.ts`, whose names begin with `a check that` and end with `or fails it`.
