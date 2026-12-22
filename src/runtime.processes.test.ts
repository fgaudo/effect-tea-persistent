/**
 * Two runtimes on one file of SQLite lose no step. Two processes each send one desk the same number of messages, at
 * once, and the desk counts every one of them. Each step reads the desk under the file's write lock before it
 * writes, so neither process writes over a step of the other. The two processes send by rounds: in each round both
 * send one message at once, and a round begins once both sends of the one before it ended. So the steps of the two
 * overlap by construction, whatever the host's speed.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SqlClient } from 'effect/sql'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TypesOf } from './index.program.ts'
import { desk, World } from './runtime.test_desk.ts'
import { type Handle, launch } from './runtime.ts'

const world = Layer.succeed(World, World.of({ act: () => Effect.void }))

const each = 100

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
 * The desk's count, how the second process ended, and how many times the steps passed from one process to the
 * other, once both processes sent `each` messages on one file.
 */
const counted = async () => {
  const directory = mkdtempSync(join(tmpdir(), 'effect-tea-persistent-two-runtimes-'))
  const filename = join(directory, 'store.db')
  try {
    return await Effect.runPromise(
      Effect.scoped(Effect.gen(function*() {
        const desks: Handle<TypesOf<typeof desk>> = yield* Effect.provide(
          Effect.flatMap(launch(), (runtime) => runtime.deploy(desk, { keep: 'forever' })),
          world,
        )
        yield* desks.create('d', { requestId: 'create' })
        const second = Bun.spawn(
          ['bun', join(import.meta.dir, 'runtime.test_second.ts'), filename, String(each)],
          { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' },
        )
        const lines = lined(second.stdout)
        // The second process says it launched, or ends without launching.
        yield* Effect.promise(() => lines.next())
        for (let sent = 0; sent < each; sent++) {
          // A round: the second process is told to send, both send, and the round ends once the second has replied.
          yield* Effect.sync(() => {
            second.stdin.write('send\n')
            second.stdin.flush()
          })
          yield* desks.send('d', { _tag: 'Added' }, { requestId: `first-${sent}` })
          yield* Effect.promise(() => lines.next())
        }
        yield* Effect.sync(() => second.stdin.end())
        const code = yield* Effect.promise(() => second.exited)
        // Each step stored its request's reply: the replies, in the order of their writing, say whose step was when.
        const sql = yield* SqlClient.SqlClient
        const replies = yield* sql<{ request: string }>`SELECT request FROM effecttea_replies ORDER BY rowid`
        const writers = replies.map(({ request }) => request.includes('first-'))
        const turns = writers.filter((first, at) => at > 0 && first !== writers[at - 1]).length
        return { code, count: (yield* desks.read('d'))?.projection.count, turns }
      })).pipe(Effect.provide(SqliteClient.layer({ filename }))),
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test('two runtimes on one file lose no step', async () => {
  const { turns, ...ended } = await counted()
  expect(ended).toEqual({ code: 0, count: 2 * each })
  // Each round holds a step of each process, so the steps passed from one process to the other once a round at least.
  expect(turns).toBeGreaterThanOrEqual(each)
}, 60_000)
