/**
 * Deploys, rehearsed on the order: what a new version keeps of the work under way, and what it may not change.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Scheduler from 'effect/Scheduler'
import * as Schema from 'effect/Schema'
import * as SchemaTransformation from 'effect/SchemaTransformation'
import { SqlError } from 'effect/sql'
import { TestClock } from 'effect/testing'
import fc from 'fast-check'
import { booking } from './fixtures/booking.ts'
import { inventory } from './fixtures/inventory.ts'
import { Mailer, order, Payments, type Sender, Warehouse } from './fixtures/order.ts'
import { digestOf } from './machine.ts'
import {
  create,
  defect,
  type Entities,
  type IdempotencyKey,
  index,
  InvariantDefect,
  isTimer,
  type Json,
  key,
  type Meta,
  type Migration,
  noWork,
  operation,
  type Program,
  program as declare,
  reference,
  rejectWith,
  type Runner,
  send,
  timer,
  type Timer,
  type TypesOf,
  type Work,
} from './program.ts'
import { EntitySuspended, type Member, type Pending, rehearse, type World } from './rehearse.ts'
import { failure, together } from './rehearse.test_shared.ts'

const placedAt = DateTime.makeUnsafe('2026-10-30T10:00:00Z')

const ada: Sender = { _tag: 'Customer', id: 'ada' }

const asked = { flags: { order: { customer: 'ada', totalInCents: 4_200 } }, sender: ada }

const start = { ...asked, at: placedAt }

const warehouse: Sender = { _tag: 'Warehouse' }

const organizer = { _tag: 'Organizer' } as const

// A new version that gives an hour more to pay.
const patient: typeof order = {
  ...order,
  work: (state) => {
    const work = order.work(state)
    const deadline = work['payment-deadline']
    return deadline === undefined || !isTimer(deadline)
      ? work
      : { ...work, 'payment-deadline': timer(DateTime.add(deadline.at, { hours: 1 }), deadline.message) }
  },
}

// A new version that charges a cent more.
const greedy: typeof order = {
  ...order,
  work: (state) => {
    const work = order.work(state)
    const charge = work['charge']
    return charge === undefined || isTimer(charge) || !('_tag' in charge) || charge._tag !== 'Charge'
      ? work
      : { ...work, charge: { ...charge, totalInCents: charge.totalInCents + 1 } }
  },
}

describe('a deploy', () => {
  test('keeps a charge under way it returns the same, under the same idempotency key', () =>
    Effect.runPromise(rehearse(
      order,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
        const before = yield* rehearsal.pending('charge')
        yield* rehearsal.deploy(patient)
        const after = yield* rehearsal.pending('charge')
        expect(after.idempotencyKey).toBe(before.idempotencyKey)
        expect(yield* rehearsal.answer(before, { _tag: 'ChargeSucceeded', charge: 'ch-1' })).toBe('Delivered')
      }),
    )))

  // The order holds no operation, so the new version meets it at its next transaction, as in the runtime: here the
  // time of the deadline stored, where the activation arms the deadline moved and the old one's firing is dropped.
  test('arms a deadline it moves again, as new work, at the entity\'s next transaction', () =>
    Effect.runPromise(rehearse(
      order,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        const before = yield* rehearsal.pending('payment-deadline')
        yield* rehearsal.deploy(patient)
        expect(yield* rehearsal.pending('payment-deadline')).toEqual(before)
        expect(yield* rehearsal.fire(before)).toBe('Dropped')
        const after = yield* rehearsal.pending('payment-deadline')
        expect(after.incarnation).toBe(before.incarnation + 1)
        expect(isTimer(after.work) && isTimer(before.work) && DateTime.Equivalence(
          after.work.at,
          DateTime.add(before.work.at, { hours: 1 }),
        )).toBe(true)
        expect(yield* rehearsal.fire(after)).toBe('Delivered')
        expect(yield* rehearsal.state).toMatchObject({ _tag: 'Cancelled', reason: 'Unpaid' })
      }),
    )))

  test('that changes a charge under way is a defect, which fails the scenario', async () => {
    const exit = await Effect.runPromiseExit(rehearse(
      order,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
        yield* rehearsal.deploy(greedy)
      }),
    ))
    const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    const reason = cause instanceof EntitySuspended ? cause.cause : null
    expect(reason instanceof InvariantDefect && reason.reason)
      .toBe("the program changed the operation under 'charge' before its completion")
  })

  test('that drops a charge under way, or delivers it otherwise, is a defect, which fails the scenario', async () => {
    const forgetful: typeof order = {
      ...order,
      work: (state) => {
        const { charge: _, ...rest } = order.work(state)
        return rest
      },
    }
    const charge = { ...order.operations.Charge, delivery: 'Idempotent' }
    const plain = { ...order, operations: { ...order.operations, Charge: charge } } as typeof order
    const reasons: Array<unknown> = []
    for (const next of [forgetful, plain]) {
      const exit = await Effect.runPromiseExit(rehearse(
        order,
        start,
        Effect.fnUntraced(function*(rehearsal) {
          yield* rehearsal.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
          yield* rehearsal.deploy(next)
        }),
      ))
      const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
      const reason = cause instanceof EntitySuspended ? cause.cause : null
      reasons.push(reason instanceof InvariantDefect ? reason.reason : reason)
    }
    expect(reasons).toEqual([
      "the program dropped the operation under 'charge' before its completion",
      "the program changed how the operation under 'charge' is delivered before its completion",
    ])
  })

  // The program is not the machine's: what follows a deploy is the deployed program's, its schemas too.
  test('runs what follows it by the program deployed, whose schemas a message is checked by', async () => {
    const strict: typeof order = {
      ...order,
      schemas: { ...order.schemas, inbound: order.schemas.inbound.check(Schema.makeFilter(() => 'nothing is taken')) },
    }
    const exit = await Effect.runPromiseExit(rehearse(
      order,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.deploy(strict)
        yield* rehearsal.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
      }),
    ))
    const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    expect(cause instanceof InvariantDefect && cause.reason).toStartWith('the inbound message does not encode')
  })

  test('that changes a charge is taken once the charge has completed', () =>
    Effect.runPromise(rehearse(
      order,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
        yield* rehearsal.answer('charge', { _tag: 'ChargeSucceeded', charge: 'ch-1' })
        yield* rehearsal.deploy(greedy)
        expect((yield* rehearsal.projection).status).toBe('Paid')
      }),
    )))
})

describe('a program that cannot run as written', () => {
  const reasonOf = (exit: Exit.Exit<unknown>) => {
    const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    return cause instanceof InvariantDefect ? cause.reason : null
  }
  const acted: Array<string> = []
  const rehearsed = (program: typeof order) =>
    rehearse(
      program,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        acted.push('ran')
        yield* rehearsal.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
      }),
    )

  test('is refused before its scenario runs, as the runtime refuses it', async () => {
    const refused: ReadonlyArray<readonly [typeof order, string]> = [
      [{ ...order, name: '' as typeof order.name }, "the program '' has an empty name"],
      [
        { ...order, indexes: { ...order.indexes, 'not a word': index.string(() => null) } as typeof order.indexes },
        "the program 'Order' has an index 'not a word' whose name is not a word",
      ],
    ]
    for (const [program, reason] of refused) {
      expect(reasonOf(await Effect.runPromiseExit(rehearsed(program)))).toBe(reason)
    }
    expect(acted).toEqual([])
  })

  test('is refused where a rehearsal deploys it', async () => {
    const exit = await Effect.runPromiseExit(rehearse(
      order,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.deploy({ ...order, indexes: { ...order.indexes, 'not a word': index.string(() => null) } as typeof order.indexes })
      }),
    ))
    expect(reasonOf(exit)).toBe("the program 'Order' has an index 'not a word' whose name is not a word")
  })

  // A process that died would leave the at-most-once operation `unknown`.
  test('is refused at a deploy before the process dies, and so is one under another name', () => {
    const mail = declare({
      state: Schema.Struct({ mail: Schema.String }),
      flags: Schema.Null,
      inbound: Schema.Never,
      internal: Schema.String,
      operation: Schema.TaggedStruct('Send', {}),
      projection: Schema.String,
    })({
      name: 'Mail',
      keys: ['send'],
      init: () => ({ mail: 'sending' }),
      update: (mail) => () => ({ mail }),
      work: ({ mail }): Work<'send', {}, { readonly _tag: 'Send' }, string> => (mail === 'sending' ? { send: { _tag: 'Send' } } : {}),
      operations: { Send: operation.atMostOnce(() => Effect.succeed('sent'), () => 'unknown') },
      project: ({ mail }) => mail,
    })
    const broken = { ...mail, indexes: { 'not a word': index.string(() => null) } } as unknown as typeof mail
    const renamed = { ...mail, name: 'Post' as typeof mail.name }
    const refused = "the program 'Mail' has an index 'not a word' whose name is not a word"
    return Effect.runPromise(Effect.gen(function*() {
      yield* rehearse(mail, { at: placedAt }, Effect.fnUntraced(function*(rehearsal) {
        expect(reasonOf(yield* Effect.exit(rehearsal.deploy(broken)))).toBe(refused)
        expect(reasonOf(yield* Effect.exit(rehearsal.deploy(renamed))))
          .toBe("the program 'Post' replaces the entity's program 'Mail'")
        expect(yield* rehearsal.projection).toBe('sending')
        yield* rehearsal.deploy(mail)
        expect(yield* rehearsal.projection).toBe('unknown')
      }))
      yield* rehearse.together(placedAt, Effect.fnUntraced(function*(world) {
        const reached = yield* Deferred.make<void>()
        const waits = Effect.andThen(Deferred.succeed(reached, undefined), Effect.never)
        const waiting = { ...mail, operations: { Send: operation.atMostOnce(() => waits, () => 'unknown') } }
        const member = yield* world.create(waiting, 'm')
        const running = yield* Effect.forkChild(member.run('send'))
        yield* Deferred.await(reached)
        expect(reasonOf(yield* Effect.exit(world.deploy(broken)))).toBe(refused)
        // The death of the process would interrupt the run.
        expect(Option.isNone(yield* Effect.timeoutOption(Fiber.await(running), 20))).toBe(true)
        yield* Fiber.interrupt(running)
        expect(yield* member.projection).toBe('sending')
      }))
    }))
  })
})

describe('a rehearsal', () => {
  // No one retries a rehearsal's creation, so its request is the entity's own: a program need not have a sender for
  // it, nor take any.
  test('creates its entity under the entity itself, whatever senders the program takes', () =>
    Effect.runPromise(rehearse(
      { ...order, schemas: { ...order.schemas, sender: order.schemas.sender.check(Schema.makeFilter(() => 'none')) } },
      start,
      Effect.fnUntraced(function*(rehearsal) {
        expect((yield* rehearsal.pending('payment-deadline')).work).toBeDefined()
      }),
    )))

  test('dies on flags init rejects, before its scenario runs', async () => {
    const ran: Array<string> = []
    const closed = { ...inventory, init: () => rejectWith('SalesClosed' as const) }
    const exit = await Effect.runPromiseExit(rehearse(
      closed,
      { flags: { capacity: 4 }, sender: organizer, at: placedAt },
      () => Effect.sync(() => void ran.push('ran')),
    ))
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause))
      .toBe(`the init of Inventory rejected the creation of 'rehearsal': "SalesClosed"`)
    expect(ran).toEqual([])
  })

  // Order's charge is declared with `operation.digest`, and its deadline is a timer, which no runner is given.
  test('gives the digest its runner is given for operation.digest, and no idempotency key for a timer', () => {
    const given: Array<string> = []
    const payments = Layer.mock(Payments, {
      charge: ({ idempotencyKey }) => Effect.sync(() => (given.push(idempotencyKey), 'ch-1')),
    })
    return Effect.runPromise(rehearse.together(
      placedAt,
      Effect.fnUntraced(function*(world) {
        const placed = yield* world.create(order, 'order-1', asked)
        const deadline = yield* placed.pending('payment-deadline')
        expect(deadline.idempotencyKey).toBeNull()
        yield* placed.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
        const charge = yield* placed.pending('charge')
        const readable = `["Order","order-1","charge",${charge.incarnation},"in-rehearsal"]` as IdempotencyKey
        expect(charge.idempotencyKey).toBe(digestOf(readable))
        expect(yield* placed.run(charge)).toBe('Delivered')
        expect(given).toEqual([digestOf(readable)])
      }),
    ).pipe(Effect.provide([payments, Layer.mock(Warehouse, {}), Layer.mock(Mailer, {})])))
  })

  test('gives no idempotency key for an operation at least once, at most once or droppable, whose runner is given none', () => {
    const ends = () => Effect.succeed('Ended' as const)
    const kinds = declare({
      state: Schema.Struct({}),
      flags: Schema.Null,
      inbound: Schema.Never,
      internal: Schema.Literal('Ended'),
      operation: Schema.TaggedUnion({ Keyed: {}, AtLeastOnce: {}, AtMostOnce: {}, Droppable: {} }),
      projection: Schema.Null,
    })({
      name: 'Kinds',
      keys: ['keyed', 'atLeastOnce', 'atMostOnce', 'droppable'],
      init: () => ({}),
      update: () => (state) => state,
      work: () => ({
        keyed: { _tag: 'Keyed' } as const,
        atLeastOnce: { _tag: 'AtLeastOnce' } as const,
        atMostOnce: { _tag: 'AtMostOnce' } as const,
        droppable: { _tag: 'Droppable' } as const,
      }),
      operations: {
        Keyed: operation(ends),
        AtLeastOnce: operation.atLeastOnce(ends),
        AtMostOnce: operation.atMostOnce(ends, () => 'Ended' as const),
        Droppable: operation.droppable(ends),
      },
      project: () => null,
    })
    return Effect.runPromise(rehearse.together(
      placedAt,
      Effect.fnUntraced(function*(world) {
        const one = yield* world.create(kinds, 'k')
        expect((yield* one.pending('keyed')).idempotencyKey).not.toBeNull()
        for (const key of ['atLeastOnce', 'atMostOnce', 'droppable'] as const) {
          expect((yield* one.pending(key)).idempotencyKey).toBeNull()
        }
      }),
    ))
  })

  // Time stands at the start's time, and moves to a timer's when it fires: a message after it is handled at the
  // latest time the scenario reached, never at the start's again.
  test('handles each message at the latest time it reached', () => {
    const seen: Array<DateTime.Utc> = []
    const clocked: typeof order = {
      ...order,
      update: (message, meta) => {
        seen.push(meta.at)
        return order.update(message, meta)
      },
    }
    return Effect.runPromise(rehearse(
      clocked,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
        const charge = yield* rehearsal.pending('charge')
        yield* rehearsal.answer(charge, { _tag: 'ChargeDeclined' })
        const deadline = yield* rehearsal.pending('payment-deadline')
        expect(isTimer(deadline.work)).toBe(true)
        yield* rehearsal.fire(deadline)
        yield* rehearsal.send({ _tag: 'PayRequested', payment: 'card-2' }, { sender: ada })
        const due = isTimer(deadline.work) ? deadline.work.at : placedAt
        expect(DateTime.isGreaterThan(due, placedAt)).toBe(true)
        expect(seen.map(DateTime.formatIso)).toEqual([placedAt, placedAt, due, due].map(DateTime.formatIso))
      }),
    ))
  })

  // Two timers under way, the later one fired first: time moves to its time, and the earlier one fires on the way, as
  // the runtime's clock would fire it.
  test('fires a timer due earlier on the way to one due later, and drops its firing after', () => {
    const timers = ['early', 'late'] as const
    const Timer = Schema.Literals(timers)
    const dueOf = { early: DateTime.add(placedAt, { hours: 1 }), late: DateTime.add(placedAt, { hours: 2 }) }
    type Clocked = {
      state: { pending: ReadonlyArray<typeof Timer.Type>; seen: ReadonlyArray<DateTime.Utc> }
      flags: Readonly<{}>
      inbound: Readonly<{ _tag: 'Ping' }>
      internal: Readonly<{ _tag: 'Rang'; key: typeof Timer.Type }>
      operation: never
      key: typeof Timer.Type
      parameter: {}
      rejection: never
      sender: Readonly<{ _tag: 'Tester' }>
      projection: number
      index: {}
      services: never
    }
    const clock: Program<Clocked> = {
      name: 'Clock',
      keys: { early: null, late: null },
      schemas: {
        state: Schema.Struct({ pending: Schema.Array(Timer), seen: Schema.Array(Schema.DateTimeUtcFromMillis) }),
        flags: Schema.Struct({}),
        inbound: Schema.TaggedStruct('Ping', {}),
        internal: Schema.TaggedStruct('Rang', { key: Timer }),
        operation: Schema.Never,
        rejection: Schema.Never,
        sender: Schema.TaggedStruct('Tester', {}),
        projection: Schema.Int,
      },
      init: () => ({ pending: timers, seen: [] }),
      update: (message, { at }) => (state) => ({
        pending: message._tag === 'Rang' ? state.pending.filter((key) => key !== message.key) : state.pending,
        seen: [...state.seen, at],
      }),
      work: (state) =>
        Object.fromEntries(state.pending.map((key) => [key, timer(dueOf[key], { _tag: 'Rang', key } as const)])),
      operations: {},
      project: (state) => state.seen.length,
      indexes: {},
    }
    return Effect.runPromise(rehearse(
      clock,
      { flags: {}, sender: { _tag: 'Tester' }, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        const early = yield* rehearsal.pending('early')
        const late = yield* rehearsal.pending('late')
        expect(yield* rehearsal.fire(late)).toBe('Delivered')
        expect(yield* rehearsal.fire(early)).toBe('Dropped')
        yield* rehearsal.send({ _tag: 'Ping' }, { sender: { _tag: 'Tester' } })
        expect((yield* rehearsal.state).seen.map(DateTime.formatIso))
          .toEqual([dueOf.early, dueOf.late, dueOf.late].map(DateTime.formatIso))
      }),
    ))
  })

  // The runtime gives a caller the projection decoded from the JSON it stored, where `-0` is written `0`.
  test('gives the state and the projection as the runtime reads them back from their JSON, -0 as 0', () =>
    Effect.runPromise(rehearse(
      inventory,
      { flags: { capacity: -0 }, sender: organizer, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        expect(Object.is((yield* rehearsal.state).capacity, 0)).toBe(true)
        expect(Object.is((yield* rehearsal.projection).available, 0)).toBe(true)
      }),
    )))

  // A retry belongs inside the runner, or behind a timer: one with no pause loops.
  test('fails when a completion returns the same operation, which would run again at once', async () => {
    const insistent: typeof order = {
      ...order,
      update: (message, meta) => (state) =>
        message._tag === 'ChargeDeclined' && state._tag === 'Charging' ? state : order.update(message, meta)(state),
    }
    const exit = await Effect.runPromiseExit(rehearse(
      insistent,
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
        yield* rehearsal.answer('charge', { _tag: 'ChargeDeclined' })
      }),
    ))
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause))
      .toBe("the operation under 'charge' of Order 'rehearsal' came back the same on its completion, and runs again at once")
  })

  test('takes an operation its completion returns changed, as a new attempt', () =>
    Effect.runPromise(rehearse(
      {
        ...order,
        update: (message, meta) => (state) =>
          message._tag === 'ChargeDeclined' && state._tag === 'Charging'
            ? { ...state, payment: 'card-2' }
            : order.update(message, meta)(state),
      },
      start,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
        const first = yield* rehearsal.pending('charge')
        expect(yield* rehearsal.answer(first, { _tag: 'ChargeDeclined' })).toBe('Delivered')
        const second = yield* rehearsal.pending('charge')
        expect(second.incarnation).toBe(first.incarnation + 1)
        expect(second.work).toMatchObject({ payment: 'card-2' })
      }),
    )))
})

describe("a rehearsal's request ids", () => {
  // A tally of entries, which a closed door refuses: a message applied twice counts twice.
  const Sender = Schema.TaggedStruct('Turnstile', { id: Schema.String })
  const door = declare({
    state: Schema.Struct({ open: Schema.Boolean, entries: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.Union([Schema.TaggedStruct('Entered', {}), Schema.TaggedStruct('Opened', {})]),
    rejection: Schema.Literal('Closed'),
    sender: Sender,
    projection: Schema.Struct({ entries: Schema.Int }),
  })({
    name: 'Door',
    init: () => ({ open: false, entries: 0 }),
    update: (message) => (state) =>
      message._tag === 'Opened'
        ? { ...state, open: true }
        : state.open
        ? { ...state, entries: state.entries + 1 }
        : rejectWith('Closed'),
    project: ({ entries }) => ({ entries }),
  })
  const north = { _tag: 'Turnstile', id: 'north' } as const
  const south = { _tag: 'Turnstile', id: 'south' } as const
  const opened = { sender: north, at: placedAt }
  const entered = { _tag: 'Entered' } as const

  test('answers a retry under the same request id from the stored reply, and applies the message once', () =>
    Effect.runPromise(rehearse(
      door,
      opened,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Opened' }, { sender: north })
        expect(yield* rehearsal.send(entered, { sender: north, requestId: 'entry-1' })).toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.send(entered, { sender: north, requestId: 'entry-1' })).toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.projection).toEqual({ entries: 1 })
        yield* rehearsal.send(entered, { sender: north, requestId: 'entry-2' })
        expect(yield* rehearsal.projection).toEqual({ entries: 2 })
      }),
    )))

  // Each fiber yields after every operation, so that two sends of one request interleave wherever they can. Each is
  // one transaction of the runtime, so the second reads the reply the first stored.
  test('applies once a request id that two fibers of the scenario send at once', () =>
    Effect.runPromise(Effect.provideService(
      rehearse(
        door,
        opened,
        Effect.fnUntraced(function*(rehearsal) {
          yield* rehearsal.send({ _tag: 'Opened' }, { sender: north })
          const send = rehearsal.send(entered, { sender: north, requestId: 'entry-1' })
          expect(yield* Effect.all([send, send], { concurrency: 'unbounded' }))
            .toEqual([{ _tag: 'Accepted' }, { _tag: 'Accepted' }])
          expect(yield* rehearsal.projection).toEqual({ entries: 1 })
        }),
      ),
      Scheduler.MaxOpsBeforeYield,
      1,
    )))

  // The runtime refuses such a request id, so that a test passes only what a deployment runs.
  test('fails a send under a request id that is no text a database holds', () =>
    Effect.runPromise(rehearse(
      door,
      opened,
      Effect.fnUntraced(function*(rehearsal) {
        const exit = yield* Effect.exit(rehearsal.send(entered, { sender: north, requestId: 'entry\u0000' }))
        const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
        expect(cause instanceof InvariantDefect && cause.reason)
          .toBe('the request id is "entry\\u0000", which is no text a database holds')
      }),
    )))

  test('answers a retry with the rejection stored, once the state would accept the message', () =>
    Effect.runPromise(rehearse(
      door,
      opened,
      Effect.fnUntraced(function*(rehearsal) {
        expect(yield* rehearsal.send(entered, { sender: north, requestId: 'entry-1' }))
          .toEqual({ _tag: 'Rejected', reason: 'Closed' })
        yield* rehearsal.send({ _tag: 'Opened' }, { sender: north })
        expect(yield* rehearsal.send(entered, { sender: north, requestId: 'entry-1' }))
          .toEqual({ _tag: 'Rejected', reason: 'Closed' })
        expect(yield* rehearsal.projection).toEqual({ entries: 0 })
      }),
    )))

  test('keeps the reply across a restart and a deploy', () =>
    Effect.runPromise(rehearse(
      door,
      opened,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Opened' }, { sender: north })
        yield* rehearsal.send(entered, { sender: north, requestId: 'entry-1' })
        yield* rehearsal.restart
        yield* rehearsal.send(entered, { sender: north, requestId: 'entry-1' })
        yield* rehearsal.deploy(door)
        yield* rehearsal.send(entered, { sender: north, requestId: 'entry-1' })
        expect(yield* rehearsal.projection).toEqual({ entries: 1 })
      }),
    )))

  // The boundary makes a request id unique among the callers of an entity, so a request is its id alone, and the
  // first reply answers whatever a later send under it carries.
  test('answers a send under a used request id with the first reply, whatever message or sender it carries', () =>
    Effect.runPromise(rehearse(
      door,
      opened,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Opened' }, { sender: north })
        expect(yield* rehearsal.send(entered, { sender: north, requestId: 'entry-1' })).toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.send(entered, { sender: south, requestId: 'entry-1' })).toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.send({ _tag: 'Opened' }, { sender: north, requestId: 'entry-1' }))
          .toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.projection).toEqual({ entries: 1 })
      }),
    )))

  // A reply kept for no time could never be read, so a send without a request id stores none.
  test('applies two sends of one message without a request id, each as a new request', () =>
    Effect.runPromise(rehearse(
      door,
      opened,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Opened' }, { sender: north })
        expect(yield* rehearsal.send(entered, { sender: north })).toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.send(entered, { sender: north })).toEqual({ _tag: 'Accepted' })
        expect(yield* rehearsal.projection).toEqual({ entries: 2 })
      }),
    )))

  test('gives a send without a request id no reply of a named request, whatever id it draws', () =>
    Effect.runPromise(rehearse(
      door,
      opened,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Opened' }, { sender: north, requestId: 'request-2' })
        yield* rehearsal.send(entered, { sender: north, requestId: 'request-3' })
        yield* rehearsal.send(entered, { sender: north })
        yield* rehearsal.send(entered, { sender: north })
        expect(yield* rehearsal.projection).toEqual({ entries: 3 })
      }),
    )))

  // Only a named request's reply is kept, so a send drawn first leaves no reply that a request named later under the
  // same id would be given as a retry.
  test('gives a named request no reply of a send drawn before it, whatever id that send drew', () =>
    Effect.runPromise(rehearse(
      door,
      opened,
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Opened' }, { sender: north })
        yield* rehearsal.send(entered, { sender: north })
        yield* rehearsal.send(entered, { sender: north })
        for (const requestId of ['request-1', 'request-2', 'request-3', 'request-4']) {
          yield* rehearsal.send(entered, { sender: north, requestId })
        }
        expect(yield* rehearsal.projection).toEqual({ entries: 6 })
      }),
    )))

  test('answers a retry of a member of a world as the rehearsal of one entity does', () =>
    Effect.runPromise(rehearse.together(
      placedAt,
      Effect.fnUntraced(function*(world) {
        const member = yield* world.create(door, 'door-1', { sender: north })
        yield* member.send({ _tag: 'Opened' }, { sender: north })
        yield* member.send(entered, { sender: north, requestId: 'entry-1' })
        yield* member.send(entered, { sender: north, requestId: 'entry-1' })
        expect(yield* member.projection).toEqual({ entries: 1 })
      }),
    )))
})

// A meter counts pings, and rings a bell an hour after it starts. The poison is a message `update` dies on.
describe("a defect on a caller's message", () => {
  const poison = new Error('the poison')
  const Rang = Schema.TaggedStruct('Rang', {})
  const meter = declare({
    state: Schema.Struct({ count: Schema.Int, rang: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.Union([Schema.TaggedStruct('Ping', {}), Schema.TaggedStruct('Poison', {})]),
    internal: Rang,
    operation: Schema.Never,
    rejection: Schema.Never,
    projection: Schema.Int,
  })({
    name: 'Meter',
    keys: ['bell'],
    init: () => ({ count: 0, rang: false }),
    update: (message) => (state) => {
      if (message._tag === 'Poison') throw poison
      return message._tag === 'Ping' ? { ...state, count: state.count + 1 } : { ...state, rang: true }
    },
    work: (state) => state.rang ? {} : { bell: timer(DateTime.add(placedAt, { hours: 1 }), { _tag: 'Rang' } as const) },
    operations: {},
    project: (state) => state.count,
    indexes: {},
  })
  // A new version whose `update` dies on the bell: its firing suspends the entity.
  const deaf: typeof meter = {
    ...meter,
    update: (message, meta) => (state) =>
      message._tag === 'Rang' ? defect('the bell breaks') : meter.update(message, meta)(state),
  }
  const ping = { _tag: 'Ping' } as const

  test('fails the send with the defect itself, suspends nothing and stores nothing, and the entity goes on', () =>
    Effect.runPromise(rehearse(meter, { at: placedAt }, Effect.fnUntraced(function*(rehearsal) {
      const bell = yield* rehearsal.pending('bell')
      const exit = yield* Effect.exit(rehearsal.send({ _tag: 'Poison' }, { requestId: 'p' }))
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(poison)
      expect(yield* rehearsal.suspension).toBeNull()
      expect(yield* rehearsal.state).toEqual({ count: 0, rang: false })
      // No reply was stored under the request, so a retry under its id is applied.
      expect(yield* rehearsal.send(ping, { requestId: 'p' })).toEqual({ _tag: 'Accepted' })
      expect(yield* rehearsal.send(ping)).toEqual({ _tag: 'Accepted' })
      expect(yield* rehearsal.fire(bell)).toBe('Delivered')
      expect(yield* rehearsal.state).toEqual({ count: 2, rang: true })
    }))))

  test('fails the act that suspends and a send after it with the cause, and resuming applies nothing of the send', () =>
    Effect.runPromise(rehearse(deaf, { at: placedAt }, Effect.fnUntraced(function*(rehearsal) {
      const fired = yield* Effect.exit(rehearsal.advance('1 hour'))
      const suspended = Exit.isFailure(fired) ? Cause.squash(fired.cause) : null
      expect(suspended).toBeInstanceOf(EntitySuspended)
      // The act that suspended the entity gives the cause itself, and a send after it the text an operator reads.
      const live = suspended instanceof EntitySuspended ? suspended : null
      expect(live?.entity).toEqual({ name: 'Meter', id: 'rehearsal' })
      expect(live?.cause instanceof InvariantDefect && live.cause.reason).toBe('the bell breaks')
      const suspension = yield* rehearsal.suspension
      expect(suspension).toMatchObject({ on: { _tag: 'Message' } })
      const sent = yield* Effect.exit(rehearsal.send(ping))
      const refused = Exit.isFailure(sent) ? Cause.squash(sent.cause) : null
      expect(refused).toBeInstanceOf(EntitySuspended)
      expect(refused instanceof EntitySuspended && refused.cause).toBe(suspension?.cause)
      expect(suspension?.cause).toContain('the bell breaks')
      yield* rehearsal.deploy(meter)
      expect(yield* rehearsal.resume).toEqual({ _tag: 'Resumed' })
      expect(yield* rehearsal.suspension).toBeNull()
      expect(yield* rehearsal.state).toEqual({ count: 0, rang: true })
    }))))

  test('leaves a rehearsal no discard, since no message of a caller waits', () =>
    Effect.runPromise(rehearse(meter, { at: placedAt }, Effect.fnUntraced(function*(rehearsal) {
      // @ts-expect-error a rehearsal has no `discard`
      expect(rehearsal.discard).toBeUndefined()
    }))))

  test('leaves the rehearsal of one entity no transaction and no database, which a world has', () =>
    Effect.runPromise(rehearse(meter, { at: placedAt }, Effect.fnUntraced(function*(rehearsal) {
      // @ts-expect-error a boundary that writes rows is rehearsed in a world
      expect(rehearsal.transaction).toBeUndefined()
      // @ts-expect-error the database is a world's to give
      expect(rehearsal.sql).toBeUndefined()
    }))))
})

describe('a world', () => {
  const at = placedAt
  const flags = { customer: 'ada', event: 'concert-1', seats: 2 }
  // A runner's defect suspends its entity, as in the runtime, and the act fails with the suspension.
  const reasonOf = (exit: Exit.Exit<unknown>) => {
    const failed = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    const cause = failed instanceof EntitySuspended ? failed.cause : failed
    return cause instanceof InvariantDefect ? cause.reason : cause
  }
  // A booking whose hold is the runner given: the rest of the booking is the example's.
  // A new version of the booking, which shows callers no cancellation: it keeps every work the same.
  const tacit: typeof booking = { ...booking, project: (state) => ({ ...booking.project(state), canCancel: false }) }
  const holdingBy = (hold: Runner<{ _tag: 'Hold'; event: string; seats: number }, unknown, Entities>) =>
    ({ ...booking, operations: { ...booking.operations, Hold: hold } }) as unknown as typeof booking

  // A booking whose confirmation mails a receipt: its runners need a service besides `Entities`.
  class Receipts extends Context.Service<Receipts, {
    readonly mail: (event: string) => Effect.Effect<void>
  }>()('Receipts') {}
  const mailing = {
    ...booking,
    operations: {
      ...booking.operations,
      Confirm: operation.atLeastOnce(({ event }: { _tag: 'Confirm'; event: string }) =>
        Effect.gen(function*() {
          const receipts = yield* Receipts
          yield* receipts.mail(event)
          const reply = yield* send(inventory, event, { _tag: 'ConfirmRequested' }, 'confirm')
          return reply._tag === 'Accepted' ? { _tag: 'SeatsConfirmed' } as const : yield* Effect.die('not confirmed')
        })
      ),
    },
  } as unknown as Program<Omit<TypesOf<typeof booking>, 'services'> & { services: Entities | Receipts }>

  // A program's types hold its runners' services as one union, and a key holds any of its operations, so a run asks
  // for them all: a test provides a service it does not run with `Layer.mock`.
  test('asks a run for every service of its program, and takes a mock of the ones it does not run', async () => {
    const scenario = Effect.fnUntraced(function*(world: World) {
      const seats = yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
      const held = yield* world.create(mailing, 'booking-1', { flags, sender: ada })
      expect(yield* held.run('hold')).toBe('Delivered')
      yield* held.send({ _tag: 'ConfirmRequested' }, { sender: { _tag: 'Customer', id: 'ada' } })
      expect(yield* held.answer('confirm', { _tag: 'SeatsConfirmed' })).toBe('Delivered')
      expect((yield* held.state)._tag).toBe('Confirmed')
      expect((yield* seats.projection).available).toBe(2)
    })
    // @ts-expect-error the run of the hold asks for `Receipts`, which only the confirmation uses
    void (() => Effect.runPromise(rehearse.together(at, scenario)))
    // So does each other form of `run`, whose types name the services by themselves.
    void ((held: Member<TypesOf<typeof mailing>>, pending: Pending) => {
      // @ts-expect-error the run of a pending
      const ofPending: Effect.Effect<unknown> = held.run(pending)
      // @ts-expect-error the run of a pending that a crash cuts
      const ofPendingCut: Effect.Effect<unknown> = held.run(pending, { crash: true })
      // @ts-expect-error the run of a key that a crash cuts
      const ofKeyCut: Effect.Effect<unknown> = held.run('hold', { crash: true })
      return [ofPending, ofPendingCut, ofKeyCut]
    })
    await Effect.runPromise(rehearse.together(at, scenario).pipe(Effect.provide(Layer.mock(Receipts, {}))))
  })

  // A mock's member that is called dies, so a runner the test meant to answer, and ran, fails the test.
  test('fails a run that calls a member a mock does not give', async () => {
    const exit = await Effect.runPromiseExit(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const held = yield* world.create(mailing, 'booking-1', { flags, sender: ada })
        yield* held.run('hold')
        yield* held.send({ _tag: 'ConfirmRequested' }, { sender: { _tag: 'Customer', id: 'ada' } })
        yield* held.run('confirm')
      }),
    ).pipe(Effect.provide(Layer.mock(Receipts, {}))))
    const reason = reasonOf(exit)
    expect(reason instanceof Error ? reason.message : reason).toBe('Receipts: Unimplemented method "mail"')
  })

  // The runtime answers a second request under one name with the first one's reply, so it is a defect.
  test('fails a run that sends twice under one name to one entity', async () => {
    const twice = holdingBy(operation.atLeastOnce(({ event, seats }) =>
      Effect.as(
        Effect.andThen(
          send(inventory, event, { _tag: 'HoldRequested', seats }, 'hold'),
          send(inventory, event, { _tag: 'HoldRequested', seats }, 'hold'),
        ),
        { _tag: 'SeatsHeld' } as const,
      )
    ))
    const exit = await Effect.runPromiseExit(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const held = yield* world.create(twice, 'booking-1', { flags, sender: ada })
        yield* held.run('hold')
      }),
    ))
    expect(reasonOf(exit)).toBe("the operation sent 'hold' to Inventory 'concert-1' twice")
  })

  // A droppable operation interrupted between a request and its reply would leave the receiver acted on, so the
  // runtime makes its send a defect, and the world fails the test.
  test('fails a run of a droppable operation that sends', async () => {
    const dropping = holdingBy(operation.droppable(({ event, seats }) =>
      // The type refuses a droppable runner that sends, and the world is what a cast meets.
      // @ts-expect-error a droppable operation sends to no entity
      Effect.as(
        send(inventory, event, { _tag: 'HoldRequested', seats }, 'hold'),
        { _tag: 'SeatsHeld' } as const,
      )
    ))
    const exit = await Effect.runPromiseExit(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const held = yield* world.create(dropping, 'booking-1', { flags, sender: ada })
        yield* held.run('hold')
      }),
    ))
    expect(reasonOf(exit)).toBe("the droppable operation under 'hold' sent to Inventory 'concert-1'")
  })

  // The runtime interrupts a droppable operation a step drops, and a rehearsal interrupts no run: the test runs it.
  test('runs to its end a droppable operation a step drops while it runs, and drops its message', () => {
    const steps: Array<string> = []
    const looked = Deferred.makeUnsafe<void>()
    const answered = Deferred.makeUnsafe<void>()
    const lookup = declare({
      state: Schema.Struct({ wanted: Schema.Boolean, found: Schema.NullOr(Schema.String) }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Forget', {}),
      internal: Schema.TaggedStruct('Found', { value: Schema.String }),
      operation: Schema.TaggedStruct('Look', {}),
      rejection: Schema.Never,
      projection: Schema.Boolean,
    })({
      name: 'Lookup',
      keys: ['look'],
      init: () => ({ wanted: true, found: null }),
      update: (message) => (state) =>
        message._tag === 'Forget' ? { ...state, wanted: false } : { ...state, found: message.value },
      work: (state) => state.wanted && state.found === null ? { look: { _tag: 'Look' } as const } : {},
      operations: {
        Look: operation.droppable(() =>
          Effect.gen(function*() {
            steps.push('looking')
            yield* Deferred.succeed(looked, undefined)
            yield* Deferred.await(answered)
            steps.push('found')
            return { _tag: 'Found', value: 'x' } as const
          }).pipe(Effect.onInterrupt(() => Effect.sync(() => void steps.push('interrupted'))))
        ),
      },
      project: (state) => state.wanted,
      indexes: {},
    })
    return Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const member = yield* world.create(lookup, 'lookup-1')
        const running = yield* Effect.forkChild(member.run('look'))
        yield* Deferred.await(looked)
        yield* member.send({ _tag: 'Forget' })
        expect(yield* member.underWay('look')).toBeNull()
        yield* Deferred.succeed(answered, undefined)
        expect(yield* Fiber.join(running)).toBe('Dropped')
        expect(steps).toEqual(['looking', 'found'])
        expect(yield* member.state).toEqual({ wanted: false, found: null })
      }),
    ))
  })

  // A rehearsal refuses the ids the runtime refuses.
  test('fails a creation and a send under an id that is empty', async () => {
    const empty = 'the id is empty, and an id is not'
    const created = await Effect.runPromiseExit(rehearse.together(
      at,
      (world) => Effect.asVoid(world.create(inventory, '', { flags: { capacity: 4 }, sender: organizer })),
    ))
    expect(reasonOf(created)).toBe(empty)
    const sending = holdingBy(operation.atLeastOnce(({ seats }) =>
      Effect.as(send(inventory, '', { _tag: 'HoldRequested', seats }, 'hold'), { _tag: 'SeatsHeld' } as const)
    ))
    const sent = await Effect.runPromiseExit(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const held = yield* world.create(sending, 'booking-1', { flags, sender: ada })
        yield* held.run('hold')
      }),
    ))
    expect(reasonOf(sent)).toBe(empty)
  })

  // A creation is stored under its request, so a run after a crash is answered `Created` again.
  test('creates an entity from a run, and answers the run sent again after a crash as the first', () => {
    const creating = holdingBy(operation.atLeastOnce(({ event, seats }) =>
      Effect.gen(function*() {
        const created = yield* create(inventory, event, 'inventory', { capacity: 4 })
        if (created._tag !== 'Created') return yield* Effect.die('the inventory was there already')
        const reply = yield* send(inventory, event, { _tag: 'HoldRequested', seats }, 'hold')
        return reply._tag === 'Accepted' ? { _tag: 'SeatsHeld' } as const : yield* Effect.die('no hold')
      })
    ))
    return Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        yield* world.deploy(inventory)
        const held = yield* world.create(creating, 'booking-1', { flags, sender: ada })
        yield* held.run('hold', { crash: true })
        expect(yield* held.run('hold')).toBe('Delivered')
        expect((yield* held.state)._tag).toBe('Held')
        const exit = yield* Effect.exit(world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer }))
        expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe("Inventory 'concert-1' exists in the world already")
      }),
    ))
  })

  // An operation's request is found by its run and name, so a run after a crash
  // that creates with other flags is answered `Created` and the entity keeps the first flags, and one that sends
  // another message is given the first one's reply, which alone the receiver holds.
  test("answers a run after a crash that builds another message or other flags with the first one's reply", () => {
    let runs = 0
    const told: Array<string> = []
    const rebuilding = holdingBy(operation.atLeastOnce(({ event }) =>
      Effect.gen(function*() {
        runs++
        const created = yield* create(inventory, 'concert-9', 'inventory', { capacity: runs === 1 ? 4 : 9 })
        const held = yield* send(inventory, event, { _tag: 'HoldRequested', seats: runs === 1 ? 2 : 3 }, 'hold')
        // Five seats fit the second run's capacity and not the first's.
        const large = yield* send(inventory, 'concert-9', { _tag: 'HoldRequested', seats: 5 }, `large-${runs}`)
        told.push(`${created._tag}/${held._tag}/${large._tag}`)
        return { _tag: 'SeatsHeld' } as const
      })
    ))
    return Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const seats = yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const held = yield* world.create(rebuilding, 'booking-1', { flags, sender: ada })
        yield* held.run('hold', { crash: true })
        expect(yield* held.run('hold')).toBe('Delivered')
        expect(told).toEqual(['Created/Accepted/Rejected', 'Created/Accepted/Rejected'])
        expect((yield* seats.state).held).toEqual({ 'booking-1': 2 })
      }),
    ))
  })

  // The runtime deploys nothing by itself, so a world runs the programs its test named, and no other.
  test('creates through a reference a program the world runs, and fails the run where it runs none', async () => {
    const Inventory = reference<typeof inventory>('Inventory')
    const creating = holdingBy(operation.atLeastOnce(({ event, seats }) =>
      Effect.gen(function*() {
        const created = yield* create(Inventory, event, 'inventory', { capacity: 4 })
        if (created._tag !== 'Created') return yield* Effect.die('the inventory was there already')
        const reply = yield* send(Inventory, event, { _tag: 'HoldRequested', seats }, 'hold')
        return reply._tag === 'Accepted' ? { _tag: 'SeatsHeld' } as const : yield* Effect.die('no hold')
      })
    ))
    await Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        // Another event's inventory makes the world run the program.
        yield* world.create(inventory, 'concert-0', { flags: { capacity: 1 }, sender: organizer })
        const held = yield* world.create(creating, 'booking-1', { flags, sender: ada })
        expect(yield* held.run('hold')).toBe('Delivered')
        expect((yield* held.state)._tag).toBe('Held')
      }),
    ))
    const exit = await Effect.runPromiseExit(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const held = yield* world.create(creating, 'booking-1', { flags, sender: ada })
        const before = yield* held.pending('hold')
        const ran = yield* Effect.exit(held.run('hold'))
        // The runner was told nothing, or its defect would suspend the entity.
        expect([yield* held.underWay('hold'), yield* held.suspension]).toEqual([before, null])
        yield* ran
      }),
    ))
    const failed = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    expect(failed instanceof Error && failed.message).toBe(
      "the world runs no program 'Inventory', which 'world.deploy' deploys",
    )
  })

  // Each act holds the world's lock, so an act that reads and then steps is whole even where two fibers act at once.
  // Each fiber yields after every operation, so that two creations of one id interleave wherever they can.
  test('fails the second of two creations of one id that two fibers make at once', async () => {
    const exit = await Effect.runPromiseExit(Effect.provideService(
      rehearse.together(at, (world) =>
        Effect.asVoid(Effect.all(
          [world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer }), world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })],
          { concurrency: 'unbounded' },
        ))),
      Scheduler.MaxOpsBeforeYield,
      1,
    ))
    const failed = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    expect(failed instanceof Error ? failed.message : failed).toBe("Inventory 'concert-1' exists in the world already")
  })

  // A rejection at creation creates nothing, and a run's `create` is answered it.
  test("answers a run's creation init rejects, creates nothing, and fails the test's own", async () => {
    const closed = { ...inventory, init: () => rejectWith('SalesClosed' as const) }
    const creating = holdingBy(operation.atLeastOnce(({ event }) =>
      Effect.gen(function*() {
        const created = yield* create(closed, event, 'inventory', { capacity: 4 })
        expect(created).toEqual({ _tag: 'Rejected', reason: 'SalesClosed' })
        return { _tag: 'SeatsUnavailable', reason: 'SalesClosed' } as const
      })
    ))
    const exit = await Effect.runPromiseExit(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        yield* world.deploy(closed)
        const held = yield* world.create(creating, 'booking-1', { flags, sender: ada })
        expect(yield* held.run('hold')).toBe('Delivered')
        expect((yield* held.state)._tag).toBe('Cancelled')
        // Created, the inventory would be in the world already, and the test fail on that.
        yield* world.create(closed, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
      }),
    ))
    expect(reasonOf(exit)).toBe(`the init of Inventory rejected the creation of 'concert-1': "SalesClosed"`)
  })

  // A rejection at creation and a message to no entity store no entity, and the world keeps each for the work that
  // asked, as the runtime does: a run after a crash is given the same answers, though the entity exists by then.
  test('answers a run after a crash as the first, where init rejected its creation or its message found no entity', () => {
    const gated = {
      ...inventory,
      init: (flags: { capacity: number }, meta: Meta<{ readonly _tag: 'Organizer' }>) =>
        flags.capacity === 0 ? rejectWith('SalesClosed' as const) : inventory.init(flags, meta),
    }
    const told: Array<string> = []
    const creating = holdingBy(operation.atLeastOnce(({ event, seats }) =>
      Effect.gen(function*() {
        const created = yield* create(gated, event, 'inventory', { capacity: 0 })
        const reply = yield* send(gated, 'concert-2', { _tag: 'HoldRequested', seats }, 'hold')
        told.push(`${created._tag}/${reply._tag}`)
        return { _tag: 'SeatsUnavailable', reason: 'SalesClosed' } as const
      })
    ))
    return Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        yield* world.deploy(gated)
        const held = yield* world.create(creating, 'booking-1', { flags, sender: ada })
        yield* held.run('hold', { crash: true })
        // Another creator makes both entities between the two runs.
        yield* world.create(gated, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const second = yield* world.create(gated, 'concert-2', { flags: { capacity: 4 }, sender: organizer })
        expect(yield* held.run('hold')).toBe('Delivered')
        expect(told).toEqual(['Rejected/NotFound', 'Rejected/NotFound'])
        expect((yield* second.state).held).toEqual({})
      }),
    ))
  })

  test('fails a run of an operation no longer under way', async () => {
    const exit = await Effect.runPromiseExit(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const held = yield* world.create(booking, 'booking-1', { flags, sender: ada })
        const hold = yield* held.pending('hold')
        yield* held.run(hold)
        yield* held.run(hold)
      }),
    ))
    expect(reasonOf(exit)).toBe("no operation is running under 'hold' in incarnation 1")
  })

  test('restarts every entity of the world, each keeping its charge under the same key', () =>
    Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const placed = [
          yield* world.create(order, 'order-1', asked),
          yield* world.create(order, 'order-2', asked),
        ]
        const before: Array<string | null> = []
        for (const one of placed) {
          yield* one.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
          before.push((yield* one.pending('charge')).idempotencyKey)
        }
        yield* world.restart
        const after: Array<string | null> = []
        for (const one of placed) after.push((yield* one.pending('charge')).idempotencyKey)
        expect(after).toEqual(before)
        expect(new Set(after).size).toBe(2)
      }),
    )))

  // One process holds every entity, so a deploy of one program restarts the entities of the others too.
  test('deploys a new version of one program, and restarts the entities of the others', () =>
    Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const seats = yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const held = yield* world.create(booking, 'booking-1', { flags, sender: ada })
        yield* held.run('hold')
        const deadline = yield* held.pending('deadline')
        const shipped = yield* world.create(order, 'order-1', asked)
        yield* shipped.send({ _tag: 'PayRequested', payment: 'card-1' }, { sender: ada })
        yield* shipped.answer('charge', { _tag: 'ChargeSucceeded', charge: 'ch-1' })
        yield* shipped.answer('tell-warehouse', { _tag: 'WarehouseTold' })
        yield* shipped.send({ _tag: 'ShipmentReported', tracking: 'tr-1' }, { sender: warehouse })
        yield* world.deploy(tacit)
        // The order's at-most-once email delivers its `unknown` message: the order was restarted.
        expect(yield* shipped.state).toMatchObject({ _tag: 'Shipped', email: 'Unsure' })
        expect(yield* held.pending('deadline')).toEqual(deadline)
        expect((yield* seats.projection).available).toBe(2)
      }),
    )))

  // The runtime refuses a second deploy of a name: a test that creates by the old version is told.
  test('fails a creation by a program the world runs another version of', async () => {
    const exit = await Effect.runPromiseExit(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        yield* world.create(booking, 'booking-1', { flags, sender: ada })
        yield* world.deploy(tacit)
        yield* world.create(booking, 'booking-2', { flags, sender: ada })
      }),
    ))
    expect(reasonOf(exit)).toBe("the world runs another program under the name 'Booking'")
  })
})

describe("a world's handle", () => {
  const at = placedAt
  const organizer = { _tag: 'Organizer' } as const
  const close = { _tag: 'CloseRequested' } as const
  const reasonOf = (exit: Exit.Exit<unknown>) => {
    const failed = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    return failed instanceof InvariantDefect ? failed.reason : failed
  }

  // A boundary runs against the world on the runtime's own handle, so it answers as it would in production.
  test('creates, sends and reads as the runtime does, and keeps a reply for the time of the world', () =>
    Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const seats = yield* world.handle(inventory, { keep: { millis: 1_000 } })
        expect(yield* seats.read('concert-1')).toBeNull()
        expect(yield* seats.send('concert-1', close, { requestId: 'close-0', sender: organizer }))
          .toEqual({ _tag: 'NotFound' })
        const creation = { requestId: 'create-1', flags: { capacity: 4 }, sender: organizer }
        expect(yield* seats.create('concert-1', creation)).toEqual({ _tag: 'Created' })
        expect(yield* seats.create('concert-1', creation)).toEqual({ _tag: 'Created' })
        expect(yield* seats.create('concert-1', { ...creation, requestId: 'create-2' }))
          .toEqual({ _tag: 'AlreadyExists' })
        const closing = { requestId: 'close-1', sender: organizer }
        expect(yield* seats.send('concert-1', close, closing)).toEqual({ _tag: 'Accepted' })
        expect((yield* seats.read('concert-1'))?.projection).toEqual({ open: false, available: 4, canClose: false })
        expect(yield* seats.send('concert-1', close, closing)).toEqual({ _tag: 'Accepted' })
        // The reply is kept for a second of the world's time, and the request is a new one after it.
        yield* world.advance('1001 millis')
        expect(yield* seats.send('concert-1', close, closing)).toEqual({ _tag: 'Rejected', reason: null })
      }),
    )))

  // A drawn request id is never one the test named, through a member or through the handle.
  test("names the request ids it is given, which a member's drawn one never is", () =>
    Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const member = yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const seats = yield* world.handle(inventory, { keep: 'forever' })
        const named = { requestId: 'request-1', sender: organizer } as const
        expect(yield* seats.send('concert-1', close, named)).toEqual({ _tag: 'Accepted' })
        expect(yield* member.send(close, { sender: organizer })).toEqual({ _tag: 'Rejected', reason: null })
      }),
    )))

  test('a function of the boundary reads the clock of the test, which `advance` does not move', () =>
    Effect.runPromise(rehearse.together(
      placedAt,
      Effect.fnUntraced(function*(world) {
        const orders = yield* world.handle(order, { keep: 'forever' })
        const read = Effect.andThen(orders.read('o-1'), DateTime.now)
        const before = yield* read
        yield* world.advance({ hours: 1 })
        expect(yield* read).toEqual(before)
        yield* TestClock.adjust({ minutes: 1 })
        expect(DateTime.toEpochMillis(yield* read) - DateTime.toEpochMillis(before)).toBe(60_000)
      }),
    ).pipe(Effect.provide(TestClock.layer()))))

  test('answers a send to a suspended entity Suspended, and resumes it', () =>
    Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const dying = {
          ...booking,
          operations: { ...booking.operations, Hold: operation.atLeastOnce(() => Effect.die('no seats today')) },
        } as unknown as typeof booking
        const held = yield* world.create(dying, 'booking-1', { flags: { customer: 'ada', event: 'concert-1', seats: 2 }, sender: ada })
        const bookings = yield* world.handle(dying, { keep: 'forever' })
        expect(Exit.isFailure(yield* Effect.exit(held.run('hold')))).toBe(true)
        const cancel = { requestId: 'cancel-1', sender: { _tag: 'Customer', id: 'ada' } } as const
        expect(yield* bookings.send('booking-1', { _tag: 'CancelRequested' }, cancel)).toEqual({ _tag: 'Suspended' })
        expect((yield* bookings.suspended).map(({ id }) => id)).toEqual(['booking-1'])
        expect(yield* bookings.resume('booking-1')).toEqual({ _tag: 'Resumed' })
        expect(yield* bookings.suspended).toEqual([])
      }),
    )))

  // An operator's resume that leaves the entity suspended is told so, and the act does not fail.
  test('fails no resume that leaves the entity suspended', () =>
    Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const dying = {
          ...booking,
          operations: { ...booking.operations, Hold: operation.atLeastOnce(() => Effect.die('no seats today')) },
        } as unknown as typeof booking
        const broken: typeof booking = { ...dying, work: () => Effect.runSync(Effect.die('broken')) }
        const held = yield* world.create(dying, 'booking-1', { flags: { customer: 'ada', event: 'concert-1', seats: 2 }, sender: ada })
        expect(Exit.isFailure(yield* Effect.exit(held.run('hold')))).toBe(true)
        yield* world.deploy(broken)
        const resumed = yield* (yield* world.handle(broken, { keep: 'forever' })).resume('booking-1')
        expect(resumed._tag).toBe('StillSuspended')
      }),
    )))

  test('fails a handle of a program the world runs another version of', async () => {
    const tacit: typeof booking = { ...booking, project: (state) => ({ ...booking.project(state), canCancel: false }) }
    const exit = await Effect.runPromiseExit(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        yield* world.handle(booking, { keep: 'forever' })
        yield* world.deploy(tacit)
        yield* world.handle(booking, { keep: 'forever' })
      }),
    ))
    expect(reasonOf(exit)).toBe("the world runs another program under the name 'Booking'")
  })

  // A restart makes a new process, and a handle taken before it reaches the process that runs.
  test('reaches the version of the program the world runs when it is called', () =>
    Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const tacit: typeof booking = {
          ...booking,
          project: (state) => ({ ...booking.project(state), canCancel: false }),
        }
        yield* world.create(booking, 'booking-1', { flags: { customer: 'ada', event: 'concert-1', seats: 2 }, sender: ada })
        const bookings = yield* world.handle(booking, { keep: 'forever' })
        expect((yield* bookings.read('booking-1'))?.projection.canCancel).toBe(true)
        yield* world.deploy(tacit)
        // A deploy writes no projection again, and a reindex writes it by the version the world runs.
        yield* bookings.reindex
        expect((yield* bookings.read('booking-1'))?.projection.canCancel).toBe(false)
      }),
    )))

  // A reading that waits is no act, so it holds no act's lock while the act it waits for runs.
  test('answers a reading that waits by the act that changes the projection, and a restart or a deploy interrupts one', () =>
    Effect.runPromise(rehearse.together(
      at,
      Effect.fnUntraced(function*(world) {
        const seats = yield* world.handle(inventory, { keep: 'forever' })
        const made = yield* Effect.forkChild(seats.readAfter('concert-1', 0))
        yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        expect(yield* Fiber.join(made)).toEqual({ step: 1, projection: { open: true, available: 4, canClose: true } })
        const closed = yield* Effect.forkChild(seats.readAfter('concert-1', 1))
        yield* seats.send('concert-1', close, { requestId: 'close-1', sender: organizer })
        expect((yield* Fiber.join(closed)).projection).toEqual({ open: false, available: 4, canClose: false })
        const waiting = yield* Effect.forkChild(seats.readAfter('concert-1', 2))
        yield* Effect.yieldNow
        yield* world.restart
        const exit = yield* Fiber.await(waiting)
        expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        const deployed = yield* Effect.forkChild(seats.readAfter('concert-1', 2))
        yield* Effect.yieldNow
        yield* world.deploy({ ...inventory })
        const ended = yield* Fiber.await(deployed)
        expect(Exit.isFailure(ended) && Cause.hasInterruptsOnly(ended.cause)).toBe(true)
      }),
    )))
})

// A test finds the work under a key with a parameter by the key's name and the parameter.
describe('a rehearsal of keys with a parameter', () => {
  const lines = declare({
    state: Schema.Struct({ lines: Schema.Array(Schema.String) }),
    flags: Schema.Null,
    inbound: Schema.String,
    internal: Schema.String,
    operation: Schema.TaggedStruct('Charge', { line: Schema.String }),
    rejection: Schema.Never,
    sender: Schema.Null,
    projection: Schema.Number,
  })({
    name: 'Lines',
    keys: [key('charge', Schema.String)],
    init: () => ({ lines: [] }),
    update: (message) => (state) =>
      message.startsWith('+')
        ? { lines: [...state.lines, message.slice(1)] }
        : { lines: state.lines.filter((line) => `charged ${line}` !== message) },
    work: (state) => ({ charge: state.lines.map((line) => [line, { _tag: 'Charge', line }] as const) }),
    operations: { Charge: operation(() => Effect.succeed('charged')) },
    project: (state) => state.lines.length,
    indexes: {},
  })

  test('gives the work under each parameter, and answers it alone', () =>
    Effect.runPromise(rehearse(
      lines,
      { at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send('+a')
        yield* rehearsal.send('+b')
        const a = yield* rehearsal.pending('charge', 'a')
        expect(a.key).toEqual({ name: 'charge', parameter: 'a' })
        expect(a.work).toEqual({ _tag: 'Charge', line: 'a' })
        expect(String(a.idempotencyKey)).toBe('["Lines","rehearsal",["charge","a"],1,"in-rehearsal"]')
        expect(yield* rehearsal.answer(a, 'charged a')).toBe('Delivered')
        expect(yield* rehearsal.state).toEqual({ lines: ['b'] })
        expect((yield* rehearsal.pending('charge', 'b')).incarnation).toBe(2)
      }),
    )))
})

// A test names the work by its key where it does not keep the pending, and asserts that a key holds none in one line.
describe('a rehearsal by a key', () => {
  const lines = declare({
    state: Schema.Struct({ lines: Schema.Array(Schema.String) }),
    flags: Schema.Null,
    inbound: Schema.String,
    internal: Schema.String,
    operation: Schema.TaggedStruct('Charge', { line: Schema.String }),
    rejection: Schema.Never,
    sender: Schema.Null,
    projection: Schema.Number,
  })({
    name: 'Lines',
    keys: [key('charge', Schema.String)],
    init: () => ({ lines: [] }),
    update: (message) => (state) =>
      message.startsWith('+')
        ? { lines: [...state.lines, message.slice(1)] }
        : { lines: state.lines.filter((line) => `charged ${line}` !== message) },
    work: (state) => ({ charge: state.lines.map((line) => [line, { _tag: 'Charge', line }] as const) }),
    operations: { Charge: operation(() => Effect.succeed('charged')) },
    project: (state) => state.lines.length,
    indexes: {},
  })

  test('answers the work under a key and its parameter, and gives null under a key that holds none', () =>
    Effect.runPromise(rehearse(
      lines,
      { flags: null, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send('+a')
        yield* rehearsal.send('+b')
        expect(yield* rehearsal.underWay('charge', 'a')).toEqual(yield* rehearsal.pending('charge', 'a'))
        expect(yield* rehearsal.answer('charge', 'a', 'charged a')).toBe('Delivered')
        expect(yield* rehearsal.underWay('charge', 'a')).toBeNull()
        expect((yield* rehearsal.underWay('charge', 'b'))?.work).toEqual({ _tag: 'Charge', line: 'b' })
        expect(yield* rehearsal.state).toEqual({ lines: ['b'] })
        // @ts-expect-error a key that takes a parameter is answered with its parameter
        const _bare = () => rehearsal.answer('charge', 'charged b')
        expect(failure(yield* Effect.exit(rehearsal.answer('charge', 'a', 'charged a')))).toBe(
          `no work is under way under '["charge","a"]'`,
        )
      }),
    )))

  test('fires the timer under a key and its parameter alone, though another is due later', () => {
    const Slot = Schema.Struct({ slot: Schema.String, at: Schema.DateTimeUtcFromMillis })
    const slots = declare({
      state: Schema.Struct({ held: Schema.Array(Slot) }),
      flags: Schema.Null,
      inbound: Schema.Never,
      internal: Schema.TaggedStruct('Ended', { slot: Schema.String }),
      projection: Schema.Number,
    })({
      name: 'Slots',
      keys: [key('slot', Schema.String)],
      init: () => ({
        held: ['b', 'a'].map((slot, index) => ({ slot, at: DateTime.add(placedAt, { hours: 2 - index }) })),
      }),
      update: ({ slot: ended }) => ({ held }) => ({ held: held.filter(({ slot }) => slot !== ended) }),
      work: ({ held }) => ({ slot: held.map(({ slot, at }) => [slot, timer(at, { _tag: 'Ended', slot })] as const) }),
      project: ({ held }) => held.length,
    })
    return Effect.runPromise(rehearse(
      slots,
      { at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        expect(yield* rehearsal.fire('slot', 'a')).toBe('Delivered')
        expect((yield* rehearsal.state).held.map(({ slot }) => slot)).toEqual(['b'])
        expect(yield* rehearsal.fire('slot', 'b')).toBe('Delivered')
        expect((yield* rehearsal.state).held).toEqual([])
      }),
    ))
  })

  test('takes a parameter as the program reads it, and gives the key as its schema encodes it', () => {
    const counted = declare({
      state: Schema.Struct({ left: Schema.Array(Schema.Number) }),
      flags: Schema.Null,
      inbound: Schema.Never,
      internal: Schema.Number,
      operation: Schema.TaggedStruct('Do', {}),
      projection: Schema.Number,
    })({
      name: 'Counted',
      keys: [key('do', Schema.NumberFromString)],
      init: () => ({ left: [6, 7] }),
      update: (done) => ({ left }) => ({ left: left.filter((n) => n !== done) }),
      work: ({ left }) => ({ do: left.map((n) => [n, { _tag: 'Do' }] as const) }),
      operations: { Do: operation(() => Effect.succeed(0)) },
      project: ({ left }) => left.length,
    })
    return Effect.runPromise(rehearse(
      counted,
      { at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        expect((yield* rehearsal.pending('do', 7)).key).toEqual({ name: 'do', parameter: '7' })
        expect(yield* rehearsal.answer('do', 7, 7)).toBe('Delivered')
        expect(yield* rehearsal.state).toEqual({ left: [6] })
      }),
    ))
  })

  test('fires a timer by its key, and refuses to answer it', () =>
    Effect.runPromise(rehearse(
      order,
      { flags: { order: { customer: 'ada', totalInCents: 4_200 } }, sender: ada, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        expect(failure(yield* Effect.exit(rehearsal.answer('payment-deadline', { _tag: 'WarehouseTold' })))).toBe(
          "the work under 'payment-deadline' is a timer: it fires",
        )
        expect(failure(yield* Effect.exit(rehearsal.fire('charge')))).toBe("no work is under way under 'charge'")
        expect(failure(yield* Effect.exit(rehearsal.pending('charge')))).toBe("no work is under way under 'charge'")
        // @ts-expect-error a key without a parameter takes none
        const _extra = () => rehearsal.fire('payment-deadline', 'x')
        expect(yield* rehearsal.fire('payment-deadline')).toBe('Delivered')
        expect(yield* rehearsal.state).toMatchObject({ _tag: 'Cancelled', reason: 'Unpaid' })
        expect(yield* rehearsal.underWay('payment-deadline')).toBeNull()
      }),
    )))

  test('runs an operation of a world by its key, with a crash and without', () =>
    Effect.runPromise(rehearse.together(
      placedAt,
      Effect.fnUntraced(function*(world) {
        yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
        const held = yield* world.create(booking, 'booking-1', { flags: { customer: 'ada', event: 'concert-1', seats: 2 }, sender: ada })
        expect(failure(yield* Effect.exit(held.fire('hold')))).toBe("the work under 'hold' is an operation: it is answered")
        const hold = yield* held.pending('hold')
        yield* held.run('hold', { crash: true })
        expect((yield* held.pending('hold')).incarnation).toBe(hold.incarnation)
        expect(yield* held.run('hold')).toBe('Delivered')
        expect((yield* held.state)._tag).toBe('Held')
      }),
    )))
})

// A meter arms a timer under a key at a time it is sent, and records the time each message is handled at. Given
// `every`, each firing arms the timer again `every` later, under `next` when it is given one, which then arms the
// first key in its turn.
describe('time that passes', () => {
  const Name = Schema.Literals(['a', 'b'])
  type Name = typeof Name.Type
  const Armed = Schema.Struct({
    key: Name,
    at: Schema.DateTimeUtcFromMillis,
    every: Schema.NullOr(Schema.Number),
    next: Schema.NullOr(Name),
  })
  type Metered = {
    state: { armed: ReadonlyArray<typeof Armed.Type>; seen: ReadonlyArray<string> }
    flags: Readonly<{}>
    inbound: Readonly<{ _tag: 'Arm' } & typeof Armed.Type> | Readonly<{ _tag: 'Ping' }>
    internal: Readonly<{ _tag: 'Rang'; key: Name }>
    operation: never
    key: Name
    parameter: {}
    rejection: never
    sender: Readonly<{ _tag: 'Tester' }>
    projection: number
    index: {}
    services: never
  }
  const seenAs = (what: string, at: DateTime.Utc) => `${what}@${DateTime.formatIso(at)}`
  const meter = (name: string): Program<Metered> => ({
    name,
    keys: { a: null, b: null },
    schemas: {
      state: Schema.Struct({ armed: Schema.Array(Armed), seen: Schema.Array(Schema.String) }),
      flags: Schema.Struct({}),
      inbound: Schema.Union([
        Schema.TaggedStruct('Arm', Armed.fields),
        Schema.TaggedStruct('Ping', {}),
      ]),
      internal: Schema.TaggedStruct('Rang', { key: Name }),
      operation: Schema.Never,
      rejection: Schema.Never,
      sender: Schema.TaggedStruct('Tester', {}),
      projection: Schema.Int,
    },
    init: () => ({ armed: [], seen: [] }),
    update: (message, { at }) => (state) => {
      const seen = [...state.seen, seenAs(message._tag === 'Ping' ? 'Ping' : message.key, at)]
      if (message._tag === 'Ping') return { ...state, seen }
      const others = state.armed.filter(({ key }) => key !== message.key)
      if (message._tag === 'Arm') {
        const { _tag: _, ...armed } = message
        return { armed: [...others, armed], seen }
      }
      const rang = state.armed.find(({ key }) => key === message.key)
      if (rang === undefined || rang.every === null) return { armed: others, seen }
      const again = {
        key: rang.next ?? rang.key,
        at: DateTime.addDuration(at, Duration.millis(rang.every)),
        every: rang.every,
        next: rang.next === null ? null : rang.key,
      }
      return { armed: [...others.filter(({ key }) => key !== again.key), again], seen }
    },
    work: (state) =>
      Object.fromEntries(state.armed.map(({ key, at }) => [key, timer(at, { _tag: 'Rang', key } as const)])),
    operations: {},
    project: (state) => state.seen.length,
    indexes: {},
  })
  const tester = { _tag: 'Tester' } as const
  const hours = (count: number) => DateTime.add(placedAt, { hours: count })

  test('handles a message after it at the time it reached', () =>
    Effect.runPromise(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Ping' }, { sender: tester })
        yield* rehearsal.advance('3 hours')
        yield* rehearsal.send({ _tag: 'Ping' }, { sender: tester })
        yield* rehearsal.advance(0)
        yield* rehearsal.send({ _tag: 'Ping' }, { sender: tester })
        expect((yield* rehearsal.state).seen).toEqual([
          seenAs('Ping', placedAt),
          seenAs('Ping', hours(3)),
          seenAs('Ping', hours(3)),
        ])
      }),
    )))

  test('fires each timer due within it at its time, in their order, and none due after it', () =>
    Effect.runPromise(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Arm', key: 'b', at: hours(2), every: null, next: null }, { sender: tester })
        yield* rehearsal.send({ _tag: 'Arm', key: 'a', at: hours(1), every: 30 * 60 * 1000, next: null }, { sender: tester })
        // Within two hours, `a` fires at 1h, 1h30 and 2h, and `b` at 2h, after `a` by the order of the keys.
        yield* rehearsal.advance('2 hours')
        expect(yield* rehearsal.underWay('b')).toBeNull()
        yield* rehearsal.send({ _tag: 'Ping' }, { sender: tester })
        expect((yield* rehearsal.state).seen.slice(2)).toEqual([
          seenAs('a', hours(1)),
          seenAs('a', hours(1.5)),
          seenAs('a', hours(2)),
          seenAs('b', hours(2)),
          seenAs('Ping', hours(2)),
        ])
        expect((yield* rehearsal.pending('a')).work).toEqual(timer(hours(2.5), { _tag: 'Rang', key: 'a' }))
      }),
    )))

  test('fires two timers of an entity due at one time in the order of their keys', () =>
    Effect.runPromise(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Arm', key: 'b', at: hours(1), every: null, next: null }, { sender: tester })
        yield* rehearsal.send({ _tag: 'Arm', key: 'a', at: hours(1), every: null, next: null }, { sender: tester })
        yield* rehearsal.advance('1 hour')
        expect((yield* rehearsal.state).seen.slice(2)).toEqual([seenAs('a', hours(1)), seenAs('b', hours(1))])
      }),
    )))

  // The JSON of `["slot","A"]` comes before that of `["slot","a"]`, though a comparison of the locale puts `a` first.
  test('fires two timers of an entity due at one time by the JSON of their key and its parameter', () => {
    const slots = declare({
      state: Schema.Struct({ armed: Schema.Array(Schema.String), seen: Schema.Array(Schema.String) }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Arm', { slot: Schema.String }),
      internal: Schema.TaggedStruct('Rang', { slot: Schema.String }),
      operation: Schema.Never,
      rejection: Schema.Never,
      projection: Schema.Int,
    })({
      name: 'Slots',
      keys: [key('slot', Schema.String)],
      init: () => ({ armed: [], seen: [] }),
      update: (message) => (state) =>
        message._tag === 'Arm'
          ? { ...state, armed: [...state.armed, message.slot] }
          : { armed: state.armed.filter((slot) => slot !== message.slot), seen: [...state.seen, message.slot] },
      work: (state) => ({
        slot: state.armed.map((slot) => [slot, timer(hours(1), { _tag: 'Rang', slot } as const)] as const),
      }),
      operations: {},
      project: (state) => state.seen.length,
      indexes: {},
    })
    return Effect.runPromise(rehearse(
      slots,
      { at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        for (const slot of ['b', 'a', 'A']) yield* rehearsal.send({ _tag: 'Arm', slot })
        yield* rehearsal.advance('1 hour')
        expect((yield* rehearsal.state).seen).toEqual(['A', 'a', 'b'])
      }),
    ))
  })

  test('fires a timer due before the time already reached when it passes', () =>
    Effect.runPromise(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: hours(1) },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Arm', key: 'a', at: placedAt, every: null, next: null }, { sender: tester })
        yield* rehearsal.advance(0)
        expect((yield* rehearsal.state).seen).toEqual([seenAs('a', hours(1)), seenAs('a', hours(1))])
      }),
    )))

  // Bug 93: a time between two milliseconds made a timer armed from it a defect, though the runtime, whose clock
  // reads whole milliseconds, runs the program. The rehearsal's time stays at a whole millisecond.
  test('fails on a duration or a start between two milliseconds, and a timer armed after whole microseconds fires', async () => {
    const between = await Effect.runPromiseExit(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: placedAt },
      (rehearsal) => rehearsal.advance(Duration.micros(1500n)),
    ))
    expect(failure(between)).toStartWith('time passes by whole milliseconds, not ')
    const startedBetween = DateTime.addDuration(placedAt, Duration.micros(500n))
    const start = await Effect.runPromiseExit(rehearse(meter('Meter'), { flags: {}, sender: tester, at: startedBetween }, () => Effect.void))
    expect(failure(start)).toBe(`a rehearsal starts at a whole millisecond, not ${DateTime.toEpochMillis(startedBetween)}`)
    const world = await Effect.runPromiseExit(rehearse.together(startedBetween, () => Effect.void))
    expect(failure(world)).toBe(`a rehearsal starts at a whole millisecond, not ${DateTime.toEpochMillis(startedBetween)}`)
    await Effect.runPromise(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.advance(Duration.micros(2000n))
        yield* rehearsal.send({ _tag: 'Arm', key: 'a', at: placedAt, every: 1000, next: null }, { sender: tester })
        yield* rehearsal.advance('2 seconds')
        expect((yield* rehearsal.state).seen.length).toBeGreaterThan(2)
      }),
    ))
  })

  test('fails on a duration below zero or infinite, and on a timer armed again at a time already reached', async () => {
    const backwards = await Effect.runPromiseExit(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: placedAt },
      (rehearsal) => rehearsal.advance('-1 second'),
    ))
    expect(failure(backwards)).toBe('time passes by a finite duration of zero or more, not -1s')
    const endless = await Effect.runPromiseExit(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: placedAt },
      (rehearsal) => rehearsal.advance(Duration.infinity),
    ))
    expect(failure(endless)).toStartWith('time passes by a finite duration of zero or more, not ')
    const looping = await Effect.runPromiseExit(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Arm', key: 'a', at: hours(1), every: 0, next: null }, { sender: tester })
        yield* rehearsal.advance('1 day')
      }),
    ))
    expect(failure(looping)).toBe(
      "the timer under 'a' of Meter 'rehearsal', due at 2026-10-30T11:00:00.000Z, fires after 1000 timers armed due " +
        'no later, and time would never pass',
    )
  }, 30_000)

  // Two timers that arm each other at one time loop as one timer does, though neither arms itself.
  test('fails on two timers that arm each other again at a time already reached', async () => {
    const looping = await Effect.runPromiseExit(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Arm', key: 'a', at: hours(1), every: 0, next: 'b' }, { sender: tester })
        yield* rehearsal.advance('1 day')
      }),
    ))
    expect(failure(looping)).toBe(
      "the timer under 'a' of Meter 'rehearsal', due at 2026-10-30T11:00:00.000Z, fires after 1000 timers armed due " +
        'no later, and time would never pass',
    )
  }, 30_000)

  // A key fires again at a later time: each firing arms the other key an hour on, and three hours pass.
  test('fires two timers that arm each other later, each at its time', () =>
    Effect.runPromise(rehearse(
      meter('Meter'),
      { flags: {}, sender: tester, at: placedAt },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Arm', key: 'a', at: hours(1), every: 60 * 60 * 1000, next: 'b' }, { sender: tester })
        yield* rehearsal.advance('3 hours')
        expect((yield* rehearsal.state).seen.slice(1)).toEqual([
          seenAs('a', hours(1)),
          seenAs('b', hours(2)),
          seenAs('a', hours(3)),
        ])
        expect((yield* rehearsal.pending('b')).work).toEqual(timer(hours(4), { _tag: 'Rang', key: 'b' }))
      }),
    )))

  test('fires the timers of every entity of a world in the order of their times', () =>
    Effect.runPromise(rehearse.together(
      placedAt,
      Effect.fnUntraced(function*(world) {
        const one = yield* world.create(meter('One'), 'one', { flags: {}, sender: tester })
        const other = yield* world.create(meter('Other'), 'other', { flags: {}, sender: tester })
        yield* other.send({ _tag: 'Arm', key: 'a', at: hours(1), every: null, next: null }, { sender: tester })
        yield* one.send({ _tag: 'Arm', key: 'a', at: hours(2), every: null, next: null }, { sender: tester })
        yield* world.advance('90 minutes')
        yield* one.send({ _tag: 'Ping' }, { sender: tester })
        expect((yield* other.state).seen.slice(1)).toEqual([seenAs('a', hours(1))])
        expect((yield* one.state).seen.slice(1)).toEqual([seenAs('Ping', hours(1.5))])
        yield* world.advance('1 hour')
        expect((yield* one.state).seen.slice(2)).toEqual([seenAs('a', hours(2))])
      }),
    )))

  // Time never moves back, so a timer seen at its own time fired before the later one.
  test("fires another entity's timer due earlier on the way to a member's own", () =>
    Effect.runPromise(rehearse.together(
      placedAt,
      Effect.fnUntraced(function*(world) {
        const one = yield* world.create(meter('One'), 'one', { flags: {}, sender: tester })
        const other = yield* world.create(meter('Other'), 'other', { flags: {}, sender: tester })
        yield* other.send({ _tag: 'Arm', key: 'a', at: hours(1), every: null, next: null }, { sender: tester })
        yield* one.send({ _tag: 'Arm', key: 'a', at: hours(2), every: null, next: null }, { sender: tester })
        expect(yield* one.fire('a')).toBe('Delivered')
        expect((yield* other.state).seen.slice(1)).toEqual([seenAs('a', hours(1))])
        expect((yield* one.state).seen.slice(1)).toEqual([seenAs('a', hours(2))])
      }),
    )))

  // Of two timers due at one time, the one of the entity created first fires first, whatever the order they were
  // armed in, so a scenario replays the same steps.
  test('fires the timers of two entities due at one time in the order the entities were created', () => {
    const fired: Array<string> = []
    const logged = (name: string): Program<Metered> => {
      const plain = meter(name)
      return {
        ...plain,
        update: (message, meta) => {
          if (message._tag === 'Rang') fired.push(name)
          return plain.update(message, meta)
        },
      }
    }
    return Effect.runPromise(rehearse.together(
      placedAt,
      Effect.fnUntraced(function*(world) {
        const first = yield* world.create(logged('First'), 'first', { flags: {}, sender: tester })
        const second = yield* world.create(logged('Second'), 'second', { flags: {}, sender: tester })
        yield* second.send({ _tag: 'Arm', key: 'a', at: hours(1), every: null, next: null }, { sender: tester })
        yield* first.send({ _tag: 'Arm', key: 'a', at: hours(1), every: null, next: null }, { sender: tester })
        yield* world.advance('1 hour')
        expect(fired).toEqual(['First', 'Second'])
      }),
    ))
  })
})

// A program that leaves its sender out takes requests as any program does: a request is its request id, and a second
// send under the id is answered the first reply, whatever message it carries.
describe('a program with no sender', () => {
  const counter = declare({
    state: Schema.Struct({ total: Schema.Int }),
    inbound: Schema.TaggedStruct('Add', { n: Schema.Int }),
    flags: Schema.Null,
    internal: Schema.Never,
    operation: Schema.Never,
    rejection: Schema.Never,
    projection: Schema.Struct({ total: Schema.Int }),
  })({
    name: 'Counter',
    keys: [],
    init: () => ({ total: 0 }),
    update: (message) => (state) => ({ total: state.total + message.n }),
    work: () => ({}),
    operations: {},
    project: (state) => state,
    indexes: {},
  })
  test('answers another message under a used request id with the first reply, and applies it not', () =>
    Effect.runPromise(rehearse(counter, { at: placedAt }, Effect.fnUntraced(function*(rehearsal) {
      expect(yield* rehearsal.send({ _tag: 'Add', n: 1 }, { requestId: 'r' })).toEqual({ _tag: 'Accepted' })
      expect(yield* rehearsal.send({ _tag: 'Add', n: 5 }, { requestId: 'r' })).toEqual({ _tag: 'Accepted' })
      expect(yield* rehearsal.state).toEqual({ total: 1 })
    }))))

  test('answers the same message under a used request id as a retry, with the stored reply', () =>
    Effect.runPromise(rehearse(counter, { at: placedAt }, Effect.fnUntraced(function*(rehearsal) {
      expect(yield* rehearsal.send({ _tag: 'Add', n: 1 }, { requestId: 'r' })).toEqual({ _tag: 'Accepted' })
      expect(yield* rehearsal.send({ _tag: 'Add', n: 1 }, { requestId: 'r' })).toEqual({ _tag: 'Accepted' })
      expect(yield* rehearsal.state).toEqual({ total: 1 })
    }))))
})

// A world's `sendFrom` stands for a run of another entity's operation under the key 'rehearsal', under any address
// the test gives, the address of an entity of the world included. Its incarnation is below 1, which no entity draws,
// so the run is none of the entity's own, whose send of the same text is applied as the runtime applies it. The counter of the drawn requests is moved first, onto the incarnation of the operation, so
// that a `sendFrom` drawn from it would forge the operation's request.
describe('a sendFrom under the address of an entity of the world', () => {
  const tally = declare({
    state: Schema.Struct({ total: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.Int,
    rejection: Schema.Never,
    sender: Schema.Null,
    projection: Schema.Int,
  })({
    name: 'Tally',
    init: () => ({ total: 0 }),
    update: (message) => (state) => ({ total: state.total + message }),
    project: ({ total }) => total,
  })
  const pusher = declare({
    state: Schema.Struct({ done: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.Literal('pushed'),
    operation: Schema.TaggedStruct('Push', {}),
    rejection: Schema.Never,
    sender: Schema.Null,
    projection: Schema.Boolean,
  })({
    name: 'Pusher',
    keys: ['rehearsal'],
    init: () => ({ done: false }),
    update: () => () => ({ done: true }),
    work: (state) => state.done ? {} : { rehearsal: { _tag: 'Push' } as const },
    operations: {
      Push: operation.atLeastOnce(() =>
        Effect.as(send(reference<typeof tally>('Tally'), 'tally', 5, 'request'), 'pushed' as const)
      ),
    },
    project: ({ done }) => done,
    indexes: {},
  })

  const worldOf = (act: (
    counted: Member<TypesOf<typeof tally>>,
    pushing: Member<TypesOf<typeof pusher>>,
  ) => Effect.Effect<void>) =>
    Effect.runPromise(rehearse.together(
      placedAt,
      Effect.fnUntraced(function*(world) {
        const counted = yield* world.create(tally, 'tally')
        const pushing = yield* world.create(pusher, 'pusher')
        const { incarnation } = yield* pushing.pending('rehearsal')
        for (let drawn = 1; drawn < incarnation; drawn++) yield* counted.send(0)
        yield* act(counted, pushing)
      }),
    ))

  test("is applied before the entity's own send, and the send after it is applied too", () =>
    worldOf(Effect.fnUntraced(function*(counted, pushing) {
      expect(yield* counted.sendFrom(100, { name: 'Pusher', id: 'pusher' })).toEqual({ _tag: 'Accepted' })
      expect(yield* pushing.run('rehearsal')).toBe('Delivered')
      expect(yield* counted.projection).toBe(105)
    })))

  // The run crashes after its send, so that its work, and the reply kept for it, still hold when `sendFrom` comes.
  test("is applied after the entity's own send, whose reply it is not answered", () =>
    worldOf(Effect.fnUntraced(function*(counted, pushing) {
      yield* pushing.run('rehearsal', { crash: true })
      expect(yield* counted.sendFrom(100, { name: 'Pusher', id: 'pusher' })).toEqual({ _tag: 'Accepted' })
      expect(yield* counted.projection).toBe(105)
      expect(yield* pushing.run('rehearsal')).toBe('Delivered')
      expect(yield* counted.projection).toBe(105)
    })))

  test('is a run of its own each time, applied each time', () =>
    worldOf(Effect.fnUntraced(function*(counted) {
      for (let sent = 0; sent < 3; sent++) yield* counted.sendFrom(100, { name: 'Pusher', id: 'pusher' })
      expect(yield* counted.projection).toBe(300)
    })))
})

// A repeating timer armed from its own last due time, not from the time it fires at, is how a timer catches up after
// a downtime: the runtime fires it once for each period it missed, at once. At one time, a key fires
// again only with a due time later than the one it last fired with.
describe('a repeating timer that catches up', () => {
  type Renewing = {
    state: { periods: number }
    flags: Readonly<{}>
    inbound: Readonly<{ _tag: 'Ping' }>
    internal: Readonly<{ _tag: 'RenewalDue' }>
    operation: never
    key: 'renewal'
    parameter: {}
    rejection: never
    sender: Readonly<{ _tag: 'Tester' }>
    projection: number
    index: {}
    services: never
  }
  // Bills three periods of an hour from `placedAt`, each renewal armed at the end of the periods paid.
  const renewing: Program<Renewing> = {
    name: 'Renewing',
    keys: { renewal: null },
    schemas: {
      state: Schema.Struct({ periods: Schema.Int }),
      flags: Schema.Struct({}),
      inbound: Schema.TaggedStruct('Ping', {}),
      internal: Schema.TaggedStruct('RenewalDue', {}),
      operation: Schema.Never,
      rejection: Schema.Never,
      sender: Schema.TaggedStruct('Tester', {}),
      projection: Schema.Int,
    },
    init: () => ({ periods: 0 }),
    update: (message) => (state) => message._tag === 'RenewalDue' ? { periods: state.periods + 1 } : state,
    work: (state) =>
      state.periods < 3
        ? { renewal: timer(DateTime.add(placedAt, { hours: state.periods + 1 }), { _tag: 'RenewalDue' } as const) }
        : {},
    operations: {},
    project: (state) => state.periods,
    indexes: {},
  }

  test('a renewal created after the periods it bills fires once for each, as the runtime does', () =>
    Effect.runPromise(rehearse(
      renewing,
      { flags: {}, sender: { _tag: 'Tester' }, at: DateTime.add(placedAt, { hours: 3 }) },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.advance(0)
        expect((yield* rehearsal.state).periods).toBe(3)
        expect(yield* rehearsal.underWay('renewal')).toBeNull()
      }),
    )))

  // A plan arms the timers of its first stage, each key at the due time of its first entry there, hours after
  // `placedAt`. A firing takes its key's entry out, and the next stage begins once the first is empty.
  const Name = Schema.Literals(['k', 'l'])
  const Entry = Schema.Struct({ key: Name, hours: Schema.Number })
  type Planned = {
    state: { stages: ReadonlyArray<ReadonlyArray<typeof Entry.Type>>; seen: ReadonlyArray<string> }
    flags: Readonly<{}>
    inbound: Readonly<{ _tag: 'Plan'; stages: ReadonlyArray<ReadonlyArray<typeof Entry.Type>> }>
    internal: Readonly<{ _tag: 'Rang'; key: typeof Name.Type }>
    operation: never
    key: typeof Name.Type
    parameter: {}
    rejection: never
    sender: Readonly<{ _tag: 'Tester' }>
    projection: number
    index: {}
    services: never
  }
  const hours = (count: number) => DateTime.add(placedAt, { hours: count })
  const planned: Program<Planned> = {
    name: 'Planned',
    keys: { k: null, l: null },
    schemas: {
      state: Schema.Struct({ stages: Schema.Array(Schema.Array(Entry)), seen: Schema.Array(Schema.String) }),
      flags: Schema.Struct({}),
      inbound: Schema.TaggedStruct('Plan', { stages: Schema.Array(Schema.Array(Entry)) }),
      internal: Schema.TaggedStruct('Rang', { key: Name }),
      operation: Schema.Never,
      rejection: Schema.Never,
      sender: Schema.TaggedStruct('Tester', {}),
      projection: Schema.Int,
    },
    init: () => ({ stages: [], seen: [] }),
    update: (message, { at }) => (state) => {
      if (message._tag === 'Plan') return { ...state, stages: message.stages }
      const [first = [], ...rest] = state.stages
      const taken = first.findIndex(({ key }) => key === message.key)
      const left = first.filter((_, index) => index !== taken)
      const seen = [...state.seen, `${message.key}@${DateTime.formatIso(at)}`]
      return { stages: left.length === 0 ? rest : [left, ...rest], seen }
    },
    work: (state) => {
      const work: Partial<Record<typeof Name.Type, Timer<Planned['internal']>>> = {}
      for (const { key, hours: due } of state.stages[0] ?? []) {
        work[key] ??= timer(hours(due), { _tag: 'Rang', key })
      }
      return work
    },
    operations: {},
    project: (state) => state.seen.length,
    indexes: {},
  }
  const tester = { _tag: 'Tester' } as const
  // Plans `stages` at the time 10, lets two hours pass, and gives what fired, and when, to `check`.
  const plan = (stages: Planned['inbound']['stages'], check: (seen: ReadonlyArray<string>) => void = () => {}) =>
    rehearse(
      planned,
      { flags: {}, sender: tester, at: hours(10) },
      Effect.fnUntraced(function*(rehearsal) {
        yield* rehearsal.send({ _tag: 'Plan', stages }, { sender: tester })
        yield* rehearsal.advance('2 hours')
        check((yield* rehearsal.state).seen)
      }),
    )

  // `k` fires due at 5 at the time 10, `l` moves time to 11, and only then is `k` armed at 4, which is no loop.
  test('a key armed again at an earlier due time fires once time has moved', () =>
    Effect.runPromise(plan(
      [[{ key: 'k', hours: 5 }, { key: 'l', hours: 11 }], [{ key: 'k', hours: 4 }]],
      (seen) =>
        expect(seen).toEqual([
          `k@${DateTime.formatIso(hours(10))}`,
          `l@${DateTime.formatIso(hours(11))}`,
          `k@${DateTime.formatIso(hours(11))}`,
        ]),
    )))

  // Neither plan loops, though each arms a key again at a due time no later than its last, both passed.
  test('a key armed again at a due time already passed fires, where its state is another', async () => {
    const at = DateTime.formatIso(hours(10))
    const fired = async (stages: Planned['inbound']['stages']) => {
      let all: ReadonlyArray<string> = []
      await Effect.runPromise(plan(stages, (seen) => void (all = seen)))
      return all
    }
    expect(await fired([[{ key: 'k', hours: 7 }], [{ key: 'k', hours: 5 }]])).toEqual([`k@${at}`, `k@${at}`])
    const turns = [[{ key: 'k', hours: 5 }], [{ key: 'l', hours: 3 }]] as const
    expect(await fired([...turns, ...turns])).toEqual([`k@${at}`, `l@${at}`, `k@${at}`, `l@${at}`])
  })
})

// In a world, an entity reaches another only through an operation, which runs when the test runs it, and the firing
// of a timer reaches only its own entity, whose `update` is pure. So the order in which two entities' timers due at
// one time fire changes nothing a test reads of either: its state, its projection and its work under way. `advance` fires first the timer of the entity created first, so two worlds that create the same
// entities in two orders, and do the same to each, fire such timers in two orders.
describe("the order of two entities' timers due at one time", () => {
  const keys = ['payment-deadline', 'charge', 'tell-warehouse', 'email-shipment', 'refund'] as const
  type Act =
    | Readonly<{ _tag: 'Pay' | 'Cancel' | 'Decline'; entity: number }>
    | Readonly<{ _tag: 'Advance'; minutes: number }>
  const act: (count: number) => fc.Arbitrary<Act> = (count) =>
    fc.oneof(
      fc.record({
        _tag: fc.constantFrom('Pay' as const, 'Cancel' as const, 'Decline' as const),
        entity: fc.integer({ min: 0, max: count - 1 }),
      }),
      fc.record({ _tag: fc.constant('Advance' as const), minutes: fc.integer({ min: 0, max: 40 }) }),
    )
  const history = fc.integer({ min: 2, max: 4 }).chain((count) =>
    fc.record({
      count: fc.constant(count),
      creation: fc.shuffledSubarray(Array.from({ length: count }, (_, index) => index), { minLength: count }),
      acts: fc.array(act(count), { maxLength: 12 }),
    })
  )

  /** What a test reads of each entity once the history has run, by its id, and how the rehearsal ended. */
  type Order = typeof order extends Program<infer T> ? T : never
  const read = (program: Program<Order>, count: number, creation: ReadonlyArray<number>, acts: ReadonlyArray<Act>) =>
    Effect.gen(function*() {
      const seen: Record<string, unknown> = {}
      const exit = yield* Effect.exit(rehearse.together(placedAt, Effect.fnUntraced(function*(world: World) {
        const members: Array<Member<Order>> = []
        for (const index of creation) members[index] = yield* world.create(program, `order-${index}`, asked)
        const ids = Array.from({ length: count }, (_, index) => index)
        const snapshot = Effect.gen(function*() {
          for (const index of ids) {
            const member = members[index]!
            const underWay: Record<string, unknown> = {}
            for (const key of keys) underWay[key] = yield* member.underWay(key)
            seen[`order-${index}`] = { state: yield* member.state, projection: yield* member.projection, underWay }
          }
        })
        for (const next of acts) {
          if (next._tag === 'Advance') {
            yield* world.advance({ minutes: next.minutes })
            continue
          }
          const member = members[next.entity]!
          if (next._tag === 'Pay') yield* member.send({ _tag: 'PayRequested', payment: 'card' }, { sender: ada })
          if (next._tag === 'Cancel') yield* member.send({ _tag: 'CancelRequested' }, { sender: ada })
          if (next._tag === 'Decline' && (yield* member.underWay('charge')) !== null) {
            yield* member.answer('charge', { _tag: 'ChargeDeclined' })
          }
        }
        yield* world.advance({ minutes: 40 })
        yield* snapshot
      })))
      return { exit: exit._tag, seen }
    })

  const alike = (program: () => Program<Order>) =>
    fc.asyncProperty(history, async ({ count, creation, acts }) => {
      const inOrder = await Effect.runPromise(
        read(program(), count, Array.from({ length: count }, (_, index) => index), acts),
      )
      const shuffled = await Effect.runPromise(read(program(), count, creation, acts))
      expect(shuffled).toEqual(inOrder)
      expect(inOrder.exit).toBe('Success')
    })

  test('changes nothing a test reads of the entities', async () => {
    await fc.assert(alike(() => order), { numRuns: 200 })
  }, 60_000)

  // A defect suspends the broken entity alone, as in the runtime: `advance` fires the other one either way, and fails
  // once time has passed.
  test('with a defect among them, suspends the broken entity alone, whichever was created first', async () => {
    const breaking: Program<Order> = {
      ...order,
      update: (message, meta) => (state) =>
        message._tag === 'PaymentDeadlinePassed' && state.order.totalInCents === 13
          ? defect('the deadline of the broken order')
          : order.update(message, meta)(state),
    }
    const broken = { order: { customer: 'ada', totalInCents: 13 } }
    const run = async (brokenFirst: boolean) => {
      const read: Array<unknown> = []
      const exit = await Effect.runPromiseExit(rehearse.together(placedAt, Effect.fnUntraced(function*(world: World) {
        const created: Record<string, Member<Order>> = {}
        for (const id of brokenFirst ? ['broken', 'sound'] : ['sound', 'broken']) {
          created[id] = yield* world.create(breaking, id, { flags: id === 'broken' ? broken : start.flags, sender: ada })
        }
        const advanced = yield* Effect.exit(world.advance({ minutes: 40 }))
        read.push(advanced._tag, (yield* created['sound']!.state)._tag)
      })))
      return { read, exit: exit._tag }
    }
    expect({ brokenFirst: await run(true), soundFirst: await run(false) }).toEqual({
      brokenFirst: { read: ['Failure', 'Cancelled'], exit: 'Success' },
      soundFirst: { read: ['Failure', 'Cancelled'], exit: 'Success' },
    })
  })

  // A restart steps every entity that holds an operation, as a new process does, and leaves a suspended one as it
  // is: an email under way is told unsure, whichever entity was created first.
  test('a restart after a caught defect activates every entity with an operation, whichever was created first', async () => {
    const breaking: Program<Order> = {
      ...order,
      update: (message, meta) => (state) =>
        message._tag === 'PaymentDeadlinePassed' && state.order.totalInCents === 13
          ? defect('the deadline of the broken order')
          : order.update(message, meta)(state),
    }
    const broken = { order: { customer: 'ada', totalInCents: 13 } }
    const run = async (brokenFirst: boolean) => {
      const read: Array<unknown> = []
      const exit = await Effect.runPromiseExit(rehearse.together(placedAt, Effect.fnUntraced(function*(world: World) {
        const created: Record<string, Member<Order>> = {}
        for (const id of brokenFirst ? ['broken', 'sound'] : ['sound', 'broken']) {
          created[id] = yield* world.create(breaking, id, { flags: id === 'broken' ? broken : start.flags, sender: ada })
        }
        const sound = created['sound']!
        yield* sound.send({ _tag: 'PayRequested', payment: 'card' }, { sender: ada })
        yield* sound.answer('charge', { _tag: 'ChargeSucceeded', charge: 'ch-1' })
        yield* sound.answer('tell-warehouse', { _tag: 'WarehouseTold' })
        yield* sound.send({ _tag: 'ShipmentReported', tracking: 't-1' }, { sender: { _tag: 'Warehouse' } })
        const before = yield* sound.state
        read.push(before._tag === 'Shipped' ? before.email : before._tag)
        read.push((yield* Effect.exit(world.advance({ minutes: 40 })))._tag)
        read.push((yield* created['broken']!.suspension)?.on._tag)
        read.push((yield* Effect.exit(world.restart))._tag)
        read.push((yield* created['broken']!.suspension)?.on._tag)
        const after = yield* sound.state
        read.push(after._tag === 'Shipped' ? after.email : after._tag)
      })))
      return { read, exit: exit._tag }
    }
    expect({ brokenFirst: await run(true), soundFirst: await run(false) }).toEqual({
      brokenFirst: { read: ['Sending', 'Failure', 'Message', 'Success', 'Message', 'Unsure'], exit: 'Success' },
      soundFirst: { read: ['Sending', 'Failure', 'Message', 'Success', 'Message', 'Unsure'], exit: 'Success' },
    })
  })

  // A receiver's defect on a message fails the request alone, and the sender's run dies of it: a runner that dies
  // suspends its own entity, as in the runtime. The order of entities shows nowhere.
  test('a run whose receiver defects on its message suspends the sender, and not the receiver', async () => {
    type Inventory = typeof inventory extends Program<infer T> ? T : never
    const breaking: Program<Inventory> = {
      ...inventory,
      update: (message, meta) => (state) =>
        message._tag === 'HoldRequested'
          ? defect('the hold of the broken inventory')
          : inventory.update(message, meta)(state),
    }
    const read: Array<unknown> = []
    const exit = await Effect.runPromiseExit(rehearse.together(placedAt, Effect.fnUntraced(function*(world: World) {
      const seats = yield* world.create(breaking, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
      const held = yield* world.create(booking, 'booking-1', { flags: { customer: 'ada', event: 'concert-1', seats: 2 }, sender: ada })
      const ran = yield* Effect.exit(held.run('hold'))
      const failed = Exit.isFailure(ran) ? Cause.squash(ran.cause) : null
      read.push(failed instanceof EntitySuspended ? failed.entity : failed)
      const reason = failed instanceof EntitySuspended ? failed.cause : null
      read.push(reason instanceof InvariantDefect ? reason.reason : reason)
      read.push((yield* held.suspension)?.on._tag, yield* seats.suspension, (yield* seats.state).held)
    })))
    expect({ read, exit: exit._tag }).toEqual({
      read: [{ name: 'Booking', id: 'booking-1' }, 'the hold of the broken inventory', 'Operation', null, {}],
      exit: 'Success',
    })
  })

  // The run's request suspends the receiver, and leaves the run with no reply. Each is told, and the suspension first.
  test('a run whose request suspends its receiver fails with the suspension, and with the reply it has not', async () => {
    type Inventory = typeof inventory extends Program<infer T> ? T : never
    const unreadable: Program<Inventory> = { ...inventory, project: () => defect('the inventory cannot be read') }
    const read: Array<unknown> = []
    await Effect.runPromise(rehearse.together(placedAt, Effect.fnUntraced(function*(world: World) {
      const seats = yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
      const held = yield* world.create(booking, 'booking-1', { flags: { customer: 'ada', event: 'concert-1', seats: 2 }, sender: ada })
      yield* world.deploy(unreadable)
      const thrown = (exit: Exit.Exit<unknown, unknown>) =>
        Exit.isFailure(exit) ? exit.cause.reasons.map((one) => (Cause.isDieReason(one) ? one.defect : one)) : []
      read.push(...thrown(yield* Effect.exit(held.run('hold'))))
      // A send to the entity that the same act suspended says the suspension again, which is told once.
      yield* world.deploy(inventory)
      yield* seats.resume
      yield* world.deploy(unreadable)
      const from = { name: 'Elsewhere', id: 'e' }
      const request = { _tag: 'HoldRequested', seats: 1 } as const
      read.push(...thrown(yield* Effect.exit(seats.sendFrom(request, from))))
    })))
    expect(read.map((one) => (one instanceof Error ? one.message : one))).toEqual([
      expect.stringContaining("Inventory 'concert-1' is suspended"),
      'a receiver of Inventory has no reply yet',
      expect.stringContaining("Inventory 'concert-1' is suspended"),
    ])
  })

  // A receiver suspended has no reply, so a run that sends to it fails with no step, and its operation stays under
  // way, as the runtime leaves an operation answered `Suspended` waiting for the receiver's resumption.
  test('a run whose receiver is suspended leaves its operation under way', async () => {
    type Inventory = typeof inventory extends Program<infer T> ? T : never
    // A new version that dies on every stored state. The inventory holds no operation, so the deploy leaves it, and
    // its next transaction, the run's request, activates and suspends it.
    const unreadable: Program<Inventory> = { ...inventory, project: () => defect('the inventory cannot be read') }
    const read: Array<unknown> = []
    const exit = await Effect.runPromiseExit(rehearse.together(placedAt, Effect.fnUntraced(function*(world: World) {
      const seats = yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
      const held = yield* world.create(booking, 'booking-1', { flags: { customer: 'ada', event: 'concert-1', seats: 2 }, sender: ada })
      read.push((yield* Effect.exit(world.deploy(unreadable)))._tag, yield* seats.suspension)
      read.push((yield* Effect.exit(held.run('hold')))._tag, (yield* seats.suspension)?.on._tag)
      read.push((yield* held.state)._tag, (yield* held.underWay('hold')) !== null, yield* held.suspension)
    })))
    expect({ read, exit: exit._tag }).toEqual({
      read: ['Success', null, 'Failure', 'Activation', 'Holding', true, null],
      exit: 'Success',
    })
  })
})

// A suspension closes the world, and a failure that suspends no entity leaves it open. Which failures
// suspend an entity today, in a rehearsal: a later message to the entity is handled only where none did.
describe('a failure a scenario catches', () => {
  const flags = { customer: 'ada', event: 'concert-1', seats: 2 }
  const customer = { _tag: 'Customer', id: 'ada' } as const
  const ended = <A, E>(effect: Effect.Effect<A, E>) => Effect.map(Effect.exit(effect), (exit) => exit._tag)

  test('of a mistake of the test or of update on a caller\'s message suspends no entity, and one of a firing does', async () => {
    const seen: Record<string, unknown> = {}
    await Effect.runPromise(rehearse.together(placedAt, Effect.fnUntraced(function*(world: World) {
      const placed = yield* world.create(order, 'order-1', asked)
      const cancel = placed.send({ _tag: 'CancelRequested' }, { sender: ada })
      seen['a message its schema refuses'] = [
        yield* ended(placed.send({ _tag: 'PayRequested', payment: 5 as never }, { sender: ada })),
        yield* ended(placed.send({ _tag: 'PayRequested', payment: 'card' }, { sender: ada })),
      ]
      seen['an answer to a timer'] = [
        yield* ended(placed.answer('payment-deadline' as never, { _tag: 'PaymentDeadlinePassed' } as never)),
        yield* ended(cancel),
      ]
      seen['a creation of an entity that exists'] = [
        yield* ended(world.create(order, 'order-1', asked)),
        yield* ended(cancel),
      ]
      seen['an id the runtime refuses'] = [yield* ended(world.create(order, '', asked)), yield* ended(cancel)]
      // A defect of `update` on a caller's message fails that request alone, and one on a timer's firing suspends
      // the entity: the next message to it is not handled.
      const breaking: Program<TypesOf<typeof order>> = {
        ...order,
        name: 'Breaking',
        update: (message, meta) => (state) =>
          message._tag === 'CancelRequested'
            ? defect('the cancellation breaks')
            : message._tag === 'PaymentDeadlinePassed'
            ? defect('the deadline breaks')
            : order.update(message, meta)(state),
      }
      const broken = yield* world.create(breaking, 'order-2', asked)
      seen['a defect of update on a caller\'s message'] = [
        yield* ended(broken.send({ _tag: 'CancelRequested' }, { sender: ada })),
        yield* ended(broken.send({ _tag: 'PayRequested', payment: 'card' }, { sender: ada })),
      ]
      const late = yield* world.create(breaking, 'order-3', asked)
      seen['a defect of update on a firing'] = [
        yield* ended(world.advance({ minutes: 40 })),
        yield* ended(late.send({ _tag: 'PayRequested', payment: 'card' }, { sender: ada })),
      ]
    })))
    expect(seen).toEqual({
      'a message its schema refuses': ['Failure', 'Success'],
      'an answer to a timer': ['Failure', 'Success'],
      'a creation of an entity that exists': ['Failure', 'Success'],
      'an id the runtime refuses': ['Failure', 'Success'],
      'a defect of update on a caller\'s message': ['Failure', 'Success'],
      'a defect of update on a firing': ['Failure', 'Failure'],
    })
  })

  // A defect of an operation suspends its entity, as in the runtime (`docs/design.md`, under Defects), so the entity
  // handles no later message.
  test("of an operation's defect suspends its entity, as in the runtime", async () => {
    const twice = {
      ...booking,
      name: 'Twice',
      operations: {
        ...booking.operations,
        Hold: operation(({ event, seats }: { _tag: 'Hold'; event: string; seats: number }) =>
          Effect.gen(function*() {
            yield* send(inventory, event, { _tag: 'HoldRequested', seats }, 'hold')
            yield* send(inventory, event, { _tag: 'HoldRequested', seats }, 'hold')
            return { _tag: 'SeatsHeld' } as const
          })
        ),
      },
    } as unknown as typeof booking
    // The storage keys a wait by the name an operation sends under, so a name that is no text is the operation's.
    const sendingUnder = (under: string, name: string) => ({
      ...booking,
      name,
      operations: {
        ...booking.operations,
        Hold: operation(({ event, seats }: { _tag: 'Hold'; event: string; seats: number }) =>
          Effect.as(
            send(inventory, event, { _tag: 'HoldRequested', seats }, under),
            { _tag: 'SeatsHeld' } as const,
          )
        ),
      },
    } as unknown as typeof booking)
    const dying = {
      ...booking,
      name: 'Dying',
      operations: { ...booking.operations, Hold: operation(() => Effect.die('the hold dies')) },
    } as unknown as typeof booking
    // A run that ends interrupted by itself neither completed nor died, so it dies.
    const interrupted = {
      ...booking,
      name: 'Interrupted',
      operations: { ...booking.operations, Hold: operation(() => Effect.interrupt) },
    } as unknown as typeof booking
    const seen: Record<string, unknown> = {}
    await Effect.runPromise(rehearse.together(placedAt, Effect.fnUntraced(function*(world: World) {
      yield* world.create(inventory, 'concert-1', { flags: { capacity: 4 }, sender: organizer })
      const programs = [
        ['a run that sends twice under one name', twice],
        ['a runner that dies', dying],
        ['a runner that ends interrupted', interrupted],
      ] as const
      for (const [name, program] of programs) {
        const held = yield* world.create(program, 'booking-1', { flags, sender: ada })
        seen[name] = [
          yield* ended(held.run('hold')),
          yield* ended(held.send({ _tag: 'CancelRequested' }, { sender: customer })),
        ]
      }
      // The JSON of a name holds at most 256 bytes of UTF-8, the quotes with it.
      for (const [at, under] of ['hold\u0000', 'hold\ud800', 'é'.repeat(128)].entries()) {
        const held = yield* world.create(sendingUnder(under, `Unnamed${at}`), 'booking-1', { flags, sender: ada })
        const suspended = failure(yield* Effect.exit(held.run('hold')))
        expect(suspended).toBeInstanceOf(EntitySuspended)
        expect(suspended).toMatchObject({
          cause: { reason: `the operation sent under the name ${JSON.stringify(under)}, which is no text a database holds` },
        })
      }
      const longest = yield* world.create(sendingUnder('é'.repeat(127), 'Longest'), 'booking-1', { flags, sender: ada })
      expect(yield* longest.run('hold')).toBe('Delivered')
    })))
    expect(seen).toEqual({
      'a run that sends twice under one name': ['Failure', 'Failure'],
      'a runner that dies': ['Failure', 'Failure'],
      'a runner that ends interrupted': ['Failure', 'Failure'],
    })
  })
})

// A rehearsal stores what the runtime stores, and reads it back through the migrations of the program deployed. So
// a retry after a deploy is answered as the runtime answers it, whatever the new version writes otherwise.
describe('a retry after a deploy', () => {
  const Owner = Schema.Struct({ id: Schema.String })
  const wallet = declare({
    state: Schema.Struct({ spent: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Spend', { n: Schema.Int }),
    rejection: Schema.Struct({ limit: Schema.Int }),
    sender: Owner,
    projection: Schema.Struct({ spent: Schema.Int }),
  })({
    name: 'Wallet',
    init: () => ({ spent: 0 }),
    update: (message) => (state) =>
      state.spent + message.n > 10 ? rejectWith({ limit: 10 }) : { spent: state.spent + message.n },
    project: (state) => state,
  })
  const ann = { id: 'ann' }
  const fields = (json: Json) => json as Readonly<Record<string, Json>>

  // Bug 5 of docs/bugs.md: the rehearsal kept a reply under the text of its request, which a new sender changes.
  test('is given the stored reply where the new version writes the sender otherwise, and applied once', () => {
    const prefixed: typeof wallet = {
      ...wallet,
      schemas: {
        ...wallet.schemas,
        sender: Schema.Struct({
          id: Schema.String.pipe(Schema.decodeTo(
            Schema.String,
            SchemaTransformation.transform({
              decode: (text) => text.slice('user:'.length),
              encode: (id) => `user:${id}`,
            }),
          )),
        }),
      },
      // Nothing stores a sender, so no migration reads one.
      migrations: [{}],
    }
    return Effect.runPromise(rehearse(wallet, { at: placedAt, sender: ann }, Effect.fnUntraced(function*(rehearsal) {
      expect(yield* rehearsal.send({ _tag: 'Spend', n: 3 }, { sender: ann, requestId: 'r' })).toEqual({ _tag: 'Accepted' })
      yield* rehearsal.deploy(prefixed)
      expect(yield* rehearsal.send({ _tag: 'Spend', n: 3 }, { sender: ann, requestId: 'r' })).toEqual({ _tag: 'Accepted' })
      expect(yield* rehearsal.state).toEqual({ spent: 3 })
    })))
  })

  // Bug 107 of docs/bugs.md: the rehearsal compared the retry with the message as the version before encoded it.
  test('is given the stored reply where the new version encodes the message otherwise, and applied once', () => {
    const textual: typeof wallet = {
      ...wallet,
      schemas: {
        ...wallet.schemas,
        inbound: Schema.TaggedStruct('Spend', { n: Schema.NumberFromString }) as unknown as typeof wallet.schemas
          .inbound,
      },
      // Nothing stores an inbound message the library reads back, so no migration reads one.
      migrations: [{}],
    }
    return Effect.runPromise(rehearse(wallet, { at: placedAt, sender: ann }, Effect.fnUntraced(function*(rehearsal) {
      expect(yield* rehearsal.send({ _tag: 'Spend', n: 3 }, { sender: ann, requestId: 'r' })).toEqual({ _tag: 'Accepted' })
      yield* rehearsal.deploy(textual)
      expect(yield* rehearsal.send({ _tag: 'Spend', n: 3 }, { sender: ann, requestId: 'r' })).toEqual({ _tag: 'Accepted' })
      expect(yield* rehearsal.state).toEqual({ spent: 3 })
    })))
  })

  // Bug 108 of docs/bugs.md: the rehearsal gave back the reason as the version before wrote it.
  test('is given the stored reason as the migration of the rejection reads it', () => {
    const cents: typeof wallet = {
      ...wallet,
      update: (message) => (state) =>
        state.spent + message.n > 10 ? rejectWith({ limit: 1_000 }) : { spent: state.spent + message.n },
      migrations: [{ rejection: (json) => ({ limit: Number(fields(json)['limit']) * 100 }) }],
    }
    return Effect.runPromise(rehearse(wallet, { at: placedAt, sender: ann }, Effect.fnUntraced(function*(rehearsal) {
      const refused = { _tag: 'Rejected', reason: { limit: 10 } } as const
      expect(yield* rehearsal.send({ _tag: 'Spend', n: 20 }, { sender: ann, requestId: 'big' })).toEqual(refused)
      yield* rehearsal.deploy(cents)
      expect(yield* rehearsal.send({ _tag: 'Spend', n: 20 }, { sender: ann, requestId: 'big' }))
        .toEqual({ _tag: 'Rejected', reason: { limit: 1_000 } })
    })))
  })
})

// Each scenario passes or fails as the runtime does by itself, where a rehearsal that wrote its own process did not.
describe('a rehearsal is a host of the process the runtime runs', () => {
  const start = DateTime.makeUnsafe(0)

  /** A box that counts what is put in it. A broken one dies at each step, on a state stored too. */
  const boxed = (broken = false) =>
    declare({
      state: Schema.Struct({ got: Schema.Int }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Put', {}),
      projection: Schema.Int,
    })({
      name: 'Box',
      keys: [],
      init: () => ({ got: 0 }),
      update: () => ({ got }) => ({ got: got + 1 }),
      work: () => noWork,
      operations: {},
      project: ({ got }) => (broken ? defect('the box is broken') : got),
    })

  const box = boxed()
  const Box = reference<typeof box>('Box')
  const put = { _tag: 'Put' } as const

  /** Asks once, by `runner`, whose text it keeps. */
  const asker = (runner: () => Effect.Effect<string, never, Entities>) =>
    declare({
      state: Schema.Struct({ told: Schema.NullOr(Schema.String) }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Touch', {}),
      internal: Schema.TaggedStruct('Told', { what: Schema.String }),
      operation: Schema.TaggedStruct('Ask', {}),
      projection: Schema.NullOr(Schema.String),
    })({
      name: 'Asker',
      keys: ['ask'],
      init: () => ({ told: null }),
      update: (message) => (state) => (message._tag === 'Touch' ? state : { told: message.what }),
      work: ({ told }) => (told === null ? { ask: { _tag: 'Ask' } as const } : {}),
      operations: { Ask: operation(() => Effect.map(runner(), (what) => ({ _tag: 'Told', what }) as const)) },
      project: ({ told }) => told,
    })

  /** Rings once, so many minutes after its creation, and keeps the minute it rang at. */
  const bell = (minutes: number, name = 'Bell', migrations: ReadonlyArray<Migration> = []) =>
    declare({
      state: Schema.Struct({ from: Schema.DateTimeUtcFromMillis, rang: Schema.NullOr(Schema.Number) }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Touch', {}),
      internal: Schema.TaggedStruct('Rang', {}),
      projection: Schema.NullOr(Schema.Number),
    })({
      name,
      keys: ['bell'],
      init: (_, { at }) => ({ from: at, rang: null }),
      update: (message, { at }) => (state) =>
        message._tag === 'Touch' ? state : { ...state, rang: DateTime.toEpochMillis(at) / 60_000 },
      work: ({ from, rang }) =>
        rang === null ? { bell: timer(DateTime.add(from, { minutes }), { _tag: 'Rang' } as const) } : {},
      project: ({ rang }) => rang,
      migrations,
    })

  // The step that meets the new version arms the timer anew, after the round read it as due.
  test('advance fires at its time a timer a new version moves later', () =>
    Effect.runPromise(rehearse(bell(10), { at: start }, (rehearsal) =>
      Effect.gen(function*() {
        yield* rehearsal.deploy(bell(20))
        yield* rehearsal.advance({ minutes: 60 })
        expect(yield* rehearsal.projection).toBe(20)
      }))))

  // The runtime sends again until the receiver is resumed, and its runner is told of no defect.
  test('a runner that handles a defect is given none by a receiver that is suspended', () =>
    together((world) =>
      Effect.gen(function*() {
        const receiver = yield* world.create(box, 'b')
        const sender = yield* world.create(
          asker(() => send(Box, 'b', put, 'put').pipe(Effect.map(({ _tag }) => _tag), Effect.catchDefect(() => Effect.succeed('a defect')))),
          'a',
        )
        yield* world.deploy(boxed(true))
        yield* Effect.exit(receiver.send(put))
        expect(yield* receiver.suspension).not.toBeNull()
        yield* Effect.exit(sender.run('ask'))
        expect(yield* sender.projection).toBeNull()
        expect(yield* sender.underWay('ask')).not.toBeNull()
      })
    ))

  // The runtime sends again until the database answers, and its runner is told of no failure. A rehearsal that did so
  // would never end, since the test mends the database after the run alone.
  test('a run whose send fails in the database ends with that failure, and its runner is told nothing', () =>
    together((world) =>
      Effect.gen(function*() {
        const receiver = yield* world.create(box, 'b')
        const sender = yield* world.create(
          asker(() => send(Box, 'b', put, 'put').pipe(Effect.map(({ _tag }) => _tag), Effect.catchDefect(() => Effect.succeed('a defect')))),
          'a',
        )
        // The receiver's step alone fails, so that the sender's would store what its runner was told.
        yield* world.sql`CREATE TRIGGER fails BEFORE UPDATE ON effecttea_entities WHEN NEW.name = 'Box'
          BEGIN SELECT RAISE(ABORT, 'the disk is gone'); END`
        const ran = yield* Effect.exit(sender.run('ask'))
        expect(Exit.isFailure(ran) && SqlError.isSqlError(Cause.squash(ran.cause))).toBe(true)
        yield* world.sql`DROP TRIGGER fails`
        expect(yield* sender.projection).toBeNull()
        expect(yield* sender.suspension).toBeNull()
        yield* sender.run('ask')
        expect(yield* sender.projection).toBe('Accepted')
        expect(yield* receiver.projection).toBe(1)
      })
    ))

  // The runtime interrupts the run as its process dies, and runs the operation again.
  test('a restart while a runner is between two sends leaves its operation under way', () =>
    together((world) =>
      Effect.gen(function*() {
        const reached = yield* Deferred.make<void>()
        const go = yield* Deferred.make<void>()
        yield* world.create(box, 'b')
        const sender = yield* world.create(
          asker(() =>
            Effect.gen(function*() {
              yield* send(Box, 'b', put, 'one')
              yield* Deferred.succeed(reached, undefined)
              yield* Deferred.await(go)
              return (yield* send(Box, 'b', put, 'two'))._tag
            })
          ),
          'a',
        )
        const running = yield* Effect.forkChild(Effect.exit(sender.run('ask')))
        yield* Deferred.await(reached)
        yield* world.restart
        yield* Deferred.succeed(go, undefined)
        yield* Fiber.join(running)
        expect(yield* sender.suspension).toBeNull()
        expect(yield* sender.underWay('ask')).not.toBeNull()
      })
    ))

  /** Two operations at once. The completion of `first` is a defect, until the version that mends it. */
  const pair = (mended: boolean) =>
    declare({
      state: Schema.Struct({ first: Schema.Boolean, second: Schema.Boolean }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Touch', {}),
      internal: Schema.TaggedUnion({ First: {}, Second: {} }),
      operation: Schema.TaggedUnion({ DoFirst: {}, DoSecond: {} }),
      projection: Schema.Boolean,
    })({
      name: 'Pair',
      keys: ['first', 'second'],
      init: () => ({ first: false, second: false }),
      update: (message) => (state) => {
        if (message._tag === 'First') return mended ? { ...state, first: true } : defect('the first is not handled')
        return message._tag === 'Second' ? { ...state, second: true } : state
      },
      work: ({ first, second }) => ({
        ...(first ? {} : { first: { _tag: 'DoFirst' } as const }),
        ...(second ? {} : { second: { _tag: 'DoSecond' } as const }),
      }),
      operations: {
        DoFirst: operation(() => Effect.succeed({ _tag: 'First' } as const)),
        DoSecond: operation(() => Effect.succeed({ _tag: 'Second' } as const)),
      },
      project: ({ second }) => second,
    })

  // A completion waits behind that message, so the resumption handles it.
  test('an answer kept behind the message an entity is suspended on is not told as dropped', () =>
    together((world) =>
      Effect.gen(function*() {
        const member = yield* world.create(pair(false), 'p')
        yield* Effect.exit(member.answer('first', { _tag: 'First' }))
        const told = yield* Effect.exit(member.answer('second', { _tag: 'Second' }))
        yield* world.deploy(pair(true))
        yield* member.resume
        expect(yield* member.projection).toBe(true)
        expect(told).not.toEqual(Exit.succeed('Dropped'))
      })
    ))

  test('a run whose end is kept behind the message an entity is suspended on fails with the suspension', () =>
    together((world) =>
      Effect.gen(function*() {
        const member = yield* world.create(pair(false), 'p')
        yield* Effect.exit(member.answer('first', { _tag: 'First' }))
        const ran = yield* Effect.exit(member.run('second'))
        expect(Exit.isFailure(ran) && Cause.squash(ran.cause)).toBeInstanceOf(EntitySuspended)
        yield* world.deploy(pair(true))
        yield* member.resume
        expect(yield* member.projection).toBe(true)
      })
    ))

  // The rules of a request come before the receiver's program, as in the runtime.
  test('a run that sends twice under one name dies, by a reference to a program the world does not run too', () =>
    together((world) =>
      Effect.gen(function*() {
        const twice = asker(() =>
          Effect.andThen(send(Box, 'b', put, 'put'), Effect.map(send(Box, 'b', put, 'put'), ({ _tag }) => _tag))
        )
        const sender = yield* world.create(twice, 'a')
        expect(Exit.isFailure(yield* Effect.exit(sender.run('ask')))).toBe(true)
      })
    ))

  // The waker passes over the entity, and fires the other's timer.
  test('an entity whose state no migration reads holds back no timer of another entity', () =>
    together((world) =>
      Effect.gen(function*() {
        yield* world.create(bell(1, 'Unread'), 'u')
        const other = yield* world.create(bell(2), 'b')
        yield* world.deploy(bell(1, 'Unread', [{ state: () => defect('the migration breaks') }]))
        yield* Effect.exit(world.advance({ minutes: 5 }))
        expect(yield* other.projection).toBe(2)
      })
    ))

  // Each act is told of the death it met, and `First` is the first program of the world.
  test('an act fails with the death of its own, and not with one an act before it was told', () =>
    together((world) =>
      Effect.gen(function*() {
        const broken = (name: string): ReadonlyArray<Migration> => [{ state: () => defect(`${name} breaks`) }]
        yield* world.create(bell(2, 'First'), 'f')
        yield* world.create(bell(1, 'Second'), 's')
        yield* world.deploy(bell(2, 'First', broken('First')))
        yield* world.deploy(bell(1, 'Second', broken('Second')))
        const told = Effect.map(Effect.exit(world.advance({ minutes: 1 })), (exit) =>
          Exit.isFailure(exit) ? (Cause.squash(exit.cause) as InvariantDefect).reason : 'nothing')
        expect([yield* told, yield* told]).toEqual(['Second breaks', 'First breaks'])
      })
    ))

  // A step owed at once was owed from 0, which is a time later than the rehearsal's by its retry of a millisecond.
  test('a restart one millisecond before 1970 steps the entities that hold an operation', () =>
    Effect.runPromise(rehearse.together(DateTime.makeUnsafe(-1), Effect.fnUntraced(function*(world) {
      type Ended = Readonly<{ _tag: 'Sent' | 'Unsure' }>
      const mail = declare({
        state: Schema.Struct({ is: Schema.Literals(['Sending', 'Sent', 'Unsure']) }),
        flags: Schema.Null,
        inbound: Schema.Never,
        internal: Schema.TaggedUnion({ Sent: {}, Unsure: {} }),
        operation: Schema.TaggedStruct('Mail', {}),
        projection: Schema.String,
      })({
        name: 'Mail',
        keys: ['mail'],
        init: () => ({ is: 'Sending' }),
        update: ({ _tag }) => () => ({ is: _tag }),
        work: ({ is }) => (is === 'Sending' ? { mail: { _tag: 'Mail' } as const } : noWork),
        operations: {
          Mail: operation.atMostOnce(
            (): Effect.Effect<Ended> => Effect.succeed({ _tag: 'Sent' }),
            (): Ended => ({ _tag: 'Unsure' }),
          ),
        },
        project: ({ is }) => is,
      })
      const one = yield* world.create(mail, 'one')
      yield* world.restart
      expect(yield* one.projection).toBe('Unsure')
    }))))

  // The yields between the steps of a fiber are the scheduler's choice.
  test('two requests at once of one run reach a program, wherever a fiber yields', () =>
    Effect.runPromise(
      Effect.provideService(
        rehearse.together(start, (world) =>
          Effect.gen(function*() {
            const both = asker(() =>
              Effect.as(Effect.all([create(box, 'x', 'make'), create(box, 'y', 'make')], { concurrency: 'unbounded' }), 'made')
            )
            yield* world.deploy(box)
            const sender = yield* world.create(both, 'a')
            yield* Effect.exit(sender.run('ask'))
            expect(yield* sender.projection).toBe('made')
          })),
        Scheduler.MaxOpsBeforeYield,
        1,
      ),
    ))
})
