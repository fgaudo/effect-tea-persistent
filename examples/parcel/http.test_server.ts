import { BunHttpServer } from '@effect/platform-bun'
import * as Layer from 'effect/Layer'
import * as Redacted from 'effect/Redacted'
import { HttpRouter } from 'effect/http'
import { ApiLive, HttpOptions } from './http.ts'

export const keys = { couriers: 'couriers-key', staff: 'staff-key', operator: 'operator-key' }

/** The API over HTTP on a free port, with its address and a client of it. It needs the programs deployed. */
export const ServerTest = HttpRouter.serve(ApiLive, { disableLogger: true, disableListenLog: true }).pipe(
  Layer.provide(Layer.succeed(HttpOptions, {
    keys: new Map(Object.entries(keys).map(([group, key]) => [group, Redacted.make(key)])),
    patience: '10 seconds',
    lateOnAPage: 20,
  })),
  Layer.provideMerge(BunHttpServer.layerTest),
)
