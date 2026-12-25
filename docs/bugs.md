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
- A bug found is added under its severity, with the next number. The next number is 219.

## The list

The reading of the promises of 2026-12-25 found bug 218 at `84a7d3a`. The step of the [roadmap](roadmap.md) that fixes
it says what it shares with others.

### Low

- **218. On SQLite a closing waits for a transaction left open, past the `millis` of its drain.** A step of the
  runtime that waits for a connection holds the closing, until the transaction ends. The step may be that of an
  operation that has ended, of an entity the transaction did not join. It may be the step that the runtime takes,
  after a transaction, of an entity joined, where another transaction began at once. `owning` of `src/process.ts`
  begins the region that no interruption divides before the step waits for the connection, and the closing waits for
  each fiber that it interrupts. A platform may then kill the process first, which leaves what a crash leaves. PGlite
  does the same. So does a pool of PostgreSQL that has no connection free, by the code, though no test tried a pool.
  Step 97 fixes it. The tests are in `src/runtime.transaction.test.ts`: `on SQLite a closing beside a transaction left
  open ends by the drain, though an operation of another entity has ended meanwhile`, and `a closing beside a
  transaction left open ends, though another transaction has ended just before it`.
