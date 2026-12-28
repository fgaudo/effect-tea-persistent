/**
 * The scenario that writes the files of `stored/`: one program, and two launches that leave a row in every form that the
 * runtime writes, by a clock and an id of the database that are the test's. A test of `runtime.stored.test.ts` fails where
 * a form is left out. What a later release adds is played by an entity of a new id, which sends to none of these, since an
 * older file is compared with the last one by the entities that both hold. The test that opens a file as a user looks at
 * the entities of the first file, so a new one has a test of its own there.
 */
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import {
  type Answer,
  create,
  type Creation,
  defect,
  type Entities,
  type IdempotencyKey,
  index,
  key,
  operation,
  program,
  type Reference,
  reject,
  rejectWith,
  send,
  timer,
  type TypesOf,
} from './program.ts'
import type { Release } from './runtime.test_release.ts'
import { quiet } from './runtime.test_shared.ts'

/** A text that no statement of PostgreSQL reads in a JSON: it holds U+0000 and half of a pair of surrogates. */
export const odd = 'a\u0000b\ud800c'

/** An id that is not ASCII. */
export const plain = 'è🚲'

/** The number that an index holds of an entity with a timer: past 2^53, where a double and its shortest digits part. */
export const large = 2 ** 60

/** The parameter of a key, whose fields are declared out of their order. */
const Line = Schema.Struct({ row: Schema.Int, name: Schema.String })
export const line = (row: number) => ({ row, name: odd })

/** An operation of each delivery. Each holds a text, by which the scenario ends it. */
const Work = Schema.TaggedUnion({
  Charge: { text: Schema.String },
  Stamp: { text: Schema.String },
  Tell: { text: Schema.String },
  Mail: { text: Schema.String },
  Look: { text: Schema.String },
})
type Work = typeof Work.Type

const Job = Schema.Struct({ under: Schema.NullOr(Line), does: Work })
const State = Schema.Struct({
  text: Schema.String,
  jobs: Schema.Array(Job),
  alarm: Schema.NullOr(Schema.DateTimeUtcFromMillis),
})
/** What the second version adds, which its migration gives an older state. */
const Moved = Schema.Struct({ ...State.fields, moved: Schema.Boolean })

const Internal = Schema.TaggedUnion({
  Done: { text: Schema.String, does: Schema.String },
  Unsure: { does: Schema.String },
  Rang: { text: Schema.String },
})

/** What the runner of `Tell` was answered, in the order that it asked. */
export type Answers = ReadonlyArray<Answer<unknown> | Creation<unknown>>

/** A run of an operation, as its runner is told of it. */
export type Act = Readonly<{ id: string; text: string; does: Work['_tag']; key?: IdempotencyKey; answers?: Answers }>

/** The world that the operations act on, which says when each ends, and with which text. */
export class World extends Context.Service<World, { readonly act: (act: Act) => Effect.Effect<string> }>()(
  '@fgaudo/effect-tea-persistent/test/ScenarioWorld',
) {}

/** The program as a sender names it: its own operations send to other entities of it, so its types are not known yet. */
const itself = { name: 'Worker' } as unknown as Reference<any>
const creates = create as (...given: ReadonlyArray<unknown>) => Effect.Effect<Creation<unknown>, never, Entities>

/** The texts that a message or the flags are rejected for, with no reason and with one. */
const [refused, refusedWhy] = ['refuse', 'refuse why']

const rejection = (text: string) =>
  text === refused ? reject : text === refusedWhy ? rejectWith({ why: odd, code: 7 }) : null

const acting = (act: Act): Effect.Effect<typeof Internal.Type, never, World> =>
  Effect.gen(function*() {
    const world = yield* World
    return { _tag: 'Done', text: yield* world.act(act), does: act.text } as const
  })

/** Every request that an operation makes, and last the one to a suspended entity, which waits for its resumption. */
const telling = (id: string, text: string) =>
  Effect.gen(function*() {
    const said = (to: string, words: string) => send(itself, to, { _tag: 'Said', text: words }, `${text} ${words}`)
    const made = (to: string, words: string) => creates(itself, to, `${text} ${words}`, { text: words })
    const answers = [
      yield* said(plain, 'said by an operation'),
      yield* said(plain, refused),
      yield* said(plain, refusedWhy),
      yield* said('nobody', 'lost'),
      yield* made('unmade', refused),
      yield* made('unmade', refusedWhy),
      yield* made(`made by ${text}`, 'made'),
      yield* said('stuck', 'waits'),
    ]
    return yield* acting({ id, text, does: 'Tell', answers })
  })

/** The texts that the program dies on until it is `mended`: a message's, and at an activation a state's. */
const [bad, stale] = ['bad', 'stale']

/** The program at its first version, or at the second, whose migration adds `moved` to a state. */
const versioned = (version: 1 | 2, mended: boolean) =>
  program({
    state: (version === 1 ? State : Moved) as unknown as typeof State,
    flags: Schema.Struct({ text: Schema.String }),
    inbound: Schema.TaggedUnion({
      Said: { text: Schema.String },
      Given: { under: Schema.NullOr(Line), does: Work },
      AlarmSet: { at: Schema.DateTimeUtcFromMillis },
    }),
    internal: Internal,
    operation: Work,
    rejection: Schema.Struct({ why: Schema.String, code: Schema.Int }),
    projection: Schema.Struct({ text: Schema.String, jobs: Schema.Int, alarmed: Schema.Boolean }),
  })({
    name: 'Worker',
    keys: ['job', key('line', Line), 'alarm'],
    init: ({ text }) => rejection(text) ?? { text, jobs: [], alarm: null, ...(version === 1 ? {} : { moved: true }) },
    update: (message) => (state) => {
      switch (message._tag) {
        case 'Said':
          return rejection(message.text) ?? { ...state, text: message.text }
        case 'Given':
          return { ...state, jobs: [...state.jobs, { under: message.under, does: message.does }] }
        case 'AlarmSet':
          return { ...state, alarm: message.at }
        case 'Rang':
          return { ...state, text: message.text, alarm: null }
        case 'Done':
          if (message.text === bad && !mended) return defect(`${message.does} ended with ${odd}`)
          return { ...state, text: message.text, jobs: state.jobs.filter(({ does }) => does.text !== message.does) }
        case 'Unsure':
          return { ...state, text: 'unsure', jobs: state.jobs.filter(({ does }) => does.text !== message.does) }
      }
    },
    work: ({ alarm, jobs, text }) => {
      if (text === stale && version === 2 && !mended) return defect(`the state is ${stale}`)
      const alone = jobs.find(({ under }) => under === null)
      return {
        ...(alone === undefined ? {} : { job: alone.does }),
        line: jobs.flatMap(({ does, under }) => under === null ? [] : [[under, does] as const]),
        ...(alarm === null ? {} : { alarm: timer(alarm, { _tag: 'Rang', text: `rang ${odd}` } as const) }),
      }
    },
    operations: {
      Charge: operation(({ text }, { id, idempotencyKey }) => acting({ id, text, does: 'Charge', key: idempotencyKey })),
      Stamp: operation.digest(({ text }, { id, idempotencyKey }) => acting({ id, text, does: 'Stamp', key: idempotencyKey })),
      Tell: operation.atLeastOnce(({ text }, { id }) => telling(id, text)),
      Mail: operation.atMostOnce(
        ({ text }, { id }) => acting({ id, text, does: 'Mail' }),
        ({ text }) => ({ _tag: 'Unsure', does: text }) as const,
      ),
      Look: operation.droppable(({ text }, { id }) => acting({ id, text, does: 'Look' })),
    },
    project: ({ alarm, jobs, text }) => ({ text, jobs: jobs.length, alarmed: alarm !== null }),
    indexes: {
      // PostgreSQL parses the indexes, so the odd text is none.
      text: index.string(({ text }) => /^[ -~]*$/.test(text) ? text : null),
      jobs: index.number(({ jobs }) => jobs),
      alarmed: index.boolean(({ alarmed }) => alarmed),
      // `String` writes this number by other digits than its own, which a row and a query of every release hold.
      large: index.number(({ alarmed }) => alarmed ? large : null),
    },
    ...(version === 1 ? {} : { migrations: [{ state: (state) => ({ ...(state as object), moved: false }) }] }),
  })

/** The program that the scenario leaves the database with, once its defects are mended. */
export const worker = versioned(2, true)
export type Worker = TypesOf<typeof worker>

/** The id of the database, which the scenario writes over the one drawn. */
export const databaseId = 'aBcDeFgHiJkL'

/** When the scenario begins, closes and ends, and when the timer that it stores is due: more than 32 bits each. */
const begins = 1_800_000_000_000
const closes = begins + 200_000
export const ends = closes + 100_000
export const due = begins + 1_000_000

/** How long a reply of the second launch is kept. */
const keep = { millis: 10_000_000 }

/** Plays the scenario on `release`, on the client's tables, which are made and hold nothing. */
export const played = (release: Pick<Release, 'launch'>) =>
  Effect.scoped(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`UPDATE effecttea_launch SET database = ${databaseId}`
    yield* TestClock.setTime(begins)
    // The operations end as the scenario says, by their texts. One that it does not end runs until its process stops.
    const ending = new Map<string, Deferred.Deferred<string>>()
    const world = World.of({
      act: ({ text }) =>
        Effect.gen(function*() {
          const ended = yield* Deferred.make<string>()
          ending.set(text, ended)
          return yield* Deferred.await(ended)
        }),
    })
    /** Runs `act`, and waits for all that follows from it. Each act has a time of its own. */
    const then = <A>(act: Effect.Effect<A, unknown>) =>
      Effect.gen(function*() {
        yield* TestClock.adjust(1_000)
        const given = yield* Effect.orDie(act)
        yield* quiet
        return given
      })
    const end = (text: string, exit: Exit.Exit<string>) => then(Effect.suspend(() => Deferred.done(ending.get(text)!, exit)))
    const launched = (version: 1 | 2, kept: 'forever' | typeof keep) =>
      Effect.gen(function*() {
        const scope = yield* Scope.fork(yield* Scope.Scope)
        const works = yield* release.launch({ sweep: 'none', retry: { millis: 10_000_000 }, drain: { millis: 10_000 } }).pipe(
          Effect.flatMap((runtime) => runtime.deploy(versioned(version, false), { keep: kept, outbox: true })),
          Effect.provideService(Scope.Scope, scope),
          Effect.provideService(World, world),
        )
        yield* quiet
        const made = (id: string) => then(works.create(id, { flags: { text: 'made' }, requestId: 'made' }))
        const sent = (id: string, message: Worker['inbound'], requestId: string) => then(works.send(id, message, { requestId }))
        const given = (id: string, under: ReturnType<typeof line> | null, does: Work) =>
          sent(id, { _tag: 'Given', under, does }, `given ${does.text}`)
        const closing = Scope.close(scope, Exit.void)
        return { made, sent, given, closing }
      })
    const charge = (text: string) => ({ _tag: 'Charge', text }) as const

    const first = yield* launched(1, 'forever')
    yield* first.made(plain)
    yield* first.sent(plain, { _tag: 'Said', text: odd }, 'said')
    yield* first.sent(plain, { _tag: 'Said', text: refused }, 'refused')
    yield* first.sent(plain, { _tag: 'Said', text: refusedWhy }, 'refused why')
    yield* first.made('timed')
    yield* first.sent('timed', { _tag: 'AlarmSet', at: DateTime.makeUnsafe(due) }, 'alarm')
    yield* first.sent('timed', { _tag: 'Said', text: odd }, 'odd')
    yield* first.made('stale')
    yield* first.given('stale', null, charge('stale charge'))
    yield* first.sent('stale', { _tag: 'Said', text: stale }, 'stale')
    yield* first.closing

    const second = yield* launched(2, keep)
    // One operation of each delivery, under a key with a parameter and under one with none.
    yield* second.made('busy')
    yield* second.given('busy', null, charge('charge'))
    yield* second.given('busy', line(1), charge('charge of a line'))
    yield* second.given('busy', line(2), { _tag: 'Stamp', text: 'stamp' })
    yield* second.given('busy', line(3), { _tag: 'Mail', text: 'mail' })
    yield* second.given('busy', line(4), { _tag: 'Look', text: 'look' })
    // One entity suspended on a message, with another message behind it, and two on an operation.
    yield* second.made('stuck')
    yield* second.given('stuck', null, charge('stuck'))
    yield* second.given('stuck', line(1), charge('stuck line'))
    yield* end('stuck', Exit.succeed(bad))
    yield* end('stuck line', Exit.succeed(odd))
    yield* second.made('died')
    yield* second.given('died', null, charge('died'))
    yield* end('died', Exit.die(new Error(odd)))
    yield* second.made('died line')
    yield* second.given('died line', line(1), charge('died line'))
    yield* end('died line', Exit.die(new Error(odd)))
    // The requests of two operations, with a parameter and with none.
    yield* second.made('teller')
    yield* second.given('teller', null, { _tag: 'Tell', text: 'tell' })
    yield* second.given('teller', line(1), { _tag: 'Tell', text: 'tell of a line' })
    yield* second.made('late')
    yield* second.given('late', null, charge('done'))
    yield* end('done', Exit.succeed('done'))
    // What a later release adds is played here, before the closing, so that no time of the rows above or below moves.
    yield* TestClock.setTime(closes)
    // The mail holds the drain, so the process still steps, and starts no operation that a step stores.
    const closed = yield* Effect.forkChild(second.closing)
    yield* quiet
    yield* second.given('late', null, charge('unstarted'))
    yield* TestClock.setTime(ends)
    yield* Fiber.join(closed)
  }))
