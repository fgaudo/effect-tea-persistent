# Rows and entities together

This page commits rows of the application with entities, and makes entities of what the application had before. Its code
is [`examples/lease`](../../examples/lease), a company that lets rooms, which `bun test` runs. Read the guide's
[first page](README.md) before it: this page uses its words for a boundary, a request id and a handle. Its words
are defined in [`glossary.md`](../glossary.md), and [`design.md`](../design.md#rows-and-entities-in-one-transaction) is
the specification behind each rule.

## Contents

- [The requirement](#the-requirement)
- [One transaction for the row and the entities](#one-transaction-for-the-row-and-the-entities)
- [A rejection within the transaction](#a-rejection-within-the-transaction)
- [Running the transaction again](#running-the-transaction-again)
- [Rehearsing the boundary](#rehearsing-the-boundary)
- [What the application had before](#what-the-application-had-before)
- [Timers already past](#timers-already-past)
- [What loading costs](#what-loading-costs)
- [The rules, in one list](#the-rules-in-one-list)

## The requirement

A company lets rooms for storage. The requirement, as the business writes it:

- The office signs a contract with a tenant, for one room and until a day. A room is let under one contract at a time.
- The accountant's queries read the contracts, in a table of the application. A contract with no room let must never
  show there.
- The door of a room opens with a code, which the tenant changes at any time. At the contract's end the room is vacant.
- The company has hundreds of contracts already, in that table.

A contract is a row, since nothing about it waits. A room is an entity, since two contracts must never hold it at once.
A lease is an entity, since it runs until its end and tells the room each new code. [The guide's first
page](README.md#a-value-that-changes-while-it-is-told) shows how the lease tells the room.

## One transaction for the row and the entities

To sign a contract, the office writes a row, takes the room and creates the lease. A crash between two of the three would
leave a contract with no room, or a room let to nobody. So the boundary does the three in `runtime.transaction`:

```ts
export const sign = ({ transaction, rooms, leases }: Office) => (contract: Contract) =>
  transaction(Effect.gen(function*() {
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
    yield* created(leases.create(contract.id, leaseOf(contract)))
  })).pipe(Effect.timeout('5 seconds'), Effect.retry(again))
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

The first scenario to write is the one that must leave nothing:

```ts
yield* sign(office)(ann)
expect(yield* Effect.flip(sign(office)(bob))).toMatchObject({ _tag: 'RoomNotLet', why: 'Rejected' })
expect(yield* contracts).toEqual(['c-1'])
expect(yield* office.leases.read('c-2')).toBeNull()
```

The second is the commit whose answer is lost. The test gives the boundary a `transaction` that commits, and then fails:

```ts
const transaction: Runtime['transaction'] = (effect) =>
  Effect.tap(world.transaction(effect), () => ++count.runs === 1 ? Effect.fail(error as Unavailable) : Effect.void)
// …
yield* sign({ ...office, transaction })(ann)
expect(count.runs).toBe(2)
expect(yield* contracts).toEqual(['c-1'])
```

## What the application had before

The company's contracts are older than its entities. A function reads them a page at a time, and creates the room and the
lease of each:

```ts
yield* transaction(Effect.forEach(page, (contract) =>
  Effect.gen(function*() {
    const letting = { lease: contract.id, code: contract.code }
    // By creations alone: the request that created an entity is known for as long as the entity is.
    yield* created(rooms.create(contract.room, { flags: { letting }, requestId: contract.id, sender: 'Office' }))
    yield* created(leases.create(contract.id, leaseOf(contract)))
  }), { discard: true })).pipe(Effect.retry(again))
```

It runs in the release that brings the entities, and in no later one. The old application is stopped first, and the
database copied. The programs are then deployed, and the loading ends before the server takes a request. A room let since
then would stop another loading.

**An entity is loaded by its creation, and by no message.** A loading that a crash cut halfway is run again from its
start. An entity remembers the request that created it for as long as it is stored, so the second
`create` is answered `Created`, and changes nothing. The reply to a `send` is kept for the `keep` of the deploy alone, and
the message would be applied again after it. So the flags say all that the entity starts with. Here `letting` is a flag of
the room, null for a room that starts vacant.

**The id and the request id come from the row**, and are never drawn. The lease takes the id of its contract, and the
contract's id is the request id of both creations.

**Any answer but `Created` stops the loading.** `AlreadyExists` says that another request made the entity. Here it may
be a contract that the old application signed after its room was loaded, whose lease would hold no room. `Rejected`
says that `init` refused the row. The lease's `init` refuses every sender but the office, and here the office loads:

```ts
const created = <E>(creation: Effect.Effect<{ readonly _tag: string }, E>) =>
  Effect.flatMap(creation, ({ _tag }) => _tag === 'Created' ? Effect.void : Effect.die(`a creation was answered ${_tag}`))
```

So the old application is stopped before the copy is made. Where it was not, the rows it wrote since are carried over
into the copy, and the loading runs again on it.

`meta.at` is the time of the loading, and not the time of the row. So a time that the entity needs from before, as the
contract's end, is a flag too.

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

Where the application did a part of the work, a flag says which, and `init` gives the state that holds the rest. Where the
passing of the time asks for no work, `init` may compare the flag's time with `meta.at`, and give at once the state that
follows. It runs once, at the creation, and holds no timer yet that could disagree.

## What loading costs

Each transaction waits for the disk once. On SQLite in a file, a room and a lease took 9 ms where each contract had a
transaction of its own, and 0.6 ms in pages of 100. So 10,000 contracts took 6 s, and not a minute and a half. Every call
of the process waits for a page on SQLite, so a page of 100 is enough.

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
5. **An entity is loaded by its creation**, under an id and a request id made of the row.
6. **A timer already past fires at once**, so a loading leaves out the rows whose work was done.
