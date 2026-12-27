# Items

This page holds a list of items inside an entity, each with work of its own. Its code is
[`examples/cart`](../../examples/cart), a cart that holds a line for each article, which `bun test` runs. Read the
guide's [first page](README.md) before it: this page uses its words for a state, `work`, a key and an operation.
The words in bold are defined in [`glossary.md`](../glossary.md), and
[`design.md`](../design.md#keys-with-a-parameter) is the specification behind each rule.

## Contents

- [The requirement](#the-requirement)
- [Where an item goes](#where-an-item-goes)
- [The cart holds its lines](#the-cart-holds-its-lines)
- [A message names its line](#a-message-names-its-line)
- [A key with a parameter](#a-key-with-a-parameter)
- [An answer names its line](#an-answer-names-its-line)
- [A rule across the lines is one step](#a-rule-across-the-lines-is-one-step)
- [A line leaves the cart once its work has ended](#a-line-leaves-the-cart-once-its-work-has-ended)
- [Rehearsing a cart](#rehearsing-a-cart)
- [Finding the carts that hold an article](#finding-the-carts-that-hold-an-article)
- [What many lines cost](#what-many-lines-cost)
- [The rules, in one list](#the-rules-in-one-list)

## The requirement

A shop sells articles by the unit. The requirement, as the business writes it:

- A customer adds an article to a cart with a quantity, once per article.
- The stock of an article is reserved as soon as it is added.
- A customer removes an article whose stock is reserved, or was refused. The stock reserved is released first.
- A customer checks the cart out. Each article is then sold, and one whose reservation is under way is sold when
  the reservation is made.

## Where an item goes

A line of a cart is an entity of its own, or a value in the cart's state. One question decides: does a rule hold
across the item and the rest within one step?

The checkout is such a rule. In the step that checks the cart out, every reserved line is sold, and no line is
added after it. Were each line an entity, the checkout would reach a line by a request after the cart's step. A
customer could remove a reserved line in between, and the cart would count as sold a stock already released. So a
line is inside the cart.

An item is an entity of its own when no such rule holds, when others address it by itself, or when its entity
would hold more than one step should write. A concern that two programs share is an entity too, as a payment that
an order and a subscription both take. An entity has its own name, its own rows and its own migrations, and each
program talks to it by a request ([entities that talk](../design.md#entities-that-talk)).

The library has no third place. An item inside an entity is a value of the state, the program's `update` steps
it, and its work is held under a **key** with a parameter. effect-tea gives a screen children, since a child there
brings a view, commands and subscriptions that its parent would map by hand. An entity has none of the three to
map, since its work is data that `work` lists.

## The cart holds its lines

The cart keeps its lines in a record by article. A line is a state machine, with a state for each stage of its
stock:

```ts
const Line = Schema.Union([
  // Only the reservation's answer leaves it: a removal meanwhile is rejected.
  Schema.TaggedStruct('Reserving', { quantity: Quantity }),
  Schema.TaggedStruct('Reserved', { quantity: Quantity, reservation: Schema.String }),
  Schema.TaggedStruct('Unavailable', { quantity: Quantity }),
  // Only the release's answer leaves it, and the line leaves the cart in that step.
  Schema.TaggedStruct('Releasing', { quantity: Quantity, reservation: Schema.String }),
  // Checked out while its reservation was under way: the answer decides whether it is sold.
  Schema.TaggedStruct('Selling', { quantity: Quantity }),
  Schema.TaggedStruct('Sold', { quantity: Quantity, reservation: Schema.String }),
])
type Line = typeof Line.Type

const State = Schema.Struct({
  phase: Schema.Literals(['Open', 'CheckedOut']),
  // By article: an article is in the cart once.
  lines: Schema.Record(Schema.String, Line),
})
```

Three functions of the cart's module read a line, write one and take one out:

```ts
// The line of an article, or none: `hasOwn`, since an article may be named as a property every object has.
const lineOf = (state: State, sku: string): Line | undefined =>
  Object.hasOwn(state.lines, sku) ? state.lines[sku] : undefined

const put = (state: State, sku: string, line: Line): State => ({ ...state, lines: { ...state.lines, [sku]: line } })

const drop = (state: State, sku: string): State => ({ ...state, lines: Record.remove(state.lines, sku) })
```

A line starts when the cart puts the line's first state in the record:

```ts
// An article already in the cart is a line already, whose quantity this cart never changes.
case 'ItemAdded':
  return state.phase === 'Open' && lineOf(state, message.sku) === undefined
    ? put(state, message.sku, { _tag: 'Reserving', quantity: message.quantity })
    : reject
```

The cart lets an article come back once its line has left, since the record forgets a line that left. An id that
is used once is kept in the state beside the record.

## A message names its line

A message to a line is a message to the cart that carries the article:

```ts
const Sku = Schema.String.check(Schema.isPattern(/^[\w-]+$/))

const Inbound = Schema.Union([
  Schema.TaggedStruct('ItemAdded', { sku: Sku, quantity: Quantity }),
  Schema.TaggedStruct('RemoveRequested', { sku: Sku }),
  Schema.TaggedStruct('CheckoutRequested', {}),
])
```

The cart's `update` finds the line, and decides from the line's state. A line that is not in the cart rejects
what it is sent, and so does a line whose state does not take the message:

```ts
case 'RemoveRequested': {
  const line = lineOf(state, message.sku)
  // A reserved line releases its stock first, and leaves the cart with the release's answer.
  return line?._tag === 'Reserved'
    ? put(state, message.sku, { ...line, _tag: 'Releasing' })
    : line?._tag === 'Unavailable'
    ? drop(state, message.sku)
    : reject
}
```

## A key with a parameter

A key holds one piece of work, and a cart reserves the stock of many lines at once. So the cart declares each
key with a parameter, the article:

```ts
// A key for each kind of work a line holds, with the line's article as its parameter.
keys: [key('reserve', Schema.String), key('release', Schema.String)],
```

`key(name, schema)` declares a key with a parameter, and the schema says what a parameter is. Under such a key,
`work` returns a list of pairs, each a parameter and its work:

```ts
// Under a key with a parameter, the work is a pair for each line that holds some: its article, and its operation.
work: (state) => {
  const lines = Object.entries(state.lines)
  return {
    reserve: lines.flatMap(([sku, line]) =>
      line._tag === 'Reserving' || line._tag === 'Selling'
        ? [[sku, Operation.cases.Reserve.make({ sku, quantity: line.quantity })] as const]
        : []
    ),
    release: lines.flatMap(([sku, line]) =>
      line._tag === 'Releasing'
        ? [[sku, Operation.cases.Release.make({ sku, reservation: line.reservation })] as const]
        : []
    ),
  }
},
```

The runtime treats a pair as it treats a key without a parameter. A new pair starts its work, a pair that stays
keeps its work, and a missing pair ends it. Two parameters are one when they encode alike, and two pieces of work
under one parameter are a defect. A line holds one reservation at most, so the article tells the reservations
apart. A parameter is any value its schema encodes to JSON. A number stays a number where the state keys its
record by a string, and an item named by two ids takes a struct of both. A timer goes under such a key as an
operation does, as the pair `[sku, timer(at, message)]`, and its message carries the article too.

## An answer names its line

A runner sees its operation and the id of its entity, and never the state. Nor is it told the key its work is under,
though an idempotency key holds it as text, for a service and not for the runner to read. So an operation carries the
article:

```ts
// A runner sees its operation and never the state, so an operation carries the article its answer names.
const Operation = Schema.TaggedUnion({
  Reserve: { sku: Schema.String, quantity: Quantity },
  Release: { sku: Schema.String, reservation: Schema.String },
})
```

The runner gives the article back in its answer, a refusal of the stock too:

```ts
const reserve = Effect.fn('Reserve')(
  function*({ sku, quantity }: Extract<Operation, { _tag: 'Reserve' }>, { idempotencyKey }: IdempotentRunnerMeta) {
    const stock = yield* Stock
    const reservation = yield* stock.reserve({ sku, quantity, idempotencyKey })
    return { _tag: 'StockReserved', sku, reservation } satisfies Internal
  },
  (reserving, { sku }) => Effect.orElseSucceed(reserving, (): Internal => ({ _tag: 'StockRefused', sku })),
)
```

The **idempotency key** holds the key's name and its parameter, so the reservations of two lines never share one:

```ts
// The idempotency key holds the key's name and its parameter, so two lines never share one.
expect<string | null>((yield* basket.pending('reserve', 'pen')).idempotencyKey)
  .toBe('["Cart","cart-1",["reserve","pen"],2,"in-rehearsal"]')
```

The key ends with the id of the database. A rehearsal writes `in-rehearsal` in its place.

An answer reaches `update` only while its pair is in `work(state)`, in the **incarnation** that sent it. So an
answer for a line that holds no such work cannot arrive, and the cart answers it with a defect:

```ts
case 'StockReserved': {
  const line = lineOf(state, message.sku)
  return line?._tag === 'Reserving'
    ? put(state, message.sku, { ...line, _tag: 'Reserved', reservation: message.reservation })
    : line?._tag === 'Selling'
    ? put(state, message.sku, { ...line, _tag: 'Sold', reservation: message.reservation })
    : defect('a reservation was made while nothing was reserving')
}
```

The runtime gives an answer to `update` by the key and the incarnation of its run, and reads no article in the
message. So a runner answers with the article of its own operation, and nothing checks that it does. A line removed
and added again reserves anew, under another incarnation and so under another idempotency key.

## A rule across the lines is one step

The checkout is a fact of the cart's that every line takes, in the step that takes it:

```ts
// One step sells every reserved line and closes the cart, so no removal comes between the two.
case 'CheckoutRequested':
  return state.phase === 'Open'
    ? { phase: 'CheckedOut', lines: Record.map(state.lines, checkedOut) }
    : reject
```

`checkedOut` is a function from a line to a line, which `update` applies to each:

```ts
// The checkout, as each line takes it: a reserved line is sold, and one still reserving is sold by its answer.
const checkedOut = (line: Line): Line =>
  line._tag === 'Reserved'
    ? { ...line, _tag: 'Sold' }
    : line._tag === 'Reserving'
    ? { ...line, _tag: 'Selling' }
    : line
```

A line that is reserving moves to `Selling`, which holds the same operation under the same key. Work is compared
by what is stored, so the reservation under way goes on, and its answer decides whether the line is sold. The
step reads the cart's phase and every line together, which is what holding a line inside the cart gives.

## A line leaves the cart once its work has ended

[An operation leaves the state only by its completion](README.md#an-operation-leaves-the-state-only-by-its-completion).
A step that takes a line out while the line's operation runs drops the operation's pair, and that is a defect. So
a reserved line that is removed first releases its stock in `Releasing`, and the release's answer takes the line
out:

```ts
case 'StockReleased':
  return lineOf(state, message.sku)?._tag === 'Releasing'
    ? drop(state, message.sku)
    : defect('stock was released while nothing was releasing it')
```

A line that is reserving cannot be removed, since only the reservation's answer leaves `Reserving`. A line whose
stock was refused holds no work, and leaves at once. A timer or a
[droppable operation](README.md#an-operation-that-acts-on-nothing-may-be-dropped) of an item ends with its pair,
whenever a step takes the item out.

The cart never cancels a reservation under way, so a line holds one operation at a time. An item that cancels an
operation under way holds two, the operation and its cancellation. Each leaves the state by its own answer, so the
item stays until both have answered, and its state says which one has. The runner of the first operation answers
a call that was cancelled too. An item taken out at the cancellation's answer alone would drop the first operation
while it runs. That is a defect on an internal message, which suspends the entity. The projection may leave the
item out as soon as the cancellation is confirmed.

## Rehearsing a cart

A rehearsal names the work of a line by its key and its parameter:

```ts
yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 2 })
const reserve = yield* rehearsal.pending('reserve', 'mug')
expect(reserve.work).toEqual({ _tag: 'Reserve', sku: 'mug', quantity: 2 })
yield* rehearsal.answer(reserve, { _tag: 'StockReserved', sku: 'mug', reservation: 'r-1' })
```

`pending`, `answer` and `fire` take the parameter after the key's name, and so does a world's `run`:

```ts
yield* rehearsal.send({ _tag: 'ItemAdded', sku: 'mug', quantity: 1 })
// A line reserving its stock cannot be removed: only the reservation's answer leaves that state.
expect(yield* rehearsal.send({ _tag: 'RemoveRequested', sku: 'mug' })).toMatchObject({ _tag: 'Rejected' })
yield* rehearsal.answer('reserve', 'mug', { _tag: 'StockReserved', sku: 'mug', reservation: 'r-1' })
yield* rehearsal.send({ _tag: 'RemoveRequested', sku: 'mug' })
expect((yield* rehearsal.state).lines['mug']?._tag).toBe('Releasing')
yield* rehearsal.answer('release', 'mug', { _tag: 'StockReleased', sku: 'mug' })
expect((yield* rehearsal.state).lines).toEqual({})
```

The cart's projection shows each line, with what a customer may do with it:

```ts
project: (state) => ({
  phase: state.phase,
  lines: Object.entries(state.lines).map(([sku, line]) => ({
    sku,
    status: line._tag,
    quantity: line.quantity,
    canRemove: line._tag === 'Reserved' || line._tag === 'Unavailable',
  })),
  canCheckout: state.phase === 'Open',
}),
```

## Finding the carts that hold an article

An article is recalled, and the shop must find the carts that hold it. An index of a program holds one value for each
entity, and a cart holds many articles. So the application asks by its own SQL, over the table where the runtime writes
what each entity shows. [Rows and entities in one query](rows.md#rows-and-entities-in-one-query) says what the table
holds. Each line of a cart becomes a row, by a function that each database has under a name of its own:

```ts
const lines = sql.onDialectOrElse({
  pg: () => sql`jsonb_array_elements(CAST(shown.projection AS JSONB) -> 'lines') AS line(value)`,
  orElse: () => sql`json_each(shown.projection, '$.lines') AS line`,
})
const found = yield* sql<{ id: string }>`
  SELECT shown.id FROM effecttea_projections AS shown CROSS JOIN ${lines}
  WHERE shown.name = ${cart.name} AND line.value ->> 'sku' = ${sku}
    AND line.value ->> 'status' IN ('Reserved', 'Sold')
  ORDER BY shown.id`
```

`IN` asks for a line in one of several stages, which a `query` by an index takes one at a time.

**A caller names the article, so its schema refuses what PostgreSQL cannot read.** [One such
text](rows.md#what-such-a-query-must-know) in one cart would fail the search of all the carts. `Sku` takes letters,
digits, `_` and `-` alone.

## What many lines cost

The cart's state holds every line. So each step of the cart writes every line, and `work` lists the work of every
line ([what a step costs](../design.md#persistence)). A cart of a few dozen lines is cheap. An item an entity
would hold by the thousand is an entity of its own.

## The rules, in one list

1. **An item is inside the entity when a rule holds across it and the rest within one step.** It is an entity of
   its own when others address it, when two programs share it, or when its entity would hold more than one step
   should write.
2. **An item inside an entity is a value of the state.** A message to it carries its id, and `update` finds it,
   steps it, and rejects a message to an item that is not there.
3. **The work of an item is under a key with a parameter**, the item's id, and `work` returns a pair for each item
   that holds some.
4. **An operation carries the id of its item**, since its runner is not told the key its work is under, and its answer
   names the item.
5. **An item leaves the state once its operations have ended**, since an operation leaves the state only by its
   completion. Its timers and its droppable operations end with it.
