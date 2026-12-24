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
that wrote them here ran each again. The number of a bug stands above its test, in `src/runtime.bugs.test.ts`,
`src/storage.bugs.test.ts`, `src/rehearse.bugs.test.ts` and `src/testing.bugs.test.ts`. The steps of the
[roadmap](roadmap.md) that fix them say what the bugs share.

### Medium

- **203. A planned stop with time left gives `unknown` to an operation that never ran.** `drained` of `src/process.ts`
  finds no at-most-once run, waits for the steps under way, and looks once more. A step that begins during that wait,
  as the end of another operation, is not waited for. It passes the check of the phase, commits its at-most-once
  operation once the process has closed, and starts nothing. A step of a caller does the same. `e99476b`, the fix of
  192, made it more common. Step 83 fixes it. The test is `a planned stop gives no unknown to a mail that the end of
  another operation starts within the drain`.
- **204. A call within an `Effect.tx` of the caller loses a timer, or never ends.** The signals of `src/process.ts` are
  `TxRef`s, so what a call tells joins the caller's transaction. Where that transaction runs again, the waker is not
  told of the timer, and the retried `send` is given the stored reply. A `readAfter` there waits for ever. `outside` of
  `src/storage/tables.ts` refuses a transaction of the client alone. Step 84 fixes it. The tests are `a timer armed by a
  send in a transaction of TxRefs that runs again rings` and `a reading that waits in a transaction of TxRefs ends at
  the step of its entity`.
- **205. A launch on PostgreSQL waits for the end of a `pg_dump`, though every table is made.** `Migrator` of Effect
  takes `LOCK TABLE … IN ACCESS EXCLUSIVE MODE` before it looks for a migration to run, and any open transaction that
  read the table holds it back. After a planned stop no process serves until then. Step 84 fixes it. The test, on a
  server alone, is `a launch on tables that are made does not wait for a reader of the database, as pg_dump`.

### Low

- **206. A scope closed within a transaction of the client hangs where a run ends meanwhile.** On a client of one
  connection the closing holds the connection, and waits for the step of the end of the run, which waits for the
  connection. The time of the drain does not bound it. Step 83 fixes it. The test is `a scope closed within a
  transaction of the client closes, though a run ends meanwhile`.
- **207. A deploy that a newer launch refuses leaves its sweep asleep until the next interval.** On SQLite the first
  round of the waker runs on the stack of the deploy. Where the gate refuses it there, the process stops its fibers, and
  `deploy` of `src/runtime.ts` forks the sweep after. Step 83 fixes it. The test is `a deploy that a newer launch
  refuses leaves no fiber asleep`.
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
- **211. A launch says that the tables are not made, though their owner made them as it looked.** `migrate` of
  `src/storage/tables.ts` turns the refusal of the first `CREATE TABLE` into a defect, before `Migrator` looks for its
  table again. `07c562c` brought it. Step 84 fixes it. The test, on a server alone, is `a launch by a role that only
  reads and writes rows finds the tables the owner makes as it looks`.
- **212. A migration that gives `NaN` passes its recorded case and `check`.** A value read from a row is decoded, and
  nothing checks that JSON holds what the migration gave. Every message to the entity then dies, since its next state
  holds the same number. Step 84 fixes it. The test is `a migration that gives what JSON does not hold is told by its
  case, and by a check`.
