/**
 * What a rehearsal refuses because the runtime would run it round without end, what it passes though it looks alike,
 * and two loops that it misses. Most programs here are a graph: in each state one timer or one operation is under way,
 * and its message leads to the next state.
 */
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schema from 'effect/Schema'
import * as SchemaTransformation from 'effect/SchemaTransformation'
import {
  defect,
  type Entities,
  key,
  noWork,
  operation,
  program as declare,
  reject,
  timer,
} from './program.ts'
import { rehearse } from './rehearse.ts'
import { start, together } from './rehearse.test_shared.ts'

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
    init: (first, { at }) => enter(first, at, new Map()),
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

const done = { _tag: 'Done' } as const
const go = (to: string) => ({ _tag: 'Go', to }) as const

/** Pays at 20. The mistake: a payment that fails leaves the time of its next try as it was. */
const payment = graph({ wait: { due: 20, then: 'pay' }, pay: { does: 'pay', then: 'wait' } })

describe('a timer that fires twice in one state', () => {
  const refusal = 'in a state it fired in before, and would for ever'

  // Bug 216. The client is given the reply stored, and nothing of its message is applied.
  test('fails the test though a retry was given its stored reply between the two', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(payment, 'one', { flags: 'wait' })
        const asking = one.send(go('wait'), { requestId: 'r' })
        yield* asking
        yield* one.fire('timer')
        yield* one.answer('act', done)
        expect(yield* asking).toEqual({ _tag: 'Accepted' })
        expect(yield* said(one.fire('timer'))).toContain(refusal)
      })
    ))

  // Bug 189. The runtime paid 441 times in 400 ms.
  test('fails the test where the end of an operation armed it again at the same time, by fire and by advance', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(payment, 'one', { flags: 'wait' })
        yield* one.fire('timer')
        yield* one.answer('act', done)
        expect(yield* said(one.fire('timer'))).toBe(
          "the timer under 'timer' of Graph 'one', due at 1970-01-01T00:00:00.020Z, fires again " + refusal +
            ': where it is due at the time of a step, move the time between the two',
        )
        const two = yield* world.create(payment, 'two', { flags: 'wait' })
        yield* world.advance(0)
        yield* two.run('act')
        expect(yield* said(world.advance(0))).toContain(refusal)
      })
    ))

  test('fails the test though the time moved between the two, or a message was rejected', () =>
    together((world) =>
      Effect.gen(function*() {
        for (const id of ['moved', 'rejected']) {
          const one = yield* world.create(payment, id, { flags: 'wait' })
          yield* one.fire('timer')
          if (id === 'moved') yield* world.advance(1)
          else expect(yield* one.send({ _tag: 'Refused' })).toMatchObject({ _tag: 'Rejected' })
          yield* one.answer('act', done)
          expect(yield* said(one.fire('timer'))).toContain(refusal)
        }
      })
    ))

  test('fails the test where another timer armed it again, each at a time already passed', () =>
    together((world) =>
      Effect.gen(function*() {
        yield* world.create(graph({ one: { due: 5, then: 'two' }, two: { due: 3, then: 'one' } }), 'one', { flags: 'one' })
        expect(yield* said(world.advance(10))).toContain(refusal)
      })
    ))

  // A choice: an operation takes no time in a rehearsal, so the state comes back. In the runtime the time has moved.
  test('fails a queue whose next take is due at the time of the step, unless the time moves between two takes', () =>
    together((world) =>
      Effect.gen(function*() {
        const queue = graph({ next: { due: 'step', then: 'take' }, take: { does: 'take', then: 'next' } })
        for (const [id, wait, ends] of [['still', 0, refusal], ['moved', 1, 'passed']] as const) {
          const one = yield* world.create(queue, id, { flags: 'next' })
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
        const one = yield* world.create(index, 'one', { flags: 'rest' })
        const touches = [one.send(go('touched')), one.sendFrom(go('touched'), { name: 'Product', id: 'p' })]
        for (const touch of [...touches, ...touches]) {
          expect(yield* touch).toEqual({ _tag: 'Accepted' })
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
        const one = yield* world.create(check, 'one', { flags: 'wait' })
        for (let crash = 0; crash < 3; crash++) {
          yield* one.fire('timer')
          expect(yield* one.projection).toBe('check')
          yield* world.restart
        }
      })
    ))

  // The operation runs again after the crash, and ends as any does, so that no `unknown` says that the process died.
  test('passes where the world restarted between the two, and is refused where it did not', () =>
    together((world) =>
      Effect.gen(function*() {
        const one = yield* world.create(payment, 'one', { flags: 'wait' })
        yield* one.fire('timer')
        yield* world.restart
        yield* one.answer('act', done)
        expect(yield* said(one.fire('timer'))).toBe('passed')
        yield* one.answer('act', done)
        expect(yield* said(one.fire('timer'))).toContain(refusal)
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
        const one = yield* world.create(check, 'one', { flags: 'wait' })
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
        const one = yield* world.create(leading('check'), 'one', { flags: 'wait' })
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
        const one = yield* world.create(counted, 'one', { flags: 'wait' })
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
        const members = [yield* world.create(broken, 'one', { flags: 'charge' }), yield* world.create(broken, 'two', { flags: 'charge' })]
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
        const one = yield* world.create(again, 'one', { flags: 'mail' })
        yield* world.restart
        yield* one.run('act')
        expect(yield* one.projection).toBe('rest')

        const two = yield* world.create(again, 'two', { flags: 'mail' })
        expect(yield* said(world.deploy(mail()))).toContain('is suspended')
        yield* world.deploy(again)
        expect(yield* two.resume).toEqual({ _tag: 'Resumed' })
        yield* two.run('act')
        expect(yield* two.projection).toBe('rest')
      })
    ))

  // The resumption handles both ends in one transaction. The first ends the operation, and the second starts it again.
  test('passes where the end of another operation starts it again in the transaction of its own', () =>
    together((world) =>
      Effect.gen(function*() {
        const pair = (fixed: boolean) =>
          declare({
            state: Schema.Struct({ first: Schema.Boolean, second: Schema.Boolean }),
            flags: Schema.Null,
            inbound: Schema.Never,
            internal: Schema.TaggedStruct('Ended', { key: Schema.String }),
            operation: Schema.TaggedStruct('Act', {}),
            projection: Schema.Null,
          })({
            name: 'Pair',
            keys: ['first', 'second'],
            init: () => ({ first: true, second: true }),
            update: ({ key }) => ({ second }) =>
              !fixed ? defect('not fixed') : key === 'first' ? { first: false, second } : { first: true, second: false },
            work: ({ first, second }) => ({
              ...(first ? { first: { _tag: 'Act' } as const } : {}),
              ...(second ? { second: { _tag: 'Act' } as const } : {}),
            }),
            operations: { Act: operation(() => Effect.succeed({ _tag: 'Ended', key: 'none' } as const)) },
            project: () => null,
          })
        const one = yield* world.create(pair(false), 'one')
        for (const key of ['first', 'second'] as const) {
          expect(yield* said(one.answer(key, { _tag: 'Ended', key }))).toContain('not fixed')
        }
        yield* world.deploy(pair(true))
        expect(yield* one.resume).toEqual({ _tag: 'Resumed' })
        expect((yield* one.pending('first')).incarnation).toBe(3)
      })
    ))

  test('is missed where two operations take turns, or where it says how often it was tried', () =>
    together((world) =>
      Effect.gen(function*() {
        const loops = [
          graph({ ping: { does: 'ping', then: 'pong' }, pong: { does: 'pong', then: 'ping' } }),
          graph({ ping: { does: 'ping', then: 'ping', counts: true } }),
        ]
        for (const [at, loop] of loops.entries()) {
          yield* world.deploy(loop)
          const one = yield* world.create(loop, `${at}`, { flags: 'ping' })
          for (let turn = 0; turn < 20; turn++) yield* one.run('act')
          expect((yield* one.pending('act')).incarnation).toBe(21)
        }
      })
    ))
})

/** Rings at the start, works, and rings at the same time once more. It then rests. */
const bell = declare({
  state: Schema.Struct({ rang: Schema.Int, works: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Ask', {}),
  internal: Schema.TaggedUnion({ Rang: {}, Done: {} }),
  operation: Schema.TaggedStruct('Work', {}),
  projection: Schema.Int,
})({
  name: 'Bell',
  keys: ['ring', 'work'],
  init: () => ({ rang: 0, works: false }),
  update: (message) => ({ rang, works }) => {
    if (message._tag === 'Ask') return reject
    return message._tag === 'Rang' ? { rang: rang + 1, works: rang === 0 } : { rang, works: false }
  },
  work: ({ rang, works }) => ({
    ...(rang < 2 && !works ? { ring: timer(start, { _tag: 'Rang' } as const) } : {}),
    ...(works ? { work: { _tag: 'Work' } as const } : {}),
  }),
  operations: { Work: operation(() => Effect.succeed({ _tag: 'Done' } as const)) },
  project: ({ rang }) => rang,
})

// Bug 230.
test('a timer that stands armed while a thousand messages are rejected within transactions counts once', () =>
  Effect.runPromise(rehearse.together(start, (world) =>
    Effect.gen(function*() {
      const bells = yield* world.handle(bell, { keep: 'forever' })
      const one = yield* world.create(bell, 'b')
      yield* world.advance(0)
      yield* one.answer('work', { _tag: 'Done' })
      for (let count = 0; count < 1_000; count++) {
        yield* Effect.orDie(world.transaction(bells.send('b', { _tag: 'Ask' }, { requestId: `${count}` })))
      }
      yield* world.advance(0)
      expect(yield* one.projection).toBe(2)
    }))), 30_000)
