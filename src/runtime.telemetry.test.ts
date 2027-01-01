/**
 * What the runtime records, as `docs/design.md` says under What the runtime records: the spans by a tracer that keeps every
 * one, the metrics by a registry of the test's own, and the lines of the log with the span that each is written in.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Metric from 'effect/Metric'
import * as Option from 'effect/Option'
import * as Scheduler from 'effect/Scheduler'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import * as Tracer from 'effect/Tracer'
import { first, toy } from './machine.test_histories.ts'
import { defect, operation, program, send, type TypesOf } from './program.ts'
import { rehearse } from './rehearse.ts'
import { type Handle, launch, launchProbed, type Point, type Probed, type Runtime, Unavailable } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { desk, World } from './runtime.test_desk.ts'
import { clientOf, dropped, failure, onHostClock, quiet } from './runtime.test_shared.ts'
import { server } from './storage.test_databases.ts'
import type { Dialect } from './storage.ts'

const keep = 'forever' as const

/** A span as a test compares it: its parent and its links by the names of their spans, and how it ended. */
type Shown = Readonly<{ name: string; parent: string | null; links: ReadonlyArray<string>; ended: string } & Record<string, unknown>>

/** What a tracer, a registry and a logger of the test saw. */
const watcher = () => {
  const spans: Array<Tracer.NativeSpan> = []
  const lines: Array<Readonly<{ level: string; text: string; cause: string; span: string | null }>> = []
  const registry: Metric.MetricRegistry = new Map()
  const named = (one: Tracer.AnySpan) =>
    spans.find((span) => span.spanId === one.spanId && span.traceId === one.traceId)?.name ?? `unknown ${one.spanId}`
  const shown = (span: Tracer.NativeSpan): Shown => {
    const { 'effecttea.name': _name, 'effecttea.id': id, ...attributes } = Object.fromEntries(span.attributes)
    const ended = span.status._tag === 'Started'
      ? 'not yet'
      : Exit.isSuccess(span.status.exit)
      ? 'well'
      : Cause.hasInterruptsOnly(span.status.exit.cause)
      ? 'interrupted'
      : String(Cause.squash(span.status.exit.cause))
    const parent = Option.match(span.parent, { onNone: () => null, onSome: named })
    return { name: span.name, id, parent, links: span.links.map((link) => named(link.span)), ended, ...attributes }
  }
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    },
  })
  const logger = Logger.make<unknown, void>(({ cause, fiber, logLevel, message }) => {
    const span = Context.getOrUndefined(fiber.context, Tracer.ParentSpan)
    lines.push({ level: logLevel, text: String(message), cause: Cause.pretty(cause), span: span === undefined ? null : named(span) })
  })
  return {
    spans,
    lines,
    registry,
    tracer,
    logger,
    /** The spans of the library, in the order that they began. */
    ours: () => spans.filter((span) => span.attributes.has('effecttea.name')).map(shown),
    /** What the metric `id` holds, by the values of its attributes. */
    metric: (id: string): Readonly<Record<string, unknown>> =>
      Object.fromEntries([...registry.values()].filter((one) => one.id === id).map((one) => {
        const state = one.hooks.get(undefined as never) as Readonly<{ count?: number; value?: number }>
        return [Object.values(one.attributes ?? {}).join(' '), state.value ?? state.count]
      })),
  }
}

type Seen = ReturnType<typeof watcher>

/** Runs `body` on a new database of each dialect, watched by a tracer, a registry and a logger of its own. */
const watched = <A, E>(body: (seen: Seen) => Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>, on?: ReadonlyArray<Dialect>) =>
  onHostClock(Effect.suspend(() => {
    const seen = watcher()
    return body(seen).pipe(
      Effect.withTracer(seen.tracer),
      Effect.provideService(Metric.MetricRegistry, seen.registry),
      Effect.provide(Logger.layer([seen.logger])),
    )
  }), on)

type Desk = Handle<TypesOf<typeof desk>>

/** Ends once `ready`, asked every few milliseconds of the host's clock, so that no test counts on how fast the host is. */
const once = (ready: () => boolean): Effect.Effect<void> =>
  Effect.suspend(() => ready() ? Effect.void : Effect.andThen(Effect.sleep(5), once(ready)))

/** Deploys the desk, or a version of it, whose operations act by `act`. */
const deployed = (runtime: Runtime, act: (what: string) => Effect.Effect<void> = () => Effect.void, as: typeof desk = desk) =>
  Effect.provideService(runtime.deploy(as, { keep }), World, { act })

const charging = (desks: Desk, id = 'd') => desks.send(id, { _tag: 'ChargeRequested' }, { requestId: 'charge' })
const added = (desks: Desk, id = 'd', requestId = 'added') => desks.send(id, { _tag: 'Added' }, { requestId })
const alarmed = (desks: Desk, millis: number, id = 'd') =>
  Effect.flatMap(DateTime.now, (now) =>
    desks.send(id, { _tag: 'AlarmSet', at: DateTime.add(now, { milliseconds: millis }) }, { requestId: 'alarm' }))

/** A desk that dies on the end of its charge, so that the charge's end suspends it on its message. */
const hasty: typeof desk = {
  ...desk,
  update: (message, meta) => (state) =>
    message._tag === 'Charged' ? defect('no charge was asked') : desk.update(message, meta)(state),
}

/** A desk that dies on every state stored, so that its activation suspends it. */
const careless: typeof desk = { ...desk, work: () => defect('a desk has no such work') }

/** A probe that ends the next transaction to reach `point`, once armed, as the database fails it. */
const failing = (point: Point, error = failure) => {
  const state = { armed: false }
  const probe: NonNullable<Probed['probe']> = (at) =>
    Effect.suspend(() => {
      if (!state.armed || at !== point) return Effect.void
      state.armed = false
      return Effect.die(error)
    })
  return { state, probe }
}

/** Runs `body` with a runtime whose scope `body` closes, as a process that stops. */
const process = (options: Probed = {}) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed(options), Scope.Scope, scope)
    return { runtime, stop: Scope.close(scope, Exit.void) }
  })

test('a call has a span of its program and its act, under the span that it is called in, which tells its answer', () =>
  watched((seen) => Effect.gen(function*() {
    const runtime = yield* launch()
    const desks = yield* deployed(runtime)
    yield* Effect.gen(function*() {
      yield* desks.create('d', { requestId: 'c' })
      yield* desks.create('d', { requestId: 'another' })
      yield* added(desks)
      yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'mail' })
      yield* added(desks, 'nobody')
      yield* desks.resume('d')
    }).pipe(Effect.withSpan('request'))
    yield* runtime.settled
    const call = (act: string, answer: string, id = 'd') =>
      ({ name: `Desk.${act}`, id, parent: 'request', links: [], ended: 'well', 'effecttea.answer': answer })
    expect(seen.ours().filter(({ parent }) => parent === 'request')).toEqual([
      call('create', 'Created'),
      call('create', 'AlreadyExists'),
      call('send', 'Accepted'),
      call('send', 'Accepted'),
      call('send', 'NotFound', 'nobody'),
      call('resume', 'NotSuspended'),
    ])
  })))

test('the span of a call that dies, and of one that the database fails, tells of what, and that of a rejection ends well', () =>
  watched((seen) => Effect.gen(function*() {
    const { state, probe } = failing('BeforeCommit')
    const runtime = yield* launchProbed({ probe })
    const desks = yield* deployed(runtime, () => Effect.never, {
      ...desk,
      update: (message, meta) => (state) => message._tag === 'Added' ? defect('nothing is added') : desk.update(message, meta)(state),
    })
    yield* desks.create('d', { requestId: 'c' })
    expect(Exit.isFailure(yield* Effect.exit(added(desks)))).toBe(true)
    state.armed = true
    yield* Effect.exit(charging(desks))
    yield* charging(desks)
    yield* desks.send('d', { _tag: 'ChargeRequested' }, { requestId: 'again' })
    const [died, failed, accepted, rejected] = seen.ours().filter(({ name }) => name === 'Desk.send')
    expect(died!.ended).toContain('InvariantDefect')
    const { status } = seen.spans.find((span) => span.name === 'Desk.send')!
    // The stack of the defect ends with the name of the span, and with no line of the library that opens it.
    expect(status._tag === 'Ended' && Exit.isFailure(status.exit) && Cause.pretty(status.exit.cause)).toMatch(/at Desk\.send$/m)
    expect(died).not.toHaveProperty(['effecttea.answer'])
    expect(failed!.ended).toContain('the statement failed')
    expect(accepted).toMatchObject({ ended: 'well', 'effecttea.answer': 'Accepted' })
    expect(rejected).toMatchObject({ ended: 'well', 'effecttea.answer': 'Rejected' })
  })))

test('a run has a trace of its own that links the step that started it, and its end is its child', () =>
  watched((seen) => Effect.gen(function*() {
    const runtime = yield* launch()
    const desks = yield* deployed(runtime, () => Effect.withSpan(Effect.void, 'pay'))
    yield* desks.create('d', { requestId: 'c' })
    yield* Effect.withSpan(charging(desks), 'request')
    yield* runtime.settled
    expect(seen.ours().slice(1)).toEqual([
      { name: 'Desk.send', id: 'd', parent: 'request', links: [], ended: 'well', 'effecttea.answer': 'Accepted' },
      {
        name: 'Desk.run.Charge',
        id: 'd',
        parent: null,
        links: ['Desk.send'],
        ended: 'well',
        'effecttea.key': 'charge',
        'effecttea.incarnation': 1,
      },
      { name: 'Desk.end', id: 'd', parent: 'Desk.run.Charge', links: [], ended: 'well' },
    ])
    // What the runner does is under its run.
    const pay = seen.spans.find(({ name }) => name === 'pay')
    expect(Option.getOrUndefined(pay!.parent)?.spanId).toBe(seen.spans.find(({ name }) => name === 'Desk.run.Charge')!.spanId)
  })))

test('the span of a run that dies tells of what, and that of the step of its end tells the suspension', () =>
  watched((seen) => Effect.gen(function*() {
    const runtime = yield* launch()
    const desks = yield* deployed(runtime, () => Effect.die(new Error('the bank is closed')))
    yield* desks.create('d', { requestId: 'c' })
    yield* charging(desks)
    yield* runtime.settled
    expect(seen.ours().slice(2)).toMatchObject([
      { name: 'Desk.run.Charge', ended: 'Error: the bank is closed' },
      { name: 'Desk.end', ended: 'well', 'effecttea.suspended': 'Operation' },
    ])
  })))

/** An entity whose one operation adds to the desk `d`. */
const clerk = program({
  state: Schema.Struct({ asked: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.Never,
  internal: Schema.TaggedStruct('Asked', {}),
  operation: Schema.TaggedStruct('Ask', {}),
  projection: Schema.Boolean,
})({
  name: 'Clerk',
  keys: ['ask'],
  init: () => ({ asked: false }),
  update: () => () => ({ asked: true }),
  work: ({ asked }) => (asked ? {} : { ask: { _tag: 'Ask' } as const }),
  operations: { Ask: operation(() => Effect.as(send(desk, 'd', { _tag: 'Added' }, 'ask'), { _tag: 'Asked' } as const)) },
  project: ({ asked }) => asked,
})

test('each try of a send of a run is a span under that of the run, so that one that waits for a suspended entity shows why', () =>
  watched((seen) => Effect.gen(function*() {
    const world = { closed: true }
    const runtime = yield* launch()
    const desks = yield* deployed(runtime, () => Effect.suspend(() => world.closed ? Effect.die('closed') : Effect.void))
    const clerks = yield* runtime.deploy(clerk, { keep })
    yield* desks.create('d', { requestId: 'c' })
    yield* charging(desks)
    yield* runtime.settled
    yield* clerks.create('k', { requestId: 'c' })
    yield* quiet
    world.closed = false
    yield* desks.resume('d')
    yield* runtime.settled
    const tries = seen.ours().filter(({ parent }) => parent === 'Clerk.run.Ask')
    expect(tries.map((one) => [one.name, one['effecttea.answer']])).toEqual([
      ['Desk.send', 'Suspended'],
      ['Desk.send', 'Accepted'],
      ['Clerk.end', undefined],
    ])
  }), ['sqlite']))

test('a timer that the waker fires has a span of its own, and its lateness is counted once', () =>
  watched((seen) => Effect.gen(function*() {
    const runtime = yield* launch()
    const desks = yield* deployed(runtime)
    yield* desks.create('d', { requestId: 'c' })
    yield* alarmed(desks, 30)
    yield* once(() => seen.metric('effecttea.timer.lateness')['seconds Desk'] === 1)
    yield* runtime.settled
    expect(seen.ours().slice(2)).toEqual([
      { name: 'Desk.fire', id: 'd', parent: null, links: [], ended: 'well', 'effecttea.fired': 'alarm' },
    ])
    expect(seen.metric('effecttea.timer.lateness')).toEqual({ 'seconds Desk': 1 })
    const [late] = [...seen.registry.values()].filter(({ id }) => id === 'effecttea.timer.lateness')
    const { buckets } = late!.hooks.get(undefined as never) as Metric.HistogramState
    expect(buckets.map(([bound]) => bound)).toEqual([0.01, 0.1, 1, 10, 60, 600, 3_600, 86_400])
  })))

// The step that fires holds the owner of the entity as the timer comes due, so that the next step fires it.
test('a timer that another step fires for the waker is told by the span of that step, and counts as late', () =>
  watched((seen) => Effect.gen(function*() {
    const [held, release] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const state = { armed: false }
    const runtime = yield* launchProbed({
      probe: (point) =>
        Effect.suspend(() => {
          if (!state.armed || point !== 'AfterCommit') return Effect.void
          state.armed = false
          return Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release))
        }),
    })
    const desks = yield* deployed(runtime)
    yield* desks.create('d', { requestId: 'c' })
    yield* alarmed(desks, 300)
    state.armed = true
    const one = yield* Effect.forkChild(added(desks, 'd', 'one'))
    yield* Deferred.await(held)
    yield* Effect.sleep(600)
    const two = yield* Effect.forkChild(added(desks, 'd', 'two'))
    yield* quiet
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(one)
    yield* Fiber.join(two)
    yield* runtime.settled
    const [, , first, second, ...rest] = seen.ours()
    expect(first).not.toHaveProperty(['effecttea.fired'])
    expect(second).toMatchObject({ name: 'Desk.send', 'effecttea.fired': 'alarm' })
    expect(rest).toEqual([])
    const [late] = [...seen.registry.values()].filter(({ id }) => id === 'effecttea.timer.lateness')
    const { count, sum } = late!.hooks.get(undefined as never) as Metric.HistogramState
    expect(count).toBe(1)
    // In seconds: the timer was due some 300 ms before the step that held it back ended.
    expect(sum).toBeGreaterThan(0.1)
    expect(sum).toBeLessThan(30)
  }), ['sqlite']))

test('a step owed after a commit given as failed links the step that lost it, and the run that it starts links the step owed', () =>
  watched((seen) => Effect.gen(function*() {
    const { state, probe } = failing('AfterCommit', dropped())
    const runtime = yield* launchProbed({ probe })
    const desks = yield* deployed(runtime)
    yield* desks.create('d', { requestId: 'c' })
    state.armed = true
    expect(yield* Effect.flip(charging(desks))).toBeInstanceOf(Unavailable)
    yield* runtime.settled
    expect(seen.ours().slice(1)).toMatchObject([
      { name: 'Desk.send', links: [] },
      { name: 'Desk.owed', parent: null, links: ['Desk.send'], ended: 'well' },
      { name: 'Desk.run.Charge', links: ['Desk.owed'] },
      { name: 'Desk.end' },
    ])
  })))

test('a step owed that fails in the database still links, once taken again, the step that left it owed', () =>
  watched((seen) => Effect.gen(function*() {
    const plan: Array<Point> = ['AfterCommit', 'BeforeCommit']
    const state = { armed: false }
    const probe: NonNullable<Probed['probe']> = (point) =>
      Effect.suspend(() => {
        if (!state.armed || point !== plan[0]) return Effect.void
        plan.shift()
        return Effect.die(dropped())
      })
    const runtime = yield* launchProbed({ probe, retry: { millis: 10 } })
    const desks = yield* deployed(runtime)
    yield* desks.create('d', { requestId: 'c' })
    state.armed = true
    yield* Effect.exit(added(desks))
    yield* runtime.settled
    expect(seen.ours().slice(1).map(({ name, links, ended }) => [name, links, ended === 'well'])).toEqual([
      ['Desk.send', [], false],
      ['Desk.owed', ['Desk.send'], false],
      ['Desk.owed', ['Desk.send'], true],
    ])
  })))

test('the links lead from a call of a transaction to the run that it started, by the step owed to the entity', () =>
  watched((seen) => Effect.gen(function*() {
    const runtime = yield* launch()
    const desks = yield* deployed(runtime)
    yield* desks.create('d', { requestId: 'c' })
    yield* runtime.transaction(Effect.andThen(added(desks), charging(desks))).pipe(Effect.withSpan('checkout'))
    yield* runtime.settled
    const spans = seen.ours().slice(1)
    expect(spans).toMatchObject([
      { name: 'Desk.send', ended: 'well', 'effecttea.answer': 'Accepted' },
      { name: 'Desk.send', ended: 'well', 'effecttea.answer': 'Accepted' },
      { name: 'Desk.owed', parent: null, links: ['Desk.send'], ended: 'well' },
      { name: 'Desk.run.Charge', links: ['Desk.owed'] },
      { name: 'Desk.end' },
    ])
    // It links the last call.
    const [, , last, owed] = seen.spans.filter((span) => span.attributes.has('effecttea.name'))
    expect(owed!.links.map(({ span }) => span.spanId)).toEqual([last!.spanId])
  })))

test('the links lead from a call of a transaction to the run that it started, though another call took the entity first', () =>
  watched((seen) => Effect.gen(function*() {
    const [joined, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const runtime = yield* launch()
    const desks = yield* deployed(runtime)
    yield* desks.create('d', { requestId: 'c' })
    const checkout = yield* Effect.forkChild(runtime.transaction(Effect.gen(function*() {
      yield* charging(desks)
      yield* Deferred.succeed(joined, undefined)
      yield* Deferred.await(go)
    })))
    yield* Deferred.await(joined)
    // It waits in memory for the transaction, as the owner of the entity.
    const other = yield* Effect.forkChild(Effect.withSpan(added(desks), 'another'))
    yield* quiet
    yield* Deferred.succeed(go, undefined)
    yield* Fiber.join(checkout)
    yield* Fiber.join(other)
    yield* runtime.settled
    expect(seen.ours().slice(1).map(({ name, parent }) => [name, parent])).toEqual([
      ['Desk.send', expect.anything()],
      ['Desk.send', 'another'],
      ['Desk.run.Charge', null],
      ['Desk.end', 'Desk.run.Charge'],
    ])
    const [, call, another, run] = seen.spans.filter((span) => span.attributes.has('effecttea.name'))
    expect(run!.links.map(({ span }) => span.spanId)).toEqual([another!.spanId])
    expect(another!.links.map(({ span }) => span.spanId)).toEqual([call!.spanId])
  }), ['sqlite']))

/** The names of the spans above `span`, the nearest first. */
const above = (span: Tracer.AnySpan): ReadonlyArray<string> =>
  span._tag === 'ExternalSpan' ? [] : [span.name, ...Option.match(span.parent, { onNone: () => [], onSome: above })]

/** The names of the spans that begin a trace. */
const roots = ({ spans }: Seen) => spans.filter(({ parent }) => Option.isNone(parent)).map(({ name }) => name)

test('nothing that the runtime does by itself is under the span of the deploy, and what it does for no entity has none', () =>
  watched((seen) => Effect.gen(function*() {
    const { runtime, desks } = yield* Effect.gen(function*() {
      const runtime = yield* launch({ sweep: { millis: 5 } })
      return { runtime, desks: yield* deployed(runtime, () => Effect.andThen(Effect.logInfo('acting'), Effect.die('closed'))) }
    }).pipe(Effect.withSpan('server'))
    yield* desks.create('d', { requestId: 'c' })
    const from = seen.spans.length
    yield* alarmed(desks, 20)
    yield* once(() => seen.metric('effecttea.timer.lateness')['seconds Desk'] === 1)
    yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'mail' })
    yield* once(() => seen.lines.length === 2)
    // Some rounds and some sweeps more.
    yield* Effect.sleep(50)
    expect(seen.spans.slice(from).filter((span) => above(span).includes('server'))).toEqual([])
    expect(seen.lines.map(({ text, span }) => [text.split(' ')[0], span])).toEqual([
      ['acting', 'Desk.run.Mail'],
      ['Desk', 'Desk.end'],
    ])
    // The rounds of the waker and the sweeps read the database too, and begin no trace.
    expect(roots(seen)).toEqual(['server', 'Desk.create', 'Desk.send', 'Desk.fire', 'Desk.send', 'Desk.run.Mail'])
  })))

test('a run links no step whose tracing was off, and a step owed links none either', () =>
  watched((seen) => Effect.gen(function*() {
    const { state, probe } = failing('AfterCommit', dropped())
    const runtime = yield* launchProbed({ probe })
    const desks = yield* deployed(runtime)
    yield* desks.create('d', { requestId: 'c' })
    yield* Effect.withTracerEnabled(charging(desks), false)
    yield* runtime.settled
    state.armed = true
    yield* Effect.exit(Effect.withTracerEnabled(added(desks), false))
    yield* runtime.settled
    expect(seen.ours().slice(1).map(({ name, links }) => [name, links])).toEqual([
      ['Desk.run.Charge', []],
      ['Desk.end', []],
      ['Desk.owed', []],
    ])
  })))

test('a chain of runs keeps in memory no span of a run that has ended', () =>
  watched((seen) => Effect.gen(function*() {
    const runtime = yield* launch()
    const counters = yield* runtime.deploy(counter(() => Effect.succeed(counted), 20), { keep })
    yield* counters.create('n', { requestId: 'c' })
    yield* counters.send('n', { _tag: 'Go' }, { requestId: 'go' })
    yield* runtime.settled
    const runs = seen.spans.filter(({ name }) => name === 'Counter.run.Count')
    expect(runs).toHaveLength(20)
    /** Every span that `span` holds, itself too. */
    const held = (span: Tracer.AnySpan): ReadonlyArray<Tracer.AnySpan> =>
      span._tag === 'ExternalSpan'
        ? []
        : [span, ...span.links.flatMap((link) => held(link.span)), ...Option.match(span.parent, { onNone: () => [], onSome: held })]
    for (const run of runs) expect(held(run)).toEqual([run])
  }), ['sqlite']))

test('each step that suspends an entity counts once and is in the log once, one of a deploy too, and one of a resume', () =>
  watched((seen) => Effect.gen(function*() {
    const older = yield* process()
    const desks = yield* deployed(older.runtime, () => Effect.never)
    yield* desks.create('c', { requestId: 'c' })
    for (const id of ['a', 'b']) {
      yield* desks.create(id, { requestId: 'c' })
      yield* charging(desks, id)
    }
    yield* quiet
    yield* older.stop
    const newer = yield* process()
    const fixed = yield* deployed(newer.runtime, () => Effect.void, careless)
    const counts = () => seen.metric('effecttea.suspensions')
    // The deploy restarts both, and a message then finds each suspended.
    expect(counts()).toEqual({ 'Desk Activation': 2 })
    expect(yield* added(fixed, 'a')).toEqual({ _tag: 'Suspended' })
    expect(counts()).toEqual({ 'Desk Activation': 2 })
    expect(yield* fixed.resume('a')).toMatchObject({ _tag: 'StillSuspended' })
    expect(counts()).toEqual({ 'Desk Activation': 3 })
    expect(seen.ours().at(-1)).toMatchObject({
      name: 'Desk.resume',
      ended: 'well',
      'effecttea.answer': 'StillSuspended',
      'effecttea.suspended': 'Activation',
    })
    // No step of this process met `c` before, so the step of its resume suspends it, and then leaves it so.
    expect(yield* fixed.resume('c')).toMatchObject({ _tag: 'StillSuspended' })
    expect(counts()).toEqual({ 'Desk Activation': 4 })
    expect(seen.lines.map(({ level, span }) => [level, span])).toEqual([
      ['Error', 'Desk.owed'],
      ['Error', 'Desk.owed'],
      ['Error', 'Desk.resume'],
      ['Error', 'Desk.resume'],
    ])
    for (const { text, cause } of seen.lines) {
      expect(text).toMatch(/^Desk '[abc]' is suspended/)
      expect(cause).toContain('a desk has no such work')
    }
    yield* newer.stop
  })))

/**
 * An operator's resume that takes along the death of the charge, which waited behind it for the owner of the entity. Where
 * `mailed` says so, the end of the mail waits beside it, on which the program dies once the entity is resumed.
 */
const resumedBeside = (mailed: boolean) => (seen: Seen) =>
  Effect.gen(function*() {
    const [held, release] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const [bank, post] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const state = { armed: false }
    const probe: NonNullable<Probed['probe']> = (point) =>
      Effect.suspend(() => {
        if (!state.armed || point !== 'AfterCommit') return Effect.void
        state.armed = false
        return Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release))
      })
    const { runtime, stop } = yield* process({ probe })
    let charges = 0
    const act = (what: string) =>
      what === 'mail'
        ? Deferred.await(post)
        : Effect.suspend(() => charges++ === 0 ? Effect.andThen(Deferred.await(bank), Effect.die(new Error('the bank is closed'))) : Effect.never)
    const desks = yield* deployed(runtime, act, {
      ...desk,
      update: (message, meta) => (state) => message._tag === 'Mailed' ? defect('no mail was asked') : desk.update(message, meta)(state),
    })
    yield* desks.create('d', { requestId: 'c' })
    yield* charging(desks)
    yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'mail' })
    yield* quiet
    state.armed = true
    const one = yield* Effect.forkChild(added(desks))
    yield* Deferred.await(held)
    const resuming = yield* Effect.forkChild(desks.resume('d'))
    yield* quiet
    yield* Deferred.succeed(bank, undefined)
    if (mailed) yield* Deferred.succeed(post, undefined)
    yield* quiet
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(one)
    expect(yield* Fiber.join(resuming)).toEqual({ _tag: 'Resumed' })
    yield* quiet
    const resume = seen.ours().find(({ name }) => name === 'Desk.resume')
    const told = { counter: seen.metric('effecttea.suspensions'), lines: seen.lines.length, on: resume!['effecttea.suspended'] }
    const stands = (yield* desks.suspended).map(({ on }) => on._tag)
    yield* stop
    return { told, stands }
  })

test('a resume that lifts the suspension that its own step made tells of none', () =>
  watched((seen) => Effect.map(resumedBeside(false)(seen), (found) =>
    expect(found).toEqual({ told: { counter: {}, lines: 0, on: undefined }, stands: [] })), ['sqlite']))

test('a step that suspends its entity twice tells the suspension that stands', () =>
  watched((seen) => Effect.map(resumedBeside(true)(seen), (found) =>
    expect(found).toEqual({ told: { counter: { 'Desk Message': 1 }, lines: 1, on: 'Message' }, stands: ['Message'] })), ['sqlite']))

test('a suspension within a transaction counts and is logged once the transaction commits, and never where it rolls back', () =>
  watched((seen) => Effect.gen(function*() {
    const older = yield* process()
    const sound = yield* deployed(older.runtime)
    for (const id of ['a', 'b']) yield* sound.create(id, { requestId: 'c' })
    yield* older.stop
    const { runtime, stop } = yield* process()
    const desks = yield* deployed(runtime, () => Effect.void, careless)
    const counts = () => seen.metric('effecttea.suspensions')
    const joining = (id: string, then: Effect.Effect<void, string>) =>
      runtime.transaction(Effect.gen(function*() {
        expect(yield* added(desks, id)).toEqual({ _tag: 'Suspended' })
        const before = counts()
        // Nothing is told before the commit.
        yield* added(desks, id, 'again')
        expect(counts()).toEqual(before)
        yield* then
      }))
    yield* joining('a', Effect.void)
    expect(counts()).toEqual({ 'Desk Activation': 1 })
    expect(seen.lines.map(({ text }) => text.slice(0, 8))).toEqual(["Desk 'a'"])
    yield* runtime.settled
    expect(counts()).toEqual({ 'Desk Activation': 1 })
    // The call tells its suspension though the transaction rolls back. The step owed after it is the one that counts.
    yield* Effect.exit(joining('b', Effect.fail('no')))
    yield* runtime.settled
    expect(counts()).toEqual({ 'Desk Activation': 2 })
    expect(seen.ours().filter((one) => one.id === 'b' && one['effecttea.suspended'] !== undefined).map(({ name }) => name)).toEqual([
      'Desk.send',
      'Desk.owed',
    ])
    expect(seen.lines).toHaveLength(2)
    yield* stop
  })))

test('a step that rolls back counts nothing, neither a suspension nor a timer', () =>
  watched((seen) => Effect.gen(function*() {
    const { state, probe } = failing('BeforeCommit')
    const { runtime, stop } = yield* process({ probe, retry: { millis: 20 } })
    const desks = yield* deployed(runtime, () => Effect.void, {
      ...desk,
      update: (message, meta) => (state) => message._tag === 'Rang' ? defect('no alarm') : desk.update(message, meta)(state),
    })
    yield* desks.create('d', { requestId: 'c' })
    yield* alarmed(desks, 200)
    state.armed = true
    yield* once(() => seen.lines.some(({ level }) => level === 'Error'))
    yield* runtime.settled
    const fires = seen.ours().slice(2)
    expect(fires.map(({ name, ended }) => [name, ended === 'well'])).toEqual([['Desk.fire', false], ['Desk.fire', true]])
    expect(fires[0]).not.toHaveProperty(['effecttea.suspended'])
    expect(fires[1]).toMatchObject({ 'effecttea.suspended': 'Message', 'effecttea.fired': 'alarm' })
    expect(seen.metric('effecttea.suspensions')).toEqual({ 'Desk Message': 1 })
    expect(seen.metric('effecttea.timer.lateness')).toEqual({ 'seconds Desk': 1 })
    expect(seen.lines.filter(({ level }) => level === 'Error')).toHaveLength(1)
    yield* stop
  }), ['sqlite']))

// What a step wrote on its span as it acted would leave the run that it committed without a start.
test('a tracer that throws divides no commit from the act on it, so the run that the step started runs', () =>
  watched((seen) => Effect.gen(function*() {
    const acts: Array<string> = []
    const runtime = yield* launch()
    const throwing = Tracer.make({
      span: (options) => {
        const span = seen.tracer.span(options)
        const attribute = span.attribute.bind(span)
        span.attribute = (key, value) => {
          if (key === 'effecttea.fired') throw new Error('the tracer died')
          attribute(key, value)
        }
        return span
      },
    })
    const desks = yield* deployed(runtime, (what) => Effect.sync(() => void acts.push(what)), {
      ...desk,
      update: (message, meta) => (state) => message._tag === 'Rang' ? { ...state, alarm: null, charge: 'Charging' } : desk.update(message, meta)(state),
    }).pipe(Effect.withTracer(throwing))
    yield* desks.create('d', { requestId: 'c' })
    yield* alarmed(desks, 20)
    yield* once(() => acts.length > 0)
    yield* runtime.settled
    expect((yield* desks.read('d'))?.projection.charge).toBe('Charged')
    expect(acts).toHaveLength(1)
  }), ['sqlite']))

test('the gauge counts the runs under way of every runtime of the process, and falls to 0 as they end, are dropped or are stopped', () =>
  watched((seen) => Effect.gen(function*() {
    const running = () => seen.metric('effecttea.operations.running')
    const doors = { charge: yield* Deferred.make<void>() }
    const one = yield* process()
    const desks = yield* deployed(one.runtime, (what) => what.startsWith('charge') ? Deferred.await(doors.charge) : Effect.never)
    yield* desks.create('d', { requestId: 'c' })
    yield* charging(desks)
    yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'mail' })
    yield* quiet
    expect(running()).toEqual({ 'Desk Charge': 1, 'Desk Mail': 1 })
    // A second runtime of the process, on a database of its own, runs a program of the same name.
    yield* Effect.gen(function*() {
      const other = yield* process()
      const others = yield* deployed(other.runtime, () => Effect.never)
      yield* others.create('d', { requestId: 'c' })
      yield* charging(others)
      yield* quiet
      expect(running()).toEqual({ 'Desk Charge': 2, 'Desk Mail': 1 })
      yield* Deferred.succeed(doors.charge, undefined)
      yield* quiet
      expect(running()).toEqual({ 'Desk Charge': 1, 'Desk Mail': 1 })
      yield* other.stop
      expect(running()).toEqual({ 'Desk Charge': 0, 'Desk Mail': 1 })
    }).pipe(Effect.provide(clientOf('sqlite')))
    yield* one.stop
    expect(running()).toEqual({ 'Desk Charge': 0, 'Desk Mail': 0 })
  })))

test('the run of an operation that a step drops ends interrupted, and is counted no more', () =>
  watched((seen) => Effect.gen(function*() {
    const runtime = yield* launch()
    const handle = yield* runtime.deploy(toy(first, () => Effect.never), { keep })
    yield* handle.create('e', { requestId: 'creation' })
    yield* handle.send('e', { _tag: 'Start', key: 'd', nonce: 'start' }, { requestId: 'start' })
    yield* quiet
    const running = () => seen.metric('effecttea.operations.running')
    const before = Object.values(running()).reduce<number>((sum, one) => sum + (one as number), 0)
    yield* handle.send('e', { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop' })
    yield* quiet
    expect(Object.values(running()).reduce<number>((sum, one) => sum + (one as number), 0)).toBe(before - 1)
    expect(seen.ours().filter(({ ended }) => ended === 'interrupted')).toMatchObject([{ 'effecttea.key': 'd', parent: null }])
  }), ['sqlite']))

// The hand starts the run some turns after the step that stored it, and the step that drops the run may come before.
test('a run that a step dropped before it began has a span that ends interrupted, and no step of its end', () =>
  watched((seen) => Effect.gen(function*() {
    let begun = 0
    const runtime = yield* Effect.provideService(launch(), Scheduler.MaxOpsBeforeYield, 1)
    const handle = yield* runtime.deploy(toy(first, (run) => Effect.andThen(Effect.sync(() => void (run.key === 'd' && begun++)), Effect.never)), { keep })
    let unbegun = 0
    for (let at = 0; at < 40; at++) {
      const id = `e${at}`
      yield* handle.create(id, { requestId: 'c' })
      yield* quiet
      begun = 0
      yield* Effect.gen(function*() {
        yield* handle.send(id, { _tag: 'Start', key: 'd', nonce: 'start' }, { requestId: 'start' })
        for (let turn = 0; turn < at; turn++) yield* Effect.yieldNow
        yield* handle.send(id, { _tag: 'Stop', key: 'd', nonce: 'stop' }, { requestId: 'stop' })
      }).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1_000_000_000))
      yield* quiet
      const runs = seen.ours().filter((span) => span.id === id && span['effecttea.key'] === 'd')
      expect(runs.map(({ ended }) => ended)).toEqual(runs.map(() => 'interrupted'))
      if (begun === 0) unbegun += runs.length
    }
    // Some began their span and never their runner.
    expect(unbegun).toBeGreaterThan(0)
    expect(seen.ours().filter(({ name }) => name.endsWith('.end'))).toEqual([])
    expect(Object.values(seen.metric('effecttea.operations.running')).every((count) => (count as number) >= 0)).toBe(true)
  }), ['sqlite']))

// The end of a run is stored a while after its runner has ended where the database fails.
test('a run counts as under way until its end is stored', () =>
  watched((seen) => Effect.gen(function*() {
    const { state, probe } = failing('BeforeCommit')
    const runtime = yield* launchProbed({ probe, retry: { millis: 500 } })
    const desks = yield* deployed(runtime, () => Effect.sync(() => void (state.armed = true)))
    yield* desks.create('d', { requestId: 'c' })
    yield* charging(desks)
    yield* once(() => seen.ours().some(({ name, ended }) => name === 'Desk.end' && ended !== 'not yet'))
    expect(seen.ours().slice(-2).map(({ name, ended }) => [name, ended === 'well'])).toEqual([['Desk.run.Charge', true], ['Desk.end', false]])
    expect(seen.metric('effecttea.operations.running')).toEqual({ 'Desk Charge': 1 })
    yield* runtime.settled
    expect(seen.metric('effecttea.operations.running')).toEqual({ 'Desk Charge': 0 })
  }), ['sqlite']))

test('a rehearsal writes neither a line of the log nor a metric', () => {
  const seen = watcher()
  return Effect.runPromise(
    Effect.exit(rehearse(hasty, { at: DateTime.makeUnsafe(0) }, (rehearsal) =>
      Effect.gen(function*() {
        yield* rehearsal.send({ _tag: 'AlarmSet', at: DateTime.makeUnsafe(10) })
        yield* rehearsal.advance('1 second')
        yield* rehearsal.send({ _tag: 'ChargeRequested' })
        yield* rehearsal.answer(yield* rehearsal.pending('charge'), { _tag: 'Charged' })
      }))).pipe(
        Effect.provideService(World, { act: () => Effect.void }),
        Effect.provideService(Metric.MetricRegistry, seen.registry),
        Effect.provide(Logger.layer([seen.logger])),
        Effect.map((exit) => {
          // The scenario did suspend the entity.
          expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain('no charge was asked')
          expect([...seen.registry.keys()].filter((key) => key.includes('effecttea'))).toEqual([])
          expect(seen.lines).toEqual([])
        }),
      ),
  )
})

// Only a server has two sessions. The lock is the one of the entity, which a step of another process holds.
test.skipIf(server === undefined)('a timer whose entity another session holds gives one failed span, however long, and one that succeeds once it is free', () =>
  watched((seen) => Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* launch({ retry: { millis: 20 } })
    const desks = yield* deployed(runtime)
    yield* desks.create('d', { requestId: 'c' })
    yield* alarmed(desks, 400)
    yield* sql.withTransaction(Effect.gen(function*() {
      yield* sql`SELECT pg_advisory_xact_lock('effecttea_launch'::regclass::oid::int # hashtext('Desk'), hashtext('d'))`
      yield* Effect.sleep(1_000)
    }))
    const read = yield* Effect.withSpan(Effect.andThen(runtime.settled, desks.read('d')), 'test')
    expect(read?.projection.rang).toBe(1)
    expect(seen.ours().slice(2)).toEqual([
      { name: 'Desk.fire', id: 'd', parent: null, links: [], ended: 'Error: another transaction holds the entity' },
      { name: 'Desk.fire', id: 'd', parent: null, links: [], ended: 'well', 'effecttea.fired': 'alarm' },
    ])
    expect(seen.metric('effecttea.timer.lateness')).toEqual({ 'seconds Desk': 1 })
    // The tries between the two begin no trace, by their statements neither.
    const from = seen.spans.findIndex(({ name }) => name === 'Desk.fire')
    const begun = seen.spans.slice(from).filter(({ parent }) => Option.isNone(parent)).map(({ name }) => name)
    expect(begun.filter((name) => name !== 'test')).toEqual(['Desk.fire', 'Desk.fire'])
  }), ['pg']))

// More entities than a round takes steps, so that a timer comes due for one that a try found held and no round has
// tried again yet.
test.skipIf(server === undefined)('each of many entities that another session holds gives one failed span, a restart of a deploy too', () =>
  watched((seen) => Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const ids = Array.from({ length: 40 }, (_, at) => `d${at}`)
    const older = yield* process()
    const first = yield* deployed(older.runtime, () => Effect.never)
    for (const id of ids) {
      yield* first.create(id, { requestId: 'c' })
      yield* charging(first, id)
      yield* alarmed(first, 1_500, id)
    }
    yield* older.stop
    const newer = yield* process({ retry: { millis: 20 } })
    const from = seen.spans.length
    const deploying = yield* sql.withTransaction(Effect.gen(function*() {
      yield* sql`SELECT count(pg_advisory_xact_lock('effecttea_launch'::regclass::oid::int # hashtext('Desk'), hashtext(id)))
        FROM effecttea_entities`
      const deploying = yield* Effect.forkDetach(
        Effect.updateContext(deployed(newer.runtime, () => Effect.never), (held: Context.Context<never>) =>
          Context.omit(sql.transactionService)(held)),
      )
      yield* Effect.sleep(2_500)
      return deploying
    }))
    const desks = yield* Fiber.join(deploying)
    yield* once(() => seen.metric('effecttea.timer.lateness')['seconds Desk'] === ids.length)
    const spans = seen.spans.slice(from).filter(({ name }) => name === 'Desk.owed' || name === 'Desk.fire')
    const failed = spans.filter(({ status }) => status._tag === 'Ended' && Exit.isFailure(status.exit))
    expect(failed.map((span) => span.attributes.get('effecttea.id')).sort()).toEqual([...ids].sort())
    expect((yield* desks.read('d0'))?.projection.rang).toBe(1)
    yield* newer.stop
  }), ['pg']), 20_000)

// Bug 246. Effect's default loggers write each line of the log on the span of its fiber too. That of a send is the span of
// its run, which lasts as long as the outage.
test('the span of a run keeps nothing for each try of a send that fails in the database', () =>
  watched((seen) => Effect.gen(function*() {
    const database = { down: true, tries: 0 }
    const { runtime, stop } = yield* process({
      retry: { millis: 1 },
      probe: (point, { name }) =>
        Effect.suspend(() => {
          if (!database.down || point !== 'BeforeCommit' || name !== 'Desk') return Effect.void
          database.tries++
          return Effect.die(dropped())
        }),
    })
    database.down = false
    yield* (yield* deployed(runtime)).create('d', { requestId: 'c' })
    const clerks = yield* runtime.deploy(clerk, { keep })
    database.down = true
    yield* clerks.create('c', { requestId: 'c' })
    yield* once(() => database.tries >= 50)
    database.down = false
    yield* runtime.settled
    expect(seen.spans.find(({ name }) => name === 'Clerk.run.Ask')?.events).toEqual([])
    // Each line names the span of its run all the same, so that an exporter puts it in the trace.
    const warned = seen.lines.filter(({ level }) => level === 'Warn')
    expect(warned.length).toBeGreaterThanOrEqual(50)
    expect([...new Set(warned.map(({ span }) => span))]).toEqual(['Clerk.run.Ask'])
    yield* stop
  }).pipe(Effect.provide(Logger.layer([seen.logger, Logger.tracerLogger]))), ['sqlite']))

// Bug 248. The transaction commits after the closing, as it may, and its suspension is the next process's to tell.
test('no process counts or logs the suspension of a transaction that commits once the process has stopped', () =>
  watched((seen) => Effect.gen(function*() {
    const older = yield* process()
    yield* (yield* deployed(older.runtime)).create('d', { requestId: 'c' })
    yield* older.stop
    const { runtime, stop } = yield* process()
    const desks = yield* deployed(runtime, undefined, careless)
    const called = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const joining = yield* Effect.forkChild(Effect.exit(runtime.transaction(
      Effect.andThen(added(desks), Effect.andThen(Deferred.succeed(called, undefined), Deferred.await(release))),
    )))
    yield* Deferred.await(called)
    yield* stop
    yield* Deferred.succeed(release, undefined)
    expect(Exit.isSuccess(yield* Fiber.join(joining))).toBe(true)
    expect((yield* desks.suspended).length).toBe(1)
    expect({ counted: seen.metric('effecttea.suspensions'), lines: seen.lines }).toEqual({ counted: {}, lines: [] })
  })))
