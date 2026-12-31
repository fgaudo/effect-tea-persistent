import { randomUUID } from 'node:crypto'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Metric from 'effect/Metric'
import * as Schedule from 'effect/Schedule'
import { FetchHttpClient } from 'effect/http'
import { Otlp, OtlpSerialization } from 'effect/observability'
import { Deployed } from './runtime.ts'

/**
 * Exports the traces, the metrics and the log over OTLP, to where the variables of OpenTelemetry say. With none set
 * nothing leaves the process.
 */
export const TelemetryLive = Otlp.layerFromConfig({
  // Each process counts from 0, so its metrics are told apart from those of the process before it.
  resource: { serviceName: 'parcels', attributes: { 'service.instance.id': randomUUID() } },
}).pipe(Layer.provide([OtlpSerialization.layerJson, FetchHttpClient.layer]))

const stuck = Metric.gauge('stuck', { description: 'The entities that a defect holds until an operator resumes them' })

/** Counts the suspended entities of each program, once the programs are deployed and then every minute. */
export const StuckLive = Layer.effectDiscard(Effect.gen(function*() {
  const { parcels, depots } = yield* Deployed
  const counted = Effect.gen(function*() {
    yield* Metric.update(Metric.withAttributes(stuck, { program: 'Parcel' }), (yield* parcels.suspended).length)
    yield* Metric.update(Metric.withAttributes(stuck, { program: 'Depot' }), (yield* depots.suspended).length)
  })
  yield* counted.pipe(
    Effect.catchCause((cause) => Effect.logWarning('the stuck entities were not counted, and will be', cause)),
    // A trace of each count would tell nothing.
    Effect.withTracerEnabled(false),
    Effect.repeat(Schedule.spaced('1 minute')),
    Effect.forkScoped,
  )
}))
