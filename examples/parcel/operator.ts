import { BunRuntime, BunServices } from '@effect/platform-bun'
import { SqliteClient } from '@effect/sql-sqlite-bun'
import * as Config from 'effect/Config'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Argument, Command, Flag } from 'effect/cli'
import { FetchHttpClient, HttpClient, HttpClientRequest } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import { check } from '@fgaudo/effect-tea-persistent'
import { Api } from './api.ts'
import { parcel } from './parcel.ts'

/** The operator's group of the API, at the server that runs the parcels. */
const server = Effect.gen(function*() {
  const url = yield* Config.String('SERVER').pipe(Config.withDefault('http://localhost:3000'))
  const key = yield* Config.Redacted('OPERATOR_KEY')
  const httpClient = HttpClient.mapRequest(yield* HttpClient.HttpClient, (request) =>
    request.pipe(HttpClientRequest.prependUrl(url), HttpClientRequest.bearerToken(key)))
  return yield* HttpApiClient.group(Api, { group: 'operator', httpClient })
})

const id = Argument.String('id').pipe(Argument.withDescription('The id of the parcel'))

const stuck = Command.make('stuck', {}, () =>
  Effect.gen(function*() {
    const parcels = yield* (yield* server).stuck()
    if (parcels.length === 0) yield* Console.log('No parcel is stuck.')
    for (const { id, since, cause } of parcels) yield* Console.log(`${id}, since ${since}\n${cause}\n`)
  })).pipe(Command.withDescription('List the parcels stopped by a defect of the program, with the reason of each'))

const show = Command.make('show', { id }, ({ id }) =>
  Effect.gen(function*() {
    const stored = yield* (yield* server).show({ params: { id } })
    yield* Console.log(JSON.stringify(stored, null, 2))
  })).pipe(Command.withDescription('Show all that is stored of a parcel'))

const resume = Command.make('resume', { id }, ({ id }) =>
  Effect.gen(function*() {
    const { answer, cause } = yield* (yield* server).resume({ params: { id } })
    yield* Console.log(cause === null ? answer : `${answer}\n${cause}`)
  })).pipe(Command.withDescription('Resume a stuck parcel, once a fix is deployed'))

const reindex = Command.make('reindex', {}, () =>
  Effect.gen(function*() {
    const { written, failed } = yield* (yield* server).reindex()
    yield* Console.log(`${written} written, ${failed.length} failed`)
    for (const { id, cause } of failed) yield* Console.log(`${id}\n${cause}\n`)
  })).pipe(Command.withDescription('List the parcels of the version before too, once, after a deploy that adds a list'))

// A writable client would wait for the server's transactions, and make them wait.
const readOnly = (filename: string) => SqliteClient.layer({ filename, readonly: true })

// Run from the new version's sources, while the old version still serves. It reads the database, and writes nothing.
const checkVersion = Command.make('check', { database: Flag.String('database') }, ({ database }) =>
  Effect.gen(function*() {
    const { active, suspended } = yield* check(parcel, { limit: 20 })
    const failing = active.failing + suspended.failing
    yield* Console.log(`${active.checked + suspended.checked} parcels checked, ${failing} failing`)
    for (const { id, on, cause } of [...active.failed, ...suspended.failed]) {
      yield* Console.log(`${id}, on ${on}\n${cause}\n`)
    }
    if (failing > 0) return yield* Effect.fail(new Error('do not deploy this version'))
  }).pipe(Effect.provide(readOnly(database)))).pipe(
    Command.withDescription('Say whether this version can run every parcel stored'),
  )

/** The operator's commands, which a test runs too. */
export const operator = Command.make('operator').pipe(
  Command.withSubcommands([stuck, show, resume, reindex, checkVersion]),
)

if (import.meta.main) {
  Command.run(operator, { version: '2' }).pipe(
    Effect.provide(Layer.mergeAll(BunServices.layer, FetchHttpClient.layer)),
    BunRuntime.runMain,
  )
}
