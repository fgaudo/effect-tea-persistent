/// <reference lib="dom" />
/**
 * The page's script: it runs the screen in the browser, on the hold the address names, with a client of the
 * boundary at the page's own origin.
 */
import { start } from '@fgaudo/effect-tea'
import * as Effect from 'effect/Effect'
import { FetchHttpClient } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import * as Layer from 'effect/Layer'
import { api } from './api.ts'
import { Client, screen } from './screen.ts'
import { view } from './view.ts'

const flags = {
  hold: new URLSearchParams(location.search).get('hold') ?? 'seat-12',
  // A name no other screen bears, since a hold keeps one space of request ids for all its callers.
  session: crypto.randomUUID(),
}

const client = Layer.effect(Client, HttpApiClient.make(api, { baseUrl: location.origin })).pipe(
  Layer.provide(FetchHttpClient.layer),
)

const { app, run } = start(screen, { flags })

// The screen draws one line, so each new state replaces it. A reading that changes nothing makes no new state, and
// draws nothing. The screen has no field to type into, so it draws in the call that made the state, with no bridge.
const draw = () => document.body.replaceChildren(view(app.model(), app.dispatch))
app.subscribe(draw)
// The first draw is called by nothing of the run, so what it throws is given to the run to die of.
try {
  draw()
} catch (error) {
  app.die(error)
}

Effect.runFork(
  run.pipe(
    Effect.provide(client),
    // A defect ends the run, and the page says so in place of a screen that no longer answers.
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        console.error(cause)
        document.body.replaceChildren('The screen stopped on a defect. Reload the page.')
      })
    ),
  ),
)
