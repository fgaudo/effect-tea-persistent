# Schemas that change

This page changes a program whose entities are already stored. Its code is the bike of
[`examples/rental`](../../examples/rental/bike.ts), whose version 2 counts its rides, and
[`bike.test.ts`](../../examples/rental/bike.test.ts), which checks the migration. `bun test` runs both. Read the
guide's [first page](README.md) before it: this page uses its words for a state, a projection and an operation.
The words in bold are defined in [`glossary.md`](../glossary.md), and
[`design.md`](../design.md#schemas-that-change) is the specification behind each rule.

## Contents

- [The requirement](#the-requirement)
- [What needs a migration](#what-needs-a-migration)
- [A migration is a function on the JSON](#a-migration-is-a-function-on-the-json)
- [How a stored row is read](#how-a-stored-row-is-read)
- [Work under way](#work-under-way)
- [Recording what a migration does](#recording-what-a-migration-does)
- [No way back](#no-way-back)
- [The rules, in one list](#the-rules-in-one-list)

## The requirement

The rental has run for a while, and its database holds bikes. The business adds a requirement:

- The operator's page shows how many rides each bike has had, to plan its service.

The bike's states gain a count, which a ride adds to when it docks:

```ts
const Rides = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const State = Schema.Union([
  Schema.TaggedStruct('Docked', { centsPerMinute: Rate, rides: Rides }),
  Schema.TaggedStruct('Ridden', { centsPerMinute: Rate, rides: Rides, ride: Schema.String }),
])
```

The projection gains `rides` too, and `project` copies it. The bikes stored hold no `rides`.

## What needs a migration

A program's schemas are what is stored. A new version of the program finds in the database the JSON the version
before it wrote, and decodes it with its own schemas. **A change needs a migration when the new schema cannot
decode what the old one wrote.** A field added that the schema requires is such a change, and so is a field
renamed, or a type changed.

Some changes need none, since the old JSON still decodes:

- a case added to a union, such as a state `Withdrawn` for a bike under repair;
- a field made nullable, or optional;
- a field taken out, which a struct leaves unread;
- a check that accepts more values than before.

A field taken out stays in the stored JSON until a step writes that JSON again. So a later version that gives its name
to another field needs a migration that drops the old value, or it reads that value as its own.

A check that accepts fewer values needs a migration, or an entity stored with a value it refuses can no longer be
read. So a rule on what a caller may give, as the greatest length of an address, is a check of the `flags` and
`inbound` schemas alone. The `state` schema holds the address as any string, and a rule made stricter later leaves
every stored entity readable.

The runtime reads back no inbound message, no flags and no sender. So a change of the `inbound`, `flags` or
`sender` schema needs no migration. A row of the [outbox](outbox.md) holds the inbound message its step handled, with
the version that wrote it, and only the outbox's reader reads it.

## A migration is a function on the JSON

The bike declares its first migration:

```ts
/** A value version 1 wrote, with the count of rides it did not have. */
const withNoRides = (json: Json): Json => ({ ...json as Readonly<Record<string, Json>>, rides: 0 })

// in the bike's declaration
migrations: [{ state: withNoRides, projection: withNoRides }],
```

`migrations` is a list, in order. The first migration reads version 1 as version 2, the second reads version 2 as
version 3, and so on. **A program's version is how many migrations it carries, plus one**, so the bike is now
version 2, and there is no version number to declare or to forget.

A migration is a record of pure functions, **from the JSON a version wrote to the JSON the next version reads**,
one for each of the five kinds of stored value: `state`, `internal`, `operation`, `rejection` and `projection`. A
kind left out is unchanged, so the bike's messages and reasons are read as they were. A migration
works on the JSON, which every schema encodes to, as the schema encodes it: a `DateTimeUtcFromMillis` is a number.
So the types and the schemas of version 1 do not live on in the code. `Json` is the type of
`@fgaudo/effect-tea-persistent/program`.

A migration of `rejection` may give null, which drops the reason: a retry is then answered a rejection with no reason,
and no later migration is given that null.

A migration gives only what the old version knew. Version 1 never counted rides, and a migration cannot know how
many a bike had. The business accepts that rides are counted from the deploy of version 2, so the migration gives
0. A migration that needs a value the old JSON does not hold, and that no default can stand for, is a sign that the
change is a new field the state fills from then on, not a field of every state.

A migration reads one entity, and tells no other one. The first version of the parcel of
[`examples/parcel`](../../examples/parcel) knew no depot, and the second gives each stored parcel the depot `main`.
That depot never counted the old parcels, so it accepts a place given back that no parcel had taken.

The projection has a migration of its own, and it gives what `project` gives of the migrated state. A row of the
read model that version 1 wrote is then read as version 2 would write it.

## How a stored row is read

Every row carries the version that wrote it. The runtime reads a row by migrating its JSON from that version to the
program's, and decoding it with the program's schema. So the program sees values of its own version only, and
`update`, `work` and `project` are written for version 2 alone.

A row is written again at the program's version only when an event changes it. A bike that takes no step after the
deploy keeps the state version 1 wrote, migrated at every read. The read model works the same way: a query reads each
row through the projection's migrations. An index that version 2 adds or changes is computed only when a row is written,
so an operator runs `reindex` after such a deploy. Until then a row holds no value of an index that is new, or whose
type changed. It writes again every row it can compute, and gives `{ written, failed }`: how many it wrote, and the
entities whose row it cannot compute, each with its cause. It is a call of the new version's handle, and runs while the
server serves: an entity that takes a step meanwhile keeps the row its step wrote. A list read by pages meanwhile may
give a row twice, or not at all, as it may give [a row that a step moves](README.md#a-list-across-entities). [The application's own
SQL](rows.md#what-such-a-query-must-know) reads a row as it was written, with no migration, so `reindex` follows any
deploy that changes the projection it reads.

## Work under way

A bike has no operation. A ride has four, and a deploy may find one under way, stored by the version before. **An
operation under way, migrated, must be the one the new `work` computes from the migrated state**, unless it is
[droppable](README.md#an-operation-that-acts-on-nothing-may-be-dropped). A ride whose
email is under way holds `EmailStart` under the key `email`. A version 2 that added a `subject` to `EmailStart`
would migrate the stored operation to the same `subject` its `work` computes. A migration that gives anything
else suspends the entity when it is activated, since the runtime would otherwise run a second, different email. A field
taken out of `EmailStart` needs no migration, since the stored operation is compared as the new schema reads it.

A timer has done nothing yet, and a droppable operation acts on nothing. So one that the new `work` computes differently
is new work, which starts again, and one that the new `work` leaves out ends. Both are still read before they are
compared. So a stored timer's message or a droppable operation that the new schema cannot decode needs its migration as
any other does. **An operation under way that does not decode makes the deploy die**, since the deploy reads each entity
that holds one, and the process then has no handle of the program. The launcher lets the defect end the process. The
deploy reads no suspended entity, and none that holds timers alone. Each call that loads such an entity dies instead, as
its `resume` or a `send` to it. Nor does its timer fire: the runtime logs once that the step died, and tries the timer
again only once a new process deploys the program. `check` gives all of these before the deploy, [as a failure on
`Load`](operator.md#checking-a-fix-before-its-deploy).

A migration of `operation` or of `internal` is given the JSON of every case, so it reads the `_tag` and changes the
cases it is for. A message waiting in the mailbox of a suspended entity is an internal message, read through its
`internal` migration.

**A key is its name and its parameter's JSON, and no migration reads one.** An operation's idempotency key is made
of its key, so a key read otherwise would run the operation again under another idempotency key. A version that
renames a key, or encodes its parameter otherwise, holds another key. A timer or a droppable operation under the old
key starts again under the new one. Any other operation under way under the old key is dropped, which suspends the
entity. A parameter whose
type changes while its JSON stays keeps its key.

**An entity meets the new version when it is activated.** A deploy activates at once the entities that hold an
operation, and a suspended one at its `resume`. Any other entity meets the new version at its next transaction: the
time of a stored timer, or a message.
So work that a new version adds to a stored state does not start on an entity that holds no timer and that no one
sends to. A rehearsal's `deploy` does as the runtime does, so a test acts on the entity before it reads the new work.
[`design.md`](../design.md#what-a-deploy-may-change) lists what a deploy may change of each piece of a program.

## Recording what a migration does

**A program keeps every migration it ever had.** A row is migrated only when it is written again, so a bike that
version 1 wrote may still be stored when the bike is version 9, and is read through all eight migrations. **A
migration once deployed is never changed**, since it is how the rows of its version are read.

A test records cases of each migration when it is written: the JSON a version wrote, of one kind, and the JSON
the next version reads of it. `migrationViolations` checks the program against them:

```ts
const cases: ReadonlyArray<MigrationCase> = [
  {
    from: 1,
    of: 'state',
    written: { _tag: 'Docked', centsPerMinute: 20 },
    read: { _tag: 'Docked', centsPerMinute: 20, rides: 0 },
  },
  // …, the state Ridden, and the projection
]

test('the bike reads what each version before it wrote', () => {
  expect(migrationViolations(bike, cases)).toEqual([])
})
```

A case fails as `Changed`, with what the migration now gives as `got`, and as `Failed`, with a `reason`, when the
migration, a migration after it or the program's schema dies on what was written, or a migration gives what JSON does
not hold, as `NaN`. A kind that a migration changes and no case
records fails as `Unrecorded`, so a migration nobody recorded is not changed in silence. A later version adds
cases of its own migration, and keeps the bike's cases: each one still has to be read at the newest version. A case of
`rejection` may read null, and never writes it, since no migration is given null.

A case holds one value. A test of the whole deploy stores entities as the old version did, and deploys the new one on
the same database. The old version has left the code, so the test keeps a small program of the same name, with the old
schemas and the old `work`. Its flags are its state, so the test creates an entity in any state it wants. The parcel has
one in [`parcel.test_version1.ts`](../../examples/parcel/parcel.test_version1.ts), and
[`deploy.test.ts`](../../examples/parcel/deploy.test.ts) deploys the second version over it.

## No way back

A row written by a version the program does not have is not read at all. Once version 2 has written a bike, a
deploy of version 1 fails each call that meets that bike, and serves the bikes it can read. A deploy of version 1
that must start again the work of an entity version 2 wrote dies. So a deploy is not
undone by deploying the version before. A fault found after a deploy is fixed by a version 3, whose migration reads
what version 2 wrote.

## The rules, in one list

1. **A change needs a migration when the new schema cannot decode what the old one wrote.** A case added, or a field
   made optional or taken out, needs none, and so does a change of the `inbound`, `flags` or `sender` schema. A later
   version that uses the name of a field taken out needs one.
2. **A migration is a function from the JSON a version wrote to the JSON the next version reads**, by kind, and a
   program's version is how many migrations it carries, plus one.
3. **A migration gives only what the old version knew**, and the projection's migration gives what `project` gives
   of the migrated state.
4. **An operation under way, migrated, is the one the new `work` computes.** Anything else suspends the entity, save
   for a droppable operation, which starts again. One that does not decode makes the deploy die, droppable or not, or
   each call that loads the entity where it is suspended.
5. **A key is its name and its parameter's JSON, and no migration reads one.** A key named or encoded otherwise is
   another key.
6. **An entity meets the new version when it is activated**: at the deploy where it holds an operation, and at its
   next transaction otherwise.
7. **A program keeps every migration, and never changes one once deployed.** A test records cases of each, and
   `migrationViolations` checks them.
8. **A deploy is not undone by the version before.** A fault is fixed by the next version.
