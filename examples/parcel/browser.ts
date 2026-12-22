/// <reference lib="dom" />
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { FetchHttpClient } from 'effect/http'
import { start } from '@fgaudo/effect-tea'
import { ParcelClientLive } from './client.ts'
import { screen } from './screen.ts'
import { drawInto } from './view.ts'

// The page of a parcel is /parcels/<id>.
const parcel = decodeURIComponent(location.pathname.split('/').at(-1) ?? '')

const { app, run } = start(screen, { flags: { parcel, visit: crypto.randomUUID() } })
drawInto(document, app)
Effect.runFork(run.pipe(
  Effect.provide(ParcelClientLive.pipe(Layer.provide(FetchHttpClient.layer))),
  Effect.tapCause((cause) => {
    document.body.replaceChildren('This page is out of date. Please load it again.')
    return Effect.logError('the page stopped', cause)
  }),
))
