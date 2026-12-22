/**
 * The bug open in the types of a declaration, by its number in `docs/bugs.md`. Each `@ts-expect-error` stands where
 * the compiler refuses a program it should take, so `bun run typecheck` fails once the bug is fixed.
 */
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { noWork, operation, program, reference, send } from './program.ts'

const Internal = Schema.TaggedStruct('Sent', {})
const Operation = Schema.TaggedStruct('Pay', { to: Schema.String })

// Bug 158. An account pays into another account. Two programs that send to each other are refused the same way.
// @ts-expect-error the type of the reference is that of the program, which holds its runners' services
const Account = reference<typeof account>('Account')

// @ts-expect-error the services of the runner hold the type of the reference
const pay = Effect.fn('Pay')(function*({ to }: typeof Operation.Type) {
  // @ts-expect-error the reply has the type of the reference
  const reply = yield* send(Account, to, { _tag: 'Paid' }, 'pay')
  return reply._tag === 'Accepted' ? { _tag: 'Sent' } satisfies typeof Internal.Type : yield* Effect.die('refused')
})

// @ts-expect-error the type of the program holds the services of the runner
const account = program({
  state: Schema.Struct({ to: Schema.NullOr(Schema.String) }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Paid', {}),
  internal: Internal,
  operation: Operation,
  projection: Schema.Null,
})({
  name: 'Account',
  keys: ['pay'],
  init: () => ({ to: null }),
  update: () => (state) => state,
  work: ({ to }) => (to === null ? noWork : { pay: { _tag: 'Pay', to } as const }),
  operations: { Pay: operation(pay) },
  project: () => null,
})

test('a program whose operation sends to its own kind is declared', () => {
  expect(account.name).toBe('Account')
})
