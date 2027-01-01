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
  and the step that analyses the report adds it here. The next number is 258.

## The list

The eleventh hunt, of 2027-01-01, found bugs 246 to 257 at `c66ce0e`. The number of a bug stands above its test. The
steps of the [roadmap](roadmap.md) that fix them say what their cause is. 246 to 256 are fixed. 257 is
a regression that no release holds.

### Low

- **257. A value of an optional field that its schema writes as `undefined` is stored as left out, and comes back as
  another.** `Schema.optional(Schema.OptionFromNullishOr(…))` writes `None` so. A change that clears an email then
  reaches its runner, and the outbox, as one that leaves it. `encode` of `src/program.ts` drops each `undefined` of what
  the schema wrote, and cannot tell it from a field that the program left `undefined`. Only a project without
  `exactOptionalPropertyTypes` meets it. Step 151 fixes it. The test is `a value of an optional field that its schema
  writes as undefined is refused, and not stored as left out`, of `src/program.values.test.ts`.
