import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { launch } from '@fgaudo/effect-tea-persistent'
import type { Depots, Parcels } from './boundary.ts'
import { createDeliveries } from './deliveries.ts'
import { depot } from './depot.ts'
import { parcel } from './parcel.ts'

/** The programs, deployed on the database. */
export class Deployed extends Context.Service<Deployed, {
  readonly parcels: Parcels
  readonly depots: Depots
}>()('parcel/Deployed') {}

/**
 * The depots the company has, with the parcels each one holds at once. A depot keeps the capacity it was opened with,
 * so another number here changes no depot already open.
 */
const openDepots = [{ id: 'main', capacity: 200 }, { id: 'north', capacity: 50 }]

// A page left open over a weekend may still send its click again.
const keep = { millis: 7 * 86_400_000 }

export const DeployedLive = Layer.effect(
  Deployed,
  Effect.gen(function*() {
    // A stop waits for the courier's gateway to answer, so that a deploy leaves no booking unknown.
    const runtime = yield* launch({ drain: { millis: 10_000 } })
    yield* createDeliveries
    const depots = yield* runtime.deploy(depot, { keep: 'forever' })
    for (const { id, capacity } of openDepots) {
      yield* depots.create(id, { flags: { capacity }, requestId: 'open' })
    }
    const parcels = yield* runtime.deploy(parcel, { keep, outbox: true })
    return { parcels, depots }
  }),
)
