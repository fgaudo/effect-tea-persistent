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
  and the step that analyses the report adds it here. The next number is 241.

## The list

The ninth hunt, of 2026-12-27, found bugs 238 to 240 at `b78f47b`. The number of a bug stands above its test. The steps
of the [roadmap](roadmap.md) that fix them say what their cause is.

### Low

- **238. A reading that dies or is given up undoes a row that another fiber wrote, where no door leads to its
  transaction.** An `inspect`, a `query`, `suspended` and an entity of `check` are each a savepoint within an open
  transaction, by `snapshot` of `src/storage/held.ts`. Its rollback takes the row with it, and nobody is told. It is bugs
  221 and 235 by a third way in, a savepoint that the client's `withTransaction` opened within a `runtime.transaction`.
  In a transaction that the client opened it was held for no bug, as what a savepoint does. The analysis of the ninth
  hunt reopened that: 12 rows of 24 were lost there where the reading was given up, and 24 where it died. It is Low, since
  it takes two fibers and a reading that fails. Step 121 fixes it. The tests are four of
  `src/runtime.transaction.test.ts`, whose names end with `undoes no row that another fiber wrote there`.
- **239. A process that a newer launch replaced keeps some 300 bytes for each `runtime.transaction` that fails there.**
  The end of the transaction leaves its host a job, and the reader of the jobs has stopped. At 100 a second that is some
  100 MB an hour, until the old server is stopped. The process refuses a step once it has closed, and not once it is
  replaced. Step 122 fixes it. The test is `a process that a newer launch replaced refuses a call that steps and a
  transaction before any statement, and leaves no job`, of `src/runtime.transaction.test.ts`.
- **240. A runner of a rehearsal dies of a suspension that the runtime would answer it, and its own entity is
  suspended.** A call of a handle and a `world.transaction` tell what they suspended to whoever made them, by `telling` of
  `src/rehearse.ts`. A runner is told so too, though its run tells the test. It is Low, since the run fails either way, and
  no page of the guide shows such a runner. Step 123 fixes it. The tests are three of
  `src/rehearse.transaction.test.ts`, whose names begin with `an operation whose runner`.
