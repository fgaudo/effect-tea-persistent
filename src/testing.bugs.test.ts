/**
 * The open bugs of the checks of a program, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to
 * the file of the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schema from 'effect/Schema'
import { noWork, operation, program, reject } from './program.ts'
import { rehearse } from './rehearse.ts'
import { migrationViolations, projectionViolations } from './testing.ts'

/** An order that shows it may be cancelled while its charge is under way, which the cancellation drops. */
const order = program({
  state: Schema.Struct({ status: Schema.Literals(['Charging', 'Paid', 'Cancelled']) }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Cancel', {}),
  internal: Schema.TaggedStruct('Charged', {}),
  operation: Schema.TaggedStruct('Charge', {}),
  projection: Schema.Struct({ canCancel: Schema.Boolean }),
})({
  name: 'Order',
  keys: ['charge'],
  init: () => ({ status: 'Charging' as const }),
  update: (message) => ({ status }) =>
    message._tag === 'Charged'
      ? { status: 'Paid' as const }
      : status === 'Cancelled'
      ? reject
      : { status: 'Cancelled' as const },
  work: ({ status }) => (status === 'Charging' ? { charge: { _tag: 'Charge' } as const } : noWork),
  operations: { Charge: operation(() => Effect.succeed({ _tag: 'Charged' } as const)) },
  project: ({ status }) => ({ canCancel: status !== 'Cancelled' }),
})

// 181
// The projection allows the message and `update` takes it, and the step dies: it drops the operation under way.
test.failing('projectionViolations names an action the projection allows and the step dies on', async () => {
  const start = DateTime.makeUnsafe(0)
  await Effect.runPromise(rehearse(order, { at: start }, (rehearsal) =>
    Effect.gen(function*() {
      expect((yield* rehearsal.projection).canCancel).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(rehearsal.send({ _tag: 'Cancel' })))).toBe(true)
    })))
  const check = projectionViolations(order, { Cancel: ({ canCancel }) => canCancel })
  expect(check({ status: 'Charging' }, [{ message: { _tag: 'Cancel' }, sender: null }], start)).toHaveLength(1)
})

// 186
// `refusalOf` of `src/program.ts` calls `String` on what was thrown, which throws on an object with no prototype.
// `textOf` of `src/machine.ts` guards the same case since bug 144.
test.failing('a migration that throws a value no text shows is a violation, as any migration that throws', () => {
  const migrated = program({
    state: Schema.Struct({}),
    flags: Schema.Null,
    inbound: Schema.Never,
    projection: Schema.Null,
  })({
    name: 'Migrated',
    init: () => ({}),
    project: () => null,
    migrations: [{
      state: () => {
        throw 'ab'.match(/(?<first>a)/)?.groups
      },
    }],
  })
  expect(migrationViolations(migrated, [{ from: 1, of: 'state', written: {}, read: {} }])).toMatchObject([{ _tag: 'Failed' }])
})
