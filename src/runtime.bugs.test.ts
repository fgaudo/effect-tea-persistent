/**
 * The open bugs of the runtime and of the machine under it, by the number each has in `docs/bugs.md`. The fix of a bug
 * moves its test to the file of the tests of what it fixes.
 */
import { expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { type Json, noWork, operation, program } from './program.ts'
import { launch } from './runtime.ts'
import { clientOf, quiet, quietly } from './runtime.test_shared.ts'

/** Shows what a service of another company answered, as it came. */
const fetched = (answer: Json) =>
  program({
    state: Schema.Struct({ answer: Schema.Json }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Ping', {}),
    internal: Schema.TaggedStruct('Fetched', { answer: Schema.Json }),
    operation: Schema.TaggedStruct('Fetch', {}),
    projection: Schema.Json,
  })({
    name: 'Fetched',
    keys: ['fetch'],
    init: () => ({ answer: null }),
    update: (message) => (state) => message._tag === 'Ping' ? state : { answer: message.answer },
    work: ({ answer }) => (answer === null ? { fetch: { _tag: 'Fetch' } as const } : noWork),
    operations: { Fetch: operation(() => Effect.succeed({ _tag: 'Fetched', answer } as const)) },
    project: ({ answer }) => answer,
  })

const nested = (depth: number): Json => {
  let json: Json = 1
  for (let at = 0; at < depth; at++) json = { a: json }
  return json
}

// 185
// `shownOf` computes `canonical` outside `byProgram`, so a projection too deep for `ordered`, and not for its schema, is
// thrown as the runtime's and not as a defect. The end stays a fact of the process, and each later step throws again.
test.failing('a projection too deep to compare suspends its entity, as one too deep to encode does', () =>
  Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const told: Array<string> = []
      for (const depth of [10, 18_000, 40_000]) {
        const outcome = yield* Effect.scoped(Effect.gen(function*() {
          const runtime = yield* launch()
          const handle = yield* runtime.deploy(fetched(nested(depth)), { keep: 'forever' })
          yield* handle.create('f', { requestId: 'creation' })
          yield* quiet
          const answer = yield* Effect.exit(handle.send('f', { _tag: 'Ping' }, { requestId: 'ping' }))
          return answer._tag === 'Success' ? answer.value._tag : 'the call dies'
        })).pipe(Effect.provide(clientOf('sqlite')))
        told.push(`${depth}: ${outcome}`)
      }
      expect(told).toEqual(['10: Accepted', '18000: Suspended', '40000: Suspended'])
    })).pipe(quietly),
  ), 60_000)
