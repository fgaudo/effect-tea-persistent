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
`runtime.transaction`, save 229. The number of a bug stands above its test. The test of 226 needs a server in
`POSTGRES_URL`. The steps of the [roadmap](roadmap.md) that fix them say what the bugs share.

### Low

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
