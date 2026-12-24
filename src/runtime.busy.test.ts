/**
 * Each wait of the process beside work that never pauses: ten callers that send one message after another, and the
 * operations of ten entities, each of which starts the next. A commit takes 3 ms, as on a server, so some step is always
 * under way. A wait must end by its own question, whatever goes on beside it. The tests measure a wait by the commits
 * made during it, and not by its time, which a loaded host stretches. Each runs on both dialects.
 */
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Scope from 'effect/Scope'
import type { SqlClient } from 'effect/sql'
import { Entities } from './program.ts'
import { launch, launchProbed, type Runtime } from './runtime.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { dialects } from './runtime.test_shared.ts'
import { client, onEach } from './storage.test_databases.ts'

const keep = 'forever' as const

/** How many entities are at work beside the wait, each with a caller of its own. */
const others = 10

/**
 * The bound on the commits made during a wait. A wait that ends by its own question lasts 20 to 70 of them, as a few of
 * each entity stand before it. A drain that waited for one owner after another lasted over 1,000.
 */
const soon = 12 * others

type Beside = Readonly<{
  runtime: Runtime
  /** Closes the runtime, which drains first. */
  close: Effect.Effect<void>
  /** How many commits the runtime made while `wait` lasted. */
  during: <R>(wait: Effect.Effect<unknown, unknown, R>) => Effect.Effect<number, never, R>
}>

/**
 * Runs `body` beside the callers, and beside the operations where `starting` says so. The retry and the drain are longer
 * than a test may last, so that a wait which ends by either of them fails its test.
 */
const beside = (
  starting: boolean,
  body: (beside: Beside) => Effect.Effect<void, unknown, SqlClient.SqlClient | Scope.Scope>,
  before: Effect.Effect<void, unknown, SqlClient.SqlClient> = Effect.void,
) =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      yield* before
      let commits = 0
      const scope = yield* Scope.make()
      yield* Effect.addFinalizer((exit) => Scope.close(scope, exit))
      const runtime = yield* launchProbed({
        sweep: 'none',
        retry: { millis: 60_000 },
        drain: { millis: 60_000 },
        probe: (point) => Effect.suspend(() => point === 'BeforeCommit' ? (commits++, Effect.sleep(3)) : Effect.void),
      }).pipe(Effect.provideService(Scope.Scope, scope))
      const counters = yield* runtime.deploy(counter(() => Effect.as(Effect.sleep(3), counted), 1_000_000), { keep })
      for (let id = 0; id < others; id++) {
        yield* counters.create(`${id}`, { requestId: 'create' })
        if (starting) yield* counters.send(`${id}`, { _tag: 'Go' }, { requestId: 'go' })
        let sent = 0
        const calling = Effect.suspend(() => counters.send(`${id}`, { _tag: 'Touch' }, { requestId: `${sent++}` }))
        // The caller ends at the first send that the closing refuses.
        yield* Effect.forkScoped(Effect.forever(calling))
      }
      yield* Effect.sleep(100)
      const during = <R>(wait: Effect.Effect<unknown, unknown, R>) =>
        Effect.suspend(() => {
          const from = commits
          return Effect.orDie(Effect.map(wait, () => commits - from))
        })
      yield* body({ runtime, close: Scope.close(scope, Exit.void), during })
    })).pipe(Effect.provide([client(dialect), Logger.layer([])]))))

// The runs start and end without a pause, so the facts of the process change at each look of the drain.
test('a drain waits for no operation that may run again, beside entities that go on starting some', () =>
  beside(true, ({ close, during }) =>
    Effect.gen(function*() {
      const took = yield* during(close)
      expect(took).toBeLessThan(soon)
    })), 30_000)

test('settled ends beside callers that never pause', () =>
  beside(false, ({ runtime, during }) =>
    Effect.gen(function*() {
      const took = yield* during(runtime.settled)
      expect(took).toBeLessThan(soon)
    })), 30_000)

test('a reading that waits ends at the step of its entity, beside work that never pauses', () =>
  beside(true, ({ runtime, during }) =>
    Effect.gen(function*() {
      const watched = yield* runtime.deploy(counter(() => Effect.succeed(counted), 1, 'Watched'), { keep })
      yield* watched.create('w', { requestId: 'create' })
      const read = yield* watched.read('w')
      const reading = yield* Effect.forkChild(watched.readAfter('w', read!.step))
      yield* Effect.sleep(50)
      expect(reading.pollUnsafe()).toBe(undefined)
      yield* watched.send('w', { _tag: 'Go' }, { requestId: 'go' })
      const took = yield* during(Fiber.join(reading))
      expect((yield* Fiber.join(reading)).projection).toBe(1)
      expect(took).toBeLessThan(soon)
    })), 30_000)

test('a send to a program not deployed ends at the deploy, beside work that never pauses', () =>
  beside(true, ({ runtime, during }) =>
    Effect.gen(function*() {
      const target = counter(() => Effect.never, 1, 'Target')
      const sending = counter(() =>
        Effect.gen(function*() {
          yield* (yield* Entities).send(target, 't', { _tag: 'Touch' }, 'touch')
          return counted
        }), 1, 'Sender')
      const senders = yield* runtime.deploy(sending, { keep })
      yield* senders.create('s', { requestId: 'create' })
      yield* senders.send('s', { _tag: 'Go' }, { requestId: 'go' })
      yield* Effect.sleep(50)
      expect((yield* senders.read('s'))!.projection).toBe(0)
      yield* runtime.deploy(target, { keep })
      const took = yield* during(senders.readAfter('s', (yield* senders.read('s'))!.step))
      expect(took).toBeLessThan(soon)
    })), 30_000)

test('a deploy ends once it has restarted its entities, beside work that never pauses', () => {
  let restarted = 0
  const left = Effect.scoped(Effect.gen(function*() {
    const counters = yield* (yield* launch({ sweep: 'none' })).deploy(counter(() => Effect.never, 1, 'Left'), { keep })
    for (const id of ['a', 'b', 'c']) {
      yield* counters.create(id, { requestId: 'create' })
      yield* counters.send(id, { _tag: 'Go' }, { requestId: 'go' })
    }
  }))
  return beside(true, ({ runtime, during }) =>
    Effect.gen(function*() {
      restarted = 0
      const again = counter(() => Effect.suspend(() => (restarted++, Effect.never)), 1, 'Left')
      const took = yield* during(runtime.deploy(again, { keep }))
      yield* Effect.sleep(50)
      expect(restarted).toBe(3)
      expect(took).toBeLessThan(soon)
    }), left)
}, 30_000)
