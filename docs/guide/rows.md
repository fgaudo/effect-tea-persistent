# Rows and entities together

This page commits rows of the application with entities, reads the two in one query, and makes entities of what the
application had before. Its code is [`examples/lease`](../../examples/lease), a company that lets rooms, which
`bun test` runs. Read the guide's [first page](README.md) before it: this page uses its words for a boundary, a request
id and a handle. Its words are defined in [`glossary.md`](../glossary.md), and
[`design.md`](../design.md#rows-and-entities-in-one-transaction) is the specification behind each rule.

## Contents

- [The requirement](#the-requirement)
- [One transaction for the row and the entities](#one-transaction-for-the-row-and-the-entities)
- [A rejection within the transaction](#a-rejection-within-the-transaction)
- [Rows and entities in one query](#rows-and-entities-in-one-query)
- [What such a query must know](#what-such-a-query-must-know)
- [What such a query costs](#what-such-a-query-costs)
- [A rule over several rows](#a-rule-over-several-rows)
- [Running the transaction again](#running-the-transaction-again)
- [Two contracts, or neither](#two-contracts-or-neither)
- [Calls made at once](#calls-made-at-once)
- [What runs after the commit](#what-runs-after-the-commit)
- [Rows that a runner writes](#rows-that-a-runner-writes)
- [Rehearsing the boundary](#rehearsing-the-boundary)
- [What the application had before](#what-the-application-had-before)
- [A row that cannot be loaded](#a-row-that-cannot-be-loaded)
- [Timers already past](#timers-already-past)
- [What loading costs](#what-loading-costs)
- [The rules, in one list](#the-rules-in-one-list)

## The requirement

A company lets rooms for storage. The requirement, as the business writes it:

- The office signs a contract with a tenant, for one room and until a day. A room is let under one contract at a time.
- The accountant's queries read the contracts, in a table of the application. A contract with no room let must never
  show there.
- The accountant lists the contracts that still run.
- The door of a room opens with a code, which the tenant changes at any time. At the contract's end the room is vacant.
- The company has hundreds of contracts already, in that table.

A contract is a row, since nothing about it waits. A room is an entity, since two contracts must never hold it at once.
A lease is an entity, since it runs until its end and tells the room each new code. [The guide's first
page](README.md#a-value-that-changes-while-it-is-told) shows how the lease tells the room.

## One transaction for the row and the entities

To sign a contract, the office writes a row, takes the room and creates the lease. A crash between two of the three would
leave a contract with no room, or a room let to nobody. So the boundary does the three in `runtime.transaction`:

```ts
const writeContract = ({ rooms, leases }: Office) =>
  Effect.fnUntraced(function*(contract: Contract) {
    const sql = yield* SqlClient.SqlClient
    const written = yield* sql`INSERT INTO contracts (id, tenant, room, code, ends_at)
      VALUES (${contract.id}, ${contract.tenant}, ${contract.room}, ${contract.code}, ${DateTime.toEpochMillis(contract.endsAt)})
      ON CONFLICT (id) DO NOTHING RETURNING id`
    if (written.length === 0) {
      // The row commits only with its room and its lease, so a row that is there says that all was signed before.
      const [before] = yield* sql<{ room: string }>`SELECT room FROM contracts WHERE id = ${contract.id}`
      if (before !== undefined && before.room !== contract.room) return yield* new SignedForAnotherRoom(before)
      return
    }
    const taken = yield* rooms.send(
      contract.room,
      { _tag: 'Taken', lease: contract.id, code: contract.code },
      { requestId: contract.id, sender: 'Office' },
    )
    // An answer is no failure: the row would commit without its room. So the body fails, and the row is undone.
    if (taken._tag !== 'Accepted') return yield* new RoomNotLet({ why: taken._tag })
    // Only a signing creates a lease under a contract's id, and its row says so. So another answer is a bug of the office.
    yield* created(leases.create(contract.id, leaseOf(contract))).pipe(Effect.catchTag('NotCreated', Effect.die))
  })

// …

export const sign = (office: Office) => (contract: Contract) =>
  office.transaction(writeContract(office)(contract)).pipe(Effect.timeout('5 seconds'), Effect.retry(again))
```

**All that a transaction writes is stored, or none of it is.** The `SqlClient` is the one the runtime was launched on. A
write that the body makes by another client commits alone on PostgreSQL. On SQLite it waits for this very transaction,
and fails. The work of the entities starts once the transaction has committed.

The boundary takes `transaction` beside the two handles, so that a test gives it another one:

```ts
export type Office = Readonly<{
  transaction: Runtime['transaction']
  rooms: Handle<TypesOf<typeof room>>
  leases: Handle<TypesOf<typeof lease>>
}>
```

**A transaction is short, and calls no service.** A room and a lease stay locked until it ends, and on SQLite every call
of the process waits for it. So the boundary gives it a limit, by `Effect.timeout`. An email or a payment is an operation
of an entity, which starts after the commit. `readAfter`, `resume` and any other call that waits, or that writes by
itself, is a defect within a transaction.

## A rejection within the transaction

A room that is let already answers `Rejected`. **An answer is no failure, so a transaction whose body goes on after a
`Rejected` commits.** The row of the contract would then stand with no room. So `sign` fails with an error of its own,
and the transaction is undone:

```ts
export class RoomNotLet extends Data.TaggedError('RoomNotLet')<{ readonly why: 'Rejected' | 'NotFound' | 'Suspended' }> {}
```

The error reaches the caller of `transaction` as the body raised it, and the handler tells the office. The same holds for
`NotFound` and for `Suspended`. The reply is undone with the rest, so the same request sent again asks the room again. It
may find the room vacant.

## Rows and entities in one query

The accountant lists the contracts that still run. The row of a contract does not say whether it runs, and the lease
does. **The application reads what its entities show by its own SQL, in the table `effecttea_projections`:**

```ts
export const runningContracts = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const status = sql.onDialectOrElse({
    pg: () => sql`CAST(shown.projection AS JSONB) ->> 'status'`,
    orElse: () => sql`shown.projection ->> 'status'`,
  })
  return yield* sql<{ id: string; tenant: string; room: string }>`
    SELECT contracts.id, contracts.tenant, contracts.room
    FROM contracts JOIN effecttea_projections AS shown ON shown.name = ${lease.name} AND shown.id = contracts.id
    WHERE ${status} = 'Active' ORDER BY contracts.id`
})
```

The table holds one row for each entity stored. The step that changes an entity writes its row in the same transaction,
and so does the step of a timer. So the query is never behind the entities, and one within a `runtime.transaction` finds
what the transaction wrote. These columns are for the application to read:

| Column       | What it holds                                                                   |
| ------------ | ------------------------------------------------------------------------------- |
| `name`       | the name of the program                                                         |
| `id`         | the id of the entity, a text, which with `name` is the key of the table         |
| `projection` | the projection, as the text of its JSON                                         |
| `step`       | the `step` that a `read` gives with the projection                              |
| `version`    | the version of the program that wrote the row, which `versionOf(program)` gives |

These columns stay as they are in [every release of the library](../design.md#a-new-release-of-the-library). The other
one, `indexes`, is the library's own and may change. The application writes nothing in the table.

A count is a `GROUP BY` of the same expression. [The page on items](items.md#finding-the-carts-that-hold-an-article)
finds the entities by one of several values that each holds.

**So no row of the application repeats what an entity shows.** Suppose that the row of a contract held the status of its
lease. The lease ends by a timer. No body of a transaction runs then, so the row would still say that the lease runs.
The same goes for the step of an operation's answer.

A row may say what an entity showed at one moment, as a line of a log does. The body then sends the message, reads the
projection, and writes the row from it. **A `read` within the transaction gives what the transaction wrote.**

## What such a query must know

**Each database reads JSON in its own way.** On PostgreSQL `->>` gives a text, so a number is cast before it is
compared, as by `CAST(… AS BIGINT)`. On SQLite it gives a number as a number, and a boolean as 1 or 0. An application
that runs on one database alone, its tests included, writes one form, without `onDialectOrElse`.

**Each column is named with its table.** `json_each` of SQLite, which gives a row for each item of a list, has an `id`
of its own beside the entity's. A release of the library may also add a column, of a name that a table of the
application has.

**On a server of PostgreSQL `@effect/sql-pg` gives `step` and `version` as a `bigint`**, which never equals a number by
`===`. So the application turns them to numbers with `Number`. PGlite gives numbers, so a test on it does not show this.

**A row holds the JSON of the version that wrote it.** `read` migrates it, and SQL does not. A deploy that changes the
projection leaves each old row until a step that changes the state writes it, or
[`reindex`](schemas.md#how-a-stored-row-is-read) does. So a new query that names a changed field serves once `reindex`
has ended, or reads both shapes until then. Where it must be right from the first request, the server runs `reindex`
before it takes one.

**One text that PostgreSQL cannot hold fails the whole query there**, whatever field the query reads. Such a text holds
the character U+0000, or one half of a pair of surrogates. A `string` of JavaScript may hold either, and so may the JSON
that a client sends. So where the projection shows a text that a caller wrote, the schemas of the message and of the
flags refuse the two: `Schema.String.check(Schema.isPattern(/^[^\0\p{Cs}]*$/u))`. A text that a service gave is cleaned
by the runner, since an internal message that its schema refuses is a defect, which suspends the entity.

**A view over the table names the columns that it reads**, and takes none by `*`. PostgreSQL refuses to drop a column
that a view reads. No release of the library drops the columns above, and one may drop `indexes`. So a view of these
columns is made once, after `launch` or `createTables` has made the table, and it stays through every release. A view
takes no parameter, so the name of the program stands in its text.

## What such a query costs

A query that begins at rows of the application reads the entities of those rows alone, by the key of the table. One
that filters on the projection alone reads every entity of the program. Over 50,000 leases it took 11 ms on SQLite and
41 ms on PostgreSQL. A count of the contracts by the status of their lease took 34 and 57 ms.

SQLite gathers no statistics by itself. So it may begin at the entities and read them all, though the query asks for the
contracts of one tenant. In a query for SQLite `CROSS JOIN` in place of `JOIN` makes it begin at the table on the left.
Over the same leases, with an index on the tenant of a contract, that took the query from 13 ms to less than 0.1.

**The application makes no index of its own on the table.** An index of a value of the JSON fails on a row where the
value cannot be read, and the step that writes the row fails with it. A question asked often has two other answers:

- **an [index of the program](README.md#a-list-across-entities) and a `query`**, where the question is a filter and an
  order by values that the program declares, read a page at a time;
- **a table filled from [the outbox](outbox.md)**, where it needs an index that the database alone has, as one of the
  words of a text. The table is a little behind the entities.

A question about the past, as how long a lease ran before its code changed, is for the outbox too. A row of this table
says what an entity shows now, and nothing of what it showed before.

## A rule over several rows

Suppose that a tenant may hold two rooms at most. The body counts the tenant's contracts, and signs where it finds fewer
than two. **On PostgreSQL two transactions at once do not see each other's rows.** Each counts one contract, and both
sign. A `runtime.transaction` runs at `READ COMMITTED`, so the database refuses neither. It runs at no other level: one
whose caller provides `SqlClient.BeginTransaction`, to begin it otherwise, dies before its body runs. A count of what
the entities show, by [a query of the two](#rows-and-entities-in-one-query), misses the other transaction alike.

**So the two transactions take one lock before they count.** Two things serve:

- a row of the application that both update first, as the row of the tenant;
- an entity to which both send first, since a `send` holds its entity until the transaction ends.

For the first, the body begins with `UPDATE tenants SET id = id WHERE id = …`, which changes nothing and holds the row.
What it counts after that may be rows of its own, or the entities that a `query` of a handle finds.

The second transaction then waits for the first, and counts the contract that the first one wrote. SQLite has one
writer, so a test on SQLite passes without the lock, and so does a rehearsal. Only a test on a server of PostgreSQL
shows that the lock is missing, since PGlite runs one transaction at a time too.

## Running the transaction again

**A transaction that failed with `Unavailable` may have committed.** The answer to its commit may be what was lost. So
may one that `Effect.timeout` gave up. Nobody knows then whether the contract is signed, so the office sends it again
under the same id, and the second run must find what the first one stored.

**The row says whether the transaction ran before.** The row commits only with its room and its lease. So where the
`INSERT` writes no row, all was signed already, and the body ends. Without `ON CONFLICT (id) DO NOTHING` the second run
would fail on its own row, and tell the office that a contract it signed was not signed.

The request ids alone would not be enough. The reply to a `send` is kept for the `keep` of the deploy. A contract sent
again after that time, when its lease has ended, would let the room again, and nobody would give it back. And a request
id is known to one entity alone. A contract's id used again for another room would be new to that room, which would be
let with no lease of its own. So `sign` compares the room of the row, and fails with an error of its own. It compares
nothing else: under an id used before, the first contract's other terms stand. A transaction that writes no row of its
own has its request ids alone, and is sent again within the `keep`.

**So the row of a contract stays, though its lease has ended.** Were it deleted, the same contract sent again would
write it again. Within the `keep` the room gives its stored reply, and the row would stand with no room. After it the
room would be let again, and nobody would give it back. [The accountant's query](#rows-and-entities-in-one-query)
leaves the contract out, since it asks the lease.

A statement of the body fails with its own `SqlError`, whose `isRetryable` says whether it failed for now. The boundary
retries both a few times:

```ts
// A transaction that failed for now may have committed. So it runs again whole, and what it had stored stays as it is.
const again = {
  while: (error: Readonly<{ _tag: string; isRetryable?: boolean }>) =>
    error._tag === ('Unavailable' satisfies Unavailable['_tag']) || error.isRetryable === true,
  schedule: Schedule.exponential('50 millis'),
  times: 3,
}
```

After the last try the error goes to the handler, and so does the error of `Effect.timeout`. The handler answers that
the office may try again, as `503` over HTTP, and never that the contract was not signed.

**A statement that may fail is written not to.** PostgreSQL refuses all that follows a failed statement in a transaction,
though the body handled the failure. SQLite goes on, and so does a rehearsal, which runs on SQLite.

## Two contracts, or neither

A tenant who needs two rooms signs two contracts, and wants no single one. What a signing writes is `writeContract`, a
function with no transaction of its own. So one transaction runs it twice:

```ts
export const signBoth = (office: Office) => (first: Contract, second: Contract) =>
  office.transaction(Effect.andThen(writeContract(office)(first), writeContract(office)(second))).pipe(
    Effect.timeout('5 seconds'),
    Effect.retry(again),
  )
```

Where the second room is let already, the body fails, and the first contract is undone with its room and its lease. The
limit of time and the retry stand around the whole, as in `sign`.

**What several boundaries write is a function apart, and each boundary opens the one transaction.** A `sign` called
within another transaction would work. But its own retry would wait there, while the outer transaction keeps its rooms
locked.

Two tenants may sign for the same two rooms at once, in opposite orders. On PostgreSQL each transaction then waits for
the other. After a second the server fails one of them, which fails with `Unavailable` and is run again.

## Calls made at once

The company opens a new floor, and adds its rooms all together or not at all:

```ts
export const addRooms = ({ transaction, rooms }: Office, listChanged: Effect.Effect<void>) => (ids: ReadonlyArray<string>) =>
  transaction(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql.afterCommit(listChanged)
    yield* Effect.all(
      ids.map((id) => created(rooms.create(id, { flags: { letting: null }, requestId: `add-${id}`, sender: 'Office' }))),
      { concurrency: 'unbounded', discard: true },
    )
  })).pipe(Effect.timeout('5 seconds'), Effect.retry(again))
```

**A body may make its calls at once, and they go one at a time.** So the `concurrency` makes nothing faster here. But a
function written with one, for use outside a transaction, may be called within one as it is.

**A call that the body gives up while it runs fails the whole transaction**, as one that `Effect.timeout` cuts or that
loses an `Effect.race`. The failure comes though the body went on. The same holds of a `read`. Where the body can do
without a call, it makes the call in a `transaction` within, which may fail alone, as [the
loading](#a-row-that-cannot-be-loaded) does.

**A body with a `transaction` within writes from one fiber.** When the `transaction` within fails, all the rows written
since it began are undone, and those that another fiber of the body wrote are among them. The outer transaction then
commits without these rows, and nobody is told. So such a body uses no `concurrency`.

## What runs after the commit

The office's pages keep the list of rooms in memory. The list must be cleared when rooms are added, and not before they
are stored. So `addRooms` leaves `listChanged` to `sql.afterCommit`, of the same `SqlClient`. **What is left to
`afterCommit` runs once the transaction has committed, and never where it was undone.** A body that is run again leaves
it anew each time.

A crash just after the commit loses it, and so does a commit whose answer is lost. So it is for what may be missed, as
the clearing of a list that is also read again after a minute. What must happen is an operation of an entity.

**A call made there is no part of the transaction.** A `send` in `listChanged` would be a call of its own. It finds what
the transaction stored, and its failure undoes nothing. The caller of `transaction` waits until it has ended. So it is
short, since the caller's `Effect.timeout` counts its time too.

## Rows that a runner writes

A runner may read and write the application's rows too, as one that writes a bill for each contract that ended. It asks
for the `SqlClient` as for any other service, and the deploy gives it. It writes in the client's own `withTransaction`,
and sends to no entity there.

**These rows commit before the runner's message is stored, and not with it.** A process that dies between the two runs
the operation again, or gives `unknown` where it acts at most once. So a second run must change nothing, as where the
key of the row comes from the operation, and the `INSERT` says `ON CONFLICT (id) DO NOTHING`. A runner that writes is
never declared `droppable`.

## Rehearsing the boundary

A world has a `transaction`, and a database, `sql`. The test makes the application's table there, and gives the boundary
the world's client:

```ts
const office: Office = {
  transaction: world.transaction,
  rooms: yield* world.handle(room, { keep }),
  leases: yield* world.handle(lease, { keep }),
}
yield* office.rooms.create('r-7', { flags: { letting: null }, requestId: 'add-r-7', sender: 'Office' })
yield* Effect.andThen(createContracts, scenario(world, office)).pipe(
  Effect.provideService(SqlClient.SqlClient, world.sql),
)
```

A runner that asks for the `SqlClient` is given this one too, where the scenario runs it. The world's database holds
`effecttea_projections`, so [a query of rows and entities](#rows-and-entities-in-one-query) is rehearsed with the rest.

**A world runs on SQLite.** A statement that only PostgreSQL reads, as `SELECT … FOR UPDATE`, stands in
`sql.onDialectOrElse`, beside one that SQLite reads. The PostgreSQL form is tested on the runtime, on a server or on
PGlite, whose layer is `PgliteClient.layer({})` of `@effect/sql-pglite`.

The first scenario to write is the one that must leave nothing:

```ts
yield* sign(office)(ann)
expect(yield* Effect.flip(sign(office)(bob))).toMatchObject({ _tag: 'RoomNotLet', why: 'Rejected' })
expect(yield* contracts).toEqual(['c-1'])
expect(yield* office.leases.read('c-2')).toBeNull()
```

The second is the commit whose answer is lost. The test gives the boundary a `transaction` that commits, and then fails.
`count.runs` counts its runs, and the run `lostAt`, here the first, is the one that fails:

```ts
const transaction: Runtime['transaction'] = (effect) =>
  Effect.tap(world.transaction(effect), () => ++count.runs === lostAt ? Effect.fail(error as Unavailable) : Effect.void)
// …
yield* sign({ ...office, transaction })(ann)
expect(count.runs).toBe(2)
expect(yield* contracts).toEqual(['c-1'])
```

The third is a crash between the room and the lease. The test gives the boundary a `create` that never ends, and
restarts the world once the signing has reached it. **`world.restart` stands for a crash, and undoes the transaction
left open**:

```ts
const reached = yield* Deferred.make<void>()
const create = () => Effect.andThen(Deferred.succeed(reached, undefined), Effect.never)
const signing = yield* Effect.forkChild(sign({ ...office, leases: { ...office.leases, create } })(ann))
yield* Deferred.await(reached)
yield* world.restart
expect((yield* Fiber.await(signing))._tag).toBe('Failure')
expect(yield* contracts).toEqual([])
expect((yield* office.rooms.read('r-7'))?.projection).toEqual({ status: 'Vacant', lease: null })
yield* sign(office)(ann)
expect(yield* contracts).toEqual(['c-1'])
```

The row was written and the room taken when the process died, and neither is stored. The contract is then signed as if
nothing had been tried.

The last is what follows the signing. The boundary created the lease by a handle, and a handle runs no operation.
**`world.member` gives the test the member of an entity that exists**, here of the lease and of the room. The tenant then
changes the code, and the test runs the operation that tells the room:

```ts
yield* sign(office)(ann)
const lease1 = yield* world.member(lease, 'c-1')
const room7 = yield* world.member(room, 'r-7')
yield* lease1.send({ _tag: 'CodeChanged', code: '5678' }, { sender: { _tag: 'Tenant', id: 'ann' } })
expect(yield* lease1.run('lock')).toBe('Delivered')
expect(yield* room7.state).toEqual({ _tag: 'Let', lease: 'c-1', code: '5678' })
```

## What the application had before

The company's contracts are older than its entities. A function reads them a page at a time, and creates the lease and
the room of each:

```ts
const loadContract = ({ rooms, leases }: Office) => (contract: Contract) =>
  Effect.andThen(
    created(leases.create(contract.id, leaseOf(contract))),
    created(rooms.create(contract.room, {
      flags: { letting: { lease: contract.id, code: contract.code } },
      requestId: contract.id,
      sender: 'Office',
    })),
  )
```

It runs in the deploy that brings the entities, and in no later one. The old application is stopped first, and the
database copied. The programs are then deployed, and the loading ends before the server takes a request. A loading run
later would find the rooms that the office has let since, and give their contracts as problems, though they are signed.

**An entity is loaded by its creation, and by no message.** A loading that a crash cut halfway is run again from its
start. An entity remembers the request that created it for as long as it is stored, so the second
`create` is answered `Created`, and changes nothing. The reply to a `send` is kept for the `keep` of the deploy alone, and
the message would be applied again after it. So the flags say all that the entity starts with. Here `letting` is a flag of
the room, null for a room that starts vacant.

**The id and the request id come from the row**, and are never drawn. The lease takes the id of its contract, and the
contract's id is the request id of both creations.

`meta.at` is the time of the loading, and not the time of the row. So a time that the entity needs from before, as the
contract's end, is a flag too.

## A row that cannot be loaded

A creation may be answered otherwise than `Created`. `AlreadyExists` says that another request made the entity. Here it
may be a contract that the old application signed after its room was loaded, whose lease would hold no room. `Rejected`
says that `init` refused the row. The lease's `init` refuses every sender but the office, and here the office loads.
`created` makes each of these answers a failure, by an error of the boundary's own, `NotCreated`:

```ts
const created = <E>(creation: Effect.Effect<{ readonly _tag: string }, E>) =>
  Effect.flatMap(creation, ({ _tag }) => _tag === 'Created' ? Effect.void : Effect.fail(new NotCreated({ why: _tag })))
```

One such contract must not stop the loading of hundreds. **So each contract of the page is loaded in a `transaction`
within the page's, which fails alone.** The body handles the failure, and writes the contract in a table of problems:

```ts
yield* office.transaction(Effect.forEach(page, (contract) =>
  // The transaction within fails alone, and undoes the lease whose room was not created.
  office.transaction(loadContract(office)(contract)).pipe(
    Effect.catchTag('NotCreated', ({ why }) =>
      // A page run again may find the problem that it wrote.
      sql`INSERT INTO problems (contract, why) VALUES (${contract.id}, ${why})
        ON CONFLICT (contract) DO UPDATE SET why = excluded.why`),
  ), { discard: true })).pipe(Effect.retry(again))
```

The lease of that contract is undone. Its problem commits with the rest of the page. The body handles `NotCreated`
alone, so a database that fails for now still fails the page, which is run again whole. No request waits for the
loading, so no limit of time stands around a page.

**A loading that leaves rows out must say so.** `load` gives how many contracts it read, with the list of those that it
did not load. The deploy stops where the list is not empty, and a person decides on each contract before the server
takes a request. The loading empties the table as it begins, so the table holds the problems of the last loading alone.

A flag that the program's schema refuses is a defect, and no answer. `Effect.catchTag` does not catch it, so it stops
the loading here. Where the old rows may hold such values, the function that loads one row decodes it first, by a schema
with the rules of the program's flags. The body then catches the schema's error beside `NotCreated`, and writes it as a
problem in the same way. The query of the page must not refuse such a row before, or the whole page fails.

## Timers already past

A contract may have ended last week, when nothing watched its end. **A timer whose time has passed fires at once**, after
the transaction that created its entity. The lease ends, and its operation gives the room back. The test loads such a
contract on the runtime, since in a world a timer fires only when the test moves the time:

```ts
// Its end had passed, so its timer fired at once, and its room is vacant.
expect((yield* office.leases.read('past'))?.projection).toMatchObject({ status: 'Ended', lockIsCurrent: true })
expect((yield* office.rooms.read('r-2'))?.projection).toEqual({ status: 'Vacant', lease: null })
```

That is right where nobody did the work of the timer: no one had given the room back. It is wrong where the application
did it before. A program that emails the tenant at the end would email each tenant of the last ten years. **So the query
of a loading leaves out the rows whose work was done.** Each contract of a room but the last is over, and its room was
given back. The loading reads the last one of each room, though it may be over too:

```ts
sql`SELECT id, tenant, room, code, ends_at AS "endsAt" FROM contracts
  WHERE room > ${after} AND NOT EXISTS (
    SELECT 1 FROM contracts later
    WHERE later.room = contracts.room AND (later.ends_at, later.id) > (contracts.ends_at, contracts.id)
  ) ORDER BY room LIMIT ${limit}`,
```

This query gives one contract for each room, and tells nobody of the others. It is right only where two contracts of one
room never ran at once. Old rows may break such a rule, so a query of its own checks them before the loading.

Where the application did a part of the work, a flag says which, and `init` gives the state that holds the rest. Where the
passing of the time asks for no work, `init` may compare the flag's time with `meta.at`, and give at once the state that
follows. It runs once, at the creation, and holds no timer yet that could disagree.

## What loading costs

Each transaction waits for the disk once. On SQLite in a file, a room and a lease took 9 ms where each contract had a
transaction of its own, and 0.7 ms in pages of 100. So 10,000 contracts took 7 s, and not a minute and a half. Every
call of the process waits for a page on SQLite, so a page of 100 is enough.

The query runs once for each page, so it needs an index. Without the one below it read the whole table for each contract,
and the same 10,000 took three minutes:

```ts
yield* sql`CREATE INDEX IF NOT EXISTS contracts_by_room ON contracts (room, ends_at, id)`
```

A timer already past costs its steps, one transaction each. A contract that had ended cost 25 ms more, for the lease's
end, the room's code and the answer. These steps run once the page has committed, beside the next pages and the server's
requests.

## The rules, in one list

1. **A row and an entity that change together do so in `runtime.transaction`**, on the client the runtime was launched on.
2. **A body that must not commit fails.** A `Rejected` is an answer, and the transaction commits after it.
3. **A transaction that failed with `Unavailable`, or was given up, may have committed.** It is run again whole, under the
   same request ids, and a row it wrote says that it ran before.
4. **A transaction is short, and calls no service.** Its caller bounds it.
5. **What several boundaries write is a function apart**, and each boundary opens the one transaction around it.
6. **What may fail alone runs in a `transaction` within**, and the body then writes from one fiber.
7. **What the client's `afterCommit` runs may be missed**, and is no part of the transaction.
8. **An entity is loaded by its creation**, under an id and a request id made of the row.
9. **A timer already past fires at once**, so a loading leaves out the rows whose work was done.
10. **A rule over several rows needs one lock that every such transaction takes first**, on a row or by a `send`.
11. **A runner writes its rows so that a second run changes nothing**, since they commit before its message is stored.
12. **A count, or a list beside rows of the application, reads what the entities show in `effecttea_projections`**, and
    no row repeats it.
13. **The application writes nothing in that table, and makes no index and no trigger on it.**
14. **A text that the projection shows holds no U+0000 and no half of a surrogate pair**, or one row fails every such
    query on PostgreSQL.
