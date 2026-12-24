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
import { Statement } from 'effect/sql'
import {
  create,
  defect,
  type Entities,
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
import { accepted, EntitySuspended, type Member, rehearse, Unanswered, type Watch, watched, type World } from './rehearse.ts'
import { failure, start, together } from './rehearse.test_shared.ts'
import { batch } from './storage.ts'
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

/** An alarm that a message sets for 5 ms after it. It keeps the time it was set at, and the time it rang at. */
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
const setting = Effect.map(send(reference<typeof alarm>('Alarm'), 'b', { _tag: 'Set' }, 'set'), ({ _tag }): string => _tag)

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
          const mine = yield* Effect.exit(world.create(jar, 'j', 1))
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

  // Were the older process halted once the next had taken its place, the gate would refuse a late send of the run, and the
  // reading would fail with `Unavailable`.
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

  // The step of the run falls at each point of the restart. One that has passed its check of the older process may reach
  // the database once the next process has read what to restart, and only the gate then refuses it. Its operation would
  // be under way nowhere.
  test('leaves under way an operation that a run stores beside it, wherever a fiber yields', async () => {
    const lost: Array<number> = []
    for (let after = 0; after < 1_100; after += 5) {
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

  // The step of the run has committed as the process dies, and the process has not acted on it. The operation it stored
  // is the next process's, which starts it at the restart.
  test('is told once of an operation that a run stored as its process died', () => {
    const started: Array<string> = []
    const reached = Deferred.makeUnsafe<void>()
    const go = Deferred.makeUnsafe<void>()
    let armed = false
    const watch = {
      started: ({ id }: { readonly id: string }) => void started.push(id),
      probe: (point: string) =>
        Effect.suspend(() => {
          if (point !== 'AfterCommit' || !armed) return Effect.void
          armed = false
          return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(go))
        }),
    }
    return Effect.runPromise(watched(DateTime.makeUnsafe(0), watch, (world) =>
      Effect.gen(function*() {
        const working = yield* world.create(box, 'b')
        const asking = yield* world.create(asker(() => Effect.as(send(Box, 'b', { _tag: 'Start' }, 'start'), 'started')), 'a')
        armed = true
        const running = yield* Effect.forkChild(asking.run('ask'))
        yield* Deferred.await(reached)
        yield* world.restart
        yield* Deferred.succeed(go, undefined)
        yield* Fiber.await(running)
        expect(started.filter((id) => id === 'b')).toEqual(['b'])
        expect((yield* working.underWay('do'))?.incarnation).toBe(1)
      })))
  })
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
          init: (_, at) => ({ at: DateTime.add(at, { milliseconds: 20 }), reminded: 0 }),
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

  // A new version drops the timer of each entity, so a full page fires nothing. The run sets the first entity in the last
  // step of the page, at a time already reached, and the page after it reads past that entity.
  test('fires a timer that a run arms in an entity whose page is read, though the page fires nothing', () =>
    Effect.runPromise(Effect.gen(function*() {
      const goes = Deferred.makeUnsafe<void>()
      const sent = Deferred.makeUnsafe<void>()
      const last = `b${String(batch - 1).padStart(3, '0')}`
      let advancing = false
      const probe: Watch['probe'] = (point, { id }) =>
        advancing && point === 'AfterCommit' && id === last
          ? Effect.andThen(Deferred.succeed(goes, undefined), Deferred.await(sent))
          : Effect.void
      /** Rings at `due`, or at the time it is set at. */
      const ringing = (due: number | null) =>
        declare({
          state: Schema.Struct({ set: Schema.NullOr(Schema.Number), rang: Schema.NullOr(Schema.Number) }),
          flags: Schema.Null,
          inbound: Schema.TaggedStruct('Set', {}),
          internal: Schema.TaggedStruct('Rang', {}),
          projection: Schema.NullOr(Schema.Number),
        })({
          name: 'Ringing',
          keys: ['bell'],
          init: () => ({ set: null, rang: null }),
          update: (message, { at }) => (state) =>
            message._tag === 'Set' ? { ...state, set: DateTime.toEpochMillis(at) } : { ...state, rang: DateTime.toEpochMillis(at) },
          work: ({ set, rang }) => {
            const at = rang === null ? set ?? due : null
            return at === null ? {} : { bell: timer(DateTime.makeUnsafe(at), { _tag: 'Rang' } as const) }
          },
          project: ({ rang }) => rang,
        })
      const before = ringing(5)
      yield* watched(start, { probe }, (world) =>
        Effect.gen(function*() {
          const first = yield* world.create(before, 'b000')
          for (let at = 1; at < batch; at++) yield* world.create(before, `b${String(at).padStart(3, '0')}`)
          yield* world.deploy(ringing(null))
          const set = Effect.map(send(reference<typeof before>('Ringing'), 'b000', { _tag: 'Set' }, 'set'), ({ _tag }): string => _tag)
          const runner = Effect.andThen(Deferred.await(goes), Effect.tap(set, () => Deferred.succeed(sent, undefined)))
          const running = yield* Effect.forkChild((yield* world.create(asker(() => runner), 'a')).run('ask'))
          yield* Effect.yieldNow
          advancing = true
          yield* world.advance(10)
          yield* Fiber.join(running)
          expect(yield* first.state).toEqual({ set: 5, rang: 5 })
        }))
    })), 20_000)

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

  // The first round reads no timer of the alarms. The round of the askers then takes the step owed to `a`, which holds an
  // operation, and the run sends within that step. The time then moved to 10 past the alarm.
  test('fires at its time a timer that a run arms while the rounds read the timers', () =>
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
          const runner = Effect.andThen(Deferred.await(goes), Effect.tap(setting, () => Deferred.succeed(sent, undefined)))
          const asking = yield* world.create(asker(() => runner), 'a')
          const running = yield* Effect.forkChild(asking.run('ask'))
          yield* Effect.yieldNow
          advancing = true
          yield* world.advance(10)
          yield* Fiber.join(running)
          expect(yield* bell.state).toEqual({ set: start, rang: 5 })
        }))
    })))

  // The run sends as the last round reads the timers of its own program, once the alarms are read. Its step has committed
  // as that round ends, and tells the process of it 20 ms later.
  test('fires at its time a timer whose step is stored, and not acted on yet, as the rounds end', () =>
    Effect.runPromise(Effect.gen(function*() {
      const goes = Deferred.makeUnsafe<void>()
      const stored = Deferred.makeUnsafe<void>()
      const acts = Deferred.makeUnsafe<void>()
      let reading = false
      const probe: Watch['probe'] = (point, { id }) =>
        reading && point === 'AfterCommit' && id === 'b'
          ? Effect.andThen(Deferred.succeed(stored, undefined), Deferred.await(acts))
          : Effect.void
      const holding: Statement.Transformer = (statement) => {
        const [text, bound] = statement.compile()
        if (reading || !text.includes('ORDER BY due LIMIT 1') || !bound.includes('Asker')) return Effect.succeed(statement)
        reading = true
        return Effect.as(Effect.andThen(Deferred.succeed(goes, undefined), Deferred.await(stored)), statement)
      }
      yield* watched(start, { probe }, (world) =>
        Effect.gen(function*() {
          const bell = yield* world.create(alarm, 'b')
          const asking = yield* world.create(asker(() => Effect.andThen(Deferred.await(goes), setting)), 'a')
          // The rounds take the step owed to `a` before, so that no step of theirs is acted on in the last.
          yield* world.advance(0)
          const running = yield* Effect.forkChild(asking.run('ask'))
          yield* Effect.yieldNow
          const advancing = yield* Effect.forkChild(
            Effect.provideService(world.advance(10), Statement.CurrentTransformer, holding),
          )
          yield* Deferred.await(stored)
          yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 20)))
          yield* Deferred.succeed(acts, undefined)
          yield* Fiber.join(advancing)
          yield* Fiber.join(running)
          expect(yield* bell.state).toEqual({ set: start, rang: 5 })
        }))
    })))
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

  // A `sendFrom` stands for a run that no entity holds, whose incarnation is below 1.
  test('keeps no wait of a sendFrom past an expire', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(box, 'b')
        const boxes = yield* world.handle(box, { keep: 'forever' })
        yield* world.deploy(boxed(true))
        yield* Effect.exit(one.sendFrom(put, { name: 'Elsewhere', id: 'e' }))
        expect([yield* boxes.expire, yield* boxes.expire]).toEqual([1, 0])
        expect((yield* boxes.suspended).map(({ id }) => id)).toEqual(['b'])
      })
    ))
})
