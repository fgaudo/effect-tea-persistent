/**
 * The contract between the screen and the boundary, declared once from the hold's schemas. The boundary implements
 * it on the holds' handle, and the screen derives its client from it, so a request the screen encodes is one the
 * boundary decodes.
 */
import { HttpApi, HttpApiEndpoint, HttpApiError, HttpApiGroup } from 'effect/http-api'
import * as Schema from 'effect/Schema'
import { Answer, Id, RequestId } from '@fgaudo/effect-tea-persistent/program'
import { Confirm, Seat } from './schemas.ts'

/**
 * How long a caller may send a request again and be answered as the first time. The boundary keeps each reply that
 * long, and the screen stops sending a request again sooner.
 */
export const keep = { millis: 60_000 } as const

/**
 * The step of a reading, as the address of a request holds it: a non-negative integer, which `readAfter` of a handle
 * takes.
 */
const Step = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))

/** What a caller is given of a hold: its projection, with the step that left it. */
const Reading = Schema.Struct({ step: Schema.Number, projection: Seat })

/** The boundary's `503`: its database failed the request for now, and the same request may be answered later. */
const error = HttpApiError.ServiceUnavailable

export const api = HttpApi.make('seat').add(
  HttpApiGroup.make('holds')
    // The hold as it stands, or null where there is no such hold.
    .add(HttpApiEndpoint.get('read', '/holds/:id', {
      params: { id: Id },
      success: Schema.NullOr(Reading),
      error,
    }))
    // The hold once its step is past the one given. The request waits until then.
    .add(HttpApiEndpoint.get('readAfter', '/holds/:id/after/:step', {
      params: { id: Id, step: Step },
      success: Reading,
      error,
    }))
    // An inbound message, under the request id its caller chose.
    .add(HttpApiEndpoint.post('send', '/holds/:id/messages', {
      params: { id: Id },
      payload: Schema.Struct({ requestId: RequestId, message: Confirm }),
      // A hold rejects with no reason, so the reason of a rejection is null.
      success: Answer(),
      error,
    })),
)
