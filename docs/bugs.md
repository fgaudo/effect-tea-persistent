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
- A bug found is added under its severity, with the next number. The next number is 203.

## The list

The fourth hunt, of 2026-12-23, found bugs 189 to 202 at `de49a56`, by a reviewer for each of four areas. The session
that wrote them here ran each again. The number of a bug stands above its test, in `src/runtime.bugs.test.ts` and
`src/testing.bugs.test.ts`. The steps of the [roadmap](roadmap.md) that fix them say what
the bugs share.

### Low

- **195. `projectionViolations` passes a message that its schema refuses.** `send` of `src/process.ts` encodes the
  message before the step, and `candidate` of `src/machine.ts` does not. A boundary refuses such a message first, so it
  is Low. Step 76 fixes it. The test is `projectionViolations names a message that its schema refuses, as the send of it
  dies`.
- **196. `projectionViolations` throws an error around the defect of the program.** `candidate` lets out the private
  `Defect` of `src/machine.ts`, which `defectOf` unwraps elsewhere. `cdd09d6` brought it. Step 76 fixes it. The test is
  `projectionViolations throws the defect the runtime fails the step on, and no error around it`.
- **197. A migration of `rejection` counts as recorded by a case that holds null.** No such migration is given null, so
  the case records nothing of it. Step 76 fixes it. The test is `a migration of rejection whose only case holds null is
  unrecorded`.
- **198. A projection whose schema encodes to another JSON compiles.** With `Schema.NumberFromString`, `read` gives
  `1` and the outbox holds `"1"`, where the design says that they read one shape. Step 76 fixes it by a type, and the
  test then turns to a `@ts-expect-error`. The test is `a projection reads the same in the outbox and by read`.
