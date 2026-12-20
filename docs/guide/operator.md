# The operator's calls

This page is for whoever runs a program in production: what a defect does, what to do with an entity a defect
suspended, how a process stops for a deploy, and the calls that keep the database from growing. Its code is the test `a ride the first version
suspends is inspected, and resumed by the fix` of [`examples/rental/runtime.test.ts`](../../examples/rental/runtime.test.ts),
which `bun test` runs. Read the guide's
[first page](README.md) before it: this page uses its words for a step, an operation and a delivery. The words in
bold are defined in [`glossary.md`](../glossary.md), and [`design.md`](../design.md#defects) is the specification
behind each rule.

## Contents

- [A defect on a caller's message fails its request](#a-defect-on-a-callers-message-fails-its-request)
- [A defect on the entity's own work suspends it](#a-defect-on-the-entitys-own-work-suspends-it)
- [What a caller is told](#what-a-caller-is-told)
- [Finding the suspended entities](#finding-the-suspended-entities)
- [Reading one before deciding](#reading-one-before-deciding)
- [Checking a fix before its deploy](#checking-a-fix-before-its-deploy)
- [Resuming with a fix](#resuming-with-a-fix)
- [What a resume answers](#what-a-resume-answers)
- [Stopping a process for a deploy](#stopping-a-process-for-a-deploy)
- [The calls that keep the database small](#the-calls-that-keep-the-database-small)
- [The rules, in one list](#the-rules-in-one-list)

## A defect on a caller's message fails its request

A defect is what the program does: what one of its functions or schemas throws, or a rule of the design it breaks,
such as an operation dropped while it runs. What the runtime itself throws, such as a write that fails, is no defect.
It crashes the entity alone, and the next call loads the entity again from what is stored.

**A defect on a caller's message fails that request alone.** The first page warns that a ride whose end drops its
email is a defect. That defect is on the customer's end, a caller's message. Nothing of the message is stored, and
the entity is not suspended. Its timers stay armed, its operations run on, and its next message is handled as
usual. The caller's `send` dies with the defect, so the boundary meets it as a defect of `send`. The boundary
answers its client as it answers any defect, as `500` over HTTP. A retry sent after a fix is deployed is applied by
the fix.

A message another entity's operation sends is a caller's message too. Its `send` dies with the defect, and the run of
the operation dies of it, unless its runner catches it. A run that dies suspends the entity that sent the message,
not the receiver.

## A defect on the entity's own work suspends it

A first version of the ride thinks the start email is sent while the ride runs:

```ts
// The ride as one would write it at first: a start email is thought sent while the ride runs, so its completion after
// the ride's end is a defect, and suspends the ride.
const hasty: typeof ride = {
  ...ride,
  update: (message, meta) => (state) =>
    message._tag === 'StartEmailed' && state._tag !== 'Riding'
      ? defect('a start email was sent after the ride')
      : ride.update(message, meta)(state),
}
```

The pieces of a program, as values, are the ones the runtime calls, not those of the declaration. A program's
`update` is `(message, meta) => (state) =>`, a parent's with its children's messages wrapped in `message`. The
library gives the declaration's third argument, `children`, so a variant that changes a parent's `update` wraps
this one.

A customer ends a ride while its email is under way, the bike docks it, and the mail server answers after. The step
that handles the email's completion dies. No caller waits for that message, so no request can fail in its place.
An entity that received the message again would die again, for ever. So **a defect on the entity's own work
suspends the entity**:

- its state stays as it was before the message, and the message stays unhandled, first in the mailbox;
- its timers are disarmed, and nothing else is handled until an operator resumes it;
- its operations under way run to their end. Each completion is recorded behind the message the entity died on,
  and is handled once the entity is resumed.

So a charge under way when an unrelated message dies is neither run again nor left unknown. The entity's own work is
an internal message, an operation's completion or a timer's firing, that `update` dies on. An operation whose runner
dies suspends the entity too, and so does a new version of the program that dies on the stored state when it
activates the entity.

## What a caller is told

```ts
// A request with a stored reply is answered by it, and a new one has no reply yet.
expect(yield* rides.send(id, end, { requestId: 'end-1', sender: ann, keep: 'forever' })).toEqual({ _tag: 'Accepted' })
const cancel = { _tag: 'CancelRequested' } as const
expect(yield* rides.send(id, cancel, { requestId: 'cancel-1', sender: ann, keep: 'forever' })).toEqual({ _tag: 'Suspended' })
```

**`Suspended` says only that the request has no reply yet.** Every message that arrives while the entity is
suspended is answered `Suspended`, and is not queued. Nothing of it is stored. A request that has a stored reply is
still answered by that reply, as the customer's end is here. The caller retries later under the same request id, and
once the entity is resumed the message is applied once, whichever retry finds it. A boundary answers `Suspended` with
a status its clients do not retry at once, since the entity waits for a person.

## Finding the suspended entities

```ts
const [suspension] = yield* rides.suspended
expect(suspension).toMatchObject({ id, on: { _tag: 'Message' } })
expect(suspension?.cause).toContain('a start email was sent after the ride')
```

`suspended` lists the program's suspended entities, the longest suspended first. Each gives what it died `on`: an
internal message, an operation with its key and incarnation, or its activation. It gives the cause, as rendered when
the entity suspended, and `since` when. Its `waiting` lists the operations of other entities whose `send` waits for
the resumption. It reads what is stored, so it lists an entity this process does not hold too.

**Nobody is told on a clock.** A sender waits as long as it takes. A deployment that wants an alarm reads
`suspended` at an interval of its own, and alerts on what it finds.

## Reading one before deciding

```ts
const inspected = yield* rides.inspect(id)
expect(inspected?.state).toMatchObject({ _tag: 'Ended', email: 'Sending' })
expect(inspected?.mailbox).toMatchObject([{ _tag: 'Internal', message: { _tag: 'StartEmailed' } }])
```

`inspect(id)` gives what is stored of one entity: its state, its mailbox with the next message first, the work
the state holds with the oldest first, and its suspension as `suspended` lists it. The mailbox holds internal
messages alone, since a caller's message is never queued. Here the ride has `Ended` with its email still
`Sending`, and the email's completion is next. `inspect` activates nothing,
so it reads an entity of any process, and an entity that is not suspended too. It reads from one snapshot, through
the migrations, so a step that commits meanwhile is read whole or not at all. Inside a transaction the operator left
open, `inspect` reads at the transaction's level. On PostgreSQL at `READ COMMITTED` each of its statements reads a snapshot
of its own, so an operator who needs one snapshot begins the transaction at `REPEATABLE READ`.

## Checking a fix before its deploy

```ts
expect(yield* check(ride, { limit: 10 })).toEqual({
  active: { checked: 0, failing: 0, failed: [] },
  suspended: { checked: 1, failing: 0, failed: [] },
})
```

**A new program is checked against the stored entities before it is deployed.** `check(program, { limit })`, from
the main entry, reads every stored entity of the program as an activation of the deploy would, and steps that
activation in memory. It launches, holds and writes nothing, so it runs while the old version still holds the
database. Here the fix is checked against the stored rides, and the suspended ride passes.

It gives the entities that are not suspended and the suspended ones apart. For each kind it gives how many it
`checked`, how many are `failing`, and the first `limit` of them in `failed`, each with its `id`, where it fails
and the `cause`. A failure `on: 'Load'` is a migration or a schema that does not read a stored row, so every call
that loads the entity would die. A failure `on: 'Activation'` is a program that dies on the stored state, or that
changes an operation under way, so the deploy would suspend the entity. A suspended entity is checked as a `resume`
by the new program would activate it. The message it died on is not handled, so a fix that dies on that message
still passes the check. The check is a reading of a moment: an operation under way at the check may have ended by
the deploy.

## Resuming with a fix

The cause names the rule the program broke, so the fix is the ride that takes the email's completion in every state
that carries the email. **A fix is a deploy**, by a new process on the same database, and the entity stays
suspended through it. The test stands for
the two processes by two runtimes, each launched in a scope of its own, one after the other, on one client of
SQLite that outlives both. A test whose client does not outlive the first runtime uses a file, since a database in
memory goes with its client:

```ts
const runtime = yield* launch()
const bikes = yield* runtime.deploy(bike)
const rides = yield* Effect.provide(runtime.deploy(ride), mailer)
expect((yield* rides.suspended).map((suspension) => suspension.id)).toEqual([id])
expect(yield* rides.resume(id)).toEqual({ _tag: 'Resumed' })
yield* runtime.settled
// The fix handles the email's completion, and the ride records that its email was sent.
expect(yield* rides.inspect(id)).toMatchObject({ state: { _tag: 'Ended', email: 'Sent' }, suspension: null })
expect((yield* bikes.read('bike-7'))?.projection).toMatchObject({ status: 'Docked', rides: 1 })
// The customer's retry is answered from the stored reply, and ends nothing twice.
expect(yield* rides.send(id, end, { requestId: 'end-1', sender: ann, keep: 'forever' })).toEqual({ _tag: 'Accepted' })
```

**`resume(id)` after the deploy of a fix is the one act of an operator.** It activates the entity as after a crash,
with the program deployed, and the message the entity died on is handled next. The fixed ride takes the email's
completion, and records `Sent`. An operation still running at the resumption is kept, and one that died meanwhile
runs again as its delivery says.

A resume with no fix deployed handles the message with the same program, which dies on it again. The activation
itself succeeds, so `resume` answers `Resumed`, and the entity suspends again once its message is handled, after
the call: a test waits with `runtime.settled` and reads `suspended`. It is right only where the cause was outside
the program, such as a service an operation called that was down and is up again.

No call drops the message an entity died on. The state before an internal message still holds its work. So an
operation's completion dropped would run the operation again under another idempotency key, and a timer's firing
dropped would fire again at once. Only a program that handles the message gets the entity past it. The same holds
for an entity that died in an operation, or on its activation.

## What a resume answers

Each answer says what the operator's own call did, even when two operators act on one entity at once:

| Answer | What happened |
| --- | --- |
| `Resumed` | The entity was activated again, and its message is handled next. |
| `StillSuspended` | The program deployed dies on the stored state too, with the new `cause`. |
| `NotSuspended` | The entity is not suspended. |
| `NotFound` | There is no such entity. |

## Stopping a process for a deploy

A process that stops is a crash to the operations it runs: the next process runs each again, and gives `unknown` to
one that acts at most once, since it cannot tell whether the operation acted. A deploy would so leave every email
under way as not known. **A planned stop** avoids it. It is an option of `launch`: with `drain: { millis: 10_000 }`,
the closing of the scope the runtime was launched in waits up to ten seconds for the at-most-once operations under
way, and for those their completions start. The timers and the sweep stop first, and fire again in the next process.
An operation that may run again is not waited for. Whatever still runs after the wait stops as in a crash.

The runtime serves calls while it waits, and an at-most-once operation that a call starts after the wait is cut as in
a crash. So the boundary closes before the runtime, as it does where its layer is built over the runtime's. A
process stopped by a signal drains too, since `runMain` of Effect interrupts the program and closes its scopes. Give
`millis` less than the time the platform waits before it kills the process.

## The calls that keep the database small

The runtime sweeps each program at an interval, every five minutes by default: it runs `expire`. An operator runs
these calls too, each from the handle of one program:

| Call | What it does | Where it is explained |
| --- | --- | --- |
| `expire` | Deletes the callers' replies past the `keep` their boundary gave. A reply sent with `keep: 'forever'` is kept for ever. | [The first page](README.md) |
| `reindex` | Writes the read model again, after a deploy that added or changed an index. | [Schemas that change](schemas.md#how-a-stored-row-is-read) |

A step that stores a reply deletes its own entity's replies past their time, so `expire` frees the rows of the
entities that answer no message. The sweep is an option of `launch`. `sweep: { millis: 60_000 }` sweeps every
minute, and `sweep: 'none'` runs no sweep. A sweep that fails logs a warning, and the next one runs at the next
interval. A sweep frees rows in the database, and SQLite gives no room back to the volume, so the file stops
growing and does not shrink.

## The rules, in one list

1. **A defect on a caller's message fails that request alone.** The caller's `send` dies with the defect, nothing of
   the message is stored, and the entity is not suspended.
2. **A defect on the entity's own work suspends the entity**, with its state and message as they were. Its
   operations run to their end, and nothing else is handled.
3. **`Suspended` says only that the request has no reply yet**, and the caller retries under the same request id.
4. **Nobody is told on a clock.** A deployment that wants an alarm reads `suspended`.
5. **An operator reads `inspect` before deciding**, and it activates nothing.
6. **A new program is checked before its deploy**, and the check writes nothing.
7. **A fix is a deploy, and a resume follows it.** No call drops the message an entity died on.
8. **The runtime sweeps.** The sweep runs `expire` at an interval.
9. **A deploy stops the old process with a drain**, so that no at-most-once operation under way is left not known.
