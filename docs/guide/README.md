# From requirements to a program

This guide writes a program from a requirement, one decision at a time. Each section shows the code first, and
then the rule it follows. The code is [`examples/rental`](../../examples/rental), which `bun test` runs. The words
in bold are defined in [`glossary.md`](../glossary.md), and [`design.md`](../design.md) is the specification
behind each rule.

Read the [README](../../README.md) first: its sections The problem and How a program is made say what a state,
`work`, an operation, an incarnation and a projection are.

## Contents

- [The requirement](#the-requirement)
- [What is an entity, and what is a row](#what-is-an-entity-and-what-is-a-row)
- [The states of a ride](#the-states-of-a-ride)
- [The program in one place](#the-program-in-one-place)
- [Messages, and who sends them](#messages-and-who-sends-them)
- [The work a state holds](#the-work-a-state-holds)
- [An operation leaves the state only by its completion](#an-operation-leaves-the-state-only-by-its-completion)
- [An operation that acts on nothing may be dropped](#an-operation-that-acts-on-nothing-may-be-dropped)
- [An attempt after a long outage](#an-attempt-after-a-long-outage)
- [A projection reads no clock](#a-projection-reads-no-clock)
- [A reply carries no data](#a-reply-carries-no-data)
- [A value that changes while it is told](#a-value-that-changes-while-it-is-told)
- [The boundary](#the-boundary)
- [An outcome in one call](#an-outcome-in-one-call)
- [A list across entities](#a-list-across-entities)
- [Rehearsing, then running](#rehearsing-then-running)
- [The rules, in one list](#the-rules-in-one-list)

## The requirement

A city rents bikes by the minute. The requirement, as the business writes it:

- An operator sets each bike's rate per minute.
- A customer opens a bike's page, sees its rate, and rents it. The customer pays the rate they were shown, and
  never another one.
- A bike is ridden by one ride at a time.
- A customer who finds the bike unfit cancels within two minutes, and pays nothing. After two minutes the ride
  is paid by the minute begun.
- The customer gets an email when the ride starts. A second copy of it is worse than none.
- A customer on a ride may name the station they ride to, change it at any time, and see the minutes to it.
- The application already has its customers, each with an email address.

## What is an entity, and what is a row

The rental has two **entities**, a bike and a ride, and one table, the customers.

A bike lives in time: it is docked, then ridden, then docked again, and two rides must never hold it at once. So a
bike is an entity, with its own state and one message at a time. A ride lives in time too: it waits for its bike to
unlock, runs a timer of two minutes, and sends an email. So a ride is an entity of its own, and not a field of the
bike, since a bike has many rides over its life.

A customer has no life of its own. Nothing about a customer waits, expires or retries. So a customer is a row of a
table of the application, read and written by request handlers, as in any backend.

```ts
// A customer has no life of its own, so it is a row of the application's table, and no entity. The table lives in
// the runtime's database, under a name that does not start with `effecttea_`, which the runtime keeps for its own.
export const createCustomers = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, email TEXT NOT NULL)`
})
```

**A row with no life of its own is a table of the application.** The table may live in the runtime's database,
written on the same `SqlClient` the runtime was launched with. Every table, index, trigger and function whose name
starts with `effecttea_` is the runtime's, so an application names nothing of its own with `effecttea_`.

**A row and an entity that change together do so in `runtime.transaction`.** A handler that writes a row and then
creates an entity runs both within `runtime.transaction(…)`, on that same `SqlClient`. Both are stored, or neither is,
so no crash falls between the two. `create` and `send` are a defect inside a transaction that the client's own
`withTransaction` opened. The guide's page on [rows and entities together](rows.md) writes such a handler. It also makes
entities of the rows an application had before.

**`update` still reads no table.** What one decision reads lies in the entity's state, or comes with the message.

An item is an entity when others address it, or when it has a life of its own: a timer, an operation, a rule
that holds across its messages. Otherwise it is a row, or a field of an entity's state. The guide's page on
[items](items.md#where-an-item-goes) says when an item with work of its own stays inside an entity.

## The states of a ride

A ride is one **state** at a time, a value of a `Schema.Union` of tagged structs. Each case holds what the ride
needs in that case, and nothing it does not:

```ts
const State = Schema.Union([
  // Only the bike's reply leaves it.
  Schema.TaggedStruct('Unlocking', { ride: Ride }),
  Schema.TaggedStruct('Refused', { ride: Ride, reason: Schema.Literals(['RateChanged', 'InUse', 'NoSuchBike']) }),
  Schema.TaggedStruct('Riding', {
    ride: Ride,
    startedAt: Schema.DateTimeUtcFromMillis,
    // Until when a cancellation is free, and null once that time has passed: a timer sets it, so that `project`
    // reads it and no clock.
    cancellableUntil: Schema.NullOr(Schema.DateTimeUtcFromMillis),
    email: Email,
    destination: Schema.NullOr(Destination),
  }),
  // The ride is over, and its cost known: only the bike's reply to the dock leaves it.
  Schema.TaggedStruct('Docking', { ride: Ride, costInCents: Schema.Int, email: Email }),
  Schema.TaggedStruct('Ended', { ride: Ride, costInCents: Schema.Int, email: Email }),
])
```

`Ride` holds what the ride was created with: the customer, their email, the bike and the rate. The email, the bike and
the rate are the ride's **flags**, which `init` turns into the first state. The customer is no flag, but whoever asked
for the ride. A time is stored as `Schema.DateTimeUtcFromMillis`, since
everything stored encodes to JSON.

**A field that a value may lack is a `Schema.optionalKey`, with `exactOptionalPropertyTypes` on in `tsconfig.json`.** The
option is no part of `strict`. With it the compiler refuses a field set to `undefined`, which JSON does not hold, and
refuses `Schema.optional` in a program. A project that leaves the option off writes `Schema.optional` instead. A field
set to `undefined` is then stored as left out, and the next step reads it so. Without the option an `optionalKey` set to
`undefined` compiles too, and is a defect. So is an `undefined` within the value of a `Schema.Json`.

An `Option` in such a field is written as `null` where it is `None`, by `Schema.OptionFromNullOr`, or by
`Schema.OptionFromNullishOr` with `{ onNoneEncoding: null }`. Where the schema writes `None` as `undefined`, storing the
value is a defect. Left out, a `None` that clears an email would be read as an email left as it was.

Each case is named for what is under way, as effect-tea names the states of a screen. `Unlocking` says that the
ride is asking the bike to unlock, and `Docking` that it is asking the bike to dock. A reader of the states knows
what the ride does without reading `update`.

## The program in one place

A program is declared in one call, `program(schemas)(pieces)`. The schemas come first, and give every type the
pieces are written in:

```ts
import * as Schema from 'effect/Schema'
import {
  defect,
  noWork,
  type Origin,
  operation,
  program,
  reference,
  reject,
  type Rejected,
  send,
  timer,
} from '@fgaudo/effect-tea-persistent/program'

// …

export const ride = program({
  state: State,
  flags: Flags,
  inbound: Inbound,
  internal: Internal,
  operation: Operation,
  sender: Sender,
  projection: Projection,
})({
  name: 'Ride',
  keys: ['unlock', 'cancellation', 'email', 'route', 'dock'],
  // A customer alone rents: another entity that asks for a ride is refused.
  init: (flags, { from }) =>
    from._tag === 'Caller' ? { _tag: 'Unlocking', ride: { ...flags, customer: from.sender.id } } : reject,
  update: (message, { from, at }) => (state) => …,
  work: (state) => …,
  operations: { … },
  project: (state) => ({ … }),
})
```

The keys of the schemas are `state`, `flags`, `inbound`, `internal`, `operation`, `rejection`, `sender` and
`projection`. A program leaves out what it does not have: the bike declares no `internal` and no `operation`, and
the ride no `rejection`. `state`, `flags`, `inbound` and `projection` are always given, and so is `project`. A
program with no message gives `inbound: Schema.Never` and leaves out `update`. The operations are one schema,
usually a `Schema.TaggedUnion`, whose cases make the values `work` returns:

```ts
const Operation = Schema.TaggedUnion({
  Unlock: { bike: Schema.String, centsPerMinute: Rate },
  Dock: { bike: Schema.String },
  EmailStart: { to: Schema.String, bike: Schema.String },
  FindRoute: { bike: Schema.String, station: Schema.String },
})
```

A module that declares a program imports from `@fgaudo/effect-tea-persistent/program`, which declares a program
and runs none. A browser imports no program, since a program's module brings its runners: it imports a module of
schemas that the program imports too, and the schemas of an id, a request id and an answer from `./program`. The
boundary imports `launch`, `Handle` and `TypesOf` from `@fgaudo/effect-tea-persistent`, and a test imports `rehearse`
and `projectionViolations` from `@fgaudo/effect-tea-persistent/testing`.
Effect's SQL client and its schemas are `import { SqlClient, SqlSchema } from 'effect/sql'`.

## Messages, and who sends them

A ride receives two kinds of **message**:

```ts
const Inbound = Schema.Union([
  Schema.TaggedStruct('EndRequested', {}),
  Schema.TaggedStruct('CancelRequested', {}),
  Schema.TaggedStruct('DestinationSet', { station: Schema.String }),
])

const Internal = Schema.Union([
  Schema.TaggedStruct('Unlocked', {}),
  Schema.TaggedStruct('UnlockRefused', { reason: Schema.Literals(['RateChanged', 'InUse', 'NoSuchBike']) }),
  Schema.TaggedStruct('CancellationClosed', {}),
  Schema.TaggedStruct('Docked', {}),
  Schema.TaggedStruct('StartEmailed', {}),
  Schema.TaggedStruct('StartEmailUnsure', {}),
  Schema.TaggedStruct('RouteFound', { minutes: Schema.Int }),
])
```

**Inbound** messages come from callers, the customer here. One may arrive in any state: a slow phone, a retry, a
second device. So `update` **rejects** an inbound message that does not apply, and never fails on it:

```ts
// The email under way is carried into the next state, with its key.
EndRequested: () =>
  state._tag === 'Riding' && isCustomer(from, state.ride)
    ? {
      _tag: 'Docking',
      ride: state.ride,
      costInCents: costOf(state.ride, state.startedAt, at),
      email: state.email,
    }
    : reject,
```

**Internal** messages come from the ride's own work: the answer of an operation, the firing of a timer. The
runtime delivers one only while the state still holds the work that sends it. So an internal message in a state
that holds no such work cannot arrive, and `update` answers it with a **defect**:

```ts
Docked: () =>
  state._tag === 'Docking'
    ? { _tag: 'Ended', ride: state.ride, costInCents: state.costInCents, email: state.email }
    : defect('a bike was docked while nothing was docking it'),
```

A defect on an internal message **suspends** the entity until an operator resumes it, after a fix. A defect on an
inbound message fails that request alone. Nothing of the message is stored, the caller's `send` dies with the
defect, and the entity handles its next message as usual. Either way, a defect says the program is wrong, not the
caller.

`update` matches the message with `Match`, and writes its return type once, so that each case's object keeps its
literal `_tag`:

```ts
update: (message, { from, at }) => (state) =>
  Match.value(message).pipe(
    Match.withReturnType<State | Rejected>(),
    Match.tagsExhaustive({
      EndRequested: () => …,
      CancelRequested: () => …,
      Unlocked: () => …,
      // …, one case for each inbound and internal message
    }),
  ),
```

A program with reasons writes `Rejected<Reason>`, as the bike writes `Rejected<Rejection>`. Without the return
type, a case's `{ _tag: 'Docking', … }` widens to a `string` tag, and the compiler refuses the union with an error
that names `string`. A `switch` that returns from each case types as well. `rejectWith('InUse')` keeps its literal
reason either way.

`meta.from` says who sent an inbound message. It is an `Origin`: `{ _tag: 'Caller', sender }` for a caller, where
`sender` is a value of the program's `sender` schema, and `{ _tag: 'Entity', entity: { name, id } }` for another
entity's operation. The ride accepts an end only from its own customer, so `update` decides who may do what:

```ts
const isCustomer = (from: Origin<Sender>, ride: Ride) => from._tag === 'Caller' && from.sender.id === ride.customer
```

`Origin` has a third case, `Self`, for the entity's own internal messages, which `update` never needs to check.
`meta.at` is the time the runtime handles the message, and is how `update` reads time while it stays a pure
function. The cost of a ride is computed from it.

`init` is given the same `meta`, of the creation: `from` says who asked for the entity, and `at` when. So the ride takes
its customer from `from`. A customer in the flags too would be a second one, which may not be the one who asked. `init`
decides who may create an entity, as `update` decides who may send a message, and it rejects anyone else.

## The work a state holds

There are no commands. A ride does not "start a timer" in `update`. Instead, `work` says what each state holds,
under the **keys** the program declares:

```ts
keys: ['unlock', 'cancellation', 'email', 'route', 'dock'],

// …

work: (state) =>
  Match.valueTags(state, {
    Unlocking: ({ ride }) => ({
      unlock: Operation.cases.Unlock.make({ bike: ride.bike, centsPerMinute: ride.centsPerMinute }),
    }),
    Refused: () => noWork,
    Riding: ({ ride, cancellableUntil, email, destination }) => ({
      ...(cancellableUntil === null
        ? noWork
        : { cancellation: timer(cancellableUntil, { _tag: 'CancellationClosed' }) }),
      ...emailing(ride, email),
      ...routing(ride, destination),
    }),
    // …
  }),
```

The runtime compares the work of each new state with the work of the state before. A key that appears starts its
work, a key that stays keeps it running, and a key that goes ends it. A key whose value is `undefined` holds no work, as
a key left out does. A ride that leaves `Riding` holds no
`cancellation` key, so its timer is gone, and nothing had to cancel it.

There are two kinds of work. A **timer** delivers one message at a time. An **operation** is data, here a case of
`Operation`, which a **runner** in `operations` turns into an effect:

```ts
operations: {
  Unlock: operation.atLeastOnce(unlock),
  Dock: operation.atLeastOnce(dock),
  // Sent at most once: a second email is worse than none, and the state says when it is not known.
  EmailStart: operation.atMostOnce(emailStart, (): Internal => ({ _tag: 'StartEmailUnsure' })),
  // It only reads, so a state may drop it or change it while it runs.
  FindRoute: operation.droppable(findRoute),
},
```

A runner is a function from the operation to an effect that ends with one of the program's internal messages. It asks
for the services it needs, here a `Mailer` and the `Routes` of the city, each declared by the application with
`Context.Service`. It sees the operation, never the state. Beside the operation, a runner is given a record with the
`id` of its entity, for a service that must know which entity it acts for. So the order tells its warehouse which order
to prepare. No other piece of a program is given the id: `init` gets the flags and the `meta` of the creation, and
`update` the message and its `meta`. So a program carries the id in its flags only where `init`, `update` or `project`
needs it, and never for a runner.

The runner's declaration says what a crash does to it, its **delivery**. An operation the process died during
runs again if it is declared `atLeastOnce`, or with `operation`, which gives the runner an **idempotency key** to
pass to a service such as a payment provider. Such a runner finds the key beside the id, in the same record:

```ts
const charge = Effect.fn('Charge')(
  function*({ payment, totalInCents }: Extract<Operation, { _tag: 'Charge' }>, { idempotencyKey }: IdempotentRunnerMeta) {
    const payments = yield* Payments
    return yield* payments.charge({ payment, totalInCents, idempotencyKey })
  },
  Effect.match({
    onSuccess: (charge): Internal => ({ _tag: 'ChargeSucceeded', charge }),
    onFailure: (): Internal => ({ _tag: 'ChargeDeclined' }),
  }),
)

// in the program:
operations: {
  // A payment provider caps the length of an idempotency key, and an order's id may be long: the provider is
  // given the key's digest.
  Charge: operation.digest(charge),
  TellWarehouse: operation(tellWarehouse),
  // …
},
```

This one is the order's, of [`examples/order`](../../examples/order/order.ts). `IdempotentRunnerMeta` is the type of the
record that such a runner is given, and `RunnerMeta` the type of the record with the id alone. The digest has 43
characters, whatever the length of the key. A failure the provider may recover from is retried inside the runner, with
`Effect.retry` and a schedule that ends, under the same key. An expected failure, such as a declined card, becomes an
internal message, and the state decides what follows. **The key is of one run.** An attempt that the state starts later
is another run, with another key, and [a section below](#an-attempt-after-a-long-outage) says which key such an attempt
gives the service.

An operation declared `atMostOnce` is not run again, and delivers the message given beside it
instead. The requirement says that a second email is worse than none, so the email is at most once, and the state
records `Unsure` when a crash leaves it unknown. An operation that only reads or computes is declared `droppable`, and
runs again too. What a state may do with it is the subject of [a section
below](#an-operation-that-acts-on-nothing-may-be-dropped).

## An operation leaves the state only by its completion

The ride's email is under way from the moment the ride starts. The customer may end the ride before the mail
server answers. So the states after `Riding` carry the email, and `work` keeps it under its key:

```ts
// The email under way, in every state that holds it. The same value under the same key keeps the email running:
// a state that dropped it while it runs would be a defect.
const emailing = (ride: Ride, email: Email) =>
  email === 'Sending' ? { email: Operation.cases.EmailStart.make({ to: ride.email, bike: ride.bike }) } : noWork

// …
// The email is carried, and the look-up of the route is dropped.
Docking: ({ ride, email }) => ({
  dock: Operation.cases.Dock.make({ bike: ride.bike }),
  ...emailing(ride, email),
}),
Ended: ({ ride, email }) => emailing(ride, email),
```

**An operation under way leaves the state only by its completion**, unless it is declared droppable. A step whose next state drops the key of an
operation still running is a defect, and so is a step that changes the operation under the key. The operation may
have acted on the world already, and the runtime cannot take that back. So a state that follows an operation
carries it as a field, here `email`, and `work` returns the same operation under the same key until its answer
arrives. Only `StartEmailed` or `StartEmailUnsure` moves `email` past `Sending`.

The first version of a program usually forgets this. A ride whose `Ended` holds no email passes every rehearsal
that answers the email before the end. In production the customer's end dies the first time a customer ends a ride
before the mail server has answered, and the ride cannot end until a fix is deployed. The rehearsal
`a ride whose end drops the email under way fails the end with the defect, and is not suspended` of
[`scenarios.test.ts`](../../examples/rental/scenarios.test.ts) shows the defect.

A timer has done nothing yet, so a state may drop it at any time.

## An operation that acts on nothing may be dropped

The customer names a station, and the ride looks up the minutes to it. The customer may name another station before
the answer arrives, or end the ride. Nobody needs the first answer then, and nothing in the world has to be taken
back, since the look-up only read. So its runner is declared with `operation.droppable`, and the ride holds the
look-up only while it needs it:

```ts
const findRoute = Effect.fn('FindRoute')(
  function*({ bike, station }: Extract<Operation, { _tag: 'FindRoute' }>) {
    const routes = yield* Routes
    return { _tag: 'RouteFound', minutes: yield* routes.minutes({ bike, station }) } satisfies Internal
  },
)

// …
// The look-up under way, only while the minutes are not known. It acts on nothing, so any state may drop it, and
// another station under the same key starts it anew.
const routing = (ride: Ride, destination: Destination | null) =>
  destination !== null && destination.minutes === null
    ? { route: Operation.cases.FindRoute.make({ bike: ride.bike, station: destination.station }) }
    : noWork

// in update:
DestinationSet: ({ station }) =>
  state._tag === 'Riding' && isCustomer(from, state.ride)
    ? { ...state, destination: { station, minutes: null } }
    : reject,
```

**A droppable operation is a read or a computation, which a state may drop or change while it runs.** What happens
to a look-up under way follows from the work of the next state:

- **Another station** changes the operation under the key `route`. The runtime interrupts the first look-up, and
  starts another. For an operation of any other delivery, the same step is a defect.
- **The end of the ride** gives a state whose work holds no `route`. The runtime interrupts the look-up, and
  `Docking` carries no field for it, as it must for the email.
- **The same station again**, while its minutes are looked up, gives the same operation under the same key. The
  look-up goes on.
- **A crash** loses the look-up, and the next process runs it again.

An answer that comes from a look-up dropped or changed is dropped too, so `RouteFound` always answers for the
station the state holds. A rehearsal shows it:

```ts
yield* rehearsal.send({ _tag: 'DestinationSet', station: 'station-3' }, { sender: ann })
const first = yield* rehearsal.pending('route')
// Another station changes the operation under its key: the look-up starts anew, and the first answer is dropped.
yield* rehearsal.send({ _tag: 'DestinationSet', station: 'station-4' }, { sender: ann })
expect(yield* rehearsal.answer(first, { _tag: 'RouteFound', minutes: 5 })).toBe('Dropped')
```

A droppable runner must change nothing outside, since the runtime may cut it at any point and run it any number of
times. A request to another entity is an act on that entity, so a droppable runner that calls `send` or `create`
does not compile. The library cannot see any other act, such as a write to a service, so that rule is yours to keep.
The runtime interrupts the runner's effect and waits for none of its finalizers.

## An attempt after a long outage

No operation of the ride needs this section. Its code is the parcel's, of
[`examples/parcel`](../../examples/parcel/parcel-operations.ts), which buys a shipping label from a carrier. A label
costs money, and one parcel buys one label.

A runner retries a short outage by itself. An outage of an hour is waited for in the state, since a crash starts a
runner's schedule again from its first try. So the runner gives up after a few tries, and delivers a message that says
so. The parcel then waits behind a timer, and tries again:

```ts
// in update:
LabelUnavailable: () =>
  state._tag === 'BuyingLabel'
    ? { ...state, _tag: 'LabelDelayed', until: DateTime.add(at, { minutes: 10 }) }
    : defect('a label was unavailable while none was being bought'),

// in work:
LabelDelayed: ({ until }) => ({ delay: timer(until, { _tag: 'DelayPassed' }) }),
```

**A service that did not answer may have acted.** The carrier may have sold the label, and only its answer was lost. The
second attempt is a new run of the operation, and the library gives each run an idempotency key of its own. The carrier
would take that key for another purchase, and sell a second label. So the parcel gives the carrier a key that every
attempt carries, its own id:

```ts
const buyLabel = Effect.fn('BuyLabel')(
  function*({ weightInGrams, address }: OperationOf<'BuyLabel'>, { id }: RunnerMeta) {
    const labels = yield* Labels
    const label = yield* labels.buy({ weightInGrams, address, idempotencyKey: id }).pipe(Effect.retry(shortOutage))
    return { _tag: 'LabelBought', label } satisfies Internal
  },
  // …
)

// in the program:
BuyLabel: operation.atLeastOnce(buyLabel),
```

The parcel holds the attempt under the key `label` and the wait under the key `delay`. One key may hold the two in turn,
since no state holds both. So a program that sends each invoice of a list needs one key with a parameter, and not two.

`OperationOf` and `shortOutage` are the parcel's own: the type of one operation, and the few tries of a short outage.
The runner does not use the library's key, so its delivery is `atLeastOnce`. The id alone is the key because a parcel
buys one label, and the carrier hears from parcels alone. An entity that buys twice, or shares the service with another
program, adds to the id a name for the purchase. An application that runs on several databases, as one for each customer,
adds a name for the database too, since two of them may hold a parcel of one id. A service that caps the length of a key needs an id that fits, which
the boundary derives from the caller's request id.

**An attempt after an answer that was lost carries the key of the attempt before.** An attempt after a refusal is
another act, and needs another key. A card that was declined is charged again under the key the library gives the new
run, as [`examples/subscription`](../../examples/subscription/subscription.ts) does two days later. A program that meets
both makes the key of the id and of a count that only a refusal raises.

**An entity that stops trying after a lost answer does not know whether the service acted.** So the state it ends in
says that nobody knows, and a person asks the service.

## A projection reads no clock

A customer may cancel for two minutes. The obvious projection compares the start with the current time. That
projection would be wrong, and the library gives it no clock to read. Instead the state holds the end of the
window, and a timer sets it to null when the window closes:

```ts
// Until when a cancellation is free, and null once that time has passed: a timer sets it, so that `project`
// reads it and no clock.
cancellableUntil: Schema.NullOr(Schema.DateTimeUtcFromMillis),

// in update:
CancellationClosed: () =>
  state._tag === 'Riding' && state.cancellableUntil !== null
    ? { ...state, cancellableUntil: null }
    : defect('the cancellation closed while it was not open'),

// in project:
canCancel: state._tag === 'Riding' && state.cancellableUntil !== null,
```

**A projection reads no clock.** The runtime stores the **projection** in the step that computes it, and a caller
reads the stored row. A projection that read the clock would be true when it was written and false later, and
every query over it would be stale. So an action that becomes allowed, or stops being allowed, at a time is a field
of the state, which a timer changes at that time.

The projection shows the actions it allows, as `canEnd` and `canCancel`. It shows only actions `update` accepts,
and every one it accepts. `projectionViolations(program, allows)` checks it for generated states, in
[`ride.test.ts`](../../examples/rental/ride.test.ts). `allows` gives, for each inbound message, whether the
projection allows it to its sender, as `{ EndRequested: (projection) => projection.canEnd }`. A message left out of
`allows` is not checked. Each function is
given the projection, the message and the sender, `(projection, message, sender) => boolean`. The function
`projectionViolations` returns takes a state, the candidates as `{ message, sender }`, and a time, and gives
every violation: `Rejected` for a message the projection allows and `update` rejects, `Missing` for the other
way round. A message whose step is a defect, or that its schema refuses, is `Failed`, with the reason, whether
the projection allows it or not. So the check also finds an action that would drop an operation before its
completion. It throws on a state no entity could hold, as one its schema refuses. A projection that shows the
actions of several senders says in `allows` whose each action is. In
[`subscription.test.ts`](../../examples/subscription/subscription.test.ts), support's action is `CreditGranted:
(projection, _, sender) => sender._tag === 'Support' && projection.canGrantCredit`. The test then sends every
message from every sender, and a message from a sender who may not send it must be rejected.

The projection is JSON, and its schema decodes to the type it encodes to, so that `read` and the outbox give one
shape. So a time is its milliseconds, and a schema such as `Schema.NumberFromString` does not compile there.

`update` trusts the timer in the same way. `CancellationClosed` is the fact that the time has passed, and
`CancelRequested` checks only `cancellableUntil !== null`. It never compares `meta.at` with the window's end.

## A reply carries no data

A ride must unlock its bike at the rate its customer was shown. The rate is the bike's, and the bike may change it
at any time. The ride cannot ask the bike for its rate: a **reply** says only whether a message applied, or why
not, and never carries data. So the rate travels with the request, and the bike refuses it if it has changed:

```ts
// bike.ts
UnlockRequested: ({ centsPerMinute }) =>
  ride === null
    ? reject
    : state._tag === 'Ridden'
    ? rejectWith('InUse')
    : centsPerMinute !== state.centsPerMinute
    ? rejectWith('RateChanged')
    : { ...state, _tag: 'Ridden', ride },
```

**A value one entity needs of another travels with the request, and the receiver refuses a value that changed
since.** The boundary read the rate off the bike's projection when it served the bike's page. The customer's rent
carries it, the ride's flags store it, and the ride's operation sends it to the bike:

```ts
const unlock = Effect.fn('Unlock')(
  function*({ bike, centsPerMinute }: Extract<Operation, { _tag: 'Unlock' }>) {
    const reply = yield* send(Bike, bike, { _tag: 'UnlockRequested', centsPerMinute }, 'unlock')
    // A rejection with no reason means the two entities disagree: a ride unlocks as itself.
    return reply._tag === 'Accepted'
      ? { _tag: 'Unlocked' } satisfies Internal
      : reply._tag === 'NotFound'
      ? { _tag: 'UnlockRefused', reason: 'NoSuchBike' } satisfies Internal
      : reply.reason !== null
      ? { _tag: 'UnlockRefused', reason: reply.reason } satisfies Internal
      : yield* Effect.die('the bike rejected an unlock for no reason')
  },
)
```

A **reason** of a rejection, `RateChanged` or `InUse`, is the one thing a reply may carry. The bike declares its
reasons with a `rejection` schema, and `rejectWith` gives one. `send` is called only from an operation, never from
`update`: a step never waits for another entity. An entity knows who sent a message from `meta.from`, which reads
`Entity` with the sender's name and id when another entity sent it. The bike records the ride that holds it from
there, and docks only that ride.

The operation runs at least once. Run again after a crash, it sends the same request under the same name,
`'unlock'`, and gets the reply the bike stored the first time. So the bike is unlocked once, however many times the
operation runs.

A `NotFound` is kept for the operation too, even if the other entity is created later. So a runner that dies on
`NotFound` suspends its entity, and dies again at each `resume`. A runner turns `NotFound` into a message, as `unlock`
does. A program that wants to ask again starts the operation anew from its state, and the new run is given a new
answer. The parcel of [`examples/parcel`](../../examples/parcel/parcel.ts) asks again after an hour for a place in a
depot that is full, or not open yet.

An operation creates an entity with `create(receiver, id, name, flags)`, where `flags` are left out if the program
takes none. A runner whose receiver may not exist yet creates it first, and then sends to it. The creation is answered
`AlreadyExists` where another creator came before, and the runner goes on.

The two programs name each other, so each imports only the other's types, through a **reference**:
`reference<typeof bike>('Bike')`. Only the ride sends. Where a program sends to its own kind, each runner that does
has its return type written, since TypeScript cannot infer types that depend on themselves. Where two programs send to
each other, the runners of one that send to the other do. An `init` or an `update` that asks whether its `from`
is such a program does so in a function of its own, whose return type is written too, as the bike does:

```ts
const rideOf = (from: Origin<Sender>): string | null =>
  from._tag === 'Entity' && from.entity.name === Ride.name ? from.entity.id : null
```

The accounts of
[`examples/transfer`](../../examples/transfer/account.ts) pay each other this way:

```ts
const pay = Effect.fn('Pay')(function*({ to, cents }: Operation): Effect.fn.Return<Internal, never, Entities> {
  const reply = yield* send(Account, to, { _tag: 'Paid', cents }, 'pay')
```

Design.md's [entities that talk](../design.md#entities-that-talk) says the rest.

## A value that changes while it is told

No entity of the rental needs this section. Its code is in [`examples/lease`](../../examples/lease/lease.ts), the lease
of a room whose door opens with a code. The tenant changes the code at any time, and the lease tells the room each time.
The tenant may change it again before the room has answered. A state whose operation carried the new code would change an
operation under way, which is a defect.

**So the state holds two values: the one it wants told, and the one it is telling.** The lease's `terms.code` is what the
tenant wants, and `lock` is what the room's lock knows:

```ts
// What the room's lock knows of the code: the last one it was told, or the one it is being told now.
const Lock = Schema.Union([
  Schema.TaggedStruct('Told', { code: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct('Telling', { code: Schema.NullOr(Schema.String) }),
])

// …

/** The code the lock should know: the tenant's, and none once the lease has ended. */
const wanted = (state: State) => state._tag === 'Active' ? state.terms.code : null

// While the lock is being told a code, the state keeps that code, and tells the wanted one afterwards.
const tellingWanted = (state: State): State =>
  state.lock._tag === 'Telling' || state.lock.code === wanted(state)
    ? state
    : { ...state, lock: { _tag: 'Telling', code: wanted(state) } }
```

**One function runs after every branch of `update`.** The branches stand in a function of their own, `handled`, and
none of them starts a telling. `update` calls `handled`, and then `tellingWanted` on the state that `handled` gave.
`isRejected` tells a rejection, which `update` returns as it is, from a state. `Update`, of
`@fgaudo/effect-tea-persistent/program`, is the type of an `update`. Its last parameter is the type of the program's
reasons to reject, `never` for a program with none:

```ts
const handled: Update<State, Inbound | Internal, Sender, never> = (message, { from }) => (state) => {
  switch (message._tag) {
    case 'CodeChanged':
      return state._tag === 'Active' && from._tag === 'Caller' && from.sender._tag === 'Tenant' &&
          from.sender.id === state.terms.tenant
        ? { ...state, terms: { ...state.terms, code: message.code } }
        : reject
    // …
    case 'LockTold':
      return state.lock._tag === 'Telling'
        ? { ...state, lock: { _tag: 'Told', code: state.lock.code } }
        : defect('the lock was told while nothing was telling it')
  }
}

// in the program:
update: (message, meta) => (state) => {
  const next = handled(message, meta)(state)
  return isRejected(next) ? next : tellingWanted(next)
},

// in work:
...(state.lock._tag === 'Telling'
  ? { lock: Operation.make({ room: state.terms.room, code: state.lock.code }) }
  : noWork),
```

So a branch added later cannot forget to tell the lock. When the room's answer arrives, `update` starts the next telling
if the code has changed meanwhile.

A code changed twice during one telling is told once more, with the last value. The code between the two is never told,
since the room needs only the last. At the end of the lease the wanted code is null, which the room is told in the same
way. Where the receiver needs every value, as each reading of a meter, the state holds a list of those not told yet.
`work` gives the first of the list under one key, and its answer takes it out.

**A message of another entity may arrive before the answer to a request sent to it earlier.** The receiver starts its
own work once it has committed, and the answer reaches the sender in a step of its own. A kitchen asked to cook a dish
may so tell the table `Ready` while the table is still asking. So the state that asks takes that message too, and keeps
its operation under its key until the answer arrives. An `update` that rejected the message as too early would lose it,
since the other entity is told `Rejected`.

## The boundary

The **boundary** is the application's code between a request handler and the runtime. It authenticates the
customer, reads what it needs, and calls `create` and `send`:

```ts
export const rent = (rides: Handle<TypesOf<typeof ride>>) => (request: RentRequested) =>
  Effect.gen(function*() {
    const found = yield* customerOf(request.customer)
    if (Option.isNone(found)) return { _tag: 'NoSuchCustomer' } as const
    const customer = found.value
    const id = rideOf(request)
    // The ride needs the customer's email and the bike's rate, and a reply carries no data: both travel with the
    // creation. The bike refuses the rate if it has changed since the customer was shown it. The customer is the sender,
    // and no flag. The ride's id holds the customer, so no other caller sends this ride a request under the request id
    // the customer chose.
    yield* rides.create(id, {
      flags: {
        email: customer.email,
        bike: request.bike,
        centsPerMinute: request.centsPerMinute,
      },
      requestId: request.requestId,
      sender: { _tag: 'Customer', id: request.customer },
    })
    return { _tag: 'Rented', ride: id } as const
  })
```

`customerOf` reads the customer's row with Effect's `SqlSchema.findOneOption`, which decodes the row through a
schema and gives `Option.none()` when there is none:

```ts
const customerOf = Effect.fnUntraced(function*(id: string) {
  const sql = yield* SqlClient.SqlClient
  return yield* SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ email: Schema.String }),
    execute: (id) => sql`SELECT email FROM customers WHERE id = ${id}`,
  })(id)
})
```

Every `create` and `send` carries a **request id**. **A request is its request id.** A retry under the same request
id is given the stored reply, and the message is applied once. The first reply answers a request under a used id,
whatever message or flags the request carries, and nothing of that request is applied. So the boundary makes a
request id unique among the callers of an entity. It draws a UUID that the client keeps for its retries, or it puts
the caller's identity before an id the caller chose. The ride's boundary puts the customer in the id of the ride,
so the request id that a customer's app chose reaches no ride of another customer.

A caller's id and request id are text a database holds, of at most 256 bytes as JSON, and an id is not empty.
`create` and `send` refuse anything else as their caller's defect. So a boundary that decodes a request over a
protocol decodes an id with the schema `Id` of `@fgaudo/effect-tea-persistent/program`, and a request id with
`RequestId`, and refuses a bad one as a bad request. The same entry gives `Answer(rejection)` and
`Creation(rejection)`, the schemas of what `send` and `create` are answered for the program's `rejection` schema. A
program that rejects with no reason calls them with none, and its reason is null.

The sender is given with each call, and `init` or `update` reads it in `meta.from`. The runtime never stores a caller's sender,
and the program's `sender` schema only types it.

The deploy of the program gives a `keep`, the time the boundary's protocol retries for, counted to the last retry's
step. The reply to each `send` is kept for that time from the step that answers. A request stepped after it is a new
request, and is applied again. A protocol that sends no retry gives `{ millis: 0 }`, and no reply is stored.
`keep: 'forever'` keeps the replies for ever. A program served over two protocols gives the longer time.

A caller may be offline for days, as a phone on a building site. It sends what it holds once it is back, under the
request ids it drew before. So the `keep` is the longest time it may be away. `meta.at` is then the time the message
arrives, and a message that must say when something happened holds that time itself.

**A call that failed for now fails with `Unavailable`**, the one error in the types of a handle. The connection
dropped, or the server restarts, and the same call may succeed later. Or PostgreSQL takes no writes, as for a while
after a failover, or for as long as its host keeps it read-only for a full disk. Or a newer process was launched on the
database, as by a deploy, and serves the request sent again. The runtime does not try the call again, since only the
boundary knows how long its caller waits. The call may have been applied, since the answer to its commit may be what
was lost. So the boundary answers that its caller may retry, as `503` over HTTP, and the caller sends the same request
id, within the `keep`. The ride's `rent` lets the error through to its handler, and
[`examples/seat`](../../examples/seat/boundary.ts) maps it. Any other failure of the database is a defect.

A boundary that bounds its caller's wait gives the call up, as by `Effect.timeout`. The call ends then, though another
step or a `runtime.transaction` holds the entity, and it may have been applied. So the boundary answers it as
`Unavailable`. The time it allows is longer than a step takes, since a `send` given up before its commit stores nothing.
On SQLite alone a call given up may end later. While another client writes the same file, a `send` waits with its whole
process, for up to the `busyTimeout` of the runtime's client, 5 s by default.

The ride's id is derived from the request id:

```ts
export const rideOf = (request: Pick<RentRequested, 'customer' | 'requestId'>) =>
  JSON.stringify([request.customer, request.requestId])
```

**The id of an entity a caller creates is derived from the caller's request id.** The customer's app sends its rent
again when it never received the answer. A boundary that drew a fresh id, such as a UUID, at each try would create a
second ride on the retry, and that ride would find the bike in use. With the id derived from the request, the retry
is answered `Created` again, however late it comes, and creates nothing. The customer chose the request id, so the
ride's id holds the customer before it, as JSON, since a separator could appear in either part. An operation that
creates an entity follows the same rule: the id comes from the operation's own data, never from a random draw. The test
`a ride id drawn anew at each try creates a second ride, which the bike refuses` of
[`runtime.test.ts`](../../examples/rental/runtime.test.ts) shows what goes wrong otherwise.

An entity that the application has one of, or a few, is created as the server starts, under a constant request id. Each
later start is answered `Created`, and changes nothing. The depots of
[`examples/parcel`](../../examples/parcel/runtime.ts) are made so:

```ts
for (const { id, capacity } of openDepots) {
  yield* depots.create(id, { flags: { capacity }, requestId: 'open' })
}
```

The answer of `create` says only that the ride exists. The customer's app then reads the ride's projection with
`read`, to learn whether the bike unlocked, or why it refused. A reading gives the projection with its `step`. An
app that follows the ride passes that step to `readAfter(id, step)`, and is answered once a step has changed the
projection, with no request in between. The guide's page on [a screen](screen.md) follows an entity so, from a browser.

## An outcome in one call

The answer of `create` or `send` says that the message applied, and not what came of it. A customer who stands beside the
bike wants one answer: it unlocked, or it did not. So the boundary creates the ride, and then reads it until its status
says that the bike has answered:

```ts
/** The status of a ride once its bike has answered, however many steps that takes. */
const answered = Effect.fnUntraced(function*(rides: Handle<TypesOf<typeof ride>>, id: string) {
  // A `step` of 0 is before the ride's creation, so the first reading is given at once.
  let reading = yield* rides.readAfter(id, 0)
  while (reading.projection.status === 'Unlocking') reading = yield* rides.readAfter(id, reading.step)
  return reading.projection
})
```

**The wait has a bound, and passing it is an answer of its own.** `readAfter` waits with no limit. A bike that is
suspended answers nobody until an operator resumes it, and the ride then stays in `Unlocking`. So the boundary waits for a
time that its caller chooses:

```ts
export const rentAndWait = (rides: Handle<TypesOf<typeof ride>>, patience: Duration.Input) =>
  Effect.fn('rentAndWait')(function*(request: RentRequested) {
    const rented = yield* rent(rides)(request)
    if (rented._tag === 'NoSuchCustomer') return rented
    const found = yield* Effect.timeoutOption(answered(rides, rented.ride), patience)
    return Option.isNone(found)
      ? { _tag: 'StillUnlocking', ride: rented.ride } as const
      : found.value.status === 'Refused'
      ? { _tag: 'Refused', ride: rented.ride, reason: found.value.refusal } as const
      : { _tag: 'Unlocked', ride: rented.ride } as const
  })
```

The test `a bike suspended holds up the ride that waits to unlock it, until the bike is resumed` of
[`runtime.test.ts`](../../examples/rental/runtime.test.ts) passes the bound, with a patience of 50 ms.

`StillUnlocking` is no failure. The ride goes on, and the customer may still be given the bike. The answer carries the
ride's id, so the customer's app reads the ride later, or sends the same request again and waits for the same ride. A
status the wait ends on is one that the entity never goes back from: a loop until `Riding` alone would never end for a
ride that was refused.

The boundary waits after its `create` or `send`, and never within a `runtime.transaction`.

## A list across entities

A page of the staff lists the parcels that are late, the longest late first. `read` gives one entity by its id. A list
is a **query**, which filters and orders by an **index** the program declares. An index is a function of the projection,
declared with the type of its values by `index.string`, `index.number` or `index.boolean`. It gives a value of that
type, or null:

```ts
// parcel.ts
indexes: { lateSince: index.number(({ lateSince }) => lateSince) },
```

The boundary of [`examples/parcel`](../../examples/parcel/boundary.ts) asks for a page at a time:

```ts
const rows = yield* parcels.query({
  where: [{ index: 'lateSince', is: '<>', value: null }],
  order: { index: 'lateSince' },
  limit,
  after: after && { id: after.id, indexes: { lateSince: after.lateSince } },
})
```

**A page starts after the last row of the page before.** `after` takes that row, or its `id` and `indexes` alone. So a
boundary gives its client those two values, and the client sends them back for the next page. The first page has no
`after`. Every criterion of `where` holds of each row found. A row that a step or a `reindex` moves between two pages
may be given twice, or not at all. So a program that must handle every row once asks for the pages while no `reindex`
runs, and orders them by an index that no step changes, or by no index, which orders them by id.

**A row whose index is null holds no value.** `<> null` finds the rows that hold a value, and `= null` those that hold
none. A comparison with any other value, `<> 7` included, leaves out the rows that hold none. Ordered by the index,
those rows come first, and last where the order is `descending`.

**A query compares an index with a value of the index's type**, and one of another type does not compile. Numbers are
ordered as numbers, strings by their bytes of UTF-8, and `false` before `true`, on SQLite as on PostgreSQL.

**Nothing tells a caller that a list has changed.** `readAfter` follows one entity. So a page that shows a list asks for
it again at an interval.

An index added to a program with entities stored, or declared again with another type, finds them once an operator
has run [`reindex`](schemas.md#how-a-stored-row-is-read).

**Any other question is asked by the application's own SQL**, of the table where the runtime writes what each entity
shows. [Rows and entities in one query](rows.md#rows-and-entities-in-one-query) joins it with the application's rows,
and the page on items [searches it](items.md#finding-the-carts-that-hold-an-article) by one of several values that an
entity holds.

## Rehearsing, then running

A program is tested first with no database to set up and no clock. `rehearse` runs one entity, and the test answers each
operation and fires each timer:

```ts
test('a cancellation is free for two minutes, and refused once the timer has fired', () =>
  Effect.runPromise(rehearse(
    ride,
    start,
    Effect.fnUntraced(function*(rehearsal) {
      yield* rehearsal.answer('unlock', { _tag: 'Unlocked' })
      expect(yield* rehearsal.projection).toMatchObject({
        canCancel: true,
        cancellableUntil: DateTime.toEpochMillis(DateTime.add(at, { minutes: 2 })),
      })
      yield* rehearsal.advance({ minutes: 2 })
      expect(yield* rehearsal.projection).toMatchObject({ canCancel: false, cancellableUntil: null })
      expect(yield* rehearsal.send({ _tag: 'CancelRequested' }, { sender: ann })).toMatchObject({ _tag: 'Rejected' })
    }),
  )))
```

`answer('unlock', …)` completes the operation under the key `unlock`, and gives `'Delivered'`, or `'Dropped'` when
the operation's incarnation has moved on. `advance` moves the rehearsal's time, and fires each timer due. `fire` does so
up to the time of the timer under a key. The test fails where the runtime would never stop: where a timer fires twice in
one state, as one whose time a failed attempt left as it was, or where an operation comes back the same from its own
end. An operation takes no time in a rehearsal, so a test of a timer due at the time of a step calls `advance(1)` before
it answers.

`pending('email')` gives the work under way under a key, and fails the test when there is none. Its `work` is the
operation or the timer, as the state holds it. Its `idempotencyKey` is the one that an idempotent runner is given, and
null for any other work. Its `incarnation` tells two runs of one key apart.
`underWay('email')` gives null where there is none. `state` and `projection` are effects that read the entity, and
`restart` is an effect that stands for the process dying: the email under way then delivers its `StartEmailUnsure`. A
rehearsal starts from `start`, `{ flags, sender, at }`, the flags, the sender and the time of the creation, as
`examples/rental/scenarios.test.ts` declares it. It starts from a creation that `init` accepts, and dies on one it
rejects. A test of a rejection calls `init` itself, `ride.init(flags, { at, from })`, and compares what it gives with
`reject` or `rejectWith('…')`, or creates the entity on the runtime. An entity that only another entity may create is
rehearsed in a world, by `world.createFrom`.

A rehearsal's `send` gives each message a new request id, unless the test names one. A second send under the same
request id is a retry, answered from the stored reply and not applied again:

```ts
yield* rehearsal.answer('unlock', { _tag: 'Unlocked' })
const end = { sender: ann, requestId: 'end-1' }
expect(yield* rehearsal.send({ _tag: 'EndRequested' }, end)).toEqual({ _tag: 'Accepted' })
// The phone never got the answer, and sends the end again: the ride ended once, and is told so again.
expect(yield* rehearsal.send({ _tag: 'EndRequested' }, end)).toEqual({ _tag: 'Accepted' })
```

Sent under a new request id, the same end is a new request, and the ride, docking already, rejects it. So a caller that
retries sends the same request id, and a boundary derives an entity's id from it. The test `a rent sent twice creates
one ride, which unlocks the bike` of [`runtime.test.ts`](../../examples/rental/runtime.test.ts) checks the boundary's id
on the runtime. A test that answers for the bike cannot tell whether the bike agrees, so `rehearse.together` runs the
ride and the bike in one world, where `run('unlock')` runs the ride's runner against the bike's real `update`. A service
a test never runs, as the mailer, is provided with `Layer.mock(Mailer, {})`, whose members die if they are called. A
world is given its time, and makes each entity from its program, its id, and the flags and the sender of its creation.
`world.createFrom(program, id, entity, flags)` makes one as an operation of `entity` would.

**`world.member(program, id)` gives an entity that the test did not create itself**, such as an entity that a boundary
created by a handle, or that a runner created by `create`. The test then runs its operations, answers them and fires its
timers, as it does for an entity that `world.create` gave. It fails the test when no such entity is stored. [The page on
rows and entities](rows.md#rehearsing-the-boundary) does so with the lease that its boundary created.

**A crash between an operation and its answer is a run with `{ crash: true }`.** The runner does its work, and the
process then dies before the entity is told. An operation declared `atMostOnce` has then delivered its message for the
unknown outcome. Any other is still under way, so the test runs it again, as the next process would. The booking of
[`examples/booking`](../../examples/booking/scenarios.test.ts) holds seats of an inventory that takes one hold for each
booking. The second run is given the reply stored for the first, and holds no seat twice:

```ts
yield* ada1.run('hold', { crash: true })
expect((yield* ada1.state)._tag).toBe('Holding')
expect(yield* ada1.run('hold')).toBe('Delivered')
expect((yield* ada1.state)._tag).toBe('Held')
expect((yield* seats.projection).available).toBe(2)
```

`restart` stands for a crash before the runner began.

**A message that another entity sends is given by `sendFrom`**, with the address of the sender. So the bike is rehearsed
alone, and no ride needs to exist:

```ts
yield* rehearsal.sendFrom({ _tag: 'UnlockRequested', centsPerMinute: 20 }, rideOne)
expect(yield* rehearsal.sendFrom({ _tag: 'UnlockRequested', centsPerMinute: 20 }, rideTwo))
  .toEqual({ _tag: 'Rejected', reason: 'InUse' })
```

Here `rideOne` is `{ name: 'Ride', id: 'ride-1' }`. The bike's `update` finds it in `meta.from`, as an `Entity`. A
`send` gives a `Caller` there.

**A defect fails the test with `EntitySuspended`**, of `./testing`, where the runtime would suspend the entity. The
error holds the `entity`, and as its `cause` what the entity died of. That is the value a runner gave to `Effect.die`,
as the text here. A `defect('…')` of the program gives an `InvariantDefect`, whose own `reason` is the text. A later
send to the suspended entity gives as `cause` the text that an operator reads. The error is a defect of the effect, so
a test that expects one reads it off the exit:

```ts
const reasonOf = (exit: Exit.Exit<unknown>) => {
  const failed = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
  return failed instanceof EntitySuspended ? failed.cause : failed
}
// …
expect(reasonOf(exit)).toBe('the inventory did not accept the confirmation of its own hold')
```

Here `exit` is what `Effect.runPromiseExit` gave of the whole rehearsal. A message whose own step is a defect suspends
nothing where a caller sent it, and `send` then fails with that defect. An entity that is suspended stays so until
`resume`, an effect of the rehearsal that acts as an operator's `resume`.

**A world runs the programs the test names, and no other**, as the runtime runs those deployed. So a test names by
`world.deploy(bike)` a program none of whose entities it creates, as where the ride's bike does not exist:

```ts
Effect.runPromise(rehearse.together(
  at,
  Effect.fnUntraced(function*(world) {
    const bike7 = yield* world.create(bike, 'bike-7', { flags: { centsPerMinute: 20 }, sender: operator })
    const annRide = yield* world.create(ride, 'ride-1', { flags, sender: ann })
    yield* annRide.run('unlock')
    // …
  }),
).pipe(Effect.provide(services))))
```

[`scenarios.test.ts`](../../examples/rental/scenarios.test.ts) holds the rehearsals of each rule of this guide.

**A runner that `run` runs waits on the test's own clock, not on the rehearsal's time.** A runner that retries on a
schedule so waits in real time, and may pass the test's timeout. The test provides `TestClock.layer()` of
`effect/testing/TestClock`, runs the runner in a fiber and moves that clock, as
[`examples/parcel`](../../examples/parcel/parcel-and-depot.test.ts) does for a carrier that is down:

```ts
const run = yield* Effect.forkChild(p1.run('label'))
yield* TestClock.adjust({ seconds: 10 })
yield* Fiber.join(run)
```

A function of the boundary called over a world's handle reads that clock too, and not the world's time. A test of one
that reads the time sets both.

A helper that several scenarios share names its types from `./testing`. `Rehearsal<TypesOf<typeof ride>>` is the
rehearsal of one entity, `World` is a world, and `Member<TypesOf<typeof ride>>` is an entity of a world.

Then the program runs on the runtime, with a database:

```ts
const runtime = yield* launch()
const sql = yield* SqlClient.SqlClient
// The application's table is written on the client the runtime was launched with, in the same database.
yield* createCustomers
yield* sql`INSERT INTO customers (id, email) VALUES ('ann', 'ann@example.com')`
const bikes = yield* runtime.deploy(bike, { keep: 'forever' })
const rides = yield* Effect.provide(runtime.deploy(ride, { keep: 'forever' }), services)
```

`launch` creates the runtime's tables on the `SqlClient` it is given. `deploy` gives a **handle** to one program's
entities, with `create`, `send`, `read` and the queries. A program's runners ask for services, the mailer and the
routes here, and the deploy is where they are provided. `create` answers a `Creation`, `Created`, `AlreadyExists` or
`Rejected`, and `read` gives the projection with its step, or null for no such entity. A retry of the request that
created an entity is answered `Created`, whatever flags it carries.

The runtime reads time from Effect's `Clock`. A test of a timer days away provides `TestClock.layer()` of
`effect/testing/TestClock` beside the database, and moves the time with `TestClock.adjust({ days: 21 })`. A runner's
`Effect.retry` waits on the same clock, so a test moves the time for a runner's retries too. The runtime's
[sweep](operator.md) runs on that clock as well, every five minutes, so a move of 21 days sweeps each program 6,000
times and takes about a second for each. A test that moves the time by days launches with `launch({ sweep: 'none' })`.

**A move of the clock wakes only what already waits.** A runner that reaches its wait after the move sleeps from the new
time, and a test that waits for it hangs. A server of PostgreSQL shows it, and so does a stand-in of a service that
answers after a delay. SQLite and PGlite run in the test's process, and hide it otherwise. So such a test moves the
clock by steps, until `runtime.settled` has ended. After each step it lets a moment of real time go by, as
`TestClock.withLive(Effect.sleep('5 millis'))` does.

The work a step starts runs on its own, and neither `create` nor `send` waits for it. A test waits for it with
`runtime.settled`, which ends once no operation runs in the process, no step a commit given as failed left is owed,
and no stored timer is due, save the timers of an entity whose fire died, which the runtime logs:

```ts
const first = yield* rent(rides)(request)
const again = yield* rent(rides)(request)
expect(again).toEqual(first)
yield* runtime.settled
expect(yield* rides.query({ limit: 10 })).toHaveLength(1)
expect(first._tag === 'Rented' ? (yield* rides.read(first.ride))?.projection : null).toMatchObject({ status: 'Riding' })
```

**A test waits by `settled` or by `readAfter`, and by no loop that only reads.** On PGlite under `TestClock` such a loop
never ends, since nothing else runs between two readings. Where a test on PGlite must loop, as on
`suspended`, each turn lets a moment of real time go by.

A test on the runtime may check the idempotency key that a service was given. The key is JSON, as
`["Order","o-1","charge",2,"lu6xKovHDMBa"]`. It holds the program's name, the entity's id, the key of the work, the
incarnation, and the id of the database. The incarnation counts the pieces of work that the entity has held, timers too.
An order first holds its deadline, so its charge is the second. A key with a parameter stands as a pair, as
`["reserve","pen"]`. The id is drawn at random as the tables are made, so that two databases never give one key. So a test
writes no key out: it reads the key by `inspect`, while the operation is under way. A runner declared with
`operation.digest` is given the digest of that JSON, and `inspect` gives the digest too. The test of
[`examples/order`](../../examples/order/runtime.test.ts) has a payment provider of its own, which records the key in
`charged` and never answers:

```ts
const given = yield* Deferred.await(charged)
expect(given).toMatch(/^[A-Za-z0-9_-]{43}$/)
// What an operator asks the provider by.
const work = (yield* orders.inspect('o-1'))?.work
expect(work).toMatchObject([{ key: { name: 'charge' }, idempotencyKey: given }])
```

## The rules, in one list

1. **A row with no life of its own is a table of the application**, in the runtime's database if it likes, under a
   name that does not start with `effecttea_`. A row and an entity that change together do so in `runtime.transaction`.
2. **Each state is named for what is under way**, and holds what that case needs.
3. **An inbound message that does not apply is rejected; an internal message that cannot arrive is a defect.**
4. **Work is derived from the state.** A state that holds no timer has no timer, and nothing cancels anything.
5. **An operation under way leaves the state only by its completion**, unless it is droppable. A state that follows
   it carries it as a field, with its key.
6. **A projection reads no clock.** An action allowed until or from a time is a field of the state, which a timer
   changes.
7. **A reply carries no data.** A value one entity needs of another travels with the request, and the receiver
   refuses a value that changed since.
8. **The id of an entity a caller creates is derived from the caller's request id**, never drawn anew at each try.
   The boundary makes a request id unique among the callers of an entity.
9. **A delivery is chosen by what a second run would do**: an idempotency key for a service that takes one, at
   least once for a request to another entity, at most once for what must not happen twice, with the state saying
   when it is not known, and droppable for a read or a computation, which a state may drop or change.
10. **An attempt after an answer that was lost carries the key of the attempt before**, which the runner makes of the
    entity's id, and of a name for the act where the entity does more than one.
11. **A value that changes while it is told is held twice**, as the value wanted and the value being told. The answer
    starts the next telling.
12. **A caller that needs the outcome in one call reads until the status is final**, with a bound, and passing the bound
    is an answer.
13. **A list is a query by an index of the projection**, and a page starts after the last row of the page before. A
    count or a join is the application's own SQL.

The pages of this guide by topic are read when a program needs them. [A screen](screen.md) shows an entity in the
browser, follows it, and sends it messages. [Items](items.md) holds a list of items inside an entity, each with work of
its own. [Rows and entities together](rows.md) commits the application's rows with entities, reads the two in one query,
and loads what the application had before. [The outbox](outbox.md) tells other systems what an entity did. [Schemas that
change](schemas.md) changes a program whose entities are stored. [The operator's calls](operator.md) handle an entity
suspended on its own work, and keep the database small.
