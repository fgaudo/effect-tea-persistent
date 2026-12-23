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
- A bug found is added under its severity, with the next number. The next number is 189.

## The list

The third hunt, of 2026-12-23, found bugs 177 to 187 at `7823bd3`, by a reviewer for each of three areas. The session
that wrote them here ran each again, and found 188 beside 185. The number of a bug stands above its test, in
`src/runtime.bugs.test.ts`, `src/rehearse.bugs.test.ts` and `src/testing.bugs.test.ts`. The steps of the
[roadmap](roadmap.md) that fix them say what the bugs share.

### High

- **177. `fire` passes on a timer that the runtime fires for ever.** `fireBy` of `src/rehearse.ts` ends as the timer it
  was given fires, before that timer is due again. So a step that forgets to move the time, and arms the timer again at
  the same time, passes a test by `fire`. `advance` fails on it. The runtime fired it 389 times in 280 ms. Step 69 fixes
  it. The test is `fire fails on a timer whose step arms it again at the same time, as advance does`.

### Medium

- **178. `resume` of a rehearsal hides the suspension it causes.** The activation succeeds, so the answer is `Resumed`,
  and the message the entity died on then suspends it again. `forgive` of `src/rehearse.ts` drops every suspension of
  the entity, though only the answer `StillSuspended` tells one. So a fix that does not work passes its test. Step 69
  fixes it. The test is `resume fails where the message the entity died on suspends it again`. Drawn worlds find it.
- **179. `settled` ends while a commit has stored an operation that the process has not heard of.** On a pool another
  connection reads a commit before the fiber that made it does. Once a fire commits, its timer is due no more, and no
  fact of the process says that a run comes, until `acted` of `src/process.ts`. `settled` looks in that gap and ends. A
  client whose commits answer late stands for a pool in the tests. Step 68 fixes it. The tests are `settled waits for
  the run that a fire has stored, where the process has not heard of the commit` and `settled called once a reading
  shows what a fire left waits for the run the fire stored`. Drawn worlds find it.
- **180. A run of a rehearsal with no reply sends from its finalizers.** `Unanswered` interrupts the runner while its
  process goes on, so the release of what the runner acquired sends. The runtime goes on waiting, and a closing
  interrupts that send. So the world shows a message the runtime never sent. Step 69 fixes it. The test is `a run with
  no reply sends nothing from its finalizers, as on the runtime`. Drawn worlds find it.
- **181. `projectionViolations` passes an action whose step dies.** It takes a message that `update` does not reject for
  one that is accepted. The step also dies where the next state drops an operation under way, or where `work`, `project`
  or a schema dies on it. Step 70 fixes it. The test is `projectionViolations names an action the projection allows and
  the step dies on`.

### Low

- **182. `world.create` may give an entity that a run created with other flags.** It reads that no entity is stored,
  then creates one, and does not look at the answer `AlreadyExists`. A run steps outside the lock of the acts, so its
  creation may come between. Step 69 fixes it. The test is `a creation of the test fails where a run created the entity
  first, wherever a fiber yields`.
- **183. A rehearsal may call an at-most-once runner once its `unknown` was told.** `run` of `src/rehearse.ts` finds the
  operation in an act, and reads the process after that act. A restart may come between the two. Step 69 fixes it. The
  test is `an at-most-once runner is not called once unknown was told, wherever a fiber yields`.
- **184. An at-most-once operation that never started may be given `unknown`, in the process that goes on.** It takes
  two ends in one transaction, of which one stores the operation and the other suspends the entity, and a commit given
  as failed. The process holds no run of the operation, which is also how it holds one that died behind a suspension. So
  the resumption cannot tell the two apart, and `unknown` is the safe answer. Step 68 says so in the design. The test is
  `an at-most-once operation of a commit given as failed, which also suspended the entity, runs at the resumption in the
  process that goes on`.
- **185. A projection nested too deep wedges its entity.** `shownOf`, `encodeWork` and `keyBy` of `src/machine.ts` order
  the fields of a value outside `byProgram`. From about 13,500 objects one in another the stack overflows there, and not
  in the schema before. The throw is then no defect of the program, and suspends nothing. Step 70 fixes it. The test is
  `a projection too deep to compare suspends its entity, as one too deep to encode does`.
- **186. `migrationViolations` throws where a migration throws a value no text shows.** `refusalOf` of `src/program.ts`
  calls `String`, as `textOf` of `src/machine.ts` did before bug 144. Step 70 fixes it. The test is `a migration that
  throws a value no text shows is a violation, as any migration that throws`.
- **187. Entities whose steps go on failing in the database hold back the steps owed behind them.** `guarded` of
  `src/process.ts` writes the time of the retry in place, so an entity that fails keeps its place before the others.
  Where more than 16 fail, and a round of their failures lasts longer than `retry`, no round goes past them. Step 68
  fixes it. The test is `a deploy restarts an entity though the restarts of 24 others go on failing in the database`.
  `src/runtime.loops.test.ts` finds it too, by `the steps owed: a restart is taken within three rounds, though the 24
  before it go on failing`.
- **188. The end of a run that no step can take is told to no one.** The step of the end dies, as on a row no version
  reads, and `life` of `src/process.ts` ends with it. Nothing is logged, the entity waits for ever, and so does
  `settled`. A drain waits its whole time for a run that has ended. The waker logs such a death and passes the entity
  over, by `guarded`. Step 68 fixes it. The test is `a run whose end no step can take is told in the log, and settled
  ends`.
