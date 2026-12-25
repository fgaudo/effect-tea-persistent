/**
 * Keys with a parameter on the runtime: a shelf deployed, whose bins each charge by an at-most-once operation and
 * ring by a timer, under keys whose parameter is the bin's id, of two fields. Each test runs on SQLite and on
 * PostgreSQL, under `TestClock`.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { TestClock } from 'effect/testing'
import { defect, InvariantDefect, key, operation, program, reject, timer } from './program.ts'
import { launch } from './runtime.ts'
import { onTestClock } from './runtime.test_shared.ts'

const BinId = Schema.Struct({ shelf: Schema.String, slot: Schema.String })
type BinId = typeof BinId.Type

const Bin = Schema.Struct({
  charge: Schema.Literals(['None', 'Charging', 'Charged', 'Unknown']),
  ringing: Schema.Boolean,
  rung: Schema.Int,
})
type Bin = typeof Bin.Type

const Shelf = Schema.Struct({ bins: Schema.Array(Schema.Tuple([BinId, Bin])) })
type Shelf = typeof Shelf.Type

const Charge = Schema.TaggedStruct('Charge', { id: BinId })
type Charge = typeof Charge.Type
const Charged = Schema.TaggedStruct('Charged', { id: BinId, known: Schema.Boolean })
type Charged = typeof Charged.Type

/** When a ringing bin's timer is due. */
const ringsAt = DateTime.makeUnsafe(60_000)

const sameId = (one: BinId, other: BinId) => one.shelf === other.shelf && one.slot === other.slot

/** The shelf with the bin under `id` changed by `change`, or a rejection where there is no bin or no change. */
const changing = (state: Shelf, id: BinId, change: (bin: Bin) => Bin | undefined) => {
  const found = state.bins.find(([held]) => sameId(held, id))
  const changed = found === undefined ? undefined : change(found[1])
  return changed === undefined
    ? reject
    : { bins: state.bins.map(([held, bin]) => [held, sameId(held, id) ? changed : bin] as const) }
}

/** The shelf, whose bins charge by `run`. */
const shelf = (run: (charge: Charge) => Effect.Effect<Charged>) =>
  program({
    state: Shelf,
    flags: Schema.Null,
    inbound: Schema.TaggedUnion({
      Add: { id: BinId },
      Drop: { id: BinId },
      Charge: { id: BinId },
      Ring: { id: BinId },
    }),
    internal: Schema.Union([Charged, Schema.TaggedStruct('Rang', { id: BinId })]),
    operation: Charge,
    projection: Schema.Int,
  })({
    name: 'Shelf',
    keys: [key('charge', BinId), key('ring', BinId)],
    init: () => ({ bins: [] }),
    update: (message) => (state) => {
      switch (message._tag) {
        case 'Add':
          return state.bins.some(([id]) => sameId(id, message.id))
            ? reject
            : { bins: [...state.bins, [message.id, { charge: 'None', ringing: false, rung: 0 }] as const] }
        case 'Drop':
          return { bins: state.bins.filter(([id]) => !sameId(id, message.id)) }
        case 'Charge':
          return changing(
            state,
            message.id,
            (bin) => bin.charge === 'None' ? { ...bin, charge: 'Charging' } : undefined,
          )
        case 'Ring':
          return changing(state, message.id, (bin) => bin.ringing ? undefined : { ...bin, ringing: true })
        case 'Charged':
          return changing(
            state,
            message.id,
            (bin) =>
              bin.charge === 'Charging'
                ? { ...bin, charge: message.known ? 'Charged' : 'Unknown' }
                : defect('a charge completed while nothing was charging'),
          )
        case 'Rang':
          return changing(
            state,
            message.id,
            (bin) =>
              bin.ringing ? { ...bin, ringing: false, rung: bin.rung + 1 } : defect('a bin rang that was not ringing'),
          )
      }
    },
    work: (state) => ({
      charge: state.bins.flatMap(([id, bin]) => bin.charge === 'Charging' ? [[id, Charge.make({ id })] as const] : []),
      ring: state.bins.flatMap(([id, bin]) =>
        bin.ringing ? [[id, timer(ringsAt, { _tag: 'Rang' as const, id })] as const] : []
      ),
    }),
    operations: { Charge: operation.atMostOnce(run, ({ id }) => ({ _tag: 'Charged' as const, id, known: false })) },
    project: (state) => state.bins.length,
  })

const a: BinId = { shelf: 's', slot: '1' }
const b: BinId = { shelf: 's', slot: '2' }
const empty = { charge: 'None', ringing: false, rung: 0 } as const

const charged = ({ id }: Charge): Effect.Effect<Charged> => Effect.succeed({ _tag: 'Charged', id, known: true })

test('an operation and a timer under keys with a parameter each run for their own parameter, and reach its bin', () =>
  onTestClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const shelves = yield* runtime.deploy(shelf(charged), { keep: 'forever' })
    yield* shelves.create('s', { requestId: 'c' })
    yield* shelves.send('s', { _tag: 'Add', id: a }, { requestId: 'r1' })
    yield* shelves.send('s', { _tag: 'Add', id: b }, { requestId: 'r2' })
    // The fields of the id in the other order, which a caller's JSON may give: the key is the id as its schema
    // encodes it.
    const reordered = { slot: b.slot, shelf: b.shelf }
    expect(yield* shelves.send('s', { _tag: 'Ring', id: reordered }, { requestId: 'r3' })).toEqual({ _tag: 'Accepted' })
    expect(yield* shelves.send('s', { _tag: 'Charge', id: a }, { requestId: 'r4' })).toEqual({ _tag: 'Accepted' })
    yield* runtime.settled
    expect((yield* shelves.inspect('s'))?.work.map(({ key }) => key)).toEqual([{ name: 'ring', parameter: b }])
    expect((yield* shelves.inspect('s'))?.state.bins)
      .toEqual([[a, { ...empty, charge: 'Charged' }], [b, { ...empty, ringing: true }]])
    yield* TestClock.setTime(DateTime.toEpochMillis(ringsAt))
    yield* runtime.settled
    expect((yield* shelves.inspect('s'))?.state.bins)
      .toEqual([[a, { ...empty, charge: 'Charged' }], [b, { ...empty, rung: 1 }]])
    expect((yield* shelves.inspect('s'))?.work).toEqual([])
  })))

test('a parameter that leaves the work with its operation under way is a defect, which stores nothing', () =>
  onTestClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const shelves = yield* runtime.deploy(shelf(() => Effect.never), { keep: 'forever' })
    yield* shelves.create('s', { requestId: 'c' })
    yield* shelves.send('s', { _tag: 'Add', id: a }, { requestId: 'r1' })
    yield* shelves.send('s', { _tag: 'Charge', id: a }, { requestId: 'r2' })
    const before = yield* shelves.inspect('s')
    const dropped = yield* Effect.exit(shelves.send('s', { _tag: 'Drop', id: a }, { requestId: 'r3' }))
    const died = Exit.isFailure(dropped) ? Cause.squash(dropped.cause) : null
    expect(died instanceof InvariantDefect ? died.reason : String(died))
      .toBe(`the step dropped the operation under '["charge",{"shelf":"s","slot":"1"}]' before its completion`)
    expect(yield* shelves.inspect('s')).toEqual(before)
  })))

test('an at-most-once operation under a key with a parameter, which a crash interrupted, delivers its unknown to its bin', () =>
  onTestClock(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const before = yield* Effect.provideService(launch(), Scope.Scope, scope)
    const older = yield* Effect.provideService(
      before.deploy(shelf(() => Effect.never), { keep: 'forever' }),
      Scope.Scope,
      scope,
    )
    yield* older.create('s', { requestId: 'c' })
    yield* older.send('s', { _tag: 'Add', id: a }, { requestId: 'r1' })
    yield* older.send('s', { _tag: 'Add', id: b }, { requestId: 'r2' })
    yield* older.send('s', { _tag: 'Charge', id: b }, { requestId: 'r3' })
    yield* Scope.close(scope, Exit.void)
    const runs: Array<Charge> = []
    const later = yield* launch()
    const newer = yield* later.deploy(shelf((charge) => {
      runs.push(charge)
      return charged(charge)
    }), { keep: 'forever' })
    yield* later.settled
    expect(runs).toEqual([])
    expect((yield* newer.inspect('s'))?.state.bins).toEqual([[a, empty], [b, { ...empty, charge: 'Unknown' }]])
  })))

// Only the key and the incarnation of a run name its answer, so the runtime does not compare the bin in the message.
test('an answer that names another parameter than its key’s reaches update as the runner gave it', () =>
  onTestClock(Effect.gen(function*() {
    const runtime = yield* launch()
    const shelves = yield* runtime.deploy(shelf(() => charged({ _tag: 'Charge', id: b })), { keep: 'forever' })
    yield* shelves.create('s', { requestId: 'c' })
    yield* shelves.send('s', { _tag: 'Add', id: a }, { requestId: 'r1' })
    yield* shelves.send('s', { _tag: 'Add', id: b }, { requestId: 'r2' })
    yield* shelves.send('s', { _tag: 'Charge', id: a }, { requestId: 'r3' })
    yield* runtime.settled
    const found = yield* shelves.inspect('s')
    expect(found?.suspension?.cause).toContain('a charge completed while nothing was charging')
    expect(found?.mailbox.map(({ message }) => message)).toEqual([{ _tag: 'Charged', id: b, known: true }])
  })))
