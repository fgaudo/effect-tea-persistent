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
  and the step that analyses the report adds it here. The next number is 258.

## The list

The eleventh hunt, of 2027-01-01, found bugs 246 to 257 at `c66ce0e`. The number of a bug stands above its test. The
steps of the [roadmap](roadmap.md) that fix them say what their cause is. 246, 250, 251 and 257 are regressions that no
release holds, but for the half of 251 on grants of columns, which 0.1.0 has too.

### Medium

- **246. The span of a run keeps in memory a line for each try of a `send` that the database fails.** Effect's default
  loggers write each line of the log on the span of its fiber too. `again` of `src/process.ts` warns at each try within
  the run, whose span lasts as long as the outage, exported or not. 200 runs took 177 MB in 24 s, where they took 33 MB
  before `c66ce0e` opened that span. Step 148 fixes it. The test is `the span of a run keeps nothing for each try of a
  send that fails in the database`, of `src/runtime.telemetry.test.ts`.
- **247. A resumption of one entity, or a deploy, has every run that waits for any other entity send again.** The
  process has one signal, `resumed`, for all that wait. Each send is a transaction, so the time to resume many entities
  one by one grows with the square of their number: 400 took 33 s on a server, and 0.3 s where no run waits. [The
  operator's page](guide/operator.md#how-often-a-wait-is-tried-again) says that such a wait costs nothing. Step 148
  fixes it. The tests are two of `src/runtime.talk.test.ts`, whose names begin with `a hold that waits for its suspended
  inventory sends nothing`.

### Low

- **248. A `runtime.transaction` that commits after its process has stopped counts and logs its suspension.**
  `transaction` of `src/process.ts` tells its host what each call gave, and asks nothing, where a step first asks
  whether the process has stopped. The next process tells of that entity by `suspended`. Step 148 fixes it. The test is
  `no process counts or logs the suspension of a transaction that commits once the process has stopped`, of
  `src/runtime.telemetry.test.ts`.
- **249. An `advance`, a `fire`, a `restart` or a `transaction` of a rehearsal tells no one that a step of its own
  failed in the database.** The step is left for later, as the runtime's waker leaves it, and the act goes on: the time
  passes the timer, or `fire` is answered `Dropped`. An application that puts a trigger of its own on
  `effecttea_projections` meets it: the trigger fails a step, and the rehearsal is green. `23df4ad` mended the sends of
  a run, and nothing else. Step 149 fixes it. The tests are six of `src/rehearse.acts.test.ts`, under `a step that the
  database fails, and that no call of the test asked for`.
- **250. A send of a fiber that a runner left is told to no one, where the database fails it in a rehearsal.** Its
  failure goes to the run, which has ended. A warning told it before `23df4ad`. Step 149 fixes it. The test is the last
  of that group.
- **251. The guard of a launch asks whether its role may insert into `effecttea_entities`, which is not what a launch
  does.** So a launch dies beside tables whose schema its role may not use, as one that `REVOKE USAGE` shut out and that
  keeps its old grants. And it makes empty tables beside those that its role may write by grants of columns. The guard
  is `apart` of `src/storage/tables.ts`. Step 150 fixes it. The two tests, and those of the next three bugs, are in
  `src/storage.test.ts`, under `a role of PostgreSQL beside tables that it did not make`.
- **252. A launch makes empty tables beside a set that a newer release migrated, where that release gave
  `effecttea_entities` another name.** It is bug 241 in a second place, since `apart` looks for that table. It takes a
  wrong `search_path` too. No later release can mend it in a server of 0.2.0 that runs, so step 150 fixes it before that
  release.
- **253. A launch whose role may not use the schema of its tables is told a false reason, or none.** PostgreSQL leaves
  such a schema out of the path. So the launch says that the `search_path` names no schema that exists, or dies of a
  bare `SqlError` where the tables are not made. An owner who forgets `GRANT USAGE` meets it. Step 150 fixes it.
- **254. A launch that finds the tables of another application further on its `search_path` is told two ways out, both
  wrong for it.** An application with a schema of its own, on the default path, meets it beside one whose tables are in
  `public`. The way out is a path that names its own schema alone. Step 150 fixes it.
- **255. A launch whose role has a `statement_timeout` or a `transaction_timeout` of a second or less dies where it
  should wait for a step.** The launch bounds its wait by `lock_timeout` alone, in `raise` of `src/storage/tables.ts`,
  and the server ends the wait by the other limit first. Step 150 fixes it. The tests are two of `src/postgres.test.ts`,
  which a server alone runs, and their names end with `shorter than its wait, and does not end it`.
- **256. A call that PostgreSQL refuses by `25006`, as it takes no writes, is a defect, and not `Unavailable`.** A
  server that failed over answers so until the address moves or the new one is promoted. `passing` of
  `src/storage/tables.ts` lacks the code. Step 150 fixes it. The test is `a call that PostgreSQL refuses as it takes no
  writes fails with Unavailable, and its retry is applied`, of `src/runtime.unavailable.test.ts`.
- **257. A value of an optional field that its schema writes as `undefined` is stored as left out, and comes back as
  another.** `Schema.optional(Schema.OptionFromNullishOr(…))` writes `None` so. A change that clears an email then
  reaches its runner, and the outbox, as one that leaves it. `encode` of `src/program.ts` drops each `undefined` of what
  the schema wrote, and cannot tell it from a field that the program left `undefined`. Only a project without
  `exactOptionalPropertyTypes` meets it. Step 151 fixes it. The test is `a value of an optional field that its schema
  writes as undefined is refused, and not stored as left out`, of `src/program.values.test.ts`.
