/**
 * The boundary of the holds: the contract of `api.ts`, implemented on the holds' handle. It authenticates nobody,
 * since a hold takes no sender.
 */
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import { HttpApiBuilder, HttpApiError } from 'effect/http-api'
import type { Handle, TypesOf, Unavailable } from '@fgaudo/effect-tea-persistent'
import { api } from './api.ts'
import type { hold } from './hold.ts'

/** The three calls of the holds' handle that the boundary makes. */
export class Holds
  extends Context.Service<Holds, Pick<Handle<TypesOf<typeof hold>>, 'read' | 'readAfter' | 'send'>>()('examples/seat/Holds')
{}

/** A call the database failed for now is the contract's `503`, and the screen sends its request again. */
const answered = <A>(call: Effect.Effect<A, Unavailable>) =>
  Effect.catchTag(call, 'Unavailable', () => Effect.fail(new HttpApiError.ServiceUnavailable()))

export const boundary = HttpApiBuilder.group(
  api,
  'holds',
  Effect.fnUntraced(function*(handlers) {
    const holds = yield* Holds
    return handlers.handleAll({
      read: ({ params }) => answered(holds.read(params.id)),
      // A reading that waits ends when its caller leaves, since the server interrupts the request of a closed
      // connection.
      readAfter: ({ params }) => answered(holds.readAfter(params.id, params.step)),
      // The runtime's answer is the contract's, tag for tag, so the boundary maps no answer.
      send: ({ params, payload }) =>
        answered(holds.send(params.id, payload.message, { requestId: payload.requestId })),
    })
  }),
)
