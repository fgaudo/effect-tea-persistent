/**
 * The orders on the runtime, and the question the stored states could not answer: which of them nobody paid.
 * The read model is the projection, written in each step's transaction, and `unpaidUntil` is the index a query
 * reads it by.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as Schema from 'effect/Schema'
import { SqlClient } from 'effect/sql'
import { launch } from '@fgaudo/effect-tea-persistent'
import type { IdempotencyKey } from '@fgaudo/effect-tea-persistent/program'
import { Mailer, order, Payments, Warehouse } from './order.ts'
import { statusReport } from './report.ts'

const ada = { _tag: 'Customer', id: 'ada' } as const
/** A limit no reading of this test reaches: a reading says how many rows it takes. */
const all = 100

/** The world the orders act on, which answers and records nothing: this test only reads states. */
const world = Layer.mergeAll(
  Layer.succeed(Payments, Payments.of({ charge: () => Effect.succeed('ch_1'), refund: () => Effect.void })),
  Layer.succeed(Warehouse, Warehouse.of({ prepare: () => Effect.void })),
  Layer.succeed(Mailer, Mailer.of({ send: () => Effect.void })),
)

/** The rows of the outbox the orders wrote, by order and in the order of their steps, as a reader of it reads them. */
const outbox = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  return yield* sql<{ id: string; step: number; kind: string; version: number; message: string | null; projection: string }>`
    SELECT id, step, kind, version, message, projection FROM effecttea_outbox WHERE name = 'Order' ORDER BY id, step
  `
})

const database = <A, E>(test: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.runPromise(
    Effect.scoped(test).pipe(
      Effect.provide(SqliteClient.layer({ filename: ':memory:' })),
      Effect.orDie,
    ),
  )

test('a query finds the orders nobody paid, and leaves out the one that was', () =>
  database(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch()
    const orders = yield* Effect.provide(runtime.deploy(order, { keep: 'forever' }), world)

    for (const id of ['o-1', 'o-2', 'o-3']) {
      yield* orders.create(id, {
        flags: { totalInCents: 1_000 },
        requestId: `c-${id}`,
        sender: ada,
      })
    }
    yield* orders.send('o-2', { _tag: 'PayRequested', payment: 'card-1' }, { requestId: 'p-2', sender: ada })
    yield* runtime.settled
    expect((yield* orders.read('o-2'))?.projection).toMatchObject({ status: 'Paid', deadline: null })

    // Every order is created with half an hour to pay: the ones still awaiting it are the ones to chase.
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    const unpaid = yield* orders.query({
      limit: all,
      where: [{ index: 'unpaidUntil', is: '<=', value: now + 3_600_000 }],
      order: { index: 'unpaidUntil' },
    })
    expect(unpaid.map(({ id }) => id)).toEqual(['o-1', 'o-3'])
    expect(unpaid[0]?.projection).toMatchObject({ status: 'AwaitingPayment', canPay: true })
    // A page reads on from the last row of the page before, by the index it orders by and then by the id.
    const firstPage = yield* orders.query({ limit: 1, order: { index: 'unpaidUntil' } })
    const secondPage = yield* orders.query({ limit: 2, order: { index: 'unpaidUntil' }, after: firstPage.at(-1) })
    expect([...firstPage, ...secondPage].map(({ id }) => id)).toEqual(['o-2', 'o-1', 'o-3'])

    // Nobody is late yet, and the order that was paid holds no deadline to be found by.
    expect(yield* orders.query({ limit: all, where: [{ index: 'unpaidUntil', is: '<=', value: now }] })).toEqual([])
    expect((yield* orders.query({ limit: all, where: [{ index: 'unpaidUntil', is: '=', value: null }] })).map(({ id }) => id))
      .toEqual(['o-2'])
    expect((yield* orders.query({ limit: all, where: [{ index: 'unpaidUntil', is: '<>', value: null }] })).map(({ id }) => id))
      .toEqual(['o-1', 'o-3'])
    // An order against no value finds nothing, as in SQL.
    expect(yield* orders.query({ limit: all, where: [{ index: 'unpaidUntil', is: '<', value: null }] })).toEqual([])

    // How many orders await their payment, and what they owe, are read off a page of the query: the paid order is
    // left out by its null.
    const owing = yield* orders.query({ limit: all, where: [{ index: 'owedInCents', is: '<>', value: null }] })
    expect(owing.map(({ id }) => id)).toEqual(['o-1', 'o-3'])
    expect(owing.reduce((total, { projection }) => total + projection.totalInCents, 0)).toBe(2_000)
  }))))

test("the payment provider is given the digest of the charge's key", () =>
  database(Effect.scoped(Effect.gen(function*() {
    const charged = yield* Deferred.make<IdempotencyKey>()
    // It answers no charge, so the test reads the charge under way.
    const payments = Layer.succeed(
      Payments,
      Payments.of({
        charge: ({ idempotencyKey }) => Effect.andThen(Deferred.succeed(charged, idempotencyKey), Effect.never),
        refund: () => Effect.void,
      }),
    )
    const runtime = yield* launch()
    const orders = yield* Effect.provide(runtime.deploy(order, { keep: 'forever' }), Layer.merge(world, payments))
    yield* orders.create('o-1', { flags: { totalInCents: 1_000 }, requestId: 'c-1', sender: ada })
    yield* orders.send('o-1', { _tag: 'PayRequested', payment: 'card-1' }, { requestId: 'p-1', sender: ada })
    const given = yield* Deferred.await(charged)
    expect(given).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // What an operator asks the provider by.
    const work = (yield* orders.inspect('o-1'))?.work
    expect(work).toMatchObject([{ key: { name: 'charge' }, idempotencyKey: given }])
  }))))

test('the warehouse is told which order it prepares, and reports the shipment to it', () =>
  database(Effect.scoped(Effect.gen(function*() {
    const prepared: Array<string> = []
    const warehouse = Layer.succeed(
      Warehouse,
      Warehouse.of({ prepare: ({ id }) => Effect.sync(() => void prepared.push(id)) }),
    )
    const runtime = yield* launch()
    const orders = yield* Effect.provide(runtime.deploy(order, { keep: 'forever' }), Layer.merge(world, warehouse))
    yield* orders.create('o-1', { flags: { totalInCents: 1_000 }, requestId: 'c-1', sender: ada })
    yield* orders.send('o-1', { _tag: 'PayRequested', payment: 'card-1' }, { requestId: 'p-1', sender: ada })
    yield* runtime.settled
    expect(prepared).toEqual(['o-1'])
    const shipped = { requestId: 's-1', sender: { _tag: 'Warehouse' } } as const
    yield* orders.send(prepared[0]!, { _tag: 'ShipmentReported', tracking: 't-1' }, shipped)
    expect((yield* orders.read('o-1'))?.projection.status).toBe('Shipped')
  }))))

test('what an order wrote to the outbox is what another system learns of it, step by step', () =>
  database(Effect.scoped(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch()
    const orders = yield* Effect.provide(runtime.deploy(order, { keep: 'forever', outbox: true }), world)

    yield* orders.create('o-1', {
      flags: { totalInCents: 1_000 },
      requestId: 'c-o-1',
      sender: ada,
    })
    yield* orders.send('o-1', { _tag: 'PayRequested', payment: 'card-1' }, { requestId: 'p-1', sender: ada })
    yield* runtime.settled

    // The outbox has a row for the creation and for each step that changed the projection: the request to pay, the
    // charge coming back, and the warehouse told, which changed only `canCancel`. Each row holds the message its step
    // handled, the projection the step left, and the version that wrote it.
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
    expect(rows.every(({ version }) => Number(version) === 1)).toBe(true)
    // A reader inside the application decodes a row by the program's own schema.
    const shown = Schema.decodeUnknownSync(Schema.fromJsonString(order.schemas.projection))(rows.at(-1)?.projection)
    expect(shown).toEqual((yield* orders.read('o-1'))!.projection)
    // `step` numbers every write of the entity, so the writes that changed no projection left gaps.
    expect(rows.map(({ step }) => Number(step))).toEqual([1, 2, 4, 6])

    // The library deletes no row of the outbox, not even in a sweep. A reader deletes by key the
    // rows it handled.
    yield* orders.sweep
    expect(yield* outbox).toHaveLength(rows.length)
    yield* sql`DELETE FROM effecttea_outbox WHERE name = 'Order' AND id = 'o-1' AND step = ${rows[0]?.step ?? 0}`
    expect(yield* outbox).toEqual(rows.slice(1))
  }))))

test('a report built from the outbox counts the orders that ever reached each status, those that left it too', () =>
  database(Effect.scoped(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch()
    const orders = yield* Effect.provide(runtime.deploy(order, { keep: 'forever', outbox: true }), world)
    const report = yield* statusReport

    for (const id of ['o-1', 'o-2', 'o-3', 'o-4']) {
      yield* orders.create(id, {
        flags: { totalInCents: 1_000 },
        requestId: `c-${id}`,
        sender: ada,
      })
    }
    for (const id of ['o-2', 'o-3']) {
      yield* orders.send(id, { _tag: 'PayRequested', payment: 'card-1' }, { requestId: `p-${id}`, sender: ada })
    }
    yield* orders.send('o-4', { _tag: 'CancelRequested' }, { requestId: 'x-o-4', sender: ada })
    yield* runtime.settled

    // A reader that crashes after its writes, as a crash before the commit leaves it: the store and the outbox stay
    // as they were, so the next reader handles the same rows.
    const written = yield* outbox
    const crashed = sql.withTransaction(Effect.andThen(report.record(3), Effect.fail('crash')))
    expect(yield* Effect.exit(crashed)).toEqual(Exit.fail('crash'))
    expect(yield* report.counts).toEqual({})
    expect(yield* outbox).toEqual(written)
    while ((yield* report.record(3)) > 0) {}
    expect(yield* outbox).toEqual([])

    // The orders paid went through `Charging`, which none of them shows any more.
    const inStatus = (value: string) =>
      Effect.map(orders.query({ limit: all, where: [{ index: 'status', is: '=', value }] }), (rows) => rows.map(({ id }) => id))
    expect(yield* inStatus('Paid')).toEqual(['o-2', 'o-3'])
    expect(yield* inStatus('Charging')).toEqual([])
    expect(yield* report.counts).toEqual({ AwaitingPayment: 4, Charging: 2, Paid: 2, Cancelled: 1 })

    // A later step writes its row, which the next reading handles. The order cancelled is still counted as created.
    yield* orders.send('o-1', { _tag: 'CancelRequested' }, { requestId: 'x-o-1', sender: ada })
    yield* runtime.settled
    while ((yield* report.record(3)) > 0) {}
    expect(yield* report.counts).toEqual({ AwaitingPayment: 4, Charging: 2, Paid: 2, Cancelled: 2 })
  }))))
