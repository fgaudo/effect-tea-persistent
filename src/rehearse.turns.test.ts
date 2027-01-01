/**
 * What a turn of a rehearsal is. An act of the test and a send of a run each take the lock of the world, so neither
 * finds the other half done, each happens whole though the test interrupts it, and what falls in one is told by the act
 * or the run that caused it.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Scheduler from 'effect/Scheduler'
import * as Schema from 'effect/Schema'
import { defect, type Entities, noWork, operation, type Program, program as declare, reference, send, timer } from './program.ts'
import { type Member, rehearse, type Watch, watched, type World } from './rehearse.ts'
import { start, together } from './rehearse.test_shared.ts'
import { scheduled } from './runtime.test_scheduler.ts'
import { batch } from './storage.ts'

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
const Route = reference<typeof route>('Route')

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
const put = { _tag: 'Put' } as const
const putting = Effect.map(send(reference<ReturnType<typeof boxed>>('Box'), 'b', put, 'put'), ({ _tag }): string => _tag)
const broken = "Box 'b' is suspended"

const asker = (runner: Effect.Effect<string, never, Entities>) =>
  declare({
    state: Schema.Struct({ told: Schema.NullOr(Schema.String) }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Look', {}),
    internal: Schema.TaggedStruct('Told', { what: Schema.String }),
    operation: Schema.TaggedStruct('Ask', {}),
    projection: Schema.NullOr(Schema.String),
  })({
    name: 'Asker',
    keys: ['ask'],
    init: () => ({ told: null }),
    update: (message) => (state) => (message._tag === 'Look' ? state : { told: message.what }),
    work: ({ told }) => (told === null ? { ask: { _tag: 'Ask' } as const } : noWork),
    operations: { Ask: operation(() => Effect.map(runner, (what) => ({ _tag: 'Told', what }) as const)) },
    project: ({ told }) => told,
  })

type Asking = ReturnType<typeof asker> extends Program<infer T> ? T : never

/** Rings once at 5, and keeps the time it rang at. */
const alarm = declare({
  state: Schema.Struct({ rang: Schema.NullOr(Schema.Number) }),
  flags: Schema.Null,
  inbound: Schema.Never,
  internal: Schema.TaggedStruct('Rang', {}),
  projection: Schema.NullOr(Schema.Number),
})({
  name: 'Alarm',
  keys: ['bell'],
  init: () => ({ rang: null }),
  update: (_, { at }) => () => ({ rang: DateTime.toEpochMillis(at) }),
  work: ({ rang }) => (rang === null ? { bell: timer(DateTime.makeUnsafe(5), { _tag: 'Rang' } as const) } : noWork),
  project: ({ rang }) => rang,
})

/**
 * A probe that holds the first transaction `on` an entity once it is told to, until the test lets it go. A test that fails
 * before it lets the transaction go times out, since the end of the scenario waits for the turn.
 */
const holding = (on: string, at: 'BeforeCommit' | 'AfterCommit' = 'BeforeCommit') => {
  const reached = Deferred.makeUnsafe<void>()
  const goes = Deferred.makeUnsafe<void>()
  const gate = { holds: false }
  const probe: Watch['probe'] = (point, { id }) => {
    if (!gate.holds || point !== at || id !== on) return Effect.void
    gate.holds = false
    return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(goes))
  }
  return { gate, reached, goes, probe }
}

/** Interrupts `act` as its step on the entity of `gate` is held, and lets the step go. */
const givingUp = ({ gate, reached, goes }: ReturnType<typeof holding>, act: Effect.Effect<unknown, unknown>) =>
  Effect.gen(function*() {
    gate.holds = true
    const fiber = yield* Effect.forkChild(act)
    yield* Deferred.await(reached)
    fiber.interruptUnsafe()
    yield* Deferred.succeed(goes, undefined)
    yield* Fiber.await(fiber)
  })

/** A run of the asker that has suspended the box, and whose runner cleans up until it is let go. */
const cleaning = () => {
  const sent = Deferred.makeUnsafe<void>()
  const ends = Deferred.makeUnsafe<void>()
  const cleans = Effect.andThen(Deferred.succeed(sent, undefined), Deferred.await(ends))
  return { sent, ends, program: asker(Effect.ensuring(putting, cleans)) }
}

describe('a run by a key', () => {
  // Bug 215. The first act holds the lock, and the run and the send wait for it in turn.
  test('runs the work under the key, though another fiber of the test replaces it as the run begins', () => {
    const held = holding('other', 'AfterCommit')
    return Effect.runPromise(watched(start, { probe: held.probe }, (world) =>
      Effect.gen(function*() {
        const one = yield* world.create(route, 'one')
        const other = yield* world.create(route, 'other')
        held.gate.holds = true
        const acts = [other.send({ _tag: 'Set', to: 'two' }), one.run('route'), one.send({ _tag: 'Set', to: 'two' })]
        const running = yield* Effect.forkChild(Effect.all(acts.map(said), { concurrency: 'unbounded' }))
        yield* Deferred.await(held.reached)
        yield* Deferred.succeed(held.goes, undefined)
        const [, ran, sent] = yield* Fiber.join(running)
        expect(sent).toEqual({ _tag: 'Accepted' })
        expect(['Delivered', 'Dropped']).toContain(ran as string)
      })))
  })

  test('runs the work under the key beside a run whose sends replace it, in any order of the fibers', () => {
    const ends = new Set<unknown>()
    for (let seed = 0; seed < 200; seed++) {
      const setting = Effect.forEach([1, 2, 3, 4, 5, 6], (at) => send(Route, 'one', { _tag: 'Set', to: `to-${at}` }, `${at}`))
      const exit = scheduled(() =>
        rehearse.together(start, (world) =>
          Effect.gen(function*() {
            const one = yield* world.create(route, 'one')
            const asking = yield* world.create(asker(Effect.as(setting, 'set')), 'a')
            const running = yield* Effect.forkChild(asking.run('ask'))
            ends.add(yield* said(one.run('route')))
            yield* Fiber.join(running)
          })), seed)
      if (exit === undefined || Exit.isFailure(exit)) ends.add(`seed ${seed}: ${exit ?? 'waits for ever'}`)
    }
    expect([...ends].filter((end) => end !== 'Delivered' && end !== 'Dropped')).toEqual([])
  }, 20_000)
})

describe('an act that the test interrupts', () => {
  test('is done whole, so that the next one finds no timer passed over', () => {
    const held = holding('b000')
    return Effect.runPromise(watched(start, { probe: held.probe }, (world) =>
      Effect.gen(function*() {
        const ids = Array.from({ length: batch }, (_, at) => `b${String(at).padStart(3, '0')}`)
        const bells = yield* Effect.forEach(ids, (id) => world.create(alarm, id))
        yield* givingUp(held, world.advance(5))
        yield* world.advance(5)
        const rang = yield* Effect.forEach(bells, (one) => one.projection)
        expect([...new Set(rang)]).toEqual([5])
      })))
  }, 20_000)

  test('is told by the next act where it suspended an entity, once', () => {
    const held = holding('b')
    return Effect.runPromise(watched(start, { probe: held.probe }, (world) =>
      Effect.gen(function*() {
        const box = yield* world.create(boxed(false), 'b')
        const other = yield* world.create(route, 'r')
        yield* world.deploy(boxed(true))
        yield* givingUp(held, box.sendFrom(put, { name: 'Elsewhere', id: 'e' }))
        expect(yield* said(other.projection)).toContain(broken)
        expect(yield* said(other.projection)).toBeNull()
      })))
  })

  test('is told by the end of the scenario, which waits for it', async () => {
    const held = holding('b')
    const exit = await Effect.runPromiseExit(watched(start, { probe: held.probe }, (world) =>
      Effect.gen(function*() {
        const box = yield* world.create(boxed(false), 'b')
        yield* world.deploy(boxed(true))
        held.gate.holds = true
        const fiber = yield* Effect.forkChild(box.sendFrom(put, { name: 'Elsewhere', id: 'e' }))
        yield* Deferred.await(held.reached)
        fiber.interruptUnsafe()
        yield* Deferred.succeed(held.goes, undefined)
      })))
    expect(String(exit)).toContain(broken)
  })

  test('is told by the end of the scenario after a failure of its own', async () => {
    const held = holding('b')
    const exit = await Effect.runPromiseExit(watched(start, { probe: held.probe }, (world) =>
      Effect.gen(function*() {
        const box = yield* world.create(boxed(false), 'b')
        yield* world.deploy(boxed(true))
        yield* givingUp(held, box.sendFrom(put, { name: 'Elsewhere', id: 'e' }))
        return yield* Effect.die(new Error('the test gave up'))
      })))
    expect(String(exit)).toContain(broken)
    expect(Exit.isFailure(exit) && String(Cause.squash(exit.cause))).toContain('the test gave up')
  })

  test('ends no later advance by the loop it met', () => {
    const again = declare({
      state: Schema.Struct({}),
      flags: Schema.Null,
      inbound: Schema.Never,
      internal: Schema.TaggedStruct('Done', {}),
      operation: Schema.TaggedStruct('Do', {}),
      projection: Schema.Null,
    })({
      name: 'Again',
      keys: ['do'],
      init: () => ({}),
      update: () => (state) => state,
      work: () => ({ do: { _tag: 'Do' } as const }),
      operations: { Do: operation(() => Effect.succeed({ _tag: 'Done' } as const)) },
      project: () => null,
    })
    const held = holding('l')
    return Effect.runPromise(watched(start, { probe: held.probe }, (world) =>
      Effect.gen(function*() {
        const bell = yield* world.create(alarm, 'x')
        const one = yield* world.create(again, 'l')
        yield* givingUp(held, one.answer('do', { _tag: 'Done' }))
        expect(yield* said(world.advance(5))).toContain('came back the same')
        expect(yield* bell.projection).toBe(5)
      })))
  })

  test('is not told by a run under way, whose sends touched no such entity', () => {
    const held = holding('b')
    const go = Deferred.makeUnsafe<void>()
    const setting = Effect.andThen(Deferred.await(go), send(Route, 'r', { _tag: 'Set', to: 'two' }, 'set'))
    return Effect.runPromise(watched(start, { probe: held.probe }, (world) =>
      Effect.gen(function*() {
        const box = yield* world.create(boxed(false), 'b')
        const other = yield* world.create(route, 'r')
        const asking = yield* world.create(asker(Effect.as(setting, 'set')), 'a')
        yield* world.deploy(boxed(true))
        const running = yield* Effect.forkChild(asking.run('ask'))
        yield* calm
        yield* givingUp(held, box.sendFrom(put, { name: 'Elsewhere', id: 'e' }))
        yield* Deferred.succeed(go, undefined)
        expect(yield* Fiber.join(running)).toBe('Delivered')
        expect(yield* said(other.projection)).toContain(broken)
      })))
  })
})

/** A runner that leaves a fiber, which sends to the box once `go` is done, and ends once `ends` is. */
const leaving = () => {
  const go = Deferred.makeUnsafe<void>()
  const ends = Deferred.makeUnsafe<void>()
  const left = Effect.forkDetach(Effect.andThen(Deferred.await(go), putting))
  return { go, ends, program: asker(Effect.as(Effect.andThen(left, Deferred.await(ends)), 'left')) }
}

/**
 * Ends once every fiber that can go on has. It counts turns of the event loop, and one is enough for each fiber here. A
 * time of the host would pass before them on a machine that stalls.
 */
const calm = Effect.promise(async () => {
  for (let turn = 0; turn < 100; turn++) await new Promise<void>((resolve) => setImmediate(resolve))
})

describe('a suspension that a fiber left by a runner caused', () => {
  test('is told by the next act once the run has ended, and by the run while it goes on', () =>
    together((world) =>
      Effect.gen(function*() {
        const { go, ends, program } = leaving()
        yield* world.create(boxed(false), 'b')
        const asking = yield* world.create(program, 'a')
        yield* world.deploy(boxed(true))
        yield* Deferred.succeed(ends, undefined)
        expect(yield* asking.run('ask')).toBe('Delivered')
        yield* Deferred.succeed(go, undefined)
        yield* calm
        expect(yield* said(asking.projection)).toContain(broken)
        expect(yield* said(asking.projection)).toBe('left')
      })
    ))

  // The run ends while an act of another fiber holds the lock, and the send of the fiber waits behind the run's end.
  test('is told by the next act where it waited for its turn as the run ended, or as the test gave the run up', async () => {
    for (const interrupted of [false, true]) {
      const held = holding('o', 'AfterCommit')
      await Effect.runPromise(watched(start, { probe: held.probe }, (world) =>
        Effect.gen(function*() {
          const { go, ends, program } = leaving()
          yield* world.create(boxed(false), 'b')
          const asking = yield* world.create(program, 'a')
          const other = yield* world.create(route, 'o')
          yield* world.deploy(boxed(true))
          const running = yield* Effect.forkChild(said(asking.run('ask')))
          held.gate.holds = true
          const setting = yield* Effect.forkChild(other.send({ _tag: 'Set', to: 'two' }))
          yield* Deferred.await(held.reached)
          yield* Deferred.succeed(ends, undefined)
          yield* calm
          if (interrupted) running.interruptUnsafe()
          yield* Deferred.succeed(go, undefined)
          yield* calm
          yield* Deferred.succeed(held.goes, undefined)
          yield* Fiber.join(setting)
          const ran = yield* Fiber.await(running)
          if (!interrupted) expect(ran).toEqual(Exit.succeed('Delivered'))
          yield* calm
          expect(yield* said(other.projection)).toContain(broken)
        })))
    }
  })
})

describe('a suspension that a send of a run caused', () => {
  // Bug 217. The reading touches neither the box nor the run.
  test('fails the run, and no act that another fiber takes before the run has ended', () =>
    together((world) =>
      Effect.gen(function*() {
        const { sent, ends, program } = cleaning()
        yield* world.create(boxed(false), 'b')
        const asking = yield* world.create(program, 'a')
        const other = yield* world.create(route, 'r')
        yield* world.deploy(boxed(true))
        const running = yield* Effect.forkChild(said(asking.run('ask')))
        yield* Deferred.await(sent)
        expect(yield* said(other.projection)).toBeNull()
        yield* Deferred.succeed(ends, undefined)
        expect(yield* Fiber.join(running)).toContain(broken)
      })
    ))

  test('fails the run, though a resumption leaves the entity suspended meanwhile', () =>
    together((world) =>
      Effect.gen(function*() {
        const { sent, ends, program } = cleaning()
        const box = yield* world.create(boxed(false), 'b')
        const asking = yield* world.create(program, 'a')
        yield* world.deploy(boxed(true))
        const running = yield* Effect.forkChild(said(asking.run('ask')))
        yield* Deferred.await(sent)
        expect(yield* box.resume).toMatchObject({ _tag: 'StillSuspended' })
        yield* Deferred.succeed(ends, undefined)
        expect(yield* Fiber.join(running)).toContain(broken)
      })
    ))

  test('fails the run that a restart cuts, and not the restart', () =>
    together((world) =>
      Effect.gen(function*() {
        const { sent, ends, program } = cleaning()
        yield* world.create(boxed(false), 'b')
        const asking = yield* world.create(program, 'a')
        yield* world.deploy(boxed(true))
        const running = yield* Effect.forkChild(said(asking.run('ask')))
        yield* Deferred.await(sent)
        yield* world.restart
        yield* Deferred.succeed(ends, undefined)
        expect(yield* Fiber.join(running)).toContain(broken)
        expect(yield* said(asking.projection)).toBeNull()
      })
    ))

  test('is told by the next act once the test interrupts the run, or by the end of the scenario', async () => {
    const scenario = (reads: boolean) =>
      Effect.runPromiseExit(rehearse.together(start, (world) =>
        Effect.gen(function*() {
          const { sent, ends, program } = cleaning()
          yield* world.create(boxed(false), 'b')
          const asking = yield* world.create(program, 'a')
          yield* world.deploy(boxed(true))
          const running = yield* Effect.forkChild(asking.run('ask'))
          yield* Deferred.await(sent)
          running.interruptUnsafe()
          yield* Deferred.succeed(ends, undefined)
          yield* Fiber.await(running)
          if (reads) expect(yield* said(asking.projection)).toContain(broken)
        })))
    expect(await scenario(true)).toEqual(Exit.void)
    expect(String(await scenario(false))).toContain(broken)
  })

  test('is told by the end of the scenario where the run is still under way', async () => {
    const exit = await Effect.runPromiseExit(rehearse.together(start, (world) =>
      Effect.gen(function*() {
        const { sent, program } = cleaning()
        yield* world.create(boxed(false), 'b')
        const asking = yield* world.create(program, 'a')
        yield* world.deploy(boxed(true))
        yield* Effect.forkDetach(asking.run('ask'))
        yield* Deferred.await(sent)
      })))
    expect(String(exit)).toContain(broken)
  })
})

/** Counts what it is sent. A broken one dies on each state, a stored one too. */
const counting = (broken: boolean) =>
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

// Bug 229. The box holds no operation, so the new version meets it at the resumption, whose answer no one hears.
test('a suspension that a resumption given up could not tell is told by the end of the scenario', async () => {
  const [reached, goes] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()]
  let holds = false
  const probe: Watch['probe'] = (point) => {
    if (!holds || point !== 'BeforeCommit') return Effect.void
    holds = false
    return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(goes))
  }
  const scenario = watched(start, { probe }, (world) =>
    Effect.gen(function*() {
      const box = yield* world.create(counting(false), 'b')
      yield* world.deploy(counting(true))
      holds = true
      const resuming = yield* Effect.forkChild(box.resume)
      yield* Deferred.await(reached)
      resuming.interruptUnsafe()
      yield* Deferred.succeed(goes, undefined)
      yield* Fiber.await(resuming)
    }))
  expect(String(await Effect.runPromiseExit(scenario))).toContain("Box 'b' is suspended")
})

/** Runs `acts` in a world whose box a new version has broken, beside an asker whose run puts into it. */
const inBroken = (
  acts: (world: World, broken: ReturnType<typeof counting>, asking: Member<Asking>) => Effect.Effect<void, unknown>,
) =>
  rehearse.together(start, (world) =>
    Effect.gen(function*() {
      const next = counting(true)
      yield* world.create(counting(false), 'b')
      const asking = yield* world.create(asker(putting), 'a')
      yield* world.deploy(next)
      yield* acts(world, next, asking)
    }))

// Bug 232. The act yields before each operation, and is given up after each count of yields, so some interruptions come as
// it returns. The exit of the act tells the suspension, or the act after it does, and never both.
for (const [kind, most] of [['resumption', 400], ['send', 400], ['run', 1200]] as const) {
  test(`a suspension is told once, wherever the ${kind} that caused it is given up`, async () => {
    const wrong: Array<string> = []
    const tellers = new Set<string>()
    for (let yields = 0; yields < most; yields++) {
      await Effect.runPromise(inBroken((world, next, asking) =>
        Effect.gen(function*() {
          const boxes = yield* world.handle(next, { keep: 'forever' })
          const act: Effect.Effect<unknown, unknown> = kind === 'resumption'
            ? boxes.resume('b')
            : kind === 'send'
            ? boxes.send('b', put, { requestId: 'put' })
            : asking.run('ask')
          // The service is given to the fork, since the end of a `provideService` within the fiber is a yield of its own.
          const fiber = yield* Effect.provideService(
            Effect.forkChild(act, { startImmediately: true }),
            Scheduler.MaxOpsBeforeYield,
            1,
          )
          yield* Effect.replicateEffect(Effect.yieldNow, yields, { discard: true })
          yield* Fiber.interrupt(fiber)
          const own = yield* said(Fiber.join(fiber))
          const after = yield* said(boxes.suspended)
          const suspended = (yield* boxes.suspended).length > 0
          const told = [
            ...(String(own).includes(broken) || (kind === 'resumption' && typeof own === 'object') ? ['its exit'] : []),
            ...(String(after).includes(broken) ? ['the next act'] : []),
          ]
          for (const one of told) tellers.add(one)
          if (told.length !== (suspended ? 1 : 0)) wrong.push(`${yields}: ${told.join(' and ') || 'no one'}`)
        })))
    }
    expect(wrong).toEqual([])
    expect(tellers).toEqual(new Set(['its exit', 'the next act']))
  }, 60_000)
}

test('a suspension that a resumption answers is told, where the act fails by the suspension of an act given up', () => {
  const held = holding('b')
  return Effect.runPromise(watched(start, { probe: held.probe }, (world) =>
    Effect.gen(function*() {
      const working = counting(false)
      const box = yield* world.create(working, 'b')
      const other = yield* world.create(working, 'c')
      yield* world.deploy(counting(true))
      yield* givingUp(held, box.sendFrom(put, { name: 'Elsewhere', id: 'e' }))
      const failed = yield* said(other.resume)
      expect(failed).toContain(broken)
      expect(failed).toContain("Box 'c' is suspended")
    })))
})

/** The ends of `scenario` after each count of yields up to 400, each once. */
const endsOf = async (scenario: (yields: Effect.Effect<void>) => Effect.Effect<string, unknown>) => {
  const ends = new Set<string>()
  for (let count = 0; count < 400; count++) {
    ends.add(await Effect.runPromise(scenario(Effect.replicateEffect(Effect.yieldNow, count, { discard: true }))))
  }
  return ends
}

/** What `act` said, on a fiber that yields before each operation. */
const slowly = (act: Effect.Effect<unknown, unknown>) =>
  Effect.provideService(Effect.forkChild(said(act), { startImmediately: true }), Scheduler.MaxOpsBeforeYield, 1)

// An act given up has suspended `b`. The slow act ends as the other one comes, so either may tell of `b`.
for (const kind of ['reading', 'resumption'] as const) {
  test(`a ${kind} gives its answer where another act tells first what it was to fail by`, async () => {
    const ends = await endsOf((yields) => {
      const held = holding('b')
      let end = ''
      return Effect.map(watched(start, { probe: held.probe }, (world) =>
        Effect.gen(function*() {
          const working = counting(false)
          const box = yield* world.create(working, 'b')
          const other = yield* world.create(working, 'c')
          yield* world.deploy(counting(true))
          yield* givingUp(held, box.sendFrom(put, { name: 'Elsewhere', id: 'e' }))
          const slow = yield* slowly(kind === 'reading' ? other.suspension : other.resume)
          yield* yields
          const quick = String(yield* said(box.suspension)).includes(broken)
          const own = yield* Fiber.join(slow)
          const answered = kind === 'reading' ? own === null : typeof own === 'object'
          end = [quick ? 'the other tells' : '', String(own).includes(broken) ? 'the act tells' : '', answered ? 'the act answers' : '']
            .filter((one) => one !== '').join(', ')
        })), () => end)
    })
    expect(ends).toEqual(new Set(['the other tells, the act answers', 'the act tells']))
  }, 60_000)
}

test('a suspension that a fiber left by a runner causes as an act ends is told once', async () => {
  const ends = await endsOf((yields) => {
    let end = ''
    return Effect.map(rehearse.together(start, (world) =>
      Effect.gen(function*() {
        const { go, ends, program } = leaving()
        yield* world.create(boxed(false), 'b')
        const asking = yield* world.create(program, 'a')
        yield* world.deploy(boxed(true))
        yield* Deferred.succeed(ends, undefined)
        yield* asking.run('ask')
        const slow = yield* slowly(asking.projection)
        yield* yields
        yield* Deferred.succeed(go, undefined)
        const own = String(yield* Fiber.join(slow)).includes(broken)
        yield* calm
        const next = String(yield* said(asking.projection)).includes(broken)
        end = own && next ? 'both' : own ? 'the act' : next ? 'the next act' : 'no one'
      })), () => end)
  })
  expect(ends).toEqual(new Set(['the act', 'the next act']))
}, 60_000)
