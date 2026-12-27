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

The tenth hunt, of 2026-12-27, found bugs 241 to 245 at `3f348b1`. The number of a bug stands above its test. The steps
of the [roadmap](roadmap.md) that fix them say what their cause is.

### Low

- **241. On PostgreSQL a server of an older release dies at each write, and does not stop, once a newer release has given
  `effecttea_entities` another name.** A write takes the lock of its entity before it reads the number of the launch. The
  key of that lock, `entityLock` of `src/storage/tables.ts`, names a table that a later release may rename. So a `send`
  dies of an `SqlError` in the place of `Unavailable`, and the end of an operation is tried again at each `retry`, with a
  warning each time. Nothing is lost. It is a regression of `c32c814`. No later release can mend it in a server of 0.1.0
  that runs, so step 137 fixes it before the release. The tests are two of `src/runtime.release.test.ts`, whose names end
  with `whatever the newer release names the tables of its own`.
- **242. A call begun in a process that has stopped waits for the transaction that holds its entity, and is refused only
  then.** `owned` of `src/process.ts` asks whether the process has stopped, and `owning` waits before it. A server that a
  newer launch replaced so holds a request for as long as the transaction lasts, where the newer server would answer it.
  It is what the fix of 239 left. Step 137 fixes it. The test is `a call that steps is refused at once in a process that
  has closed, though a transaction holds its entity`, of `src/runtime.transaction.test.ts`.
- **243. On PostgreSQL a transaction whose body goes on past a reading of a migrated table fails with an `SqlError`, and
  not with `Unavailable`.** The server refuses the rest of a transaction once a statement of it has failed, so the body
  fails by its next statement. The end of `transaction` in `src/process.ts` asks whether the process was replaced only
  where the transaction died. SQLite answers `Unavailable`. A body that reads and writes from two fibers meets it, or one
  that handles a defect. Step 137 fixes it. The test is `a transaction whose body handles such a reading, and fails by the
  statement after it, fails with Unavailable`, of `src/runtime.release.test.ts`.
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
