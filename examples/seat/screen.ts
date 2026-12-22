/**
 * The screen of one hold, a program of effect-tea that runs in the browser. It follows the hold's projection while
 * it shows it, and sends `Confirm`. The entity alone decides what a hold is: the screen never works out a
 * projection, and reads it again after every message it sent.
 */
import { defect, program, reject, type Subscription, type Update } from '@fgaudo/effect-tea'
import * as Channel from 'effect/Channel'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import { HttpClient, HttpClientError } from 'effect/http'
import type { HttpApiClient } from 'effect/http-api'
import * as Opt from 'effect/Option'
import * as Predicate from 'effect/Predicate'
import * as Schedule from 'effect/Schedule'
import type { api } from './api.ts'
import type { Reading } from './schemas.ts'

/** The client of the boundary, derived from its contract: over HTTP in the page, and in memory in a rehearsal. */
export class Client extends Context.Service<Client, HttpApiClient.ForApi<typeof api>>()('examples/seat/Client') {}

/** The hold the screen shows, and a name of the screen no other screen bears, which names its requests. */
export type Flags = Readonly<{ hold: string; session: string }>

export type State = Readonly<{
  hold: string
  session: string
  /** How many messages the screen has sent, which numbers the next request. */
  sent: number
  seat:
    /** Nothing is known of the hold, or what was known is older than the last message sent. */
    | Readonly<{ _tag: 'Reading' }>
    | Readonly<{ _tag: 'Missing' }>
    | Readonly<{ _tag: 'Shown'; reading: Reading }>
    | Readonly<{ _tag: 'Confirming' }>
}>

export type Message =
  | Readonly<{ _tag: 'SeatRead'; reading: Reading | null }>
  /** A reading that waited was lost, so what the screen shows may be old. */
  | Readonly<{ _tag: 'ReadingLost' }>
  | Readonly<{ _tag: 'ConfirmClicked' }>
  /** The confirmation was answered, or the screen stopped asking: either way the hold is read again. */
  | Readonly<{ _tag: 'ConfirmEnded' }>

export type Command = Readonly<{ _tag: 'Confirm'; hold: string; requestId: string }>

/** The reading the screen waits for: the first past the step `after`, or the one that stands where it is null. */
export type Key = Readonly<{ hold: string; after: number | null }>

export const update: Update<State, Message, Command> = (message) => (state) => {
  switch (message._tag) {
    case 'SeatRead':
      // Nothing reads while a confirmation is under way, so no reading arrives then.
      return state.seat._tag === 'Confirming'
        ? defect('a reading arrived while a confirmation was under way')
        : {
          state: {
            ...state,
            seat: message.reading === null ? { _tag: 'Missing' } : { _tag: 'Shown', reading: message.reading },
          },
        }
    case 'ReadingLost':
      return state.seat._tag === 'Confirming'
        ? defect('a reading was lost while a confirmation was under way')
        : { state: { ...state, seat: { _tag: 'Reading' } } }
    case 'ConfirmClicked':
      return state.seat._tag === 'Shown' && state.seat.reading.projection.status === 'Held'
        ? {
          state: { ...state, sent: state.sent + 1, seat: { _tag: 'Confirming' } },
          // The request id is the screen's and the request's number, so a request sent again bears the same one.
          commands: [{ _tag: 'Confirm', hold: state.hold, requestId: `${state.session}/${state.sent}` }],
        }
        : reject
    case 'ConfirmEnded':
      // The reply says whether the message applied, and never what the hold became: the projection says it.
      return state.seat._tag === 'Confirming'
        ? { state: { ...state, seat: { _tag: 'Reading' } } }
        : defect('a confirmation ended while none was under way')
  }
}

/** How long the screen waits before it sends again a request that got no reply. */
const pause = '1 second'

/**
 * A request the network lost, or one the server failed for now, which the same request sent again may pass. The status
 * is read, since one the contract does not declare is a failure of the decoding. A request the server refuses is not
 * lost: a newer server no longer reads what this page sends.
 */
const lost = (error: unknown) =>
  Predicate.isTagged(error, 'ServiceUnavailable') ||
  (HttpClientError.isHttpClientError(error) &&
    (error.response === undefined
      ? HttpClient.isTransientError(error)
      : HttpClient.isTransientResponse(error.response)))

/** A confirmation with no reply yet: a lost one, or one to a hold that is suspended. */
const unanswered = (error: unknown) => lost(error) || Predicate.isTagged(error, 'Suspended')

/**
 * Ends with the reading its key waits for, whose step makes the next key. The boundary answers a reading past a step
 * once the hold has one. So the screen makes no request while the projection stands, and is shown a timer's firing as
 * its step commits.
 */
const next = ({ hold, after }: Key): Subscription<Message, Client> => {
  const reading = Effect.service(Client).pipe(
    Effect.flatMap((client) =>
      after === null
        ? client.holds.read({ params: { id: hold } })
        : client.holds.readAfter({ params: { id: hold, step: after } })
    ),
    Effect.map((reading): Message => ({ _tag: 'SeatRead', reading })),
  )
  return Channel.fromEffectDone(
    (after === null
      ? Effect.retry(reading, { schedule: Schedule.spaced(pause), while: lost })
      // A reading that waited and was lost ends too. The screen then asks for the reading that stands.
      : Effect.catchIf(reading, lost, () => Effect.succeed<Message>({ _tag: 'ReadingLost' }))).pipe(
        // An answer the contract does not decode comes from a deploy that broke the contract, and is no state of the
        // screen.
        Effect.orDie,
      ),
  )
}

/** How long a confirmation is sent again, and waited for: less than the boundary's `keep`. */
const patience = '30 seconds'

const confirm = ({ hold, requestId }: Command) =>
  Effect.service(Client).pipe(
    Effect.flatMap((client) =>
      client.holds.send({ params: { id: hold }, payload: { requestId, message: { _tag: 'Confirm' } } })
    ),
    Effect.flatMap((answer) =>
      // `Suspended` says the request has no reply yet, so the same request is sent again, as a lost one is.
      answer._tag === 'Suspended'
        ? Effect.fail(answer)
        : Effect.void
    ),
    Effect.retry({ schedule: Schedule.spaced(pause), while: unanswered }),
    Effect.orDie,
    // A request that got no reply in time is given up, and the reading that follows shows whether it applied.
    Effect.timeoutOrElse({ duration: patience, orElse: () => Effect.void }),
    Effect.as(Opt.some<Message>({ _tag: 'ConfirmEnded' })),
  )

/** What the page draws: a case for each thing the screen tells apart, with the message of its one control. */
export type Model =
  | Readonly<{ _tag: 'Reading' | 'Missing' | 'Confirming' | 'Confirmed' | 'Released' }>
  | Readonly<{ _tag: 'Held'; confirm: Message }>

export const screen = program<{
  state: State
  model: Model
  message: Message
  command: Command
  flags: Flags
  key: Key
}>().make({
  init: ({ hold, session }) => ({ state: { hold, session, sent: 0, seat: { _tag: 'Reading' } } }),
  update,
  runCommand: confirm,
  // Nothing is read while a confirmation is under way, and the reading after its reply waits for nothing. So the
  // screen shows a reading begun after the reply, and one begun before it never reaches `update`.
  subscriptions: ({ hold, seat }) => {
    switch (seat._tag) {
      case 'Reading':
        return [{ hold, after: null }]
      // The first step of a hold is its creation.
      case 'Missing':
        return [{ hold, after: 0 }]
      case 'Shown':
        return [{ hold, after: seat.reading.step }]
      case 'Confirming':
        return []
    }
  },
  listen: next,
  makeModel: ({ seat }) =>
    seat._tag !== 'Shown'
      ? { _tag: seat._tag }
      : seat.reading.projection.status === 'Held'
      ? { _tag: 'Held', confirm: { _tag: 'ConfirmClicked' } }
      : { _tag: seat.reading.projection.status },
})
