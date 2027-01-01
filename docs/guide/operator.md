# The operator's calls

This page is for whoever runs a program in production: what a defect does, what to do with an entity a defect
suspended, how a process stops for a deploy, the calls that keep the database from growing, and who makes the tables.
Its code is the tests of [`examples/rental/runtime.test.ts`](../../examples/rental/runtime.test.ts) and of
[`examples/rental/tables.test.ts`](../../examples/rental/tables.test.ts), which `bun test` runs, and the server of
[`examples/parcel`](../../examples/parcel). Most of it is the
test `a ride the first version suspends is inspected, and resumed by the fix`. Read the guide's
[first page](README.md) before it: this page uses its words for a step, an operation and a delivery. The words in
bold are defined in [`glossary.md`](../glossary.md), and [`design.md`](../design.md#defects) is the specification
behind each rule.

## Contents

- [A defect on a caller's message fails its request](#a-defect-on-a-callers-message-fails-its-request)
- [A defect on the entity's own work suspends it](#a-defect-on-the-entitys-own-work-suspends-it)
- [What a caller is told](#what-a-caller-is-told)
- [How a script reaches the entities](#how-a-script-reaches-the-entities)
- [Finding the suspended entities](#finding-the-suspended-entities)
- [What a suspension holds up](#what-a-suspension-holds-up)
- [What the runtime records](#what-the-runtime-records)
- [Reading one before deciding](#reading-one-before-deciding)
- [Checking a fix before its deploy](#checking-a-fix-before-its-deploy)
- [Resuming with a fix](#resuming-with-a-fix)
- [What a resume answers](#what-a-resume-answers)
- [Stopping a process for a deploy](#stopping-a-process-for-a-deploy)
- [The calls that keep the database small](#the-calls-that-keep-the-database-small)
- [After a move of SQLite](#after-a-move-of-sqlite)
- [How often a wait is tried again](#how-often-a-wait-is-tried-again)
- [Tables made by their owner](#tables-made-by-their-owner)
- [A new release of the library](#a-new-release-of-the-library)
- [The schema that holds the tables](#the-schema-that-holds-the-tables)
- [A session that hangs](#a-session-that-hangs)
- [Putting a copy of the database back](#putting-a-copy-of-the-database-back)
- [The rules, in one list](#the-rules-in-one-list)

## A defect on a caller's message fails its request

A defect is what the program does: what one of its functions or schemas throws, or a rule of the design it breaks,
such as an email dropped while it is sent. A write that fails in the database is no defect of the program. Its event
rolls back, and the caller's call fails with `Unavailable` where the failure passes, as
[The boundary](README.md#the-boundary) says.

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

A program's `update`, as a value, is the declaration's, `(message, meta) => (state) =>`, so a variant wraps it.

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
expect(yield* rides.send(id, end, { requestId: 'end-1', sender: ann })).toEqual({ _tag: 'Accepted' })
const cancel = { _tag: 'CancelRequested' } as const
expect(yield* rides.send(id, cancel, { requestId: 'cancel-1', sender: ann })).toEqual({ _tag: 'Suspended' })
```

**`Suspended` says only that the request has no reply yet.** Every message that arrives while the entity is
suspended is answered `Suspended`, and is not queued. Nothing of it is stored. A request that has a stored reply is
still answered by that reply, as the customer's end is here. The caller retries later under the same request id, and
once the entity is resumed the message is applied once, whichever retry finds it. A boundary gives `Suspended` as an
answer, and not as a failure its clients retry at once, since the entity waits for a person.

## How a script reaches the entities

The operator's calls are calls of a handle, and a handle is what `deploy` gives. **An operator's script asks the
server, and launches no runtime of its own.** A database has one runtime, the newest launch's, so the launch of a
script would stop the server: the server's next call that writes would fail with `Unavailable`, and its operations
would stop as in a crash. So the server's boundary answers the operator too, on routes that only the operator's key
opens, and the script is their client. The script of [`examples/parcel`](../../examples/parcel/operator.ts) lists the
parcels that are suspended so:

```ts
const stuck = Command.make('stuck', {}, () =>
  Effect.gen(function*() {
    const parcels = yield* (yield* server).stuck()
    if (parcels.length === 0) yield* Console.log('No parcel is stuck.')
    for (const { id, since, cause } of parcels) yield* Console.log(`${id}, since ${since}\n${cause}\n`)
  })).pipe(Command.withDescription('List the parcels stopped by a defect of the program, with the reason of each'))
```

Here `server` is a client of the boundary's `HttpApi`, and the route `stuck` answers with the handle's `suspended`.
`check` is the exception. It is no call of a handle, and [reads the database by
itself](#checking-a-fix-before-its-deploy).

A boundary that serves callers alone takes a part of the handle, as
`Pick<Handle<TypesOf<typeof hold>>, 'read' | 'readAfter' | 'send'>` in
[`examples/seat`](../../examples/seat/boundary.ts). The compiler then refuses it the operator's calls.

## Finding the suspended entities

```ts
const [suspension] = yield* rides.suspended
expect(suspension).toMatchObject({ id, on: { _tag: 'Message' } })
expect(suspension?.cause).toContain('a start email was sent after the ride')
```

`suspended` lists the program's suspended entities, the longest suspended first. Each gives what it died `on`: an
internal message, an operation with its key and incarnation, or its activation. It gives `since` when, and
the cause: the name and the message of what was thrown. So an error that a runner may die of needs a message that says what
failed. Its `waiting` is the subject of the next section. It reads what is stored, so it lists an entity this process does not hold too.

**Nobody is told on a clock.** A sender waits as long as it takes. As an entity is suspended the runtime raises a counter
and logs an error, which reads `Parcel 'p-1' is suspended` with the cause. It says nothing after that. So a deployment
that wants an alarm that lasts reads `suspended` as the deploy returns and then at an interval, as [What the runtime
records](#what-the-runtime-records) shows.

## What a suspension holds up

An entity that sends to a suspended one is not suspended itself. Its operation waits for a reply, and the entity
stays in the state that holds the operation. A ride whose bike is suspended stays `Unlocking`, and nothing on the ride
says why. The test shows it with a version of the bike whose `work` dies:

```ts
// A version of the bike whose `work` dies on every state, so a bike stored before it is suspended as it is activated.
const careless: typeof bike = { ...bike, work: () => defect('a bike has no such work') }
```

A bike holds no operation, so the deploy of this version suspends no bike. Each is suspended when a ride first asks to
unlock it, and is listed from then on. `check` finds them all before the deploy. The bike's suspension says what it
holds up, in `waiting`:

```ts
const [held] = yield* Effect.repeat(bikes.suspended, { until: (listed) => listed.length > 0 })
expect(held).toMatchObject({ id: 'bike-7', on: { _tag: 'Activation' } })
// The ride is not suspended: its unlock waits for the bike, under the name it sent its request with.
expect(held?.waiting).toMatchObject([{ entity: { name: 'Ride', id: 'ride-1' }, key: { name: 'unlock' }, name: 'unlock' }])
```

**`waiting` lists the operations of other entities that a suspension holds up.** Each gives the `entity` that sent,
the `key` and the `incarnation` of its operation, and the `name` the operation gave `send`. An operator reads it for
two things. The suspension that holds up the most entities is the one to fix first. The entities it lists are the ones
whose customers wait, here Ann, whose bike does not unlock. A caller's `send` is not listed, since a caller is
answered `Suspended` and does not wait.

An operation is listed until its entity lets it go or the suspended entity is resumed, whichever comes first. So one may
be listed that waits no more. It gave up its send, as by `Effect.timeout`, or a crash ran it again and it sent to
another entity. It may also have died of the time that ran out. Its own entity is then suspended too, and needs a
resumption of its own.

Once the bike is resumed, the ride's request is answered, and the ride goes on with no act of the operator on it.

## What the runtime records

The runtime records traces and metrics by Effect's own `Tracer` and `Metric`, and writes to Effect's log. **Nothing leaves
the process until the application adds the layers that export them.** The same layers export what the application records
itself. The parcel's server exports all three over OTLP, the protocol of OpenTelemetry:

```ts
export const TelemetryLive = Otlp.layerFromConfig({
  // Each process counts from 0, so its metrics are told apart from those of the process before it.
  resource: { serviceName: 'parcels', attributes: { 'service.instance.id': randomUUID() } },
}).pipe(Layer.provide([OtlpSerialization.layerJson, FetchHttpClient.layer]))
```

`FetchHttpClient` is imported from `effect/http`, and `Otlp` and `OtlpSerialization` from `effect/observability`. Effect
declares both modules unstable, so a minor of Effect may change them. `layerFromConfig` reads the variables of
OpenTelemetry. **It exports nothing where they are not set**, and says nothing of it:

```sh
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
export OTEL_TRACES_EXPORTER=otlp OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
```

**The layer goes under everything else: the runtime, and the boundary too.** The runtime records its own work by what its
deploy was given, and a call by what its caller was given. So a boundary beside the layer loses the spans of its calls, with
no error. In the parcel's server `DeployedLive`, of [`runtime.ts`](../../examples/parcel/runtime.ts), launches the runtime
and deploys, and what stands before the `pipe` is the boundary:

```ts
).pipe(
  Layer.provide(DeployedLive),
  Layer.provide([StandIns, DatabaseLive]),
  // Under the runtime, whose own work it records, and closed last, so that it exports what the others end by.
  Layer.provide(TelemetryLive),
)
```

### Following an entity in the traces

Each span is named after the program and what was done, here for the program `Parcel`:

| Span | What it covers |
| --- | --- |
| `Parcel.create`, `Parcel.send`, `Parcel.resume` | a call, under the span of the request that made it |
| `Parcel.run.BuyLabel` | a run of the operation `BuyLabel`, with what its runner does |
| `Parcel.end` | the step that takes what the run ended with, under the span of the run |
| `Parcel.fire` | a step for a timer that came due |
| `Parcel.owed` | a step that the runtime owes the entity, as after a deploy or after a `runtime.transaction` |

A run may last longer than the request that started it. So **a run is a trace of its own, which has a link to the step
that started it**. To see what started a run, open the trace of `Parcel.run.BuyLabel` and follow its link back. It leads to
the request where a call started the run, to a `Parcel.end` where the end of an earlier run did, and to a `Parcel.fire`
where a timer did. It leads to a `Parcel.owed` where a new process ran the operation again, and the trace of the first
run is then found by no link. **To follow a parcel whole, search for every span whose
`effecttea.id` is the parcel's id.** A span also tells the answer of a call in
`effecttea.answer`, the timer that a step fired in `effecttea.fired`, and that a step suspended its entity in
`effecttea.suspended`. A step takes along the end of a run that waits for the entity, so a `Parcel.send` may be the span
that suspended the parcel. The spans show ids, and the parameters of keys. They show no state, no message and no request
id. [`design.md`](../design.md#what-the-runtime-records) lists every attribute.

### An alarm for each metric

| Metric | What it holds | What the operator does |
| --- | --- | --- |
| `effecttea.suspensions` | how many steps suspended an entity, by program, and by what they died on | reads `suspended`, and deploys a fix |
| `effecttea.timer.lateness` | how many seconds after its time each timer fired, by program | looks for what holds the entities, or for more timers due at once than the process fires |
| `effecttea.operations.running` | how many runs are under way, by program and operation | looks for a service that does not answer, or for a suspended entity that the runs wait for |

**The counter tells of new suspensions, and not of those that stand.** Each process counts from 0, and exports the
counter from its first suspension on. A process
that starts beside forty parcels suspended yesterday counts none of them, and an alarm on the counter alone would fall
silent at each deploy. So the parcel's server counts what `suspended` lists, once the deploy has returned and then every
minute, in a gauge of its own:

```ts
const stuck = Metric.gauge('stuck', { description: 'The entities that a defect holds until an operator resumes them' })

/** Counts the suspended entities of each program, once the programs are deployed and then every minute. */
export const StuckLive = Layer.effectDiscard(Effect.gen(function*() {
  const { parcels, depots } = yield* Deployed
  const counted = Effect.gen(function*() {
    yield* Metric.update(Metric.withAttributes(stuck, { program: 'Parcel' }), (yield* parcels.suspended).length)
    yield* Metric.update(Metric.withAttributes(stuck, { program: 'Depot' }), (yield* depots.suspended).length)
  })
  yield* counted.pipe(
    Effect.catchCause((cause) => Effect.logWarning('the stuck entities were not counted, and will be', cause)),
    // A trace of each count would tell nothing.
    Effect.withTracerEnabled(false),
    Effect.repeat(Schedule.spaced('1 minute')),
    Effect.forkScoped,
  )
}))
```

Here `Deployed` is the service that holds the handles that `deploy` gave. The alarms of the parcels are rules of
Prometheus, in [`examples/parcel/alarms.yaml`](../../examples/parcel/alarms.yaml). Prometheus writes the dots of a name
as underscores, and adds `_total` to a counter and `_seconds` to the lateness:

```yaml
# Lasts until an operator has resumed the last one, also while a deploy puts one process in the place of another.
- alert: Stuck
  expr: max by (job, program) (stuck) > 0
  keep_firing_for: 5m
# Nobody counts: the server is down, or exports nothing.
- alert: Unwatched
  expr: absent(stuck)
  for: 5m
# Fires for five minutes after each suspension. A process that has just started is compared with 0.
- alert: Suspended
  expr: effecttea_suspensions_total > (effecttea_suspensions_total offset 5m or effecttea_suspensions_total * 0)
# Fires for ten minutes after each timer that fired more than a minute late, compared with 0 alike. The bound
# reads `60.0` where Prometheus 3 scrapes it.
- alert: TimerLate
  expr: >-
    effecttea_timer_lateness_seconds_count - ignoring(le) effecttea_timer_lateness_seconds_bucket{le=~"60(\\.0)?"}
    > (effecttea_timer_lateness_seconds_count offset 10m
    - ignoring(le) effecttea_timer_lateness_seconds_bucket{le=~"60(\\.0)?"} offset 10m
    or effecttea_timer_lateness_seconds_count * 0)
# Some run of the operation was under way at every moment of the last hour, longer than any of them takes. An operation
# asked for all day long is compared with its usual number instead.
- alert: RunsWait
  expr: min_over_time(effecttea_operations_running[1h]) > 0 and effecttea_operations_running offset 1h
```

The lateness tells the program of a timer, and not which timer it was. Its trace does, in `effecttea.fired`. A server that
was stopped finds its timers late as it starts, so `TimerLate` rings then too. A program with so many timers that some
are always late is compared with its usual share instead. A timer counts once it has fired. One whose entity is
suspended is counted after the resumption, and until then `Stuck` rings.

`RunsWait` names the operation, and no entity. The exporter sends a span as it ends, so a run that hangs is in no trace
yet. The entity's projection shows the state that waits, and `inspect` the operation under way.

A test plays the collector, as [`telemetry.test.ts`](../../examples/parcel/telemetry.test.ts) of the parcel does. The
metrics belong to the process and not to a runtime. So a test whose two runtimes stand for two processes gives each a
registry of its own, by `Effect.provideService(Metric.MetricRegistry, new Map())` around each.

## Reading one before deciding

```ts
const inspected = yield* rides.inspect(id)
expect(inspected?.state).toMatchObject({ _tag: 'Ended', email: 'Sending' })
expect(inspected?.mailbox).toMatchObject([{ _tag: 'Internal', message: { _tag: 'StartEmailed' } }])
```

`inspect(id)` gives what is stored of one entity: its state, its mailbox with the next message first, the work the state
holds with the oldest first, and last what [a process that stopped](#stopping-a-process-for-a-deploy) left to the next
one, and its suspension as `suspended` lists it. The mailbox holds internal messages alone, since a caller's message is
never queued. An operation whose runner was given an idempotency key bears it as `idempotencyKey`, by which an operator
asks the service whether it acted. Any other work bears null, and so does an operation that no process has started. Here the ride has `Ended` with its email still `Sending`, and the email's completion is next. `inspect`
activates nothing, so it reads an entity of any process, and an entity that is not suspended too. It reads from one
snapshot, through the migrations, so a step that commits meanwhile is read whole or not at all. Inside a transaction the
operator left open, `inspect` reads at the transaction's level. On PostgreSQL at `READ COMMITTED` each of its statements
reads a snapshot of its own, so an operator who needs one snapshot begins the client's own `withTransaction` at
`REPEATABLE READ`.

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

`check` takes the database as an `SqlClient`. On SQLite the script opens the file read-only, so that nothing in it can
write to the database the server holds:

```ts
const readOnly = (filename: string) => SqliteClient.layer({ filename, readonly: true })
```

It gives the entities that are not suspended and the suspended ones apart. For each kind it gives how many it
`checked`, how many are `failing`, and the first `limit` of them in `failed`, each with its `id`, where it fails and
the `cause`. A failure `on: 'Load'` is a migration or a schema that does not read a stored row, so every call that
loads the entity would die. A failure `on: 'Activation'` is a program that dies on the stored state, or that changes,
drops or delivers otherwise an operation under way that is not droppable, so its activation would suspend the entity.
The stored projections are not read, so a migration of `projection` that dies still passes the check. A suspended
entity is checked as a `resume` by the new program would activate it.

**The check handles no message.** A fix that dies on the message an entity died on still passes the check. So does a
program that dies on the `unknown` of an at-most-once operation, which a deploy may deliver. A test of the program finds
the first by sending that message, and the second by [a rehearsal's `restart`](README.md#rehearsing-then-running), which
delivers the `unknown`.

The check is a reading of a moment: it may miss an entity created
meanwhile, and an operation under way at the check may have ended by the deploy.

## Resuming with a fix

The cause names the rule the program broke, so the fix is the ride that takes the email's completion in every state
that carries the email. **A fix is a deploy**, by a new process on the same database, and the entity stays
suspended through it. The test stands for
the two processes by two runtimes, each launched in a scope of its own, one after the other, on one client of
SQLite that outlives both. A test whose client does not outlive the first runtime uses a file, since a database in
memory goes with its client:

```ts
const runtime = yield* launch()
const bikes = yield* runtime.deploy(bike, { keep: 'forever' })
const rides = yield* Effect.provide(runtime.deploy(ride, { keep: 'forever' }), services)
expect((yield* rides.suspended).map((suspension) => suspension.id)).toEqual([id])
expect(yield* rides.resume(id)).toEqual({ _tag: 'Resumed' })
yield* runtime.settled
// The fix handles the email's completion, and the ride records that its email was sent.
expect(yield* rides.inspect(id)).toMatchObject({ state: { _tag: 'Ended', email: 'Sent' }, suspension: null })
expect((yield* bikes.read('bike-7'))?.projection).toMatchObject({ status: 'Docked', rides: 1 })
// The customer's retry is answered from the stored reply, and ends nothing twice.
expect(yield* rides.send(id, end, { requestId: 'end-1', sender: ann })).toEqual({ _tag: 'Accepted' })
```

**`resume(id)` after the deploy of a fix is the one act of an operator.** It activates the entity as after a crash,
with the program deployed, and the message the entity died on is handled next. The fixed ride takes the email's
completion, and records `Sent`. An operation still running at the resumption is kept. One that died is
treated as after a crash, as its delivery says: it runs again, and one that acts at most once delivers its `unknown`
message instead. So a parcel of [`examples/parcel`](../../examples/parcel/courier.test.ts) whose booking died books no
second courier.

A resume with no fix deployed handles the message with the same program, which dies on it again. The activation
itself succeeds, so `resume` answers `Resumed`. The message is handled in the same transaction, so by that answer the
entity is suspended again, and `suspended` lists it. It is right only where the cause was outside the program, such as
a service an operation called that was down and is up again.

No call drops the message an entity died on. The state before an internal message still holds its work. So an
operation's completion dropped would run the operation again under another idempotency key, and a timer's firing
dropped would fire again at once. Only a program that handles the message gets the entity past it. The same holds
for an entity that died in an operation, or on its activation.

## What a resume answers

Each answer says what the operator's own call did, even when two operators act on one entity at once:

| Answer | What happened |
| --- | --- |
| `Resumed` | The entity was activated again. Where it died on a message, the message is handled next. |
| `StillSuspended` | The program deployed dies on the stored state too, with the new `cause`. |
| `NotSuspended` | The entity is not suspended, or a `resume` before this one failed with `Unavailable` and had resumed it. |
| `NotFound` | There is no such entity. |

## Stopping a process for a deploy

A process that stops is a crash to the operations it runs: the next process runs each again, and gives `unknown` to
one that acts at most once, since it cannot tell whether the operation acted. A deploy would so leave every email
under way as not known. **A planned stop** avoids it. It is an option of `launch`: with `drain: { millis: 10_000 }`,
the closing of the scope the runtime was launched in waits up to ten seconds for the at-most-once operations under
way. The timers and the sweep stop first, and fire again in the next process. An operation that may run again is not
waited for. Whatever still runs after the wait stops as in a crash. An at-most-once operation that waits for a suspended
entity holds the closing for the whole ten seconds, unless the entity is resumed meanwhile. So an operator looks at
[`suspended`](#finding-the-suspended-entities) before the deploy.

The runtime serves calls while it waits, and refuses a `deploy`. **It starts no operation from then on.** One that a call
or a completion asks for is stored, and the next process starts it, so an email asked for during the wait is sent, once,
after it. An `inspect` shows such an operation with the incarnation 0. So a long wait holds back the work of every entity,
and `millis` is best a little more than the longest of the operations that act at most once. Once the scope has closed, a `create`, a `send` or a
`resume` dies of a defect and stores nothing. So the boundary closes before the runtime, as it does where its layer is
built over the runtime's. A process stopped by a signal drains too, since `runMain` of Effect interrupts the program
and closes its scopes. Give `millis` less than the time the platform waits before it kills the process. Close the scope
outside any transaction of the runtime's client. A closing within one waits for nothing, and logs a warning.

**The new process launches once the old one has stopped.** A launch holds the database from then on, and a process
launched beside the old one stops it as a crash does. The old process learns of it at its next write, its sweep
included, or as it reads a row that the new program wrote and the old one cannot read. The call fails there with
`Unavailable`, which its caller sends again and the new process serves.
The old process's operations stop there, and so does a `readAfter` that waits. The new process has given `unknown` to
each operation that acts at most once and that the old one had started. A platform that starts the new process first
loses no request so, and leaves those operations not known.

## The calls that keep the database small

The runtime sweeps each program at an interval, every five minutes by default. An operator has two calls for
this upkeep, each of the handle of one program:

| Call | What it does | Where it is explained |
| --- | --- | --- |
| `sweep` | Deletes the callers' replies past the `keep` of the deploy, and what is left of operations that ended. Under `keep: 'forever'` it deletes no caller's reply. | [The first page](README.md) |
| `reindex` | Writes the read model again, after a deploy that added or changed an index. | [Schemas that change](schemas.md#how-a-stored-row-is-read) |

Nothing else deletes the callers' replies. The interval is an option of `launch`. `sweep: { millis: 60_000 }` sweeps every
minute, and with `sweep: 'none'` the runtime never sweeps. An operator who wants the sweep's load at a quiet hour launches
so, and calls the handle's `sweep` then, which gives how many rows it deleted:

```ts
const runtime = yield* launch({ sweep: 'none' })
const bikes = yield* runtime.deploy(bike, { keep: { millis: 60_000 } })
// …
expect(yield* bikes.sweep).toBe(1)
```

`sweep: 'none'` stops the runtime's sweep, and not every deletion. A step that ends an operation still deletes the replies
kept for that operation's requests, which are few. A row says that an operation waits for a suspended entity. Such a row
stays after the operation ends, until the entity is resumed or a sweep runs. So a runner that bounds its wait and tries
again adds a row at each try, and an operator who sweeps by hand also sweeps during a long suspension.

**No call deletes an entity, ended or not.** Its state, its projection and the id of the request that created it stay.
On SQLite a seat of the quick start takes about 200 bytes once it is confirmed, and an entity with more to say takes
several times that.

**A person's data leaves an entity by a message.** Its `update` gives a state without the data, and the projection
follows. The library keeps no state from before. An operation under way that holds the data must stay in the state until
it ends, since a step that drops it is a defect, unless it is droppable. So `update` records that the data must go, and
the step that ends the operation gives the state without it. An entity that is suspended is resumed first.

Two copies go later. A row of [the outbox](outbox.md) holds the data until its reader deletes it. A stored reply holds
the reason of a rejection and the request id, until the first sweep after its `keep`. **The id of the entity, and the id
of the request that created it, stay for ever.** So an application puts no name, email address or phone number in an id
or in a request id.

A sweep that the database fails logs a warning, and the next one runs at the next interval. A sweep frees rows in the
database, and SQLite gives no room back to the volume, so the file stops growing and does not shrink.

## After a move of SQLite

An index of a number holds what SQLite read off the digits of each row, and two versions of SQLite may read a few numbers
apart, in their last bit. SQLite 3.46.1 reads `109.336036` so, and 3.54.1 reads it exactly. A query under the newer
version then misses such a row by an index that the older one wrote. **An operator who moves a database to another
version of SQLite, as a move of Bun or of Node may do, runs the statement `REINDEX` once**, by a client of the new
version, before the server starts. The statement is SQLite's own, and builds the indexes again from the rows. It is not
the `reindex` of a handle, which writes the rows of a program again. `SELECT sqlite_version()` gives the version of a
client. PostgreSQL needs nothing of this.

## How often a wait is tried again

The runtime tries two things again by itself: a transaction of its own that failed in the database, as a deadlock; and a
timer or a restart of an entity that another process, as one being replaced, or a `reindex` holds.
**`retry` of `launch` is the time between two tries**, `{ millis: 50 }` by default:

```ts
// A transaction that failed in the database is tried again after a second, not after 50 ms.
const runtime = yield* launch({ retry: { millis: 1_000 } })
```

Each operation whose transaction failed tries by itself. So a longer `retry` spares a database that is in trouble, and its
cost is that the work goes on later once the database answers again. The option has nothing to do with a runner's own
retries of a service, which `Effect.retry` makes inside the runner.

**An operation that waits for a suspended entity costs nothing while it waits.** Its `send` is tried again once
the entity is resumed, and on no clock. A `send` or a `create` to a program that is not deployed is tried again once the
program is deployed. So a bike may stay suspended for days, with a hundred rides that wait to unlock it.

## Tables made by their owner

`launch` makes the runtime's tables where there are none. A deploy makes an index
of the database for each of its program's `indexes`. So by default the server logs in to the database as the role that
owns the tables. Where the server's role may only read and write rows, the owner of the database makes both first.
**`createTables(programs)` makes the runtime's tables and the indexes of the programs, and is what the owner runs
before each deploy of the server**, on the owner's own `SqlClient`. It starts nothing of the programs. It is imported
from the main entry. The bike declares an index, by which the operator's page lists the bikes in a dock:

```ts
// bike.ts
indexes: { status: index.string(({ status }) => status) },
```

The owner gives `createTables` every program the server deploys:

```ts
/** What the owner runs before each deploy of the server. */
const byOwner = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  // Every program the server deploys, so that the indexes they declare are made too.
  yield* createTables([bike, ride])
  yield* createCustomers
  // A new release of the library may add a table, so the role is granted the rows of every table again.
  yield* sql`GRANT USAGE ON SCHEMA public TO rental_server`
  yield* sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rental_server`
})
```

The server then calls `launch` and `deploy` as always, which find everything made, and make nothing. Run again,
`createTables` makes only what is missing: the indexes a new version of a program adds, and what [a new release of the
library](#a-new-release-of-the-library) changes. So it may run twice at once, and beside a server of the same release.
One that brings the tables to a new release stops the servers of the older one. A view of the application over the runtime's tables is
made after it, as [the page on rows](rows.md#what-such-a-query-must-know) says. It runs outside any transaction of its
client, and dies within one. The test takes the server's role with `SET ROLE` on `@effect/sql-pglite`, a PostgreSQL in
memory with one session.

Under such a role, a launch before the owner has made the tables dies, and names `createTables`. It dies too where the role
lacks `USAGE` on the schema of the tables, and names that grant. **So does the deploy of a program with an index
the owner has not made**, with a defect that names the index and the program. The owner runs `createTables` with the
program, and the server starts again. A row stored before a new index holds no value for it until a step that changes
the state writes the row, or [`reindex`](schemas.md#how-a-stored-row-is-read) does, which the server's role may run.

## A new release of the library

A release of the library may change the runtime's tables, and [its changelog](../../CHANGELOG.md) says so.
**`createTables` alone migrates them**, in one transaction. A `launch` of the new release dies on tables that wait for it,
and names `createTables`, so no server migrates a database by being started. A patch, as 0.1.3 after 0.1.1, never migrates
the tables, and is deployed and undone as any version of a program.

A release that migrates the tables is deployed so:

1. **Deploy it with no change of a program.** Its `check` dies on tables that wait for the migration, so a new version of
   a program could not be checked first. A `check` of the older release that the migration overtakes dies too, and names
   the newer one.
2. **Try it on a copy of the database**: run `createTables` there, and then `check` with each program. Do not `launch` on
   the copy, since that would run the operations it holds beside those of the original, as [a section
   below](#putting-a-copy-of-the-database-back) says.
3. **Stop the server by its drain**, as [for any deploy](#stopping-a-process-for-a-deploy).
4. **Copy the database.** Nothing undoes a migration, and a server of the older release dies on the tables from then on.
   A fault found later is mended by a later release. The copy is the only way back, and it loses every step made since, as
   [the next section](#putting-a-copy-of-the-database-back) says.
5. **Run `createTables` with every program**, and grant the server's role the rows of every table again.
6. **Start the new server.**

A server of the older release that still runs is stopped by the migration, as by a newer launch. Its next write fails
with `Unavailable`, or its next reading of what has changed, and it logs that a newer launch or a migration of the
tables took the database. A reading within a transaction of the client's own [may die
instead](../design.md#a-new-release-of-the-library). On PostgreSQL the migration waits for the server's transactions
under way. A migration that a deadlock ends has changed nothing, and is run again. On SQLite a migration beside a busy
server may wait for the one writer in vain, and dies after the `busyTimeout` of its client, 5 s by default, with
`database is locked`. So the server is stopped first.

A server that may migrate the tables by itself, as one alone on its file of SQLite, calls `createTables` with its programs
before `launch`. It then cannot go back to the older release.

## The schema that holds the tables

On PostgreSQL the runtime's tables are in the first schema of the `search_path` of the server's role. **Two applications
on one database take a role and a schema each**, and the `search_path` of each role names its own schema alone, as by
`ALTER ROLE rental_server SET search_path = rental`. Each has tables of its own, and is moved to a new release by itself.
The default path names `public` too, and a first launch dies where `public` holds the tables of another application.

**A launch dies where the path names first a schema whose tables its role may not use.** PostgreSQL passes over a schema
on which the role lacks `USAGE`, as one that does not exist. Take an application that moved its tables to the schema
`rental`, and left the old ones in `public`, under the path `rental, public`. Once a restore loses the grant on `rental`,
a server would start on the old tables, ring their timers and run their operations again. So the launch dies, and names
`rental`, and `createTables` and `check` die alike. The owner of the schema grants `USAGE` again. Where the schema is
another application's, the operator takes it out of the path, which then names this application's own schema alone.

**A launch makes no tables beside those that its role may write.** A `search_path` changed by mistake may name a schema without the
tables. A server that made them there would look sound, and serve no entity it had. So the launch dies where its role may
write the tables of another schema, and names that schema. The operator sets the `search_path` back. Where one role is
meant to have two sets, as for two tests on one database, `createTables` makes the second, and logs a warning that names
the first. In the log of a deploy that is not the first, that warning means a wrong `search_path`: the operator sets it
back before the server starts, since the launch would run on the empty tables.

On SQLite nothing tells a wrong file name from a first launch, and a client makes the file that it does not find. On Bun
a server that is past its first launch opens its client with `create: false`, and then dies instead.

## A session that hangs

A step is a transaction, which holds its entity until it ends. Where the host of a process vanishes in the middle of a
step, or the network between the two breaks, PostgreSQL may keep the session open for hours. The entity takes no step
meanwhile, and **a new launch waits for that session**. It logs a warning every few seconds, and the older server goes on
serving the other entities. At each try its steps pause for up to a second, and a `runtime.transaction` that ends in that
second fails with `Unavailable`. The operator stops a launch that waits before starting another one, since the older of
two may take the database last. A `statement_timeout` or a `transaction_timeout` of the server's role does not end the
wait of a launch.

Two other acts wait for such a session with no limit and no warning: a `createTables` that migrates the tables, and a
deploy or a `createTables` that makes a new index. While one waits for an index, the steps that change a projection wait
too.

**`idle_in_transaction_session_timeout` of PostgreSQL ends such a session.** It is off by default. The owner sets it on
the server's role once, as by `ALTER ROLE rental_server SET idle_in_transaction_session_timeout = '1min'`,
and the sessions opened from then on have it.

A step leaves its transaction idle for milliseconds. A `runtime.transaction` leaves it idle while the application's own
code runs between two statements, so the time is longer than that code takes. A call of a handle whose session is ended
fails with `Unavailable`, and its caller sends it again. A statement of the application's own within a
`runtime.transaction` fails there with an `SqlError` whose `isRetryable` is false, so a boundary does not run that
transaction again by itself.

## Putting a copy of the database back

A copy of the database, as a backup, forgets every step made since it was taken. The world forgets nothing: the cards
charged since stay charged. **Once the copy is put back, the entities make many of those acts again**, as a timer that
fired since fires again, and a caller sends a message again. A message is lost where its caller was answered since, and
sends it no more.

**Stop every process before the copy is put back.** A process learns by a number in the database that a newer launch took
its place. A copy holds an older number, so a process that goes on may never learn it.

What an act that comes again does depends on its idempotency key. The key holds the incarnation, which counts the pieces of
work that the entity has started, and the id of the database, which a copy shares with the original:

- **An act under the key it had is not made twice**, for as long as the service keeps the key. An act has the key it had
  where the entity starts its work in the same order again. A service may forget a key soon, as Stripe may after 24
  hours, and then acts again.
- **An act under a new key is made again.** The order may differ, as where two callers send again, and the second is now
  the first. Each of their charges then has another incarnation than before, and so another key.
- **An act without a key is made again**, as an email that was sent since. An email that was under way in the copy is not
  sent again, and its entity is told that it is not known, as after a crash.
- **An act may come under the key of another one made since**, as a charge of another amount. A service that compares the
  requests, as Stripe does, refuses it. One that does not answers as it answered before, so the amount asked and the
  amount charged differ.

The acts that are due begin as the server starts. So an operator then compares what each service did since the copy with
what the entities hold, and mends by hand what differs, as by a refund.

**A key that the runner makes does not depend on the order.** It is made of the entity's id and of a name for the act, as
[an attempt after a long outage](README.md#an-attempt-after-a-long-outage) makes one. An entity that acts many times holds
the name in the operation, as the month that a charge is for. Such a key too protects only for as long as the service keeps
it.

The `step` of an entity counts on from the copy. A store that [a reader of the outbox](outbox.md) filled, and a page left
open in a browser, hold later steps, and would pass over the new ones. So the operator empties the store and fills it
again, and the page is loaded again.

**A copy never runs beside the original, and is no template.** Both would give a service one key for two acts, and the
second would not be made. So the database of another customer, or of a test, begins with no table of the runtime, and its
own first launch, or its own `createTables`, makes them. That holds for a file of SQLite, and for `CREATE DATABASE …
TEMPLATE` of PostgreSQL.

## The rules, in one list

1. **A defect on a caller's message fails that request alone.** The caller's `send` dies with the defect, nothing of
   the message is stored, and the entity is not suspended.
2. **A defect on the entity's own work suspends the entity**, with its state and message as they were. Its
   operations run to their end, and nothing else is handled.
3. **`Suspended` says only that the request has no reply yet**, and the caller retries under the same request id.
4. **Nobody is told on a clock.** The runtime logs and counts a suspension as it begins. A deployment that wants an alarm
   that lasts reads `suspended` at an interval, whose `waiting` lists what each suspension holds up.
5. **An operator reads `inspect` before deciding**, and it activates nothing.
6. **A new program is checked before its deploy**, and the check writes nothing.
7. **A fix is a deploy, and a resume follows it.** No call drops the message an entity died on.
8. **The runtime sweeps at an interval**, and an operator at any time, by the handle's `sweep`.
9. **A server that may not make tables runs on what its owner made**, the tables and the indexes, with
   `createTables`, before each deploy. `createTables` alone brings the tables to a new release of the library, and
   nothing undoes it.
10. **A deploy stops the old process with a drain**, and launches the new one after it, so that an at-most-once
    operation that ends within the drain is known.
11. **An operator's script asks the server**, and launches no runtime of its own, since a launch would stop the
    server. Only `check` reads the database by itself.
12. **No call deletes an entity.** A message takes a person's data out of it, and no id or request id holds any.
13. **A copy of the database is put back with every process stopped**, and never runs beside the original.
14. **A role of PostgreSQL has one set of tables**, and an `idle_in_transaction_session_timeout`, so that a session that
    hangs holds up neither an entity nor a launch for long.
