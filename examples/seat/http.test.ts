/**
 * The whole slice over HTTP. The hold runs on the launched runtime, on SQLite. The boundary listens on a port of
 * the machine, and the screen runs as it does in the page, with the client the page uses. The clock is the test's,
 * so the quarter of an hour passes when the test says so.
 */
import { drive } from '@fgaudo/effect-tea/testing'
import { BunHttpServer } from '@effect/platform-bun'
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { FetchHttpClient, HttpClient, HttpRouter, HttpServer } from 'effect/http'
import { HttpApiBuilder, HttpApiClient } from 'effect/http-api'
import * as Layer from 'effect/Layer'
import * as Opt from 'effect/Option'
import { TestClock } from 'effect/testing'
import { type Handle, launch, type Runtime, type TypesOf } from '@fgaudo/effect-tea-persistent'
import { api, keep } from './api.ts'
import { boundary, Holds } from './boundary.ts'
import { hold } from './hold.ts'
import { Client, type Model, screen } from './screen.ts'

/** The boundary served on a free port, with the screen's client of that port and the plain client under it. */
const served = (holds: Holds['Service']) =>
  Layer.merge(
    HttpRouter.serve(
      HttpApiBuilder.layer(api).pipe(Layer.provide(boundary), Layer.provide(Layer.succeed(Holds, holds))),
      { disableLogger: true, disableListenLog: true },
    ),
    Layer.effect(Client, HttpApiClient.make(api)),
  ).pipe(
    Layer.provideMerge(HttpServer.layerTestClient),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(BunHttpServer.layer({ port: 0 })),
  )

/**
 * Runs a scenario on a runtime launched on SQLite in memory, with the holds served over HTTP. `reads` holds each
 * reading the boundary was asked for, in the order they arrived: `now` for `read`, and the step for `readAfter`.
 * `left` counts the readings that waited and that the server interrupted.
 */
const overHttp = (
  scenario: (
    holds: Handle<TypesOf<typeof hold>>,
    runtime: Runtime,
    reads: ReadonlyArray<'now' | number>,
    left: Readonly<{ count: number }>,
  ) => Effect.Effect<void, unknown, Client | HttpClient.HttpClient>,
) =>
  Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const runtime = yield* launch()
      const holds = yield* runtime.deploy(hold, { keep })
      const reads: Array<'now' | number> = []
      const left = { count: 0 }
      const counted = Holds.of({
        send: holds.send,
        read: (id) => Effect.andThen(Effect.sync(() => reads.push('now')), holds.read(id)),
        readAfter: (id, step) =>
          Effect.andThen(Effect.sync(() => reads.push(step)), holds.readAfter(id, step)).pipe(
            Effect.onInterrupt(() => Effect.sync(() => left.count++)),
          ),
      })
      yield* Effect.provide(scenario(holds, runtime, reads, left), served(counted))
    })).pipe(Effect.provide([SqliteClient.layer({ filename: ':memory:' }), TestClock.layer()]), Effect.orDie),
  )

const showing = (tag: Model['_tag']) => (model: Model) => model._tag === tag ? Opt.some(model) : Opt.none()

/** A turn of the host's timers, which the test's clock does not move: a request under way reaches the boundary. */
const turn = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5)))

/** Waits, in turns of the host's timers, until the boundary was asked for `count` readings. */
const asked = (reads: ReadonlyArray<unknown>, count: number) =>
  Effect.repeat(turn, { until: () => reads.length >= count })

test('a seat is shown held, is confirmed from its screen, and is shown confirmed', () =>
  overHttp(Effect.fnUntraced(function*(holds) {
    expect(yield* holds.create('seat-12', { requestId: 'hold-1' })).toEqual({ _tag: 'Created' })
    yield* drive(
      screen,
      Effect.fnUntraced(function*(driver) {
        yield* driver.send((model) => model._tag === 'Held' ? Opt.some(model.confirm) : Opt.none())
        yield* driver.waitFor(showing('Confirmed'))
      }),
      { flags: { hold: 'seat-12', session: 'screen-1' } },
    )
    expect(yield* holds.read('seat-12')).toEqual({ step: 2, projection: { status: 'Confirmed' } })
  })))

test('a screen makes no request while the projection stands, and shows the seat released as its timer fires', () =>
  overHttp(Effect.fnUntraced(function*(holds, runtime, reads) {
    yield* holds.create('seat-12', { requestId: 'hold-1' })
    yield* drive(
      screen,
      Effect.fnUntraced(function*(driver) {
        yield* driver.waitFor(showing('Held'))
        // The screen read the hold at once, and then asked for a step past the one it read.
        yield* asked(reads, 2)
        expect(reads).toEqual(['now', 1])
        // Fourteen minutes pass, and the hold stands, so the screen asks for nothing more.
        yield* TestClock.adjust('14 minutes')
        yield* Effect.repeat(turn, { times: 10 })
        expect(reads).toEqual(['now', 1])
        // The step of the timer answers the reading that waits, and no time of the screen passes first.
        yield* TestClock.adjust('1 minute')
        yield* runtime.settled
        yield* driver.waitFor(showing('Released'))
        // A timer's firing writes twice, its message and then the state, so the release is the hold's third step.
        yield* asked(reads, 3)
        expect(reads).toEqual(['now', 1, 3])
      }),
      { flags: { hold: 'seat-12', session: 'screen-1' } },
    )
  })))

test('a screen opened before its hold is made shows the hold once it is made', () =>
  overHttp(Effect.fnUntraced(function*(holds, _, reads) {
    yield* drive(
      screen,
      Effect.fnUntraced(function*(driver) {
        yield* driver.waitFor(showing('Missing'))
        // The screen read no hold, and asks for a step past none, which is the hold's creation.
        yield* asked(reads, 2)
        expect(reads).toEqual(['now', 0])
        yield* holds.create('seat-12', { requestId: 'hold-1' })
        yield* driver.waitFor(showing('Held'))
      }),
      { flags: { hold: 'seat-12', session: 'screen-1' } },
    )
  })))

// The wait of a page that was left ends with its connection, so the runtime keeps nothing of it.
test('a reading that waits is interrupted once its caller closes the connection', () =>
  overHttp(Effect.fnUntraced(function*(holds, _, reads, left) {
    yield* holds.create('seat-12', { requestId: 'hold-1' })
    const client = yield* Client
    const waiting = yield* Effect.forkChild(client.holds.readAfter({ params: { id: 'seat-12', step: 1 } }))
    yield* asked(reads, 1)
    expect(left.count).toBe(0)
    yield* Fiber.interrupt(waiting)
    yield* Effect.repeat(turn, { until: () => left.count === 1 })
  })))

test('a screen opened on a hold nobody made shows that it is missing', () =>
  overHttp(() =>
    drive(screen, (driver) => Effect.asVoid(driver.waitFor(showing('Missing'))), {
      flags: { hold: 'seat-99', session: 'screen-1' },
    })
  ))

// The runtime refuses such an id as its caller's defect, so the contract decodes it with the library's schema of an id.
test('a request for a hold whose id no database holds is refused as the caller’s', () =>
  overHttp(Effect.fnUntraced(function*() {
    const response = yield* Effect.orDie(HttpClient.get('/holds/%00'))
    expect(response.status).toBe(400)
  })))
