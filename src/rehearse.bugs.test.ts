/**
 * The open bugs of the rehearsal, by the number each has in `docs/bugs.md`. The fix of a bug moves its test to the file
 * of the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import type * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import { type Entities, noWork, operation, program as declare, reference, send, timer } from './program.ts'
import type { TypesOf } from './program.ts'
import { type Member, type Watch, watched } from './rehearse.ts'
import { failure, start, together } from './rehearse.test_shared.ts'

/** An alarm set by a message for 5 ms after it. It keeps the time it was set at, and the time it rang at. */
const alarm = declare({
  state: Schema.Struct({ set: Schema.NullOr(Schema.DateTimeUtcFromMillis), rang: Schema.NullOr(Schema.Number) }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Set', {}),
  internal: Schema.TaggedStruct('Rang', {}),
  projection: Schema.NullOr(Schema.Number),
})({
  name: 'Alarm',
  keys: ['bell'],
  init: () => ({ set: null, rang: null }),
  update: (message, { at }) => (state) =>
    message._tag === 'Set' ? { set: at, rang: null } : { ...state, rang: DateTime.toEpochMillis(at) },
  work: ({ set, rang }) =>
    set !== null && rang === null ? { bell: timer(DateTime.add(set, { milliseconds: 5 }), { _tag: 'Rang' } as const) } : {},
  project: ({ rang }) => rang,
})
const Alarm = reference<typeof alarm>('Alarm')

/** An entity whose one operation runs `runner`. */
const asker = (runner: () => Effect.Effect<unknown, never, Entities>) =>
  declare({
    state: Schema.Struct({ told: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedStruct('Told', {}),
    operation: Schema.TaggedStruct('Ask', {}),
    projection: Schema.Boolean,
  })({
    name: 'Asker',
    keys: ['ask'],
    init: () => ({ told: false }),
    update: (message) => (state) => (message._tag === 'Touch' ? state : { told: true }),
    work: ({ told }) => (told ? {} : { ask: { _tag: 'Ask' } as const }),
    operations: { Ask: operation(() => Effect.as(runner(), { _tag: 'Told' } as const)) },
    project: ({ told }) => told,
  })

// 208. The first round of the alarms reads no timer. The round of the askers then takes the step owed to `a`, which holds an
// operation, and the run sends within that step. The alarm is set at 0, and time moves to 10 past it.
test.failing('fires at its time a timer that a run arms while it reads the timers', () =>
  Effect.runPromise(Effect.gen(function*() {
    const goes = Deferred.makeUnsafe<void>()
    const sent = Deferred.makeUnsafe<void>()
    let advancing = false
    const probe: Watch['probe'] = (point, { id }) =>
      advancing && point === 'AfterCommit' && id === 'a'
        ? Effect.andThen(Deferred.succeed(goes, undefined), Deferred.await(sent))
        : Effect.void
    yield* watched(start, { probe }, (world) =>
      Effect.gen(function*() {
        const bell = yield* world.create(alarm, 'b')
        const asks = yield* world.create(
          asker(() =>
            Deferred.await(goes).pipe(
              Effect.andThen(send(Alarm, 'b', { _tag: 'Set' }, 'set')),
              Effect.andThen(Deferred.succeed(sent, undefined)),
            )
          ),
          'a',
        )
        const running = yield* Effect.forkChild(asks.run('ask'))
        yield* Effect.yieldNow
        advancing = true
        yield* world.advance(10)
        advancing = false
        yield* Fiber.join(running)
        const { set, rang } = yield* bell.state
        expect({ set: DateTime.toEpochMillis(set!), rang }).toEqual({ set: 0, rang: 5 })
      }))
  })))

type Checked = Readonly<{ _tag: 'Done' | 'Unknown' }>

/** Waits for a time, then checks at most once. A check that is not known to have run waits again. */
const checking = (runner: () => Effect.Effect<void>) =>
  declare({
    state: Schema.Struct({ at: Schema.Literals(['wait', 'check', 'rest']) }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.TaggedUnion({ Due: {}, Done: {}, Unknown: {} }),
    operation: Schema.TaggedStruct('Check', {}),
    projection: Schema.String,
  })({
    name: 'Checking',
    keys: ['timer', 'check'],
    init: () => ({ at: 'wait' as const }),
    update: ({ _tag }) => () => ({ at: _tag === 'Due' ? 'check' as const : _tag === 'Done' ? 'rest' as const : 'wait' as const }),
    work: ({ at }) =>
      at === 'wait'
        ? { timer: timer(start, { _tag: 'Due' } as const) }
        : at === 'check'
        ? { check: { _tag: 'Check' } as const }
        : noWork,
    operations: {
      Check: operation.atMostOnce(
        (): Effect.Effect<Checked> => Effect.as(runner(), { _tag: 'Done' }),
        (): Checked => ({ _tag: 'Unknown' }),
      ),
    },
    project: ({ at }) => at,
  })

// 209. A restart forgets the timers fired, and a resumption does not.
test.failing('passes a timer that fires again where `unknown` sent the entity back, at a resumption as at a restart', () =>
  together((world) =>
    Effect.gen(function*() {
      let runs = 0
      const one = yield* world.create(checking(() => Effect.suspend(() => ++runs === 1 ? Effect.die('down') : Effect.void)), 'c')
      yield* one.fire('timer')
      yield* Effect.exit(one.run('check'))
      expect(yield* one.resume).toEqual({ _tag: 'Resumed' })
      expect(yield* one.projection).toBe('wait')
      const fired = yield* Effect.exit(one.fire('timer'))
      expect(failure(fired)).toBeNull()
      yield* one.run('check')
      expect(yield* one.projection).toBe('rest')
    })
  ))

/** Works once it is started. */
const box = declare({
  state: Schema.Struct({ busy: Schema.Int }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Start', {}),
  internal: Schema.TaggedStruct('Done', {}),
  operation: Schema.TaggedStruct('Look', { at: Schema.Int }),
  projection: Schema.Int,
})({
  name: 'Box',
  keys: ['look'],
  init: () => ({ busy: 0 }),
  update: (message) => ({ busy }) => ({ busy: message._tag === 'Start' ? busy + 1 : 0 }),
  work: ({ busy }) => (busy > 0 ? { look: { _tag: 'Look', at: busy } as const } : {}),
  operations: { Look: operation.droppable(() => Effect.succeed({ _tag: 'Done' } as const)) },
  project: ({ busy }) => busy,
})
const Box = reference<typeof box>('Box')

/**
 * What `read` gives of a box beside the step of a run that replaced its look. The step has committed, and its process has
 * not acted on it yet. It acts after 50 ms, so that a reading that waits for the step ends too.
 */
const beside = <A>(read: (one: Member<TypesOf<typeof box>>) => Effect.Effect<A>) =>
  Effect.gen(function*() {
    const goes = Deferred.makeUnsafe<void>()
    const held = Deferred.makeUnsafe<void>()
    let asking = false
    const probe: Watch['probe'] = (point, { id }) =>
      asking && point === 'AfterCommit' && id === 'b'
        ? Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(goes))
        : Effect.void
    let given: Exit.Exit<A> | undefined
    yield* watched(start, { probe }, (world) =>
      Effect.gen(function*() {
        const one = yield* world.create(box, 'b')
        yield* one.send({ _tag: 'Start' })
        const asks = yield* world.create(asker(() => send(Box, 'b', { _tag: 'Start' }, 'start')), 'a')
        asking = true
        const running = yield* Effect.forkChild(asks.run('ask'))
        yield* Deferred.await(held)
        const reading = yield* Effect.forkChild(Effect.exit(read(one)))
        yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 50)))
        yield* Deferred.succeed(goes, undefined)
        yield* Fiber.join(running)
        given = yield* Fiber.join(reading)
      }))
    return given!
  })

// 210. The storage holds the look of the step, and the process the run before it.
test.failing('a test finds the work under a key that a run beside it replaces, as `pending` reads it', () =>
  Effect.runPromise(Effect.gen(function*() {
    expect(failure(yield* beside((one) => one.pending('look')))).toBeNull()
  })))
