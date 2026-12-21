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
- A bug found is added at the end, under the next number. The next number is 133.

## The list

- **132. A droppable run that a process holds, and that is no longer stored, runs on.** A process acts on what its
  own step changed, by the outputs `Started` and `Disarmed`. So a drop it did not act on never reaches it. Two
  things leave it so. A step of another runtime on the database drops the run. Or a step of the process's own
  commits and does not act, as a commit given as failed that committed. The next step of the entity gives `meet` of
  `src/machine.ts` the run held. `meet` asks that each stored key runs or is queued, and never that each run held is
  still stored, so the step disarms nothing, and the run goes on until it ends or the process stops. The design says
  that the runtime interrupts a droppable operation a step drops. The run acts on nothing, and the machine drops
  its end. A run that never ends is held for ever, and `settled` never ends in that process. The crossings `another
  runtime at each yield of a step` of `src/runtime.interruption.test.ts` found it on 2026-12-21, and leave it out
  with `beside` of `broken`, which its fix narrows. Two tests of `src/runtime.test.ts` hold it, one for each cause:
  `a droppable operation another runtime dropped is interrupted at the next step of the process that runs it`, and
  `a droppable operation dropped by a step that committed and did not act is interrupted at the next step`.
