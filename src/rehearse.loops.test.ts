/**
 * What a rehearsal refuses because the runtime would run it round without end, what it passes though it looks alike,
 * and two loops that it misses. Most programs here are a graph: in each state one timer or one operation is under way,
 * and its message leads to the next state.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import * as SchemaTransformation from 'effect/SchemaTransformation'
import {
  defect,
  type Entities,
  key,
  noWork,
  operation,
  program as declare,
  reference,
  reject,
  send,
  timer,
} from './program.ts'
import { accepted, rehearse, rejected, type Watch, watched } from './rehearse.ts'
import { start, together } from './rehearse.test_shared.ts'
import { scheduled } from './runtime.test_scheduler.ts'

const plus = (milliseconds: number) => DateTime.add(start, { milliseconds })

/** What an act failed with, as text, or `passed`. */
const said = (act: Effect.Effect<unknown, unknown>) =>
  Effect.map(Effect.exit(act), (exit) => (Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : 'passed'))

/** What is under way in a state of a graph, and where its message leads. A state with nothing under way rests. */
type Node = Readonly<{
  /** When the timer is due, in milliseconds from the start, or at the time of the step that entered the state. */
  due?: number | 'step'
  does?: string
  then?: string
  /** Where `unknown` leads, of an operation that acts at most once. The program dies on one that leads nowhere. */
  once?: Readonly<{ unknown?: string }>
  /** Whether the state counts how often it was entered, and its operation says the count. */
  counts?: true
}>

const Counts = Schema.Record(Schema.String, Schema.Int).pipe(Schema.decodeTo(
  Schema.instanceOf(Map<string, number>),
  SchemaTransformation.transform({
    decode: (counts: Readonly<Record<string, number>>) => new Map(Object.entries(counts)),
    encode: (counts: Map<string, number>) => Object.fromEntries(counts),
  }),
))

type Ended = Readonly<{ _tag: 'Done' | 'Unknown' }>

const graph = (
  nodes: Readonly<Record<string, Node>>,
  runner: (does: string) => Effect.Effect<void, never, Entities> = () => Effect.void,
) => {
  const enter = (name: string, at: DateTime.Utc, counts: Map<string, number>) => ({
    name,
    at: nodes[name]!.due === 'step' ? at : null,
    counts: nodes[name]!.counts === true ? new Map([...counts, [name, (counts.get(name) ?? 0) + 1]]) : counts,
  })
  const Act = { does: Schema.String, count: Schema.Int }
  const acted = ({ does }: Readonly<{ does: string }>): Effect.Effect<Ended, never, Entities> =>
    Effect.as(runner(does), { _tag: 'Done' })
  return declare({
    state: Schema.Struct({ name: Schema.String, at: Schema.NullOr(Schema.DateTimeUtcFromMillis), counts: Counts }),
    flags: Schema.String,
    inbound: Schema.TaggedUnion({ Go: { to: Schema.String }, Refused: {} }),
    internal: Schema.TaggedUnion({ Due: {}, Done: {}, Unknown: {} }),
    operation: Schema.TaggedUnion({ Act, Once: Act }),
    projection: Schema.String,
  })({
    name: 'Graph',
    keys: ['timer', 'act'],
    init: (first, at) => enter(first, at, new Map()),
    update: (message, { at }) => ({ name, counts }) => {
      if (message._tag === 'Refused') return reject
      const { then, once } = nodes[name]!
      const to = message._tag === 'Go' ? message.to : message._tag === 'Unknown' ? once?.unknown : then
      return to === undefined ? defect(`${name} leads nowhere`) : enter(to, at, counts)
    },
    work: ({ name, at, counts }) => {
      const { due, does, once } = nodes[name]!
      if (due !== undefined) return { timer: timer(due === 'step' ? at! : plus(due), { _tag: 'Due' } as const) }
      if (does === undefined) return noWork
      const act = { does, count: counts.get(name) ?? 0 }
      return { act: once === undefined ? { _tag: 'Act', ...act } as const : { _tag: 'Once', ...act } as const }
    },
    operations: { Act: operation(acted), Once: operation.atMostOnce(acted, (): Ended => ({ _tag: 'Unknown' })) },
    project: ({ name }) => name,
  })
}
const Graph = reference<ReturnType<typeof graph>>('Graph')

const done = { _tag: 'Done' } as const
const go = (to: string) => ({ _tag: 'Go', to }) as const

/** Pays at 20. The mistake: a payment that fails leaves the time of its next try as it was. */
const payment = graph({ wait: { due: 20, then: 'pay' }, pay: { does: 'pay', then: 'wait' } })

describe('a timer that fires twice in one state', () => {
  const refusal = 'in a state it fired in before, and would for ever'

  // Bug 189. The runtime paid 441 times in 400 ms.
  test('fails the test where the end of an operation armed it again at the same time, by fire and by advance', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(payment, 'one', 'wait')
        yield* one.fire('timer')
        yield* one.answer('act', done)
        expect(yield* said(one.fire('timer'))).toBe(
          "the timer under 'timer' of Graph 'one', due at 1970-01-01T00:00:00.020Z, fires again " + refusal +
            ': where it is due at the time of a step, move the time between the two',
        )
        const two = yield* world.create(payment, 'two', 'wait')
        yield* world.advance(0)
        yield* two.run('act')
        expect(yield* said(world.advance(0))).toContain(refusal)
      })
    ))

  test('fails the test though the time moved between the two, or a message was rejected', () =>
    together((world) =>
      Effect.gen(function*() {
        for (const id of ['moved', 'rejected']) {
          const one = yield* world.create(payment, id, 'wait')
          yield* one.fire('timer')
          if (id === 'moved') yield* world.advance(1)
          else expect(yield* one.send({ _tag: 'Refused' })).toMatchObject(rejected)
          yield* one.answer('act', done)
          expect(yield* said(one.fire('timer'))).toContain(refusal)
        }
      })
    ))

  test('fails the test where another timer armed it again, each at a time already passed', () =>
    together((world) =>
      Effect.gen(function*() {
        yield* world.create(graph({ one: { due: 5, then: 'two' }, two: { due: 3, then: 'one' } }), 'one', 'one')
        expect(yield* said(world.advance(10))).toContain(refusal)
      })
    ))

  // A choice: an operation takes no time in a rehearsal, so the state comes back. In the runtime the time has moved.
  test('fails a queue whose next take is due at the time of the step, unless the time moves between two takes', () =>
    together((world) =>
      Effect.gen(function*() {
        const queue = graph({ next: { due: 'step', then: 'take' }, take: { does: 'take', then: 'next' } })
        for (const [id, wait, ends] of [['still', 0, refusal], ['moved', 1, 'passed']] as const) {
          const one = yield* world.create(queue, id, 'next')
          yield* one.fire('timer')
          yield* world.advance(wait)
          yield* one.answer('act', done)
          expect(yield* said(one.fire('timer'))).toContain(ends)
        }
      })
    ))

  // An index gathers what touches it, and is written at once.
  test('passes where the entity accepted a message between, of a caller or of another entity', () =>
    together((world) =>
      Effect.gen(function*() {
        const index = graph({ rest: {}, touched: { due: 0, then: 'write' }, write: { does: 'write', then: 'rest' } })
        const one = yield* world.create(index, 'one', 'rest')
        const touches = [one.send(go('touched')), one.sendFrom(go('touched'), { name: 'Product', id: 'p' })]
        for (const touch of [...touches, ...touches]) {
          expect(yield* touch).toEqual(accepted)
          yield* one.fire('timer')
          yield* one.answer('act', done)
        }
      })
    ))

  test('passes where a crash sent the entity back to it, by the `unknown` of an operation', () =>
    together((world) =>
      Effect.gen(function*() {
        const check = graph({
          wait: { due: 0, then: 'check' },
          check: { does: 'check', once: { unknown: 'wait' }, then: 'rest' },
          rest: {},
        })
        const one = yield* world.create(check, 'one', 'wait')
        for (let crash = 0; crash < 3; crash++) {
          yield* one.fire('timer')
          expect(yield* one.projection).toBe('check')
          yield* world.restart
        }
      })
    ))

  // The operation dies, and the resumption gives `unknown`, as a restart does. The rule took its lap for a loop.
  test('passes where a resumption sent the entity back to it, by the `unknown` of an operation', () =>
    together((world) =>
      Effect.gen(function*() {
        let runs = 0
        const check = graph({
          wait: { due: 0, then: 'check' },
          check: { does: 'check', once: { unknown: 'wait' }, then: 'rest' },
          rest: {},
        }, () => Effect.suspend(() => ++runs < 3 ? Effect.die('down') : Effect.void))
        const one = yield* world.create(check, 'one', 'wait')
        for (const ends of ['wait', 'wait', 'rest']) {
          yield* one.fire('timer')
          yield* Effect.exit(one.run('act'))
          if (ends === 'wait') expect(yield* one.resume).toEqual({ _tag: 'Resumed' })
          expect(yield* one.projection).toBe(ends)
        }
      })
    ))

  // The entity died on the timer's own message. The resumption records the `unknown`, then handles that message, which
  // fires the timer in the state again, and then the `unknown`, which leads back to it.
  test('passes where the `unknown` waited behind the message that the entity died on', () =>
    together((world) =>
      Effect.gen(function*() {
        const checking = (mended: boolean) =>
          declare({
            state: Schema.Struct({ name: Schema.Literals(['wait', 'late', 'rest']) }),
            flags: Schema.Null,
            inbound: Schema.Never,
            internal: Schema.TaggedUnion({ Due: {}, Done: {}, Unknown: {} }),
            operation: Schema.TaggedStruct('Check', {}),
            projection: Schema.String,
          })({
            name: 'Checking',
            keys: ['timer', 'check'],
            init: () => ({ name: 'wait' as const }),
            update: ({ _tag }) => () =>
              _tag === 'Due'
                ? mended ? { name: 'late' as const } : defect('the due time is not handled')
                : { name: _tag === 'Done' ? 'rest' as const : 'wait' as const },
            work: ({ name }) =>
              name === 'rest' ? noWork : {
                check: { _tag: 'Check' } as const,
                ...(name === 'wait' ? { timer: timer(start, { _tag: 'Due' } as const) } : {}),
              },
            operations: {
              Check: operation.atMostOnce(
                (): Effect.Effect<Ended> => Effect.succeed(done),
                (): Ended => ({ _tag: 'Unknown' }),
              ),
            },
            project: ({ name }) => name,
          })
        const one = yield* world.create(checking(false), 'c')
        expect(yield* said(one.fire('timer'))).toContain('the due time is not handled')
        yield* Effect.exit(world.deploy(checking(true)))
        expect(yield* one.resume).toEqual({ _tag: 'Resumed' })
        expect(yield* one.projection).toBe('wait')
        expect(yield* said(one.fire('timer'))).toBe('passed')
        yield* one.run('check')
        expect(yield* one.projection).toBe('rest')
      })
    ))

  test('passes where a deploy brought another program, which leaves the state otherwise', () =>
    together((world) =>
      Effect.gen(function*() {
        const leading = (then: string) => graph({ wait: { due: 0, then }, check: { does: 'check', then: 'wait' }, rest: {} })
        const one = yield* world.create(leading('check'), 'one', 'wait')
        yield* one.fire('timer')
        yield* world.deploy(leading('rest'))
        yield* one.answer('act', done)
        yield* one.fire('timer')
        expect(yield* one.projection).toBe('rest')
      })
    ))

  // JSON writes a `Map` as `{}`, so two states that differ there alike would be one.
  test('compares the states as they are stored', () =>
    together((world) =>
      Effect.gen(function*() {
        const counted = graph({ wait: { due: 0, then: 'mail', counts: true }, mail: { does: 'mail', then: 'wait' } })
        const one = yield* world.create(counted, 'one', 'wait')
        for (let turn = 0; turn < 3; turn++) {
          yield* one.fire('timer')
          yield* one.answer('act', done)
        }
        expect((yield* one.state).counts).toEqual(new Map([['wait', 4]]))
      })
    ))
})

/** Fires the timers that `armed` lists for each count of those it fired, each by its number and the time it is due. */
const counting = (armed: (fired: number) => ReadonlyArray<readonly [timer: number, due: number]>) => {
  // A timer kept from a state to the next is one object, so that a thousand of them are encoded once.
  const timers = new Map<string, ReturnType<typeof due>>()
  const due = (at: number) => timer(plus(at), { _tag: 'Due' } as const)
  const held = (one: number, at: number) => {
    const text = `${one}@${at}`
    const made = timers.get(text) ?? due(at)
    timers.set(text, made)
    return made
  }
  return declare({
    state: Schema.Struct({ fired: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.TaggedStruct('Due', {}),
    projection: Schema.Int,
  })({
    name: 'Counting',
    keys: [key('timer', Schema.Int)],
    init: () => ({ fired: 0 }),
    update: () => ({ fired }) => ({ fired: fired + 1 }),
    work: ({ fired }) => ({ timer: armed(fired).map(([one, at]) => [one, held(one, at)] as const) }),
    project: ({ fired }) => fired,
  })
}

/** `count` timers due at `at`, numbered from `from`. */
const many = (from: number, count: number, at: number) =>
  Array.from({ length: count }, (_, one) => [from + one, at] as const)

/** How many timers fire by the time 10, or why the test fails. */
const firedBy10 = (program: ReturnType<typeof counting>) => {
  let ends: string | number = 'nothing'
  return Effect.runPromise(rehearse(program, { at: start }, (one) =>
    Effect.gen(function*() {
      const passed = yield* said(one.advance(10))
      ends = passed === 'passed' ? yield* one.projection : passed
    }))).then(() => ends)
}

// Each takes a second or two, and more on a host that is busy.
const long = 30_000

describe('an entity whose states never come back', () => {
  test('fails the test once it armed 1,000 timers due no later than one that fired, each under a new key', async () => {
    expect(await firedBy10(counting((fired) => [[fired, 5]]))).toBe(
      `the timer under '["timer",1000]' of Counting 'rehearsal', due at 1970-01-01T00:00:00.005Z, fires after 1000 ` +
        'timers armed due no later, and time would never pass',
    )
  }, long)

  // The state holds 501 timers from its start, and each firing after those arms one more, 500 times.
  test('passes where more than 1,000 timers fire at one time, of which fewer were armed since', async () => {
    const armed = (fired: number) => many(fired, fired < 501 ? 501 - fired : fired < 1_001 ? 1 : 0, 5)
    expect(await firedBy10(counting(armed))).toBe(1_001)
  }, long)

  test('passes with 1,000 timers armed for a later time', async () => {
    const later = many(2, 1_000, 60_000)
    const stages = [many(0, 2, 5), [...many(1, 1, 5), ...later], later]
    expect(await firedBy10(counting((fired) => stages[fired]!))).toBe(2)
  }, long)

  // The first timer arms 600, of which one fires and drops the others for one due later, which does the same.
  test('counts the timers it arms anew from a later due time', async () => {
    const stages = [many(0, 1, 5), many(1, 600, 5), many(0, 1, 7), many(1, 600, 7), []]
    expect(await firedBy10(counting((fired) => stages[fired]!))).toBe(4)
  }, long)
})

describe('an operation that comes back the same', () => {
  const refusal = 'came back the same on its completion, and runs again at once'

  // Bug 190. The runtime ran the operation 918 times in 300 ms. The first version dies on the end of a charge.
  test('fails the resume whose message returns it, by the member and by the handle', () =>
    together((world) =>
      Effect.gen(function*() {
        const broken = graph({ charge: { does: 'charge' } })
        const members = [yield* world.create(broken, 'one', 'charge'), yield* world.create(broken, 'two', 'charge')]
        for (const member of members) {
          yield* Effect.exit(member.answer('act', done))
          expect(yield* member.suspension).not.toBeNull()
        }
        const fixed = graph({ charge: { does: 'charge', then: 'charge' } })
        yield* world.deploy(fixed)
        const handle = yield* world.handle(fixed, { keep: 'forever' })
        expect(yield* said(members[0]!.resume)).toBe(`the operation under 'act' of Graph 'one' ${refusal}`)
        expect(yield* said(handle.resume('two'))).toBe(`the operation under 'act' of Graph 'two' ${refusal}`)
      })
    ))

  test('passes where its `unknown` returns it, at a restart and at the resumption that a fix allows', () =>
    together((world) =>
      Effect.gen(function*() {
        const mail = (unknown?: string) =>
          graph({ mail: { does: 'mail', once: unknown === undefined ? {} : { unknown }, then: 'rest' }, rest: {} })
        const again = mail('mail')
        const one = yield* world.create(again, 'one', 'mail')
        yield* world.restart
        yield* one.run('act')
        expect(yield* one.projection).toBe('rest')

        const two = yield* world.create(again, 'two', 'mail')
        expect(yield* said(world.deploy(mail()))).toContain('is suspended')
        yield* world.deploy(again)
        expect(yield* two.resume).toEqual({ _tag: 'Resumed' })
        yield* two.run('act')
        expect(yield* two.projection).toBe('rest')
      })
    ))

  // The run of `one` is given up once its end is a fact of the process, while a step of the other run holds the entity.
  // The next send then steps the end and its own message in one transaction, in whatever order the fibers run.
  test('passes where a message starts it again in the transaction that steps its end', () => {
    const nodes = { ask: { does: 'ask', then: 'rest' }, pay: { does: 'pay', then: 'rest' }, rest: {} }
    const asks = Effect.andThen(send(Graph, 'one', go('pay'), 'first'), send(Graph, 'one', go('pay'), 'second'))
    for (let seed = 0; seed < 10; seed++) {
      const held = Deferred.makeUnsafe<void>()
      const shop = graph(nodes, (does) => does === 'ask' ? Effect.asVoid(asks) : Deferred.await(held))
      const goes = Deferred.makeUnsafe<void>()
      // The commits of the entity `one`: its creation, then a step for each send of the run, the first of which is held.
      let commits = 0
      const probe: Watch['probe'] = (point, { id }) =>
        point === 'AfterCommit' && id === 'one' && ++commits === 2
          ? Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(goes))
          : Effect.void
      const exit = scheduled((idle) =>
        watched(start, { probe }, (world) =>
          Effect.gen(function*() {
            const one = yield* world.create(shop, 'one', 'pay')
            const two = yield* world.create(shop, 'two', 'ask')
            const paying = yield* Effect.forkChild(one.run('act'))
            yield* idle
            const asking = yield* Effect.forkChild(two.run('act'))
            yield* Deferred.await(held)
            yield* idle
            yield* Fiber.interrupt(paying)
            yield* Deferred.succeed(goes, undefined)
            expect(yield* Fiber.join(asking)).toBe('Delivered')
            expect((yield* one.pending('act')).incarnation).toBe(2)
          })), seed)
      expect(exit).toEqual(Exit.void)
      expect(commits).toBe(3)
    }
  })

  test('is missed where two operations take turns, or where it says how often it was tried', () =>
    together((world) =>
      Effect.gen(function*() {
        const loops = [
          graph({ ping: { does: 'ping', then: 'pong' }, pong: { does: 'pong', then: 'ping' } }),
          graph({ ping: { does: 'ping', then: 'ping', counts: true } }),
        ]
        for (const [at, loop] of loops.entries()) {
          yield* world.deploy(loop)
          const one = yield* world.create(loop, `${at}`, 'ping')
          for (let turn = 0; turn < 20; turn++) yield* one.run('act')
          expect((yield* one.pending('act')).incarnation).toBe(21)
        }
      })
    ))
})
