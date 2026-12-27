/** The account's scenarios, rehearsed: accounts that pay each other, in one world. */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { rehearse } from '@fgaudo/effect-tea-persistent/testing'
import { account } from './account.ts'

const start = DateTime.makeUnsafe('2026-12-22T10:00:00Z')

test('two accounts that pay each other at once each take the money of the other', () =>
  Effect.runPromise(rehearse.together(start, (world) =>
    Effect.gen(function*() {
      const ann = yield* world.create(account, 'ann', { flags: { balance: 100 } })
      const bob = yield* world.create(account, 'bob', { flags: { balance: 50 } })
      expect(yield* ann.send({ _tag: 'PayRequested', to: 'bob', cents: 30 })).toEqual({ _tag: 'Accepted' })
      expect(yield* bob.send({ _tag: 'PayRequested', to: 'ann', cents: 50 })).toEqual({ _tag: 'Accepted' })
      // The money left each balance at once, before the other account took it.
      expect(yield* ann.projection).toEqual({ balance: 70, paying: { to: 'bob', cents: 30 } })
      yield* Effect.all([ann.run('pay'), bob.run('pay')], { concurrency: 'unbounded' })
      expect(yield* ann.projection).toEqual({ balance: 120, paying: null })
      expect(yield* bob.projection).toEqual({ balance: 30, paying: null })
    }))))

test('a payment run again after a crash is taken once', () =>
  Effect.runPromise(rehearse.together(start, (world) =>
    Effect.gen(function*() {
      const ann = yield* world.create(account, 'ann', { flags: { balance: 100 } })
      const bob = yield* world.create(account, 'bob', { flags: { balance: 0 } })
      yield* ann.send({ _tag: 'PayRequested', to: 'bob', cents: 30 })
      yield* ann.run('pay', { crash: true })
      expect(yield* ann.projection).toEqual({ balance: 70, paying: { to: 'bob', cents: 30 } })
      yield* ann.run('pay')
      expect(yield* ann.projection).toEqual({ balance: 70, paying: null })
      expect(yield* bob.projection).toEqual({ balance: 30, paying: null })
    }))))

test('a payment to an id that no account can have is refused, and the money stays', () =>
  Effect.runPromise(rehearse.together(start, (world) =>
    Effect.gen(function*() {
      const ann = yield* world.create(account, 'ann', { flags: { balance: 100 } })
      expect(Exit.isFailure(yield* Effect.exit(ann.send({ _tag: 'PayRequested', to: '', cents: 30 })))).toBe(true)
      expect(yield* ann.projection).toEqual({ balance: 100, paying: null })
    }))))

test('a payment to an account that does not exist comes back', () =>
  Effect.runPromise(rehearse.together(start, (world) =>
    Effect.gen(function*() {
      const ann = yield* world.create(account, 'ann', { flags: { balance: 100 } })
      yield* ann.send({ _tag: 'PayRequested', to: 'zoe', cents: 30 })
      yield* ann.run('pay')
      expect(yield* ann.projection).toEqual({ balance: 100, paying: null })
    }))))
