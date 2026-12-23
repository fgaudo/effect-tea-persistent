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
- A bug found is added under its severity, with the next number. The next number is 177.

## The list

### Medium

- **175. The closing of the scope never ends where an operation waits to send in a region no interruption reaches.** A
  send to a program not deployed waits and tries again at every `retry`, by `answered` of `src/process.ts`, and looks at
  no phase of the process. The wait takes the interruptibility of its caller. So where the send stands in the acquisition
  of `Effect.acquireUseRelease`, in `Effect.ensuring` or under `Effect.uninterruptible`, nothing ends it, and the closing
  waits for its fiber for ever. A receiver that is only suspended ends the wait, since its next step is refused. It is
  the defect of bug 162, whose fix went to the rehearsal alone. Step 62 of the [roadmap](roadmap.md) takes out what the
  two share. The test is `the closing of the scope ends over an operation that acquires by a send to a program not
  deployed`, in `src/runtime.launch.test.ts`.

### Low

- **176. A reason that a version drops is given to the migration after it.** `migrationOf` of `src/program.ts` composes the
  migrations of `rejection`, and `upReason` of `src/storage/held.ts` guards the first one alone. So where one version drops
  its reasons, by `rejection: () => null`, and a later one reads reasons again, the later migration is given null. It may
  throw, and a retry then dies where it should be given the stored reply. `migrationViolations` tells it as `Failed`. Step
  65 fixes it. The test is `a reason that a version drops is given to no migration after it`, in
  `src/program.values.test.ts`.
