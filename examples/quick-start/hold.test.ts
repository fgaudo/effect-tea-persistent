import { SqliteClient } from '@effect/sql-sqlite-bun'
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import { launch } from '@fgaudo/effect-tea-persistent'
import { rehearse } from '@fgaudo/effect-tea-persistent/testing'
import { hold } from './hold.ts'

// Rehearsed, with no database to set up and no clock: the timer fires because the test fires it.
test('a seat nobody confirms in time is released', () =>
  Effect.runPromise(rehearse(
    hold,
    { at: DateTime.makeUnsafe('2026-11-08T10:00:00Z') },
    Effect.fnUntraced(function*(rehearsal) {
      yield* rehearsal.fire('expiry')
      expect(yield* rehearsal.send({ _tag: 'Confirm' })).toMatchObject({ _tag: 'Rejected' })
      expect(yield* rehearsal.projection).toEqual({ status: 'Released' })
    }),
  )))

// Launched on SQLite: the state is stored, and a retry of a request is answered as the first time.
test('a seat confirmed in time is confirmed once', () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const runtime = yield* launch()
    // A reply is kept a day, so a retry within it is answered as the first time.
    const holds = yield* runtime.deploy(hold, { keep: { millis: 86_400_000 } })
    yield* holds.create('seat-12', { requestId: 'hold-1' })
    const confirm = { requestId: 'confirm-1' }
    expect(yield* holds.send('seat-12', { _tag: 'Confirm' }, confirm)).toEqual({ _tag: 'Accepted' })
    expect(yield* holds.send('seat-12', { _tag: 'Confirm' }, confirm)).toEqual({ _tag: 'Accepted' })
    // A reading gives the projection, and the step that left it: the creation was the first, and `Confirm` the second.
    expect(yield* holds.read('seat-12')).toEqual({ step: 2, projection: { status: 'Confirmed' } })
  })).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' })))))
