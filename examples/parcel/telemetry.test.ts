import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as ConfigProvider from 'effect/ConfigProvider'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Metric from 'effect/Metric'
import { launch } from '@fgaudo/effect-tea-persistent'
import { defect } from '@fgaudo/effect-tea-persistent/program'
import { depot } from './depot.ts'
import { parcel } from './parcel.ts'
import { Deployed } from './runtime.ts'
import { makeWorld } from './services.test_doubles.ts'
import { StuckLive, TelemetryLive } from './telemetry.ts'

/** What a collector of OpenTelemetry is sent as a parcel stops on a defect of the program. */

type Attributes = ReadonlyArray<Readonly<{ key: string; value: Readonly<Record<string, unknown>> }>>
type Span = Readonly<{
  name: string
  traceId: string
  spanId: string
  parentSpanId?: string
  links: ReadonlyArray<Readonly<{ traceId: string; spanId: string }>>
  attributes: Attributes
}>
type Point = Readonly<{ attributes: Attributes; asDouble?: number; asInt?: number }>
type Measured = Readonly<{ name: string; sum?: Readonly<{ isMonotonic: boolean; dataPoints: ReadonlyArray<Point> }>; gauge?: Readonly<{ dataPoints: ReadonlyArray<Point> }> }>

const attribute = (attributes: Attributes, key: string) =>
  attributes.filter((one) => one.key === key).flatMap(({ value }) => Object.values(value))[0]

/** A collector on a free port, which keeps the bodies that it is sent, by their path. */
const collector = Effect.acquireRelease(
  Effect.sync(() => {
    const bodies = new Map<string, Array<any>>()
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const path = new URL(request.url).pathname
        bodies.set(path, [...(bodies.get(path) ?? []), await request.json()])
        return Response.json({})
      },
    })
    return { server, bodies }
  }),
  ({ server }) => Effect.promise(() => server.stop(true)),
)

// A version that dies on every price.
const careless: typeof parcel = {
  ...parcel,
  update: (message, meta) => (state) =>
    message._tag === 'PriceFound' ? defect('no price was expected') : parcel.update(message, meta)(state),
}

const DeployedCareless = Layer.effect(
  Deployed,
  Effect.gen(function*() {
    const runtime = yield* launch()
    const depots = yield* runtime.deploy(depot, { keep: 'forever' })
    const parcels = yield* runtime.deploy(careless, { keep: 'forever' })
    yield* parcels.create('p-1', {
      flags: { weightInGrams: 1_000, address: '1 Old Road', depot: 'main' },
      requestId: 'p-1',
      sender: 'Customer',
    })
    yield* runtime.settled
    return { parcels, depots }
  }),
)

test('a collector is sent the trace, the count and the log of a parcel that stops, and how many are stuck', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { server, bodies } = yield* collector
    const environment = ConfigProvider.layer(ConfigProvider.fromUnknown({
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://localhost:${server.port}`,
      OTEL_TRACES_EXPORTER: 'otlp',
      OTEL_METRICS_EXPORTER: 'otlp',
      OTEL_LOGS_EXPORTER: 'otlp',
    }))
    const Live = StuckLive.pipe(
      Layer.provide(DeployedCareless),
      Layer.provide([makeWorld().services, SqliteClient.layer({ filename: ':memory:' })]),
      Layer.provide(TelemetryLive),
      Layer.provide(environment),
    )
    // The end of the process sends what is left.
    yield* Effect.scoped(Effect.andThen(Layer.build(Live), Effect.sleep('100 millis')))

    const spans: ReadonlyArray<Span> = (bodies.get('/v1/traces') ?? []).flatMap((body) =>
      body.resourceSpans.flatMap((one: any) => one.scopeSpans.flatMap((scope: any) => scope.spans)))
    const named = (name: string) => spans.find((span) => span.name === name)
    // The operation is a trace of its own, which leads back to the call that started it.
    const run = named('Parcel.run.FindPrice')
    expect(run?.links).toMatchObject([{ spanId: named('Parcel.create')?.spanId, traceId: named('Parcel.create')?.traceId }])
    const end = named('Parcel.end')
    expect(end).toMatchObject({ traceId: run?.traceId, parentSpanId: run?.spanId })
    expect(attribute(end!.attributes, 'effecttea.suspended')).toBe('Message')

    const metrics: ReadonlyArray<Measured> = (bodies.get('/v1/metrics') ?? []).at(-1).resourceMetrics
      .flatMap((one: any) => one.scopeMetrics.flatMap((scope: any) => scope.metrics))
    const counter = metrics.find(({ name }) => name === 'effecttea.suspensions')?.sum
    expect(counter?.isMonotonic).toBe(true)
    const suspensions = counter?.dataPoints
    expect(suspensions?.map((point) => attribute(point.attributes, 'effecttea.name'))).toEqual(['Parcel'])
    expect(suspensions?.map(({ asDouble }) => asDouble)).toEqual([1])
    const stuck = metrics.find(({ name }) => name === 'stuck')?.gauge?.dataPoints
    expect(stuck?.map((point) => [attribute(point.attributes, 'program'), point.asDouble])).toEqual([['Parcel', 1], ['Depot', 0]])

    expect(JSON.stringify(bodies.get('/v1/logs'))).toContain("Parcel 'p-1' is suspended")
    // Every test of one process counts in Effect's own registry, so this one has a registry of its own.
  })).pipe(Effect.provideService(Metric.MetricRegistry, new Map()))))
