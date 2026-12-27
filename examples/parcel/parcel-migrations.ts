import type { Json } from '@fgaudo/effect-tea-persistent/program'

type Fields = Readonly<Record<string, Json>>

const fieldsOf = (json: Json | undefined): Fields => {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new Error('an object was expected')
  return json as Fields
}

/** The first version stored kilograms, as a decimal number. A label's weight is never zero. */
const inGrams = (json: Json | undefined): Fields => {
  const { weightInKilograms, ...rest } = fieldsOf(json)
  return { ...rest, weightInGrams: Math.max(1, Math.round(Number(weightInKilograms) * 1000)) }
}

/** Every parcel of the first version left from this depot. */
const depot = 'main'

const giveNothingBack = new Set<Json | undefined>(['PickedUp', 'Delivered', 'Cancelled', 'Failed'])

/**
 * Reads what the first version wrote, in kilograms and with no depot. The first version also kept the parcel's own id in
 * both the state and the operation, before a runner was given it. The schemas of this version leave the id out.
 */
export const fromFirstVersion = {
  state: (json: Json): Json => {
    const state = fieldsOf(json)
    return {
      ...state,
      parcel: { ...inGrams(state['parcel']), depot },
      // A parcel that ended, or left the depot, before the depots counted their places has none to give back.
      ...(giveNothingBack.has(state['_tag']) ? { givingBack: false } : {}),
    }
  },
  operation: (json: Json): Json => {
    const operation = fieldsOf(json)
    return operation['_tag'] === 'BookCourier' ? { ...operation, depot } : inGrams(operation)
  },
  projection: (json: Json): Json => ({ ...inGrams(json), depot }),
}
