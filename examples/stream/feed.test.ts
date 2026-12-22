/**
 * The feed on the runtime: a source that gives its readings again until each is acknowledged, and meters that store
 * each reading once. A reading is acknowledged only once its meter stored its answer.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Ref from 'effect/Ref'
import * as Schedule from 'effect/Schedule'
import type * as Scope from 'effect/Scope'
import type { SqlClient } from 'effect/sql'
import { launch, Unavailable } from '@fgaudo/effect-tea-persistent'
import { defect } from '@fgaudo/effect-tea-persistent/program'
import { type Options, type Reading, run, type Source } from './feed.ts'
import { meter } from './meter.ts'

const database = <A, E>(test: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  Effect.runPromise(
    Effect.scoped(test).pipe(
      Effect.provide(SqliteClient.layer({ filename: ':memory:' })),
      Effect.orDie,
    ),
  )

/** A log of readings, which gives every reading after the last one acknowledged, as a partition of Kafka does. */
const log = (readings: ReadonlyArray<Reading>) =>
  Effect.map(Ref.make(-1), (acknowledged) => {
    const source: Source = {
      unacknowledged: Effect.map(Ref.get(acknowledged), (last) => readings.filter(({ offset }) => offset > last)),
      acknowledge: ({ offset }) => Ref.set(acknowledged, offset),
    }
    return { source, acknowledged: Ref.get(acknowledged), lost: Ref.set(acknowledged, -1) }
  })

const options: Options = { retry: Schedule.recurs(2) }

// The meter as one would write it at first: a meter's index never goes back, so a lower index is a defect. A meter
// replaced counts again from 0, and this version dies on its first reading.
const first: typeof meter = {
  ...meter,
  update: (message, meta) => (state) =>
    message.index < state.index ? defect('a meter never goes back') : meter.update(message, meta)(state),
}

test('a reading whose answer the database lost is sent again under its request id, and counted once', () =>
  database(Effect.gen(function*() {
    const meters = yield* (yield* launch()).deploy(meter, { keep: 'forever' })
    const { source, acknowledged } = yield* log([{ offset: 0, meter: 'm-1', index: 10 }])
    yield* meters.create('m-1', { requestId: 'meter-m-1', sender: { _tag: 'Feed' } })
    const requests: Array<string> = []
    // The first call is applied, and its answer is lost.
    const losing: typeof meters = {
      ...meters,
      send: (id, message, request) =>
        Effect.flatMap(meters.send(id, message, request), (answer) =>
          requests.push(request.requestId) === 1 ? Effect.fail(new Unavailable({ cause: null })) : Effect.succeed(answer)),
    }
    yield* run(losing, source, options)
    expect(requests).toEqual(['reading-0', 'reading-0'])
    expect(yield* acknowledged).toBe(0)
    expect((yield* meters.read('m-1'))?.step).toBe(2)
  })))

test('readings the source gives again are counted once, after the keep too', () =>
  database(Effect.gen(function*() {
    const runtime = yield* launch()
    // A keep of no time at all: a reading given again is a new request, which the meter rejects as stale.
    const meters = yield* runtime.deploy(meter, { keep: { millis: 0 } })
    const { source, acknowledged, lost } = yield* log([
      { offset: 0, meter: 'm-1', index: 10 },
      { offset: 1, meter: 'm-2', index: 4 },
      { offset: 2, meter: 'm-1', index: 25 },
    ])
    yield* run(meters, source, options)
    expect(yield* acknowledged).toBe(2)
    // The feed created each meter at its first reading.
    expect(yield* meters.query({ limit: 10 })).toHaveLength(2)
    // The acknowledgements were lost, as by a crash before the source stored them: the source gives every reading again.
    yield* lost
    yield* run(meters, source, options)
    yield* runtime.settled
    expect(yield* acknowledged).toBe(2)
    expect((yield* meters.read('m-1'))?.projection).toEqual({ last: 2, kwh: 25 })
    expect((yield* meters.read('m-2'))?.projection).toEqual({ last: 1, kwh: 4 })
  })))

const replaced: ReadonlyArray<Reading> = [
  { offset: 0, meter: 'm-1', index: 10 },
  { offset: 1, meter: 'm-1', index: 25 },
  // The meter was replaced: its index starts again from 0.
  { offset: 2, meter: 'm-1', index: 3 },
  { offset: 3, meter: 'm-1', index: 8 },
]

test('a reading its meter dies on is not acknowledged, and the fix applies it once', () =>
  database(Effect.gen(function*() {
    const { source, acknowledged } = yield* log(replaced)

    // The first process runs the first version, which dies on the replaced meter's reading.
    yield* Effect.scoped(Effect.gen(function*() {
      const runtime = yield* launch()
      const meters = yield* runtime.deploy(first, { keep: { millis: 60_000 } })
      // The defect fails the reading's request alone: the feed dies of it, and the meter is not suspended.
      const exit = yield* Effect.exit(run(meters, source, options))
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({ reason: 'a meter never goes back' })
      expect(yield* acknowledged).toBe(1)
      expect(yield* meters.suspended).toEqual([])
      expect((yield* meters.read('m-1'))?.projection).toEqual({ last: 1, kwh: 25 })
    }))

    // The fix is a deploy, by a new process on the same database. The source gives the reading again, and the fixed
    // meter applies it, since the first version stored nothing of it.
    yield* Effect.scoped(Effect.gen(function*() {
      const runtime = yield* launch()
      const meters = yield* runtime.deploy(meter, { keep: { millis: 60_000 } })
      yield* run(meters, source, options)
      yield* runtime.settled
      expect(yield* acknowledged).toBe(3)
      expect((yield* meters.read('m-1'))?.projection).toEqual({ last: 3, kwh: 10 + 15 + 3 + 5 })
    }))
  })))

// The request id is derived from the offset, so the source's second reading under an offset is the first one's
// request. The source must give one reading under an offset.
test('a reading under an offset given before to another reading is answered the first reply, and acknowledged', () =>
  database(Effect.gen(function*() {
    const runtime = yield* launch()
    const meters = yield* runtime.deploy(meter, { keep: { millis: 60_000 } })
    const before = yield* log([{ offset: 0, meter: 'm-1', index: 10 }])
    yield* run(meters, before.source, options)
    const after = yield* log([{ offset: 0, meter: 'm-1', index: 12 }])
    yield* run(meters, after.source, options)
    expect(yield* after.acknowledged).toBe(0)
    expect((yield* meters.read('m-1'))?.projection).toEqual({ last: 0, kwh: 10 })
  })))
