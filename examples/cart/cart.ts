/**
 * A cart of lines, one for each article. A line is a field of the cart's state, since the checkout sells every
 * reserved line in the step that takes it, and no line is added after it. Each line reserves and releases its own
 * stock, so the cart holds that work under keys with a parameter, the article.
 */
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'
import { defect, type IdempotencyKey, type IdempotentRunnerMeta, key, operation, program, reject } from '@fgaudo/effect-tea-persistent/program'

// How many units of the article: a line of none would reserve nothing, and a negative one would give stock back.
const Quantity = Schema.Int.check(Schema.isGreaterThan(0))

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
type State = typeof State.Type

// The code of an article. The cart shows it, and a character that PostgreSQL reads in no JSON would fail each search of
// the carts.
const Sku = Schema.String.check(Schema.isPattern(/^[\w-]+$/))

const Inbound = Schema.Union([
  Schema.TaggedStruct('ItemAdded', { sku: Sku, quantity: Quantity }),
  Schema.TaggedStruct('RemoveRequested', { sku: Sku }),
  Schema.TaggedStruct('CheckoutRequested', {}),
])

// An answer names its line: the cart holds many reservations at once, each under its article.
const Internal = Schema.Union([
  Schema.TaggedStruct('StockReserved', { sku: Schema.String, reservation: Schema.String }),
  Schema.TaggedStruct('StockRefused', { sku: Schema.String }),
  Schema.TaggedStruct('StockReleased', { sku: Schema.String }),
])
type Internal = typeof Internal.Type

// A runner sees its operation and never the state, so an operation carries the article its answer names.
const Operation = Schema.TaggedUnion({
  Reserve: { sku: Schema.String, quantity: Quantity },
  Release: { sku: Schema.String, reservation: Schema.String },
})
type Operation = typeof Operation.Type

const Projection = Schema.Struct({
  phase: Schema.Literals(['Open', 'CheckedOut']),
  lines: Schema.Array(Schema.Struct({
    sku: Schema.String,
    status: Schema.Literals(['Reserving', 'Reserved', 'Unavailable', 'Releasing', 'Selling', 'Sold']),
    quantity: Schema.Int,
    canRemove: Schema.Boolean,
  })),
  canCheckout: Schema.Boolean,
})

export class Stock extends Context.Service<Stock, {
  readonly reserve: (
    request: Readonly<{ sku: string; quantity: number; idempotencyKey: IdempotencyKey }>,
  ) => Effect.Effect<string, 'OutOfStock'>
  readonly release: (request: Readonly<{ reservation: string; idempotencyKey: IdempotencyKey }>) => Effect.Effect<void>
}>()('Stock') {}

const reserve = Effect.fn('Reserve')(
  function*({ sku, quantity }: Extract<Operation, { _tag: 'Reserve' }>, { idempotencyKey }: IdempotentRunnerMeta) {
    const stock = yield* Stock
    const reservation = yield* stock.reserve({ sku, quantity, idempotencyKey })
    return { _tag: 'StockReserved', sku, reservation } satisfies Internal
  },
  (reserving, { sku }) => Effect.orElseSucceed(reserving, (): Internal => ({ _tag: 'StockRefused', sku })),
)

const release = Effect.fn('Release')(
  function*({ sku, reservation }: Extract<Operation, { _tag: 'Release' }>, { idempotencyKey }: IdempotentRunnerMeta) {
    const stock = yield* Stock
    yield* stock.release({ reservation, idempotencyKey })
    return { _tag: 'StockReleased', sku } satisfies Internal
  },
)

// The line of an article, or none: `hasOwn`, since an article may be named as a property every object has.
const lineOf = (state: State, sku: string): Line | undefined =>
  Object.hasOwn(state.lines, sku) ? state.lines[sku] : undefined

const put = (state: State, sku: string, line: Line): State => ({ ...state, lines: { ...state.lines, [sku]: line } })

const drop = (state: State, sku: string): State => ({ ...state, lines: Record.remove(state.lines, sku) })

// The checkout, as each line takes it: a reserved line is sold, and one still reserving is sold by its answer.
const checkedOut = (line: Line): Line =>
  line._tag === 'Reserved'
    ? { ...line, _tag: 'Sold' }
    : line._tag === 'Reserving'
    ? { ...line, _tag: 'Selling' }
    : line

export const cart = program({
  state: State,
  flags: Schema.Null,
  inbound: Inbound,
  internal: Internal,
  operation: Operation,
  projection: Projection,
})({
  name: 'Cart',

  // A key for each kind of work a line holds, with the line's article as its parameter.
  keys: [key('reserve', Schema.String), key('release', Schema.String)],

  init: () => ({ phase: 'Open', lines: {} }),

  update: (message) => (state) => {
    switch (message._tag) {
      // An article already in the cart is a line already, whose quantity this cart never changes.
      case 'ItemAdded':
        return state.phase === 'Open' && lineOf(state, message.sku) === undefined
          ? put(state, message.sku, { _tag: 'Reserving', quantity: message.quantity })
          : reject
      // One step sells every reserved line and closes the cart, so no removal comes between the two.
      case 'CheckoutRequested':
        return state.phase === 'Open'
          ? { phase: 'CheckedOut', lines: Record.map(state.lines, checkedOut) }
          : reject
      case 'RemoveRequested': {
        const line = lineOf(state, message.sku)
        // A reserved line releases its stock first, and leaves the cart with the release's answer.
        return line?._tag === 'Reserved'
          ? put(state, message.sku, { ...line, _tag: 'Releasing' })
          : line?._tag === 'Unavailable'
          ? drop(state, message.sku)
          : reject
      }
      case 'StockReserved': {
        const line = lineOf(state, message.sku)
        return line?._tag === 'Reserving'
          ? put(state, message.sku, { ...line, _tag: 'Reserved', reservation: message.reservation })
          : line?._tag === 'Selling'
          ? put(state, message.sku, { ...line, _tag: 'Sold', reservation: message.reservation })
          : defect('a reservation was made while nothing was reserving')
      }
      case 'StockRefused': {
        const line = lineOf(state, message.sku)
        return line?._tag === 'Reserving' || line?._tag === 'Selling'
          ? put(state, message.sku, { ...line, _tag: 'Unavailable' })
          : defect('a reservation was refused while nothing was reserving')
      }
      case 'StockReleased':
        return lineOf(state, message.sku)?._tag === 'Releasing'
          ? drop(state, message.sku)
          : defect('stock was released while nothing was releasing it')
    }
  },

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

  operations: { Reserve: operation(reserve), Release: operation(release) },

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
})
