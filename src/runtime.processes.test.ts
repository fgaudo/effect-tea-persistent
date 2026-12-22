/**
 * Two launches on one file of SQLite, in two processes. The launch of the second process holds the database from
 * then on. The first process is refused at its next step, and still reads, and the second one is served.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TypesOf } from './index.program.ts'
import { desk, World } from './runtime.test_desk.ts'
import { type Handle, launch, Replaced, Unavailable } from './runtime.ts'

const world = Layer.succeed(World, World.of({ act: () => Effect.void }))

const each = 3

/** The lines a stream gives, one for each call of `next`, without their newline. */
const lined = (stream: ReadableStream<Uint8Array>) => {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffered = ''
  return {
    next: async (): Promise<string | undefined> => {
      while (!buffered.includes('\n')) {
        const { done, value } = await reader.read()
        if (done) return undefined
        buffered += decoder.decode(value, { stream: true })
      }
      const at = buffered.indexOf('\n')
      const line = buffered.slice(0, at)
      buffered = buffered.slice(at + 1)
      return line
    },
  }
}

/**
 * What the first process is given once the second one launched on its file: the error of its next step, the count
 * it reads once the second process sent `each` messages, and how the second process ended.
 */
const replaced = async () => {
  const directory = mkdtempSync(join(tmpdir(), 'effect-tea-persistent-two-launches-'))
  const filename = join(directory, 'store.db')
  try {
    return await Effect.runPromise(
      Effect.scoped(Effect.gen(function*() {
        const desks: Handle<TypesOf<typeof desk>> = yield* Effect.provide(
          Effect.flatMap(launch(), (runtime) => runtime.deploy(desk, { keep: 'forever' })),
          world,
        )
        yield* desks.create('d', { requestId: 'create' })
        yield* desks.send('d', { _tag: 'Added' }, { requestId: 'first' })
        const second = Bun.spawn(
          ['bun', join(import.meta.dir, 'runtime.test_second.ts'), filename, String(each)],
          { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' },
        )
        const lines = lined(second.stdout)
        // The second process says it launched, or ends without launching.
        yield* Effect.promise(() => lines.next())
        const refused = yield* Effect.flip(desks.send('d', { _tag: 'Added' }, { requestId: 'refused' }))
        for (let sent = 0; sent < each; sent++) {
          yield* Effect.sync(() => {
            second.stdin.write('send\n')
            second.stdin.flush()
          })
          yield* Effect.promise(() => lines.next())
        }
        yield* Effect.sync(() => second.stdin.end())
        const code = yield* Effect.promise(() => second.exited)
        return { refused, code, count: (yield* desks.read('d'))?.projection.count }
      })).pipe(Effect.provide(SqliteClient.layer({ filename }))),
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test('a launch of a second process on one file holds the database: the first is refused, and the second is served', async () => {
  const { refused, ...ended } = await replaced()
  expect(refused).toBeInstanceOf(Unavailable)
  expect(refused.cause).toBeInstanceOf(Replaced)
  expect(ended).toEqual({ code: 0, count: 1 + each })
}, 60_000)
