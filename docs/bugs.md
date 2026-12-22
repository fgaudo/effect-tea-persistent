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
stands above its test, in `src/runtime.bugs.test.ts` for 137 to 144, and `src/storage.bugs.test.ts` for 152 to 157.
Drawn worlds found 142 to 144 and 157 again.

### High

- **137. An operation may send within a transaction of the runtime's client.** `checked` of `src/process.ts` refuses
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

### Medium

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

- **144. A defect whose value no text shows wedges its entity in silence.** `render` of `src/machine.ts` calls
  `String`, which throws on an object with no prototype, as the `groups` of a match. The entity is not suspended, no
  call of it succeeds, and nothing is logged. The fix gives such a value a text of its own. The test is `an operation
  that dies of a value no text shows suspends its entity`.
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
