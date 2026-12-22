import * as Schema from 'effect/Schema'
import { program, reject, rejectWith } from '@fgaudo/effect-tea-persistent/program'

const Capacity = Schema.Int.check(Schema.isGreaterThan(0))

/** A depot, which holds a fixed number of parcels at once. Only a parcel takes a place, for itself. */
export const depot = program({
  state: Schema.Struct({ capacity: Capacity, parcels: Schema.Array(Schema.String) }),
  flags: Schema.Struct({ capacity: Capacity }),
  inbound: Schema.Union([Schema.TaggedStruct('PlaceTaken', {}), Schema.TaggedStruct('PlaceGivenBack', {})]),
  rejection: Schema.Literals(['Full']),
  projection: Schema.Struct({ capacity: Capacity, taken: Schema.Int }),
})({
  name: 'Depot',
  init: ({ capacity }) => ({ capacity, parcels: [] }),
  update: (message, { from }) => (state) => {
    if (from._tag !== 'Entity' || from.entity.name !== 'Parcel') return reject
    const parcel = from.entity.id
    switch (message._tag) {
      case 'PlaceTaken':
        return state.parcels.includes(parcel)
          ? state
          : state.parcels.length < state.capacity
          ? { ...state, parcels: [...state.parcels, parcel] }
          : rejectWith('Full')
      // A parcel of the first version is in the depot without having taken a place, so it may give back none.
      case 'PlaceGivenBack':
        return { ...state, parcels: state.parcels.filter((held) => held !== parcel) }
    }
  },
  project: ({ capacity, parcels }) => ({ capacity, taken: parcels.length }),
})
