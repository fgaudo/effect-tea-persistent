/**
 * The open bugs of the process with the runtime, by the number each has in `docs/bugs.md`. The fix of a bug moves its
 * test to the file of the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { Statement } from 'effect/sql'
import { operation, program, reference, send } from './program.ts'
import { launch, Unavailable } from './runtime.ts'
import { unquiet } from './runtime.test_shared.ts'

const receiver = program({
  state: Schema.Struct({ told: Schema.Int }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Tell', {}),
  projection: Schema.Struct({ told: Schema.Int }),
})({
  name: 'Receiver',
  init: () => ({ told: 0 }),
  update: () => ({ told }) => ({ told: told + 1 }),
  project: (state) => state,
})

/** Holds one operation from its creation, which sends to the receiver and may run again. */
const asker = program({
  state: Schema.Struct({ seen: Schema.Int, asks: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('See', {}),
  internal: Schema.TaggedStruct('Asked', {}),
  operation: Schema.TaggedStruct('Ask', {}),
  projection: Schema.Struct({ seen: Schema.Int, asks: Schema.Boolean }),
})({
  name: 'Asker',
  keys: ['ask'],
  init: () => ({ seen: 0, asks: true }),
  update: (message) => (state) => message._tag === 'See' ? { ...state, seen: state.seen + 1 } : { ...state, asks: false },
  work: ({ asks }) => asks ? { ask: { _tag: 'Ask' } as const } : {},
  operations: {
    Ask: operation.atLeastOnce(() =>
      Effect.as(send(reference<typeof receiver>('Receiver'), 'r', { _tag: 'Tell' }, 'tell'), { _tag: 'Asked' } as const)
    ),
  },
  project: (state) => state,
})

/** Holds one operation from its creation, whose runner takes a moment to clean up once it is interrupted. */
const cleaner = program({
  state: Schema.Struct({ busy: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Nothing', {}),
  internal: Schema.TaggedStruct('Cleaned', {}),
  operation: Schema.TaggedStruct('Clean', {}),
  projection: Schema.Struct({ busy: Schema.Boolean }),
})({
  name: 'Cleaner',
  keys: ['clean'],
  init: () => ({ busy: true }),
  update: (message) => (state) => message._tag === 'Nothing' ? state : { busy: false },
  work: ({ busy }) => busy ? { clean: { _tag: 'Clean' } as const } : {},
  operations: {
    Clean: operation.atLeastOnce(() => Effect.onInterrupt(Effect.never, () => Effect.sleep('50 millis'))),
  },
  project: (state) => state,
})

// 213. The stop of the process ends the send of the run by an interruption of its own, which `ran` records as the end of a
// run that died. A step of the entity under way took the run before the stop, and steps that end. The closing interrupts
// the runs of one program after those of another have ended, so the run of the first program deployed goes on meanwhile.
test.failing('a closing beside a step of an entity whose operation sends suspends nothing', () =>
  unquiet(Effect.gen(function*() {
    const first = yield* Scope.make()
    const old = yield* Effect.provideService(launch(), Scope.Scope, first)
    // The receiver is not deployed yet, so the send waits.
    const asking = yield* old.deploy(asker, { keep: 'forever' })
    const cleaning = yield* old.deploy(cleaner, { keep: 'forever' })
    yield* asking.create('a', { requestId: 'c' })
    yield* cleaning.create('b', { requestId: 'c' })
    yield* Effect.sleep('20 millis')
    // The step of a caller is slow to read the entity, as on a busy server, and the scope closes meanwhile.
    const reached = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const slow: Statement.Transformer = (statement) =>
      statement.compile()[0].includes('FROM effecttea_mailbox')
        ? Effect.as(Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(release)), statement)
        : Effect.succeed(statement)
    const seeing = yield* Effect.forkChild(
      asking.send('a', { _tag: 'See' }, { requestId: 's' }).pipe(Effect.provideService(Statement.CurrentTransformer, slow)),
    )
    yield* Deferred.await(reached)
    const closing = yield* Effect.forkChild(Scope.close(first, Exit.void))
    yield* Effect.sleep('20 millis')
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(closing)
    const answered = yield* Fiber.join(seeing)
    const next = yield* launch()
    const again = yield* next.deploy(asker, { keep: 'forever' })
    yield* next.deploy(receiver, { keep: 'forever' })
    expect((yield* again.suspended).map(({ id, on, cause }) => ({ id, on, cause }))).toEqual([])
    expect(answered).toEqual({ _tag: 'Accepted' })
    yield* next.settled
    expect((yield* again.read('a'))?.projection).toEqual({ seen: 1, asks: false })
  }), ['sqlite', 'pg']))

/** Holds one operation that acts at most once from its creation, which a drain waits for. */
const mailer = program({
  state: Schema.Struct({ count: Schema.Int, mails: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Count', {}),
  internal: Schema.TaggedStruct('Mailed', { known: Schema.Boolean }),
  operation: Schema.TaggedStruct('Mail', {}),
  projection: Schema.Struct({ count: Schema.Int }),
})({
  name: 'Mailer',
  keys: ['mail'],
  init: () => ({ count: 0, mails: true }),
  update: (message) => (state) => message._tag === 'Count' ? { ...state, count: state.count + 1 } : { ...state, mails: false },
  work: ({ mails }) => mails ? { mail: { _tag: 'Mail' } as const } : {},
  operations: {
    Mail: operation.atMostOnce(() => Effect.never, () => ({ _tag: 'Mailed', known: false }) as const),
  },
  project: ({ count }) => ({ count }),
})

// 214. The closing has closed the set of the wakers, which `stop` of the runtime then iterates. The iterator of a `FiberSet`
// that is closed is no iterator in Effect 4.2.2, so `stop` throws in the place of the refusal.
test.failing('a call at a process that drains, once a newer launch holds the database, fails with Unavailable', () =>
  unquiet(Effect.gen(function*() {
    const first = yield* Scope.make()
    const old = yield* Effect.provideService(launch({ drain: { millis: 300 } }), Scope.Scope, first)
    const mails = yield* old.deploy(mailer, { keep: 'forever' })
    yield* mails.create('m', { requestId: 'c' })
    yield* Effect.sleep('20 millis')
    const closing = yield* Effect.forkChild(Scope.close(first, Exit.void))
    yield* Effect.sleep('50 millis')
    // The process drains, and serves calls.
    expect(yield* mails.send('m', { _tag: 'Count' }, { requestId: 'before' })).toEqual({ _tag: 'Accepted' })
    yield* launch()
    const refused = yield* Effect.exit(mails.send('m', { _tag: 'Count' }, { requestId: 'after' }))
    yield* Fiber.join(closing)
    const thrown: unknown = Exit.isFailure(refused) ? Cause.squash(refused.cause) : null
    expect(thrown).toBeInstanceOf(Unavailable)
  }), ['sqlite', 'pg']))
