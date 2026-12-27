# The outbox

This page tells other systems what an entity did. Its code is [`examples/order`](../../examples/order), an order that is
paid, charged and shipped, with a dashboard that counts the orders that reached each status. `bun test` runs it. Read
the guide's [first page](README.md) before it: this page uses its words for a step, a projection and the boundary. The
words in bold are defined in [`glossary.md`](../glossary.md), and [`design.md`](../design.md#publishing-what-happened)
is the specification behind each rule.

## Contents

- [The requirement](#the-requirement)
- [A deploy with the outbox](#a-deploy-with-the-outbox)
- [What a row holds](#what-a-row-holds)
- [One reader, which deletes what it handled](#one-reader-which-deletes-what-it-handled)
- [No order across entities](#no-order-across-entities)
- [The rules, in one list](#the-rules-in-one-list)

## The requirement

A dashboard shows how many orders ever reached each status: how many were created, and how many were paid, cancelled or
shipped. It may miss no order, and a crash of its reader may lose nothing it was told.

An order shows the status it is in, and not those it left. So the dashboard asks about a past, which only the outbox
holds. **A question on what the entities show now needs no outbox.** How many orders are in each status now is [a query
of the application](rows.md#rows-and-entities-in-one-query), in the same database. The outbox is for a past, for a store
outside that database, and for a table with an index that the runtime's own cannot have, as of the words of a text.

## A deploy with the outbox

The order declares nothing to send. Its deploy asks for the **outbox**:

```ts
const orders = yield* Effect.provide(runtime.deploy(order, { keep: 'forever', outbox: true }), world)
```

From then on the creation of an order, and each step that changes its projection, writes a row of the table
`effecttea_outbox` in the step's own transaction. So a row is written exactly when its step commits, and no row
tells of a step that did not. A program deployed without the option writes no row.

A program that turns the outbox on later has no row of what happened before, and nothing else holds it. A store that
begins at what the entities show now is filled from a `query` of every entity, once the deploy with the outbox is done.
A row found bears the `step` of its projection, as a row of the outbox does. The store keeps the `step` of what it holds
of each entity, and passes over a row of either kind that is not past it.

A step writes a row only where the projection it leaves differs from the one before, compared as canonical JSON. A step
that changes nothing callers read writes none. Nor does a rejected message, a deploy, or `reindex`. **A fact that must
reach another system is shown in the projection.** So [an audit](#what-a-row-holds) shows a field that every step
changes. The booking's inventory shows what happens otherwise: confirming seats moves them from held to sold and leaves
`available` where it was, so no row tells of the sale.

## What a row holds

A row is keyed by the program's `name`, the entity's `id` and its `step`. `step` counts the entity's writes, its
creation the first, so a write that changed no projection leaves a gap. An operation's completion and a timer's firing
are written more than once, so two steps say which row is later, and never how many messages lie between. `kind` is
`Creation`, `Inbound` or `Internal`. `message` is the JSON of the message the step handled, and null for a creation.
`projection` is the JSON of the projection the step left, the public contract of the entity. `version` is the version of
the program that wrote both, and `written_at` the step's time in milliseconds. No column says who sent the message. A
program whose readers must know who did what keeps the sender in its state, from `meta.from`, and shows it in its
projection. `init` is given `meta.from` too, so the state can hold who asked for the entity.

**These columns stay as they are in [every release of the library](../design.md#a-new-release-of-the-library).** A
release may add a column, so a reader names those that it reads. It may add a `kind` too, of a row that only a call new
in that release writes.

**An audit needs a row for every step, so its projection changes at every step.** The state holds who sent the last
message, and a count that each step raises, and the projection shows both. `init` writes the first sender and
the first count. One function, given `meta.from`, writes the new ones after every branch of `update`, as `isRejected`
allows in the guide's
[value that changes while it is told](README.md#a-value-that-changes-while-it-is-told). The row holds the message and
the time by itself.

After an order is created and paid, its rows read:

```ts
const rows = yield* outbox
expect(rows.map(({ kind, message, projection }) => [
  kind,
  message === null ? null : (JSON.parse(message) as { _tag: string })._tag,
  (JSON.parse(projection) as { status: string }).status,
])).toEqual([
  ['Creation', null, 'AwaitingPayment'],
  ['Inbound', 'PayRequested', 'Charging'],
  ['Internal', 'ChargeSucceeded', 'Paid'],
  ['Internal', 'WarehouseTold', 'Paid'],
])
```

Here `outbox` is the test's own query of the table, by `id` and `step`. The step that tells the warehouse changes
only `canCancel`, and writes a row all the same, since the projection changed.

## One reader, which deletes what it handled

The library never deletes a row of the outbox, and a sweep does not either. A reader deletes by key the rows
it handled, with its own SQL. The report of [`report.ts`](../../examples/order/report.ts) keeps each status that an
order reached in a table of its own, beside the library's, and fills it from the outbox:

```ts
record: (limit: number) =>
  sql.withTransaction(Effect.gen(function*() {
    const rows = yield* Effect.flatMap(
      sql`SELECT id, step, projection FROM effecttea_outbox WHERE name = ${order.name} ORDER BY id, step LIMIT ${limit}`,
      Schema.decodeUnknownEffect(Rows),
    )
    for (const { id, step, projection } of rows) {
      const { status } = yield* Schema.decodeUnknownEffect(Shown)(JSON.parse(projection))
      yield* sql`
        INSERT INTO order_reached (id, status) VALUES (${id}, ${status}) ON CONFLICT (id, status) DO NOTHING
      `
      yield* sql`DELETE FROM effecttea_outbox WHERE name = ${order.name} AND id = ${id} AND step = ${step}`
    }
    return rows.length
  })).pipe(Effect.orDie),
```

`Shown` is the reader's own schema of the part of the projection it reads, here `{ status }`. A reader that wants the
projection whole parses it and decodes it with the program's schema, `order.schemas.projection`.

**A row is as its `version` wrote it, and the runtime migrates no row of the outbox.** So a deploy that changes the
projection leaves rows of two shapes. `versionOf(program)`, of `@fgaudo/effect-tea-persistent/program`, gives the
version that a program writes, and so tells a reader the rows of its own version. The report of
[`examples/parcel`](../../examples/parcel/deliveries.ts) reads a parcel's weight, which the first version wrote in
kilograms. It gives an older row to the function by which the program's own [migration](schemas.md) reads a projection:

```ts
/** A view as this version writes it. The rows of the first version hold kilograms, and the runtime migrates no row. */
const viewOf = (version: number, projection: string): Json => {
  const view = JSON.parse(projection) as Json
  return version === versionOf(parcel) ? view : fromFirstVersion.projection(view)
}
```

Its `SELECT` reads the column `version` beside the others. With a third version of the parcel, a row of the first passes
through two migrations, and a row of the second through one. A reader may also empty the outbox before the deploy that
changes the projection, and then finds rows of one version alone.

On PostgreSQL `@effect/sql-pg` gives the integers of a row, as `step` and `version`, as a `bigint`. A reader there turns
them to numbers with `Number` before it decodes or compares them, since a `bigint` never equals a number by `===`.

Nothing tells a reader that a row was written, so a reader reads at an interval it chooses. The server of
[`examples/parcel`](../../examples/parcel/server.ts) reads every five seconds, and reads again at once after a full
page. A report that may miss no row reads until none is left before it adds up.

The store and the deletes commit in one transaction. A crash before the commit leaves both as they were, and the
next reading handles the same rows, so a row is written to the store exactly once. A reader whose store is outside
the database deletes a row only once its store holds it, and is told at least once. A reader reads a program's rows
alone: two readers at once would each handle the same row. A reader that stops leaves the rows where they are, and
the table grows until it reads again.

Within its transaction the reader waits for nothing a step does. The transaction may hold the database's one
connection, as on SQLite, and a step's commit waits for that connection.

## No order across entities

The rows of one entity are in the order of its steps, by `step`. No order holds across entities: a row of one order
written before a row of another may be read after it. The report needs neither order, since it counts an order once in
each status. A store of the last status of each order would need the first. A reader that needs an effect after its
cause in another entity waits for the cause, or reads the cause's projection, which a row holds whole.

## The rules, in one list

1. **A program deployed with `outbox: true` writes a row for each creation and each step that changes the
   projection**, in the step's own transaction.
2. **A fact that must reach another system is shown in the projection.**
3. **The rows of one entity are in the order of their `step`**, and no order holds across entities.
4. **The library never deletes a row.** The reader deletes by key the rows it handled, in the transaction that
   writes its store.
5. **The library migrates no row.** A reader knows the rows of its own version by `versionOf`, and reads the older ones
   as their version wrote them.
6. **What the entities show now is read by a query on them.** The outbox is for a past, for a store outside the
   database, or for a table with an index of the application's own.
