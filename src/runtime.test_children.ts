/**
 * The shelf that the tests of children on the runtime deploy: a parent whose bins are children by id, under an id of
 * two fields, and whose spare bin is one child that may not be there. A bin records the `meta` of what it is told,
 * raises an event at each bump, charges by an at-most-once operation, and rings by a timer.
 */
import * as DateTime from 'effect/DateTime'
import type * as Effect from 'effect/Effect'
import * as Optic from 'effect/Optic'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import {
  child,
  defect,
  each,
  forEach,
  type Json,
  type Migration,
  operation,
  type Origin,
  part,
  program,
  raise,
  reject,
  timer,
} from './program.ts'

/** A bin's id, whose two fields a caller may write in either order. */
export const BinId = Schema.Struct({ shelf: Schema.String, slot: Schema.String })
export type BinId = typeof BinId.Type

const Bin = Schema.Struct({
  bumps: Schema.Int,
  // The time and the sender of each bump and each poke, as the bin's `meta` gave them.
  seen: Schema.Array(Schema.Struct({ at: Schema.Number, from: Schema.String })),
  charge: Schema.Literals(['None', 'Charging', 'Charged', 'Unknown']),
  ringing: Schema.Boolean,
  rung: Schema.Array(Schema.Boolean),
})
type Bin = typeof Bin.Type

/** The message of a bin's timer. */
export type Rang = Readonly<{ _tag: 'Rang'; loud: boolean }>

/** The message of a bin's timer as the first version writes it, `loud` under the name `noisy`. */
export const rangFirst: Schema.Codec<Rang, Json> = Schema.TaggedStruct('Rang', { loud: Schema.Boolean }).pipe(
  Schema.encodeKeys({ loud: 'noisy' }),
)
/** The message of a bin's timer as the second version writes it. */
export const rangSecond: Schema.Codec<Rang, Json> = Schema.TaggedStruct('Rang', { loud: Schema.Boolean })

const Charge = Schema.TaggedStruct('Charge', {})
export type Charge = typeof Charge.Type
const Charged = Schema.TaggedStruct('Charged', { known: Schema.Boolean })
export type Charged = typeof Charged.Type

/** The note of the event a bin raises, which no table may hold. */
export const unstored = 'a note no table holds'

/** When a ringing bin's timer is due. */
export const ringsAt = DateTime.makeUnsafe(60_000)

const fromOf = (from: Origin<string>) =>
  from._tag === 'Caller' ? from.sender : from._tag === 'Entity' ? from.entity.id : 'Self'

const bin = (rang: Schema.Codec<Rang, Json>, run: (charge: Charge) => Effect.Effect<Charged>) =>
  part({
    state: Bin,
    flags: Schema.Null,
    inbound: Schema.TaggedUnion({ Bump: {}, Charge: {}, Ring: {} }),
    internal: Schema.Union([Charged, rang]),
    operation: Charge,
    sender: Schema.String,
    projection: Schema.Int,
    event: Schema.TaggedStruct('Bumped', { note: Schema.String }),
    external: Schema.TaggedStruct('Poke', {}),
  })({
    keys: ['charge', 'ring'],
    init: () => ({ bumps: 0, seen: [], charge: 'None', ringing: false, rung: [] }),
    update: (message, meta) => (state) => {
      const seen = [...state.seen, { at: DateTime.toEpochMillis(meta.at), from: fromOf(meta.from) }]
      switch (message._tag) {
        case 'Bump':
          return raise({ _tag: 'Bumped' as const, note: unstored })({ ...state, bumps: state.bumps + 1, seen })
        case 'Poke':
          return { ...state, seen }
        case 'Charge':
          return state.charge === 'None' ? { ...state, charge: 'Charging' as const } : reject
        case 'Ring':
          return state.ringing ? reject : { ...state, ringing: true }
        case 'Charged':
          return state.charge === 'Charging'
            ? { ...state, charge: message.known ? 'Charged' as const : 'Unknown' as const }
            : defect('a charge completed while nothing was charging')
        case 'Rang':
          return state.ringing
            ? { ...state, ringing: false, rung: [...state.rung, message.loud] }
            : defect('a bin rang that was not ringing')
      }
    },
    work: (state) => ({
      charge: state.charge === 'Charging' ? Charge.make({}) : undefined,
      ring: state.ringing ? timer(ringsAt, { _tag: 'Rang' as const, loud: false }) : undefined,
    }),
    operations: { Charge: operation.atMostOnce(run, () => ({ _tag: 'Charged' as const, known: false })) },
    project: (state) => state.bumps,
  })

const Shelf = Schema.Struct({
  bins: Schema.Array(Schema.Tuple([BinId, Bin])),
  spare: Schema.OptionFromNullOr(Bin),
  heard: Schema.Int,
})
type Shelf = typeof Shelf.Type

const sameId = (one: BinId, other: BinId) => one.shelf === other.shelf && one.slot === other.slot

/**
 * The shelf, whose bins' timers write their message by `rang` and whose bins charge by `run`. A bump of a bin by id
 * is heard by the shelf, which pokes its spare bin, where there is one, from its `onEvent`.
 */
export const shelf = (
  rang: Schema.Codec<Rang, Json>,
  run: (charge: Charge) => Effect.Effect<Charged>,
  migrations: ReadonlyArray<Migration> = [],
) => {
  const part = bin(rang, run)
  return program({
    state: Shelf,
    flags: Schema.Null,
    inbound: Schema.TaggedUnion({ Add: { id: BinId }, Drop: { id: BinId }, PokeAll: {}, Open: {}, Close: {} }),
    sender: Schema.String,
    projection: Schema.Struct({
      bins: Schema.Array(Schema.Int),
      spare: Schema.NullOr(Schema.Int),
      heard: Schema.Int,
    }),
  })({
    name: 'Shelf',
    keys: [],
    children: {
      Bin: each(part, { id: BinId, at: Optic.id<Shelf>().key('bins') }),
      Spare: child(part, { at: Optic.id<Shelf>().key('spare').compose(Optic.some()) }),
    },
    init: () => ({ bins: [], spare: Option.none(), heard: 0 }),
    update: (message, { at }, children) => (state) => {
      switch (message._tag) {
        case 'Add':
          return state.bins.some(([id]) => sameId(id, message.id))
            ? reject
            : { ...state, bins: [...state.bins, [message.id, part.init(null, at)] as const] }
        case 'Drop':
          return { ...state, bins: state.bins.filter(([id]) => !sameId(id, message.id)) }
        case 'PokeAll':
          return forEach(state, state.bins.map(([id]) => id), (id) => children.Bin.update(id, { _tag: 'Poke' }))
        case 'Open':
          return Option.isSome(state.spare) ? reject : { ...state, spare: Option.some(part.init(null, at)) }
        case 'Close':
          return Option.isNone(state.spare) ? reject : { ...state, spare: Option.none() }
      }
    },
    project: (state, children) => ({
      bins: state.bins.map(([id]) => children.Bin(state, id)),
      spare: Option.isSome(state.spare) ? children.Spare(state) : null,
      heard: state.heard,
    }),
    onEvent: {
      Bin: (_, __, children) => (state) => {
        const heard = { ...state, heard: state.heard + 1 }
        return Option.isSome(state.spare) ? children.Spare.update({ _tag: 'Poke' })(heard) : heard
      },
      Spare: () => (state) => ({ ...state, heard: state.heard + 1 }),
    },
    migrations,
  })
}
