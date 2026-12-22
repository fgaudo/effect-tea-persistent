/**
 * The feed's boundary: what the application runs to read a stream of meter readings into the meters. The source is
 * a log of offsets, as a partition of Kafka is, which gives again every reading after the last one acknowledged. A
 * reading is acknowledged only once the meter stored its answer, `Accepted` or `Rejected`. Any other answer stored
 * nothing of the reading, and an acknowledgement would lose it. The meter rejects a reading given again, so the
 * `keep` of its deploy only spares a step.
 *
 * The source gives one reading under an offset. A reading under an offset given before to another reading is the
 * same request as the first one, so the meter answers it the first reading's reply, and the feed acknowledges it.
 *
 * A call that fails with `Unavailable` may have been applied, and its answer lost. The feed sends the reading again
 * under the same request id, and the meter answers it the stored reply, or rejects it as stale.
 *
 * A reading its meter's program dies on makes `send` die with that defect. The feed lets the defect through, and
 * stops there without acknowledging the reading. The source gives the reading again once a fix is deployed.
 */
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import type * as Schedule from 'effect/Schedule'
import type { Handle, TypesOf, Unavailable } from '@fgaudo/effect-tea-persistent'
import type { meter } from './meter.ts'

/** A reading of the source: its offset in the log, the meter it is of, and the meter's index. */
export type Reading = Readonly<{ offset: number; meter: string; index: number }>

/** The source of the readings, which gives each one again until it is acknowledged. */
export interface Source {
  /** The readings after the last one acknowledged, in the order of their offsets. */
  readonly unacknowledged: Effect.Effect<ReadonlyArray<Reading>>
  readonly acknowledge: (reading: Reading) => Effect.Effect<void>
}

/** A reading whose meter stored nothing of it yet, since the meter is suspended on its own work. */
export class Unanswered extends Data.TaggedError('Unanswered')<{ reading: Reading; answer: 'Suspended' }> {}

export type Options = Readonly<{
  /** How a reading is sent again whose meter stored nothing of it, or whose call the database failed for now. */
  retry: Schedule.Schedule<unknown, Unanswered | Unavailable>
}>

const feed = { _tag: 'Feed' } as const

/**
 * Sends a reading to its meter until the meter stores its answer. It ends once the reading may be acknowledged. It
 * fails when the meter stays suspended or the database stays unavailable, and dies with the defect of a reading the
 * meter's program dies on.
 */
export const deliver = (meters: Handle<TypesOf<typeof meter>>, options: Options) => (reading: Reading) => {
  const message = { _tag: 'Read', offset: reading.offset, index: reading.index } as const
  // The request id is derived from the offset, so a reading the source gives again is the same request.
  const sent = { requestId: `reading-${reading.offset}`, sender: feed }
  const attempt = Effect.gen(function*() {
    let answer = yield* meters.send(reading.meter, message, sent)
    // A meter exists from its first reading: the feed knows every meter the source names.
    if (answer._tag === 'NotFound') {
      yield* meters.create(reading.meter, { requestId: `meter-${reading.meter}`, sender: feed })
      answer = yield* meters.send(reading.meter, message, sent)
    }
    switch (answer._tag) {
      // A stale reading was applied already, and is acknowledged as one applied.
      case 'Accepted':
      case 'Rejected':
        return
      case 'Suspended':
        return yield* new Unanswered({ reading, answer: answer._tag })
      case 'NotFound':
        return yield* Effect.die(`the meter ${reading.meter} was created and is not found`)
    }
  })
  return Effect.retry(attempt, { schedule: options.retry })
}

/**
 * Feeds the meters with the readings the source gives, one at a time and in order, so that a meter is given its
 * readings in the order of their offsets. A reading `deliver` fails or dies on stops the feed there. The
 * readings after it wait for it, those of other meters too.
 */
export const run = (meters: Handle<TypesOf<typeof meter>>, source: Source, options: Options) =>
  Effect.flatMap(source.unacknowledged, (readings) =>
    Effect.forEach(
      readings,
      (reading) => Effect.andThen(deliver(meters, options)(reading), source.acknowledge(reading)),
      { discard: true },
    ))
