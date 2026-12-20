# Bugs

The bugs open on `main`, by number. A document cites a bug by its number, as `bug 96`. A number is never given
again, so a bug that leaves this file leaves a gap in the list. Git keeps the bugs that left, and the tag
`pre-restart` keeps the list as it was before the restart.

## How a bug is kept

- Each bug has a `test.failing` on `main`, named in its entry, so that `bun test` passes while the bug holds and fails
  once a change fixes it. The fix makes that test a `test`.
- The agent that fixes a bug chooses its fix by the values of [`AGENTS.md`](../AGENTS.md), and says the choice in a
  line of the commit.
- A bug fixed leaves this file in the commit of its fix. A bug whose piece of the library goes leaves with it.
- A bug found is added at the end, under the next number. The next number is 132.

## The list

- **130. A droppable run that a step drops between the check and the record of its fiber runs on.** After a
  commit, `inEntity` of `src/runtime.ts` checks that the process still holds the run a step started, forks the run's
  fiber, and records the fiber in the run, in three steps of Effect. A fiber may yield between any two of them, at
  the end of its budget. A step of the same entity that drops the run there releases a run with no fiber, and
  interrupts nothing, so the run goes on until it ends or the process stops. The design says that the runtime
  interrupts a droppable operation a step drops. The run acts on nothing, and its end is stepped by no one. The
  test `a step that drops a droppable run at any yield of the step that starts it leaves no run of it` of
  `src/runtime.interruption.test.ts` holds it, and fails at the yields 232 and 233 of its sweep on 2026-12-21.
- **131. Two deploys of one name at once are both taken.** `deployed` of `src/runtime.ts` checks that the name is
  not deployed, then reads the database, and registers the deployment after it. Two deploys that yield between the
  check and the registration both pass, and the second replaces the first. The process then runs two wakers, two
  looks and two sweeps of the program, and a reading that waits on the first handle hears a step of the second
  only at a look. On 2026-12-21 it was seen on SQLite with fibers that yield after each step, and not with Effect's
  own budget on SQLite or PGlite, which answer with no wait. A server answers on the network, where the read
  yields, and no test ran there. The test `two deploys of one name at once deploy the program once, and the other
  is refused` of `src/runtime.interruption.test.ts` holds it.
