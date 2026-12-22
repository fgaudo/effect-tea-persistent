/** A program that counts, for the tests of the runtime whose operations end at once, never, or as a test says. */
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { operation, program } from './program.ts'

/** Counts to `until`, by an operation for each number. `Touch` changes nothing a caller reads. */
export const counter = <R = never>(
  runner: () => Effect.Effect<Readonly<{ _tag: 'Counted' }>, never, R>,
  until = 1,
  name = 'Counter',
) =>
  program({
    state: Schema.Struct({ on: Schema.Boolean, count: Schema.Int, touched: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.TaggedUnion({ Go: {}, Touch: {} }),
    internal: Schema.TaggedStruct('Counted', {}),
    operation: Schema.TaggedStruct('Count', { at: Schema.Int }),
    projection: Schema.Int,
  })({
    name,
    keys: ['count'],
    init: () => ({ on: false, count: 0, touched: 0 }),
    update: (message) => (state) => {
      if (message._tag === 'Go') return { ...state, on: true }
      if (message._tag === 'Touch') return { ...state, touched: state.touched + 1 }
      return { ...state, count: state.count + 1, on: state.count + 1 < until }
    },
    work: ({ on, count }) => (on ? { count: { _tag: 'Count', at: count } as const } : {}),
    operations: { Count: operation(runner) },
    project: ({ count }) => count,
  })

export const counted = { _tag: 'Counted' } as const
