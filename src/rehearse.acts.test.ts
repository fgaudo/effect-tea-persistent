/**
 * What the acts of a rehearsal do beside one another: a run whose world restarts, crashes or has no receiver for it, a
 * reading beside a restart or beside a step, a fiber that a runner left, and the timers of several entities due at one
 * time or armed beside the act.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Option from 'effect/Option'
import * as Scheduler from 'effect/Scheduler'
import * as Schema from 'effect/Schema'
import { type SqlClient, SqlError } from 'effect/sql'
import {
  create,
  defect,
  type Entities,
  type Meta,
  type Migration,
  noWork,
  operation,
  program as declare,
  reference,
  reject,
  send,
  timer,
  type TypesOf,
} from './program.ts'
import { EntitySuspended, type Member, rehearse, Unanswered, type Watch, watched, type World } from './rehearse.ts'
import { failure, start, together } from './rehearse.test_shared.ts'
import { batch } from './storage.ts'
import { desk, World as Acting } from './runtime.test_desk.ts'
import { scheduled } from './runtime.test_scheduler.ts'

const minute = 60_000

/** `together`, whose fibers yield after `ops` operations. */
const yielding = <A, E>(ops: number, scenario: (world: World) => Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.provideService(
    rehearse.together(start, (world) => Effect.asVoid(scenario(world))),
    Scheduler.MaxOpsBeforeYield,
    ops,
  ))

/** Takes `steps` steps of a fiber, each of which counts towards its next yield. */
const passing = (steps: number) =>
  Effect.gen(function*() {
    for (let at = 0; at < steps; at++) yield* Effect.suspend(() => Effect.void)
  })

/** Rings once, `due` minutes after the start, unless it is hushed, and keeps the minute it rang at. */
const belled = (name = 'Bell', migrations: ReadonlyArray<Migration> = [], due = 5) =>
  declare({
    state: Schema.Struct({ rang: Schema.NullOr(Schema.Number) }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Hush', {}),
    internal: Schema.TaggedStruct('Rang', {}),
    projection: Schema.NullOr(Schema.Number),
  })({
    name,
    keys: ['bell'],
    init: () => ({ rang: null }),
    update: (message, { at }) => () => ({ rang: message._tag === 'Hush' ? 0 : DateTime.toEpochMillis(at) / minute }),
    work: ({ rang }) => (rang === null ? { bell: timer(DateTime.makeUnsafe(due * minute), { _tag: 'Rang' } as const) } : {}),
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

/** Asks by `runner`, whose text it keeps. One that asks `once` acts at most once, and keeps `unknown()` after a crash. */
const asker = (runner: () => Effect.Effect<string, never, Entities>, once = false, unknown = () => 'unknown') => {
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
      Ask: once ? operation.atMostOnce(asked, () => ({ _tag: 'Told', what: unknown() }) as const) : operation(asked),
    },
    project: ({ told }) => told,
  })
}

const putting = Effect.map(send(Box, 'b', put, 'put'), ({ _tag }): string => _tag)

/** Holds the number it is created with. */
const jar = declare({
  state: Schema.Struct({ holds: Schema.Int }),
  flags: Schema.Int,
  inbound: Schema.TaggedStruct('Touch', {}),
  projection: Schema.Int,
})({ name: 'Jar', keys: [], init: (holds) => ({ holds }), update: () => (state) => state, project: ({ holds }) => holds })

/** Lists the holds and the releases it is sent. */
const lock = declare({
  state: Schema.Struct({ log: Schema.Array(Schema.String) }),
  flags: Schema.Null,
  inbound: Schema.TaggedUnion({ Hold: {}, Free: {} }),
  projection: Schema.Array(Schema.String),
})({
  name: 'Lock',
  keys: [],
  init: () => ({ log: [] }),
  update: (message) => ({ log }) => ({ log: [...log, message._tag] }),
  project: ({ log }) => log,
})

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

  // The runtime waits for the reply inside the region, so its finalizer does not run before the reply comes.
  test('with no reply sends nothing from its finalizers', () =>
    together((world) =>
      Effect.gen(function*() {
        const held = yield* world.create(lock, 'l')
        const asking = yield* world.create(
          asker(() =>
            Effect.acquireUseRelease(
              send(lock, 'l', { _tag: 'Hold' }, 'hold'),
              () => putting,
              () => send(lock, 'l', { _tag: 'Free' }, 'free'),
            )
          ),
          'a',
        )
        expect(failure(yield* Effect.exit(asking.run('ask')))).toBeInstanceOf(Unanswered)
        expect(yield* held.projection).toEqual(['Hold'])
      })
    ))

  test('that the test interrupts sends nothing from its finalizers', () =>
    together((world) =>
      Effect.gen(function*() {
        const reached = yield* Deferred.make<void>()
        const held = yield* world.create(lock, 'l')
        const asking = yield* world.create(
          asker(() =>
            Effect.acquireUseRelease(
              send(lock, 'l', { _tag: 'Hold' }, 'hold'),
              () => Effect.andThen(Deferred.succeed(reached, undefined), Effect.never),
              () => send(lock, 'l', { _tag: 'Free' }, 'free'),
            )
          ),
          'a',
        )
        const running = yield* Effect.forkChild(asking.run('ask'))
        yield* Deferred.await(reached)
        yield* Fiber.interrupt(running)
        expect(yield* held.projection).toEqual(['Hold'])
      })
    ))

  // The finalizer waits for a fiber of its own, which the cut of the run does not interrupt.
  test('that the test interrupts ends, though a finalizer waits for a send to a program that the world does not run', () =>
    together((world) =>
      Effect.gen(function*() {
        const reached = yield* Deferred.make<void>()
        const last = Effect.flatMap(Effect.forkDetach(putting), Fiber.await)
        const asking = yield* world.create(
          asker(() => Effect.ensuring(Effect.andThen(Deferred.succeed(reached, undefined), Effect.never), last)),
          'a',
        )
        const running = yield* Effect.forkChild(asking.run('ask'))
        yield* Deferred.await(reached)
        yield* Fiber.interrupt(running)
        expect(yield* asking.projection).toBe(null)
      })
    ))

  test('with a crash whose runner dies suspends its entity, and restarts nothing', () =>
    together((world) =>
      Effect.gen(function*() {
        yield* world.create(lock, 'l')
        const locks = yield* world.handle(lock, { keep: 'forever' })
        const reading = yield* Effect.forkChild(locks.readAfter('l', 100), { startImmediately: true })
        const asking = yield* world.create(asker(() => Effect.die('the runner breaks')), 'a')
        expect(failure(yield* Effect.exit(asking.run('ask', { crash: true })))).toBeInstanceOf(EntitySuspended)
        expect((yield* asking.suspension)?.cause).toContain('the runner breaks')
        // A restart interrupts a reading that waits.
        expect(reading.pollUnsafe()).toBeUndefined()
      })
    ))

  // The restart may come between the act that finds the operation under way and the call of its runner. The run begins
  // after each number of operations up to the one a fiber yields at, so that the yield falls at each point of the run.
  test('of an at-most-once operation does not call its runner once unknown was told, wherever a fiber yields', async () => {
    const wrong: Array<number> = []
    let calls = 0
    for (let after = 0; after < 800; after++) {
      let told = false
      const runner = () => Effect.sync(() => (calls++, told && wrong.push(after), 'ran'))
      await yielding(800, (world) =>
        Effect.gen(function*() {
          const asking = yield* world.create(asker(runner, true, () => (told = true, 'unknown')), 'a')
          const running = yield* Effect.forkChild(Effect.andThen(
            Effect.replicateEffect(Effect.void, after, { discard: true }),
            Effect.exit(asking.run('ask')),
          ))
          const restarting = yield* Effect.forkChild(world.restart)
          yield* Fiber.join(running)
          yield* Fiber.join(restarting)
        }))
    }
    expect(calls).toBeGreaterThan(0)
    expect(wrong).toEqual([])
  }, 60_000)
})

describe('a creation', () => {
  // A run steps its receivers outside the lock of the acts, so its creation may come at any moment of the test's.
  test('fails where a run created the entity first, wherever a fiber yields', async () => {
    const wrong: Array<string> = []
    for (let yields = 0; yields < 30; yields++) {
      await yielding(4, (world) =>
        Effect.gen(function*() {
          yield* world.deploy(jar)
          const go = yield* Deferred.make<void>()
          const creating = asker(() =>
            Effect.andThen(
              Deferred.succeed(go, undefined),
              Effect.map(create(jar, 'j', 'c', 7), ({ _tag }): string => _tag),
            )
          )
          const asking = yield* world.create(creating, 'a')
          const running = yield* Effect.forkChild(asking.run('ask'))
          yield* Deferred.await(go)
          yield* Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
          const mine = yield* Effect.exit(world.create(jar, 'j', { flags: 1 }))
          yield* Fiber.join(running)
          if (Exit.isSuccess(mine) && (yield* mine.value.projection) !== 1) wrong.push(`after ${yields} yields`)
        }))
    }
    expect(wrong).toEqual([])
  }, 60_000)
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

  // The restart ends the older process, and with it the reading that waits there. A send of the run comes before the restart
  // or after it.
  test('interrupts a reading that waits beside a run that sends, in any order of the fibers', () => {
    const ends = new Set<string>()
    const asks = asker(() => Effect.as(Effect.andThen(putting, send(Box, 'b', put, 'again')), 'put'))
    for (let seed = 0; seed < 300; seed++) {
      const exit = scheduled((idle) =>
        rehearse.together(start, (world) =>
          Effect.gen(function*() {
            yield* world.create(box, 'b')
            const boxes = yield* world.handle(box, { keep: 'forever' })
            const asking = yield* world.create(asks, 'a')
            const reading = yield* Effect.forkChild(boxes.readAfter('b', 100))
            const running = yield* Effect.forkChild(asking.run('ask'))
            yield* Effect.yieldNow
            yield* world.restart
            yield* Fiber.await(running)
            // In a rare order the reading begins once the restart is over, and waits on the new process, as it should.
            yield* idle
            if (reading.pollUnsafe() === undefined) yield* world.restart
            const end = yield* Fiber.await(reading)
            ends.add(Exit.isFailure(end) && Cause.hasInterruptsOnly(end.cause) ? 'interrupted' : `seed ${seed}: ${end}`)
          })).pipe(Effect.provide(Logger.layer([]))), seed)
      if (exit === undefined || Exit.isFailure(exit)) ends.add(`seed ${seed}: ${exit ?? 'waits for ever'}`)
    }
    expect([...ends]).toEqual(['interrupted'])
  }, 60_000)

  // The run asks for its turn before the restart, during it or after it. A send that has its turn after the restart finds
  // its process stopped, and stores nothing.
  test('leaves under way an operation that a run stores beside it, wherever a fiber yields', async () => {
    const lost: Array<number> = []
    for (let after = 0; after < 1_100; after += 50) {
      await together((world) =>
        Effect.gen(function*() {
          const began = yield* Deferred.make<void>()
          const working = yield* world.create(box, 'b')
          const asking = yield* world.create(
            asker(() =>
              Deferred.succeed(began, undefined).pipe(
                Effect.andThen(passing(after)),
                Effect.andThen(send(Box, 'b', { _tag: 'Start' }, 'start')),
                Effect.as('started'),
              )
            ),
            'a',
          )
          const running = yield* Effect.forkChild(asking.run('ask'))
          yield* Deferred.await(began)
          yield* Effect.yieldNow
          yield* world.restart
          yield* Fiber.await(running)
          if ((yield* working.state).busy && (yield* working.underWay('do')) === null) lost.push(after)
        }))
    }
    expect(lost).toEqual([])
  }, 60_000)
})

// The runtime's half is `a fiber that a runner left is answered, once its run has ended and its receiver is deployed` of
// `runtime.waits.test.ts`.
describe('a fiber that a runner left', () => {
  const left = Effect.fnUntraced(function*(world: World) {
    const go = yield* Deferred.make<void>()
    const leaving = yield* Deferred.make<Fiber.Fiber<string>>()
    const making = Effect.map(create(jar, 'j', 'c', 7), ({ _tag }): string => _tag)
    const asking = yield* world.create(
      asker(() =>
        Effect.andThen(Deferred.await(go), making).pipe(
          Effect.forkDetach,
          Effect.flatMap((fiber) => Deferred.succeed(leaving, fiber)),
          Effect.as('left'),
        )
      ),
      'a',
    )
    expect(yield* asking.run('ask')).toBe('Delivered')
    const fiber = yield* Deferred.await(leaving)
    /** Lets the fiber send, and gives it time to wait for a reply. */
    const sends = Effect.andThen(Deferred.succeed(go, undefined), Effect.sleep(20))
    /** How the fiber ended, or `waits` where it has not within the time. */
    const ended = Effect.map(Effect.timeoutOption(Fiber.await(fiber), '2 seconds'), (end) =>
      Option.isNone(end)
        ? 'waits'
        : Exit.isSuccess(end.value)
        ? end.value.value
        : Cause.hasInterruptsOnly(end.value.cause)
        ? 'interrupted'
        : String(end.value))
    return { fiber, sends, ended }
  })

  test('sends once its run has ended', () =>
    together((world) =>
      Effect.gen(function*() {
        yield* world.deploy(jar)
        const { sends, ended } = yield* left(world)
        yield* sends
        expect(yield* ended).toBe('Created')
      })
    ))

  test('is answered once its receiver is deployed, and fails no act', () =>
    together((world) =>
      Effect.gen(function*() {
        const { fiber, sends, ended } = yield* left(world)
        yield* sends
        expect(fiber.pollUnsafe()).toBeUndefined()
        yield* world.deploy(jar)
        expect(yield* ended).toBe('Created')
      })
    ))

  test('is interrupted in its wait by a restart', () =>
    together((world) =>
      Effect.gen(function*() {
        const { sends, ended } = yield* left(world)
        yield* sends
        yield* world.restart
        expect(yield* ended).toBe('interrupted')
      })
    ))

  test.each([['in its wait', true], ['at its send', false]])('is interrupted %s once the rehearsal has ended', (_, waits) =>
    Effect.runPromise(Effect.gen(function*() {
      let found: Effect.Success<ReturnType<typeof left>> | undefined
      yield* rehearse.together(start, (world) =>
        Effect.gen(function*() {
          found = yield* left(world)
          if (waits) yield* found.sends
        }))
      yield* found!.sends
      expect(yield* found!.ended).toBe('interrupted')
    })))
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

  test('fires each timer due by the time of its own, and is told whether its own fired', () =>
    together((world) =>
      Effect.gen(function*() {
        const bell = belled()
        const first = yield* world.create(bell, 'a')
        const second = yield* world.create(bell, 'b')
        const [one, other] = [yield* first.pending('bell'), yield* second.pending('bell')]
        expect(yield* first.fire(one)).toBe('Delivered')
        expect([yield* first.projection, yield* second.projection]).toEqual([5, 5])
        expect(yield* second.fire(other)).toBe('Dropped')
      })
    ))

  // The timer was due before the scenario began, as one armed in the past is.
  test('of a timer already late moves time back for nothing after it', () => {
    const late = declare({
      state: Schema.Struct({ rung: Schema.Array(Schema.Int) }),
      flags: Schema.Null,
      inbound: Schema.Literal('Note'),
      internal: Schema.Literal('Rang'),
      projection: Schema.Array(Schema.Int),
    })({
      name: 'Late',
      keys: ['bell'],
      init: () => ({ rung: [] }),
      update: (_, { at }) => ({ rung }) => ({ rung: [...rung, DateTime.toEpochMillis(at)] }),
      work: ({ rung }) => (rung.length === 0 ? { bell: timer(DateTime.subtract(start, { hours: 1 }), 'Rang' as const) } : {}),
      project: ({ rung }) => rung,
    })
    const now = DateTime.toEpochMillis(start)
    return Effect.runPromise(rehearse(late, { at: start }, (one) =>
      Effect.gen(function*() {
        expect(yield* one.fire('bell')).toBe('Delivered')
        yield* one.send('Note')
        expect(yield* one.projection).toEqual([now, now])
      })))
  })

  test('of a timer no longer under way is dropped, and moves no time', () =>
    together((world) =>
      Effect.gen(function*() {
        const early = yield* world.create(belled('Early', [], 2), 'e')
        const bell = yield* early.pending('bell')
        const later = yield* world.create(belled(), 'b')
        yield* early.send({ _tag: 'Hush' })
        expect(yield* early.fire(bell)).toBe('Dropped')
        yield* world.advance({ minutes: 4 })
        expect(yield* later.projection).toBeNull()
        yield* world.advance({ minutes: 1 })
        expect(yield* later.projection).toBe(5)
      })
    ))

  // The mistake: the reminder's step leaves the time as it was.
  test('fails on a timer whose step arms it again at the same time, as advance does', () =>
    together((world) =>
      Effect.gen(function*() {
        const reminding = declare({
          state: Schema.Struct({ at: Schema.DateTimeUtcFromMillis, reminded: Schema.Int }),
          flags: Schema.Null,
          inbound: Schema.TaggedStruct('Touch', {}),
          internal: Schema.TaggedStruct('Due', {}),
          projection: Schema.Int,
        })({
          name: 'Reminder',
          keys: ['reminder'],
          init: (_, { at }) => ({ at: DateTime.add(at, { milliseconds: 20 }), reminded: 0 }),
          update: (message) => (state) => (message._tag === 'Touch' ? state : { ...state, reminded: state.reminded + 1 }),
          work: ({ at }) => ({ reminder: timer(at, { _tag: 'Due' } as const) }),
          project: ({ reminded }) => reminded,
        })
        const one = yield* world.create(reminding, 'r')
        expect(failure(yield* Effect.exit(one.fire('reminder')))).toContain('time would never pass')
      })
    ), 30_000)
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

  // Each entity has a second timer due once the page is read, and the page after a full one is empty.
  test('fires every timer due of the entities of a page that is full', () =>
    together((world) =>
      Effect.gen(function*() {
        const twice = declare({
          state: Schema.Struct({ rang: Schema.Array(Schema.Number) }),
          flags: Schema.Null,
          inbound: Schema.TaggedStruct('Touch', {}),
          internal: Schema.TaggedStruct('Rang', {}),
          projection: Schema.Array(Schema.Number),
        })({
          name: 'Twice',
          keys: ['bell'],
          init: () => ({ rang: [] }),
          update: (message, { at }) => ({ rang }) => ({
            rang: message._tag === 'Touch' ? rang : [...rang, DateTime.toEpochMillis(at)],
          }),
          work: ({ rang }) => (rang.length < 2 ? { bell: timer(DateTime.makeUnsafe(5), { _tag: 'Rang' } as const) } : {}),
          project: ({ rang }) => rang,
        })
        const bells = yield* Effect.forEach(Array.from({ length: batch }, (_, at) => `b${at}`), (id) => world.create(twice, id))
        yield* world.advance(10)
        const rang = yield* Effect.forEach(bells, (one) => one.projection)
        expect(rang.filter((times) => String(times) !== '5,5')).toEqual([])
      })
    ), 20_000)

  // The run waited for the timer, and the time for the run: each lap of the rounds met a step of it, and read them again.
  test('passes beside a run that sends without a pause until a timer answers it', () =>
    together((world) =>
      Effect.gen(function*() {
        const door = declare({
          state: Schema.Struct({ open: Schema.Boolean }),
          flags: Schema.Null,
          inbound: Schema.TaggedStruct('Enter', {}),
          internal: Schema.TaggedStruct('Opens', {}),
          projection: Schema.Boolean,
        })({
          name: 'Door',
          keys: ['opens'],
          init: () => ({ open: false }),
          update: (message) => ({ open }) => (message._tag === 'Opens' ? { open: true } : open ? { open } : reject),
          work: ({ open }) => (open ? {} : { opens: timer(DateTime.makeUnsafe(5), { _tag: 'Opens' } as const) }),
          project: ({ open }) => open,
        })
        const Door = reference<typeof door>('Door')
        yield* world.create(door, 'd')
        let asks = 0
        const entering: Effect.Effect<string, never, Entities> = Effect.suspend(() =>
          Effect.flatMap(send(Door, 'd', { _tag: 'Enter' }, `ask-${asks++}`), ({ _tag }) =>
            _tag === 'Accepted' || asks === 2_000 ? Effect.succeed(_tag) : entering)
        )
        const asking = yield* world.create(asker(() => entering), 'a')
        const running = yield* Effect.forkChild(asking.run('ask'))
        yield* Effect.yieldNow
        yield* world.advance(10)
        yield* Fiber.join(running)
        expect(yield* asking.projection).toBe('Accepted')
      })
    ), 20_000)
})

describe('a reading of the work under way', () => {
  // The step of the run has committed, and its process has not acted on it yet. The storage held the work, and the process
  // no run of it. The step acts after 20 ms, so that a reading that waits for it ends too.
  test('finds the work that the step of a run beside it stores', () =>
    Effect.runPromise(Effect.gen(function*() {
      const goes = Deferred.makeUnsafe<void>()
      const held = Deferred.makeUnsafe<void>()
      let asking = false
      const probe: Watch['probe'] = (point, { id }) =>
        asking && point === 'AfterCommit' && id === 'b'
          ? Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(goes))
          : Effect.void
      yield* watched(start, { probe }, (world) =>
        Effect.gen(function*() {
          const one = yield* world.create(box, 'b')
          const starting = Effect.as(send(Box, 'b', { _tag: 'Start' }, 'start'), 'started')
          const asks = yield* world.create(asker(() => starting), 'a')
          asking = true
          const running = yield* Effect.forkChild(asks.run('ask'))
          yield* Deferred.await(held)
          const reading = yield* Effect.forkChild(one.pending('do'))
          yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 20)))
          yield* Deferred.succeed(goes, undefined)
          yield* Fiber.join(running)
          expect(yield* Fiber.join(reading)).toMatchObject({ incarnation: 1, work: { _tag: 'Do' } })
        }))
    })))

  test('finds the operation of the run that reads it', () =>
    together((world) =>
      Effect.gen(function*() {
        let read: Effect.Effect<string> = Effect.succeed('unread')
        const asking = yield* world.create(asker(() => Effect.suspend(() => read)), 'a')
        read = Effect.map(asking.pending('ask'), ({ work }) => '_tag' in work ? work._tag : 'a timer')
        expect(yield* asking.run('ask')).toBe('Delivered')
        expect(yield* asking.projection).toBe('Ask')
      })
    ))
})

describe('a suspended entity', () => {
  // The activation succeeds, so the resumption is no `StillSuspended`, and the message then suspends the entity again.
  test('fails its resumption where the message it died on suspends it again, by the member and by the handle', () =>
    together((world) =>
      Effect.gen(function*() {
        const broken = (reason: string) => ({ ...box, update: () => () => defect(reason) }) as typeof box
        const one = yield* world.create(box, 'b')
        const boxes = yield* world.handle(box, { keep: 'forever' })
        yield* one.send({ _tag: 'Start' })
        yield* world.deploy(broken('the first bug'))
        yield* Effect.exit(one.run('do'))
        for (const [reason, resume] of [['the fix has a bug', one.resume], ['so has the next', boxes.resume('b')]] as const) {
          yield* world.deploy(broken(reason))
          expect(failure(yield* Effect.exit(resume))).toBeInstanceOf(EntitySuspended)
          expect((yield* one.suspension)?.cause).toContain(reason)
        }
      })
    ))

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
        expect(yield* receiver.sendFrom(put, from)).toEqual({ _tag: 'Accepted' })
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
        expect([yield* sending, yield* sending]).toEqual([{ _tag: 'Accepted' }, { _tag: 'Accepted' }])
        expect((yield* boxes.read('b'))?.projection).toBe(1)
      })
    ))

  // A `sendFrom` stands for a run that no entity holds, whose incarnation is below 1.
  test('keeps no wait of a sendFrom past a sweep', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(box, 'b')
        const boxes = yield* world.handle(box, { keep: 'forever' })
        yield* world.deploy(boxed(true))
        yield* Effect.exit(one.sendFrom(put, { name: 'Elsewhere', id: 'e' }))
        expect([yield* boxes.sweep, yield* boxes.sweep]).toEqual([1, 0])
        expect((yield* boxes.suspended).map(({ id }) => id)).toEqual(['b'])
      })
    ))
})

/** A deed that keeps who asked for it, and that `mallory` may not make. */
const deed = declare({
  state: Schema.Struct({ by: Schema.String }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Touch', {}),
  sender: Schema.String,
  projection: Schema.String,
})({
  name: 'Deed',
  init: (_, { from }) => from._tag === 'Caller' && from.sender === 'mallory' ? reject : { by: JSON.stringify(from) },
  update: () => (state) => state,
  project: ({ by }) => by,
})

describe('a rehearsal tells who asked', () => {
  const ann = JSON.stringify({ _tag: 'Caller', sender: 'ann' })
  const asking = { name: 'Asker', id: 'a' }
  const byAsker = JSON.stringify({ _tag: 'Entity', entity: asking })

  test('the caller of a rehearsal of one entity', () =>
    Effect.runPromise(rehearse(deed, { sender: 'ann', at: start }, (one) =>
      Effect.gen(function*() {
        expect(yield* one.projection).toBe(ann)
      }))))

  test('the caller of a member and of a handle, and null for a program whose sender is null', () =>
    together((world) =>
      Effect.gen(function*() {
        expect(yield* (yield* world.create(deed, 'd', { sender: 'ann' })).projection).toBe(ann)
        const deeds = yield* world.handle(deed, { keep: 'forever' })
        expect(yield* deeds.create('e', { requestId: 'r', sender: 'mallory' })).toMatchObject({ _tag: 'Rejected' })
        yield* deeds.create('e', { requestId: 'r', sender: 'ann' })
        expect((yield* deeds.read('e'))?.projection).toBe(ann)
        const seen: Array<unknown> = []
        const plain = { ...jar, init: (holds: number, { from }: Meta<null>) => (seen.push(from), { holds }) }
        yield* world.create(plain, 'j', { flags: 1 })
        expect(seen).toEqual([{ _tag: 'Caller', sender: null }])
      })))

  test('and a message tells update who sent it, a caller or the entity that sendFrom names', () => {
    const seen: Array<unknown> = []
    const heard = { ...deed, update: (_: unknown, { from }: Meta<string>) => (state: { readonly by: string }) => (seen.push(from), state) }
    return together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(heard, 'd', { sender: 'ann' })
        yield* one.send({ _tag: 'Touch' }, { sender: 'bob' })
        yield* one.sendFrom({ _tag: 'Touch' }, asking)
        expect(seen).toEqual([{ _tag: 'Caller', sender: 'bob' }, { _tag: 'Entity', entity: asking }])
      }))
  })

  // The test stands for the other entity, whose own run is another request.
  test('the entity whose runner creates, and the one that createFrom names', () =>
    together((world) =>
      Effect.gen(function*() {
        const answers: Array<string> = []
        const making = asker(() =>
          Effect.gen(function*() {
            for (const id of ['named', 'run']) answers.push((yield* create(deed, id, 'make'))._tag)
            return 'made'
          })
        )
        expect(yield* (yield* world.createFrom(deed, 'named', asking)).projection).toBe(byAsker)
        // Each `createFrom` is a run of its own, so a second one is no retry of the first.
        const twice = yield* Effect.exit(world.createFrom(deed, 'named', asking))
        expect(failure(twice)).toBe("Deed 'named' exists in the world already")
        yield* (yield* world.create(making, 'a')).run('ask')
        expect(answers).toEqual(['AlreadyExists', 'Created'])
        const deeds = yield* world.handle(deed, { keep: 'forever' })
        expect((yield* deeds.read('run'))?.projection).toBe(byAsker)
        const again = yield* Effect.exit(world.createFrom(deed, 'run', asking))
        expect(failure(again)).toBe("Deed 'run' exists in the world already")
        const refused = yield* Effect.exit(world.create(deed, 'm', { sender: 'mallory' }))
        expect(failure(refused)).toBe("the init of Deed rejected the creation of 'm'")
        yield* world.deploy({ ...deed, init: () => reject })
        const other = yield* Effect.exit(world.createFrom(deed, 'n', asking))
        expect(failure(other)).toBe("the world runs another program under the name 'Deed'")
      })))

  test('no member of an entity that another entity’s creation was refused', () =>
    together((world) =>
      Effect.gen(function*() {
        const refused = yield* Effect.exit(world.createFrom({ ...deed, init: () => reject }, 'm', asking))
        expect(failure(refused)).toBe("the init of Deed rejected the creation of 'm'")
      })))
})

/** Asks until it is told yes, and waits a minute after each no. One key holds the asking, and then the wait. */
const persistent = declare({
  state: Schema.Struct({ again: Schema.NullOr(Schema.DateTimeUtcFromMillis), told: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.Never,
  internal: Schema.TaggedUnion({ No: {}, Yes: {}, Due: {} }),
  operation: Schema.TaggedStruct('Ask', {}),
  projection: Schema.Boolean,
})({
  name: 'Persistent',
  keys: ['attempt'],
  init: () => ({ again: null, told: false }),
  update: ({ _tag }, { at }) => () =>
    _tag === 'No' ? { again: DateTime.add(at, { minutes: 1 }), told: false } : { again: null, told: _tag === 'Yes' },
  work: ({ again, told }) =>
    told
      ? noWork
      : { attempt: again === null ? { _tag: 'Ask' } as const : timer(again, { _tag: 'Due' } as const) },
  operations: { Ask: operation(() => Effect.succeed({ _tag: 'Yes' } as const)) },
  project: ({ told }) => told,
})

test('one key holds an operation, then the timer it waits behind, and then the operation again, each in an incarnation of its own', () =>
  together((world) =>
    Effect.gen(function*() {
      const one = yield* world.create(persistent, 'p')
      const asked = yield* one.pending('attempt')
      yield* one.answer('attempt', { _tag: 'No' })
      const waits = yield* one.pending('attempt')
      expect(waits.work).toEqual(timer(DateTime.makeUnsafe(minute), { _tag: 'Due' }))
      expect(yield* one.fire('attempt')).toBe('Delivered')
      const again = yield* one.pending('attempt')
      expect(again.work).toEqual(asked.work)
      expect([asked, waits, again].map(({ incarnation }) => incarnation)).toEqual([1, 2, 3])
      expect(again.idempotencyKey).not.toBe(asked.idempotencyKey)
      // An answer to the first attempt is none to the second.
      expect(yield* one.answer(asked, { _tag: 'Yes' })).toBe('Dropped')
      expect(yield* one.run('attempt')).toBe('Delivered')
      expect(yield* one.projection).toBe(true)
    })))

describe('the member of an entity that exists', () => {
  /** An entity that asks once, and keeps the answer the test or its runner gives. */
  const asks = asker(() => Effect.succeed('answered'))

  test('runs, answers and reads what a handle, a transaction or a runner created', () =>
    together((world) =>
      Effect.gen(function*() {
        const handle = yield* world.handle(asks, { keep: 'forever' })
        yield* handle.create('by-handle', { requestId: 'r-1' })
        yield* world.transaction(handle.create('joined', { requestId: 'r-2' }))
        const byHandle = yield* world.member(asks, 'by-handle')
        expect(yield* byHandle.run('ask')).toBe('Delivered')
        expect((yield* handle.read('by-handle'))?.projection).toBe('answered')
        const joined = yield* world.member(asks, 'joined')
        expect(yield* joined.answer('ask', { _tag: 'Told', what: 'by the test' })).toBe('Delivered')
        expect(yield* joined.projection).toBe('by the test')

        const making = { ...asker(() => Effect.as(create(box, 'made', 'make'), 'made')), name: 'Maker' }
        yield* world.deploy(box)
        yield* (yield* world.create(making, 'm')).run('ask')
        expect(yield* (yield* world.member(box, 'made')).send(put)).toEqual({ _tag: 'Accepted' })
      })))

  test('fails where none is stored, where the world runs another version, and within a transaction', () =>
    together((world) =>
      Effect.gen(function*() {
        const none = yield* Effect.exit(world.member(box, 'b'))
        expect(failure(none)).toBe("Box 'b' is not stored")
        const empty = yield* Effect.exit(world.member(box, ''))
        expect(failure(empty)).toMatchObject({ reason: 'the id is empty, and an id is not' })
        yield* world.create(box, 'b')
        const within = yield* Effect.exit(world.transaction(world.member(box, 'b')))
        expect(failure(within)).toMatchObject({ reason: 'the call runs within a transaction of the client of the runtime' })
        yield* world.deploy(boxed(true))
        const older = yield* Effect.exit(world.member(box, 'b'))
        expect(failure(older)).toBe("the world runs another program under the name 'Box'")
      })))

  // The same member acts on the entity once a migration that reads its state is deployed.
  test('is given of an entity whose state no migration reads', () =>
    together((world) =>
      Effect.gen(function*() {
        yield* world.create(belled(), 'b')
        const unread = belled('Bell', [{ state: () => defect('the migration breaks') }])
        yield* world.deploy(unread)
        const one = yield* world.member(unread, 'b')
        expect(Exit.isFailure(yield* Effect.exit(one.state))).toBe(true)
        yield* world.deploy(belled('Bell', [{}]))
        yield* one.fire('bell')
        expect(yield* one.projection).toBe(5)
      })))

  test('is given of an entity whose projection the program no longer reads', () =>
    together((world) =>
      Effect.gen(function*() {
        yield* world.create(jar, 'j', { flags: 1 })
        const named = declare({
          state: Schema.Struct({ holds: Schema.Int }),
          flags: Schema.Int,
          inbound: Schema.TaggedStruct('Touch', {}),
          projection: Schema.String,
        })({ name: 'Jar', init: (holds) => ({ holds }), update: () => (state) => state, project: ({ holds }) => `${holds}` })
        yield* world.deploy(named)
        const one = yield* world.member(named, 'j')
        expect(Exit.isFailure(yield* Effect.exit(one.projection))).toBe(true)
        expect(yield* one.state).toEqual({ holds: 1 })
      })))
})

// A trigger of the application's own on a table that it reads fails a step so, and the runtime then takes the step again.
describe('a step that the database fails, and that no call of the test asked for', () => {
  const fail = (sql: SqlClient.SqlClient) =>
    sql`CREATE TRIGGER fails BEFORE UPDATE ON effecttea_entities BEGIN SELECT RAISE(ABORT, 'the disk is gone'); END`
  const mend = (sql: SqlClient.SqlClient) => sql`DROP TRIGGER fails`
  const isTold = (exit: Exit.Exit<unknown, unknown>) => SqlError.isSqlError(failure(exit))
  const alarm = { _tag: 'AlarmSet', at: DateTime.makeUnsafe(10) } as const

  /** The acts that may follow one whose step the database failed, each of which passes no time. */
  const following = (world: World, one: Member<TypesOf<typeof desk>>) => ({
    advance: world.advance(0),
    send: one.send({ _tag: 'Added' }),
    transaction: world.transaction(Effect.void) as Effect.Effect<unknown>,
    restart: world.restart,
    deploy: world.deploy(desk),
  })

  /** Holds two timers due at the time of `alarm`, and lists the times of the steps that they fired in. */
  const twice = declare({
    state: Schema.Array(Schema.Number),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Touch', {}),
    internal: Schema.Null,
    projection: Schema.Int,
  })({
    name: 'Twice',
    keys: ['one', 'other'],
    init: () => [],
    update: (message, { at }) => (state) => message === null ? [...state, DateTime.toEpochMillis(at)] : state,
    work: ({ length }) => ({
      ...(length < 1 ? { one: timer(alarm.at, null) } : {}),
      ...(length < 2 ? { other: timer(alarm.at, null) } : {}),
    }),
    project: ({ length }) => length,
  })

  // Bug 249.
  for (const act of ['advance', 'fire', 'restart', 'transaction'] as const) {
    test(`is told by the ${act} that it is a part of`, () =>
      together((world) =>
        Effect.gen(function*() {
          const one = yield* world.create(desk, 'd')
          const desks = yield* world.handle(desk, { keep: 'forever' })
          yield* one.send(alarm)
          yield* one.send({ _tag: 'MailRequested' })
          // The call within the transaction draws no incarnation, and the step after it does.
          yield* act === 'transaction'
            ? world.sql`CREATE TRIGGER fails BEFORE UPDATE ON effecttea_entities WHEN NEW.incarnations > OLD.incarnations
                BEGIN SELECT RAISE(ABORT, 'the disk is gone'); END`
            : fail(world.sql)
          const exit = yield* Effect.exit<unknown, unknown, never>(
            act === 'advance'
              ? world.advance(20)
              : act === 'fire'
              ? one.fire('alarm')
              : act === 'restart'
              ? world.restart
              : world.transaction(desks.send('d', { _tag: 'ChargeRequested' }, { requestId: 'r' })),
          )
          yield* mend(world.sql)
          expect(isTold(exit)).toBe(true)
        })
      ))
  }

  // Bug 249. The runtime fires the timer a retry later. A rehearsal passed it, and fired it at the advance after the next.
  for (const act of ['advance', 'fire'] as const) {
    test(`leaves its timer to the next ${act}, which tells that it fired`, () =>
      together((world) =>
        Effect.gen(function*() {
          const one = yield* world.create(desk, 'd')
          yield* one.send(alarm)
          const acting = Effect.suspend((): Effect.Effect<unknown> => act === 'advance' ? world.advance(5) : one.fire('alarm'))
          yield* world.advance(5)
          yield* fail(world.sql)
          const first = yield* Effect.exit(acting)
          yield* mend(world.sql)
          expect(isTold(first)).toBe(true)
          expect(yield* acting).toBe(act === 'advance' ? undefined : 'Delivered')
          expect((yield* one.state).rang).toBe(1)
        })
      ))
  }

  // The time would pass the timer that failed, so the act stops at it, and a timer due later is left too.
  test('ends the act that moves the time at the time of its timer', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(desk, 'd')
        const later = yield* world.create(desk, 'e')
        yield* one.send(alarm)
        yield* later.send({ _tag: 'AlarmSet', at: DateTime.makeUnsafe(15) })
        yield* world.sql`CREATE TRIGGER fails BEFORE UPDATE ON effecttea_entities WHEN NEW.id = 'd'
          BEGIN SELECT RAISE(ABORT, 'the disk is gone'); END`
        expect(isTold(yield* Effect.exit(world.advance(20)))).toBe(true)
        expect((yield* later.state).rang).toBe(0)
        yield* mend(world.sql)
        // The time stands at 10, where the alarm of the first is due.
        yield* world.advance(4)
        expect([(yield* one.state).rang, (yield* later.state).rang]).toEqual([1, 0])
        yield* world.advance(1)
        expect((yield* later.state).rang).toBe(1)
      })
    ))

  // No time passes for the step that is owed, so an act that only reads finds the entity as the restart left it.
  for (const act of ['advance', 'send', 'transaction', 'restart', 'deploy'] as const) {
    test(`is taken by the next ${act}, and by no act that reads`, () =>
      together((world) =>
        Effect.gen(function*() {
          const one = yield* world.create(desk, 'd')
          yield* one.send({ _tag: 'MailRequested' })
          yield* fail(world.sql)
          expect(isTold(yield* Effect.exit(world.restart))).toBe(true)
          yield* mend(world.sql)
          // The process holds no run of the mail yet, whose `unknown` the step that failed was to deliver.
          for (let times = 0; times < 2; times++) {
            expect((yield* one.state).mail).toBe('Sending')
            expect(yield* one.underWay('mail')).toBeNull()
          }
          yield* following(world, one)[act]
          expect((yield* one.state).mail).toBe('Unsure')
        })
      ))
  }

  // A process that begins anew owes the steps of the operations alone. It fires no timer by itself, as no rehearsal does.
  for (const act of ['advance', 'send', 'transaction', 'restart', 'deploy'] as const) {
    const leaves = act === 'restart' || act === 'deploy'
    test(`is ${leaves ? 'left to the act after' : 'taken by'} the next ${act}, where it was to fire a timer`, () =>
      together((world) =>
        Effect.gen(function*() {
          const one = yield* world.create(desk, 'd')
          yield* one.send(alarm)
          yield* fail(world.sql)
          expect(isTold(yield* Effect.exit(world.advance(10)))).toBe(true)
          yield* mend(world.sql)
          yield* following(world, one)[act]
          expect((yield* one.state).rang).toBe(leaves ? 0 : 1)
          yield* world.advance(0)
          expect((yield* one.state).rang).toBe(1)
        })
      ))
  }

  // The acts of a runner fail its run, and what one of them met is told at its end. So the next one starts afresh.
  test('ends no later act of the same runner', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(desk, 'd')
        yield* one.send(alarm)
        yield* one.send({ _tag: 'ChargeRequested' })
        const rang: Array<number> = []
        const act = () =>
          Effect.gen(function*() {
            yield* fail(world.sql)
            yield* world.advance(10)
            yield* mend(world.sql)
            yield* world.advance(0)
            yield* one.send({ _tag: 'AlarmSet', at: DateTime.makeUnsafe(15) })
            yield* world.advance(5)
            rang.push((yield* one.state).rang)
          }).pipe(Effect.orDie)
        expect(isTold(yield* Effect.exit(Effect.provideService(one.run('charge'), Acting, { act })))).toBe(true)
        expect(rang).toEqual([2])
      })
    ))

  // A page holds `batch` entities. The act stops past the first page, where no timer fired: most of its entities are passed
  // over, since the program does not read them, and the database fails the steps of the rest.
  test('has the next act fire every timer of its entity at its time, where the act stopped between two pages', () =>
    together((world) =>
      Effect.gen(function*() {
        for (let at = 0; at < batch - 1; at++) yield* world.create(twice, `a-${at}`)
        const last = yield* world.create(twice, 'b')
        yield* world.sql`UPDATE effecttea_entities SET state = '{}' WHERE id <> 'b'`
        yield* fail(world.sql)
        yield* Effect.exit(world.advance(20))
        yield* mend(world.sql)
        yield* world.advance(20)
        expect(yield* last.state).toEqual([10, 10])
      })
    ))

  // Bug 258. The entities fill the first page, and the act that failed left the rounds past it.
  for (const act of ['transaction', 'send'] as const) {
    test(`leaves the other timer of its entity due at its time, where a ${act} took it between two acts`, () =>
      together((world) =>
        Effect.gen(function*() {
          const all: Array<Member<TypesOf<typeof twice>>> = []
          for (let at = 0; at < batch; at++) all.push(yield* world.create(twice, `a-${at}`))
          yield* fail(world.sql)
          yield* Effect.exit(world.advance(10))
          yield* mend(world.sql)
          yield* act === 'transaction'
            ? world.transaction(Effect.void) as Effect.Effect<unknown>
            : Effect.forEach(all, (one) => one.send({ _tag: 'Touch' }), { discard: true })
          yield* world.advance(20)
          expect(yield* all[0]!.state).toEqual([10, 10])
        })
      ))
  }

  // The deploy fails, so each entity that holds a mail is owed the step that tells its `unknown`. The act takes a share of
  // these steps, reads a page, and takes the last one. Its entity comes before the page, where no timer fires, as the new
  // version moved each. The timer that the step arms is due at once. The entities whose timer moved fill two pages, so that
  // another round follows the one that takes the last step.
  test('has a timer that it arms fire at its time, where the rounds have read past the page of its entity', () =>
    together((world) =>
      Effect.gen(function*() {
        const watch = (due: number) =>
          declare({
            state: Schema.Struct({ kind: Schema.Literals(['moved', 'quiet', 'asks']), told: Schema.Boolean, rang: Schema.Array(Schema.Number) }),
            flags: Schema.Literals(['moved', 'quiet', 'asks']),
            inbound: Schema.TaggedStruct('Touch', {}),
            internal: Schema.TaggedUnion({ Rang: {}, Mailed: {} }),
            operation: Schema.TaggedStruct('Mail', {}),
            projection: Schema.Boolean,
          })({
            name: 'Watch',
            keys: ['bell', 'mail'],
            init: (kind) => ({ kind, told: false, rang: [] }),
            update: (message, { at }) => (state) =>
              message._tag === 'Rang'
                ? { ...state, rang: [...state.rang, DateTime.toEpochMillis(at)] }
                : message._tag === 'Mailed' ? { ...state, told: true } : state,
            work: ({ kind, told, rang }) => {
              const bell = (at: number) => rang.length > 0 ? {} : { bell: timer(DateTime.makeUnsafe(at), { _tag: 'Rang' } as const) }
              return kind === 'moved' ? bell(due) : !told ? { mail: { _tag: 'Mail' } as const } : kind === 'asks' ? bell(0) : {}
            },
            operations: {
              Mail: operation.atMostOnce(() => Effect.succeed({ _tag: 'Mailed' } as const), () => ({ _tag: 'Mailed' }) as const),
            },
            project: ({ told }) => told,
          })
        const before = watch(0)
        for (let at = 10; at < 26; at++) yield* world.create(before, `a${at}`, { flags: 'quiet' })
        const last = yield* world.create(before, 'a26', { flags: 'asks' })
        for (let at = 0; at <= 2 * batch; at++) yield* world.create(before, `b${at}`, { flags: 'moved' })
        yield* fail(world.sql)
        expect(isTold(yield* Effect.exit(world.deploy(watch(40))))).toBe(true)
        yield* mend(world.sql)
        yield* world.advance(20)
        expect((yield* last.state).rang).toEqual([0])
      })
    ), 20_000)

  // The step is the test's own, so nothing owes it. Time alone does not deliver the end, and another step of the entity does.
  test('is asked for again by the test, where the test asked for it', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(desk, 'd')
        yield* world.advance(0)
        yield* one.send({ _tag: 'MailRequested' })
        yield* fail(world.sql)
        expect(isTold(yield* Effect.exit(one.answer('mail', { _tag: 'Mailed' })))).toBe(true)
        yield* mend(world.sql)
        yield* world.advance(0)
        expect((yield* one.state).mail).toBe('Sending')
        expect(yield* one.answer('mail', { _tag: 'Mailed' })).toBe('Delivered')
        expect((yield* one.state).mail).toBe('Sent')
      })
    ))

  // Bug 259. The process keeps the end of a run whose step failed, and any step of its entity takes that end along. The
  // receiver then forgets the reply that it kept for the run, and would apply what a runner called again sends.
  test('is taken again by a run of its operation, which calls no runner twice', () =>
    together((world) =>
      Effect.gen(function*() {
        const receiver = yield* world.create(boxed(), 'b')
        const one = yield* world.create(desk, 'd')
        yield* one.send({ _tag: 'ChargeRequested' })
        let calls = 0
        const act = () =>
          Effect.asVoid(Effect.andThen(
            Effect.suspend(() => ++calls === 1 ? Effect.void : Effect.asVoid(one.send({ _tag: 'Added' }))),
            send(Box, 'b', put, 'put'),
          )) as Effect.Effect<void>
        const run = Effect.provideService(one.run('charge'), Acting, { act })
        // It fails the step of the end alone, which drops the key of the operation.
        yield* world.sql`CREATE TRIGGER fails BEFORE DELETE ON effecttea_entity_keys
          BEGIN SELECT RAISE(ABORT, 'the disk is gone'); END`
        expect(isTold(yield* Effect.exit(run))).toBe(true)
        yield* mend(world.sql)
        const told = yield* run
        expect([calls, yield* receiver.projection, told]).toEqual([1, 1, 'Delivered'])
      })
    ))

  // An end is an end, whoever gave it: the operation has ended with the message of the answer.
  test('is taken by a run of its operation, which calls no runner, where an answer had ended it', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(desk, 'd')
        yield* one.send({ _tag: 'ChargeRequested' })
        yield* fail(world.sql)
        expect(isTold(yield* Effect.exit(one.answer('charge', { _tag: 'Charged' })))).toBe(true)
        yield* mend(world.sql)
        const calls: Array<string> = []
        const act = (what: string) => Effect.sync(() => void calls.push(what))
        expect(yield* Effect.provideService(one.run('charge'), Acting, { act })).toBe('Delivered')
        expect([(yield* one.state).charge, calls]).toEqual(['Charged', []])
      })
    ))

  // The entity then suspends, as it would have at the first run. The runner is called again once it is resumed.
  test('is taken again by a run of its operation, where its runner died', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(desk, 'd')
        yield* one.send({ _tag: 'ChargeRequested' })
        let calls = 0
        const act = () => Effect.suspend(() => ++calls === 1 ? Effect.die(new Error('the card reader is off')) : Effect.void)
        const run = Effect.provideService(one.run('charge'), Acting, { act })
        yield* fail(world.sql)
        expect(isTold(yield* Effect.exit(run))).toBe(true)
        yield* mend(world.sql)
        expect(failure(yield* Effect.exit(run))).toBeInstanceOf(EntitySuspended)
        expect(calls).toBe(1)
        yield* one.resume
        expect([yield* run, (yield* one.state).charge, calls]).toEqual(['Delivered', 'Charged', 2])
      })
    ))

  // As on the runtime, where any step of the entity takes the ends that the process keeps. Nothing is left to run.
  test('is taken along by a step of its entity, and a run of its operation then finds none under way', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(desk, 'd')
        yield* one.send({ _tag: 'ChargeRequested' })
        const calls: Array<string> = []
        const act = (what: string) => Effect.sync(() => void calls.push(what))
        const run = Effect.provideService(one.run('charge'), Acting, { act })
        yield* fail(world.sql)
        expect(isTold(yield* Effect.exit(run))).toBe(true)
        yield* mend(world.sql)
        yield* one.send({ _tag: 'Added' })
        expect((yield* one.state).charge).toBe('Charged')
        expect(failure(yield* Effect.exit(run))).toBe("no work is under way under 'charge'")
        expect(calls.length).toBe(1)
      })
    ))

  // The process dies before the end is stored, so the operation runs again, as after any crash.
  test('is dropped by a run of its operation that crashes, and the next run calls the runner', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(desk, 'd')
        yield* one.send({ _tag: 'ChargeRequested' })
        const calls: Array<string> = []
        const act = (what: string) => Effect.sync(() => void calls.push(what))
        yield* fail(world.sql)
        expect(isTold(yield* Effect.exit(Effect.provideService(one.run('charge'), Acting, { act })))).toBe(true)
        yield* mend(world.sql)
        yield* Effect.provideService(one.run('charge', { crash: true }), Acting, { act })
        expect([(yield* one.state).charge, calls.length]).toEqual(['Charging', 1])
        expect(yield* Effect.provideService(one.run('charge'), Acting, { act })).toBe('Delivered')
        expect([(yield* one.state).charge, calls.length]).toEqual(['Charged', 2])
      })
    ))

  // Bug 250. The fiber waits on, and the run that left it has ended, so the next act is the one to tell it.
  test('is told by the next act, where a fiber that a runner left sent', () =>
    together((world) =>
      Effect.gen(function*() {
        yield* world.create(boxed(), 'b')
        const one = yield* world.create(desk, 'd')
        yield* one.send({ _tag: 'ChargeRequested' })
        const goes = yield* Deferred.make<void>()
        const late = Effect.andThen(Deferred.await(goes), send(Box, 'b', put, 'late')) as Effect.Effect<unknown>
        const act = () => Effect.asVoid(Effect.forkDetach(late))
        expect(yield* Effect.provideService(one.run('charge'), Acting, { act })).toBe('Delivered')
        yield* fail(world.sql)
        yield* Deferred.succeed(goes, undefined)
        yield* Effect.replicateEffect(Effect.yieldNow, 200, { discard: true })
        yield* mend(world.sql)
        expect(isTold(yield* Effect.exit(one.state))).toBe(true)
      })
    ))

  // Bug 250. Its run hears of no failure from the end of the runner on. That is some 17 yields before the run itself has
  // ended, where a send is some 250 long. So the runner goes on for 200, and the fiber begins its send at each fifth yield.
  test('is told once, by the run or by the next act, at whatever moment a fiber that the runner left sends', async () => {
    const yields = (times: number) => Effect.replicateEffect(Effect.yieldNow, times, { discard: true })
    const tellers = new Set<string>()
    for (let after = 0; after < 250; after += 5) {
      await yielding(1, (world) =>
        Effect.gen(function*() {
          yield* world.create(boxed(), 'b')
          const one = yield* world.create(desk, 'd')
          yield* one.send({ _tag: 'ChargeRequested' })
          yield* world.sql`CREATE TRIGGER fails BEFORE UPDATE ON effecttea_entities WHEN NEW.name = 'Box'
            BEGIN SELECT RAISE(ABORT, 'the disk is gone'); END`
          const late = Effect.andThen(yields(after), send(Box, 'b', put, 'late')) as Effect.Effect<unknown>
          const act = () => Effect.andThen(Effect.forkDetach(late), yields(200))
          const ran = yield* Effect.exit(Effect.provideService(one.run('charge'), Acting, { act }))
          yield* yields(1_000)
          const next = yield* Effect.exit(one.state)
          const told = [ran, next].map((exit: Exit.Exit<unknown>) => Exit.isFailure(exit) ? exit.cause.reasons.length : 0)
          expect([after, ...told.sort()]).toEqual([after, 0, 1])
          tellers.add(isTold(ran) ? 'the run' : 'the next act')
        }))
    }
    expect([...tellers].sort()).toEqual(['the next act', 'the run'])
  }, 60_000)
})
