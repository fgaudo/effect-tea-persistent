/**
 * The open bugs of `./testing` and of `check`, by the number each has in `docs/bugs.md`. The fix of a bug moves its test
 * to the file of the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { check } from './check.ts'
import { type Json, program } from './program.ts'
import { launch } from './runtime.ts'
import { client } from './storage.test_databases.ts'
import { migrationViolations } from './testing.ts'

const schemas = { flags: Schema.Null, inbound: Schema.TaggedStruct('Add', {}), projection: Schema.Number }

const before = program({ ...schemas, state: Schema.Struct({ count: Schema.Number }) })({
  name: 'Counter',
  init: () => ({ count: 1 }),
  update: () => ({ count }) => ({ count: count + 1 }),
  project: ({ count }) => count,
})

/** Its migration reads a field that no version wrote, and so gives a number that JSON does not hold. */
const after = program({ ...schemas, state: Schema.Struct({ count: Schema.Number, step: Schema.Number }) })({
  name: 'Counter',
  init: () => ({ count: 1, step: 1 }),
  update: () => ({ count, step }) => ({ count: count + 1, step }),
  project: ({ count }) => count,
  migrations: [{
    state: (json: Json) => {
      const { count, step } = json as Readonly<{ count: number; step?: number }>
      return { count, step: Number(step) }
    },
  }],
})

// 212. Every message to the entity then dies, since its next state holds the same number.
test.failing('a migration that gives what JSON does not hold is told by its case, and by a check', () =>
  Effect.runPromise(Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      const counters = yield* (yield* launch()).deploy(before, { keep: 'forever' })
      yield* counters.create('c', { requestId: 'create' })
    }))
    const written = { count: 1 }
    const violations = migrationViolations(after, [{ from: 1, of: 'state', written, read: { count: 1, step: NaN } }])
    const { active } = yield* check(after, { limit: 1 })
    expect([violations.map(({ _tag }) => _tag), active.failing]).toEqual([['Failed'], 1])
  }).pipe(Effect.provide(client('sqlite')))))
