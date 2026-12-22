import { BunServices } from '@effect/platform-bun'
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as ConfigProvider from 'effect/ConfigProvider'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Command } from 'effect/cli'
import { FetchHttpClient, HttpServer } from 'effect/http'
import * as TestConsole from 'effect/testing/TestConsole'
import { launch } from '@fgaudo/effect-tea-persistent'
import { defect } from '@fgaudo/effect-tea-persistent/program'
import { depot } from './depot.ts'
import { operator } from './operator.ts'
import { firstParcel, firstStates } from './parcel.test_version1.ts'
import { parcel } from './parcel.ts'
import { Deployed, DeployedLive } from './runtime.ts'
import { makeWorld } from './services.test_doubles.ts'
import { keys, ServerTest } from './http.test_server.ts'

/** The operator's script against a server, as a defect of the program stops a parcel, and as its fix is deployed. */

// A version that dies on every price.
const careless: typeof parcel = {
  ...parcel,
  update: (message, meta) => (state) =>
    message._tag === 'PriceFound' ? defect('no price was expected') : parcel.update(message, meta)(state),
}

const CarelessLive = Layer.effect(
  Deployed,
  Effect.gen(function*() {
    const runtime = yield* launch()
    const depots = yield* runtime.deploy(depot, { keep: 'forever' })
    const parcels = yield* runtime.deploy(careless, { keep: 'forever' })
    yield* parcels.create('p-1', {
      flags: { id: 'p-1', weightInGrams: 1_000, address: '1 Old Road', depot: 'main' },
      requestId: 'p-1',
      sender: 'Customer',
    })
    yield* runtime.settled
    return { parcels, depots }
  }),
)

/** What a command prints, when it is run beside the server. */
const printed = Effect.fnUntraced(function*(...args: ReadonlyArray<string>) {
  const server = HttpServer.formatAddress((yield* HttpServer.HttpServer).address)
  const environment = ConfigProvider.layer(
    ConfigProvider.fromUnknown({ SERVER: server, OPERATOR_KEY: keys.operator }),
  )
  return yield* Command.runWith(operator, { version: 'test' })(args).pipe(
    Effect.andThen(TestConsole.logLines),
    Effect.map((lines) => lines.join('\n')),
    Effect.provide([environment, TestConsole.layer, BunServices.layer, FetchHttpClient.layer]),
  )
})

const inDirectory = async (play: (filename: string) => Promise<void>) => {
  const directory = await mkdtemp(join(tmpdir(), 'parcel-'))
  await play(join(directory, 'parcels.sqlite')).finally(() => rm(directory, { recursive: true }))
}

test('a stuck parcel is listed, shown, checked against the fix, and resumed by it', () => inDirectory(async (filename) => {
  const { services } = makeWorld()

  const process = <E>(deployed: typeof CarelessLive | typeof DeployedLive, act: Effect.Effect<void, E, HttpServer.HttpServer>) =>
    Effect.runPromise(act.pipe(Effect.provide(
      ServerTest.pipe(Layer.provide(deployed), Layer.provide([services, SqliteClient.layer({ filename })])),
    )))

  await process(CarelessLive, Effect.gen(function*() {
    const stuck = yield* printed('stuck')
    expect(stuck).toContain('p-1, since ')
    expect(stuck).toContain('no price was expected')
    expect(JSON.parse(yield* printed('show', 'p-1'))).toMatchObject({
      state: { _tag: 'Pricing' },
      mailbox: [{ message: { _tag: 'PriceFound', priceInCents: 1_010 } }],
    })
    // The fix is checked while the version it replaces serves.
    expect(yield* printed('check', '--database', filename)).toBe('1 parcels checked, 0 failing')
  }))

  await process(DeployedLive, Effect.gen(function*() {
    expect(yield* printed('stuck')).toContain('p-1')
    expect(yield* printed('resume', 'p-1')).toBe('Resumed')
    expect(yield* printed('stuck')).toBe('No parcel is stuck.')
    expect(JSON.parse(yield* printed('show', 'p-1'))).toMatchObject({ state: { _tag: 'Priced', priceInCents: 1_010 } })
    expect(yield* printed('resume', 'p-1')).toBe('NotSuspended')
    expect(yield* printed('reindex')).toBe('1 written, 0 failed')
  }))
}))

test('a version that cannot read a stored parcel fails the check, with the parcel and the reason', () =>
  inDirectory((filename) =>
    Effect.runPromise(
      Effect.gen(function*() {
        yield* Effect.scoped(Effect.gen(function*() {
          const parcels = yield* (yield* launch()).deploy(firstParcel, { keep: 'forever' })
          yield* parcels.create('p-1', { flags: { ...firstStates.priced, priceInCents: -1 }, requestId: 'p-1' })
        }))
        const lines = yield* Command.runWith(operator, { version: 'test' })(['check', '--database', filename]).pipe(
          Effect.flip,
          Effect.andThen(TestConsole.logLines),
        )
        expect(lines[0]).toBe('1 parcels checked, 1 failing')
        expect(lines[1]).toContain('p-1, on Load')
      }).pipe(Effect.provide([
        SqliteClient.layer({ filename }),
        TestConsole.layer,
        BunServices.layer,
        FetchHttpClient.layer,
      ])),
    )
  ))
