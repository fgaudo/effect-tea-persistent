/**
 * The open bugs of the runtime, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file of
 * the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import * as TxRef from 'effect/TxRef'
import { noWork, program, timer } from './program.ts'
import { launch } from './runtime.ts'
import { unquiet, within } from './runtime.test_shared.ts'

const keep = 'forever' as const

/** An alarm that `Set` arms, and that rings once. */
const alarm = program({
  state: Schema.Struct({ at: Schema.NullOr(Schema.Int), rang: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Set', { at: Schema.Int }),
  internal: Schema.TaggedStruct('Rang', {}),
  projection: Schema.Boolean,
})({
  name: 'Alarm',
  keys: ['alarm'],
  init: () => ({ at: null, rang: false }),
  update: (message) => (state) => message._tag === 'Set' ? { at: message.at, rang: false } : { at: null, rang: true },
  work: ({ at }) => (at === null ? noWork : { alarm: timer(DateTime.makeUnsafe(at), { _tag: 'Rang' } as const) }),
  project: ({ rang }) => rang,
})

// 204. The signal that a step gives the waker joins the transaction of the caller, and is dropped as it runs again.
test.failing('a timer armed by a send in a transaction of TxRefs that runs again rings', () =>
  unquiet(Effect.gen(function*() {
    const alarms = yield* (yield* launch({ sweep: 'none' })).deploy(alarm, { keep })
    yield* alarms.create('a', { requestId: 'create' })
    yield* Effect.sleep(20)
    const at = yield* TxRef.make(Date.now() + 50)
    let ran = 0
    const answer = yield* Effect.tx(Effect.gen(function*() {
      const due = yield* TxRef.get(at)
      const sent = yield* alarms.send('a', { _tag: 'Set', at: due }, { requestId: 'set' })
      // Another fiber changes what the transaction read, so Effect runs the transaction again.
      if (ran++ === 0) yield* Effect.promise(() => Effect.runPromise(Effect.tx(TxRef.update(at, (time) => time + 1))))
      return sent
    }))
    expect([answer._tag, ran]).toEqual(['Accepted', 2])
    yield* Effect.sleep(1000)
    expect((yield* alarms.read('a'))?.projection).toBe(true)
  })), 10_000)

// 204. The step tells another signal than the one that the reading holds in its transaction.
test.failing('a reading that waits in a transaction of TxRefs ends at the step of its entity', () =>
  unquiet(Effect.gen(function*() {
    const alarms = yield* (yield* launch({ sweep: 'none' })).deploy(alarm, { keep })
    yield* alarms.create('a', { requestId: 'create' })
    const reading = yield* Effect.forkChild(Effect.tx(alarms.readAfter('a', 1)))
    yield* Effect.sleep(20)
    yield* alarms.send('a', { _tag: 'Set', at: Date.now() }, { requestId: 'set' })
    yield* Effect.sleep(300)
    expect((yield* alarms.read('a'))?.projection).toBe(true)
    expect(yield* within(1000, Effect.as(Fiber.join(reading), 'ended'))).toBe('ended')
  })), 10_000)
