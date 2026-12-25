/**
 * The process that `runtime.crash.test.ts` stops by a signal, as a platform stops a server. It runs under `runMain`
 * with a drain, and asks a desk for a mail. It says so on its output once the mail is under way, and sends the mail
 * only after the signal has come.
 */
import { BunRuntime } from '@effect/platform-bun'
import { SqliteClient } from '@effect/sql-sqlite-bun'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { once } from 'node:events'
import { appendFileSync } from 'node:fs'
import { desk, World } from './runtime.test_desk.ts'
import { launch } from './runtime.ts'

const [filename = '', world = ''] = Bun.argv.slice(2)

const mailing = Layer.succeed(
  World,
  World.of({
    act: (what) =>
      Effect.gen(function*() {
        const signalled = once(process, 'SIGTERM')
        yield* Effect.sync(() => process.stdout.write('mailing\n'))
        yield* Effect.promise(() => signalled)
        yield* Effect.sleep(100)
        yield* Effect.sync(() => appendFileSync(world, `${what}\n`))
      }),
  }),
)

BunRuntime.runMain(
  Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch({ drain: { millis: 10_000 } })
    const desks = yield* Effect.provide(runtime.deploy(desk, { keep: 'forever' }), mailing)
    yield* desks.create('d', { requestId: 'create' })
    yield* desks.send('d', { _tag: 'MailRequested' }, { requestId: 'act' })
    yield* Effect.never
  })).pipe(Effect.provide(SqliteClient.layer({ filename }))),
)
