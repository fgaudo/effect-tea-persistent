# A screen that follows an entity

This page writes a screen in the browser that shows an entity, follows it, and sends it messages. The screen is a
program of [effect-tea](https://github.com/fgaudo/effect-tea), and the entity is a program of this library. The code is
the customer's page of [`examples/parcel`](../../examples/parcel), and in two places the smaller screen of
[`examples/seat`](../../examples/seat). `bun test` runs both.

Read the guide's [first page](README.md) before it: this page uses its words for a projection, a reply and a request
id. Read effect-tea's [Guide](https://fgaudo.github.io/effect-tea/documents/Guide.html) too, for a command, a
subscription and a model. The words in bold are defined in [`glossary.md`](../glossary.md), and
[`design.md`](../design.md#reading) is the specification behind each rule.

## Contents

- [The requirement](#the-requirement)
- [What the two programs share](#what-the-two-programs-share)
- [The server, as the screen sees it](#the-server-as-the-screen-sees-it)
- [What the screen holds](#what-the-screen-holds)
- [Following is a subscription](#following-is-a-subscription)
- [The boundary bounds the wait](#the-boundary-bounds-the-wait)
- [What a reading does not say](#what-a-reading-does-not-say)
- [A request id is made of the flags and a count](#a-request-id-is-made-of-the-flags-and-a-count)
- [An answer that was lost, or is Suspended](#an-answer-that-was-lost-or-is-suspended)
- [A control sends what was drawn beside it](#a-control-sends-what-was-drawn-beside-it)
- [A screen that creates its entity](#a-screen-that-creates-its-entity)
- [Starting the screen, and drawing it](#starting-the-screen-and-drawing-it)
- [A page left open through a deploy](#a-page-left-open-through-a-deploy)
- [Rehearsing the screen with its entity](#rehearsing-the-screen-with-its-entity)
- [Where the two screens differ](#where-the-two-screens-differ)
- [The rules, in one list](#the-rules-in-one-list)

## The requirement

A company ships parcels. The requirement of the customer's page, as the business writes it:

- A customer opens the page of a parcel, and sees its status, its address and its price change with no reload.
- The customer corrects the address, or accepts the price. A price is accepted once, however bad the connection is.
- A customer pays the price they were shown, and never another one.
- The page says so when it has lost its connection, or has no answer to a click.
- A page left open over a weekend still works, though the server was replaced meanwhile.

## What the two programs share

The screen and the parcel import one module of schemas, which declares no program and no service:

```ts
export const CustomerMessage = Schema.Union([
  Schema.TaggedStruct('AddressCorrected', { address: Address }),
  // The address and the price are those the customer was shown: the parcel refuses them once either has changed.
  Schema.TaggedStruct('PriceAccepted', {
    address: Schema.String,
    priceInCents: Cents,
    paymentToken: Schema.String.check(Schema.isBetweenLength(1, 200)),
  }),
])

// …

/** A view, with the step that left it. A caller asks for the reading after the step it holds. */
export const Reading = Schema.Struct({ step: Schema.Int, projection: ParcelView })
```

`ParcelView` is the parcel's `projection` schema. The parcel's `inbound` schema is `CustomerMessage` in a union with the
messages of the other senders. So a message the screen sends is one the parcel reads.

The contract between the browser and the server is an `HttpApi` of Effect, made from these schemas. The server
implements it, and the screen derives its client from it:

```ts
const ofParcel = { params: { id: Id } }
const answered = { success: Answer(Refusal), error: TryAgain }

// A customer needs no key: the parcel's id is a secret that its customer drew.
const customers = HttpApiGroup.make('customers').add(
  // …
  // Given the step a caller holds, the answer waits until the parcel has changed.
  HttpApiEndpoint.get('follow', '/parcels/:id', {
    ...ofParcel,
    query: { after: Schema.optionalKey(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))) },
    success: Reading,
    error: [NoSuchParcel, TryAgain],
  }),
  HttpApiEndpoint.post('tell', '/parcels/:id/messages', {
    ...ofParcel,
    payload: requestOf(CustomerMessage),
    ...answered,
  }),
)
```

`Id` and `Answer` are schemas of `@fgaudo/effect-tea-persistent/program`, the one entry a browser may import.
`Answer(Refusal)` is what `send` is answered, for the parcel's `rejection` schema. `requestOf` pairs a message with its
request id. `TryAgain` is the contract's own error, with the status `503`, and the boundary gives it for a call that
failed with [`Unavailable`](README.md#the-boundary).

**No schema a browser shares holds a sender.** The boundary knows who is calling, and gives the sender itself:

```ts
/** Gives a parcel a message. The request id holds the sender, so that no caller is given the answer of another. */
export const tell =
  (parcels: Parcels, sender: Sender) =>
  <Message extends Inbound>(id: string, request: { readonly requestId: string; readonly message: Message }) =>
    parcels.send(id, request.message, { requestId: `${sender}:${request.requestId}`, sender })
```

The server implements the group with `HttpApiBuilder` of Effect, over the handles that the deploy gave:

```ts
/** The database cannot answer now, and may have applied the request: the caller sends the same request again. */
export class TryAgain extends Schema.TaggedError<TryAgain>()('TryAgain', {}, { httpApiStatus: 503 }) {}

// …

const orTryAgain = <A, E, R>(effect: Effect.Effect<A, E | Unavailable, R>) =>
  Effect.catchTag(effect, 'Unavailable', () => Effect.fail(new TryAgain()))

// …

const CustomersLive = HttpApiBuilder.group(
  Api,
  'customers',
  Effect.fn(function*(handlers) {
    const { parcels, depots } = yield* Deployed
    // …
    return handlers.handleAll({
      // …
      follow: ({ params, query }) => follow(params.id, query.after).pipe(orNoSuchParcel, orTryAgain),
      tell: ({ params, payload }) => orTryAgain(tell(params.id, payload)),
    })
  }),
)
```

`Deployed` is a service of the application that holds the handles. Its layer launches the runtime and deploys the
programs, in [`runtime.ts`](../../examples/parcel/runtime.ts), and [`server.ts`](../../examples/parcel/server.ts) puts
the layers together. The routes that only a key opens, as the staff's, are in
[`http.ts`](../../examples/parcel/http.ts).

## The server, as the screen sees it

The screen's module imports both libraries. A `defect`, a `reject` and a `program` of a screen are effect-tea's, and it
takes only types and schemas from this library:

```ts
import { defect, program, reject, type Subscription, type Update } from '@fgaudo/effect-tea'
import type { Answer } from '@fgaudo/effect-tea-persistent/program'
```

The screen asks two things of the server, and names them as a service of its own, with nothing of HTTP:

```ts
/** The server did not answer: a request may have been applied, or not. */
export class Unreachable extends Data.TaggedError('Unreachable')<{}> {}

export type Request = { readonly requestId: string; readonly message: CustomerMessage }

/** The server, as the screen sees it. */
export class ParcelClient extends Context.Service<ParcelClient, {
  /** The reading after a step, or the one that stands. Null for no such parcel. */
  readonly follow: (parcel: string, after: number | null) => Effect.Effect<Reading | null, Unreachable>
  readonly tell: (parcel: string, request: Request) => Effect.Effect<Answer<Refusal>, Unreachable>
}>()('parcel/ParcelClient') {}
```

A request of the browser fails in one of two ways, and the screen must tell them apart. **A request that was lost may
pass when it is sent again. A request that the server refuses never will.** The client over HTTP sorts them:

```ts
/**
 * Whether the same request sent again may pass: the connection was cut, or the server or its proxy failed the request
 * for now. The status is read, since a status the contract does not declare is a failure of the decoding.
 */
const mayPass = (error: HttpClientError.HttpClientError) =>
  error.response === undefined ? HttpClient.isTransientError(error) : HttpClient.isTransientResponse(error.response)

/**
 * What the screen is told of each failure. A request the server refuses, or an answer this page cannot read, comes
 * from a newer server, and stops the page.
 */
const failures = {
  TryAgain: unreachable,
  HttpClientError: (error: HttpClientError.HttpClientError) => mayPass(error) ? unreachable() : Effect.die(error),
  SchemaError: Effect.die,
}

// …

/** The screen's server, over HTTP. */
export const ParcelClientLive = Layer.effect(
  ParcelClient,
  Effect.gen(function*() {
    const httpClient = yield* HttpClient.HttpClient
    const customers = yield* HttpApiClient.group(Api, { group: 'customers', httpClient })
    return {
      follow: (id, after) =>
        customers.follow({ params: { id }, query: after === null ? {} : { after } }).pipe(
          Effect.catchTags({ ...failures, NoSuchParcel: () => Effect.succeed(null) }),
          Effect.timeoutOrElse({ duration: lostAfter.follow, orElse: unreachable }),
        ),
      tell: (id, request) =>
        customers.tell({ params: { id }, payload: request }).pipe(
          Effect.catchTags(failures),
          Effect.timeoutOrElse({ duration: lostAfter.tell, orElse: unreachable }),
        ),
    }
  }),
)
```

`unreachable` fails with `Unreachable`. **Each request has a time limit, `lostAfter`.** A phone that loses its network
may be told nothing, and a request without a limit would then hang, with the page saying `Sending…` for ever. Each try
of a message is given up after ten seconds.

A defect of a command or of a subscription ends the screen's run, and
[the page then asks to be loaded again](#a-page-left-open-through-a-deploy).

## What the screen holds

The state of the screen holds what the server said last, what the customer typed, and the request under way:

```ts
type Sending = Data.TaggedEnum<{
  Idle: {}
  Sending: { readonly request: Request }
  // Kept with its request id, so that sending it again applies it once.
  Unanswered: { readonly request: Request }
  Refused: { readonly reason: Refusal | null }
}>

type State = {
  readonly parcel: string
  /** Drawn anew by each page, so that no two pages give one request id. */
  readonly visit: string
  readonly requests: number
  readonly shown: Data.TaggedEnum<{
    Loading: {}
    Missing: {}
    // Not connected, the reading may be old, and the page says so.
    Read: { readonly reading: Reading; readonly connected: boolean }
  }>
  readonly address: string
  readonly token: string
  readonly sending: Sending
}
```

**The screen works out nothing of the entity.** It never guesses what the parcel became after a message. A reply says
only whether the message applied, and the next reading says what the parcel is. The projection holds `canCorrectAddress`
and `canAccept`, so the screen repeats no rule of the parcel to know which controls to show.

## Following is a subscription

A **reading** is a projection with its `step`. `read` of a handle gives the reading that stands, and `readAfter(id,
step)` waits for the first one past a step. The screen keeps one such request open, and that is a subscription. Its key
is the parcel and the step the screen shows:

```ts
type Key = { readonly _tag: 'Follow'; readonly parcel: string; readonly after: number | null }

// …

subscriptions: ({ parcel, shown }) => {
  switch (shown._tag) {
    case 'Loading':
      return [{ _tag: 'Follow', parcel, after: null }]
    case 'Missing':
      return []
    case 'Read':
      return ended.has(shown.reading.projection.status)
        ? []
        : [{ _tag: 'Follow', parcel, after: shown.connected ? shown.reading.step : null }]
  }
},
listen: next,
```

The subscription ends with one message, the reading it waited for, or the loss of the connection:

```ts
const reconnecting = Schedule.min([Schedule.exponential('500 millis'), Schedule.spaced('30 seconds')])

// Ends with the first reading past the one the page shows, which starts the next subscription. The server holds each
// request until the parcel changes, or for its patience, and gives then the same step again.
const next = ({ parcel, after }: Key): Subscription<Message, ParcelClient> => {
  const reading = Effect.flatMap(ParcelClient, (client) => client.follow(parcel, after)).pipe(
    Effect.repeat({ while: (reading) => reading !== null && reading.step === after }),
    Effect.map((reading): Message => reading === null ? { _tag: 'NotFound' } : { _tag: 'Read', reading }),
  )
  // A reading that waited and was lost ends too, so that the page says it. The page then asks for the reading that
  // stands, and asks until it is answered.
  return Channel.fromEffectDone(
    after === null
      ? Effect.orDie(Effect.retry(reading, reconnecting))
      : Effect.orElseSucceed(reading, (): Message => ({ _tag: 'ConnectionLost' })),
  )
}
```

`update` stores what it is told:

```ts
case 'Read':
  return { state: { ...state, shown: { _tag: 'Read', reading: message.reading, connected: true } } }
// …
case 'ConnectionLost':
  return state.shown._tag === 'Read'
    ? { state: { ...state, shown: { ...state.shown, connected: false } } }
    : defect('a reading that waits was lost while none was shown')
```

**The step in the key is the whole loop.** A new reading has a new step, so the key changes, and effect-tea starts the
subscription of the new key. No timer of the screen asks again: a request waits at the server while the parcel stands,
for as long as [the boundary lets it](#the-boundary-bounds-the-wait). The screen misses no
change: a step that comes between two requests answers the second one at once. Two changes that come together may be
shown as one, since a reading is the projection that stands.

**A lost connection is a state of the screen, since the customer must know that what they see may be old.** The
subscription does not try again by itself: it ends with `ConnectionLost`, and `connected` becomes false. The key then
asks for the reading that stands, with `after: null`. The server answers that one at once, so the page knows as soon as
the server is back. The page is shown what stands then, and has missed nothing it needs. A subscription with `after:
null` is the one that tries until it is answered. Its delay doubles from half a second up to thirty seconds. A page with
a short deadline to show takes a shorter one.

A state that no longer wants readings lists no key, and effect-tea then interrupts the request. The parcel's page does
so once the parcel is delivered, cancelled or failed, the statuses of `ended`.

## The boundary bounds the wait

`readAfter` waits with no limit of time. **How long a request waits is the boundary's to choose**, since the boundary
knows what stands between it and the browser. A proxy closes a connection that is quiet for too long, often after a
minute. So the boundary of the parcel answers sooner, with the reading that stands:

```ts
/**
 * The reading after the step a caller holds, or the one that stands once the patience is over. A caller that holds
 * no step is given the reading that stands, at once.
 */
export const follow = (parcels: Parcels, patience: Duration.Input) =>
  Effect.fn('follow')(function*(id: string, after: number | undefined) {
    if (after === undefined) return yield* parcels.read(id)
    const next = yield* parcels.readAfter(id, after).pipe(Effect.timeoutOption(patience))
    return Option.isSome(next) ? next.value : yield* parcels.read(id)
  })
```

The parcel's server gives a patience of 25 seconds. The screen is then given the step it holds, and asks again: that is
the `Effect.repeat` of `next`. **The client's own limit is longer than the patience**, or it would take a server that
waits for one that is gone. So the contract's module declares the patience, and the client adds ten seconds to it:

```ts
/** How long the server holds a request that waits for a change, before it answers with the reading that stands. */
export const patience = Duration.seconds(25)

// client.ts
// A phone that loses its network may be told nothing, and its request then hangs. A reading that waits is given up
// later than the server answers it.
const lostAfter = { follow: Duration.sum(patience, Duration.seconds(10)), tell: '10 seconds' } as const
```

A page that is closed ends its wait. The browser closes the connection, Effect's server interrupts the request, and the
interruption ends `readAfter`. A wait holds no connection of the database, so many pages may wait at once. Each holds a
connection of the browser, though, and over HTTP/1.1 a browser opens at most six to one origin. A customer with six
pages open would block the seventh, and every message too. So a server whose customers open many pages serves them over
HTTP/2, which carries all the requests on one connection.

## What a reading does not say

**A reading does not say that the entity is suspended.** An entity that died on its own work keeps its projection and
its step, so a page that only watches shows the last projection until an operator resumes the entity. A message is the
one thing a page is answered `Suspended`. An alarm on [`suspended`](operator.md#finding-the-suspended-entities) is what
shortens the time.

**A deadline is a time in the projection, and the screen counts down to it by itself.** The projection holds the time in
milliseconds, as [the first page](README.md#a-projection-reads-no-clock) says, and changes when the entity's timer
fires. A screen that shows the minutes left does four things:

- It ticks by a second subscription, under a key that the state lists only while there is a deadline to show.
- It counts on the server's clock, since a phone's clock may be wrong by minutes. The boundary adds its own time to each
  reading, and the screen counts from there the time passed since the reading arrived.
- It decides nothing at zero. It shows that the time is up, and the next reading says what the entity became.
- It keeps the control until then, or hides it. Either is safe, since the entity rejects a message that came too late.

## A request id is made of the flags and a count

`update` is pure, so it draws no request id. **The page draws one random name as it starts, and gives it to the screen
in its flags**:

```ts
const { app, run } = start(screen, { flags: { parcel, visit: crypto.randomUUID() } })
```

The state counts the requests, and `update` makes each request id of the name and the count:

```ts
const ask = (state: State, message: CustomerMessage) => {
  const request = { requestId: `${state.visit}/${state.requests}`, message }
  return {
    state: { ...state, requests: state.requests + 1, sending: { _tag: 'Sending', request } },
    commands: [{ _tag: 'Tell', parcel: state.parcel, request }],
  } as const
}
```

So two pages never give one request id, and one page never gives an id twice. A click is one request, with one id, and
each try of that click carries the same id. The command carries the id as data, so a test reads it. A browser gives
`crypto.randomUUID` only to a page served over HTTPS, or from `localhost`. The boundary puts the sender before the id,
and a request id is [at most 256 bytes](README.md#the-boundary). So `requestOf` takes at most 64 characters from the
browser, which leaves room for the sender.

A page that is loaded again draws another name, and has forgotten the request under way. It reads the parcel, whose
projection shows whether the message applied.

## An answer that was lost, or is Suspended

A command sends the request, and tries again by itself through a short outage:

```ts
const tell = ({ parcel, request }: Command) =>
  Effect.flatMap(ParcelClient, (client) => client.tell(parcel, request)).pipe(
    Effect.retry({ schedule: Schedule.exponential('500 millis'), times: 3 }),
    Effect.match({
      onSuccess: (answer): Message => ({ _tag: 'Answered', answer }),
      onFailure: (): Message => ({ _tag: 'AnswerLost' }),
    }),
    Effect.asSome,
  )
```

`update` then has five things to tell apart:

```ts
case 'Answered': {
  if (state.sending._tag !== 'Sending') return defect('an answer came while nothing was being sent')
  switch (message.answer._tag) {
    case 'Accepted':
      return { state: { ...state, sending: { _tag: 'Idle' }, address: '' } }
    case 'Rejected':
      return { state: { ...state, sending: { _tag: 'Refused', reason: message.answer.reason } } }
    case 'NotFound':
      return { state: { ...state, sending: { _tag: 'Refused', reason: null } } }
    // The parcel waits for the operator, and takes the same request once it is resumed.
    case 'Suspended':
      return { state: { ...state, sending: { _tag: 'Unanswered', request: state.sending.request } } }
  }
}
case 'AnswerLost':
  return state.sending._tag === 'Sending'
    ? { state: { ...state, sending: { _tag: 'Unanswered', request: state.sending.request } } }
    : defect('an answer was lost while nothing was being sent')
```

**A request with no answer is kept, and is sent again as it was.** A lost answer leaves two cases, a message applied and
a message that never arrived, and the screen cannot tell which. It does not have to: the same request id is given the
stored reply in the first case, and is applied in the second. So the page says that it is safe to send again, and the
customer chooses when:

```ts
case 'SendAgainClicked':
  return state.sending._tag === 'Unanswered'
    ? {
      state: { ...state, sending: { _tag: 'Sending', request: state.sending.request } },
      commands: [{ _tag: 'Tell', parcel: state.parcel, request: state.sending.request }],
    }
    : reject
```

A new click under a new id would be another request, and could apply the message twice. So the screen offers no other
control while a request has no answer. The cost is that a customer must send the first message again before they can
send another one. A screen whose message has a deadline may let that message go first.

**`Suspended` is the same case.** It says that the request has no reply yet, since the parcel stopped on a defect of its
program and waits for [an operator](operator.md#what-a-caller-is-told). Nothing of the message was stored. The same
request is applied once the parcel is resumed, which may take hours, so the page does not ask at a short interval. The
parcel's page shows the same sentence in both cases. A page that tells its customer that someone must act keeps in
`Unanswered` which of the two it was.

**The `keep` of the deploy covers the time a page may send again.** The parcel is deployed with a `keep` of seven days,
for a page left open over a weekend. A request sent after its `keep` is a new request. So a message that must not apply
twice holds what makes it wrong the second time, as the next section shows.

## A control sends what was drawn beside it

The price may change between the moment the customer reads it and the moment they click. So the model gives the control
the price that is drawn:

```ts
? { _tag: 'AcceptClicked', address: view.address, priceInCents: view.priceInCents } as const
```

`update` sends that price, and not the one of the state, which a reading may have replaced since the page was drawn:

```ts
case 'AcceptClicked':
  return canAccept(state)
    ? ask(state, {
      _tag: 'PriceAccepted',
      address: message.address,
      priceInCents: message.priceInCents,
      paymentToken: state.token,
    })
    : reject
```

The parcel refuses a price that is no longer its own, with the reason `PriceChanged`, and the page tells the customer to
look again. **The entity decides, and the screen only shows.** A control drawn a moment too long costs a refusal, and
nothing worse.

**What the customer types is checked before it is sent**, with the schema the two sides share. The client encodes the
message by the contract, so a message the schema refuses is a `SchemaError` of the page's own, and stops the page. So
the page draws the control, and `update` accepts its message, only where the schema takes what was typed:

```ts
const isAddress = Schema.is(Address)

// …

const canCorrect = (state: State) =>
  mayAsk(state) && viewOf(state)?.canCorrectAddress === true && isAddress(state.address.trim())
```

## A screen that creates its entity

The parcel's page opens on a parcel that is there. A page that creates its entity differs in four things, and no example
has such a page.

- **The page draws the entity's id once, as it draws `visit`, and keeps it in its address.** A page loaded again then
  finds the entity it created. An id that only the state held would be lost with the page, and the customer would create
  a second entity.
- **The boundary creates the entity under that id, and takes it as the request id too.** So a creation sent again
  creates nothing more, as [the first page](README.md#the-boundary) says.
- **An entity that is not there is the page's first state, and no error.** The page reads the id of its address, is
  answered that there is none, and shows the form.
- **The creation is a request as any other.** Its answer may be lost, and the page keeps the request and sends it again
  as it was. Once it is answered, the state goes back to `Loading`, whose key starts the following.

The boundary of the parcel has such a creation, which the customer's app calls:

```ts
/** Opens a parcel under the id its customer drew, so that an opening sent again opens no second parcel. */
export const open = (parcels: Parcels, depots: Depots) =>
  Effect.fn('open')(function*({ id, weightInGrams, address, depot }: Opening) {
    if ((yield* depots.read(depot)) === null) return 'NoSuchDepot'
    yield* parcels.create(id, { flags: { id, weightInGrams, address, depot }, requestId: id, sender: 'Customer' })
    return 'Opened'
  })
```

## Starting the screen, and drawing it

`start` of effect-tea gives `app`, which a renderer reads, and `run`, which runs the commands and the subscriptions.
The script of the page provides the client, and says what the customer sees after a defect:

```ts
Effect.runFork(run.pipe(
  Effect.provide(ParcelClientLive.pipe(Layer.provide(FetchHttpClient.layer))),
  Effect.tapCause((cause) => {
    document.body.replaceChildren('This page is out of date. Please load it again.')
    return Effect.logError('the page stopped', cause)
  }),
))
```

A defect ends the run, and effect-tea neither logs it nor changes what is drawn. Without the `tapCause` the page would
stand still, with controls that do nothing.

An application draws with a **bridge** of effect-tea, `@fgaudo/effect-tea/react` or `@fgaudo/effect-tea/snabbdom`, and
nothing on this page changes with it. The two examples draw with no bridge, so that they need no renderer. A draw with
no bridge is a function that reads `app.model()`, called once at the start and again at each new state. The seat has no
field to type into, so it replaces all it drew:

```ts
const draw = () => document.body.replaceChildren(view(app.model(), app.dispatch))
app.subscribe(draw)
// The first draw is called by nothing of the run, so what it throws is given to the run to die of.
try {
  draw()
} catch (error) {
  app.die(error)
}
```

A page with a field cannot do so, since a field replaced loses its focus. The parcel's elements stand in the HTML of the
page, and each draw changes them. The draw writes the value of a field only where it differs from what the field holds,
so that the caret stays where the customer left it:

```ts
return (model: Model) => {
  const shown = read(model)
  form.hidden = shown === null
  button.disabled = !shown?.send
  if (shown !== null && input.value !== shown.value) input.value = shown.value
}
```

The view is given `App<Model, Message>` of effect-tea, and its module starts with `/// <reference lib="dom" />` where
the project's `tsconfig.json` has no DOM. A handler reads the model as the event comes, and sends the message the model
holds. This draw runs in the call that makes a state, so the model read there is the one drawn:

```ts
input.oninput = () => {
  const typed = read(app.model())?.typed
  if (typed) app.dispatch({ ...typed, value: input.value })
}
```

## A page left open through a deploy

A deploy replaces the server, and leaves the pages that are open. Two things happen to each.

**The server stops, and the page waits for the next one.** The requests that wait would hold up the stop, since Effect's
server waits up to twenty seconds for the requests under way. So the parcel's server cuts them after one:

```ts
// A page that waits for a change is cut off after a second, and asks the next process again.
return BunHttpServer.layer({ port, gracefulShutdownTimeout: '1 second' })
```

The page says that it has no connection, asks until the new server answers, and shows the reading that stands then. A
message under way is sent again under its request id. The replies are stored in the database, so the new server gives
the stored one.

**The page keeps the schemas it was loaded with, and the server has new ones.** The library stores nothing of a browser,
so no migration stands between the two. What the page meets depends on the change:

| The new version | A page of the old version |
| --- | --- |
| adds a field to the projection | reads the projection, and ignores the field |
| adds a status, or a reason of a rejection | cannot read an answer that holds it, and stops |
| renames or removes a field of the projection, or changes its type | cannot read any reading, and stops |
| adds an optional field to a message | sends the message without it, and is answered |
| requires a field that the message did not have | is refused with `400` when it sends the message, and stops |

A page that stops says that it is out of date, and the customer loads it again. That is correct, and costs what the
customer had typed. So a change that would stop every open page is worth two deploys. The first one adds the new field
beside the old one, or takes the message in both shapes. The second one removes the old shape, once the pages of the old
version are gone.

**A deploy that changes `project` alone answers no reading that waits.**
[`reindex`](schemas.md#how-a-stored-row-is-read) writes the projections again, and leaves their steps. So a page that
was connected before `reindex` shows the old projection until the next step of the entity that changes it, or until the
page connects again or is loaded again.

## Rehearsing the screen with its entity

The screen and the parcel are rehearsed together, with no browser, no HTTP and no database. The world of
`rehearse.together` gives a handle of its parcels. The boundary's own functions over that handle are the screen's
server:

```ts
/** The server over the world's parcel. Its answers may be lost after it applied the request. */
const serverOf = Effect.fnUntraced(function*(world: World, connection: Connection) {
  const parcels = yield* world.handle(parcel, { keep: 'forever' })
  const read = Boundary.follow(parcels, 0)
  const tell = Boundary.tell(parcels, 'Customer')
  const overConnection = <A, E>(answering: Effect.Effect<A, E>) =>
    Effect.flatMap(Effect.orDie(answering), (answer) =>
      connection.answers === 'Come' ? Effect.succeed(answer) : Effect.fail(new Unreachable()))
  return ParcelClient.of({
    follow: (id, after) => overConnection(read(id, after ?? undefined)),
    tell: (id, request) => overConnection(tell(id, request)),
  })
})
```

`rehearse` of `@fgaudo/effect-tea/testing` runs the screen's commands when the test says so, and runs no subscription.
So the test takes the keys of the state, runs each subscription itself, and gives the screen the message it ends with:

```ts
/** The page hears the end of the subscription its state asks for: the next reading, or that the connection was lost. */
const follow = Effect.fnUntraced(function*(page: Page) {
  for (const key of screen.subscriptions(yield* page.state)) {
    const message = yield* Channel.runDrain(screen.listen(key))
    yield* page.hear((asked) => Equal.equals(asked, key), message)
  }
})
```

A key asks for a reading past the one shown, so the test calls `follow` once the parcel has changed. The scenario that
matters most is an answer lost after the message applied:

```ts
yield* follow(first)
yield* fill(first, 'acceptance', 'tok')
connection.answers = 'AreLost'
yield* click(first, 'acceptance')
const sending = yield* Effect.forkChild(first.runAll)
yield* TestClock.adjust({ seconds: 10 })
yield* Fiber.join(sending)
expect(yield* shown(first)).toMatchObject({ notice: 'No answer yet. It is safe to send it again.' })

connection.answers = 'Come'
yield* clickSendAgain(first)
yield* first.runAll
// Applied again it would be rejected: the parcel left the price behind at the first try.
expect(yield* shown(first)).toMatchObject({ notice: '', sendAgain: null })
```

The command waits between its tries, so the test provides `TestClock.layer()` and moves that clock. `fill`, `click` and
`clickSendAgain` send what the model holds, with `page.send`. The whole test is in
[`screen-and-parcel.test.ts`](../../examples/parcel/screen-and-parcel.test.ts).

`drive` of `@fgaudo/effect-tea/testing` runs the screen whole, subscriptions included. A test drives the page so over
HTTP, on the launched runtime, against the API served on a free port:

```ts
/** The API over HTTP on a free port, with its address and a client of it. It needs the programs deployed. */
export const ServerTest = HttpRouter.serve(ApiLive, { disableLogger: true, disableListenLog: true }).pipe(
  // …
  Layer.provideMerge(BunHttpServer.layerTest),
)
```

[`http.test.ts`](../../examples/parcel/http.test.ts) follows a parcel so to its delivery. Its other tests put a function
in the place of the server, to give the page a refusal, a failure for now and a connection that hangs:

```ts
/** A client whose requests reach no server: `answer` stands for it. */
const standIn = (answer: Parameters<typeof HttpClient.make>[0]) =>
  HttpClient.mapRequest(HttpClient.make(answer), HttpClientRequest.prependUrl('http://server'))
```

## Where the two screens differ

The two screens follow an entity in the same way, make a request id in the same way, and tell a lost request from a
refused one in the same way. They differ where their requirements do:

| | The parcel's page | The seat's screen |
| --- | --- | --- |
| A request with no answer | is tried four times, then kept until the customer sends it again. It carries a payment, so the customer decides | is sent again each second for half a minute, then given up. The reading that follows shows whether the seat is confirmed |
| Readings while a message is under way | go on, since the parcel changes by itself meanwhile | stop, and start again after the reply. So the screen never shows a reading older than its own message |
| The wait of a reading | is bounded by the boundary, for a proxy in between, and by the client, for a phone that loses its network | is not bounded, so a connection that dies in silence is noticed by the browser alone |
| A lost connection | keeps what the page read, and says that it may be old | shows that the seat is being read, since the screen has nothing else to show |
| An entity that is not there | ends the following, since the address of the page comes with the parcel | is waited for, with a reading past the step 0, which is answered at the creation |
| The client | is a service with the screen's own two calls and one error, so a test writes a server in a few lines | is the client derived from the contract, since the screen has one message |

Start from the parcel's page. Take a choice of the seat's where the requirement is the seat's.

**The library ships no client for a browser.** What the two screens share is a subscription of some fifteen lines, a
request id of one line, and the sorting of the errors of HTTP. The rest is a choice of each application.

## The rules, in one list

1. **The screen and the entity share schemas**, and no program. No schema a browser shares holds a sender.
2. **Following an entity is a subscription whose key holds the step shown.** It ends with the next reading, or with the
   loss of the connection, which the screen shows.
3. **The boundary bounds how long a reading waits**, and answers then with the reading that stands. The client gives up
   each request after a time, longer for that one.
4. **A request id is made of a random name in the flags and a count in the state.** Each try of a request carries its
   id.
5. **A request with no answer, or answered `Suspended`, is kept and sent again as it was**, within the `keep` of the
   deploy.
6. **A request that the server refuses, or an answer that the page cannot read, stops the page**, which asks to be
   loaded again.
7. **The screen shows the actions of the projection**, and a control sends what was drawn beside it. The entity decides.
8. **What is typed is checked with the shared schema** before it is sent.
