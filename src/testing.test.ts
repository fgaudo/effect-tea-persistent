/**
 * The check of a program's migrations against the cases a test recorded, and of a projection
 * against `update`, by sender, read as a caller reads it.
 */
import { describe, expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import { TestClock } from 'effect/testing'
import { order, type Sender as OrderSender, type State as OrderState } from './fixtures/order.ts'
import { defect, type Json, type Migration, noWork, operation, type Program } from './program.ts'
import { program as declareProgram, reject as rejectStep, rejectWith } from './program.ts'
import { rehearse } from './rehearse.ts'
import { type MigrationCase, migrationViolations, projectionViolations } from './testing.ts'

describe('migrationViolations', () => {
  type T = {
    state: Readonly<{ count: number; label: string }>
    flags: null
    inbound: string
    internal: string
    operation: Readonly<{ _tag: 'Ask' }>
    key: 'ask'
    parameter: {}
    rejection: never
    sender: null
    projection: string
    index: {}
    services: never
  }

  /** Version 1 stored `{ n }`, version 2 `{ count }`, and version 3, this one, adds a label. */
  const migrations: ReadonlyArray<Migration> = [
    { state: (json) => ({ count: (json as Readonly<{ n: number }>).n }) },
    { state: (json) => ({ ...json as Readonly<Record<string, Json>>, label: 'none' }) },
  ]

  const counter = (migrations: ReadonlyArray<Migration>): Program<T> => ({
    name: 'Counter',
    keys: { ask: null },
    schemas: {
      state: Schema.Struct({ count: Schema.Number, label: Schema.String }),
      flags: Schema.Null,
      inbound: Schema.String,
      internal: Schema.String,
      operation: Schema.TaggedStruct('Ask', {}),
      rejection: Schema.Never,
      sender: Schema.Null,
      projection: Schema.String,
    },
    init: () => ({ count: 0, label: 'none' }),
    update: () => (state) => state,
    work: () => noWork,
    operations: { Ask: operation(() => Effect.succeed('asked')) },
    project: ({ label }) => label,
    indexes: {},
    migrations,
  })

  const cases: ReadonlyArray<MigrationCase> = [
    { from: 1, of: 'state', written: { n: 2 }, read: { count: 2 } },
    { from: 2, of: 'state', written: { count: 2 }, read: { count: 2, label: 'none' } },
  ]

  test('a program whose migrations read what their cases recorded breaks none', () => {
    expect(migrationViolations(counter(migrations), cases)).toEqual([])
  })

  test('a case is compared by its content, whatever the order of its keys', () => {
    const reordered: MigrationCase = { from: 2, of: 'state', written: { count: 2 }, read: { label: 'none', count: 2 } }
    expect(migrationViolations(counter(migrations), [cases[0]!, reordered])).toEqual([])
  })

  test('a migration changed since its case was recorded is named, with what it reads now', () => {
    const changed = [{ state: (json: Json) => ({ count: (json as Readonly<{ n: number }>).n * 10 }) }, migrations[1]!]
    expect(migrationViolations(counter(changed), cases)).toEqual([
      { _tag: 'Changed', example: cases[0]!, got: { count: 20 } },
    ])
  })

  test('a case whose row the program’s version cannot read fails, though the migration still reads it', () => {
    const dropped = [migrations[0]!, {}]
    expect(migrationViolations(counter(dropped), [cases[0]!]).map(({ _tag }) => _tag)).toEqual(['Failed'])
  })

  // The case from version 2 meets the migration that dies, and the case from version 1 meets it after its own.
  test('a case whose migration, or a migration after it, dies fails with the reason it dies of', () => {
    const dying = [migrations[0]!, {
      state: () => {
        throw new Error('the label is lost')
      },
    }]
    const reason = expect.stringContaining('the label is lost')
    expect(migrationViolations(counter(dying), cases)).toEqual([
      { _tag: 'Failed', example: cases[0]!, reason },
      { _tag: 'Failed', example: cases[1]!, reason },
    ])
  })

  // `NaN` decodes, and the next state of the entity, which held it too, did not encode: so every message died.
  test('a case whose migration gives what JSON does not hold fails, though the schema decodes it', () => {
    const lost = [migrations[0]!, { state: () => ({ count: NaN, label: 'none' }) }]
    const reason = "the migration of 'state' gives what JSON does not hold"
    const second = { ...cases[1]!, read: { count: NaN, label: 'none' } }
    expect(migrationViolations(counter(lost), [cases[0]!, second])).toEqual([
      { _tag: 'Failed', example: cases[0]!, reason },
      { _tag: 'Failed', example: second, reason },
    ])
  })

  // `String` throws on an object with no prototype, and `message` may be a getter that throws.
  test('a migration that throws a value no text shows is a violation, as any migration that throws', () => {
    const silent = Object.defineProperty(new Error(), 'message', { get: () => defect('no message') })
    for (const thrown of ['ab'.match(/(?<first>a)/)!.groups, silent]) {
      const dying = [{
        state: () => {
          throw thrown
        },
      }, {}]
      expect(migrationViolations(counter(dying), [cases[0]!])).toEqual([
        { _tag: 'Failed', example: cases[0]!, reason: 'a value that no text shows' },
      ])
    }
  })

  test('a migration of a kind no case records is unrecorded, and a case from no migration is unknown', () => {
    const unknown: MigrationCase = { from: 3, of: 'state', written: {}, read: {} }
    const none: MigrationCase = { from: 0, of: 'state', written: {}, read: {} }
    expect(migrationViolations(counter(migrations), [cases[1]!, unknown, none])).toEqual([
      { _tag: 'Unknown', example: unknown },
      { _tag: 'Unknown', example: none },
      { _tag: 'Unrecorded', from: 1, of: 'state' },
    ])
  })
})

describe('projectionViolations', () => {
  const at = DateTime.makeUnsafe('2026-10-30T10:00:00Z')
  const ada: OrderSender = { _tag: 'Customer', id: 'ada' }
  const warehouse: OrderSender = { _tag: 'Warehouse' }
  const told: OrderState = {
    _tag: 'Paid',
    order: { customer: 'ada', totalInCents: 1_000 },
    charge: 'charge-1',
    warehouse: 'Told',
  }

  test('gives allows the sender, so that a projection speaks to each sender of its own', () => {
    const check = projectionViolations(order, {
      CancelRequested: (projection, _, sender) => sender._tag === 'Customer' && projection.canCancel,
      ShipmentReported: (projection, _, sender) => sender._tag === 'Warehouse' && projection.status === 'Paid',
    })
    expect(check(told, [
      { message: { _tag: 'CancelRequested' }, sender: ada },
      { message: { _tag: 'CancelRequested' }, sender: warehouse },
      { message: { _tag: 'ShipmentReported', tracking: 'track-1' }, sender: ada },
      { message: { _tag: 'ShipmentReported', tracking: 'track-1' }, sender: warehouse },
    ], at)).toEqual([])
  })

  test('names the sender of a message allowed and rejected, and of one accepted and not allowed', () => {
    const check = projectionViolations(order, {
      CancelRequested: (projection) => projection.canCancel,
      ShipmentReported: (_projection, _message, sender) => sender._tag === 'Customer',
    })
    expect(check(told, [
      { message: { _tag: 'CancelRequested' }, sender: ada },
      { message: { _tag: 'CancelRequested' }, sender: warehouse },
      { message: { _tag: 'ShipmentReported', tracking: 'track-1' }, sender: ada },
      { message: { _tag: 'ShipmentReported', tracking: 'track-1' }, sender: warehouse },
    ], at)).toEqual([
      { _tag: 'Rejected', message: { _tag: 'CancelRequested' }, sender: warehouse },
      { _tag: 'Rejected', message: { _tag: 'ShipmentReported', tracking: 'track-1' }, sender: ada },
      { _tag: 'Missing', message: { _tag: 'ShipmentReported', tracking: 'track-1' }, sender: warehouse },
    ])
  })

  // A kind named as a field of `Object.prototype` is no predicate of `allows`.
  test('passes over a kind that allows does not hold, though Object.prototype has a field of its name', () => {
    const check = projectionViolations(order, { CancelRequested: (projection) => projection.canCancel })
    expect(check(told, [{ message: { _tag: '__proto__' } as never, sender: ada }], at)).toEqual([])
  })

  test('sends each candidate to update as a caller at the time given, from its sender', () => {
    const seen: Array<unknown> = []
    const desk = declareProgram({
      state: Schema.Struct({}),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Act', {}),
      internal: Schema.Never,
      operation: Schema.Never,
      rejection: Schema.Never,
      sender: Schema.TaggedStruct('Clerk', { id: Schema.String }),
      projection: Schema.Boolean,
    })({
      name: 'Desk',
      keys: [],
      init: () => ({}),
      update: (_message, meta) => (state) => {
        seen.push(meta)
        return state
      },
      work: () => noWork,
      operations: {},
      project: () => true,
      indexes: {},
    })
    const clerk = { _tag: 'Clerk', id: 'cy' } as const
    const later = DateTime.add(at, { hours: 1 })
    const check = projectionViolations(desk, { Act: () => true })
    expect(check({}, [{ message: { _tag: 'Act' }, sender: clerk }], later)).toEqual([])
    expect(seen).toEqual([{ at: later, from: { _tag: 'Caller', sender: clerk } }])
  })
})

describe('projectionViolations steps a message as the runtime does', () => {
  const at = DateTime.makeUnsafe(0)

  /** An order that shows it may be cancelled while its charge is under way, which the cancellation drops. */
  const charging = (delivery: 'Idempotent' | 'Droppable') =>
    declareProgram({
      state: Schema.Struct({ status: Schema.Literals(['Charging', 'Paid', 'Cancelled']) }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Cancel', {}),
      internal: Schema.TaggedStruct('Charged', {}),
      operation: Schema.TaggedStruct('Charge', {}),
      projection: Schema.Struct({ canCancel: Schema.Boolean }),
    })({
      name: 'Order',
      keys: ['charge'],
      init: () => ({ status: 'Charging' as const }),
      update: (message) => ({ status }) =>
        message._tag === 'Charged'
          ? { status: 'Paid' as const }
          : status === 'Cancelled'
          ? rejectStep
          : { status: 'Cancelled' as const },
      work: ({ status }) => (status === 'Charging' ? { charge: { _tag: 'Charge' } as const } : noWork),
      operations: {
        Charge: (delivery === 'Droppable' ? operation.droppable : operation)(() =>
          Effect.succeed({ _tag: 'Charged' } as const)
        ),
      },
      project: ({ status }) => ({ canCancel: status !== 'Cancelled' }),
    })
  const cancel = { message: { _tag: 'Cancel' }, sender: null } as const

  test('names an action the projection allows and the step dies on', async () => {
    const order = charging('Idempotent')
    await Effect.runPromise(rehearse(order, { at }, (rehearsal) =>
      Effect.gen(function*() {
        expect((yield* rehearsal.projection).canCancel).toBe(true)
        expect(Exit.isFailure(yield* Effect.exit(rehearsal.send({ _tag: 'Cancel' })))).toBe(true)
      })))
    const check = projectionViolations(order, { Cancel: ({ canCancel }) => canCancel })
    const reason = "the step dropped the operation under 'charge' before its completion"
    expect(check({ status: 'Charging' }, [cancel], at)).toEqual([{ _tag: 'Failed', reason, ...cancel }])
    expect(check({ status: 'Paid' }, [cancel], at)).toEqual([])
  })

  // A droppable operation acts on nothing, so the runtime takes the step that drops it.
  test('passes an action whose step drops a droppable operation', () => {
    const check = projectionViolations(charging('Droppable'), { Cancel: ({ canCancel }) => canCancel })
    expect(check({ status: 'Charging' }, [cancel], at)).toEqual([])
  })

  const faults = ['update', 'state', 'work', 'project'] as const
  const Fault = Schema.Literals(faults)

  /** A program where the step of each fault dies in the function or the schema the fault names. */
  const faulty = declareProgram({
    state: Schema.Struct({ size: Schema.Number, fault: Schema.NullOr(Fault) }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Break', { fault: Fault }),
    projection: Schema.Boolean,
  })({
    name: 'Faulty',
    init: () => ({ size: 0, fault: null }),
    update: ({ fault }) => () =>
      fault === 'update' ? defect('update dies') : { size: fault === 'state' ? Number.NaN : 0, fault },
    work: ({ fault }) => (fault === 'work' ? defect('work dies') : noWork),
    project: ({ fault }) => (fault === 'project' ? defect('project dies') : true),
  })

  // A message the projection does not allow may still be sent, and its sender is then given a defect, not a rejection.
  test('names a message whose step dies, wherever it dies, and whether the projection allows it or not', () => {
    const candidates = faults.map((fault) => ({ message: { _tag: 'Break', fault } as const, sender: null }))
    const reasons = ['update dies', 'the state encodes to what JSON does not hold', 'work dies', 'project dies']
    for (const allowed of [true, false]) {
      expect(projectionViolations(faulty, { Break: () => allowed })({ size: 0, fault: null }, candidates, at)).toEqual(
        candidates.map((candidate, index) => ({ _tag: 'Failed', reason: reasons[index]!, ...candidate })),
      )
    }
  })

  test('throws on a state that no entity could hold', () => {
    const check = projectionViolations(faulty, { Break: () => true })
    expect(() => check({ size: Number.NaN, fault: null }, [], at)).toThrow('the state encodes to what JSON does not hold')
    expect(() => check({ size: 0, fault: 'work' }, [], at)).toThrow('work dies')
  })

  // `send` checks the message before the step, so the runtime answers it by a defect too.
  test('names a message that its schema refuses, whether update would accept it or not', () => {
    const till = declareProgram({
      state: Schema.Struct({ left: Schema.Int }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Refund', { cents: Schema.Int.check(Schema.isGreaterThan(0)) }),
      projection: Schema.Struct({ canRefund: Schema.Boolean }),
    })({
      name: 'Till',
      init: () => ({ left: 0 }),
      update: ({ cents }) => ({ left }) => (cents <= left ? { left: left - cents } : rejectStep),
      project: ({ left }) => ({ canRefund: left > 0 }),
    })
    const check = projectionViolations(till, { Refund: ({ canRefund }) => canRefund })
    const refund = (cents: number) => ({ message: { _tag: 'Refund', cents } as const, sender: null })
    const reason = expect.stringContaining('the inbound message does not encode')
    expect(check({ left: 0 }, [refund(0), refund(0.5), refund(1)], at)).toEqual([
      { _tag: 'Failed', reason, ...refund(0) },
      { _tag: 'Failed', reason, ...refund(0.5) },
    ])
  })
})

describe('projectionViolations reads the projection as a caller does', () => {
  const at = DateTime.makeUnsafe('2026-10-30T10:00:00Z')
  const signed = (project: (state: { readonly x: number }) => { readonly x: number }) =>
    declareProgram({
      state: Schema.Struct({ x: Schema.Number }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Act', {}),
      internal: Schema.Never,
      operation: Schema.Never,
      rejection: Schema.Never,
      projection: Schema.Struct({ x: Schema.Number }),
    })({
      name: 'Signed',
      keys: [],
      init: () => ({ x: -0 }),
      update: () => (state) => (Object.is(state.x, 0) ? state : rejectStep),
      work: () => noWork,
      operations: {},
      project,
      indexes: {},
    })

  // A caller reads the projection from its JSON, where `-0` is `0`. Given the value `project`
  // returns, `allows` would allow the message, and the check would pass where a caller is not allowed to act.
  test('gives allows the projection, and update the state, decoded from their JSON, where -0 is 0', () => {
    const check = projectionViolations(signed(() => ({ x: -0 })), { Act: (projection) => Object.is(projection.x, -0) })
    // A caller reads `{ x: 0 }` and is not allowed to act. `update` is given `{ x: 0 }`, and accepts: a `Missing`.
    expect(check({ x: -0 }, [{ message: { _tag: 'Act' }, sender: null }], at)).toEqual([
      { _tag: 'Missing', message: { _tag: 'Act' }, sender: null },
    ])
  })

  // The runtime gives `update` a caller's message as it came, and what a boundary decoded is no copy of its JSON.
  test('gives update the message of a candidate as the test gave it, and not as its JSON reads', () => {
    const seen: Array<number> = []
    const program = declareProgram({
      state: Schema.Struct({ n: Schema.Number }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Put', { n: Schema.Number }),
      projection: Schema.Null,
    })({
      name: 'Put',
      init: () => ({ n: 1 }),
      update: ({ n }) => () => (seen.push(n), { n }),
      project: () => null,
    })
    const check = projectionViolations(program, { Put: () => true })
    expect(check({ n: 1 }, [{ message: { _tag: 'Put', n: -0 }, sender: null }], at)).toEqual([])
    expect(seen).toEqual([-0])
  })

  // The runtime fails a step whose projection does not encode, so no caller reads it, and the check throws.
  test('throws the defect of a projection that does not encode', () => {
    const check = projectionViolations(signed(() => ({ x: Number.NaN })), { Act: () => true })
    expect(() => check({ x: -0 }, [{ message: { _tag: 'Act' }, sender: null }], at)).toThrow(
      'the projection encodes to what JSON does not hold',
    )
  })
})

describe('migrationViolations of a reason', () => {
  const door = (migrations: ReadonlyArray<Migration>) =>
    declareProgram({
      state: Schema.Struct({ shut: Schema.Boolean }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Knock', {}),
      rejection: Schema.String,
      projection: Schema.Boolean,
    })({
      name: 'Door',
      init: () => ({ shut: true }),
      update: () => () => rejectWith('shut'),
      project: ({ shut }) => shut,
      migrations,
    })
  const reasonless = door([{ rejection: () => null }])

  test('a stored reason that a migration reads as null is given to a retry as no reason', () =>
    Effect.runPromise(rehearse.together(DateTime.makeUnsafe(0), (world) => Effect.gen(function*() {
      const shut = yield* world.create(door([]), 'd')
      const knock = shut.send({ _tag: 'Knock' }, { requestId: 'k' })
      expect(yield* knock).toEqual({ _tag: 'Rejected', reason: 'shut' })
      yield* world.deploy(reasonless)
      expect(yield* knock).toEqual({ _tag: 'Rejected', reason: null })
    }))))

  // The storage reads a reason by the program's schema or null, as the test above shows.
  test('a case of a reason read as null breaks nothing, since a retry reads it', () => {
    const recorded: MigrationCase = { from: 1, of: 'rejection', written: 'shut', read: null }
    expect(migrationViolations(reasonless, [recorded])).toEqual([])
    // A migration after it is not given the null that the version before gave.
    const reads = door([{ rejection: () => null }, { rejection: (json) => (json as string).toUpperCase() }])
    const renamed: MigrationCase = { from: 2, of: 'rejection', written: 'shut', read: 'SHUT' }
    expect(migrationViolations(reads, [recorded, renamed])).toEqual([])
  })

  // It would count the migration as recorded, and say nothing of it.
  test('a case of a reason that is null does not compile, and one of any other kind does', () => {
    // @ts-expect-error null is no reason, so no migration of `rejection` is given it
    const reason: MigrationCase = { from: 1, of: 'rejection', written: null, read: null }
    const projection: MigrationCase = { from: 1, of: 'projection', written: null, read: null }
    expect([reason, projection]).toHaveLength(2)
  })
})
