/** The lease's scenarios, rehearsed: the lease alone, with the test answering for the room, and the two together. */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import { reject } from '@fgaudo/effect-tea-persistent/program'
import { rehearse } from '@fgaudo/effect-tea-persistent/testing'
import { lease, type Sender } from './lease.ts'
import { room } from './room.ts'

const at = DateTime.makeUnsafe('2026-12-01T10:00:00Z')
const ann: Sender = { _tag: 'Tenant', id: 'ann' }
const office: Sender = { _tag: 'Office' }
const flags = { tenant: 'ann', room: 'r-7', code: '1234', endsAt: DateTime.add(at, { days: 30 }) }
const start = { flags, sender: office, at }
const codeOf = (code: string) => ({ _tag: 'CodeChanged', code }) as const

test('a code changed twice while the lock is being told is told once more, and last', () =>
  Effect.runPromise(rehearse(
    lease,
    start,
    Effect.fnUntraced(function*(rehearsal) {
      yield* rehearsal.send(codeOf('1111'), { sender: ann })
      const first = yield* rehearsal.pending('lock')
      expect(yield* rehearsal.send(codeOf('2222'), { sender: ann })).toEqual({ _tag: 'Accepted' })
      expect(yield* rehearsal.send(codeOf('3333'), { sender: ann })).toEqual({ _tag: 'Accepted' })
      // The lock is still being told the first code: an operation under way may not change.
      expect(yield* rehearsal.pending('lock')).toEqual(first)
      yield* rehearsal.answer('lock', { _tag: 'LockTold' })
      expect((yield* rehearsal.pending('lock')).work).toMatchObject({ code: '3333' })
      yield* rehearsal.answer('lock', { _tag: 'LockTold' })
      expect(yield* rehearsal.underWay('lock')).toBeNull()
      expect((yield* rehearsal.projection).lockIsCurrent).toBe(true)
    }),
  )))

test('a lease that ends while the lock is being told a code gives the room back afterwards', () =>
  Effect.runPromise(rehearse.together(
    at,
    Effect.fnUntraced(function*(world) {
      const r7 = yield* world.create(room, 'r-7', { flags: { letting: { lease: 'l-1', code: '1234' } }, sender: 'Office' })
      const l1 = yield* world.create(lease, 'l-1', start)
      yield* l1.send(codeOf('1111'), { sender: ann })
      yield* l1.fire('end')
      expect(yield* r7.state).toEqual({ _tag: 'Let', lease: 'l-1', code: '1234' })
      yield* l1.run('lock')
      expect(yield* r7.state).toEqual({ _tag: 'Let', lease: 'l-1', code: '1111' })
      // The process dies after the room was told, and before the lease knows: the room is told once.
      yield* l1.run('lock', { crash: true })
      expect(yield* r7.state).toEqual({ _tag: 'Vacant' })
      yield* l1.run('lock')
      expect(yield* l1.projection).toMatchObject({ status: 'Ended', lockIsCurrent: true })
    }),
  )))

test('only the tenant changes the code, and only until the end', () =>
  Effect.runPromise(rehearse(
    lease,
    start,
    Effect.fnUntraced(function*(rehearsal) {
      expect(yield* rehearsal.send(codeOf('1111'), { sender: { _tag: 'Tenant', id: 'bob' } })).toMatchObject({ _tag: 'Rejected' })
      yield* rehearsal.advance({ days: 30 })
      expect(yield* rehearsal.send(codeOf('1111'), { sender: ann })).toMatchObject({ _tag: 'Rejected' })
      expect(lease.init(flags, { at, from: { _tag: 'Caller', sender: ann } })).toBe(reject)
    }),
  )))

test('a room takes the code of its own lease alone', () =>
  Effect.runPromise(rehearse(
    room,
    { flags: { letting: { lease: 'l-1', code: '1234' } }, sender: 'Office', at },
    Effect.fnUntraced(function*(rehearsal) {
      const set = { _tag: 'CodeSet', code: null } as const
      expect(yield* rehearsal.sendFrom(set, { name: 'Lease', id: 'l-2' })).toMatchObject({ _tag: 'Rejected' })
      expect(yield* rehearsal.send(set, { sender: 'Office' })).toMatchObject({ _tag: 'Rejected' })
      expect(yield* rehearsal.sendFrom(set, { name: 'Lease', id: 'l-1' })).toEqual({ _tag: 'Accepted' })
    }),
  )))
