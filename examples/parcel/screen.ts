import * as Channel from 'effect/Channel'
import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Schedule from 'effect/Schedule'
import * as Schema from 'effect/Schema'
import { defect, program, reject, type Subscription, type Update } from '@fgaudo/effect-tea'
import type { Answer } from '@fgaudo/effect-tea-persistent/program'
import { Address, type CustomerMessage, type ParcelView, type Reading, type Refusal, type Status } from './schemas.ts'

/** The server did not answer: a request may have been applied, or not. */
export class Unreachable extends Data.TaggedError('Unreachable')<{}> {}

export type Request = { readonly requestId: string; readonly message: CustomerMessage }

/** The server, as the screen sees it. */
export class ParcelClient extends Context.Service<ParcelClient, {
  /** The reading after a step, or the one that stands. Null for no such parcel. */
  readonly follow: (parcel: string, after: number | null) => Effect.Effect<Reading | null, Unreachable>
  readonly tell: (parcel: string, request: Request) => Effect.Effect<Answer<Refusal>, Unreachable>
}>()('parcel/ParcelClient') {}

type Sending = Data.TaggedEnum<{
  Idle: {}
  Sending: { readonly request: Request }
  // Kept with its request id, so that sending it again applies it once.
  Unanswered: { readonly request: Request }
  Refused: { readonly reason: Refusal | null }
}>

type State = {
  readonly parcel: string
  /** Drawn anew by each page, so that no two pages give one request id. */
  readonly visit: string
  readonly requests: number
  readonly shown: Data.TaggedEnum<{
    Loading: {}
    Missing: {}
    // Not connected, the reading may be old, and the page says so.
    Read: { readonly reading: Reading; readonly connected: boolean }
  }>
  readonly address: string
  readonly token: string
  readonly sending: Sending
}

export type Message = Data.TaggedEnum<{
  Read: { readonly reading: Reading }
  NotFound: {}
  ConnectionLost: {}
  AddressTyped: { readonly value: string }
  TokenTyped: { readonly value: string }
  CorrectClicked: {}
  // The address and the price are those drawn beside the button.
  AcceptClicked: { readonly address: string; readonly priceInCents: number }
  SendAgainClicked: {}
  Answered: { readonly answer: Answer<Refusal> }
  AnswerLost: {}
}>

type Command = { readonly _tag: 'Tell'; readonly parcel: string; readonly request: Request }

type Key = { readonly _tag: 'Follow'; readonly parcel: string; readonly after: number | null }

const ended: ReadonlySet<Status> = new Set<Status>(['Delivered', 'Cancelled', 'Failed'])

const isAddress = Schema.is(Address)

const viewOf = (state: State): ParcelView | null => state.shown._tag === 'Read' ? state.shown.reading.projection : null

// One request at a time: the next one waits for the answer to the last.
const mayAsk = ({ sending }: State) => sending._tag === 'Idle' || sending._tag === 'Refused'

const canCorrect = (state: State) =>
  mayAsk(state) && viewOf(state)?.canCorrectAddress === true && isAddress(state.address.trim())

const canAccept = (state: State) => mayAsk(state) && viewOf(state)?.canAccept === true && state.token !== ''

const ask = (state: State, message: CustomerMessage) => {
  const request = { requestId: `${state.visit}/${state.requests}`, message }
  return {
    state: { ...state, requests: state.requests + 1, sending: { _tag: 'Sending', request } },
    commands: [{ _tag: 'Tell', parcel: state.parcel, request }],
  } as const
}

const update: Update<State, Message, Command> = (message) => (state) => {
  switch (message._tag) {
    case 'Read':
      return { state: { ...state, shown: { _tag: 'Read', reading: message.reading, connected: true } } }
    case 'NotFound':
      return { state: { ...state, shown: { _tag: 'Missing' } } }
    case 'ConnectionLost':
      return state.shown._tag === 'Read'
        ? { state: { ...state, shown: { ...state.shown, connected: false } } }
        : defect('a reading that waits was lost while none was shown')
    case 'AddressTyped':
      return { state: { ...state, address: message.value } }
    case 'TokenTyped':
      return { state: { ...state, token: message.value } }
    case 'CorrectClicked':
      return canCorrect(state) ? ask(state, { _tag: 'AddressCorrected', address: state.address.trim() }) : reject
    case 'AcceptClicked':
      return canAccept(state)
        ? ask(state, {
          _tag: 'PriceAccepted',
          address: message.address,
          priceInCents: message.priceInCents,
          paymentToken: state.token,
        })
        : reject
    case 'SendAgainClicked':
      return state.sending._tag === 'Unanswered'
        ? {
          state: { ...state, sending: { _tag: 'Sending', request: state.sending.request } },
          commands: [{ _tag: 'Tell', parcel: state.parcel, request: state.sending.request }],
        }
        : reject
    case 'Answered': {
      if (state.sending._tag !== 'Sending') return defect('an answer came while nothing was being sent')
      switch (message.answer._tag) {
        case 'Accepted':
          return { state: { ...state, sending: { _tag: 'Idle' }, address: '' } }
        case 'Rejected':
          return { state: { ...state, sending: { _tag: 'Refused', reason: message.answer.reason } } }
        case 'NotFound':
          return { state: { ...state, sending: { _tag: 'Refused', reason: null } } }
        // The parcel waits for the operator, and takes the same request once it is resumed.
        case 'Suspended':
          return { state: { ...state, sending: { _tag: 'Unanswered', request: state.sending.request } } }
      }
    }
    case 'AnswerLost':
      return state.sending._tag === 'Sending'
        ? { state: { ...state, sending: { _tag: 'Unanswered', request: state.sending.request } } }
        : defect('an answer was lost while nothing was being sent')
  }
}

const statusText: Record<Status, string> = {
  Pricing: 'Asking the carrier for a price…',
  Priced: 'Ready to be accepted.',
  BuyingLabel: 'Buying the shipping label…',
  WaitingForDepot: 'Waiting for a place in the depot.',
  BookingCourier: 'Booking a courier…',
  CourierUnknown: 'Our staff is calling the courier company.',
  AwaitingPickup: 'A courier will pick it up within a day.',
  Late: 'The courier is late.',
  PickedUp: 'On its way.',
  Delivered: 'Delivered.',
  Cancelled: 'Cancelled.',
  Failed: 'We cannot send it.',
}

const noticeOf = ({ sending }: State) => {
  switch (sending._tag) {
    case 'Idle':
      return ''
    case 'Sending':
      return 'Sending…'
    case 'Unanswered':
      return 'No answer yet. It is safe to send it again.'
    case 'Refused':
      return sending.reason === 'PriceChanged'
        ? 'The price has changed since you saw it. Look at the new one.'
        : 'This no longer applies to the parcel.'
  }
}

const makeModel = (state: State) => {
  if (state.shown._tag !== 'Read') return { _tag: state.shown._tag } as const
  const { projection: view } = state.shown.reading
  return {
    _tag: 'Parcel',
    status: view.failure === null ? statusText[view.status] : `${statusText[view.status]} ${view.failure}`,
    address: view.address,
    price: view.priceInCents === null ? 'No price yet' : `€ ${(view.priceInCents / 100).toFixed(2)}`,
    connection: state.shown.connected ? '' : 'No connection. What you see may be old.',
    notice: noticeOf(state),
    sendAgain: state.sending._tag === 'Unanswered' ? { _tag: 'SendAgainClicked' } as const : null,
    correction: view.canCorrectAddress
      ? {
        value: state.address,
        typed: { _tag: 'AddressTyped' } as const,
        send: canCorrect(state) ? { _tag: 'CorrectClicked' } as const : null,
      }
      : null,
    acceptance: view.canAccept && view.priceInCents !== null
      ? {
        value: state.token,
        typed: { _tag: 'TokenTyped' } as const,
        send: canAccept(state)
          ? { _tag: 'AcceptClicked', address: view.address, priceInCents: view.priceInCents } as const
          : null,
      }
      : null,
  } as const
}
export type Model = ReturnType<typeof makeModel>

const tell = ({ parcel, request }: Command) =>
  Effect.flatMap(ParcelClient, (client) => client.tell(parcel, request)).pipe(
    Effect.retry({ schedule: Schedule.exponential('500 millis'), times: 3 }),
    Effect.match({
      onSuccess: (answer): Message => ({ _tag: 'Answered', answer }),
      onFailure: (): Message => ({ _tag: 'AnswerLost' }),
    }),
    Effect.asSome,
  )

const reconnecting = Schedule.min([Schedule.exponential('500 millis'), Schedule.spaced('30 seconds')])

// Ends with the first reading past the one the page shows, which starts the next subscription. The server holds each
// request until the parcel changes, or for its patience, and gives then the same step again.
const next = ({ parcel, after }: Key): Subscription<Message, ParcelClient> => {
  const reading = Effect.flatMap(ParcelClient, (client) => client.follow(parcel, after)).pipe(
    Effect.repeat({ while: (reading) => reading !== null && reading.step === after }),
    Effect.map((reading): Message => reading === null ? { _tag: 'NotFound' } : { _tag: 'Read', reading }),
  )
  // A reading that waited and was lost ends too, so that the page says it. The page then asks for the reading that
  // stands, and asks until it is answered.
  return Channel.fromEffectDone(
    after === null
      ? Effect.orDie(Effect.retry(reading, reconnecting))
      : Effect.orElseSucceed(reading, (): Message => ({ _tag: 'ConnectionLost' })),
  )
}

/** The customer's page, which follows one parcel, corrects its address and accepts its price. */
export const screen = program<{
  state: State
  message: Message
  command: Command
  key: Key
  model: Model
  flags: { readonly parcel: string; readonly visit: string }
}>().make({
  init: ({ parcel, visit }) => ({
    state: { parcel, visit, requests: 0, shown: { _tag: 'Loading' }, address: '', token: '', sending: { _tag: 'Idle' } },
  }),
  update,
  makeModel,
  runCommand: tell,
  subscriptions: ({ parcel, shown }) => {
    switch (shown._tag) {
      case 'Loading':
        return [{ _tag: 'Follow', parcel, after: null }]
      case 'Missing':
        return []
      case 'Read':
        return ended.has(shown.reading.projection.status)
          ? []
          : [{ _tag: 'Follow', parcel, after: shown.connected ? shown.reading.step : null }]
    }
  },
  listen: next,
})
