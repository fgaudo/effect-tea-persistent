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
- A bug found is added under its severity, with the next number. The next number is 213.

## The list

The fifth hunt, of 2026-12-24, found bugs 203 to 212 at `74e1f95`, by a reviewer for each of four areas. The session
that wrote them here ran each again. Those fixed since have left the list. The number of a bug stands above its test, in
`src/rehearse.bugs.test.ts`. The step of the [roadmap](roadmap.md) that fixes them says what the bugs share.

### Low

- **208. An `advance` passes a timer that a run beside it arms.** `fireBy` of `src/rehearse.ts` reads the programs in
  turn. A run may arm a timer in one already read, and the time then moves past it. Step 85 fixes it. The test is `fires
  at its time a timer that a run arms while it reads the timers`.
- **209. The rule on loops refuses a program that ends, where a resumption gives `unknown`.** A restart forgets the
  timers fired, since `unknown` may send an entity back to a state, and a `resume` gives `unknown` too and forgets
  nothing. `80d334b` brought it. Step 85 fixes it. The test is `passes a timer that fires again where unknown sent the
  entity back, at a resumption as at a restart`.
- **210. A test finds no work under a key that a run beside it replaces.** `machineOf` of `src/rehearse.ts` reads the
  storage and the runs of the process at two moments. Between a commit and the act on it they hold two incarnations, so
  `pending` dies and `underWay` gives null. Step 85 fixes it. The test is `a test finds the work under a key that a run
  beside it replaces, as pending reads it`.
