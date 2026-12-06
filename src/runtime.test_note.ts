/**
 * The note that the tests of the outbox and of a reading run: a program whose steps change the projection, change
 * the state alone, or are rejected, as the test chooses.
 */
import * as Schema from 'effect/Schema'
import { type Migration, noWork, program, reject } from './program.ts'

const Inbound = Schema.TaggedUnion({ Set: { value: Schema.String }, Touch: {}, Refuse: {} })

/**
 * A note whose projection is its last value, as `project` shows it. `Touch` changes the state and leaves the
 * projection, and `Refuse` is rejected.
 */
export const note = (project: (last: string) => string, migrations: ReadonlyArray<Migration> = []) =>
  program({
    state: Schema.Struct({ last: Schema.String, touched: Schema.Int }),
    flags: Schema.Null,
    inbound: Inbound,
    projection: Schema.String,
  })({
    name: 'Note',
    keys: [],
    init: () => ({ last: 'a', touched: 0 }),
    update: (message) => (state) => {
      if (message._tag === 'Refuse') return reject
      if (message._tag === 'Touch') return { ...state, touched: state.touched + 1 }
      return { ...state, last: message.value }
    },
    work: () => noWork,
    operations: {},
    project: ({ last }) => project(last),
    migrations,
  })

/** The note at its first version, which shows its value as it is. */
export const first = note((last) => last)
