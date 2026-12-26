/**
 * A lease of a room, until its end. The tenant changes the code of the door whenever they like, and at the end the room
 * is given back. The room is told each time, and the code may change again while it is being told.
 */
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import {
  defect,
  isRejected,
  noWork,
  operation,
  program,
  reject,
  send,
  timer,
  type Update,
} from '@fgaudo/effect-tea-persistent/program'
import { room } from './room.ts'

const Terms = Schema.Struct({
  tenant: Schema.String,
  room: Schema.String,
  code: Schema.String,
  endsAt: Schema.DateTimeUtcFromMillis,
})

// What the room's lock knows of the code: the last one it was told, or the one it is being told now.
const Lock = Schema.Union([
  Schema.TaggedStruct('Told', { code: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct('Telling', { code: Schema.NullOr(Schema.String) }),
])
type Lock = typeof Lock.Type

const State = Schema.Union([
  // `terms.code` is the code the tenant wants, whatever the lock knows.
  Schema.TaggedStruct('Active', { terms: Terms, lock: Lock }),
  Schema.TaggedStruct('Ended', { terms: Terms, lock: Lock }),
])
type State = typeof State.Type

const Inbound = Schema.TaggedStruct('CodeChanged', { code: Schema.String })
type Inbound = typeof Inbound.Type

const Internal = Schema.Union([
  Schema.TaggedStruct('EndReached', {}),
  Schema.TaggedStruct('LockTold', {}),
])
type Internal = typeof Internal.Type

export const Sender = Schema.Union([
  Schema.TaggedStruct('Office', {}),
  Schema.TaggedStruct('Tenant', { id: Schema.String }),
])
export type Sender = typeof Sender.Type

const Operation = Schema.TaggedStruct('TellLock', { room: Schema.String, code: Schema.NullOr(Schema.String) })
type Operation = typeof Operation.Type

/** The code the lock should know: the tenant's, and none once the lease has ended. */
const wanted = (state: State) => state._tag === 'Active' ? state.terms.code : null

// While the lock is being told a code, the state keeps that code, and tells the wanted one afterwards.
const tellingWanted = (state: State): State =>
  state.lock._tag === 'Telling' || state.lock.code === wanted(state)
    ? state
    : { ...state, lock: { _tag: 'Telling', code: wanted(state) } }

// What each message does by itself. `update` then starts the telling that the new state wants.
const handled: Update<State, Inbound | Internal, Sender, never> = (message, { from }) => (state) => {
  switch (message._tag) {
    case 'CodeChanged':
      return state._tag === 'Active' && from._tag === 'Caller' && from.sender._tag === 'Tenant' &&
          from.sender.id === state.terms.tenant
        ? { ...state, terms: { ...state.terms, code: message.code } }
        : reject
    case 'EndReached':
      return state._tag === 'Active'
        ? { ...state, _tag: 'Ended' }
        : defect('a lease ended twice')
    case 'LockTold':
      return state.lock._tag === 'Telling'
        ? { ...state, lock: { _tag: 'Told', code: state.lock.code } }
        : defect('the lock was told while nothing was telling it')
  }
}

const tellLock = Effect.fn('TellLock')(function*({ room: id, code }: Operation) {
  const reply = yield* send(room, id, { _tag: 'CodeSet', code }, 'code')
  return reply._tag === 'Accepted'
    ? { _tag: 'LockTold' } satisfies Internal
    : yield* Effect.die('the room did not take the code of its own lease')
})

export const lease = program({
  state: State,
  flags: Terms,
  inbound: Inbound,
  internal: Internal,
  operation: Operation,
  sender: Sender,
  projection: Schema.Struct({
    status: Schema.Literals(['Active', 'Ended']),
    endsAt: Schema.Number,
    // Whether the door already does what the lease says.
    lockIsCurrent: Schema.Boolean,
    canChangeCode: Schema.Boolean,
  }),
})({
  name: 'Lease',
  keys: ['end', 'lock'],
  // The office lets the room as it creates the lease, so the lock knows the first code.
  init: (terms, { from }) =>
    from._tag === 'Caller' && from.sender._tag === 'Office'
      ? { _tag: 'Active', terms, lock: { _tag: 'Told', code: terms.code } }
      : reject,
  update: (message, meta) => (state) => {
    const next = handled(message, meta)(state)
    return isRejected(next) ? next : tellingWanted(next)
  },
  work: (state) => ({
    ...(state._tag === 'Active' ? { end: timer(state.terms.endsAt, { _tag: 'EndReached' }) } : noWork),
    ...(state.lock._tag === 'Telling'
      ? { lock: Operation.make({ room: state.terms.room, code: state.lock.code }) }
      : noWork),
  }),
  operations: { TellLock: operation.atLeastOnce(tellLock) },
  project: (state) => ({
    status: state._tag,
    endsAt: DateTime.toEpochMillis(state.terms.endsAt),
    lockIsCurrent: state.lock._tag === 'Told',
    canChangeCode: state._tag === 'Active',
  }),
})
