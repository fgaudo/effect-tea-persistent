/**
 * The bugs open in the rehearsal, each by its number in `docs/bugs.md`: a scenario that passes or fails where the
 * runtime does otherwise. A fix makes its test a `test`, and moves it to `rehearse.test.ts`.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Scheduler from 'effect/Scheduler'
import * as Schema from 'effect/Schema'
import { create, defect, type Entities, type Migration, noWork, operation, program, reference, send, timer } from './program.ts'
import { rehearse, type World } from './rehearse.ts'

const start = DateTime.makeUnsafe(0)

const together = <A, E>(scenario: (world: World) => Effect.Effect<A, E>) =>
  Effect.runPromise(rehearse.together(start, scenario))

/** A box that counts what is put in it. A broken one dies at each step, on a state stored too. */
const boxed = (broken = false) =>
  program({
    state: Schema.Struct({ got: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Put', {}),
    projection: Schema.Int,
  })({
    name: 'Box',
    keys: [],
    init: () => ({ got: 0 }),
    update: () => ({ got }) => ({ got: got + 1 }),
    work: () => noWork,
    operations: {},
    project: ({ got }) => (broken ? defect('the box is broken') : got),
  })

const box = boxed()
const Box = reference<typeof box>('Box')
const put = { _tag: 'Put' } as const

/** Asks once, by `runner`, whose text it keeps. */
const asker = (runner: () => Effect.Effect<string, never, Entities>) =>
  program({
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
    operations: { Ask: operation(() => Effect.map(runner(), (what) => ({ _tag: 'Told', what }) as const)) },
    project: ({ told }) => told,
  })

/** Rings once, so many minutes after its creation, and keeps the minute it rang at. */
const bell = (minutes: number, name = 'Bell', migrations: ReadonlyArray<Migration> = []) =>
  program({
    state: Schema.Struct({ from: Schema.DateTimeUtcFromMillis, rang: Schema.NullOr(Schema.Number) }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedStruct('Rang', {}),
    projection: Schema.NullOr(Schema.Number),
  })({
    name,
    keys: ['bell'],
    init: (_, at) => ({ from: at, rang: null }),
    update: (message, { at }) => (state) =>
      message._tag === 'Touch' ? state : { ...state, rang: DateTime.toEpochMillis(at) / 60_000 },
    work: ({ from, rang }) =>
      rang === null ? { bell: timer(DateTime.add(from, { minutes }), { _tag: 'Rang' } as const) } : {},
    project: ({ rang }) => rang,
    migrations,
  })

// Bug 145. The runtime rings it at minute 20.
test.failing('advance fires at its time a timer a new version moves later', () =>
  Effect.runPromise(rehearse(bell(10), { at: start }, (rehearsal) =>
    Effect.gen(function*() {
      yield* rehearsal.deploy(bell(20))
      yield* rehearsal.advance({ minutes: 60 })
      expect(yield* rehearsal.projection).toBe(20)
    }))))

// Bug 146. The runtime sends again until the receiver is resumed, and its runner is told of no defect.
test.failing('a runner that handles a defect is given none by a receiver that is suspended', () =>
  together((world) =>
    Effect.gen(function*() {
      const receiver = yield* world.create(box, 'b')
      const sender = yield* world.create(
        asker(() => send(Box, 'b', put, 'put').pipe(Effect.map(({ _tag }) => _tag), Effect.catchDefect(() => Effect.succeed('a defect')))),
        'a',
      )
      yield* world.deploy(boxed(true))
      yield* Effect.exit(receiver.send(put))
      expect(yield* receiver.suspension).not.toBeNull()
      yield* Effect.exit(sender.run('ask'))
      expect(yield* sender.projection).toBeNull()
      expect(yield* sender.underWay('ask')).not.toBeNull()
    })
  ))

// Bug 147.
test.failing('a restart while a runner is between two sends leaves its operation under way', () =>
  together((world) =>
    Effect.gen(function*() {
      const reached = yield* Deferred.make<void>()
      const go = yield* Deferred.make<void>()
      yield* world.create(box, 'b')
      const sender = yield* world.create(
        asker(() =>
          Effect.gen(function*() {
            yield* send(Box, 'b', put, 'one')
            yield* Deferred.succeed(reached, undefined)
            yield* Deferred.await(go)
            return (yield* send(Box, 'b', put, 'two'))._tag
          })
        ),
        'a',
      )
      const running = yield* Effect.forkChild(Effect.exit(sender.run('ask')))
      yield* Deferred.await(reached)
      yield* world.restart
      yield* Deferred.succeed(go, undefined)
      yield* Fiber.join(running)
      expect(yield* sender.suspension).toBeNull()
      expect(yield* sender.underWay('ask')).not.toBeNull()
    })
  ))

/** Two operations at once. The completion of `first` is a defect, until the version that mends it. */
const pair = (mended: boolean) =>
  program({
    state: Schema.Struct({ first: Schema.Boolean, second: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.TaggedUnion({ First: {}, Second: {} }),
    operation: Schema.TaggedUnion({ DoFirst: {}, DoSecond: {} }),
    projection: Schema.Boolean,
  })({
    name: 'Pair',
    keys: ['first', 'second'],
    init: () => ({ first: false, second: false }),
    update: (message) => (state) => {
      if (message._tag === 'First') return mended ? { ...state, first: true } : defect('the first is not handled')
      return message._tag === 'Second' ? { ...state, second: true } : state
    },
    work: ({ first, second }) => ({
      ...(first ? {} : { first: { _tag: 'DoFirst' } as const }),
      ...(second ? {} : { second: { _tag: 'DoSecond' } as const }),
    }),
    operations: {
      DoFirst: operation(() => Effect.succeed({ _tag: 'First' } as const)),
      DoSecond: operation(() => Effect.succeed({ _tag: 'Second' } as const)),
    },
    project: ({ second }) => second,
  })

// Bug 148.
test.failing('an answer kept behind the message an entity is suspended on is not told as dropped', () =>
  together((world) =>
    Effect.gen(function*() {
      const member = yield* world.create(pair(false), 'p')
      yield* Effect.exit(member.answer('first', { _tag: 'First' }))
      const told = yield* Effect.exit(member.answer('second', { _tag: 'Second' }))
      yield* world.deploy(pair(true))
      yield* member.resume
      expect(yield* member.projection).toBe(true)
      expect(told).not.toEqual(Exit.succeed('Dropped'))
    })
  ))

// Bug 149. By the program itself, in place of the reference, the second send fails the run.
test.failing('a run that sends twice under one name dies, by a reference to a program the world does not run too', () =>
  together((world) =>
    Effect.gen(function*() {
      const twice = asker(() =>
        Effect.andThen(send(Box, 'b', put, 'put'), Effect.map(send(Box, 'b', put, 'put'), ({ _tag }) => _tag))
      )
      const sender = yield* world.create(twice, 'a')
      expect(Exit.isFailure(yield* Effect.exit(sender.run('ask')))).toBe(true)
    })
  ))

// Bug 150. The waker passes over the entity, and fires the other's timer.
test.failing('an entity whose state no migration reads holds back no timer of another entity', () =>
  together((world) =>
    Effect.gen(function*() {
      yield* world.create(bell(1, 'Unread'), 'u')
      const other = yield* world.create(bell(2), 'b')
      yield* world.deploy(bell(1, 'Unread', [{ state: () => defect('the migration breaks') }]))
      yield* Effect.exit(world.advance({ minutes: 5 }))
      expect(yield* other.projection).toBe(2)
    })
  ))

// Bug 151. The yields between the steps of a fiber are the scheduler's choice.
test.failing('two requests at once are the first to reach a program, wherever a fiber yields', () =>
  Effect.runPromise(
    Effect.provideService(
      rehearse.together(start, (world) =>
        Effect.gen(function*() {
          const both = asker(() =>
            Effect.as(Effect.all([create(box, 'x', 'make'), create(box, 'y', 'make')], { concurrency: 'unbounded' }), 'made')
          )
          const sender = yield* world.create(both, 'a')
          yield* Effect.exit(sender.run('ask'))
          expect(yield* sender.projection).toBe('made')
        })),
      Scheduler.MaxOpsBeforeYield,
      1,
    ),
  ))
