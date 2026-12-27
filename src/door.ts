/**
 * The door of a transaction that `runtime.transaction` opens. Its calls and its readings pass it one at a time. The
 * end of the body shuts it behind the call under way, before the commit or the rollback. The client tells no one that its
 * transaction is about to end, and a call that a fiber left behind would else be stored in part.
 */
import * as Cause from 'effect/Cause'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Semaphore from 'effect/Semaphore'
import type { SqlClient } from 'effect/sql'
import { defect } from './program.ts'

/** What the calls of a transaction joined. `fell` hears what a call or a reading that did not end well ended by. */
type Joining = { readonly fell: (cause: Cause.Cause<unknown>) => void }

export type Door<J extends Joining> = {
  open: boolean
  readonly turn: Semaphore.Semaphore
  /** Dies once the body has failed, and so ends the call under way. */
  readonly cut: Deferred.Deferred<never>
  /** Why a call was undone or a reading failed, or null. The rows that another fiber wrote beside the call went with it. */
  undone: Cause.Cause<never> | null
  /** What the calls joined, as the process knows it. A transaction within another shares that of the outer one. */
  readonly joined: J
}

/** Each door, by what the client holds its transaction by. A savepoint of the client's is held by another, with no door. */
const doors = new WeakMap<object, Door<any>>()

/**
 * The door of the transaction of `sql` that the caller runs within, or null where it runs within none. One that the
 * client's `withTransaction` opened has no door, so a call within it is its caller's defect.
 */
export const doorOf = <J extends Joining>(sql: SqlClient.SqlClient): Effect.Effect<Door<J> | null> =>
  Effect.map(Effect.serviceOption(sql.transactionService), (open) =>
    Option.isNone(open) ? null : doors.get(open.value) ??
      defect(`the call runs within a transaction of the client that the runtime's 'transaction' did not open`))

/**
 * Runs `reading` in its turn among the calls of the transaction that the caller runs within, so that it reads no call in
 * part, and as it is where no door leads to one. One that dies, that fails or that is given up fails the transaction, as
 * a call does. It undid nothing, but PostgreSQL refuses the rest of a transaction whose statement was given up. So one
 * rule holds on both databases, and a rehearsal, which runs on SQLite, fails where the server would.
 */
export const inTurn = <A>(sql: SqlClient.SqlClient, reading: Effect.Effect<A>): Effect.Effect<A> =>
  Effect.flatMap(Effect.serviceOption(sql.transactionService), (open) => {
    const door = Option.isSome(open) ? doors.get(open.value) : undefined
    return door === undefined
      ? reading
      : passing(door, undoing(door, reading))
  })

/** `call`, a call or a reading behind `door`, which fails the transaction where it does not end well. */
export const undoing = <A, E, R>(door: Door<any>, call: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.onError(call, (cause) =>
    Effect.sync(() => {
      door.undone ??= cause as Cause.Cause<never>
      door.joined.fell(cause)
    }))

/** Runs `call` once its turn comes. It is refused once the door is shut, and given up once the body has failed. */
export const passing = <A, E, R>(door: Door<any>, call: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  door.turn.withPermit(Effect.suspend(() =>
    door.open
      ? Effect.raceFirst(call, Deferred.await(door.cut))
      : defect('the call outlives the transaction that it runs within')))

/**
 * Runs `body` behind a door of its own, in the transaction of `sql` that is open. Once it ends with the door shut, no
 * call is under way and none begins. A body that gave a value waits for the call under way, and its caller may give that
 * wait up. One that failed gives the call up. A body of which a call was undone fails too, though it handled the failure.
 */
export const behind = <J extends Joining, A, E, R>(sql: SqlClient.SqlClient, joined: J, body: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.flatMap(Effect.serviceOption(sql.transactionService), (level) => {
    const door: Door<J> = { open: true, turn: Semaphore.makeUnsafe(1), cut: Deferred.makeUnsafe(), undone: null, joined }
    doors.set(Option.getOrThrow(level), door)
    const shut = Effect.sync(() => void (door.open = false))
    const whole = Effect.suspend(() =>
      door.undone === null
        ? Effect.void
        : Cause.hasInterruptsOnly(door.undone)
        ? defect('a call or a reading was given up within a transaction, which is undone with it: give up a transaction of its own')
        : Effect.failCause(door.undone))
    return Effect.onError(
      Effect.tap(body, () => Effect.andThen(door.turn.withPermit(shut), whole)),
      () =>
        shut.pipe(
          Effect.andThen(Deferred.die(door.cut, new Error('the transaction that the call ran within has failed'))),
          Effect.andThen(door.turn.withPermit(Effect.void)),
        ),
    )
  })
