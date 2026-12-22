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
  has none. The form of either is in `forms` of [`scripts/worlds.ts`](../scripts/worlds.ts), and the fix takes it out.
- The agent that fixes a bug chooses its fix by the values of [`AGENTS.md`](../AGENTS.md), and says the choice in a
  line of the commit. A bug is fixed where its cause goes. The step of the [roadmap](roadmap.md) that holds a bug
  names the cause the bug shares with others. A third bug of one cause gets no fix of its own: a step takes out or
  replaces what the cause comes from.
- A bug fixed leaves this file in the commit of its fix. A bug whose piece of the library goes leaves with it.
- A bug found is added under its severity, with the next number. The next number is 159.

## The list

A hunt of 2026-12-22 found every bug below, at `7a3e5e5`, with a reviewer for each area. Each was run again by the
session that wrote it here. PostgreSQL was PGlite throughout, so no bug was seen on a server. The number of a bug
stands above its test, in `src/runtime.bugs.test.ts` for 135 to 144, `src/rehearse.bugs.test.ts` for 145 to 151, and
`src/storage.bugs.test.ts` for 152 to 157. Drawn worlds found 135, 142 to 148, 150 and 157 again, and the search of
orders, `bun run test:orders`, found 138 and 151.

### High

- **135. Two readings that wait on one entity hang the process, on SQLite.** `wake` of `src/runtime.ts` goes through
  the live set of the signals. A reading woken reads on the same stack, finds no step past its own, and enlists a new
  signal in that set, so with two readings the loop never ends. It takes two calls of `readAfter` past a step not
  reached, which a client may ask for, or two readings beside a commit given as failed that left the projection. The
  fix goes through a copy of the set. The test is `two readings that wait past a step not reached leave the process
  running once the entity steps`.
- **136. A chain of operations that end at once stops in silence, on SQLite.** The step that ends an operation forks
  the next one on its own stack, in `acted` of `src/runtime.ts`. A chain whose runners and statements are synchronous
  nests, and near 3,900 operations the stack overflows. The entity then waits for another message, with nothing
  logged, or is suspended on the `RangeError`. Before that the host runs nothing else: a chain of 1,000 creations
  held it for half a second. The fix starts a run on a stack of its own, and keeps the finalizers of a run standing
  before any interruption. The test is `a chain of operations that end at once goes on to its end`.
- **137. An operation may send within a transaction of the runtime's client.** `checked` of `src/runtime.ts` refuses
  such a call of a handle, and `requested` of `entitiesOf` does not. If the transaction rolls back, the receiver
  stored nothing and its operation has run. If the receiver is suspended, the run waits with the transaction open,
  and on one connection no other entity steps. The fix refuses the call as the operation's defect. The test is `an
  operation that sends within a transaction of the client starts no work of a step the transaction rolls back`.
- **142. A timer past the last date of a `DateTime` is stored and never read back.** `checkWork` of `src/machine.ts`
  asks that the time be whole, not that it be a date. A caller's message that arms a timer 100,000,000 days ahead is
  answered `Accepted`. Every later call on the entity then dies, `resume` and `inspect` too, `suspended` does not
  list the entity, and the next `deploy` of the program dies where the entity holds an operation. Past 2^53
  milliseconds the table refuses the row, and a step of the entity's own work is tried again for ever. The fix refuses
  a time beyond 8.64e15 milliseconds as a defect. The test is `a timer armed past the last date of a DateTime leaves
  its entity answering`.
- **143. A value whose schema does not decode what it encoded is stored and never read back.** `admitted` of
  `src/machine.ts` encodes the state and its work, and decodes nothing. `Schema.DateTimeUtcFromMillis` encodes a date
  out of range and refuses it back, so a state that holds one has the consequences of bug 142. The fix decodes what a
  step encoded, as `replied` does for a rejection's reason, and measures what that costs a step. The test is `a state
  whose schema does not decode what it encoded leaves its entity answering`.
- **145. `advance` passes over a timer that a new version moves later.** `fireBy` of `src/rehearse.ts` reads the next
  time before the fire that activates the entity, and the activation arms the timer anew. So after a deploy that moves
  a deadline from 10 minutes to 20, `advance` by 60 fires nothing, and a test that nothing expired passes. The runtime
  fires it at minute 20. The fix reads what is due again once an entity that was ready fired nothing. The test is
  `advance fires at its time a timer a new version moves later`.
- **146. A runner that handles defects is given the rehearsal's own.** In a rehearsal a send to a suspended receiver
  dies of `Unanswered` inside the runner, in `answered` of `src/runtime.ts`. A runner with `Effect.catchDefect` takes
  it for the receiver's defect and completes, where the runtime waits for the resumption. The fix ends the run beside
  the runner, not through it. The test is `a runner that handles a defect is given none by a receiver that is
  suspended`.

### Medium

- **138. Two commits of one request that fail out of order leave an operation that never runs.** A retry claims the
  run that the first step claimed, in `unclaim` of `src/runtime.ts`. If the first failure is heard of first, the
  second one puts back the first step's dead record, and the step the waker owes finds the operation running. A pool
  is needed, and a client whose transactions fail as told stands for one in the test. The fix voids the record that a
  later claim replaced. The test is `an operation runs where two commits of one request fail, and the first one is
  heard of first`.
- **139. The timers of one entity that catch up hold back every other timer of the program.** `waking` of
  `src/runtime.ts` fires one entity until nothing of it is due. An entity armed each second from the time before, after
  a day without the process, fires thousands of times while no other timer does. The fix fires one timer of each entity
  in a round, and does not begin each round at the lowest id. The test is `a timer of one entity that catches up on a
  day holds back no timer of another`.
- **147. A restart, a deploy or a crash during a run of a rehearsal suspends the entity of the run.** The run in
  `src/rehearse.ts` keeps the process it began in, whose next send dies with `the runtime has closed`, and that death
  is stepped on the new process. In the runtime the operation runs again. The fix steps nothing for a run whose process
  was replaced. The test is `a restart while a runner is between two sends leaves its operation under way`.
- **148. `answer` and `run` say `Dropped` of a completion that is kept.** `outcome` of `src/rehearse.ts` knows only
  what was delivered, and a completion of a suspended entity waits behind the message it is suspended on. A run
  that dies while its entity is suspended is told `Dropped` too, where the resumption runs it again: the form of
  `scripts/worlds.ts` leaves that path in, so a search without the form may still show the bug. The fix tells them
  apart. The test is `an answer kept behind the message an entity is suspended on is not told as dropped`.
- **152. `reindex` of a process whose launch is behind undoes the newer version's.** `reindex` of
  `src/storage/projections.ts` reads no launch, where a step does. So the older process writes its rows, without the
  new index, and answers that it wrote them. The fix reads the launch in the transaction of each write. The test is
  `reindex of a process whose launch is behind writes no row over the ones of the newer version`.
- **155. Each reading of the due timers walks every entity of the program.** `onHold` of `src/storage/entities.ts`
  lists the suspended entities, and no index covers `suspended_on`. On SQLite the reading also walks every timer
  stored. With 100,000 entities at rest a reading took 53 ms on SQLite, which holds the process, and 15 ms on PGlite.
  A partial index of the suspended entities took the first cost out, and `NOT EXISTS` with an index on `(name, due)`
  took out both. The test is `the reading of the due timers walks neither the entities of the program nor its timers`.
- **156. A client that renames its columns stores an entity that no call can step.** With `transformResultNames`,
  `launch`, `deploy` and `create` succeed, and each later step dies on a missing `suspended_on`. The fix has the
  storage run on `sql.withoutTransforms()`, which a probe ran on both dialects. The open question on
  `transformQueryNames` may go with it. The test is `a client that renames the columns of its results serves an
  entity, or is refused at the launch`.

### Low

- **140. A timer fires late by as long as the host was suspended.** `waking` of `src/runtime.ts` sleeps until the next
  timer at once, and a sleep counts no time while the host is suspended or its clock is set forward. Before the
  restart the clock was read again each hour, and nothing says why that went. The fix bounds the sleep. The test
  is `the waker reads the clock again within an hour, however far the next timer is`.
- **141. A deploy given up during its restarts leaves operations stopped.** `deploy` of `src/runtime.ts` runs
  `restarting` on its caller's fiber. A caller that gives up while the database is down leaves the program deployed,
  and the operations not restarted yet wait for the next process. The fix runs the restarts on a fiber of the
  runtime. The test is `a deploy given up while its restarts wait on the database runs again every operation
  interrupted`.
- **144. A defect whose value no text shows wedges its entity in silence.** `render` of `src/machine.ts` calls
  `String`, which throws on an object with no prototype, as the `groups` of a match. The entity is not suspended, no
  call of it succeeds, and nothing is logged. The fix gives such a value a text of its own. The test is `an operation
  that dies of a value no text shows suspends its entity`.
- **149. A send by a reference to a program the world does not run skips the rules of a request.** `timedEntities` of
  `src/rehearse.ts` answers `NotFound` itself, so a name used twice passes, and the answer is not kept for the run
  after a crash. The fix takes that answer out, and the send fails the run as `create` does. The test is `a run that
  sends twice under one name dies, by a reference to a program the world does not run too`.
- **150. An entity no migration reads stops the time of a rehearsal's world.** `fireBy` of `src/rehearse.ts` ends at
  the first fire that dies, where the waker passes over the entity. A `deploy` that dies the same way leaves the
  programs after it without their restarts. The fix goes on, and fails the act at its end. The test is `an entity
  whose state no migration reads holds back no timer of another entity`.
- **151. Two requests at once that are the first to reach a program may fail as deployed already.** `deployedAs` of
  `src/rehearse.ts` looks, yields and deploys. It fails where a fiber yields within a few operations, and never did in
  300 runs at Effect's default. The fix looks and deploys under a lock. The test is `two requests at once are the first
  to reach a program, wherever a fiber yields`.
- **153. On SQLite two names of an index that differ by case make one index.** SQLite compares the names of indexes
  without case, so `CREATE INDEX IF NOT EXISTS` of `src/storage/projections.ts` skips the second. An index renamed
  from `duedate` to `dueDate` is never made, and its queries read every row. The fix makes the name on SQLite tell the
  case. The test is `two names of an index that differ by case make two indexes on SQLite`.
- **154. An index named `null` holds nothing on PostgreSQL.** The path `'{null,number}'` of
  `src/storage/projections.ts` is a literal of an array, where `null` without quotes is no text. A query by the index
  finds no row, in silence. The fix refuses the name or quotes it. The test is `an index named null holds its values on
  PostgreSQL`.
- **157. A rejection whose reason encodes to null is answered otherwise on a retry.** The storage writes no reason for
  the encoded `null`, as for a bare `reject`. So with `Schema.OptionFromNullOr` a first reply holds `Option.none()`,
  and the retry holds `null`. The fix makes such a reason a defect, or stores the two apart. The test is `a retry is
  given the reason of the first reply, where the reason encodes to null`.
