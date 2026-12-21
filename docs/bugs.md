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
- A bug found is added at the end, under the next number. The next number is 134.

## The list

- **133. A droppable run that a step whose commit was given as failed dropped runs on, where no other step comes.** A
  process stops a droppable run that no stored key holds only after a commit of its own on the entity. A caller's
  transaction is not tried again, and a caller given the failure may not send again. Then nothing steps the entity in
  that process, the run goes on until its end, and `settled` waits for it. A subscription is a droppable run that
  never ends. A review of step 31 found it on 2026-12-21. The test `a droppable operation dropped by a step whose
  commit was given as failed stops with no other step` of `src/runtime.test.ts` holds it.
