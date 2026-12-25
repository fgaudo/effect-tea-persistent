/**
 * A room of a self-storage company, vacant or let. Its door has a lock that opens with one code. The office lets the
 * room to a lease, and from then on only that lease sets the code, or gives the room back.
 */
import * as Schema from 'effect/Schema'
import { program, reject, rejectWith } from '@fgaudo/effect-tea-persistent/program'

const Letting = Schema.Struct({ lease: Schema.String, code: Schema.String })

export const Sender = Schema.Literals(['Office'])
export type Sender = typeof Sender.Type

export const room = program({
  state: Schema.Union([
    Schema.TaggedStruct('Vacant', {}),
    Schema.TaggedStruct('Let', Letting.fields),
  ]),
  // A room let before the entities came is created let.
  flags: Schema.Struct({ letting: Schema.NullOr(Letting) }),
  inbound: Schema.Union([
    Schema.TaggedStruct('Taken', Letting.fields),
    // A code of null gives the room back.
    Schema.TaggedStruct('CodeSet', { code: Schema.NullOr(Schema.String) }),
  ]),
  rejection: Schema.Literals(['Occupied']),
  sender: Sender,
  projection: Schema.Struct({ status: Schema.Literals(['Vacant', 'Let']), lease: Schema.NullOr(Schema.String) }),
})({
  name: 'Room',
  init: ({ letting }) => letting === null ? { _tag: 'Vacant' } : { _tag: 'Let', ...letting },
  update: (message, { from }) => (state) => {
    switch (message._tag) {
      case 'Taken':
        return from._tag !== 'Caller'
          ? reject
          : state._tag === 'Let'
          ? rejectWith('Occupied')
          : { _tag: 'Let', lease: message.lease, code: message.code }
      case 'CodeSet':
        return state._tag !== 'Let' || from._tag !== 'Entity' || from.entity.name !== 'Lease' ||
            from.entity.id !== state.lease
          ? reject
          : message.code === null
          ? { _tag: 'Vacant' }
          : { ...state, code: message.code }
    }
  },
  project: (state) => ({ status: state._tag, lease: state._tag === 'Let' ? state.lease : null }),
})
