import * as DateTime from 'effect/DateTime'
import type * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import type { Handle, TypesOf } from '@fgaudo/effect-tea-persistent'
import type { depot } from './depot.ts'
import type { parcel, Sender } from './parcel.ts'
import type { LateCursor, Opening } from './schemas.ts'

/** What each protocol asks of the parcels. Nothing of HTTP is here. */

export type Parcels = Handle<TypesOf<typeof parcel>>
export type Depots = Handle<TypesOf<typeof depot>>
type Inbound = Parameters<Parcels['send']>[1]

/** Opens a parcel under the id its customer drew, so that an opening sent again opens no second parcel. */
export const open = (parcels: Parcels, depots: Depots) =>
  Effect.fn('open')(function*({ id, weightInGrams, address, depot }: Opening) {
    if ((yield* depots.read(depot)) === null) return 'NoSuchDepot'
    yield* parcels.create(id, { flags: { id, weightInGrams, address, depot }, requestId: id, sender: 'Customer' })
    return 'Opened'
  })

/** Gives a parcel a message. The request id holds the sender, so that no caller is given the answer of another. */
export const tell =
  (parcels: Parcels, sender: Sender) =>
  <Message extends Inbound>(id: string, request: { readonly requestId: string; readonly message: Message }) =>
    parcels.send(id, request.message, { requestId: `${sender}:${request.requestId}`, sender })

/**
 * The reading after the step a caller holds, or the one that stands once the patience is over. A caller that holds
 * no step is given the reading that stands, at once.
 */
export const follow = (parcels: Parcels, patience: Duration.Input) =>
  Effect.fn('follow')(function*(id: string, after: number | undefined) {
    if (after === undefined) return yield* parcels.read(id)
    const next = yield* parcels.readAfter(id, after).pipe(Effect.timeoutOption(patience))
    return Option.isSome(next) ? next.value : yield* parcels.read(id)
  })

/** A page of the late parcels, the longest late first, and where the next page starts. */
export const latePage = (parcels: Parcels, limit: number) =>
  Effect.fn('latePage')(function*(after: LateCursor | undefined) {
    const rows = yield* parcels.query({
      where: [{ index: 'lateSince', is: '<>', value: null }],
      order: { index: 'lateSince' },
      limit,
      after: after && { id: after.id, indexes: { lateSince: after.lateSince } },
    })
    const late = rows.flatMap(({ id, projection: { address, depot, lateSince } }) =>
      lateSince === null ? [] : [{ id, address, depot, lateSince }]
    )
    const last = late.at(-1)
    return {
      parcels: late,
      next: last === undefined || late.length < limit ? null : { id: last.id, lateSince: last.lateSince },
    }
  })

/** The parcels stopped by a defect of the program, the longest stopped first, each with its cause. */
export const stuck = (parcels: Parcels) =>
  Effect.map(parcels.suspended, (suspended) =>
    suspended.map(({ id, since, cause }) => ({ id, since: DateTime.formatIso(since), cause })))

/** All that is stored of one parcel, as JSON, or null for no such parcel. */
export const show = (parcels: Parcels) => (id: string) =>
  Effect.map(parcels.inspect(id), (stored) =>
    stored && Schema.decodeSync(Schema.fromJsonString(Schema.Json))(JSON.stringify(stored)))

export const resume = (parcels: Parcels) => (id: string) =>
  Effect.map(parcels.resume(id), (answer) => ({
    answer: answer._tag,
    cause: answer._tag === 'StillSuspended' ? answer.cause : null,
  }))
