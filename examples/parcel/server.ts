import { BunHttpServer, BunRuntime } from '@effect/platform-bun'
import { SqliteClient } from '@effect/sql-sqlite-bun'
import * as Config from 'effect/Config'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Schedule from 'effect/Schedule'
import { HttpRouter } from 'effect/http'
import { patience } from './api.ts'
import { recordDeliveries } from './deliveries.ts'
import { ApiLive, HttpOptions } from './http.ts'
import { PageLive } from './page.ts'
import { DeployedLive } from './runtime.ts'
import { StandIns } from './stand-ins.ts'
import { StuckLive, TelemetryLive } from './telemetry.ts'

const HttpOptionsLive = Layer.effect(
  HttpOptions,
  Effect.gen(function*() {
    const keys = new Map([
      ['couriers', yield* Config.Redacted('COURIERS_KEY')],
      ['staff', yield* Config.Redacted('STAFF_KEY')],
      ['operator', yield* Config.Redacted('OPERATOR_KEY')],
    ])
    return { keys, patience, lateOnAPage: 20 }
  }),
)

// Finance reads its table once a day, so a line may come some seconds late.
const DeliveriesLive = Layer.effectDiscard(
  recordDeliveries(100).pipe(
    Effect.repeat({ while: (handled) => handled === 100 }),
    Effect.catchCause((cause) => Effect.logWarning('the deliveries were not recorded, and will be', cause)),
    Effect.repeat(Schedule.spaced('5 seconds')),
    Effect.forkScoped,
  ),
)

const ServerLive = Layer.unwrap(Effect.gen(function*() {
  const port = yield* Config.Port('PORT').pipe(Config.withDefault(3000))
  // A page that waits for a change is cut off after a second, and asks the next process again.
  return BunHttpServer.layer({ port, gracefulShutdownTimeout: '1 second' })
}))

const DatabaseLive = Layer.unwrap(
  Effect.map(Config.String('DATABASE').pipe(Config.withDefault('parcels.sqlite')), (filename) =>
    SqliteClient.layer({ filename })),
)

// Each layer closes before the one it is built on: the boundary, then the runtime, then the database.
const Live = Layer.mergeAll(
  HttpRouter.serve(Layer.mergeAll(ApiLive, PageLive)).pipe(Layer.provide([ServerLive, HttpOptionsLive])),
  DeliveriesLive,
  StuckLive,
).pipe(
  Layer.provide(DeployedLive),
  Layer.provide([StandIns, DatabaseLive]),
  // Under the runtime, whose own work it records, and closed last, so that it exports what the others end by.
  Layer.provide(TelemetryLive),
)

BunRuntime.runMain(Layer.launch(Live))
