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
  and the step that analyses the report adds it here. The next number is 261.

## The list

The twelfth hunt, of 2027-01-01, found bugs 258 to 260 at `63dd628`. The number of a bug stands above its test. The steps
of the [roadmap](roadmap.md) that fix them say what their cause is. The half of 258 by a `send` is a regression that no
release holds.

### Low

- **258. An `advance` of a rehearsal passes a timer that is due, where the act before it stopped between two pages of
  timers.** Each entity of the first page has two timers due at one time, and the database fails their steps, so the act
  stops past that page. A `transaction` or a `send` then takes the step that is owed, and fires one of the two. The next
  act goes on from the second page, and the time passes the other timer. It takes 256 entities of one program, a whole
  page. Step 154 fixes it. The tests are two of `src/rehearse.acts.test.ts`, whose names begin with `leaves the other
  timer of its entity due at its time`.
- **259. In a rehearsal, a `run` called again after the database failed its end may apply its message twice.** The
  process keeps the end of the first run, as on the runtime, and any step of the entity takes that end along. The
  receivers then forget the replies that they kept for the run. So what the runner sends when it is called again is
  applied a second time. The runtime takes the step of the end again, and calls no runner twice. 0.1.0 has the bug too.
  Step 154 fixes it. The test is `is taken again by a run of its operation, which calls no runner twice`, of
  `src/rehearse.acts.test.ts`.
- **260. On PostgreSQL a launch serves older tables in silence, where its `search_path` names first a schema whose
  tables its role may not use.** An application that moved its tables to another schema, and left the old ones behind,
  meets it once the grant of `USAGE` is lost, as after a restore. The server starts on the old tables, and their timers
  and operations run again. `createTables` and `check` pass over the schema alike. 0.1.0 has the bug too. Step 155 fixes
  it. The test is `is told that it may not use the schema that its search_path names before other tables`, of
  `src/storage.test.ts`.
