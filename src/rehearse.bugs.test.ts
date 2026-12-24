/**
 * The open bugs of the rehearsal, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file
 * of the tests of what it fixes.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import { defect, type Entities, noWork, operation, program as declare, reference, send, timer } from './program.ts'
import { accepted, type Watch, watched } from './rehearse.ts'
import { start, together } from './rehearse.test_shared.ts'

/** What an act gave, or each of the texts it failed with. */
const said = (act: Effect.Effect<unknown, unknown>) =>
  Effect.map(Effect.exit(act), (exit) =>
    Exit.isSuccess(exit)
      ? exit.value
      : exit.cause.reasons.map((one) => (Cause.isDieReason(one) ? String(one.defect) : one._tag)).join(' and '))

/** Looks up the way to a station. Another station changes the look-up, which is droppable, and so starts it anew. */
const route = declare({
  state: Schema.Struct({ to: Schema.String, minutes: Schema.NullOr(Schema.Int) }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Set', { to: Schema.String }),
  internal: Schema.TaggedStruct('Found', { minutes: Schema.Int }),
  operation: Schema.TaggedStruct('Find', { to: Schema.String }),
  projection: Schema.NullOr(Schema.Int),
})({
  name: 'Route',
  keys: ['route'],
  init: () => ({ to: 'one', minutes: null }),
  update: (message) => (state) =>
    message._tag === 'Set' ? { to: message.to, minutes: null } : { ...state, minutes: message.minutes },
  work: ({ to, minutes }) => (minutes === null ? { route: { _tag: 'Find', to } as const } : noWork),
  operations: { Find: operation.droppable(() => Effect.succeed({ _tag: 'Found', minutes: 5 } as const)) },
  project: ({ minutes }) => minutes,
})

describe('a run by a key', () => {
  // 215. `run` finds the work under the key in one act, and begins the run in another. The send waits for the first of
  // them too, and comes between the two. Work is under way under the key at every moment.
  test.failing('runs the work under the key, though another fiber of the test replaces it as the run begins', () =>
    Effect.runPromise(Effect.gen(function*() {
      const goes = Deferred.makeUnsafe<void>()
      let holding = false
      const probe: Watch['probe'] = (point, { id }) =>
        holding && point === 'AfterCommit' && id === 'other' ? Deferred.await(goes) : Effect.void
      yield* watched(start, { probe }, (world) =>
        Effect.gen(function*() {
          const one = yield* world.create(route, 'one')
          const other = yield* world.create(route, 'other')
          holding = true
          // An act holds the lock of the world, and the run and the send wait for it in turn.
          const acts = [other.send({ _tag: 'Set', to: 'two' }), one.run('route'), one.send({ _tag: 'Set', to: 'two' })]
          const running = yield* Effect.forkChild(Effect.all(acts.map(said), { concurrency: 'unbounded' }))
          yield* Effect.yieldNow
          yield* Deferred.succeed(goes, undefined)
          const [, ran, sent] = yield* Fiber.join(running)
          expect(sent).toEqual(accepted)
          expect(['Delivered', 'Dropped']).toContain(ran as string)
        }))
    })))
})

/** Pays at the start. The mistake: a payment that fails leaves the time of its next try as it was. */
const payment = declare({
  state: Schema.Struct({ paying: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Order', {}),
  internal: Schema.TaggedUnion({ Due: {}, Failed: {} }),
  operation: Schema.TaggedStruct('Pay', {}),
  projection: Schema.Boolean,
})({
  name: 'Payment',
  keys: ['due', 'pay'],
  init: () => ({ paying: false }),
  update: ({ _tag }) => (state) => (_tag === 'Order' ? state : { paying: _tag === 'Due' }),
  work: ({ paying }) =>
    paying ? { pay: { _tag: 'Pay' } as const } : { due: timer(start, { _tag: 'Due' } as const) },
  operations: { Pay: operation(() => Effect.succeed({ _tag: 'Failed' } as const)) },
  project: ({ paying }) => paying,
})

describe('a timer that fires twice in one state', () => {
  // 216. The client is given the reply stored, and nothing of its message is applied: no message was accepted between.
  test.failing('fails the test though a retry was given its stored reply between the two', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(payment, 'p')
        const order = one.send({ _tag: 'Order' }, { requestId: 'r' })
        yield* order
        const turns: Array<unknown> = []
        for (let turn = 0; turn < 3; turn++) {
          turns.push(yield* said(one.fire('due')))
          expect(yield* order).toEqual(accepted)
          yield* said(one.run('pay'))
        }
        expect(turns.join()).toContain('fires again in a state it fired in before')
      })
    ))
})

/** Counts what it is sent. A broken one dies on a state stored too. */
const boxed = (broken: boolean) =>
  declare({
    state: Schema.Struct({ got: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Put', {}),
    projection: Schema.Int,
  })({
    name: 'Box',
    keys: [],
    init: () => ({ got: 0 }),
    update: () => ({ got }) => ({ got: got + 1 }),
    project: ({ got }) => (broken ? defect('the box is broken') : got),
  })

const asker = (runner: Effect.Effect<string, never, Entities>) =>
  declare({
    state: Schema.Struct({ told: Schema.NullOr(Schema.String) }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.TaggedStruct('Told', { what: Schema.String }),
    operation: Schema.TaggedStruct('Ask', {}),
    projection: Schema.NullOr(Schema.String),
  })({
    name: 'Asker',
    keys: ['ask'],
    init: () => ({ told: null }),
    update: ({ what }) => () => ({ told: what }),
    work: ({ told }) => (told === null ? { ask: { _tag: 'Ask' } as const } : noWork),
    operations: { Ask: operation(() => Effect.map(runner, (what) => ({ _tag: 'Told', what }) as const)) },
    project: ({ told }) => told,
  })

describe('a suspension that a send of a run caused', () => {
  // 217. The finalizer of the runner takes time. The reading begins once the box is suspended, and touches neither the
  // box nor the run.
  test.failing('fails the run, and no act that another fiber takes before the run has ended', () =>
    together((world) =>
      Effect.gen(function*() {
        const cutting = Deferred.makeUnsafe<void>()
        const ends = Deferred.makeUnsafe<void>()
        const putting = send(reference<ReturnType<typeof boxed>>('Box'), 'b', { _tag: 'Put' }, 'put').pipe(
          Effect.map(({ _tag }): string => _tag),
          Effect.ensuring(Effect.andThen(Deferred.succeed(cutting, undefined), Deferred.await(ends))),
        )
        yield* world.create(boxed(false), 'b')
        const asking = yield* world.create(asker(putting), 'a')
        const reading = yield* world.create(payment, 'p')
        yield* world.deploy(boxed(true))
        const running = yield* Effect.forkChild(said(asking.run('ask')))
        yield* Deferred.await(cutting)
        const read = yield* said(reading.projection)
        yield* Deferred.succeed(ends, undefined)
        expect({ read, ran: yield* Fiber.join(running) }).toEqual({
          read: false,
          ran: expect.stringContaining("Box 'b' is suspended"),
        })
      })
    ))
})
