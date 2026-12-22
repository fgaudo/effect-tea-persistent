import * as Duration from 'effect/Duration'
import * as Schema from 'effect/Schema'
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSecurity } from 'effect/http-api'
import { Answer, Id } from '@fgaudo/effect-tea-persistent/program'
import {
  CourierMessage,
  CustomerMessage,
  LateCursor,
  LatePage,
  Opening,
  Reading,
  Refusal,
  requestOf,
  StaffMessage,
} from './schemas.ts'

/** How long the server holds a request that waits for a change, before it answers with the reading that stands. */
export const patience = Duration.seconds(25)

/** The database cannot answer now, and may have applied the request: the caller sends the same request again. */
export class TryAgain extends Schema.TaggedError<TryAgain>()('TryAgain', {}, { httpApiStatus: 503 }) {}
export class NoSuchParcel extends Schema.TaggedError<NoSuchParcel>()('NoSuchParcel', {}, { httpApiStatus: 404 }) {}
export class NoSuchDepot extends Schema.TaggedError<NoSuchDepot>()('NoSuchDepot', {}, { httpApiStatus: 422 }) {}
export class Unauthorized extends Schema.TaggedError<Unauthorized>()('Unauthorized', {}, { httpApiStatus: 401 }) {}

/** Each group but the customers' has a key of its own, which its callers bear. */
export class GroupKey extends HttpApiMiddleware.Service<GroupKey>()('parcel/GroupKey', {
  security: { bearer: HttpApiSecurity.bearer },
  error: Unauthorized,
}) {}

const ofParcel = { params: { id: Id } }
const answered = { success: Answer(Refusal), error: TryAgain }

// A customer needs no key: the parcel's id is a secret that its customer drew.
const customers = HttpApiGroup.make('customers').add(
  HttpApiEndpoint.post('open', '/parcels', {
    payload: Opening,
    success: Schema.Struct({ id: Id }),
    error: [NoSuchDepot, TryAgain],
  }),
  // Given the step a caller holds, the answer waits until the parcel has changed.
  HttpApiEndpoint.get('follow', '/parcels/:id', {
    ...ofParcel,
    query: { after: Schema.optionalKey(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))) },
    success: Reading,
    error: [NoSuchParcel, TryAgain],
  }),
  HttpApiEndpoint.post('tell', '/parcels/:id/messages', {
    ...ofParcel,
    payload: requestOf(CustomerMessage),
    ...answered,
  }),
)

const couriers = HttpApiGroup.make('couriers').add(
  HttpApiEndpoint.post('tell', '/couriers/parcels/:id/messages', {
    ...ofParcel,
    payload: requestOf(CourierMessage),
    ...answered,
  }),
).middleware(GroupKey)

const staff = HttpApiGroup.make('staff').add(
  HttpApiEndpoint.post('tell', '/staff/parcels/:id/messages', {
    ...ofParcel,
    payload: requestOf(StaffMessage),
    ...answered,
  }),
  HttpApiEndpoint.get('late', '/staff/late', {
    query: { after: Schema.optionalKey(Schema.fromJsonString(LateCursor)) },
    success: LatePage,
    error: TryAgain,
  }),
).middleware(GroupKey)

const operator = HttpApiGroup.make('operator').add(
  HttpApiEndpoint.get('stuck', '/operator/stuck', {
    success: Schema.Array(Schema.Struct({ id: Id, since: Schema.String, cause: Schema.String })),
    error: TryAgain,
  }),
  HttpApiEndpoint.get('show', '/operator/parcels/:id', {
    ...ofParcel,
    success: Schema.Json,
    error: [NoSuchParcel, TryAgain],
  }),
  HttpApiEndpoint.post('resume', '/operator/parcels/:id/resume', {
    ...ofParcel,
    success: Schema.Struct({
      answer: Schema.Literals(['Resumed', 'StillSuspended', 'NotSuspended', 'NotFound']),
      cause: Schema.NullOr(Schema.String),
    }),
    error: TryAgain,
  }),
  HttpApiEndpoint.post('reindex', '/operator/reindex', {
    success: Schema.Struct({
      written: Schema.Int,
      failed: Schema.Array(Schema.Struct({ id: Schema.String, cause: Schema.String })),
    }),
    error: TryAgain,
  }),
).middleware(GroupKey)

export const Api = HttpApi.make('parcel').add(customers, couriers, staff, operator).prefix('/api')
