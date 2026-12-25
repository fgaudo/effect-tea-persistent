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
  and the step that analyses the report adds it here. The next number is 232.

## The list

The seventh hunt, of 2026-12-25, found bugs 219 to 230 at `d946323`, and its analysis found 231. All show in
`runtime.transaction`, save 229. The number of a bug stands above its test. The tests of 219, 220, 225, 226 and
231 need a server in `POSTGRES_URL`. The steps of the [roadmap](roadmap.md) that fix them say what the bugs share.

### Medium

- **219. What a transaction left on an entity waits for another entity of it, which another transaction holds.** The
  steps owed after a transaction are taken one after the other, by `visiting` of `src/process.ts`, and nobody tells the
  waker of them. So an operation does not start, a timer does not ring and a reading is not answered, for as long as the
  other transaction is open. Nothing is lost. Step 100 fixes it. The tests are three of
  `src/runtime.transaction.pool.test.ts`, whose names end with `though another transaction holds another entity of the
  first`.
- **221. A reading that dies or is given up within a transaction undoes a row that another fiber of the body wrote, and
  the transaction commits.** `snapshot` of `src/storage/held.ts` opens a savepoint for `query`, `inspect` and
  `suspended`. The row was lost in 30 tries of 30. The cause is older than `runtime.transaction`. Within the client's
  own `withTransaction` it is what a savepoint of Effect's does, and no bug. Step 101 fixes it. The tests are two of
  `src/runtime.transaction.test.ts`: `a reading that dies within a transaction undoes no row that another fiber of the
  body wrote, or fails it`, and the same for one `that is given up`.
- **222. A call that a body leaves to the client's `afterCommit`, on an entity the transaction joined, never ends.** The
  client runs its callbacks before its transaction returns. The process ends the wait for the transaction only after
  that, so the call and the transaction wait for each other. No later call steps the entity either. Step 100 fixes it.
  The tests are two of `src/runtime.transaction.test.ts`, whose names end with `that a body leaves to run after the
  commit, by the client’s afterCommit, ends`.

### Low

- **220. A reading that waits is not told of a transaction that committed, while another one holds its entity.** The
  step owed after the transaction tells it, and that step waits. Step 100 fixes it. The test is `a reading ends once a
  transaction has committed, though another transaction holds its entity since`, of
  `src/runtime.transaction.pool.test.ts`.
- **223. A transaction dies on a client that renames the columns of its results.** The end of a transaction reads the
  launch by the launcher's client as it is, where every other statement runs without its transforms. `snakeToCamel`
  changes no column that is read there, and `snakeToPascal` does. Step 101 fixes it. The test is `a transaction commits
  on a client that renames the columns of its results`, of `src/runtime.transaction.test.ts`.
- **224. An entity called within a transaction of another runtime on the same client fires its timers no more.** A door
  is found by the client's transaction, whichever process opened it, and that process forgets the entity in its own
  facts alone. Step 101 fixes it. The test is `a call within a transaction of another runtime on the client is refused,
  and its entity goes on firing its timers`, of `src/runtime.transaction.test.ts`.
- **225. A process that a newer launch replaced commits the rows of a transaction at `REPEATABLE READ`.** The end reads
  the launch from the snapshot of the body. A joined call refuses that level, and a transaction with no call does not.
  Step 101 fixes it. The test is `a transaction that its caller set at REPEATABLE READ, and that a newer launch
  replaced, stores no row`, of `src/runtime.transaction.pool.test.ts`.
- **226. A transaction left open beside a `reindex` holds back the timers of every entity.** A page of `reindex` holds
  the rows of its entities while it waits for one more, and holds no lock that the waker tries. So the waker waits for
  a row. It is Low, since it takes a `reindex`, a transaction on an entity of its page and a timer of another one, all
  at once. Step 102 fixes it. The test is `a transaction left open beside a reindex holds back no timer of an entity
  that neither holds`, of `src/runtime.transaction.pool.test.ts`.
- **227. A rehearsal never ends beside a transaction that its test left open, and hides what the test failed with.** The
  end of the scenario takes a turn, whose lock the transaction holds. A `restart` waits so too. Step 103 fixes it. The
  tests are two of `src/rehearse.transaction.test.ts`: `a scenario that fails beside a transaction left open ends, and
  tells what it failed with`, and `a restart undoes a transaction left open, and so does the end of the scenario`.
- **228. A rehearsal never ends where a body leaves a call to the client's `afterCommit`.** The call is an act of its
  own, and waits for the lock that the transaction holds until its callbacks have run. Step 103 fixes it. The test is `a
  call that a body leaves to run after the commit, by the client’s afterCommit, is an act of its own`, of
  `src/rehearse.transaction.test.ts`.
- **229. A resumption that the test gives up leaves an entity suspended, and nobody is told.** `resuming` of
  `src/rehearse.ts` holds the suspension told once the answer is made, though no one hears it. `785ea7c` left this way
  in out. Step 103 fixes it. The test is `a suspension that a resumption given up could not tell is told by the end of
  the scenario`, of `src/rehearse.turns.test.ts`.
- **230. Messages rejected within transactions count as timers armed, and fail a program that ends.** A joined call
  activates its entity each time, and tells of each stored timer as armed. The rule on loops counts what it is told of,
  and not the timers. Step 103 fixes it. The test is `a timer that stands armed while a thousand messages are rejected
  within transactions counts once`, of `src/rehearse.loops.test.ts`.
- **231. A launch passes a transaction that is about to commit, where a fiber that its body left rolls back a
  savepoint.** PostgreSQL lets go of a lock taken since a savepoint that is rolled back, and the end of a transaction
  shares the launch's lock beside such a savepoint. So a replaced process may store a step that the newer one has looked
  for already. Step 101 fixes it. The test is `a launch waits for a transaction that is about to commit, though a fiber
  that its body left rolls back a savepoint`, of `src/runtime.transaction.pool.test.ts`.
