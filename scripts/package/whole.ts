/**
 * What a user does first with the library installed: a rehearsal of the quick start's program, and a launch on SQLite.
 * `scripts/package.ts` copies this file and the program to a project outside the repository, and runs it there on Node
 * and on Bun. So it asserts by `node:assert`, and uses the client of SQLite that runs on both.
 */
import { SqliteClient } from '@effect/sql-sqlite-node'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import { deepStrictEqual, match } from 'node:assert/strict'
import { launch } from '@fgaudo/effect-tea-persistent'
import { rehearse } from '@fgaudo/effect-tea-persistent/testing'
import { hold } from '../../examples/quick-start/hold.ts'

// The archive holds the sources too, for an editor, and no runtime may load them in place of what was built.
for (const entry of ['', '/program', '/testing']) {
  match(import.meta.resolve(`@fgaudo/effect-tea-persistent${entry}`), /\/dist\/index(\.\w+)?\.js$/)
}

const rehearsed = rehearse(
  hold,
  { at: DateTime.makeUnsafe('2026-11-08T10:00:00Z') },
  Effect.fnUntraced(function*(rehearsal) {
    yield* rehearsal.fire('expiry')
    deepStrictEqual((yield* rehearsal.send({ _tag: 'Confirm' }))._tag, 'Rejected')
    deepStrictEqual(yield* rehearsal.projection, { status: 'Released' })
  }),
)

const launched = Effect.scoped(Effect.gen(function*() {
  const runtime = yield* launch()
  const holds = yield* runtime.deploy(hold, { keep: { millis: 86_400_000 } })
  yield* holds.create('seat-12', { requestId: 'hold-1' })
  // @ts-expect-error The types reach the project: a message that the program does not declare is refused.
  const undeclared: Parameters<typeof holds.send>[1] = { _tag: 'Cancel' }
  deepStrictEqual(undeclared, { _tag: 'Cancel' })
  deepStrictEqual(yield* holds.send('seat-12', { _tag: 'Confirm' }, { requestId: 'confirm-1' }), { _tag: 'Accepted' })
  deepStrictEqual(yield* holds.read('seat-12'), { step: 2, projection: { status: 'Confirmed' } })
})).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' })))

await Effect.runPromise(Effect.andThen(rehearsed, launched))
