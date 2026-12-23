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
- A bug found is added under its severity, with the next number. The next number is 189.

## The list

The third hunt, of 2026-12-23, found bugs 177 to 187 at `7823bd3`, by a reviewer for each of three areas. The session
that wrote them here ran each again, and found 188 beside 185. The number of a bug stands above its test, in
`src/runtime.bugs.test.ts` and `src/testing.bugs.test.ts`. The step of the [roadmap](roadmap.md) that fixes them says
what the bugs share.

### Medium

- **181. `projectionViolations` passes an action whose step dies.** It takes a message that `update` does not reject for
  one that is accepted. The step also dies where the next state drops an operation under way, or where `work`, `project`
  or a schema dies on it. Step 70 fixes it. The test is `projectionViolations names an action the projection allows and
  the step dies on`.

### Low

- **185. A projection nested too deep wedges its entity.** `shownOf`, `encodeWork` and `keyBy` of `src/machine.ts` order
  the fields of a value outside `byProgram`. From about 13,500 objects one in another the stack overflows there, and not
  in the schema before. The throw is then no defect of the program, and suspends nothing. Step 70 fixes it. The test is
  `a projection too deep to compare suspends its entity, as one too deep to encode does`.
- **186. `migrationViolations` throws where a migration throws a value no text shows.** `refusalOf` of `src/program.ts`
  calls `String`, as `textOf` of `src/machine.ts` did before bug 144. Step 70 fixes it. The test is `a migration that
  throws a value no text shows is a violation, as any migration that throws`.
