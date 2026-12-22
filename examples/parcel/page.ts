import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { HttpRouter, HttpServerResponse } from 'effect/http'

/** The customer's page, at /parcels/<id>, and its script, bundled as the process starts. */
export const PageLive = Layer.unwrap(Effect.gen(function*() {
  const html = yield* Effect.promise(() => Bun.file(new URL('page.html', import.meta.url)).text())
  const script = yield* Effect.promise(async () => {
    const { outputs: [bundle] } = await Bun.build({
      entrypoints: [Bun.fileURLToPath(new URL('browser.ts', import.meta.url))],
      target: 'browser',
      minify: true,
    })
    if (bundle === undefined) throw new Error('the script of the page has no bundle')
    return bundle.text()
  })
  return Layer.mergeAll(
    HttpRouter.add('GET', '/parcels/:id', HttpServerResponse.html(html)),
    HttpRouter.add('GET', '/browser.js', HttpServerResponse.text(script, { contentType: 'text/javascript' })),
  )
}))
