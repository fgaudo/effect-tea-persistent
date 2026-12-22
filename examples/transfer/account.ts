/**
 * An account that pays money into other accounts. Each payment leaves the balance at once, and an operation of the
 * account hands it to the receiver. A payment to an account that does not exist comes back.
 */
import * as Effect from 'effect/Effect'
import * as Match from 'effect/Match'
import * as Schema from 'effect/Schema'
import {
  defect,
  type Entities,
  Id,
  noWork,
  type Origin,
  operation,
  program,
  reference,
  reject,
  type Rejected,
  rejectWith,
  send,
} from '@fgaudo/effect-tea-persistent/program'

const Cents = Schema.Int.check(Schema.isGreaterThan(0))

// `Id` refuses an id that no account can have, before the money leaves the balance.
const Payment = Schema.Struct({ to: Id, cents: Cents })

const State = Schema.Struct({
  balance: Schema.Int,
  // The payment on its way, which has left the balance, or null for none.
  paying: Schema.NullOr(Payment),
})
type State = typeof State.Type

const Inbound = Schema.TaggedUnion({
  // The owner's.
  PayRequested: { to: Id, cents: Cents },
  // Another account's.
  Paid: { cents: Cents },
})

const Internal = Schema.TaggedUnion({ PaymentTaken: {}, NoSuchAccount: {} })
type Internal = typeof Internal.Type

const Operation = Schema.TaggedStruct('Pay', { to: Schema.String, cents: Cents })
type Operation = typeof Operation.Type

const Rejection = Schema.Literals(['NotEnough', 'PaymentUnderWay'])
type Rejection = typeof Rejection.Type

// The account names itself as a receiver, so the reference has the types of the program declared below.
const Account = reference<typeof account>('Account')

// The return type is written, as on any other runner that would send to `Account`. The types of the program hold the
// services its runners need, and services inferred from such a send would make the program's type depend on itself.
const pay = Effect.fn('Pay')(function*({ to, cents }: Operation): Effect.fn.Return<Internal, never, Entities> {
  const reply = yield* send(Account, to, { _tag: 'Paid', cents }, 'pay')
  return reply._tag === 'Accepted'
    ? { _tag: 'PaymentTaken' }
    : reply._tag === 'NotFound'
    ? { _tag: 'NoSuchAccount' }
    : yield* Effect.die('an account refused money')
})

// Its return type is written for the same reason: `update` would take the type of `Account` from it.
const isAccount = (from: Origin<null>): boolean => from._tag === 'Entity' && from.entity.name === Account.name

export const account = program({
  state: State,
  flags: Schema.Struct({ balance: Schema.Int }),
  inbound: Inbound,
  internal: Internal,
  operation: Operation,
  rejection: Rejection,
  projection: State,
})({
  name: 'Account',

  keys: ['pay'],

  init: ({ balance }) => ({ balance, paying: null }),

  update: (message, { from }) => (state) =>
    Match.value(message).pipe(
      Match.withReturnType<State | Rejected<Rejection>>(),
      Match.tagsExhaustive({
        PayRequested: ({ to, cents }) =>
          from._tag !== 'Caller'
            ? reject
            : state.paying !== null
            ? rejectWith('PaymentUnderWay')
            : cents > state.balance
            ? rejectWith('NotEnough')
            : { balance: state.balance - cents, paying: { to, cents } },

        // Money comes from an account alone, and is taken while a payment of this account's own is on its way.
        Paid: ({ cents }) =>
          isAccount(from) ? { ...state, balance: state.balance + cents } : reject,

        PaymentTaken: () => ({ ...state, paying: null }),

        NoSuchAccount: () =>
          state.paying === null
            ? defect('a payment came back that was not on its way')
            : { balance: state.balance + state.paying.cents, paying: null },
      }),
    ),

  work: ({ paying }) => (paying === null ? noWork : { pay: { _tag: 'Pay', ...paying } as const }),

  operations: { Pay: operation.atLeastOnce(pay) },

  project: (state) => state,
})
