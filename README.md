# effect-tea-persistent

The server half of the Elm architecture on Effect: [effect-tea](https://github.com/fgaudo/effect-tea) runs the
screens in the browser, this library runs long-lived entities on the server, and one set of schemas serves both.
Entities are written as pure functions and stored in SQL. An order that waits for its payment, a
booking held until a deadline and a subscription billed every month are each an entity. An entity is addressed by
its id, and its state survives crashes, restarts and deploys. A program is written as effect-tea's are, on
[Effect](https://effect.website) v4, and is tested with no database to set up and no clock.

**Experimental.** It runs on SQLite or PostgreSQL, with every step a transaction of the database. It is not for
production yet, since no application has run on it there ([status](#status)).

## Contents

- [The problem](#the-problem)
- [How a program is made](#how-a-program-is-made)
- [Installing it](#installing-it) and the [quick start](#quick-start)
- [Why](#why), [what it is not for](#what-it-is-not-for), and how it [compares](#compared-with) with other tools
- [Examples](#examples)
- [Status](#status) and [documentation](#documentation)

## The problem

An order is created, and the customer has fifteen minutes to pay. Code written by hand stores a row with a status
and a deadline, calls the payment provider, and writes the result. Each of these lines fails in a way the happy
path does not show:

- **The process restarts during the fifteen minutes.** A `setTimeout` dies with the process, so the deadline becomes
  a cron that polls the table. A cron that runs while the customer pays cancels a paid order, unless the two take
  the same lock.
- **The process dies after the provider charged the card and before the row says so.** The retry charges the card
  again, unless the first call carried an idempotency key and the retry carries the same one.
- **A charge times out, and is tried again.** The answer of the first attempt arrives late, and the code must tell
  that it belongs to an attempt that no longer counts.
- **A caller retries a request whose reply it never received.** The second request must get the first one's reply,
  and must not be applied twice.

None of this is about orders. This library writes it once, and a program says only what the order does.

## How a program is made

An entity holds one **state**, a value of its program's schema: an order is `AwaitingPayment` with a deadline, then
`Charging`, then `Paid`. A pure function, **`update`**, takes a message and the state, and gives the next state. It
may instead **reject** a message that does not apply in that state, such as a payment of an order already paid. The
runtime stores each next state in one transaction with the reply to the message.

There are no commands. The work under way is derived from the state, by **`work`**, under keys the program names. A
state `AwaitingPayment` holds a timer at its deadline, and a state `Charging` holds an **operation** `Charge`. An
operation is data, which a runner of the program turns into an effect, given the entity's id and an idempotency key that
is the same at every try. Once the state moves on, its timer is gone, and nothing has to cancel it. Each run of work
under a key has an **incarnation**, a number that never goes back. The answer of a charge carries the incarnation of its
run, and the runtime drops an answer whose run is no longer the current one.

Callers read a **projection**, data made from the state, such as `{ status: 'Paid' }`. A caller that follows an entity
waits for the reading past the one it holds, and needs no other call while the projection stands. A query across
entities reads the projections too, and the application's own SQL may join them with its rows. The **outbox** publishes
the projection for other systems: a program deployed with it gets a row in one table at each creation and each time its
projection changes, which another system reads with its own SQL.

```mermaid
flowchart LR
  caller -->|a message, with a request id| update
  update -->|its reply| caller
  update --> state([state, stored])
  state --> work[work, by key]
  work -->|operations| runners
  work -->|timers| timers
  runners -->|a completion, with its incarnation| update
  timers -->|a firing, with its incarnation| update
  state --> project
  project -->|projection| reads[reads and queries]
  project -->|a row when the projection changed| outbox
```

**The state is the only truth, and nothing is replayed.** A durable execution engine, such as Temporal or Restate,
stores the history of what a function did, and runs the function again over that history after a crash. Here the
runtime stores the state, reads it back after a crash, and starts the work that `work` derives from it. So the code of
`update` is not replayed against a history, and a change of the state's schema is a migration that reads the version
before. [`docs/design.md`](docs/design.md) says what each piece does, and what holds at each point where the process
may die.

## Installing it

A server on PostgreSQL installs the library, Effect and the driver of its database. Its tests need the driver of
`node:sqlite`, on which a rehearsal runs:

```sh
npm install @fgaudo/effect-tea-persistent effect@~4.2.2 @effect/sql-pg@~4.2.2
npm install --save-dev @effect/sql-sqlite-node@~4.2.2
```

A server on SQLite takes another driver in place of `@effect/sql-pg`: `@effect/sql-sqlite-bun` on Bun, or
`@effect/sql-sqlite-node` on Node, which then needs no second command. The library runs on Bun from 1.4 on, and on Node
from 22.19 on.

To run the examples, clone the repository. They import the library by its name, which `tsconfig.json` resolves to `src/`,
so they run on the sources with no build:

```sh
bun install
bun test examples/quick-start
```

The runtime runs on a `SqlClient` of Effect for SQLite or PostgreSQL that has transactions. The tests run it on Bun,
with Bun's SQLite, PGlite, and a server of PostgreSQL through `@effect/sql-pg`. One more test launches the quick start's
program on Node and on Bun, with `node:sqlite` through `@effect/sql-sqlite-node`. No test runs the runtime on another
client. A rehearsal runs on `node:sqlite` too.

## Quick start

A seat held for a quarter of an hour, confirmed in time or released when the time runs out. The program is
[`examples/quick-start/hold.ts`](examples/quick-start/hold.ts):

```ts
import * as DateTime from 'effect/DateTime'
import * as Schema from 'effect/Schema'
import { noWork, program, reject, timer } from '@fgaudo/effect-tea-persistent/program'

// A seat held for a quarter of an hour: confirmed in time, or released when the time runs out.
const State = Schema.Union([
  Schema.TaggedStruct('Held', { until: Schema.DateTimeUtcFromMillis }),
  Schema.TaggedStruct('Confirmed', {}),
  Schema.TaggedStruct('Released', {}),
])

export const hold = program({
  state: State,
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Confirm', {}),
  internal: Schema.TaggedStruct('Expired', {}),
  projection: Schema.Struct({ status: Schema.Literals(['Held', 'Confirmed', 'Released']) }),
})({
  name: 'Hold',
  keys: ['expiry'],
  init: (_, { at }) => ({ _tag: 'Held', until: DateTime.add(at, { minutes: 15 }) }),
  // `Expired` arrives only while the state holds its timer, so only while the seat is held.
  update: (message) => (state) =>
    message._tag === 'Expired' ? { _tag: 'Released' } : state._tag === 'Held' ? { _tag: 'Confirmed' } : reject,
  // The timer is data, derived from the state: a confirmed seat holds none, and nothing has to cancel it.
  work: (state) => (state._tag === 'Held' ? { expiry: timer(state.until, { _tag: 'Expired' }) } : noWork),
  project: (state) => ({ status: state._tag }),
})
```

Its rehearsal fires the timer without waiting for it, and its launch stores the seat in SQLite, in
[`examples/quick-start/hold.test.ts`](examples/quick-start/hold.test.ts), which `bun test` runs:

```ts
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import { launch } from '@fgaudo/effect-tea-persistent'
import { rehearse } from '@fgaudo/effect-tea-persistent/testing'
import { hold } from './hold.ts'

// Rehearsed, with no database to set up and no clock: the timer fires because the test fires it.
test('a seat nobody confirms in time is released', () =>
  Effect.runPromise(rehearse(
    hold,
    { at: DateTime.makeUnsafe('2026-11-08T10:00:00Z') },
    Effect.fnUntraced(function*(rehearsal) {
      yield* rehearsal.fire('expiry')
      expect(yield* rehearsal.send({ _tag: 'Confirm' })).toMatchObject({ _tag: 'Rejected' })
      expect(yield* rehearsal.projection).toEqual({ status: 'Released' })
    }),
  )))

// Launched on SQLite: the state is stored, and a retry of a request is answered as the first time.
test('a seat confirmed in time is confirmed once', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch()
    // A reply is kept a day, so a retry within it is answered as the first time.
    const holds = yield* runtime.deploy(hold, { keep: { millis: 86_400_000 } })
    yield* holds.create('seat-12', { requestId: 'hold-1' })
    const confirm = { requestId: 'confirm-1' }
    expect(yield* holds.send('seat-12', { _tag: 'Confirm' }, confirm)).toEqual({ _tag: 'Accepted' })
    expect(yield* holds.send('seat-12', { _tag: 'Confirm' }, confirm)).toEqual({ _tag: 'Accepted' })
    // A reading gives the projection, and the step that left it: the creation was the first, and `Confirm` the second.
    expect(yield* holds.read('seat-12')).toEqual({ step: 2, projection: { status: 'Confirmed' } })
  })).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' })))))
```

An operation, the work a program asks of the world with an idempotency key, is shown by
[`examples/order`](examples/order). [The guide](docs/guide/README.md) writes a program from a requirement, one
piece at a time.

## Why

An entity that lives in time, an order waiting for its payment or a booking held until a deadline, has the
costly bugs: a timer that fires after a cancellation, a retry that pays twice, a process that died halfway
through. The code that prevents them is the same for every entity: a request applied once, a timer that survives
a restart, work resumed after a crash with the key a provider needs to act once, an outbox, a version that reads
what the one before stored. This library writes it once, so that a program holds only its use case.

- **The state is the only truth.** There are no commands and no history to replay: the work under way is derived
  from the state, by `work`, and a state that holds no timer has no timer. A cancellation is a state change,
  and the timer follows.
- **Time is a value.** A timer is data, derived from the state, and a test fires it instead of waiting for it: a
  deadline a month away is tested as fast as one a second away.
- **A program is read in one place.** `update`, `work` and `project` are pure functions over data, with nothing of
  storage, locks, retries or timers in them, and the scenarios read as the use case does, crashes included. What a
  program gets wrong is mostly its use case, and a type error or a failed scenario says so with no database to set up
  and no clock. The few rules that nothing checks are listed in [the design](docs/design.md#what-is-left-to-you). What
  holds where the process may die is checked once, in the library.
- **An entity commits with the application's rows.** `runtime.transaction` runs a boundary's writes to its own tables
  and its calls to several entities in one transaction of the database. They are all stored or none is, so a boundary
  undoes them all where one entity rejects its message. The work they start begins after the commit.
- **One model, in the browser and on the server.** A program is written as in effect-tea: who writes the Elm
  architecture for a screen writes it the same way for an order. The screen and the entity import one module of
  schemas, and the screen takes from `@fgaudo/effect-tea-persistent/program` the schemas of an id, a request id and
  an answer, which reach no module of Node or of Bun. [`examples/seat`](examples/seat) runs a screen and its entity
  so.

## What it is not for

- **A row with no life of its own**, such as a profile or a product. A request handler and a table already serve it,
  with Effect's HTTP and SQL modules. Such a table may live in the runtime's database, under a name that does not
  start with `effecttea_`, which the runtime keeps for its own tables. A row and an entity that must change together
  change in one `runtime.transaction`.
- **A reply that carries data.** A reply says whether a message applied, or why it did not. A caller reads the
  projection after, and an entity that needs a value of another one receives it in the message itself.
- **Entities spread across machines.** The runtime runs where its database is, and nothing assigns the entities to
  machines yet.
- **Entities that must be deleted.** No call deletes an entity, ended or not. A message takes a person's data out of it,
  and [the operator's page](docs/guide/operator.md#the-calls-that-keep-the-database-small) says what stays.
- **One entity under a high rate of messages.** An entity handles one message at a time, and each message is one
  transaction, so one entity goes no faster than the database commits.
- **Production**, while the library is [experimental](#status).

## Compared with

- **[Temporal](https://temporal.io)** stores the history of a workflow, and replays the workflow's code over it, so
  that code must be deterministic. Here the state is stored, nothing is replayed, and no server runs beside the
  database.
- **[Restate](https://restate.dev)** journals each step of a handler, and replays the handler over its journal, on a
  server of its own. Its virtual objects are the closest idea, an entity by key with one call at a time. Here the
  entity is a state machine, not a function that resumes.
- **[Resonate](https://resonatehq.io)** stores the result of each step of an async function as a durable promise.
  After a crash, the function runs again and takes the stored results of the steps already done. Its durable mode
  runs a server of its own beside the database. Here the state is stored, and no function resumes.
- **[Akka Persistence](https://akka.io)** rebuilds an
  event-sourced actor by replaying its events, on the JVM. Here the state after each message is what is stored, and
  the timers and the work are derived from it.
- **[DBOS Transact](https://www.dbos.dev)** is a library that checkpoints each step of a workflow in PostgreSQL,
  with no server of its own. After a crash it runs the workflow again from its start, and takes the stored results
  of the steps already done, so the workflow's code must be deterministic. Here the database holds the state, and no
  function runs again.
- **[XState](https://stately.ai/docs/xstate)** writes an actor as a statechart, whose snapshot the application
  persists and restores itself. Its delayed events and invoked actors live in the process, so the application makes
  them durable. Here the runtime stores each step, and derives the timers and the work from the stored state.
- **Effect's `effect/workflow`** replays the stored results of a workflow's activities, in Effect, as Temporal does.
  Here a program is written as effect-tea's are, and is tested as pure functions.
- **A cron over a table** polls rows by their status. The lock between the cron and the requests, the idempotency
  keys, the retries, and the crash between a call and its record are each written by hand, for each table.

## Examples

Each example is a program with its scenarios as tests. If an example reads badly, the API is wrong.

| Example                                      | What it is                                  | What it shows                                                                                                                 |
| -------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [`quick-start`](examples/quick-start)        | a seat held until a deadline                | a state, a timer derived from it, a rejection, a rehearsal, a launch on SQLite                                               |
| [`order`](examples/order)                    | an order, from its payment to its shipment  | operations with idempotency keys, an email sent at most once, a query across orders, a report from the outbox |
| [`subscription`](examples/subscription)      | a subscription billed every month           | a timer that repeats, a declined charge tried again behind a timer, with its attempts counted in the state                   |
| [`cart`](examples/cart)                      | a cart whose lines reserve their stock      | a list of items inside an entity, each with work of its own under a key with a parameter                                      |
| [`booking`](examples/booking)                | a booking that holds seats of an event      | two entities that talk, rehearsed together and run on the runtime                                                             |
| [`transfer`](examples/transfer)              | accounts that pay each other                | a program that sends to its own kind, two entities that send to each other at once                                            |
| [`lease`](examples/lease)                    | rooms let by contract                       | a row and two entities signed in one transaction, a query that joins the application's rows with what its entities show, a code that changes while it is being told, the contracts of before loaded as entities |
| [`rental`](examples/rental)                  | bikes rented by the minute                  | the guide's running example: a value sent with the request and refused once changed, an id derived from the request id, an email carried into the end, a look-up of a route that another station starts anew, a window a timer closes, a table of the application, a migration, a ride suspended and resumed by a fix |
| [`stream`](examples/stream)                  | meters fed by a stream of readings          | a boundary that acknowledges an item once its answer is stored, an offset kept in the state, a reading its meter dies on, left unacknowledged until a fix applies it |
| [`parcel`](examples/parcel)                  | a parcel, from its quote to its delivery    | an application whole: a depot that parcels share, a label bought once through a long outage, a courier booked at most once, a list by pages, a report from the outbox, a second version over the first one's rows, a page in the browser, an operator's script |
| [`seat`](examples/seat)                      | the quick start's seat with an interface    | a screen of effect-tea in the browser and the entity on the server, with one module of schemas, a boundary of Effect's `HttpApi`, the two programs rehearsed together, and the flow over HTTP |

## Status

The library is published on npm, and is experimental. Its tests kill a process at each point where it may die, but no
application has run on it in production yet.

- **What runs:** a program and its rehearsals, and the runtime on SQLite or PostgreSQL.
- **What does not yet:** the entities assigned to several machines. [`docs/roadmap.md`](docs/roadmap.md) lists the steps in
  order.

**It takes Effect 4.2 alone, from its patch 4.2.2 on.** It depends on Effect's unstable module `effect/sql`, and every
driver of a database that Effect gives is unstable too. Effect may change an unstable API in a minor, and never in a
patch. So a new minor of Effect waits for a release of the library that takes it. An API that changes there costs an
update of the runtime, never of the pure core or of a program.

**Before 1.0 a minor of the library may break a program, and a patch may not.** [`CHANGELOG.md`](CHANGELOG.md) says each
change, and what to do about it:

| What | A patch, as 0.1.1 | A minor, as 0.2.0 |
| --- | --- | --- |
| the names that the three entries export | may add one | may rename one or take it out |
| their types | leaves compiling what compiled | may refuse what compiled |
| the JSON that the schemas of `./program` write, as an `Answer` | leaves it as it is | may change it, and a page left open through the deploy may then have to be loaded again |
| what [the design](docs/design.md) promises | mends what did not keep a promise, and changes none | may change a promise |
| the runtime's tables | leaves them as they are | may migrate them, by an act of the operator |
| the Effect that it takes | may ask for a later patch of the same minor | may move to another minor |

**No release breaks what is stored, nor what other systems hold of it.** Every later release reads what one stored. The
columns of the projections and of the outbox that are open to an application's own SQL stay as they are, and so do the
idempotency keys. [The design](docs/design.md#a-new-release-of-the-library) names them.

## Documentation

The [site](https://fgaudo.github.io/effect-tea-persistent/) holds the guide, the concepts, the design, the glossary,
the examples, the changelog and the API's reference. It shows the branch `main`, which may be ahead of the last release.

- [`docs/guide/README.md`](docs/guide/README.md): the guide, from a requirement to a program, on the rental of
  bikes. Read it first. Its pages by topic, on a screen in the browser, items inside an entity, rows and entities
  together, the outbox, schemas that change and the operator's calls, are read when a program needs them.
- [`docs/concepts.md`](docs/concepts.md): the pieces of a program, what each call answers, and the life of an
  entity, on one page.
- [`docs/design.md`](docs/design.md): the specification. It says what each piece of a program does, how the runtime
  runs it, and what holds at each point where the process may die.
- [`docs/glossary.md`](docs/glossary.md): the words of the design, each defined once.
- [`CHANGELOG.md`](CHANGELOG.md): what each release changes, and what to do before you update.
- [`CONTRIBUTING.md`](CONTRIBUTING.md): the documents, the modules of `src/` and the tables of the storage, and how
  the repository is checked.

## License

[MIT](LICENSE) © Francesco Gaudenzi
