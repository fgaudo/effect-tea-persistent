/**
 * What the acts of a rehearsal do beside one another: a run whose world restarts, crashes or has no receiver for it, a
 * reading beside a restart, and the timers of several entities due at one time.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import * as Scheduler from 'effect/Scheduler'
import * as Schema from 'effect/Schema'
import {
  defect,
  type Entities,
  type Migration,
  noWork,
  operation,
  program as declare,
  reference,
  send,
  timer,
  type TypesOf,
} from './program.ts'
import { accepted, EntitySuspended, type Member, rehearse, type World } from './rehearse.ts'

const start = DateTime.makeUnsafe(0)
const minute = 60_000

const together = <A, E>(scenario: (world: World) => Effect.Effect<A, E>) =>
  Effect.runPromise(rehearse.together(start, (world) => Effect.asVoid(scenario(world))))

/** What an act failed with, or null for one that did not fail. */
const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) : null)

/** Rings once, five minutes after the start, and keeps the minute it rang at. */
const belled = (name = 'Bell', migrations: ReadonlyArray<Migration> = []) =>
  declare({
    state: Schema.Struct({ rang: Schema.NullOr(Schema.Number) }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedStruct('Rang', {}),
    projection: Schema.NullOr(Schema.Number),
  })({
    name,
    keys: ['bell'],
    init: () => ({ rang: null }),
    update: (message, { at }) => (state) =>
      message._tag === 'Touch' ? state : { rang: DateTime.toEpochMillis(at) / minute },
    work: ({ rang }) => (rang === null ? { bell: timer(DateTime.makeUnsafe(5 * minute), { _tag: 'Rang' } as const) } : {}),
    project: ({ rang }) => rang,
    migrations,
  })

/** A box that counts what is put in it, and works once it is started. A broken one dies on a state stored too. */
const boxed = (broken = false) =>
  declare({
    state: Schema.Struct({ got: Schema.Int, busy: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.TaggedUnion({ Put: {}, Start: {} }),
    internal: Schema.TaggedStruct('Done', {}),
    operation: Schema.TaggedStruct('Do', {}),
    projection: Schema.Int,
  })({
    name: 'Box',
    keys: ['do'],
    init: () => ({ got: 0, busy: false }),
    update: (message) => (state) =>
      message._tag === 'Put' ? { ...state, got: state.got + 1 } : { ...state, busy: message._tag === 'Start' },
    work: ({ busy }) => (busy ? { do: { _tag: 'Do' } as const } : noWork),
    operations: { Do: operation(() => Effect.succeed({ _tag: 'Done' } as const)) },
    project: ({ got }) => (broken ? defect('the box is broken') : got),
  })

const box = boxed()
const Box = reference<typeof box>('Box')
const put = { _tag: 'Put' } as const

/** Asks by `runner`, whose text it keeps. One that asks `once` acts at most once, and keeps `unknown` after a crash. */
const asker = (runner: () => Effect.Effect<string, never, Entities>, once = false) => {
  const asked = () => Effect.map(runner(), (what) => ({ _tag: 'Told', what }) as const)
  return declare({
    state: Schema.Struct({ told: Schema.NullOr(Schema.String) }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedStruct('Told', { what: Schema.String }),
    operation: Schema.TaggedStruct('Ask', {}),
    projection: Schema.NullOr(Schema.String),
  })({
    name: 'Asker',
    keys: ['ask'],
    init: () => ({ told: null }),
    update: (message) => (state) => (message._tag === 'Touch' ? state : { told: message.what }),
    work: ({ told }) => (told === null ? { ask: { _tag: 'Ask' } as const } : {}),
    operations: {
      Ask: once ? operation.atMostOnce(asked, () => ({ _tag: 'Told', what: 'unknown' }) as const) : operation(asked),
    },
    project: ({ told }) => told,
  })
}

const putting = Effect.map(send(Box, 'b', put, 'put'), ({ _tag }): string => _tag)

describe('a run', () => {
  // The run waits for its runner to be interrupted, and the runner waits for ever in a region no interruption
  // reaches. The acquisition of `acquireUseRelease` and a finalizer are such regions. On the runtime the send is
  // answered once the box is deployed. The time bounds the test alone.
  test('that sends in a region no interruption reaches ends too, where its receiver has no reply', () =>
    together((world) =>
      Effect.gen(function*() {
        const asking = yield* world.create(
          asker(() => Effect.acquireUseRelease(putting, Effect.succeed, () => Effect.void)),
          'a',
        )
        const running = yield* Effect.forkDetach(asking.run('ask'))
        const ended = yield* Effect.timeoutOption(Fiber.await(running), '200 millis')
        expect(Option.isSome(ended)).toBe(true)
      })
    ))

  // The restart interrupts the run, and with it the fiber that restarts the world, between two entities.
  test('whose service restarts the world leaves the operation of every entity under way', () =>
    together((world) =>
      Effect.gen(function*() {
        const boxes: Array<Member<TypesOf<typeof box>>> = []
        for (let at = 0; at < 60; at++) {
          const one = yield* world.create(box, `b${at}`)
          yield* one.send({ _tag: 'Start' })
          boxes.push(one)
        }
        const asking = yield* world.create(asker(() => Effect.as(world.restart, 'restarted')), 'a')
        yield* Effect.exit(asking.run('ask'))
        const working = yield* Effect.forEach(boxes, (one) => one.underWay('do'))
        expect(working.filter((held) => held === null)).toHaveLength(0)
      })
    ))

  test('of an at-most-once operation, dropped by a crash, tells unknown, and its message is applied once', () =>
    together((world) =>
      Effect.gen(function*() {
        const receiver = yield* world.create(box, 'b')
        const asking = yield* world.create(asker(() => putting, true), 'a')
        yield* asking.run('ask', { crash: true })
        expect(yield* asking.projection).toBe('unknown')
        expect(yield* asking.underWay('ask')).toBeNull()
        expect(yield* receiver.projection).toBe(1)
      })
    ))

  test('of an at-most-once operation that a deploy interrupts tells unknown, and its end nothing', () =>
    together((world) =>
      Effect.gen(function*() {
        const reached = yield* Deferred.make<void>()
        const waits = asker(() => Effect.andThen(Deferred.succeed(reached, undefined), Effect.never), true)
        const asking = yield* world.create(waits, 'a')
        const running = yield* Effect.forkChild(asking.run('ask'))
        yield* Deferred.await(reached)
        yield* world.deploy({ ...waits })
        const exit = yield* Fiber.await(running)
        expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        expect(yield* asking.projection).toBe('unknown')
      })
    ))

  test('that the test interrupts leaves its operation under way, and the operation runs again', () =>
    together((world) =>
      Effect.gen(function*() {
        const reached = yield* Deferred.make<void>()
        let runs = 0
        const asking = yield* world.create(
          asker(() =>
            Effect.suspend(() =>
              ++runs === 1 ? Effect.andThen(Deferred.succeed(reached, undefined), Effect.never) : Effect.succeed('again')
            )
          ),
          'a',
        )
        const { incarnation } = yield* asking.pending('ask')
        const running = yield* Effect.forkChild(asking.run('ask'))
        yield* Deferred.await(reached)
        yield* Fiber.interrupt(running)
        expect((yield* asking.pending('ask')).incarnation).toBe(incarnation)
        expect(yield* asking.run('ask')).toBe('Delivered')
        expect(yield* asking.projection).toBe('again')
      })
    ))
})

describe('a restart', () => {
  // A reading that waits holds no act's lock, so it may be asked for while the restart deploys the programs again.
  // The yields between the steps of a fiber are the scheduler's choice.
  test('meets no reading with a defect, wherever a fiber yields', () =>
    Effect.runPromise(
      Effect.provideService(
        rehearse.together(start, (world) =>
          Effect.gen(function*() {
            yield* world.create(box, 'b')
            const boxes = yield* world.handle(box, { keep: 'forever' })
            const defects: Array<unknown> = []
            const following = yield* Effect.forkChild(Effect.forever(
              Effect.map(Effect.exit(boxes.readAfter('b', 1)), (exit) => {
                if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) defects.push(failure(exit))
              }),
            ))
            yield* Effect.yieldNow
            yield* world.restart
            yield* Fiber.interrupt(following)
            expect(defects).toEqual([])
          })),
        Scheduler.MaxOpsBeforeYield,
        5,
      ),
    ))
})

describe('fire', () => {
  // No later act is told of it, since the entity is then passed over.
  test('fails with the death of an entity whose timer was due on the way, as advance does', () =>
    together((world) =>
      Effect.gen(function*() {
        yield* world.create(belled('Unread'), 'u')
        const other = yield* world.create(belled(), 'b')
        yield* world.deploy(belled('Unread', [{ state: () => defect('the migration breaks') }]))
        expect(failure(yield* Effect.exit(other.fire('bell')))).not.toBeNull()
      })
    ))

  test('ends as its timer fires, and leaves one due at the same time to the next act that moves the time', () =>
    together((world) =>
      Effect.gen(function*() {
        const bell = belled()
        const first = yield* world.create(bell, 'a')
        const second = yield* world.create(bell, 'b')
        yield* first.fire('bell')
        expect([yield* first.projection, yield* second.projection]).toEqual([5, null])
        yield* world.advance(0)
        expect(yield* second.projection).toBe(5)
      })
    ))
})

describe('time that passes', () => {
  // The storage gives the entities with a timer due by pages of 256.
  test('fires once the timer of each entity due at one time, past a page of them', () =>
    together((world) =>
      Effect.gen(function*() {
        const bell = belled()
        const bells = yield* Effect.forEach(
          Array.from({ length: 300 }, (_, at) => `b${at}`),
          (id) => world.create(bell, id),
        )
        yield* world.advance({ minutes: 6 })
        const rang = yield* Effect.forEach(bells, (one) => one.projection)
        expect(rang.every((at) => at === 5)).toBe(true)
      })
    ))
})

describe('a suspended entity', () => {
  test('fails a send of another entity with the cause, and applies one once it is resumed', () =>
    together((world) =>
      Effect.gen(function*() {
        const receiver = yield* world.create(box, 'b')
        const from = { name: 'Elsewhere', id: 'e' }
        yield* world.deploy(boxed(true))
        for (const _ of ['the send that suspends', 'the one after it']) {
          const told = failure(yield* Effect.exit(receiver.sendFrom(put, from)))
          expect(told).toBeInstanceOf(EntitySuspended)
          expect((told as EntitySuspended).message).toContain('the box is broken')
        }
        yield* world.deploy(boxed())
        expect(yield* receiver.resume).toEqual({ _tag: 'Resumed' })
        expect(yield* receiver.sendFrom(put, from)).toEqual(accepted)
        expect(yield* receiver.projection).toBe(1)
      })
    ))

  test('fails the send of a handle that suspends it, and answers the same request Suspended, then applies it once', () =>
    together((world) =>
      Effect.gen(function*() {
        yield* world.create(box, 'b')
        const boxes = yield* world.handle(box, { keep: 'forever' })
        yield* world.deploy(boxed(true))
        const sending = boxes.send('b', put, { requestId: 'r' })
        expect(failure(yield* Effect.exit(sending))).toBeInstanceOf(EntitySuspended)
        expect(yield* sending).toEqual({ _tag: 'Suspended' })
        yield* world.deploy(boxed())
        yield* boxes.resume('b')
        expect([yield* sending, yield* sending]).toEqual([accepted, accepted])
        expect((yield* boxes.read('b'))?.projection).toBe(1)
      })
    ))
})
