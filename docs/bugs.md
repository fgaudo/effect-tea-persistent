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
  and the step that analyses the report adds it here. The next number is 237.

## The list

The eighth hunt, of 2026-12-26, found bugs 233 to 235 at `a02462a`, and the review of its analysis found 236. The number
of a bug stands above its test. The steps of the [roadmap](roadmap.md) that fix them say what their cause is.

### Low

- **233. A restart of a rehearsal beside a run that is in a transaction does not cut the run.** `killing` of
  `src/rehearse.ts` undoes the transaction and tells the run of it, and only then ends the process. So the run ends as if
  by itself. Its entity is suspended, or, where the runner handles the failure, takes a completion that the runtime would
  never record, and nobody is told. A finalizer of the runner sends. A deploy, and a run with `crash`, do the same.
  `e6d2d92` brought it, with the fix of 227. It is Low, since it takes a runner that opens a transaction, which no page
  shows, and a test that ends the process within it. Step 108 fixes it. The tests are seven of
  `src/rehearse.transaction.test.ts`: six whose names end with `and leaves its operation under way`, and `a run that a
  restart cuts in its transaction sends nothing from its finalizer`.
- **234. A rehearsal never ends where a transaction is asked for as an act ends the process.** The act undoes the
  transactions asked for before, and then waits for its turn. One asked for between the two may take the turn, and keep
  it. The caller of a transaction undone may ask so, and another fiber within a few yields. It is Low, since the
  transaction must be one that nobody ends. Step 108 fixes it. The tests are three of `src/rehearse.transaction.test.ts`:
  two whose names begin with `a restart and the end of the scenario come, though`, and `two acts end the process at once,
  though another fiber asks for a transaction that never ends`.
- **235. A `check` within a transaction undoes a row that another fiber of the body wrote, and the transaction
  commits.** `check` reads each entity in a savepoint, by `examine` of `src/storage/entities.ts`. It rolls the savepoint
  back where it is given up, and where it finds an entity that no migration reads, though it then ends well. Nothing tells
  the door of it. It is bug 221 by another way in, as old as `runtime.transaction`. That one was Medium. This one is Low,
  since a `check` comes before a deploy, and has no known use within a transaction. Step 109 fixes it. The tests are two
  of `src/runtime.transaction.test.ts`, whose names begin with `a check that` and end with `or fails it`.
- **236. A run with `crash` whose process has ended undoes the transactions of the next process.** The run undoes them as
  it asks for its turn, and sees only in that turn that its process has ended. So it ends no process, but a run of the
  next one loses its transaction, and its entity is suspended. It is Low, since another fiber must restart the world, and
  begin a transaction, in the few yields between the end of the runner and that turn. `e6d2d92` brought it too. Step 108
  fixes it. The test is `a run with a crash whose process a restart has ended undoes no transaction of the next process`, of
  `src/rehearse.transaction.test.ts`.
