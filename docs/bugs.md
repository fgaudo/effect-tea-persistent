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
- A bug found is added under its severity, with the next number. The next number is 218.

## The list

The sixth hunt, of 2026-12-24, found bugs 213 to 217 at `ab3b76e`, by a reviewer for each of four areas. The session
that wrote them here ran each again. The number of a bug stands above its test, in `src/rehearse.bugs.test.ts`. The
step of the [roadmap](roadmap.md) that fixes them says what the bugs share.

### Low

- **215. `run` by a key finds no work, though another act only replaced it.** `run` of `src/rehearse.ts` finds the work
  under the key in one act, and begins the run in another. An act of another fiber that comes between the two moves the
  key to its next incarnation. `answer` and `fire` do both in one act. Step 90 fixes it. The test is `runs the work
  under the key, though another fiber of the test replaces it as the run begins`.
- **216. A retry given its stored reply hides a loop from a rehearsal.** The rule on loops forgets the timers fired at
  each reply `Accepted`, and the machine gives the same output for a reply it had stored. So a test that retries one
  request at each lap passes a program that the runtime runs round without end. Step 90 fixes it. The test is `fails the
  test though a retry was given its stored reply between the two`.
- **217. A suspension that a send of a run caused fails an act of another fiber.** What fell is held for the whole
  world, and the next act to end takes it. A send of a run steps its receiver outside any act, so an act taken before
  the run ends fails in its place, and the run does not say why it failed. It was an open question until a test showed
  it. Step 90 fixes it. The test is `fails the run, and no act that another fiber takes before the run has ended`.
