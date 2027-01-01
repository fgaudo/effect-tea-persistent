# Design

This is the specification of the library: what a program does, how the runtime runs it, and what holds wherever
the process may die. Its words are in [`glossary.md`](glossary.md). The sections before
[How the runtime keeps it](#how-the-runtime-keeps-it) are the contract, and what they do not say is no promise,
whatever the code does. That last section is for whoever changes the runtime.

## In brief

- **An entity** is one long-lived thing with an id, such as an order, with one **state**. **`update`** is a pure
  function from a message and the state to the next state, and each step is one transaction of the entity.
- **There are no commands.** `work(state)` derives the operations and timers under way, by key, and a key that
  leaves the state ends its work. An **incarnation** numbers each run, so an answer of an earlier run is dropped.
- **Callers read the projection**, JSON made from the state, by its id, by its indexes, or past the step they read.
- **A defect in the entity's own work suspends the entity** until a fix. One on a caller's message fails it alone.
- **Nothing is replayed.** After a crash the runtime reads the state back and starts the work it derives, and a
  program is tested on the runtime's own step, with no database to set up and no clock.

## What it is for

This library is for entities that live in time, as an order that waits for its payment. Their costly bugs are a timer
that fires after a cancellation and a payment taken twice. Rows with no life of their own are for Effect's HTTP modules.
A row and an entity that must change together change in [one transaction](#rows-and-entities-in-one-transaction).

## A program

| Piece        | What it does                                                                              |
| ------------ | ----------------------------------------------------------------------------------------- |
| `schemas`    | `state`, `flags`, `inbound`, `internal`, `operation`, `rejection`, `sender`, `projection` |
| `name`       | what the runtime stores the entity under, and what other entities see it as               |
| `keys`       | every key the work under way is held under: a name, or `key` with its parameter's schema  |
| `init`       | `(flags, meta) =>` the first state, or a rejection of the creation                        |
| `update`     | `(message, meta) => (state) =>` the next state, a rejection, or a defect                  |
| `work`       | the work under way in each state, by key: operations, as data, and timers                 |
| `operations` | how each kind of operation runs, what it answers, and what a crash does to it             |
| `project`    | what callers read of the state, with the actions it allows                                |
| `indexes`    | what a query across the program's entities filters and orders by, read off the projection |
| `migrations` | how the versions before this one are read, in order                                       |

An entity's loop runs every piece of the table:

```mermaid
flowchart LR
  caller -->|create, with flags| init
  init -->|Created or Rejected| caller
  init --> state([state])
  caller -->|inbound message, with a request id| update
  update -->|Accepted, Rejected or Suspended| caller
  update --> state
  state --> work[work, by key]
  work -->|operations| runner[runners]
  work -->|timers| timers
  runner -->|completion, same incarnation| update
  timers -->|firing, same incarnation| update
  runner -->|send, create| other[another entity]
  state --> project
  project -->|projection| read[read, query]
  project -->|a row where the projection changes| outbox
```

A program is declared by `program(schemas)(…)`. The schemas give every type, and the rest is inferred: the keys `work`
may use, the messages each operation answers, the names a query orders by, the services the operations run in. A piece
left out is empty: an `internal`, `operation` or `rejection` schema is `Schema.Never`, the sender's `Schema.Null`,
`keys` `[]`, and `operations` and `indexes` `{}`. `work` is left out only where no key is declared, `operations` only
where there is no operation, and `update` only where there is no message, so a program says what work it holds.

Everything that leaves the process has a schema, and every schema encodes to JSON. An operation is data, as
effect-tea's commands are, and its runner sees it, never the state. A state is an object. One state machine per
concern is how the examples are written, since it gives `work` and `project` a case to match on. A program is
checked where it enters, by `deploy` and `rehearse`, before anything is stored or run: an empty name, or an index
whose name is not a word, is refused. `TypesOf<typeof p>` gives the types of a program or a reference, which `Handle`
and `Rehearsal` take. [`examples/order/order.ts`](../examples/order/order.ts) is a whole program.

### What is left to you

The library checks nothing of the rules below. A rule that no type and no defect can hold is added to them.

- **The functions of a program are pure.** The library calls each when it chooses, and as often as it chooses.
- **Nothing that crosses the library is mutated.** The rule holds for the program and its schemas, for its states,
  flags, messages, operations, timers and projections, and for what the library gives back. A new value is a new
  object. The library relies on the rule. A step whose next state is the same object stores nothing callers read,
  and an operation changed in place is never seen to change.
- **Only the library writes its tables.** An application reads two of them, the [projections](#reading) and the
  [outbox](#publishing-what-happened), and deletes the rows of the outbox it handled. The library reads a row as it
  wrote it, and promises nothing of a row written by hand.
- **A `runtime.transaction` is short, and may run twice.** The entities it joined wait for it, so its caller bounds it,
  as by `Effect.timeout`. One given up so, or that failed with `Unavailable`, may have committed. So it is run again
  whole, under the same request ids, and writes its own rows so that a second run changes nothing. One that failed by an
  `SqlError` of its own statement is run again alike, where that error `isRetryable`. An answer given within it is
  believed only once it has committed.
- **A copy of the database never runs beside the original**, and none is put back under a process that runs. A copy has
  the [id](#databases) of the original, so a service would answer the act of one by the act of the other. It holds an
  older number of the launch too, so a process that goes on may not learn that a newer launch replaced it.
- **A run sends by its own `Entities`, before it ends.** One kept in a variable, in a cache or by a fiber left behind
  still sends as the run that was given it, and the receiver reads that run's entity as the sender. Once that run's work
  has ended, no reply is kept for it. The runtime sends again where a commit loses its answer, and the message is then
  applied twice. Such a send is not refused for that, not even a droppable operation's, since a service that a run made
  may serve after it. A name that the same `Entities` already used with the receiver is refused, as within one run.
- **A body with a `transaction` within writes its rows from one fiber.** The `transaction` within may fail alone, and
  then undoes what another fiber wrote meanwhile. The outer transaction commits without that row, and nobody is told.

## Messages

**Inbound** messages come from callers, with a request id, and are answered `Accepted`, or `Rejected` with the reason
`update` gave. One may arrive in any state, from a slow client, a retry or a malicious caller, and one that does not
apply is rejected. A bare `reject` has the reason null, so a `rejection` schema that may encode a reason to null
does not compile: a retry would read that reason as none.

- **A request is its request id.** Among the requests to one entity, the request id alone names a request. The
  boundary makes it unique among the entity's callers: a UUID, or the identity it authenticated before an id the
  caller chose. Two callers under one request id are one request.
- **The first reply answers.** A request under a used request id is given the stored reply, whatever it carries, and
  nothing of it is applied. So a retry gets the same answer, and the message is applied once. No message is stored to
  compare, since a comparison would give every boundary an answer to handle that a correct caller never causes, and
  refuse a retry whose encoding kept another order. A caller that uses an id twice meets only its own bug.
- **A reply is kept for the `keep` of the deploy**, from the step that answers. It is the time the callers' protocol
  retries for, the longest of several. It has no default, since any would grow the tables or apply a late retry again,
  in silence. A retry stepped after that time is a new request, applied again. Its step reads the time once it holds the
  entity's lock. No least `keep` is imposed, since a lock may be waited for longer than any. A `keep` of 0 stores no
  reply, and `'forever'` keeps it. [The sweep](#the-sweep) deletes the replies past their time, and no step does.
- **The sender is no part of the request.** It is given with each call, reaches `init` or `update` as `meta.from`, and a
  caller's is never stored. The boundary authenticates the caller and gives its identity, which the runtime trusts. No
  schema a browser shares holds a sender, so a caller cannot forge one. What a sender may do is domain, so a sender that may not
  is rejected. Another entity's operation is the sender `Entity`, with its name and id, which the runtime fills in and
  stores. A program whose sender is `null` takes none.

**Internal** messages come from the entity's own work: an operation's completion, a timer's firing. The runtime
delivers one only while its key is in `work(state)`, in the incarnation that sent it. So one where its key is absent
cannot arrive, and `update` answers it with a defect. Rejecting one is a defect too, since it cannot be late.

`meta.at` is the time of the step, read once, before `update`, so `update` stays pure. The runtime and a rehearsal give a
whole millisecond, as a timer's time is one. A timer's message is the fact that its time has passed, and `update` never
compares `meta.at` with the deadline, which another clock may disagree on.

**A creation** is a request of its own, `create(id, { flags, requestId, sender })`, answered `Created` once and
`AlreadyExists` after. A retry of the creating request is answered `Created`, whatever its flags, so flags are stored
nowhere. The entity keeps that request's id, so no `keep` ends this answer. A message to an entity that does not exist
is answered `NotFound`. A creation and a message are answered apart. `init` is given the `meta` of the creation, as
`update` is given a message's: the time of the step, and who asked, a caller or another entity. A program takes who
asked from `meta.from`, and not from a flag, which may name someone else. `init` may reject the creation with the
program's reasons, for a rule the schema of the flags cannot hold. Two such rules are who may create the entity, and
one that reads the time. A caller's creation that is rejected or dies stores nothing, and a retry runs `init` again.

## Work

`work(state)` returns the work of the state, under the keys the program declares, which are finite. The types accept
a misspelt key beside a declared one, so the machine checks every key against `keys`, and an undeclared one is a
defect. So is an operation with no runner, and a `work` that is no plain record. The runtime compares the work with
the previous state's, as effect-tea compares subscriptions: a new key starts its work, a kept key leaves it, and a
missing key ends it. In the step that handles the work's message the key counts as gone, so a next state that returns
it starts new work, which is how a timer repeats.

**An operation** is a value, usually of a `Schema.TaggedUnion`. A runner for each tag turns it into an effect that
ends with an internal message, and expected failures become messages.

- **Retries are the runner's and the state's.** A transient failure is retried inside the runner by a schedule that
  ends, under the same idempotency key. Then the runner delivers a message that says so, and the state decides: a new
  attempt behind a timer, counted in the state, or an end. The runtime counts no retries. An attempt after a lost answer
  carries a key that the runner makes of the entity's id, and of a name for the act where the entity does more than one,
  since the service may have acted.
- **A runner alone is given the id of its entity**, as `run(operation, { id })`, for a service that must know the entity
  and for a key that outlives a run. The id never changes, so an operation under way needs no copy of it. No other
  function of a program is given it, since a query gives it beside the projection, and a `read` is asked by it.
- **The runner says what a crash does.** An idempotent one is given an **idempotency key**, the entity's program and id,
  the key and its incarnation, and [the id of the database](#databases), so a restart gets the same key and a later
  attempt another. `inspect` gives the key of a run under way, by which a service is asked of it. One that may act twice runs
  again. One that acts at most once is not run again, and delivers its `unknown` message. `operation.digest` gives the
  key's SHA-256 in 43 characters of base64url. A service holds the key, so a run keeps it through every deploy.
- **An operation leaves the state only by its completion**, since an act in the world cannot be cut halfway. A step
  that drops one still running is a defect. So is one that changes it, since a restart from the stored state would
  act with other parameters under the same idempotency key. The rule holds until `update` is given the message.
- **A droppable operation**, `operation.droppable`, acts on nothing, as a computation or a read. A step may drop it
  or change it while it runs: the runtime interrupts it and waits for none of its finalizers, and a change starts it
  anew. It sends to no entity, since a request acts on its receiver. A runner whose services hold `Entities` does
  not compile, and one that sends by them past the type dies.

**A timer** delivers one internal message, and may be dropped in any state. `timer(at, message)` keeps the message's
literal tag, which `work` checks. A timer due between two milliseconds, past the last date of a `DateTime`, or at a time
that is none, is a defect. On the runtime a timer whose time has passed fires at once.

**Work is compared by what is stored.** A kept key keeps its work if the operation encodes to the same JSON, or the
timer's time and message encode alike. A timer that changes is armed again as new work, and an operation that takes a
timer's key is new work. A timer that takes the key of an operation under way drops the operation. After a crash or a
deploy the runtime computes `work(state)` again and compares it with the stored work, so the same work keeps its
incarnation and anything else starts anew. What a new program may change of the work under way is under [What a deploy
may change](#what-a-deploy-may-change), and one of another name is a defect.

**A stream is no work**, since it dies with the process. The boundary sends each item as an inbound message, under a
request id from its offset, and acknowledges it once `send` answers `Accepted` or `Rejected`, which store it. A source
may give an item again after the `keep`, so the entity rejects an offset at or before its last, or the `keep` is
`'forever'`. [`examples/stream`](../examples/stream) is such a boundary, with what follows each other answer.

### Keys with a parameter

A key with a parameter is `key(name, schema)`, as in `keys: ['fee', key('charge', Schema.String)]`, and `work` gives
it a list of pairs of a parameter and its work. A name listed twice is a defect. A list of keys written outside the
declaration without `as const` does not compile, since each name is a literal type. A key is a name and a parameter as
its schema encodes it, so two parameters that encode alike are one key, and two pieces of work under one key are a
defect, as is a parameter its schema refuses. Every row holds the name and the parameter apart. The idempotency key
holds them in place: `["Order","o-1",["charge","line-7"],4,"lu6xKovHDMBa"]`.

**An item inside an entity is a value of its state, with its work under a key with a parameter.** effect-tea's parent
holds children, and a program here holds none. An item is inside an entity when a rule holds across it and the rest
within one step, and its id is then the parameter. Any other item is an entity, and so is a concern two programs share.
[`examples/cart`](../examples/cart) holds a line for each article so, and [the guide's page](guide/items.md) shows each
piece. [Where it departs from effect-tea](#where-it-departs-from-effect-tea) says why.

### Incarnations

Each run of a key's work has an incarnation, drawn from one counter of the entity. Work that starts anew draws the next
one. An internal message carries its run's incarnation, and the runtime drops it when the key's has moved on. The
counter never goes back, so a key that comes back draws an incarnation no run of it had. So the second attempt of a
payment never receives the late answer of the first, and no program numbers its attempts. An operation that a
[closing](#deployments) process stores has no run yet, so it holds 0 until the next process starts it.

### Entities that talk

An operation sends to another entity with `send(receiver, id, message, name)`, and creates one with
`create(receiver, id, name, flags)`. `update` never sends, so a step never waits on another entity.

- **A request is its run's.** The runtime gives each run its own `Entities`, so a request is the run's entity, key and
  incarnation under the name. A run that sends twice, or creates twice, under one name to one entity dies.
- **A run after a crash sends the same requests**, and is given the stored replies, kept while the work that asked is
  stored. A rejected creation and a `NotFound` are kept for it alike, though another creator made the entity since. A
  run that builds another message under a used name is given the first reply, so a completion that reports what it
  sent builds it from the stored value and the replies. An operation that talks only to entities acts once.
- **A receiver that cannot answer is waited for.** The run sends again once a suspended receiver is resumed, or once a
  program not deployed is deployed. It tries on no clock, since each try is a transaction, and an entity may stay suspended
  for days. A receiver's transaction that fails in the database is sent again after `retry`. The stop of the process
  interrupts a send in whatever region it stands, and is given to no runner as a defect.
- **A receiver's defect is the run's.** The run dies of it, and its entity suspends, unless its runner handles the defect.

A receiver is named by its program or by a reference, `reference<typeof inventory>('Inventory')`, which an
`import type` makes with no code. The compiler checks the name, and the runtime reads only the name, so two programs
that talk both ways import only each other's types. A program whose name is typed `string` has no reference.
[`examples/booking`](../examples/booking) holds seats in an inventory this way.

A program that sends to its own kind writes the return type of each runner that does. Of two programs that send to
each other, one writes the return type of each runner that sends to the other. The types of a program hold the
services of its runners, so TypeScript finds a circle where these are inferred. An `init` or an `update` that compares a
sender with the name of such a reference does so in a function of its own, whose return type is written too.
[`examples/transfer`](../examples/transfer) shows both, with accounts that pay each other.

## Persistence

Each step stores, in one transaction that locks the entity first: the state when it changed; the work, by key, with
its incarnation, its delivery and the last incarnation drawn; the reply, where its `keep` is not 0; the read model's
row when the state changed, with the projection, its indexes and its `step`; and the row of the outbox when the
projection changed and the program is deployed with it. It stores the state, not the messages, so a fixed `update`
changes what happens next, never what happened.

**What a step costs.** A step writes the state whole, and the projection where it changed. The spike
`spikes/large-states.test.ts` saw about 5 ms for a state of 48 KB, 21 ms for 0.5 MB and 240 ms for 5 MB, with the state
as projection. Reading back what a step stores adds about 3 ms for each 0.5 MB. A step is synchronous and holds the
process's other entities, so the program splits a large state, and no size is refused. It walks no other entity's rows.

### The tables

The runtime writes JSON through the program's schemas in its own tables, each row with the version that wrote it.

- **Names.** Every object of the runtime is named with the fixed prefix `effecttea_`, so an application's tables are
  never taken for its own, and an application gives no such name. A launch where an object holds one of the runtime's
  names dies, and leaves nothing. On PostgreSQL the runtime makes every object in the first schema of the `search_path`
  that the role may use, and no statement names a schema. A launch dies where that schema holds no tables and one
  further on does, since nothing tells a schema put in front on purpose from one made by chance. Where those are another
  application's, its `search_path` names its own schema alone. A launch dies too where the path names no schema that the
  role may use, as one that does not exist, and where one that holds tables gives the role no `USAGE`, unless the tables
  that the launch finds come first. PostgreSQL passes over such a schema in silence, to older tables or to none.
- **A launch makes no tables beside those that its role may write.** Where the first schema holds none, and the role may
  write those of another schema, it dies. A `search_path` changed by mistake would else start a server that looks sound
  and serves no entity it had. `createTables` makes that second set, since an operator asks for it, and logs a warning.
  The role may write a set where it may launch on it: it may use the schema, and update `effecttea_launch`, whose name no
  release changes. Any other set, in a schema that the path does not name, is another application's, and stops nothing.
- **What JSON holds.** A schema whose encoded side is no JSON does not compile: a time is
  `Schema.DateTimeUtcFromMillis`. A value that encodes to `NaN`, `Infinity` or an array with a hole is a defect. Inbound
  messages and flags are used as given, and are their caller's defect, whatever the entity holds, if they do not encode.
  A field that the program leaves `undefined`, as `Schema.optional` lets it, is left out of a record, an array's element
  or an instance of a class of Schema. Within any other object, as an `Option`, it is a defect. An `undefined` that the
  schema writes is a defect too, as `None` by `Schema.OptionFromNullishOr`: left out, it would read as a field never set.
  So is a field left out beside one that a schema writes as `null`, as `Schema.toCodecJson` writes an `undefined`.
- **What is stored comes back the same.** A step decodes what it encoded of the state, new work, its own work's message,
  a reason and the projection, and goes on with that value, as after a crash: `-0` is `0`, and a field its schema lacks
  is gone. A value its schema does not decode back, as a date past the last one, that comes back with another JSON, or
  that is nested deeper than the stack holds, is a defect.
- **U+0000 is held**, since a column of JSON is text on both dialects, and an operation may complete with a text its
  program does not control. PostgreSQL reads no field of a JSON that holds it, or a lone surrogate. So an application
  that [reads the projections](#reading) by its own SQL refuses the two in its own schemas.

### The sweep

The runtime sweeps each program at the interval that the `sweep` of `launch` gives, `{ millis }`, 300 000 by default, or
`'none'`. Anything else is the launcher's defect. An operator sweeps by the `sweep` of a handle. A sweep deletes the
replies past their `keep`, and the replies, answers and waits kept for work that ended, never a row of the outbox. It
changes no answer. A sweep of the runtime's that the database fails logs a warning. No call deletes an entity, ended or
not. Under `'none'` a caller's reply past its `keep` stays until an operator sweeps, and the waits on a suspended entity
until then or its resumption. A batch is a transaction, to hold SQLite's one writer briefly.

## Schemas that change

`migrations` reads the versions before, in order, and **the program's version is how many migrations it carries, plus
one**. A migration is a record of pure functions **from the JSON a version wrote to the JSON the next reads**, by kind:
`state`, `operation`, `internal`, `rejection` and `projection`. A kind left out is unchanged. Nothing reads back the
flags, a sender or an inbound message, which only the outbox stores. The types of a version before do not live on.

- **A row is migrated when it is read**, and decoded by the program's schema, so the machine sees one version. A
  migration that gives what JSON does not hold, as `NaN`, dies there, since no step could write it again. An event
  writes only what it changed, so a row is migrated at every read until it is written again. A deploy that changes the
  projection's schema or an index runs `reindex`.
- **A program keeps every migration**, since a row is migrated only when written again, and a deployed migration is
  never changed. The migrations of `rejection` are kept while a reply of a version they read is stored. A test
  records cases of each migration, and `migrationViolations` checks them.
- **A migration of `rejection` that gives null drops the reason.** Null is no reason: no migration or case is given it.

### What a deploy may change

A deploy is a new process, which runs a new version of a program on what the version before stored. **An entity meets
the new version at its activation**: at the deploy where it holds an operation, at its next transaction where it
holds none, and at its `resume` where it is suspended. So what a new version changes of an entity that holds no
operation, as a timer it moves or work it adds, shows at the entity's next transaction: the time of a stored timer,
or a message. An entity with no timer that no one sends to does not meet it. Activating every entity at each deploy
would cost each launch a transaction for each entity stored. A rehearsal's `restart` and `deploy` activate the
entities the runtime does. A defect at the activation suspends the entity as it was, and `check` gives it as
`Activation` before the deploy. A browser holds the schemas of the version before until it loads again. The library
stores nothing of a browser, so no migration stands between the two, and one schema reads what the other writes.

| A deploy that changes                 | A stored entity                                                                                                                                                                                                                             | A browser of the version before                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `name`                                | stays under the old name, which every row of it holds. It waits for a deploy of that name, as its senders do                                                                                                                                | sees no name                                                                                                     |
| `schemas.state`                       | is read by the migrations of `state`, then by the schema. A row they refuse fails each call that meets it, and `check` gives it as `Load`                                                                                                   | reads no state                                                                                                   |
| `schemas.inbound`, `flags`, `sender`  | stores none of them. A retry under a used request id is given the stored reply, whatever it carries                                                                                                                                         | sends what the boundary decodes by the new schema, which reads what the old one writes, or refuses it. A refusal stops a screen written as the guide says |
| `schemas.internal`                    | has its timers' messages read by the migrations of `internal`, and its mailbox where it is suspended. A timer whose message then differs from the one `work` gives is armed anew. A message that the schema refuses fails each call that loads the entity, the timer's fire, and a deploy that must restart the entity. `check` gives it as `Load` | reads none                                                                                                       |
| `schemas.operation`                   | has its operations under way read by the migrations of `operation`. One that is then not the one `work` derives is a defect, unless it is droppable. One that the schema refuses makes the deploy die, or each call that loads the entity where it is suspended, and `check` gives it as `Load`                                                                                                                 | reads none                                                                                                       |
| `schemas.rejection`                   | has the reasons of its stored replies read by the migrations of `rejection`                                                                                                                                                                 | decodes a reason by its own schema, so the new schema writes what the old one reads                              |
| `schemas.projection`                  | has its row of the read model read by the migrations of `projection`, until a step or `reindex` writes it                                                                                                                                   | decodes a reading by its own schema. One it refuses stops a screen written as [the guide](guide/screen.md) says, which asks for a reload |
| a key's name, or its parameter's JSON | holds another key. A timer or a droppable operation under the old key ends, and starts anew under the new one. Any other operation under way is dropped, a defect                                                                           | reads no key                                                                                                     |
| `init`                                | is left as it is, since `init` runs for a new entity alone                                                                                                                                                                                  | sends a creation the new `init` may reject                                                                        |
| `update`                              | steps by the new one from then on, and keeps its stored replies. A suspended one is resumed by a version that handles the message it died on                                                                                               | sends a message the new `update` may reject, as any message that does not apply                                  |
| `work`                                | has its stored work compared with the new work, by key. The same work keeps its incarnation, and new work starts. A timer or a droppable operation that changed starts anew. Any other operation under way that changed or left is a defect | reads no work                                                                                                    |
| `operations`                          | runs an operation under way again by the new runner, as its stored delivery says. Another delivery, or no runner, is a defect. A droppable one delivered otherwise starts as new work, since its run acted on nothing                       | reads none                                                                                                       |
| `project`                             | keeps its row of the read model until a step or `reindex` writes it. Its `step` stays, and no row of the outbox is written                                                                                                                  | reads the row of the version before until then                                                                   |
| `indexes`                             | keeps the indexes of the version that wrote its row until a step or `reindex` writes it, so an index that is new, or declared with another type, has no value in the row                                                                       | reads no index                                                                                                   |
| `migrations`                          | is read by a migration added. A migration removed, or a deploy of a version before, leaves rows of a version the program does not have. Each fails the call that meets it, and the process serves the rest. A fire that dies, on such a row or in a migration, is logged once, and the waker reads that entity again only when a new process deploys the program, which fires its timers if it reads the row. A deploy that must restart such an entity dies, and gives no handle of the program. The program stays deployed in that process, where the operations of other entities still reach it, so a launcher lets the defect end the process | reads no version                                                                                                 |

**No migration reads a stored key.** A key is its name and its parameter's JSON, which the idempotency key of a run and
the requests the run sent are made of. A key read otherwise would run the operation again under another idempotency key,
and ask the other entities again. A parameter whose type changes and whose JSON stays keeps its key. A version that keys
an operation otherwise declares the new key beside the old one, and its state says which work is under which.

**A stored value that still decodes is read as the new version reads it.** So a tag given another meaning needs a
migration. A field taken out needs none, until a later version uses its name again. A case of the table has a test, or
holds by the reason its cell gives.

### Checking a program before its deploy

`check(program, { limit })` reads each stored entity as an activation would, through the new program's migrations,
from a snapshot of the entity, and steps its activation with the machine in memory. A suspended entity is stepped as a
`resume` would, without its message. The check handles no message, so it makes the `unknown` of an at-most-once
operation, which the deploy may deliver, and does not ask `update` for its answer. A rehearsal's `restart` does. The
check launches, holds and writes nothing, so it runs beside the old version.
On SQLite its client may be opened `readonly`. Neither client waits for the old version, nor makes it wait.

It gives the suspended entities apart from the others. Of each of the two it counts those checked and those that fail,
and gives the first `limit` failures by id, with their cause: `Load`, where a migration or a schema dies on a row, or
`Activation`, where the activation suspends. What the runtime throws fails the call. The check leaves out the read
model. It reads by pages of ids, so it may miss an entity created meanwhile. It dies where `effecttea_migrations` does
not record exactly this release's migrations, as it begins or once it has read, and refuses a program as a deploy does.
`limit` is a non-negative integer under 2^53, and 0 gives the counts alone.

## Execution

- **An event is one transaction**, or a part of [its caller's](#rows-and-entities-in-one-transaction). It locks the
  entity, reads the time and the entity, steps the machine, handles the mailbox until it is empty or the entity is
  suspended, and commits. The time is read after the lock.
- **Activation** reads the stored work, computes `work(state)`, compares them, starts the operations, unless the process
  [closes](#deployments), and arms the timers. It happens in an entity's first transaction of the process, which
  remembers the last 10,000 entities it stepped. It happens too where a commit given as failed stored an operation the
  process never started. It then keeps the operations the process runs and starts the rest, so none is run twice. An
  at-most-once operation is given `unknown` wherever the process holds no run of it and cannot tell that it never
  started: after a crash, at a resumption, and at the first transaction of an entity the process does not remember.
- **A message** is handled in the transaction that records it: `meta.at`, `update`, the checks of `work`, `project`
  and the indexes, the write, the answer, and the work whose keys changed. An inbound message is never queued, and a
  burst waits for the lock. A suspended entity queues its completions behind the message it died on.
- **A timer** is fired by the waker once its time comes, in a transaction of its entity. Where the host was suspended
  meanwhile, it may fire up to an hour after the host runs again. Where a transaction holds the entity, the next step of
  the entity that joins no transaction fires the timer. Of two timers of one entity due at one time, the key whose JSON
  comes first fires first. A suspended entity's timers wait for its resumption.

## What survives a crash

| The process dies…                                                      | After the restart                                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| before a step's transaction commits                                    | nothing of the step was seen: the message is handled again, a caller's on retry     |
| after the commit, before the reply reaches the caller                  | the caller retries with the same request id, and gets the stored reply              |
| after the commit, before the work it started                           | activation computes `work(state)` and starts it                                     |
| while an operation runs, its effect done in the world but not recorded | it runs again, with the same idempotency key, or delivers `unknown` if at most once |

The fourth line is the one the library cannot close. An effect with idempotency keys, or on another entity, is
exactly once. One without may act twice, or is declared at most once, and the state says when it is not known.

## Defects

A defect is what the program does: what one of its functions or schemas throws, or a rule of the design it breaks.
Anything else thrown while an event is applied is the runtime's: the event rolls back, and the call [fails](#databases).

**A defect on an inbound message fails its request alone.** It is `update` dying on the message, a next state that
`work`, `project`, an index or a schema dies on, or a step that drops an operation under way. Nothing is stored, and the
entity runs on. The sender's `send` dies of the defect, which suspends an entity that sent it unless its runner handles
the defect. A retry after a fix is applied. The entity is not suspended, since a caller's message is stored nowhere, so
the entity holds nothing to die on again, and one caller must not stop every other caller and timer.

**A defect in the entity's own work suspends the entity.** It is a defect on an internal message, in an operation, or
in a new program activating the stored state. Its message cannot be given back to anyone, and would kill the entity
again for ever. So the state stays as before the message, the message stays at the head of the mailbox, the timers
are disarmed, and nothing is handled until an operator resumes the entity.

- **Operations under way run to their end**, and their completions wait behind the message, so a charge under way is
  neither run again nor left `unknown`, by the resumption either. One that dies meanwhile is then treated as by a crash.
- **An operation that ends interrupted by itself dies**, since a run that ended with no event would be held as
  running for ever. A run that its host interrupts, or whose process has stopped, records and sends nothing more.
- **Resuming** activates the entity as after a crash, by the program deployed, after the fix's deploy. No call drops
  the message, since the state before it still holds its work: a dropped completion would run the operation again
  under another idempotency key. Only a program that handles the message gets past it.
- **A caller meanwhile** is answered `Suspended`, which says only that there is no reply yet, and nothing is queued.
  The retry that finds the entity resumed applies the message. A stored reply is given, suspended or not.

`suspended` lists the suspended entities from storage, the oldest first, with the message, the cause, the time, and
the operations of other entities that wait. An operation that met the suspension is listed until its entity lets it go
or the suspended entity is resumed, whichever comes first. So one that gave up its send is still listed, and so is one
that a crash ran again and that sent elsewhere. To take it out would cost each send a write. Nobody is told on a clock.
[The log and a counter](#what-the-runtime-records) tell of a suspension as it begins, and a deployment that wants an
alarm that lasts reads `suspended`.
`resume` answers `Resumed`, `StillSuspended` with the new cause, `NotSuspended` or `NotFound`, each for the
operator's own event. `inspect(id)` gives the stored state, mailbox, work and suspension, from one snapshot, and
activates nothing. An entity not stored is `null`, and a row no migration reads is a defect of `inspect`.

## Reading

`project(state)` is what callers read: the entity's status and the actions it allows, never one `update` rejects. A
reply says only whether the message was accepted, so a caller learns how an operation ended from the projection. It
shows what a caller acts on, not the whole state, since each change writes it. It is the entity's one contract: a reader
of the outbox needs nothing else, and a boundary leaves out what a caller is not shown. So `read`, a query, an index and
the outbox read one shape, its JSON. A projection schema that decodes to another type than it encodes to does not
compile, and a projection that reads otherwise than its JSON, as a text held in Base64, is a defect.

**`read`** gives the row of one entity, its projection with its `step`, and never calls `project`. It takes no sender,
so the boundary decides who reads. After a deploy that changes `project`, a row stays until a step or `reindex` writes
it, and a migration or schema that dies on a row gives its defect to the reader.

**A reading's `step`** is the entity's count of writes after the last step that changed the projection, its creation
the first, and the `step` of that step's row of the outbox. So the reading of the higher step is the later. A step
that leaves the projection leaves the step, and so does `reindex`, so a deploy that changes `project` changes what a
reading gives under one step and writes no row of the outbox.

**`readAfter(id, step)` waits** until the entity's step is past `step`, and gives the reading that stands then. It is a
call of its own, since `read` gives null for an entity not stored and a reading that waits never does. A `step` of 0
waits for the creation. So a caller that follows an entity asks for the reading after the one before, needs no other
call while the projection stands, and misses no change. A cut-off caller asks again after the same step. A reading gives
the projection that stands, and the outbox holds each one. [A screen](guide/screen.md) follows an entity so, over HTTP.

The wait has no time limit. The caller's interruption ends it, and the closing of the runtime's scope ends every wait. A
`step` that is no non-negative integer is the caller's defect. A step of the runtime ends the wait as it commits, one
within a `runtime.transaction` too, and one whose commit was given as failed ends it once the step owed is taken. No
wait reads the database at an interval, since a process that steps nothing stores nothing. A wait holds no connection,
transaction or lock, only a fiber and an entry in memory, so any number waits beside a small pool. The boundary bounds
their number and their time.

**A query** reads the rows of many entities by the program's `indexes`, pure functions of the projection, so nothing is
queried that a caller cannot read. **An index declares the type of its values**, as `index.number(…)`, since a database
orders one type alone. It gives a string, a finite number or a boolean, or null, else it is the program's defect, and a
comparison with a value of another type does not compile. `query` takes `where`, a list of `{ index, is, value }` with
`is` one of `=`, `<>`, `<`, `<=`, `>` and `>=`; `order`, `{ index, descending }`; a required `limit`, since a whole read
model in one array is never meant; and `after`. A row found is `{ id, step, projection, indexes }`. `<> null` finds the
rows with a value and `= null` the others, which any other comparison leaves out. A criterion's value and the row given
as `after` hold such values, else it is the caller's defect, since the dialects would answer otherwise.

A query pages after the last row it gave. Each row carries `indexes`, the values the query compared, and a caller passes
the last row as `after`. The next page starts past its value, and past its id among ties. Nothing is held between pages,
so a row that no step changes, and no `reindex`, is given once. A row that one of them moves between two pages may be
given twice, or not at all. Strings are ordered by their bytes of UTF-8,
and `false` before `true`. Rows with no value come first, and a descending order reverses it all.

**An application reads the table `effecttea_projections` by its own SQL**, for what a `query` does not answer: a count,
a join with its own rows, a search by one of several values. So it holds no copy of what its entities show, which would
be stale after a step that no caller made. Each step that changes a state writes the entity's row in its own
transaction, a timer's step too. The columns `name`, `id`, `projection`, `step` and `version` are of this contract, with
the key `(name, id)`, in [every release](#a-new-release-of-the-library), and `indexes` is the library's own. A row's JSON
is as its `version` wrote it, not migrated, until a step or `reindex` writes it. The application writes nothing there,
and makes no index and no trigger there: one that fails on a row would fail the step that writes the row, and the
server's role may not own the table. A **report** answers from the outbox what the table cannot: about a past, for another store,
or by an index of the words of a text.

An index added to a program is a deploy and a `reindex`. **`reindex`** writes each row from its stored state. It reads
and writes a page of entities in one transaction that first locks them, as a step does, so no step lands between the
two. `reindex` holds back no entity while it waits for one that a step or a `runtime.transaction` holds. A caller rests
on a row only once `reindex` has ended. An entity whose row cannot be computed keeps its row, and `reindex` names it
with its cause.

## Publishing what happened

Other systems learn what an entity did from the **outbox**, the table `effecttea_outbox`. A program deployed with
`{ outbox: true }` writes a row at each creation and at each step that changed the projection, in the step's
transaction. A row holds `name`, `id`, `step`, `kind`, `version`, `written_at`, the `message` handled and the
`projection` left. Its primary key is `(name, id, step)`, with no other index. `step` counts every write, so one
entity's steps have gaps. A step that leaves the projection writes no row, nor a rejection, a defect, a dropped
message, a suspension, a deploy or `reindex`. A fact other systems need is shown to callers.

The rows of one entity commit in the order of `step`, and no order holds across entities. The library deletes no row. A
reader deletes the rows it handled in its own transaction, or deduplicates by the key. A row's JSON is as its `version`
wrote it, not migrated. Its integers are `BIGINT` on PostgreSQL, which `@effect/sql-pg` gives as a bigint.

## Rows and entities in one transaction

`runtime.transaction(effect)` runs `effect` in one transaction of the client the runtime was launched on. A `create` or a
`send` of a handle within it **joins** the transaction. What the call stores commits with the rows that `effect` writes
by that client and with the steps of other entities, or none of it is stored. The owner chose on 2026-12-25 that the
library is also for an application whose records and entities change together.

- **The runtime opens the transaction.** A `create`, a `send` and `transaction` are a defect within a transaction or a
  savepoint that the client's own `withTransaction` opened. The library cannot tell the fiber that opened one of these
  from a fiber that outlives it, whose call would be stored in part. They are a defect within a transaction of another
  runtime on the client too, which would start none of the work that they store.
- **It fails as `effect` fails, or with `Unavailable`**, after which it may have committed. It fails with `Unavailable`
  too, and stores nothing, where a newer launch or a migration of the tables took the database before its end, or waits
  to take it as the transaction ends. It does so whatever `effect` failed by, once a reading or a call within it has
  died of what the migration changed, save one within a savepoint of the client's own `withTransaction`. A statement
  that the database fails is a failure of `effect`, by its own `SqlError`. An `effect` that handles it goes on and
  commits on SQLite. PostgreSQL refuses the rest, so the transaction dies of the error. So a statement that may fail is
  written not to, as by `ON CONFLICT DO NOTHING`, or runs in a `transaction` within. A function with its own
  `transaction` may run in one.
- **Its calls go one at a time**, from whatever fiber, as where `Effect.all` makes several at once, and so do its
  readings: a `read`, a `query`, an `inspect` and `suspended`. So a reading sees no call in part. A `transaction` within
  holds the turn until it ends. The end of `effect` waits for the call under way, and gives it up where `effect` failed.
  A call made after the end is a defect. `meta.at` and the `keep` of a reply count from the step and not from the
  commit, and a rollback forgets a reply, a `Rejected` too.
- **A call that is undone fails the transaction**, though `effect` handled the failure. A call is undone where the
  database fails it, where its caller gives it up while it runs, or where it dies as it reads the entity, as on a row
  that no migration reads. It is a savepoint, so a row that another fiber of `effect` wrote meanwhile is undone with it,
  and nothing would say so. A defect of the program on the message or the flags undoes no call. An `effect` that can go
  on without a call makes it in a `transaction` within, which may fail alone. That too undoes what another fiber wrote
  meanwhile, so such an `effect` writes from one fiber. A reading refused for what its caller gave fails nothing. A
  reading that dies as it reads, or is given up while it runs, fails the transaction too. It undid nothing, but
  PostgreSQL refuses the rest of a transaction whose statement was given up, which a test on SQLite would not show.
- **The work starts after the transaction.** A call within it activates the entity and stores its work, and starts no
  operation, since a rollback may follow. It gives `unknown` to none. Once the transaction has ended, the runtime steps
  each entity joined, which starts the operations. `settled` waits for these steps. The caller of `transaction` does
  not, since another transaction may hold the entity by then. What `effect` leaves to the client's `afterCommit`, as
  clearing a cache, runs outside the transaction, after its end. So a call made there is one of its own, as any other.
- **Any other call that writes or waits is a defect within it**, as [Databases](#databases) says. A `read` gives what
  the transaction wrote. It locks nothing, so a step elsewhere may change what it gave before the commit. A decision
  over several entities rests on the answers of its calls.

**What it costs.** An entity stays locked until the transaction ends. Its other steps wait, and so do a `reindex`, a
deploy that restarts it, and a deploy or a `createTables` that makes an index, behind which each step that changes a
state waits. A drain waits for these steps, within its `millis`. After them an at-most-once operation whose end is not
stored is `unknown`, as after a crash. The end of the transaction is a savepoint, which costs two statements.

- On SQLite every call of the process waits for the transaction. The launch of another process dies once its client has
  waited long enough for the one writer, 5 s by default.
- On PostgreSQL two transactions that take two entities in opposite orders deadlock. After a second the server fails one
  of the two with `Unavailable`. A step or a `reindex` that waits between them may fail so too.
- On SQLite in a file a row and a `send` took 7 ms in one transaction, and 13 to 17 ms in two. On a server that did not
  wait for its disk they took 1.5 ms in one, and 1.0 ms in two.

A step runs no effect of the application's in its own transaction, and a deploy takes none that would write rows derived
from an entity. It would run under the entity's lock, where a failure would stop the entity's timers and completions.
The application [reads the projections](#reading) in place of such rows, or a reader of the
[outbox](#publishing-what-happened) writes them, later and exactly once.

## Testing

Most of a program is pure, so most tests need no runtime: `update`'s rules, one test per message; the projection's
agreement with `update`, which `projectionViolations` checks as effect-tea's `dispatchViolations` checks a view; the
migrations, which `migrationViolations` checks against their recorded cases; and the defects.

`projectionViolations` asks the machine what each message does, in a step that stores nothing. A message that dies, as
one its schema refuses or whose next state drops an operation under way, is a violation too, whether the projection
allows it or not, since any caller may send it.

**`rehearse`** runs a scenario on the runtime's own process, over SQLite in memory through `@effect/sql-sqlite-node`, an
optional peer that only `./testing` imports. Nothing happens by itself: the test sends, answers an operation, fires a
timer, advances time, restarts and deploys. An act, or a send of a run, holds the world's lock, and so happens whole.

- **Time** stands until `advance`, of a rehearsal or a world, moves it by whole milliseconds, or `fire` to a timer's. Both
  fire all timers due by then in the runtime's order, no act or send between. A runner waits on the test's `Clock`.
- **A loop** fails the test, since the runtime would go round it without end. A timer may not fire twice in one state
  with no message accepted between, however much time passed: a program is pure, and its state alone says when a timer
  is due, so the timer fires on while its operations answer alike. An entity may not arm 1,000 timers due no later
  than one that fired, each counted once, since states that count never come back. The step of an operation's own end
  may not return the same operation. A crash is no loop: a restart, a deploy and an `unknown` forget what fired, and
  `unknown` is no end.
- **The rule on loops is a choice**, since a rehearsal cannot know how an operation will answer next, and an operation
  takes no time in it. It refuses three programs that may end: a queue that a timer empties at the time of each step,
  unless time moves between two takes; a retry whose due time stands; and a chain of 1,000 timers. It misses a loop
  through a message, one whose operation counts its tries, and two operations that take turns.
- **A request** with a request id keeps its reply for ever, so a retry gets it across restarts.
- **A suspension** fails the act or the run that caused it with `EntitySuspended`, and so does a send to a suspended
  entity. An `answer` or a `run` whose end the suspension keeps fails alike, as does a `resume` whose message suspends
  again. `StillSuspended` is an answer, which tells the suspension to its caller. What a runner's call of a handle or
  `world.transaction` suspends fails its run alone. The runner is answered as on the runtime, by `StillSuspended` too.
  An act that fails by itself too gives both causes. An act or a run that ends by an interruption alone, as one given up
  or cut, tells none, since its caller may drop its exit. The next act, or the scenario's end, then tells it. A
  suspension is told once, so a caller that drops the answer or the failure it was given hides the suspension.
- **A step that the database fails**, as by a trigger of the application's, fails the act or the run that it is a part of,
  with that failure. A call of a handle gives it to the runner that made the call, as on the runtime, and the run goes
  on. An act that moves the time stops there, or the time would pass the timer that the step was to fire.
  - A step that the test asked for, as by `send`, `answer` or the end of a `run`, is the test's to ask for again. An end
    that a `run` or an `answer` gave is kept, as on the runtime. So to run the operation again stores that end and calls
    no runner, which could send twice. With `{ crash: true }` it drops that end instead, as the process dies. Any other
    step of the entity stores it too, and leaves nothing to run. A run that fails as the database failed a send of its
    own has no end, and to run its operation again calls its runner.
  - Any step that the test did not ask for is taken again by the runtime after `retry`, and here no time passes until
    the test says so. So it is taken by the next act that moves the time, as `advance(0)`, or that steps its entity, and
    by a transaction. A restart or the deploy of a new version takes that of an operation alone, and fires no timer.
  - An act that only reads sees the entity as it was left: after a restart that failed, `pending` finds no work. Were it
    to take the step, no reading would be served for as long as the database fails.
- **The programs** a world runs are those its test names, as by `create` or `handle`, since the runtime deploys
  nothing by itself. A run that sends to any other program has no reply, as one that sends to a suspended entity. The
  run then fails, its runner is told nothing, and its operation stays under way, where the runtime would send again.
- **A world**, `rehearse.together`, runs several programs on one time and one database. `run(pending)` runs a runner
  with `Entities` from the world, and `{ crash: true }` drops its message and restarts the world. A run that is
  interrupted or has no reply stores nothing more by a send, a handle or a transaction, from its finalizers either. An
  act of a member is the test's, whoever calls it, and is stored. A run that the end of its process cuts records no end.
  One that its test interrupts may have recorded its end. A droppable run that a step drops goes on to its end, while
  the runtime would interrupt it. A rehearsal's or a member's `sendFrom(message, address)` delivers a message as an
  operation of the entity at `address` would, whether or not it exists, and `world.createFrom(program, id, address,
  flags)` creates an entity so. A run asks for every service of its program's runners. The effect `world.handle(program,
  { keep })` gives a `Handle`, for a boundary. `world.member(program, id)` gives the member of an entity that a boundary
  or a runner created. It fails the test where none is stored, since a handle's `read` already tells whether one is.
- **A transaction of a world**, `world.transaction`, is the runtime's, on the world's database, which `world.sql` gives.
  It is one act, with the steps after it, and the one act that is undone where the test gives it up. Any other act
  within it is a defect, save a call of a handle that joins it or that reads. One of the test whose call suspended an
  entity fails once it has committed. The rehearsal of one program has neither, since a boundary that writes rows and
  entities is rehearsed in a world, as [`examples/booking`](../examples/booking/scenarios.test.ts) does.
  - What `effect` left to the client's `afterCommit` runs after the act, or its calls would wait for the act for ever.
  - What ends the process undoes the transactions asked for before, so a test shows what a crash between two writes
    leaves: a restart, a deploy of a new version, and the end of the scenario. The last would else wait for a
    transaction that nobody ends, and hide what the test failed with. A transaction undone so ends interrupted, and one
    that had just committed may end so too.

## Where it departs from effect-tea

| effect-tea 0.12                                         | here                                                          | why                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------- |
| commands, started by a step                             | none: operations are derived from the state                   | a command started before a crash would be lost                         |
| subscriptions, by key                                   | operations and timers, by key, with incarnations              | work outlives the process, and its answers come at least once          |
| a subscription whose value changes starts anew          | an operation whose value changes while it runs is a defect    | an act in the world cannot be cut, and a crash would restart it changed |
| work that should stop is a subscription                 | a droppable operation, which acts on nothing                  | only work with no act in the world can be cut halfway, and run again   |
| an ended subscription waits for its key to leave        | a key kept after its work delivered is new work               | kept, it would not run again until a crash started it anew             |
| a subscription listens to a service                     | the boundary reads the stream, and sends each item            | a listening dies with the process, and a sent item is stored           |
| a model, with the messages the view sends               | a projection, JSON, with the actions it allows                | a caller is remote: it receives data, never functions                  |
| a rejection is silent                                   | a rejection is answered, with its reason                      | a remote caller must know whether its message applied                  |
| a defect ends the run                                   | a defect fails one request, or suspends one entity            | one entity's bug must not stop the others                              |
| `init` is given the flags, and never rejects            | `init` is given who asked and when too, and may reject        | a creation is a remote request, which may break a rule of the domain   |
| one program, with one state                             | many entities of a program, by id, each with one state        | an entity is the unit of storage and of concurrency                    |
| a parent holds children, and the library routes their messages, commands, subscriptions and models | no children: an item inside an entity is a value of its state, with its work under a key with a parameter | a child spares its parent the mapping of a view, commands and subscriptions, and an entity has none: its work is data, which `work` lists by key |
| a child is a program two parents may hold               | a concern two programs share is an entity, which each asks by a request | an entity has a name, rows and migrations of its own, which a child would leave to each of its parents |
| the keys of subscriptions, compared with `Equal`        | the parameters of keys, compared by their canonical JSON      | the machine compares by what is stored, and `Equal` is not stored      |
| no persistence                                          | the state after each message                                  | the state is the data                                                  |
| a step is one synchronous step, which no fiber divides  | a step is a transaction under its entity's lock               | the database answers across yields, and serves other processes         |
| the engine holds the state                              | a process holds facts, and the machine decides from them      | the state lies in the database, and a process may lack a fact          |

## Where it runs

On one database, of SQLite or PostgreSQL, which holds the mailbox, the states and the timers, so each step is one
transaction. `launch` gives a runtime, and `deploy(program, { keep })` a handle: `create`, `send`, `read`, `readAfter`
and `query` for callers, and `suspended`, `inspect`, `resume`, `reindex` and `sweep` for an operator. The operations run
with the services of the deploy ([`src/runtime.ts`](../src/runtime.ts)). `runtime.transaction` is
[above](#rows-and-entities-in-one-transaction). `runtime.settled` ends once no operation runs in the process, no stored
timer is due, save one the waker passed over, and no step is owed, or once a newer launch or the closing has stopped the
process. So a test waits for it.

**A database has one runtime: the newest launch holds it.** Two runtimes would start each other's operations, and an
older version would suspend an entity whose operation a newer one started. So a launch raises a number the database
keeps, and a process whose number is behind is refused at its next write: a step, the end of a `runtime.transaction`, a
deploy, a `reindex`, or a sweep, which the runtime makes at its interval. From then on a call that writes or waits there
fails with `Unavailable`, since the same request succeeds at the newer process, and a deploy dies. The process then
stops as a closing with no drain stops it, since its work is the newer launch's. A reading that dies stops it alike, and
fails with `Unavailable`, as one of a row that the newer program wrote and the older one cannot read. Until then the
process stores and starts nothing, it still reads, its readings that wait go on waiting, and its operations run on,
beside those the newer process ran again, which the idempotency key is for. So a launcher that wants no `unknown`, and no
operation run twice at once, stops the old process first, by a [planned stop](#deployments).

A launch makes the tables where there are none, save where [its role may write](#the-tables) those of another schema, and
[migrates none](#a-new-release-of-the-library). Where they are made it waits for no reader of the database, as a
`pg_dump`. A deploy makes the indexes of its program that are missing. Of two that make one table or index at once, the
second waits, where the limits of its role let it, and finds it made. `createTables(programs)` makes both, for an
owner whose server's role only reads and writes rows. Under such a role the tables missing are the launch's defect, and an
index missing the deploy's, since a query by it would be slow in silence.

### Databases

The two dialects hold the same tables and columns. Any other dialect is the launcher's defect. A query finds and orders
the same rows on both, so a test on SQLite says what PostgreSQL will answer. The owner chose on 2026-12-22 to keep both:
SQLite needs no server, and gives a rehearsal its own database in milliseconds. The storage runs without the
`transformQueryNames` and the `transformResultNames` of its client, which would rename its own tables.

- **An id.** A database is given one at random as its tables are made, and it ends every idempotency key. So two databases
  that hold an entity of one name and id, as a file of SQLite for each customer, give a service two keys, and the act of
  one is never answered by the act of the other. A copy has the id of the original, and that is right. One that is put
  back has forgotten the acts since, and its entities make many of them again. An entity that starts its work in the
  order it did asks for each act under the key it had, as a timer that charges each month does. A key with a word drawn
  for each process or each run would have a service charge such a month twice, and so would the digest of an operation
  that holds the time of its step. In another order the incarnations move, so an act may come under a new key, or under
  the key of another act. A count for each key would not move so, but it would have to outlive its key, and the tables
  would grow for ever. [The operator's page](guide/operator.md#putting-a-copy-of-the-database-back) says what each case
  asks.
- **Levels.** On PostgreSQL every transaction of the runtime states its level. A write, the migrations included, begins
  at `READ COMMITTED`, so each statement after a lock reads what its last holder committed. A page of a query,
  `inspect`, `suspended` and each entity of `check` begin at `REPEATABLE READ`, so each reads one snapshot. Within a
  caller's open transaction they run at its level. A caller that needs one snapshot reads within the client's own
  `withTransaction`, begun at `REPEATABLE READ`. A reading there opens no savepoint, so one that dies or is given up
  undoes nothing. On PostgreSQL it is a statement as any other. One that the database fails, or that is given up while
  the server runs it, has the rest of that transaction refused. And one dies where a statement of another fiber's
  savepoint has failed, until that savepoint is rolled back. On SQLite a write takes the one writer as it begins, and a
  reading never takes it, so it waits for no write.
- **A `runtime.transaction` runs at `READ COMMITTED` alone.** At a higher level a step would miss what the last holder of
  its lock committed. So a transaction whose `effect` sets another level dies, at its next `create` or `send` or as it
  ends. One whose caller provides `SqlClient.BeginTransaction` dies before `effect` runs, whatever the statement and on
  SQLite too, since the library cannot tell what a statement asks for. A rule over several rows takes a lock, as [the
  guide](guide/rows.md#a-rule-over-several-rows) says.
- **A call that writes or waits is a defect within a transaction of the runtime's client**, a runner's `send`,
  `createTables`, `settled` and `readAfter` included. What it stores would commit with the caller's transaction, or not
  at all, after the process acted on it, and its wait would hold the connection that a step needs. A `create` and a
  `send` of a handle alone may join one, which [`runtime.transaction`](#rows-and-entities-in-one-transaction) opened.
- **A call within an `Effect.tx` commits by itself**, and is made again where that transaction runs again, so its
  request id is drawn outside. It is not refused, since a fiber forked there still holds the transaction once it has
  ended, and Effect does not tell the two apart.
- **Failures.** A transaction that fails in the database, as a deadlock, is tried again after the launch's `retry`, by
  whoever owns it: a sender, an operation's fiber at its end, or the waker. Each is logged as a warning. The waker also
  tries again after `retry` a timer or a restart of an entity that another process or a `reindex` holds. A commit given
  as failed may have committed, and its event tried again is ignored. The process starts nothing of such a commit, so
  the waker owes the entity a step with no event, on what was stored. A closing leaves it to the next process.
- **A session that hangs** in a step, as where its host vanished, holds its entity until PostgreSQL ends the session. The
  library ends none, since the server has a limit for it, which [the operator's
  page](guide/operator.md#a-session-that-hangs) advises. A launch waits for such a step too, a second at a time, since
  the steps of the older launch that begin meanwhile wait behind it, and the end of a `runtime.transaction` fails. After
  each second it logs a warning and lets them pass, and it asks again five seconds later. A `statement_timeout` or a
  `transaction_timeout` of its role does not end that wait.
- **A caller's call is not tried again**, since only the boundary knows how long its caller waits. It fails with
  `Unavailable` where the failure passes, and dies of any other, as a full disk. A failure passes where the same call
  may succeed later with nobody's help. It is one Effect's `SqlError` calls retryable, as a dropped connection, a
  deadlock or a lock waited for too long, or a server of PostgreSQL that restarts, ends a session, takes no writes, or
  is out of memory or of connections. A server takes no writes for a while after a failover. One that its host made
  read-only, as for a full disk, answers alike, and gives `Unavailable` too until a person mends it. The call may have
  been applied, so a `create` or a `send` is called again under the same request id, within the `keep`. A `resume`
  called again may be answered `NotSuspended`.
- **A caller may give up its call**, as by `Effect.timeout`, whatever the call waits for: another step, a connection or
  a transaction left open. The call may have been applied, as one that failed with `Unavailable`, and is called again
  alike. A `create`, a `send` or a `resume` given up before its commit stores nothing, so a caller that allows less than
  a step takes is never served. On SQLite a client waits for the write of another client with its whole process, for up
  to its `busyTimeout`, 5 s by default, and nothing is given up meanwhile.
- **Texts.** An id, a request id, a name, a key's name, the name an operation sends under and a string an index holds
  have no U+0000, which PostgreSQL holds in no text, and no lone surrogate, which no database gives back. The JSON of
  each, and of a key's parameter, holds at most 256 bytes, since a request holds them as JSON, and the widest key of the
  storage, 2,048 bytes, must fit the 2,704 bytes of an entry of an index of PostgreSQL. Otherwise a step whose row
  PostgreSQL refuses would be tried again for ever. A text that breaks a rule is the defect of whoever gave it: the
  caller's, the operation's, which suspends the sender, or the program's, which suspends the entity. The string that a
  query compares with an index may be longer.
- **Ids** are not empty, since the waker and `reindex` page from the empty id up. A request id may be empty. The schemas
  `Id` and `RequestId` of `./program` decode what a handle takes, so a boundary refuses the rest as a bad request.

### Deployments

A deployment's waker, sweep and operations stop when the runtime's scope closes. A deploy registers the program and
starts its waker and its sweep in one region no interruption divides. It then waits for the waker, which restarts the
entities a crash interrupted. So a deploy whose caller gives up leaves the program deployed whole and its entities
restarted, or not deployed. A process deploys a name once, so a new version, a fix included, needs a new process.

**A planned stop** is the closing of a runtime launched with `drain: { millis }`. The timers and the sweeps stop first.
The closing then waits, up to `millis`, for the at-most-once operations under way, so that a deploy gives none of them
`unknown`. An at-most-once operation that waits for a suspended entity holds the closing for the whole `millis`, unless
the entity is resumed meanwhile. The next process runs any other again. What runs when the wait ends, or without `drain`,
stops as in a crash. So does a step of the runtime's own that has not committed, so no transaction left open holds a
closing. The closing waits for what a runner does in a region that no interruption reaches, save for a `send` or a
`create` of `./program`. A scope that a fiber closes within a transaction of the client waits for nothing, as a finalizer
may need its connection.

**A process that closes starts no operation**, so a drain ends beside callers that never pause. It serves calls, and the
next process starts the operations they store, an at-most-once one too, since none of them ran. A deploy is the
launcher's defect from then on, since no timer of the program would fire. Once the scope has closed, a call that steps
an entity is its caller's defect and runs no statement, since the process goes on with nothing. So a boundary closes
before its runtime. What a step stored before the closing, and the process has not acted on, is left as by a crash.

### What the runtime records

The runtime records spans and metrics by Effect's `Tracer` and `Metric`. An application exports them by the layers that
export its own, and with no such layer nothing leaves the process. The runtime records what an operator acts on and
what no code of the application can see: what each entity did, what stopped it, and how late its timers fired. A name
below, an attribute and a unit change only as [the README](../README.md#status) says of a promise.

**A span is named after its program and its act**, here for the program `Order`. The act is one of seven words, so the
tag of an operation is never taken for a call.

| Span                                         | What it covers                                                                                               | Its parent                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| `Order.create`, `Order.send`, `Order.resume` | a call of a handle, or one try of a run's `send` or `create`, from its wait for the entity to its answer     | the span that it is called in |
| `Order.run.Charge`                           | a run of the operation `Charge`, while its runner runs                                                       | none                          |
| `Order.end`                                  | the step that a run takes once its runner has ended                                                          | the span of the run           |
| `Order.fire`                                 | a step that the waker takes for a timer that is due                                                          | none                          |
| `Order.owed`                                 | any other step that the runtime owes, as after a deploy, a `runtime.transaction` or a commit given as failed | none                          |

- **What is waited for is a child, and what comes after is linked.** A run outlives the request that started it, may
  begin again in another process, and may start others without end. As a child it would have a trace that never ends. So
  a run links the step that started it. A step that takes what an earlier one left owed, whatever its name, links that
  one: the last call of a `runtime.transaction` on the entity, or a step whose commit was given as failed.
- **Nothing that the runtime does by itself is under the span of the deploy**, neither a span nor a line of the log. A
  server that starts within a span would else gather there all that its entities do until it stops.
- **Attributes.** Each span has `effecttea.name` and `effecttea.id`, the entity as the tables name it.
  - A call has `effecttea.answer`, the `_tag` of its answer, so a run that waits for a suspended entity shows why.
  - A run has `effecttea.incarnation` and `effecttea.key`, which its idempotency key holds. A key is written as its name,
    or as the JSON of its name and its parameter.
  - A step that fired a timer has `effecttea.fired`, the key of the timer.
  - A step that leaves its entity suspended anew has `effecttea.suspended`, which says on what: `Message`, `Operation` or
    `Activation`. A `resume` that takes along the death of a run, and then lifts the suspension, tells of none.
- **A step takes along what waits for its entity**: the end of a run, and a timer that is due. So an `Order.send` may be
  what handled the end of a charge, and what suspended the entity. The `Order.end` after it then found nothing to do.
- **No attribute holds a value of the program's**, as a message, a state, a projection, a sender or a request id, since
  whoever reads the traces may not be allowed to read it. The id of an entity and the parameter of a key are shown, as in
  the log. So is the error that a call, a run or an entity died of.
- **A span fails where its effect does**, as a call that dies of a defect, or one that fails with `Unavailable`. An answer
  is no failure, and neither is a suspension, whose step commits. A call refused for its id or its request id reaches no
  entity, and has no span. A call within a `runtime.transaction` tells what it gave,
  though the transaction may roll back. The span of the transaction, which Effect's client opens above it, then fails.
- **What the runtime does for no entity has no span**: the waker's reading of the timers due, and the sweeps at an
  interval. Each would be a trace of its own that tells of no entity, and one that fails is logged. A reading of a handle
  has none of the library's, since Effect's client gives its statement one.

**Three metrics**, whose attributes are finite and hold no id:

| Metric                         | What it is                                                                                                                                         | Its attributes                          | When an operator acts                                                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `effecttea.suspensions`        | a counter of the steps that suspended an entity, or left it suspended at a `resume`                                                                 | `effecttea.name`, `effecttea.suspended` | as it counts one: `suspended` names the entities, and a deploy of a fix with a `resume` of each frees them                                  |
| `effecttea.timer.lateness`     | a histogram, in seconds, of the time from the one a timer was due at to that of the step that fired it, by the bounds 0.01, 0.1, 1, 10, 60, 600, 3,600 and 86,400 | `effecttea.name`                        | where it grows: more timers are due at once than the process fires, or transactions hold their entities                                     |
| `effecttea.operations.running` | a gauge of the runs under way in the process, each from its start until its end is stored, or the step of its end dies, which the log tells          | `effecttea.name`, `effecttea.operation` | where it stays up while nothing is asked: runs wait for a service that does not answer, for a suspended entity or for a program not deployed |

- **The counter tells of new suspensions, and `suspended` alone of those that stand.** A deploy that suspends forty
  entities does so before the counter is first read, which then stands at 40 and never rises. So an alarm is on a counter
  above 0 in a new process, and on each rise after that. The counter begins again with each process, and knows nothing of
  what an earlier one suspended. No process counts what a step did whose commit was given as failed, or whose process
  stopped as it committed, neither a suspension nor a timer. So an application reads `suspended` once `deploy` returns, and
  at an interval where it wants an alarm that lasts.
- **A suspension that is counted is logged as an error too**, with its entity and its cause, as each other death that waits
  for a deploy. Effect puts a line of the log on the span it is written in, so the trace shows the cause.
- **The warning of a send that the database failed names the span of its run, and is not kept on it.** A run tries again
  at each `retry`, so its span would hold a line for each try until the outage ends. The warning of any other step names
  no span. The span of each try tells the failure.
- **Lateness tells of a timer once it has fired.** So one held by a session that hangs shows once the session ends, for
  which the owner of the server [sets a limit](guide/operator.md#a-session-that-hangs). A stop of the server, a
  suspension that ends and a timer armed with a time already past, as one of old rows that were loaded, each show as late
  timers. Over OTLP each point has the attribute `unit` too, by which Effect's exporter names the unit.
- **No metric measures a step.** The boundary measures its calls, and the lateness the timers. The end of a run, and a
  send between entities, show in the traces alone, and a metric of them can be added once somebody misses it. None counts
  the entities that the waker passed over, which the log names and `check` finds before the deploy.

A call is recorded by the tracer of its caller. The runtime's own work and every metric are recorded by the tracer and
the registry that the deploy was given. A rehearsal logs no suspension and records no metric, and what it gives a tracer
is no promise.

### A new release of the library

A program has versions, and the library has releases. **A release reads what every release of a lower number stored, from
0.1.0 on, the first.** A database outlives each release, and no application could make its entities again, since no call
creates one with the work, the replies and the incarnations it had. So no release asks for tables made again, and a
release may be passed over.

- **`createTables` alone migrates the tables**, in one transaction, so a failure changes nothing. A `launch` makes them
  where there are none. Where its release has to migrate them first, it dies, and names `createTables`. So no server
  migrates a database by being started, and the older ones serve until somebody migrates it. A release asks for no more,
  save to grant the server's role the rows of a new table.
- **A patch migrates nothing**, as 0.1.3 after 0.1.1, so a server takes it, and goes back from it, with no act of an
  operator.
- **No older release runs on tables that a newer one migrated.** Its `launch`, its `createTables` and its `check` die,
  and name the newer release, since it would write rows that the newer one misreads, in silence. So a fault found
  afterwards is mended by a later release. Only a copy of the database, taken before, goes back. It loses every step
  since, and undoes nothing of what they did in the world.
- **A migration of the tables stops the processes of an older release**, as a newer launch does, so that none writes
  beside it. It waits for their transactions, and on SQLite dies once its client has waited long enough for the one
  writer. A `runtime.transaction` that ends meanwhile fails with `Unavailable`, and stores nothing. Such a process
  learns of it at its next write, or at a reading of what has changed, and either fails with `Unavailable`. A reading
  within a transaction that the client's own `withTransaction` opened may die instead, since the process asks nothing
  there. Until then the process still reads, and its operations run on.

Three things stay as they are in every release:

- **The two tables that an application reads.** The columns `name`, `id`, `projection`, `step` and `version` of
  `effecttea_projections`, and [those of the outbox](#publishing-what-happened), keep their name, their type and their
  meaning, and each table keeps its key. No release makes either table anew. A release may add a column, and a `kind` of
  row that only a call new in it writes. No compiler tells an application that a column its SQL reads has moved.
- **The idempotency key of a run, its digest, and the id of the database, which ends it.** The service that was given
  one holds it, and would act again under another.
- **The JSON of a program.** The schemas of the program alone say how it is written, and no migration of the tables
  changes it.

The rest of the tables is the library's own, and a release may change it. Each release is tested on
[a database of each one before it](#what-the-storage-writes).

### The public surface

The library exports what a program, a boundary, a test and an operator use, and the machine and the storage may change
without notice. The package `@fgaudo/effect-tea-persistent` has three entries:

- `.`, [`src/index.ts`](../src/index.ts), gives what a program, its boundary and an operator use;
- `./program`, [`src/index.program.ts`](../src/index.program.ts), gives what declares a program, the schemas a boundary
  and a browser share, and nothing that runs a program or reaches Node. A program's module imports from it;
- `./testing`, [`src/index.testing.ts`](../src/index.testing.ts), gives `rehearse`, `EntitySuspended`,
  `projectionViolations` and `migrationViolations`, with their types.

A browser imports no program, since a program's module brings its runners and their services. It imports a module of the
application's schemas, which imports `effect/Schema` alone and which the program imports too, and from `./program` the
schemas of an id, a request id and an answer, as [`examples/seat`](../examples/seat) does. `Answer(rejection)` and
`Creation(rejection)` take the program's `rejection` schema, not the program, for this reason. The library maps no
answer to a status of a protocol, which is the boundary's choice. A boundary matches every `_tag` of `Creation`,
`Answer` and `Resumption`, so a tag the library adds fails to compile there. A `null` sender or `null` flags are left out.

**A handle is one value, for the callers and the operator.** An operator's script launches no runtime, so the server
answers both, and its boundary holds the calls of both. A boundary that makes fewer takes a `Pick` of the handle, as
[`examples/seat`](../examples/seat/boundary.ts) does, and the compiler refuses it the others. `inspect` is a call of the
handle, and no function of a program and a client as `check` is, since it reads a state by the program deployed, where
`check` reads by a program not deployed yet. `suspended` gives the ids that `inspect` takes.

**The library ships no client for a browser.** It would tie every user to one protocol and to effect-tea, to save the
few lines that the two screens of the examples share, which [the guide](guide/screen.md) shows.

## How the runtime keeps it

A program, its boundary and its tests rely on none of this section.

### What the storage writes

**The machine decides, and the storage writes.** The rules of the contract are a pure state machine,
[`src/machine.ts`](../src/machine.ts). A transition gives the rows it writes, encoded: the state, the keys that
changed, the mailbox, the replies, the work that ended, the read model's row and the outbox's. The machine holds no
reply: the runtime reads the one stored under a message's request before the step. A reply's row is keyed by its
request's text, which no version writes, so it outlives a deploy, and its `version` says how its reason is read.

**Every transaction that writes passes one gate**, `gate` of [`src/storage/tables.ts`](../src/storage/tables.ts), but
the migrations and a launch, which make and move what it reads. It refuses a transaction of the client, takes the
entity's lock where it has one, and reads the launch. A process takes its launch's number as it is made, a rehearsal's
too, so none writes without one. A `createTables` has no number, and reads the list of the migrations in its place. The
gate alone gives what writes, so no entrance leaves a guard out.

**The list of `effecttea_migrations` says in which form the storage is.** A change of what the runtime writes that an
older release would misread, or refuse, is a migration of the tables after the last: a table, a field of a JSON, or one
more value of a column. An older release learns from the list alone that it must not write. A value mended in the form
that it had is no such migration, so a patch may mend one.

- A release keeps every migration of the tables, and never changes one that was published, since a database that ran it
  does not run it again. Only the highest release adds one, since `Migrator` passes over those below the last that ran.
  Its name holds its release, as `0002_0.2.0_shards`, which the refusal of an older release shows.
- What takes another form takes another name, and the old one goes, so that an older process that still reads fails, and
  misreads nothing. So a column that keeps its name keeps the value of each row. No table is written anew under its name,
  since a reading of PostgreSQL whose snapshot is older than the migration would find it empty, as
  `spikes/postgres-table-written-anew.test.ts` shows.
- `effecttea_migrations` and `effecttea_launch` stay the tables that 0.1.0 makes, and the lock of the launch keeps its
  key, since every release learns by them that it is the older. The gate names no other table before it has read the
  number, so the key of an entity's lock holds the id of `effecttea_launch` too. Whoever takes the list and the lock
  takes the list first, as `Migrator` does. Two that took them in two orders would each wait for the other.

**Each file of [`stored/`](../stored) is a database as a release left it**: the statements that made its tables on each
dialect, and its rows, one at least in every form that the runtime writes. `bun run stored 0.1.0` plays the scenario of
[`src/runtime.test_scenario.ts`](../src/runtime.test_scenario.ts), and writes one.
[`src/runtime.stored.test.ts`](../src/runtime.stored.test.ts) fails where the present code stores anything else than the last
file holds, where a migration leaves an older file with other rows than the last, or with what an older process would
misread, and where a user who opens a file does not find its work, its replies and its timers.

- A release that changes what is stored adds a file, with a migration or not, and never changes the file of one that was
  published. The file of a release not published yet is written again.
- The last release published opens a newer file too, unless a migration stands between the two. A server could not go back
  to it otherwise. `bun run test:package` has the code of its tag open the file, by the test that it had of a file.
  That test compares the entities of the first file. So whoever adds a form, which a new entity holds, tries it on that
  release too, and makes a migration where the release misreads it.
- A value that a release mended with no migration, or that no older row could give, stays otherwise in the rows of an older
  file. The test writes out the rows of such a table.

**The list is read again wherever it may have moved**: in the transaction that raises the number, in the one that makes
the tables, once `Migrator` holds the list, in the one that makes the indexes of a `createTables`, and once a `check` has
read the entities, whose report would else blame the program for rows in a newer form. A migration may commit between a
look and the act. That a launch finds no tables is known under the lock of `Migrator` too, since an older launch may
make them meanwhile.

**Each migration of the tables but the first raises the number of the launch**, in its own transaction. It takes the
lock of the launch alone, so the writes under way have committed, and each write after it reads the number moved.

**A reading passes no gate, so one that dies reads the number of the launch**, which says whether the process was
replaced. It takes no lock for that, and waits for no write. One that died of a failure that passes, as of a connection
that dropped, asks nothing, since the question would wait for a connection too. A reading that asks may have met what a
newer release changed, as a column under another name or a value that the schema of its row refuses. All the readings of
a deployment ask in one place, where it takes its storage. A `runtime.transaction` that failed asks once it has ended,
where a call or a reading within it died so, whatever it then failed by. On PostgreSQL a body that handled such a death
fails by its next statement. A transaction that failed by its body alone asks nothing, nor does one that its caller gave
up.

**A call that joins a transaction passes the gate in two parts.** It takes the lock of its entity and reads the launch,
as a savepoint of the transaction. On PostgreSQL it takes no share of the launch's lock, since a launch would wait for
the caller. The end of the transaction takes the share, holds it until the commit, and reads the launch again. It does
so in a savepoint of its own, which waits for one that a fiber has open. That one, rolled back later, would let go of
the share. So a launch waits for no open transaction, and what a replaced process stored meanwhile is undone, which the
newer process may have looked for already. The end only tries the share, and fails where a launch or a migration of the
tables has the lock or waits for it. A migration waits for each transaction that wrote a table it changes, and so does a
launch behind a deploy or a `createTables` that makes an index. An end that waited for either would close a ring. The
call and the end refuse a level other than `READ COMMITTED`, which the caller may have set, since each would read a
snapshot older than its lock.

**What another entity was given** is deleted in the transaction that ends the work that asked, or in the one that stores
it if that work has ended, since only the storage sees another entity's keys. An answer no entity stores lies in
`effecttea_answers`, keyed by the receiver, the request and whether it was a creation, and is kept before the operation
is given it. A wait for a resumption lies in `effecttea_waiting`, one row per run and name, written once. The step that
ends the work leaves it to the sweep, since an index by the sender would cost every operation a search.

**A statement that writes on a condition reads it from a row it has locked**, `FOR UPDATE` on PostgreSQL. On a pool it
then reads the row committed, and not a snapshot that a commit has moved past. There the receiver's step that stores a
reply and the asker's step that ends the work may both leave the row. A sweep deletes, from every table that holds a
row for a run, those whose asker's key is not stored in the row's incarnation. That absence needs no lock, since an
incarnation is never drawn again. A batch leaves the rows that steps hold to a later one, by `SKIP LOCKED`.

**A cause is stored as text**, by the machine's `render`, with each U+0000 and lone surrogate escaped as JSON escapes
it, so every database holds it. A cause that `String` throws on is given a text that says so.

**Indexes.** A row holds each value under its index's name and type, so it holds no value of an index its version typed
otherwise, and no cast dies on one. The database's index is one expression over that path, and its name ends with a
digest, since SQLite compares names without case and PostgreSQL cuts a long one. An integer beyond 2^53 is written with
the exact digits of its double. A query binds a number by its digits, read as a row's are, since some versions of SQLite
read a few as the double beside theirs. No statement of PostgreSQL parses the program's JSON, which may escape U+0000.

### Fibers and locks

**An entity has one owner in the process** of [`src/process.ts`](../src/process.ts). A step takes the owner before its
transaction, and gives it back once the process has acted on its commit. So no two such steps of an entity overlap in a
process, and a fact of an entity changes under its owner alone.

**A step is its caller's to give up until it commits**, whatever it waits for: the owner, a connection, a lock, or a
table that a deploy waits to index. A transaction left open may hold up each of these, and the closing waits for the
fibers it interrupts. From the commit on, no interruption divides the step, so what it stored runs though its caller
gave up. An interruption may hide the commit, so the process learns of it by the `afterCommit` of Effect's client.

**The calls and the readings of a transaction pass its door**, of [`src/door.ts`](../src/door.ts), one at a time. The
client tells no one that its transaction is about to end, and a call of a fiber left behind would else be stored in
part. So the end of the body waits for the call under way and shuts the door, before the commit or the rollback. A body
that failed cuts that call first. A transaction within another is a savepoint. It passes the outer door as a call does,
and has a door of its own. A door is found by what the client holds its transaction by, so a savepoint of the client's
has none. It knows the process that opened it, which alone acts at the end of the transaction, and refuses the calls of
another.

**A joined step reads no fact of the process and changes none**, since its transaction may roll back. The machine's
`visit` activates the entity whatever the process holds, and starts nothing. The step takes no owner, since the step
that holds the owner may wait for the connection of the transaction. The lock of the database orders the two. Each
entity joined is owed a step from when the door shuts.

**The end of a transaction is one act of the process**, before anything that its body left to run then. In it the process
forgets the transaction, tells its host what each call gave, tells the readings of each entity whose projection changed,
leaves the steps owed to a fiber of the runtime, and wakes the waker. The act is the first `afterCommit` of the client's
transaction, which the client runs before any other. A callback of the body may step an entity joined, and that step
waits for the end. A transaction that ends otherwise has the same act, which tells nothing of the calls. The fiber takes
the steps one after the other, each in its turn, since a waker that only tries would never find a much used entity free.
The waker waits for no entity. So an entity that another transaction has taken meanwhile holds back no other entity of
the transaction that ended. The fiber takes no two steps at once, which would leave callers no connection of the pool.

**A step waits in memory for the transactions of its process that hold its entity**, under the owner and before its own
transaction. In the database it would keep a connection, and as many such steps as the pool has would stop the runtime.
It waits for those that had joined as its wait began, and for a later one in the database. So transactions that follow
one another do not hold it back for ever. A process that has stopped refuses the step before that wait and after it.

**A `reindex` holds no entity while it waits for another.** A page tries the lock of each of its entities, and leaves
one that is held to a transaction of its own, which waits for it as a step does, in memory first. A page that waited
would hold back the steps and the timers of its other entities for as long as a caller's transaction lasts. A page also
shares the launch's lock before it tries its entities, and a step after it holds its own. So a step, a launch and a page
that waited would each wait for another.

**The database's lock holds off another process**: `pg_advisory_xact_lock` of the name and the id on PostgreSQL, so two
creations of one id wait for each other, and `BEGIN IMMEDIATE` on SQLite. On PostgreSQL the gate then shares an advisory
lock, which a launch or a migration of the tables takes alone to raise the number, as SQLite's one writer orders them.
So a write has committed before a launch, or reads its number, and stores no operation after the newer deploy read what
to restart. A process replaced ends its readings, forgets its runs and interrupts its fibers, waiting for none, since
the step may be a fiber's own. It acts on no commit from then on.

**The advisory locks of a database are one space for all its sessions**, and an application may lock its rows by their
numbers. So each key of the runtime is a hash that holds the id of `effecttea_launch`. Another schema has another such
table, so two applications hold up nothing of each other. The key of an entity is of two numbers and that of the launch
of one, so the two never meet.

**A process holds facts, and the machine decides from them.** The facts are the runs the process started, each with the
event it ended with, the entities it activated, and whether it closes. A transaction gives them to the machine's `meet`
with what it read, and the runtime chooses no event from what it lacks: a stored operation with no fiber may have died,
may run in an older process, or may never have started. A run's fiber records its end, which the entity's next step
steps, whoever began it. Every other fact changes after a commit alone, in one synchronous act, as in effect-tea, since
Effect may make a fiber yield between any two of its steps. A transaction that failed changes none.

**A step performs nothing itself.** Its act changes the facts, tells the signals, and leaves each run to start, and each
fiber of a droppable run dropped to stop, as a job to the host of the process. The runtime has one fiber for the jobs,
in the order of the commits. It forks each run that the process still holds, on its own stack and never on that of the
step, so a chain of runs that end at once nests no stack, and a run dropped before its start is never started. A fiber
is forked by a set of fibers with the context of its deploy, which holds no transaction since a deploy refuses one, and
only while the process has not stopped, since the stop interrupts the fibers it finds. It starts interruptible, so its
finalizers stand before any interruption. The wakers and the sweeps live in one scope of the runtime's own, and the
operations in a second. One finalizer closes the first, drains, and closes the second.

**A commit given as failed owes its entity a step.** It may have committed a run to start or to stop, and its caller may
never step the entity again. The step owed reads what is stored, under the owner, and the machine starts what the
process does not hold. An entity leaves the steps owed at the next commit of a step that met what was owed once it held
the lock, whoever began the step, or once its owed step dies. What is owed later may be for what that step did not read.
Either end tells the entity's readings, which the lost commit did not. A lost commit that resumed the entity tells the
sends that wait too. Each sends again under the owner and the lock, and so reads what became of the commit. The entities
a deploy restarts are steps owed too, read and taken by the waker, so a deploy whose caller gives up leaves them
restarted. The deploy waits for them, and dies of what a restart died of. A run's end whose step failed is not owed: the
run's fiber takes the step again after `retry`, since a drain waits for that end once the waker has stopped. Where that
step dies, as on a row no version reads, the log says so and no wait counts the run. The process keeps the run, or the
machine would start another.

**`until` is the wait of every call**, and of a drain. It refuses a transaction of the client. Once the process has
stopped, it gives what the call says, in the place of a check that the stop made fail: a send ends interrupted, a
reading interrupted or refused, a deploy dies, and `settled` just ends. The check runs on a fiber of its own, which the
stop ends, since a runner may send in a region that no interruption reaches, as one that acquires a resource. Any wait
marks its signals before it checks, so that what changes meanwhile ends the wait. A signal is told in a transaction that
no `Effect.tx` of a caller holds back.

**A send waits for the one signal that may end its wait.** It waits first for the deploy of the receiver's program, which the
process tells. It then holds what the process keeps of the receiver in memory, and waits for the signal of its
resumption there. Each try is a transaction. Under one signal for all, each resumption would have every run that waits
send again, and to resume many entities one by one would cost the square of their number.

**`settled` and a drain ask two questions.** A step may have committed and not acted on it yet, so each waits for the
owners of all entities at once. An owner serves its waiters in order, so no step that begins later is waited for. A
drain waits for them first. A step after them starts nothing, as the process closes, so no run joins those the drain
then waits for. The runs and the timers that `settled` reads are of two moments, and work that passes from a run to a
timer may show at neither. So it ends only where no fact changed since its first look.

**`change` alone writes the facts that fibers wait on**, and tells `changed` after them. Their types are read-only to
other code, so a silent change does not compile. It counts them too, in the act itself, since its fiber may yield before
the signal. A process goes back to no earlier phase, so one that a newer launch stopped acts on no commit as its scope
closes. A commit's projection, timer and resumption are no facts, so the act on the commit tells of them by hand.

**The process has two hosts, the runtime of [`src/runtime.ts`](../src/runtime.ts) and a rehearsal, and a host decides
only when.** It gives the process the time, and takes whole jobs from it: a round, the run of an operation and the step
of its end. The runtime takes a round at each time its clock gives, and a rehearsal where the test moves the time. The
runtime tries a send at once, and again after a resumption or a deploy. A rehearsal tries it in its turn, and ends a run
given no reply. A failure of the database that no caller hears is logged by the runtime, and told by an act of a
rehearsal. No runner is called once the process has dropped its run, or has stopped, so none is after `unknown`.

**A round** takes a share of the steps owed, reads a page of the entities with a timer due, and fires one timer of each.
So the restarts of a deploy hold back no timer, an entity whose timers catch up holds back no other, and the next round
reads past the page. A step owed at once is taken whatever the time is, before 1970 too.

**The waker waits for no entity**, since a transaction may hold one for long. It owes the entity whose timer is due a
step, and then tries the owner and the lock. Where either is taken it goes on, and the entity counts for nothing in the
round's share, or many held entities would have the waker spin. The next step that takes the owner fires that timer
before its own event, and after the ends of operations that it steps, unless the process closes. A joined step reads no
such fact, and leaves the timer to the step after its transaction. A step that lets the owner go with something still
owed tells the waker. An entity that another process or a `reindex` holds is tried again after `retry`.

**The storage has an index for every statement**: a round reads the timers due and the next, and a
sweep the replies past their time and those to operations under way. A step or a fire that fails in the database is
taken again after `retry`, behind every other step owed, and one that dies is passed over. The waker sleeps until the
earliest time stored, an hour at most, since a sleep counts no time while the host is suspended, and for a signal alone
where none is stored. It then reads the clock and the due timers again, so a clock set back fires nothing early. It
takes its mark before the round, so a timer armed while it reads wakes it. The keys' table refuses a time that is no
integer of milliseconds within 2^53, so no row written by hand stops it.

### What a span adds to a step

**A span adds places where a fiber may yield, and none between a check and the act it guards.** The span of a call opens
before the step takes the owner, or its turn at the door, and ends once the step has let it go. The span of a step owed
opens once the owner is had, since one that found it taken would tell nothing, and ends once the process has acted on
the commit. So each adds a yield in the first of [the moments](#who-may-act-and-when), before the lock, and one after
the act. No span opens or ends from the commit to the act on it, nor within `change`, and the attributes of a step are
written after the act. So nothing that a tracer does, not even its death, divides the commit from the act.

- **The runtime forks from a context with no span**, though the deploy may have one. Else each span of its own work, and
  each line that Effect puts on the span of the fiber, would go to that of the deploy.
- **The span of a run opens before the process is asked whether it still holds the run.** That question and the call of
  the runner stay one synchronous step within it. So a run dropped before it began has a span, which ends interrupted.
- **A link holds the ids of a span, and never the span.** A span of Effect holds its parent and its links, so a chain of
  runs would keep in memory every span before the last: 93 MB after 100,000 runs, and 0.1 MB by the ids. The ids are read
  before the transaction, since the act on the commit is synchronous.
- **Nothing links a step whose tracing is off.** Effect gives such a span the id `noop`, which no exporter may write in a
  link, and a caller's tracing may be off where the deploy's is on.
- **A step owed that finds its entity held in the database gives one failed span**, whether a `reindex` or another process
  holds it. The waker tries again after each `retry`, and a session that hangs would else give 20 failed traces a second.
  So each later try first asks for the lock alone, in a transaction with no span, and takes the step once it is free. One
  that another transaction takes in between gives a second.
- **The metrics are written within the act**, by the hook that tells the host what a committed step gave, so that a step
  that rolls back counts nothing. The gauge is raised and lowered by the fiber of the run, and never set, since two
  runtimes of one process may run programs of one name.

**What it costs.** On 2026-12-31 a prototype took 0.13 ms for a step on SQLite in memory, with the spans and without
them, where no tracer was given. One span alone took under 1 µs. Effect's client opens eight spans in such a step
already. With a tracer that made each span ready for its export, a step took 0.15 ms and not 0.13.

### Who may act, and when

The table crosses eight actors with seven moments: three of a step another fiber began, three states of the process, and
a transaction left open.

- **Before the lock**: the step has checked its call, and holds nothing of the entity in the database. It waits for
  the entity's owner, or holds it.
- **In the transaction**: from the lock to the commit. The step gives the machine the facts of the process, and
  changes none.
- **After the commit**: the step is stored, and the process has not acted on it yet. The process does not hold its
  runs, still holds the ends it stepped, and has told no waker, sender or reading. The entity's next step waits.
- **In a wait**: a reading waits for a step, a sender for a resumption, or `settled` for the process.
- **In the drain**: the closing has stopped the timers and the sweeps, starts no operation, refuses a deploy, and waits.
- **Once closed**: the scope has closed. A deploy and a step are refused, and a fork runs nothing.
- **Beside an open transaction**: a `runtime.transaction` holds the lock of an entity, for as long as its caller likes.

Each cell names the files of the tests that reach it, each marked by a comment, as `// Who may act: the waker, in a
wait.`, with `at a step` for the first three moments. A crossing is a test of `runtime.interruption.test.ts`, on
SQLite, whose step yields after each of its own steps, by itself and within a transaction. The test "a crossing reaches
a step before its lock, in its transaction, and after its commit before the process acts" is what the crossings rest
on. `runtime` is `runtime.test.ts`, and any other name `runtime.<name>.test.ts`. "No entry" is a cell where the actor
cannot act: the closing stops the waker and the sweep first, the operations last, and a scope closes once. A crossing
orders two fibers on one connection, and `runtime.pool.test.ts` and `runtime.transaction.pool.test.ts` overlap two on a
pool.

|                          | Before the lock | In the transaction | After the commit | In a wait                | In the drain       | Once closed      | Beside an open transaction |
| ------------------------ | --------------- | ------------------ | ---------------- | ------------------------ | ------------------ | ---------------- | -------------------------- |
| A caller                 | crossings       | crossings          | crossings        | `read`, `talk`           | `launch`           | `read`, `launch` | `transaction.pool`         |
| An operation's fiber     | crossings       | crossings          | crossings        | `read`, `runtime`        | `launch`           | no entry         | `transaction.pool`         |
| The waker                | crossings       | crossings          | crossings        | `read`, `runtime`        | no entry           | no entry         | `transaction.pool`         |
| The sweep                | crossings       | crossings          | crossings        | `talk`                   | no entry           | no entry         | `transaction.pool`         |
| A deploy                 | crossings       | crossings          | crossings        | `talk`                   | `launch`           | `launch`         | `transaction.pool`         |
| The closing of the scope | crossings       | crossings          | crossings        | `read`, `talk`, `launch` | `launch`           | no entry         | `transaction`, `transaction.pool` |
| A newer launch           | crossings       | crossings          | crossings        | `read`, `talk`, `launch` | `launch`           | `launch`         | `transaction.pool`         |
| A transaction            | crossings       | crossings          | crossings        | `transaction`            | `transaction.pool` | `transaction`    | `transaction.pool`         |

### How the machine and the runtime are tested

The machine's properties ([`src/machine.test.ts`](../src/machine.test.ts)) check that what an event writes takes the
rows before it to the rows after it, and the storage's tests that it writes them. The histories of
[`src/machine.test_histories.ts`](../src/machine.test_histories.ts) play one entity on the machine. The worlds of
[`src/runtime.test_worlds.ts`](../src/runtime.test_worlds.ts) hold three entities of two programs that talk. They play
every call of a handle and of the runtime, on a client that may hear of a commit late. The runtime over SQLite, the
runtime over PostgreSQL and a rehearsal must show a caller and a runner the same after each act, until one whose effects
follow no order, as acts forked at once, or a commit given as failed. The promises are checked after every act.
