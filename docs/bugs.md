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
- A bug found is added under its severity, with the next number. The next number is 203.

## The list

The fourth hunt, of 2026-12-23, found bugs 189 to 202 at `de49a56`, by a reviewer for each of four areas. The session
that wrote them here ran each again. The number of a bug stands above its test, in `src/rehearse.bugs.test.ts`,
`src/runtime.bugs.test.ts`, `src/storage.bugs.test.ts` and `src/testing.bugs.test.ts`. The steps of the
[roadmap](roadmap.md) that fix them say what the bugs share.

### High

- **189. A rehearsal passes a timer that is armed again at the same time by the end of an operation.** `fireBy` of
  `src/rehearse.ts` holds the last firing of each key for one act alone. A payment that fails, and leaves the time of
  its next try as it was, passes any number of turns of `fire` and `answer`, or of `run` and `advance`. The runtime
  paid 441 times in 400 ms. Step 73 fixes it. The test is `a timer armed again at the same time by the end of an
  operation fails the test, by fire and by advance`.

### Medium

- **190. `resume` of a rehearsal passes a message that returns the same operation.** `answer` and `run` fail on it, by
  the check in `complete` of `src/rehearse.ts`. A resumption steps the completion that the suspension kept, and checks
  nothing. The runtime ran the operation 918 times in 300 ms. Step 73 fixes it. The test is `a resume whose message
  returns the same operation fails the test, as an answer does`.
- **191. An operation that a run stores beside a restart of a rehearsal is under way nowhere.** A process of a rehearsal
  holds the number `Infinity`, so the gate never refuses the older one. A step past its check of the phase commits once
  the new process has read what to restart. The operation starts at the entity's next transaction. Step 80 fixes it. The
  test is `an operation stored by a run beside a restart is under way after it, wherever a fiber yields`.
- **192. A drain lasts its whole time with no at-most-once operation under way.** `still` of `src/process.ts` ends only
  where no fact changed while it waited for the owners, and the start or the end of any run changes one. Three callers
  on PGlite are enough. `9ccaf2c` brought it. Nothing is lost, and each planned stop of a busy server waits in vain. The
  owners are also waited for in turn, so ten callers that never pause add seconds. Step 74 fixes it. The test is `a
  drain waits for no operation that may run again, beside entities that go on starting some`.
- **193. A query by a number misses rows on an older SQLite, and a pager may give one row for ever.** A row's number is
  read off its digits by `json_extract`, and `bound` of `src/storage/projections.ts` binds the double itself. SQLite
  3.46.1 misreads the last bit of 78 numbers in 300,000 of six decimals, such as `109.336036`. The SQLite of the pinned
  Bun, 3.54.1, misread none. Step 75 fixes it. The test is `SQLite compares a number as it reads the number of a row,
  off its digits`.

### Low

- **194. A run of a rehearsal that the test interrupts sends from its finalizers.** Only a send with no reply ends the
  `Life` of a run in `src/rehearse.ts`. Step 80 fixes it. The test is `a run the test interrupts sends nothing from its
  finalizers, as one a restart interrupts`.
- **195. `projectionViolations` passes a message that its schema refuses.** `send` of `src/process.ts` encodes the
  message before the step, and `candidate` of `src/machine.ts` does not. A boundary refuses such a message first, so it
  is Low. Step 76 fixes it. The test is `projectionViolations names a message that its schema refuses, as the send of it
  dies`.
- **196. `projectionViolations` throws an error around the defect of the program.** `candidate` lets out the private
  `Defect` of `src/machine.ts`, which `defectOf` unwraps elsewhere. `cdd09d6` brought it. Step 76 fixes it. The test is
  `projectionViolations throws the defect the runtime fails the step on, and no error around it`.
- **197. A migration of `rejection` counts as recorded by a case that holds null.** No such migration is given null, so
  the case records nothing of it. Step 76 fixes it. The test is `a migration of rejection whose only case holds null is
  unrecorded`.
- **198. A projection whose schema encodes to another JSON compiles.** With `Schema.NumberFromString`, `read` gives
  `1` and the outbox holds `"1"`, where the design says that they read one shape. Step 76 fixes it by a type, and the
  test then turns to a `@ts-expect-error`. The test is `a projection reads the same in the outbox and by read`.
- **199. A process that a newer launch stopped goes back to `Closing` as its scope closes.** `halt` of `src/process.ts`
  writes the phase whatever it was. For as long as the drain, a commit that answers late is acted on, and `readAfter`
  waits where it should fail. Step 74 fixes it. The test is `a process a newer launch stopped stays stopped as its scope
  closes, and acts on no commit`.
- **200. A session of PostgreSQL that ends between two statements gives a defect.** The next statement fails with an
  error of Effect that has no code and is not retryable, so `passes` of `src/storage/tables.ts` does not know it. It is
  seen in a transaction that the caller holds open. It is
  [Effect-TS/effect#11709](https://github.com/Effect-TS/effect/issues/11709), mended in 4.2.2. Step 78 fixes it. The
  test is `a reading fails with Unavailable where the session ended between two statements of its transaction`.
- **201. `effecttea_waiting` keeps a row for each run that ended, while its receiver is suspended.** A step and a sweep
  delete what an ended run left in `effecttea_replies` and `effecttea_answers`, and not there. A runner that bounds its
  wait and tries again adds a row at each try. Step 75 fixes it. The test is `the waits of runs that ended leave the
  storage while their receiver is suspended`.
- **202. A launch that dies on a name of the application leaves `effecttea_migrations`, which holds back a launch in
  another schema.** `Migrator` makes that table before its transaction. The launch in a schema put in front then dies,
  and says that the tables are in the older one. Step 75 fixes it. The test is `a launch that died on a name the
  application holds holds back no launch in another schema`. Effect needs no report of it: its documentation puts only
  the migrations in the transaction, and its next run uses the empty table.
