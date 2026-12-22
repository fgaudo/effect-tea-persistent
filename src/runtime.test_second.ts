/**
 * The second process of `runtime.processes.test.ts`. It launches a runtime on the file the first process runs on,
 * and says it is ready. Then, for each line of its input, it sends a desk one message and says it sent, as many
 * times as it is told to.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { TypesOf } from './index.program.ts'
import { desk, World } from './runtime.test_desk.ts'
import { type Handle, launch } from './runtime.ts'

const [filename = '', count = '0'] = Bun.argv.slice(2)

const world = Layer.succeed(World, World.of({ act: () => Effect.void }))

await Effect.runPromise(
  Effect.scoped(Effect.gen(function*() {
    const desks: Handle<TypesOf<typeof desk>> = yield* Effect.provide(
      Effect.flatMap(launch(), (runtime) => runtime.deploy(desk, { keep: 'forever' })),
      world,
    )
    yield* Effect.sync(() => process.stdout.write('ready\n'))
    const lines = console[Symbol.asyncIterator]()
    for (let sent = 0; sent < Number(count); sent++) {
      // The first process sends its own message of the round as it writes this line.
      const line = yield* Effect.promise(() => lines.next())
      if (line.done === true) return
      yield* desks.send('d', { _tag: 'Added' }, { requestId: `second-${sent}` })
      yield* Effect.sync(() => process.stdout.write('sent\n'))
    }
  })).pipe(Effect.provide(SqliteClient.layer({ filename }))),
)
