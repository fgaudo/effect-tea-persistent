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
  and the step that analyses the report adds it here. The next number is 246.

## The list

The tenth hunt, of 2026-12-27, found bugs 241 to 245 at `3f348b1`, and 244 and 245 are open. The number of a bug stands
above its test. The step of the [roadmap](roadmap.md) that fixes them says what their cause is.

### Low

- **244. A run of a rehearsal that is cut still sends by a handle, and commits by `world.transaction`.** Its finalizers do
  so once a restart or the test has cut it, and the runtime refuses both. Only the sends of `Entities` ask whether the run
  was cut, in `run` of `src/rehearse.ts`. So a test of a crash passes where a finalizer frees a seat that the runtime would
  leave held. A `readAfter` of such a finalizer goes on waiting too, and holds up the run for ever, where the runtime
  interrupts it. It is bug 194 by another way in. Step 138 fixes it. The tests are five of
  `src/rehearse.transaction.test.ts`: four whose names hold `stores nothing from its finalizer`, and `a reading that waits,
  asked for by the finalizer of a run that a restart cuts, is interrupted as on the runtime`.
- **245. A runner of a rehearsal dies of a suspension that the runtime would answer it, where it calls a service that keeps
  the context of the scenario.** `inWorld` of `src/rehearse.ts` gives the scenario a null for the run that an act is made
  in. A service made there puts that null over the run's own. It is bug 240 again: `a8b0ec1` mended it, and `491f63f` let
  it back. Step 138 fixes it. The test is `an operation whose runner calls a service that keeps the context of the
  scenario is answered as on the runtime`, of `src/rehearse.transaction.test.ts`.
