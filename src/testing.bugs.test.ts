/**
 * The open bugs of the checks of a program, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to
 * the file of the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Schema from 'effect/Schema'
import { InvariantDefect, type Json, program, reject, rejectWith } from './program.ts'
import { migrationViolations, projectionViolations } from './testing.ts'

const at = DateTime.makeUnsafe(0)

/** Gives back what is left. The mistake: it shows that it refunds where nothing is left. */
const credit = program({
  state: Schema.Struct({ left: Schema.Number }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Refund', { cents: Schema.Int.check(Schema.isGreaterThan(0)) }),
  projection: Schema.Struct({ canRefund: Schema.Boolean, left: Schema.Number }),
})({
  name: 'Credit',
  init: () => ({ left: 0 }),
  update: ({ cents }) => ({ left }) => (cents <= left ? { left: left - cents } : reject),
  project: ({ left }) => ({ canRefund: true, left: left < 0 ? Number.NaN : left }),
})
const check = projectionViolations(credit, { Refund: ({ canRefund }) => canRefund })

// 195. A `send` of the message dies: `the inbound message does not encode`.
test.failing('projectionViolations names a message that its schema refuses, as the send of it dies', () => {
  const message = { _tag: 'Refund', cents: 0 } as const
  expect(check({ left: 0 }, [{ message, sender: null }], at)).toMatchObject([{ _tag: 'Failed' }])
})

// 196.
test.failing('projectionViolations throws the defect the runtime fails the step on, and no error around it', () => {
  let thrown: unknown
  try {
    check({ left: -1 }, [], at)
  } catch (cause) {
    thrown = cause
  }
  expect(thrown).toBeInstanceOf(InvariantDefect)
})

// 197. Null is no reason, so no migration of `rejection` is given it.
test.failing('a migration of rejection whose only case holds null is unrecorded', () => {
  const door = program({
    state: Schema.Struct({ shut: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Knock', {}),
    rejection: Schema.String,
    projection: Schema.Boolean,
  })({
    name: 'Door',
    init: () => ({ shut: true }),
    update: () => () => rejectWith('shut'),
    project: ({ shut }) => shut,
    migrations: [{ rejection: (json: Json) => (json as string).toUpperCase() }],
  })
  expect(migrationViolations(door, [{ from: 1, of: 'rejection', written: null, read: null }])).toEqual([
    { _tag: 'Unrecorded', from: 1, of: 'rejection' },
  ])
})
