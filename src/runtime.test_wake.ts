/**
 * The process of a test of `runtime.read.test.ts`, which kills it if it hangs. Two readings of a note wait past a step the note
 * has not reached, and the note steps once. A process that goes on says so on its output.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import * as Effect from 'effect/Effect'
import { first } from './runtime.test_note.ts'
import { launch } from './runtime.ts'

await Effect.runPromise(
  Effect.scoped(Effect.gen(function*() {
    const notes = yield* Effect.flatMap(launch(), (runtime) => runtime.deploy(first, { keep: 'forever' }))
    yield* notes.create('n', { requestId: 'create' })
    for (let reading = 0; reading < 2; reading++) yield* Effect.forkChild(notes.readAfter('n', 100))
    yield* Effect.sleep(20)
    process.stdout.write('waiting\n')
    yield* notes.send('n', { _tag: 'Set', value: 'b' }, { requestId: 'set' })
    yield* Effect.sleep(20)
  })).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' }))),
)
process.stdout.write('ended\n')
