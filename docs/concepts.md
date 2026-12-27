# Concepts at a glance

This page shows on one screen the pieces of a program, what each call answers, and the life of an entity. It is a
map, not a rule book. Each line links the section of [`design.md`](design.md) that says the rule in full, and the
words in bold are defined in [`glossary.md`](glossary.md). [The guide](guide/README.md) writes a program from a
requirement with these pieces.

## The pieces of a program

A program is declared in one call, `program(schemas)(pieces)`. The schemas come first, and give every type the
pieces are written in.

| Piece        | Its form                                                    | What it gives                                                                  |
| ------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `name`       | a string                                                    | what the runtime stores the entities under                                     |
| `keys`       | `['expiry', key('charge', Schema.String)]`                  | every key the work under way is held under                                     |
| `init`       | `(flags, { from, at }) => state` or a rejection             | the first **state**, from the **flags**, who asked and when                    |
| `update`     | `(message, { from, at }) => (state) => next state`          | the next state, `reject`, `rejectWith(reason)` or `defect(text)`               |
| `work`       | `(state) => ({ key: piece of work })`, or `noWork`          | the **operations** and **timers** each state holds, by **key**                 |
| `operations` | `{ Tag: operation(run) }`                                   | the **runner** of each kind of operation, with its **delivery**                |
| `project`    | `(state) => projection`                                     | the **projection** callers read, as JSON                                       |
| `indexes`    | `{ name: index.number((projection) => value) }`             | what a query across entities filters and orders by                             |
| `migrations` | a list, each a record of pure functions on JSON, by kind     | how this version reads what the versions before it stored                      |

A program leaves out what it does not have: `keys`, `work` and `operations` for a program with no work, `update`
for one with no message. [A program](design.md#a-program) says what each piece left out is.

## The work a state holds

| Piece of work                          | What it does                                                                     | What a crash does to it                          |
| -------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------ |
| `timer(at, message)`                   | delivers `message` once `at` has passed                                          | it is armed again from the stored state          |
| `operation(run)`                       | runs `run(operation, { id, idempotencyKey })`, which passes the **idempotency key** to its service | it runs again, with the same idempotency key |
| `operation.digest(run)`                | as above, with the key's SHA-256, for a service that caps a key's length         | it runs again, with the same digest              |
| `operation.atLeastOnce(run)`           | runs `run(operation, { id })`, as a request to another entity                    | it runs again                                    |
| `operation.atMostOnce(run, unknown)`   | runs `run(operation, { id })`, as an email a second copy of is worse than none    | it is not run again, and `unknown` is delivered  |
| `operation.droppable(run)`             | runs a computation or a read, which a state may drop or change while it runs     | it runs again                                    |

The `id` a runner is given is its entity's. Each run of work under a key has an **incarnation**. The runtime drops an
answer whose incarnation is no longer the current one, so a late answer of a first attempt never reaches the second.
[Work](design.md#work) says the rules.

## What each call answers

| Call        | Answers                                                   | Means                                                                                      |
| ----------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `create`    | `Created`                                                 | the entity exists; a retry of the same request is answered `Created` again                 |
|             | `AlreadyExists`                                           | another request created an entity with that id                                             |
|             | `Rejected`, with a reason or `null`                       | `init` rejected the creation, and nothing is stored                                        |
| `send`      | `Accepted`                                                | the message is applied, once, whichever retry finds the stored reply                       |
|             | `Rejected`, with a reason or `null`                       | `update` rejected the message, and the state did not change                                |
|             | `NotFound`                                                | no entity has that id, and nothing is created                                              |
|             | `Suspended`                                               | the entity is suspended, and the request has no reply yet: retry under the same request id |
| `read`      | the projection with its `step`, or `null`                 | the projection that stands, written by the last step that changed it, or by `reindex`     |
| `readAfter` | the projection with its `step`                            | the same, once a step is past the one the caller read                                      |
| `resume`    | `Resumed`, `StillSuspended`, `NotSuspended` or `NotFound` | what the operator's own resumption did                                                     |

A reply carries no data. A caller learns what a message did by reading the projection after it. A request under a
request id that has a stored reply is given that reply, whatever it carries. A `create` or a `send` whose flags or
message the program dies on dies with that **defect**, and stores nothing.
Any call may also fail with `Unavailable`, the one error in the types of a handle: the call failed for a reason that
passes, in the database or since a newer process holds it, and the caller calls again, a `create` or a `send` under
the same request id.
Within a `runtime.transaction`, a `create` and a `send` commit with the rows the caller writes beside them, or none of it
is stored ([Rows and entities](design.md#rows-and-entities-in-one-transaction)).
[Messages](design.md#messages), [Defects](design.md#defects) and [Databases](design.md#databases) say the rules.

## Who calls what

`deploy(program, { keep })` gives a **handle** to one program's entities. A caller and an
operator call it, and two others read a table by SQL:

- **A caller**, through the **boundary**: `create`, `send`, `read`, `readAfter` and `query` ([Reading](design.md#reading)).
- **The application's own SQL**, which reads the table `effecttea_projections`, for a count, a join or a search
  ([Reading](design.md#reading)). It calls nothing of the handle.
- **A reader of the outbox**, which reads the table `effecttea_outbox` with its own SQL and calls nothing of the
  handle ([Publishing what happened](design.md#publishing-what-happened)).
- **An operator**: `suspended`, `inspect`, `resume`, `reindex` and `sweep`
  ([the operator's calls](guide/operator.md)). An operator also calls `check`, a function of the main entry and no
  call of the handle, before a deploy.

Most tests of a program call none of them. They call `rehearse`, which runs the program with no database to set up and
no clock ([Testing](design.md#testing)). A test that runs a program on the runtime, or that tries a boundary, makes the
calls that a caller makes.

## The life of an entity

```mermaid
stateDiagram-v2
  [*] --> Stored: create
  Stored --> Stored: a step
  Stored --> Suspended: a defect in its own work
  Suspended --> Stored: resume
```

- **Created.** `create` runs `init` on the flags. An entity whose creation `init` rejects is never stored.
- **Stored.** The entity's state is held in no memory between two events. Each event, a caller's message, an
  operation's completion or a timer's firing, is one **step**: one transaction that locks the entity, reads it, steps
  it, and stores the next state with its reply. A caller's message may be a part of the caller's own transaction. Then
  the runtime starts the work of each new key, and ends the work of each key that left the state. A stored timer fires
  once its time comes, and nothing is replayed. No call deletes an entity.
- **Suspended.** A **defect** in the entity's own work stopped the entity: on an operation's completion or a timer's
  firing, in an operation, or at its activation. Its state stays as it was before the message, and the message stays
  first in its mailbox. Its timers are disarmed, and its operations under way run to their end. A new message is
  answered `Suspended` until an operator resumes the entity, once a fix is deployed. A request that has a stored reply
  is given it, and `read` gives the projection. A suspended entity stays suspended across a restart. A defect on a
  caller's message suspends nothing: it fails that request alone.

[Execution](design.md#execution) says how a step runs, and
[what survives a crash](design.md#what-survives-a-crash) says what holds at each point where the process may die.
