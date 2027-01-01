/**
 * Worlds: histories of three entities of two programs that send to each other. A world is data, a list of acts, and
 * is played on a `Host`: the runtime over a database, or a rehearsal. After each act the player looks at every entity.
 * It checks the promises a caller and a runner are given, and keeps what they saw, which every host must show alike.
 *
 * A history of `machine.test_histories.ts` plays one entity on the machine, its acts one after another, on integers and
 * strings. A world adds what two entities do to each other, acts forked at once, readings that wait, a `reindex`, a
 * deploy that moves a timer or reads nothing of what is stored, a launch beside the process that runs, a planned stop,
 * commits given as failed or heard of late, runs that release what they acquired, and values drawn from the schemas,
 * with dates and nulls at their ends. `playedBy` says what plays each call of the public surface.
 */
import * as Arbitrary from 'effect/Arbitrary'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import type * as Scope from 'effect/Scope'
import { SqlError } from 'effect/sql'
import fc from 'fast-check'
import {
  create,
  defect,
  type Entities,
  index,
  isTimer,
  type Json,
  noWork,
  operation,
  ordered,
  program,
  reject,
  type Rejected,
  rejectWith,
  send,
  timer,
  type TypesOf,
} from './program.ts'
import { Unanswered } from './rehearse.ts'
import { type Handle, type Resumption, Replaced, type Runtime, Unavailable } from './runtime.ts'

/** The unit of a world's time. The times a world draws are whole ticks, and so is the runtime's retry. */
export const tick = 1_000

/** The last date a `DateTime` holds, in milliseconds. The first one is as far before 0. */
const lastDate = 8_640_000_000_000_000

/** The entities of every world, in the order an act names them by, each with the place of its program. */
export const members = [{ program: 0, id: 'l1' }, { program: 0, id: 'l2' }, { program: 1, id: 'r1' }] as const
export type Which = 0 | 1
export type Member = 0 | 1 | 2
const everyMember: ReadonlyArray<Member> = [0, 1, 2]

const names = ['Left', 'Right'] as const

/** What the migration of an unread version dies of. */
const readsNothing = 'the migration reads nothing'

/**
 * A version of a program. An unmended one dies on `Break`, a caller's or a run's. `shift` moves the timer by as many
 * ticks, and changes the droppable operation. An unread one has a migration that dies on every state stored. An idle
 * one derives no `often` operation, so a deploy of it drops the one under way.
 */
export type Version = Readonly<{ mended: boolean; shift: number; unread: boolean; idle: boolean }>

export const first: Version = { mended: false, shift: 0, unread: false, idle: false }

/** The keys an operation is held under: `once` runs at most once, and `often` again after a crash. */
const Slot = Schema.Literals(['once', 'often'])
type Slot = typeof Slot.Type
const slots: ReadonlyArray<Slot> = ['once', 'often']

/**
 * What a run says to its receiver: a message applied, rejected, or that an unmended receiver dies on. `Pair` says
 * nothing to it, and creates two entities of `late` at once.
 */
const Word = Schema.Literals(['Hear', 'Refuse', 'Break', 'Pair'])

const Place = Schema.Literals([0, 1, 2])

/**
 * What an operation does: it says its words one after another to `to`. A guarded one handles the defects it is given.
 * One that `holds` an entity acquires by a message to it, before its words, and releases by another, after them.
 */
const Order = Schema.Struct({
  slot: Slot,
  to: Place,
  words: Schema.Array(Word),
  guarded: Schema.Boolean,
  holds: Schema.NullOr(Place),
})
type Order = typeof Order.Type

/** An operation: the order that `by` carries out, for the `gen`-th time under its slot. */
const Errand = Schema.Struct({ by: Schema.String, gen: Schema.Int, ...Order.fields })
type Errand = typeof Errand.Type

/** A droppable operation, which sends nothing. A version of another `shift` changes it, and so starts another run. */
const Watch = Schema.Struct({ by: Schema.String, slot: Schema.Literal('loose'), gen: Schema.Int, shift: Schema.Int })
type Watch = typeof Watch.Type

const When = Schema.DateTimeUtcFromMillis
const Reason = Schema.OptionFromNullOr(Schema.String)
const Value = Schema.Struct({ when: Schema.NullOr(When), text: Reason, size: Schema.NullOr(Schema.Finite) })

/** The reason of a rejection, which its schema decodes to other than its JSON. */
const Refusal = Schema.Struct({ why: Reason })

const nonce = Schema.String

/** The messages of both programs. Each has a nonce no other message has, so the state tells which it applied. */
const Inbound = Schema.TaggedUnion({
  Hear: { nonce },
  Note: { nonce, value: Value },
  /** Arms the timer, whose message starts the operation of an order, where there is one and its slot is free. */
  Alarm: { nonce, at: When, starts: Schema.NullOr(Order) },
  Postpone: { nonce },
  Errand: { nonce, ...Order.fields },
  Watch: { nonce },
  /** Drops the work of a slot, which is a defect for any but the droppable one. */
  Stop: { nonce, slot: Schema.Literals([...slots, 'loose']) },
  Refuse: { nonce, reason: Reason },
  Break: { nonce },
})
type Inbound = typeof Inbound.Type

const Internal = Schema.TaggedUnion({
  Done: {
    slot: Slot,
    gen: Schema.Int,
    replies: Schema.Array(Schema.String),
    then: Schema.Literals(['End', 'Again', 'Break']),
  },
  Unknown: { slot: Slot, gen: Schema.Int },
  Watched: { gen: Schema.Int, shift: Schema.Int },
  Rang: {},
})
type Internal = typeof Internal.Type

const State = Schema.Struct({
  me: Schema.String,
  /** The nonces applied, and what the entity's own work told it, each in order, so that acts at once commute. */
  applied: Schema.Array(Schema.String),
  seen: Schema.Array(Schema.String),
  value: Schema.NullOr(Value),
  alarm: Schema.NullOr(When),
  starts: Schema.NullOr(Order),
  errands: Schema.Struct({ once: Schema.NullOr(Errand), often: Schema.NullOr(Errand) }),
  /** The run of the droppable operation, by its `gen`. */
  watch: Schema.NullOr(Schema.Int),
  gens: Schema.Struct({ once: Schema.Int, often: Schema.Int, loose: Schema.Int }),
})
type State = typeof State.Type
const Projection = Schema.toEncoded(State)
const projected = Schema.encodeSync(State)

/** A run, as its runner, the stage and the state name it. */
export const runOf = ({ by, slot, gen, shift }: Readonly<{ by: string; slot: string; gen: number; shift?: number }>) =>
  `${by}/${slot}${shift ?? ''}/${gen}`

const later = (at: DateTime.Utc, ticks: number) => DateTime.addDuration(at, ticks * tick)

/** When the timer of an alarm is due at a version, in milliseconds, which its index holds too. */
const indexed = (alarm: number | null, shift: number) => alarm === null ? null : alarm + shift * tick

export type Runners = Readonly<{
  run: (errand: Errand) => Effect.Effect<Internal, never, Entities>
  watch: (watch: Watch) => Effect.Effect<Internal>
}>

/** The program `which` at `version`, whose operations `runners` run. Both programs are alike but for their names. */
export const programOf = (which: Which, { mended, shift, unread, idle }: Version, { run, watch }: Runners) =>
  program({
    state: State,
    flags: Schema.String,
    inbound: Inbound,
    internal: Internal,
    operation: Schema.TaggedUnion({ Once: Errand.fields, Often: Errand.fields, Loose: Watch.fields }),
    rejection: Refusal,
    projection: Projection,
  })({
    name: names[which] as string,
    keys: ['alarm', 'once', 'often', 'loose'],
    init: (me) => ({
      me,
      applied: [],
      seen: [],
      value: null,
      alarm: null,
      starts: null,
      errands: { once: null, often: null },
      watch: null,
      gens: { once: 0, often: 0, loose: 0 },
    }),
    update: (message, { at }) => (state): State | Rejected<typeof Refusal.Type> => {
      const taking = (next: Partial<State>): State =>
        'nonce' in message ? { ...state, ...next, applied: [...state.applied, message.nonce].sort() } : { ...state, ...next }
      const told = (what: string) => [...state.seen, what].sort()
      const errands = (slot: Slot, held: Errand | null, gen = state.gens[slot]) => ({
        errands: { ...state.errands, [slot]: held },
        gens: { ...state.gens, [slot]: gen },
      })
      const starting = ({ slot, to, words, guarded, holds }: Order) => {
        const gen = state.gens[slot] + 1
        return errands(slot, { by: state.me, gen, slot, to, words, guarded, holds }, gen)
      }
      switch (message._tag) {
        case 'Hear':
          return taking({})
        case 'Note':
          return taking({ value: message.value })
        case 'Alarm':
          return taking({ alarm: message.at, starts: message.starts })
        // It moves a date of the state that no timer is due at.
        case 'Postpone':
          return state.value === null || state.value.when === null
            ? reject
            : taking({ value: { ...state.value, when: later(state.value.when, 1) } })
        case 'Errand':
          return state.errands[message.slot] === null ? taking(starting(message)) : reject
        case 'Watch': {
          if (state.watch !== null) return reject
          const gen = state.gens.loose + 1
          return taking({ watch: gen, gens: { ...state.gens, loose: gen } })
        }
        case 'Stop':
          if (message.slot === 'loose') return state.watch === null ? reject : taking({ watch: null })
          return state.errands[message.slot] === null ? reject : taking(errands(message.slot, null))
        case 'Refuse':
          return Option.isNone(message.reason) ? reject : rejectWith({ why: message.reason })
        case 'Break':
          return mended ? taking({}) : defect('broken')
        case 'Rang': {
          const { starts } = state
          const started = starts === null || state.errands[starts.slot] !== null ? {} : starting(starts)
          return taking({ alarm: null, starts: null, seen: told(`rang at ${DateTime.toEpochMillis(at)}`), ...started })
        }
        case 'Watched': {
          const run = `loose${message.shift}/${message.gen}`
          if (state.watch !== message.gen || message.shift !== shift) return taking({ seen: told(`stale ${run}`) })
          return taking({ watch: null, seen: told(`${run} watched`) })
        }
        case 'Unknown':
        case 'Done': {
          const { slot, gen } = message
          const held = state.errands[slot]
          if (held?.gen !== gen) return taking({ seen: told(`stale ${slot}/${gen}`) })
          if (message._tag === 'Unknown') return taking({ ...errands(slot, null), seen: told(`${slot}/${gen} unknown`) })
          if (message.then === 'Break' && !mended) return defect('broken')
          const seen = told(`${slot}/${gen} told ${message.replies.join()}`)
          const again = message.then === 'Again' ? { ...held, gen: gen + 1 } : null
          return taking({ ...errands(slot, again, again?.gen), seen })
        }
      }
    },
    work: ({ me, alarm, watch, errands: { once, often } }) => ({
      ...(alarm === null ? {} : { alarm: timer(later(alarm, shift), { _tag: 'Rang' } as const) }),
      ...(once === null ? {} : { once: { _tag: 'Once', ...once } as const }),
      ...(often === null || idle ? {} : { often: { _tag: 'Often', ...often } as const }),
      ...(watch === null ? {} : { loose: { _tag: 'Loose', by: me, slot: 'loose', gen: watch, shift } as const }),
    }),
    operations: {
      Once: operation.atMostOnce(run, ({ slot, gen }): Internal => ({ _tag: 'Unknown', slot, gen })),
      Often: operation.atLeastOnce(run),
      Loose: operation.droppable(watch),
    },
    project: (state) => projected(state),
    // An index of the version, so that a deploy leaves rows that a `reindex` writes again.
    indexes: { alarm: index.number(({ alarm }) => indexed(alarm, shift)) },
    migrations: unread ? [{ state: () => defect(readsNothing) }] : [],
  })

export type Declared = ReturnType<typeof programOf>
export type T = TypesOf<Declared>

/** A program that no caller reaches: a run alone creates its entities, so each host deploys it by name. */
export const late = program({
  state: Schema.Struct({}),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Hear', {}),
  projection: Schema.Null,
})({
  name: 'Late',
  keys: [],
  init: () => ({}),
  update: () => (state) => state,
  work: () => noWork,
  operations: {},
  project: () => null,
})

/** How a run ends once its words are said. `Die` dies of a text, and `DieBare` of a value that no text shows. */
export type Then = 'End' | 'Again' | 'Break' | 'Die' | 'DieBare'

/** A caller's message as a world holds it: encoded, before its nonce is drawn. */
type Said = Readonly<{ _tag: Inbound['_tag'] } & Record<string, unknown>>

/** An act that `Together` may fork beside others. */
export type Forked =
  | Readonly<{ act: 'Send'; to: Member; say: Said }>
  /** Sends again an earlier send's message, under its request id. */
  | Readonly<{ act: 'Retry'; pick: number }>
  /** Sends another message under the request id of an earlier send. */
  | Readonly<{ act: 'Reuse'; pick: number; say: Said }>
  /** Waits for the reading past the step the entity is at, and `beyond` more. */
  | Readonly<{ act: 'Wait'; on: Member; beyond: number }>
  /**
   * Lets a run that waits say its next word, or end by `then` once it has said them all. With `answered`, the test of a
   * rehearsal answers the operation with the message its runner ends with, and drops the runner.
   */
  | Readonly<{ act: 'Release'; pick: number; then: Then; answered?: boolean }>
  | Readonly<{ act: 'Reindex'; program: Which }>
  | Readonly<{ act: 'Sweep'; program: Which }>
  /** Messages sent one after another in one transaction of the caller's, which then commits, or `rolls` back. */
  | Readonly<{ act: 'Joined'; sends: ReadonlyArray<Readonly<{ to: Member; say: Said }>>; rolls: boolean }>

/** What became of a transaction whose commit is given as failed. */
export type Lost = 'rolled back' | 'committed'

export type Act =
  | Forked
  | Readonly<{ act: 'Together'; acts: ReadonlyArray<Forked> }>
  /**
   * Acts at once, and as many commits given as failed as `commits` holds: the runtime's first ones from there. The act
   * ends a tick after them, by which the runtime has made up for each. With `touched`, a caller steps each entity
   * before the tick, so that the caller's step makes up for what the entity was owed.
   */
  | Readonly<{ act: 'Lossy'; commits: ReadonlyArray<Lost>; acts: ReadonlyArray<Forked>; touched?: boolean }>
  | Readonly<{ act: 'Advance'; ticks: number }>
  /** Time passes until the timer of an entity is due, which a rehearsal's test fires. */
  | Readonly<{ act: 'Fire'; on: Member }>
  /**
   * From here on, a fiber of the runtime hears of its commit as many yields after it as `yields` says, as on a pool,
   * where another connection reads what a commit left before the one that made it is answered.
   */
  | Readonly<{ act: 'Slow'; yields: number }>
  /**
   * The process dies, and another one runs, of a new version in a `Deploy`. With `beside`, the new one is launched
   * while the older one runs, which is refused at its next step.
   */
  | Readonly<{ act: 'Restart'; beside?: boolean }>
  /** The process dies as a run that has said its words ends, where one waits to, and another process runs. */
  | Readonly<{ act: 'Crash'; pick: number }>
  | Readonly<{ act: 'Deploy'; program: Which; version: Version; beside?: boolean }>
  /**
   * The process closes with a drain of a tick, and another one runs, of a new version of a program where `deploys` gives
   * one. The acts come one after another while the drain lasts, and those left once it has ended do nothing.
   */
  | Readonly<{ act: 'Drain'; acts: ReadonlyArray<Forked>; deploys?: Readonly<{ program: Which; version: Version }> | undefined }>
  /** An operator resumes an entity, by the handle, or in a rehearsal by the member where `own` says so. */
  | Readonly<{ act: 'Resume'; on: Member; own?: boolean }>

export type World = ReadonlyArray<Act>

/**
 * What plays each call of the public surface in a world: an act, or the player by itself. `the start` creates the
 * entities, `each look` is the reading after each act, and `each act` has the call made beside it. A call added to a
 * handle or to the runtime does not compile until it is named here.
 */
export const playedBy: Readonly<
  Record<keyof Handle<T> | keyof Runtime, Act['act'] | 'the start' | 'each look' | 'each act'>
> = {
  create: 'the start',
  send: 'Send',
  read: 'each look',
  readAfter: 'Wait',
  query: 'each look',
  reindex: 'Reindex',
  sweep: 'Sweep',
  suspended: 'each look',
  inspect: 'each look',
  resume: 'Resume',
  deploy: 'Deploy',
  settled: 'each act',
  transaction: 'Joined',
}

/** The encoded values of `schema`: `ends` first, which a failure shrinks to, then those Effect draws from the schema. */
const valuesOf = <A, I extends Json>(schema: Schema.Codec<A, I>, ends: ReadonlyArray<I>): fc.Arbitrary<I> =>
  fc.oneof(
    fc.constantFrom(...ends),
    fc.constantFrom(
      ...Effect.runSync(Arbitrary.sampleEffect(Arbitrary.schema(schema), { count: 200, seed: 1 })).map((value) =>
        Schema.encodeSync(schema)(value)
      ),
    ),
  )

/** The first entity more often than the others, since a bug needs several acts that meet on one entity. */
const member = fc.constantFrom<Member>(0, 0, 0, 0, 2, 2, 1)
const which = fc.constantFrom<Which>(0, 1)
const pick = fc.nat({ max: 20 })
const soon = fc.integer({ min: 0, max: 20 }).map((ticks) => ticks * tick)

const order = fc.record({
  slot: fc.constantFrom(...slots),
  to: member,
  words: fc.array(fc.constantFrom('Hear', 'Hear', 'Refuse', 'Break', 'Pair'), { maxLength: 2 }),
  guarded: fc.boolean(),
  holds: fc.option(member, { freq: 2 }),
})
const starts = fc.option(order, { freq: 2 })

const say: fc.Arbitrary<Said> = fc.oneof(
  { weight: 1, arbitrary: fc.constant<Said>({ _tag: 'Hear' }) },
  {
    weight: 2,
    arbitrary: valuesOf(Value, [{ when: null, text: null, size: null }, { when: lastDate, text: '', size: 0 }])
      .map((value): Said => ({ _tag: 'Note', value })),
  },
  { weight: 3, arbitrary: fc.record({ _tag: fc.constant('Alarm' as const), at: soon, starts }) },
  {
    weight: 2,
    // A timer due between two ticks would fire at the next one on PostgreSQL, whose steps end after the clock moved.
    arbitrary: valuesOf(When, [0, lastDate, -lastDate, lastDate - tick])
      .map((at): Said => ({ _tag: 'Alarm', at: Math.trunc(at / tick) * tick, starts: null })),
  },
  { weight: 1, arbitrary: fc.constant<Said>({ _tag: 'Postpone' }) },
  { weight: 7, arbitrary: order.map((one): Said => ({ _tag: 'Errand', ...one })) },
  { weight: 3, arbitrary: fc.constant<Said>({ _tag: 'Watch' }) },
  {
    weight: 3,
    arbitrary: fc.constantFrom('loose', 'loose', 'loose', 'loose', ...slots).map((slot): Said => ({ _tag: 'Stop', slot })),
  },
  { weight: 1, arbitrary: valuesOf(Reason, [null, '']).map((reason): Said => ({ _tag: 'Refuse', reason })) },
  { weight: 1, arbitrary: fc.constant<Said>({ _tag: 'Break' }) },
)

const forked: fc.Arbitrary<Forked> = fc.oneof(
  { weight: 7, arbitrary: fc.record({ act: fc.constant('Send' as const), to: member, say }) },
  { weight: 2, arbitrary: fc.record({ act: fc.constant('Retry' as const), pick }) },
  { weight: 1, arbitrary: fc.record({ act: fc.constant('Reuse' as const), pick, say }) },
  { weight: 3, arbitrary: fc.record({ act: fc.constant('Wait' as const), on: member, beyond: fc.nat({ max: 2 }) }) },
  {
    weight: 6,
    arbitrary: fc.record({
      act: fc.constant('Release' as const),
      pick,
      then: fc.constantFrom<Then>('End', 'End', 'Again', 'Break', 'Die', 'DieBare'),
      answered: fc.constantFrom(false, false, true),
    }),
  },
  { weight: 1, arbitrary: fc.record({ act: fc.constant('Reindex' as const), program: which }) },
  { weight: 1, arbitrary: fc.record({ act: fc.constant('Sweep' as const), program: which }) },
  {
    weight: 5,
    arbitrary: fc.record({
      act: fc.constant('Joined' as const),
      sends: fc.array(fc.record({ to: member, say }), { minLength: 1, maxLength: 3 }),
      rolls: fc.constantFrom(false, false, true),
    }),
  },
)

const version: fc.Arbitrary<Version> = fc.record({
  mended: fc.boolean(),
  shift: fc.nat({ max: 5 }),
  unread: fc.constantFrom(false, false, false, true),
  idle: fc.constantFrom(false, false, false, true),
})

const beside = fc.constantFrom(false, false, true)

const atOnce = fc.array(forked, { minLength: 2, maxLength: 3 })

const act: fc.Arbitrary<Act> = fc.oneof(
  { weight: 12, arbitrary: forked },
  { weight: 3, arbitrary: fc.record({ act: fc.constant('Together' as const), acts: atOnce }) },
  {
    weight: 2,
    arbitrary: fc.record({
      act: fc.constant('Lossy' as const),
      commits: fc.array(fc.constantFrom<Lost>('rolled back', 'committed'), { minLength: 1, maxLength: 3 }),
      acts: atOnce,
      touched: fc.boolean(),
    }),
  },
  { weight: 3, arbitrary: fc.record({ act: fc.constant('Advance' as const), ticks: fc.integer({ min: 1, max: 12 }) }) },
  { weight: 2, arbitrary: fc.record({ act: fc.constant('Fire' as const), on: member }) },
  { weight: 1, arbitrary: fc.record({ act: fc.constant('Slow' as const), yields: fc.nat({ max: 20 }) }) },
  { weight: 1, arbitrary: fc.record({ act: fc.constant('Restart' as const), beside }) },
  { weight: 1, arbitrary: fc.record({ act: fc.constant('Crash' as const), pick }) },
  { weight: 2, arbitrary: fc.record({ act: fc.constant('Deploy' as const), program: which, version, beside }) },
  {
    weight: 1,
    arbitrary: fc.record({
      act: fc.constant('Drain' as const),
      acts: fc.array(forked, { maxLength: 3 }),
      deploys: fc.option(fc.record({ program: which, version }), { nil: undefined }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ act: fc.constant('Resume' as const), on: member, own: fc.boolean() }) },
)

/**
 * Two acts that suspend an entity where no other run waits: it starts a run, which dies or ends with a message that an
 * unmended version dies on. The acts drawn one by one seldom suspend an entity before another one sends to it.
 */
const suspending: fc.Arbitrary<World> = fc.record({
  on: member,
  slot: fc.constantFrom(...slots),
  pick,
  then: fc.constantFrom<Then>('Die', 'DieBare', 'Break'),
}).map(({ on, slot, pick, then }) => [
  { act: 'Send', to: on, say: { _tag: 'Errand', slot, to: on, words: [], guarded: false, holds: null } },
  { act: 'Release', pick, then },
])

/** Worlds of up to some 20 acts, of any length alike: by default fast-check draws a few acts alone. */
export const drawn: fc.Arbitrary<World> = fc.array(
  fc.oneof({ weight: 12, arbitrary: act.map((one): World => [one]) }, { weight: 1, arbitrary: suspending }),
  { maxLength: 20, size: 'max' },
).map((parts) => parts.flat())

/**
 * Whether the acts forked at once end alike in any order, so that every host must show the same after them. The hosts
 * order fibers each in its own way. A run released may suspend its entity, which another act then finds suspended or
 * not, and a message sent again may be applied the second time alone. Two messages to one entity commute unless both
 * write its value, or both change its work, since the incarnations of its runs are drawn in their order. On a server a
 * `reindex` may hold an entity as its timer comes due, which then fires later than on a host where nothing holds it. So it
 * commutes with no act that may arm a timer, as a `Retry` of an alarm that a suspended entity did not take.
 */
const commute = (acts: ReadonlyArray<Forked>): boolean => {
  const said = acts.flatMap((one): ReadonlyArray<Readonly<{ say: Said }>> =>
    one.act === 'Joined' ? one.sends : one.act === 'Send' || one.act === 'Reuse' ? [one] : [])
  const arms = said.some(({ say }) => say._tag === 'Alarm') || acts.some(({ act }) => act === 'Retry')
  if (arms && acts.some(({ act }) => act === 'Reindex')) return false
  const changing = acts.filter(({ act }) => act !== 'Wait' && act !== 'Reindex' && act !== 'Sweep')
  if (changing.length < 2) return true
  const written = new Set<string>()
  for (const one of changing) {
    if (one.act !== 'Send') return false
    const { _tag } = one.say
    const working = _tag === 'Alarm' || _tag === 'Errand' || _tag === 'Watch' || _tag === 'Stop'
    const what = _tag === 'Note' || _tag === 'Postpone' ? 'value' : working ? 'work' : null
    if (what === null) continue
    if (written.has(`${one.to} ${what}`)) return false
    written.add(`${one.to} ${what}`)
  }
  return true
}

/** A promise a host broke. `kind` names the promise and the host, and `detail` says where. */
export type Fault = Readonly<{ kind: string; detail: string }>

/** The text of a defect with what differs between two worlds taken out, so that one bug gives one kind. */
export const textOf = (thrown: unknown): string => {
  try {
    const text = thrown instanceof Error ? `${thrown.name}: ${thrown.message}` : String(thrown)
    return (text.split('\n')[0] ?? '').replace(/-?\d+(\.\d+)?/g, 'N').replace(/'[^']*'/g, 'X')
  } catch {
    return 'a value no text shows'
  }
}

/** A receiver by its name alone, as a reference names it, which is all that `send` reads of one. */
const receivers = names.map((name) => ({ name })) as unknown as ReadonlyArray<Declared>

/** One call of a runner, with the process it began in. A run started again is another call. */
type Call = Readonly<{ run: string; life: number }>

/**
 * Where the runners of a world wait. A run waits before each word and before its end, until the world lets it past.
 * What lets it past is kept by run, so a run started again after a crash goes at once to where the run before it was.
 * A run that died waits again where it died. Otherwise it would die at once as its entity is resumed, and whether a
 * sender that the resumption wakes comes first would be the scheduler's choice.
 * `life` counts the processes, and a runner waits as one of the process it began in.
 */
export const makeStage = () => {
  const passed = new Map<string, number>()
  const ends = new Map<string, Then>()
  const waiting = new Set<Readonly<{ run: string; at: number; life: number; past: Deferred.Deferred<void> }>>()
  /** The run of each call of a runner, in order. */
  const begun: Array<string> = []
  /** The last place of each run, where it has said its words. */
  const last = new Map<string, number>()
  /** The runs that released what they acquired as they ended, and not as they were cut short. */
  const freed = new Set<string>()
  /** The runs released to be answered by the test of a rehearsal. */
  const answered = new Set<string>()
  /** The calls of runners that have not ended. */
  const calls = new Set<Call>()
  /**
   * Runs what `body` gives as the runner of `run`, which waits at each place `body` says it has reached, of which `end`
   * is the last.
   */
  const staged = <R>(
    run: string,
    end: number,
    body: (reached: (at: number) => Effect.Effect<void>) => Effect.Effect<Internal, never, R>,
  ): Effect.Effect<Internal, never, R> =>
    Effect.suspend(() => {
      const { life } = stage
      begun.push(run)
      last.set(run, end)
      const call: Call = { run, life }
      calls.add(call)
      let place = 0
      const reached = (at: number): Effect.Effect<void> =>
        Effect.suspend(() => {
          place = at
          if ((passed.get(run) ?? 0) > at) return Effect.void
          const held = { run, at, life, past: Deferred.makeUnsafe<void>() }
          waiting.add(held)
          return Effect.andThen(
            Effect.ensuring(Deferred.await(held.past), Effect.sync(() => waiting.delete(held))),
            reached(at),
          )
        })
      const told = Effect.flatMap(body(reached), (message) => stage.telling(run, message, answered.has(run)))
      return Effect.onError(told, (cause) =>
        Effect.sync(() => {
          // The runtime sends again by itself to a receiver with no reply, so that run has not died.
          const died = !Cause.hasInterrupts(cause) && !(Cause.squash(cause) instanceof Unanswered)
          if (died && life === stage.life) passed.set(run, place)
        })).pipe(Effect.ensuring(Effect.sync(() => calls.delete(call))))
    })
  /** How `run` ends once it is let past its last place: it dies, or gives `then`. */
  const ended = (run: string): Effect.Effect<Exclude<Then, 'Die' | 'DieBare'>> =>
    Effect.suspend(() => {
      const then = ends.get(run) ?? 'End'
      if (then === 'Die') return Effect.die(new Error('the run died'))
      return then === 'DieBare' ? Effect.die(Object.create(null)) : Effect.succeed(then)
    })
  const runners: Runners = {
    run: (errand) => {
      const run = runOf(errand)
      /** Sends `word` to an entity, under a nonce of its own, and gives the reply. */
      const saying = (to: Member, word: 'Hear' | 'Refuse' | 'Break', place: number | string) => {
        const carried = { nonce: `${run}@${place}` }
        const receiver = members[to]
        const sending = send(
          receivers[receiver.program]!,
          receiver.id,
          word === 'Refuse' ? { _tag: word, ...carried, reason: Option.some('no') } : { _tag: word, ...carried },
          `word ${place}`,
        )
        const reply = errand.guarded
          ? Effect.catchDefect(sending, () => Effect.succeed({ _tag: 'Defect' } as const))
          : sending
        return Effect.map(reply, ({ _tag }): string => _tag)
      }
      const end = errand.words.length
      const { holds } = errand
      return staged(run, end, (reached) => {
        const words = Effect.gen(function*() {
          const replies: Array<string> = []
          for (const [at, word] of errand.words.entries()) {
            yield* reached(at)
            if (word === 'Pair') {
              const made = yield* Effect.all(
                ['a', 'b'].map((twin) => create(late, `${run}@${at}${twin}`, `word ${at}`)),
                { concurrency: 'unbounded' },
              )
              replies.push(made.map(({ _tag }) => _tag).join('+'))
              continue
            }
            replies.push(yield* saying(errand.to, word, at))
          }
          yield* reached(end)
          return { _tag: 'Done', slot: errand.slot, gen: errand.gen, replies, then: yield* ended(run) } as const
        })
        if (holds === null) return words
        return Effect.acquireUseRelease(saying(holds, 'Hear', 'hold'), () => words, (_, exit) => {
          if (!Exit.hasInterrupts(exit)) freed.add(run)
          return saying(holds, 'Hear', 'free')
        })
      })
    },
    watch: (watch) => {
      const run = runOf(watch)
      return staged(run, 0, (reached) =>
        Effect.as(Effect.andThen(reached(0), ended(run)), { _tag: 'Watched', gen: watch.gen, shift: watch.shift } as const))
    },
  }
  const stage = {
    life: 0,
    begun: begun as ReadonlyArray<string>,
    freed: freed as ReadonlySet<string>,
    runners,
    /**
     * What a runner that ends with `message` gives, where `answered` says that the test of a rehearsal answers for it.
     * A host replaces it, to lose the message with the process, or to answer.
     */
    telling: (_run: string, message: Internal, _answered: boolean): Effect.Effect<Internal> => Effect.succeed(message),
    /** The runs that wait in the process that runs, each with the word it is at. One listed twice is called twice. */
    waiting: (): ReadonlyArray<string> =>
      [...waiting].filter(({ life }) => life === stage.life).map(({ run, at }) => `${run}@${at}`).sort(),
    /** The calls of runners under way in the process that runs, those that wait for a reply among them. */
    underWay: (): ReadonlyArray<Call> => [...calls].filter(({ life }) => life === stage.life),
    /** The runs that wait in a process launched before the one that runs. */
    outlived: (): ReadonlyArray<string> => [...waiting].filter(({ life }) => life !== stage.life).map(({ run }) => run),
    /** Lets one of the runs that wait past, in whichever process, and gives it. */
    release: (pick: number, then: Then, byTest = false): string => {
      const runs = stage.waiting()
      const chosen = runs[pick % runs.length]
      if (chosen === undefined) return 'no run waits'
      const run = chosen.slice(0, chosen.lastIndexOf('@'))
      passed.set(run, (passed.get(run) ?? 0) + 1)
      ends.set(run, then)
      if (byTest) answered.add(run)
      else answered.delete(run)
      stage.letPast(run)
      return chosen
    },
    /** Has `run` look again whether it is past the place it waits at. */
    letPast: (run: string) => {
      for (const held of [...waiting]) if (held.run === run) Deferred.doneUnsafe(held.past, Effect.void)
    },
    /** One of the runs that wait at their last place in the process that runs, or undefined for none. */
    ending: (pick: number): string | undefined => {
      const runs = [...new Set([...waiting].filter(({ run, at, life }) => life === stage.life && at === last.get(run)))]
        .map(({ run }) => run).sort()
      return runs[pick % runs.length]
    },
    /** Plays `body`, in which a run called again ends at once, and which leaves it to wait again at its last place. */
    ends: <A>(run: string, body: Effect.Effect<A>): Effect.Effect<A> =>
      Effect.suspend(() => {
        const end = last.get(run)!
        passed.set(run, end + 1)
        ends.set(run, 'End')
        answered.delete(run)
        return Effect.ensuring(body, Effect.sync(() => passed.set(run, end)))
      }),
  }
  return stage
}
export type Stage = ReturnType<typeof makeStage>

/** What a world is played on: the runtime over a database, or a rehearsal, with the three entities created. */
export interface Host {
  readonly name: string
  readonly handle: (program: Which) => Handle<T>
  /** The `settled` of the process that runs, or null for a rehearsal, which has none. */
  readonly settled: () => Effect.Effect<void> | null
  /**
   * The process ends, and a new one runs both programs at the versions given, of which `deployed` is new. `Beside` has
   * the new one launched before, and the older one refused at its next step. `Drained` has a tick pass before the new
   * one, by which the drain that `drain` began has ended. A rehearsal has one process, which dies each way. Where
   * `crashed` names a run that waits at its last place, the process dies as that run ends, before the step of its end.
   */
  readonly restart: (
    versions: readonly [Version, Version],
    deployed: Which | null,
    how: 'Dead' | 'Beside' | 'Drained',
    crashed?: string,
  ) => Effect.Effect<void>
  /** Begins to close the process with a drain of a tick, for a `Drain` alone. A rehearsal's restart ends the closing. */
  readonly drain: Effect.Effect<void, never, Scope.Scope>
  /** Whether the drain has nothing left to wait for, once every fiber waits. */
  readonly drained: Effect.Effect<boolean>
  /**
   * Time passes by `ticks`, at the end of which the timer of the entity `firing` is due, where one is named: a
   * rehearsal's test fires it. The runtime runs `beside` as it opens each transaction meanwhile, so that a reading
   * `beside` makes waits for the connection, and is given what the transaction left. It runs `after` once every fiber
   * waits after each tick, which a rehearsal does not divide.
   */
  readonly advance: (
    ticks: number,
    beside: Effect.Effect<void>,
    after: Effect.Effect<void>,
    firing?: Member,
  ) => Effect.Effect<void>
  /**
   * Runs `effect` in a transaction that the host opens, and gives whether it has committed, or `unsure` where its commit
   * is given as failed.
   */
  readonly transaction: (effect: Effect.Effect<void, 'rolled back'>) => Effect.Effect<'committed' | 'rolled back' | 'unsure'>
  /** Has each commit from here on answered `yields` yields after it. A rehearsal has no fiber beside its commits. */
  readonly slow: (yields: number) => Effect.Effect<void>
  /** An operator resumes the entity `on`, by its member where `own` says so and the host has one. */
  readonly resume: (on: Member, own: boolean) => Effect.Effect<Resumption, Unavailable>
  /** Has the next commits given as failed, each once it did what it is told. A rehearsal loses none. */
  readonly losing: (commits: ReadonlyArray<Lost>) => Effect.Effect<void>
  /** Ends once every fiber waits for a run to be let past, for time, or for a step. */
  readonly quiet: Effect.Effect<void>
  /** Whether a deploy died that should not have, so that a program has no handle, and the world ends there. */
  readonly ended: () => boolean
  /** The promises the host itself found broken. */
  readonly faults: ReadonlyArray<Fault>
  /** The runs whose completion the host said was dropped. */
  readonly dropped: ReadonlySet<string>
  /** Whether a run whose receiver is suspended is called again from its start, as a rehearsal's is by its test. */
  readonly calledAgain: boolean
}

/**
 * What a caller and a runner see after an act, as every host must show it. The step of a reading is not among it,
 * since each time a run sends again to a suspended entity counts as one, and time decides how often it does.
 */
export type Look = Readonly<{ answers: Json; running: Json; entities: ReadonlyArray<Json> }>

/** What a host showed: the promises broken, and a look after each act, until one whose effects fibers may order. */
export type Played = Readonly<{ faults: ReadonlyArray<Fault>; looks: ReadonlyArray<Look> }>

type Request = {
  readonly to: Member
  /** Each message sent under it, the first one first. */
  readonly messages: Array<Inbound>
  reply: string | null
  /** The nonce of the message that `reply` answered, or null where another one may have been applied. */
  taken: string | null
  /** How many calls of it are under way. */
  calls: number
  /** Whether a commit given as failed answered it, so that it may be applied with no reply known. */
  unsure: boolean
}
/** What a caller read of an entity: the projection, and the step that left it. */
type Shown = Readonly<{ step: number; projection: Json }>
type Waiting = { readonly on: Member; readonly after: number; readonly life: number; status: 'waits' | 'cut' | Shown }

/** A call of the runtime's `settled`, with the process it was made in and the runs under way as it was made. */
type Settling = {
  readonly life: number
  readonly under: ReadonlyArray<Call>
  /**
   * Whether the process had something to do as the call was made, and no caller has acted since. A step that time alone
   * opens is something to do.
   */
  busy: boolean
  ended: boolean
}

/** Whether a call failed since a newer launch holds the database, as an older process beside one is told. */
export const isReplaced = (thrown: unknown) => thrown instanceof Unavailable && thrown.cause instanceof Replaced

const isDeadlock = (thrown: unknown): boolean =>
  thrown instanceof Unavailable && SqlError.isSqlError(thrown.cause) && thrown.cause.reason._tag === 'DeadlockError'

const messageOf = Schema.decodeUnknownSync(Inbound)

/**
 * What the cause of a suspension says where a world gave it: a message that an unmended version dies on, a state that
 * an unread one does not read, the death of a run, with a text or with none, a timer that a version moves past the
 * last date, or an operation that an idle version drops.
 */
const causes = [
  'broken',
  readsNothing,
  'the run died',
  'a value that no text shows',
  'encodes to what its schema does not decode',
  "the program dropped the operation under 'often'",
]

const same = (one: Json, other: Json) => JSON.stringify(ordered(one)) === JSON.stringify(ordered(other))

/** Plays `world` on `host`. */
export const play = (world: World, host: Host, stage: Stage): Effect.Effect<Played, never, Scope.Scope> =>
  Effect.gen(function*() {
    const faults: Array<Fault> = []
    const fault = (kind: string, detail: unknown) =>
      void faults.push({ kind: `${host.name}: ${kind}`, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) })
    const versions: [Version, Version] = [first, first]
    const requests: Array<Request | undefined> = []
    const waits: Array<Waiting> = []
    let sent = 0
    let now = 0
    // No version deployed reads an unread entity, so no caller reaches it.
    const unread = (on: Member) => versions[members[on].program].unread
    // The entities that a caller's request stepped since the process began, so that the version deployed activated them.
    const met = new Set<Member>()
    // The programs whose rows a `reindex` wrote since their last deploy, and the last reading of each entity.
    const reindexed = new Set<Which>()
    const last = new Map<Member, Shown>()
    // The latest date noted to each entity, in milliseconds, and how many times it may have been moved by a tick.
    const noted = members.map(() => ({ latest: 0, moves: 0 }))
    // Whether the commits of the act under way may be given as failed.
    let losing = false
    // Whether the act under way opens two transactions at once, which may take two entities in opposite orders. The
    // server then fails one of them, or a step or a `reindex` that waits between them. No other call may deadlock.
    let crossing = false
    const givenUp = (thrown: unknown) => crossing && isDeadlock(thrown)
    // The runs told to have sent from their finalizers as they were cut short.
    const cut = new Set<string>()
    // The calls of `settled` that no look has found ended, and whether the last look found something to do.
    const scope = yield* Effect.scope
    const settlings = new Set<Settling>()
    let busy = false

    /**
     * Whether a caller may be given a defect for `message`: an unmended version dies on `Break`, and a value that
     * cannot be stored and read back may be refused. A program that takes a message is never told otherwise.
     */
    const refusable = (to: Member, message: Inbound): boolean => {
      const { mended, shift } = versions[members[to].program]
      return (message._tag === 'Break' && !mended) || (message._tag === 'Postpone' && noted[to]!.latest + noted[to]!.moves * tick > lastDate) ||
        (message._tag === 'Alarm' && DateTime.toEpochMillis(message.at) + shift * tick > lastDate) ||
        drops(to, message)
    }

    /** Whether `message` drops an operation under way that is not droppable, which no version may apply. */
    const drops = (to: Member, message: Inbound): boolean =>
      message._tag === 'Stop' && message.slot !== 'loose' &&
      !(message.slot === 'often' && versions[members[to].program].idle)

    /**
     * What `call` is answered, or `Failed` where it dies, which breaks a promise unless `may` says it may. `may` is asked
     * once the call has ended, since a message sent beside it may be what it dies of.
     */
    const answered = <A, E>(
      what: string,
      call: Effect.Effect<A, E>,
      read: (value: A) => string,
      may = () => false,
    ): Effect.Effect<string> =>
      Effect.map(Effect.exit(call), (exit) => {
        if (Exit.isSuccess(exit)) return read(exit.value)
        if (losing && Cause.squash(exit.cause) instanceof Unavailable) return 'Unavailable'
        if (!may()) fault(`${what} dies: ${textOf(Cause.squash(exit.cause))}`, Cause.pretty(exit.cause))
        return 'Failed'
      })

    /** Notes the dates that `message` may leave in the state of `to`. */
    const dated = (to: Member, message: Inbound) => {
      const held = noted[to]!
      if (message._tag === 'Postpone') held.moves++
      if (message._tag === 'Note' && message.value.when !== null) {
        held.latest = Math.max(held.latest, DateTime.toEpochMillis(message.value.when))
      }
    }

    /** The answer to a send of `message` under `request`, of which nothing is noted until `heard` notes it. */
    const sending = (request: Request, requestId: string, message: Inbound, within = false): Effect.Effect<string, 'rolled back'> => {
      const { program, id } = members[request.to]
      const call = host.handle(program).send(id, message, { requestId })
      const may = () => refusable(request.to, message)
      dated(request.to, message)
      request.calls++
      return Effect.flatMap(Effect.exit(call), (exit) => {
        if (Exit.isSuccess(exit) || !givenUp(Cause.squash(exit.cause))) {
          return answered('a send', exit, (answer) => JSON.stringify(answer), may)
        }
        return within ? Effect.fail('rolled back' as const) : Effect.succeed('given up')
      })
    }

    const heard = (request: Request, message: Inbound, answer: string): string => {
        const alone = request.calls-- === 1
        // A step that a deadlock ended has stored nothing: its message is not applied, and the entity is not activated.
        if (answer === 'given up') return answer
        met.add(request.to)
        if (answer === 'Unavailable') request.unsure = true
        if (answer === 'Unavailable' || answer === 'Failed' || answer === '{"_tag":"Suspended"}') return answer
        if (request.reply !== null && request.reply !== answer) {
          fault('a retry is answered otherwise', `${request.reply}, then ${answer}`)
        }
        if (request.reply === null) {
          request.reply = answer
          if (alone && !request.unsure) request.taken = message.nonce
          if (answer === '{"_tag":"Accepted"}' && request.taken !== null && drops(request.to, message)) {
            fault('a step drops an operation under way', message)
          }
        }
        return answer
    }

    const asked = (request: Request, requestId: string, message: Inbound): Effect.Effect<string> =>
      Effect.map(Effect.orDie(sending(request, requestId, message)), (answer) => heard(request, message, answer))

    const waited = (on: Member, beyond: number) =>
      Effect.gen(function*() {
        const { program, id } = members[on]
        const handle = host.handle(program)
        const read = yield* Effect.exit(handle.read(id))
        if (Exit.isFailure(read) || read.value === null) return 'not read'
        const waiting: Waiting = { on, after: read.value.step + beyond, life: stage.life, status: 'waits' }
        waits.push(waiting)
        yield* Effect.forkScoped(Effect.exit(Effect.onExit(handle.readAfter(id, waiting.after), (exit) =>
          Effect.sync(() => {
            if (Exit.isSuccess(exit)) waiting.status = exit.value
            else if (Cause.hasInterruptsOnly(exit.cause) || isReplaced(Cause.squash(exit.cause))) waiting.status = 'cut'
            else fault(`a reading dies: ${textOf(Cause.squash(exit.cause))}`, id)
          }))))
        return 'waits'
      })

    /** Calls `calm`, the `settled` of the process of `life`, beside what comes next. */
    const settling = (calm: Effect.Effect<void> | null, life = stage.life, working = busy): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (calm === null) return Effect.void
        const one: Settling = { life, under: stage.underWay(), busy: working, ended: false }
        settlings.add(one)
        return Effect.asVoid(Effect.forkIn(Effect.map(Effect.exit(calm), (exit) => {
          one.ended = true
          if (Exit.isFailure(exit)) fault(`settled dies: ${textOf(Cause.squash(exit.cause))}`, Cause.pretty(exit.cause))
        }), scope))
      })

    /**
     * The promises of `settled`, once every fiber waits. The process has something to do while a run is under way, or
     * while an entity that is read, and is not suspended, holds an operation or a timer due. Time alone gives nothing
     * to a process that has nothing to do. So a call made with something to do, beside no caller, ended too soon where
     * something is left. Beside a caller, it did where a run was under way from the call until now. `owing` says that a
     * commit given as failed may have left a step owed, which no reading shows.
     */
    const settledChecked = (all: ReadonlyArray<Read | null>, owing: boolean) => {
      const under = stage.underWay()
      const held = all.flatMap((one) => one === null || one.found.suspension !== null ? [] : one.found.work)
        .flatMap(({ work }) => {
          if (!isTimer(work)) return [runOf(work)]
          return DateTime.toEpochMillis(work.at) <= now ? ['a timer due'] : []
        })
      busy = under.length > 0 || held.length > 0
      const left = [...under.map(({ run }) => run), ...held]
      const kinds = new Set<string>()
      for (const one of settlings) {
        if (one.life !== stage.life) {
          if (!one.ended) kinds.add('settled goes on in a process that has stopped')
        } else if (one.ended) {
          const throughout = one.busy || one.under.some((run) => under.includes(run))
          if (busy && throughout) kinds.add('settled ends with something to do')
        } else {
          if (busy || owing) continue
          kinds.add('settled goes on with nothing to do')
        }
        settlings.delete(one)
      }
      for (const kind of kinds) fault(kind, left)
    }

    /**
     * Time passes by `ticks`, with a call of `settled` beside each step that time opens. The runtime's calls are judged
     * after each tick, since a later tick may start what an earlier call rightly did not wait for.
     */
    const passing = (ticks: number, firing?: Member): Effect.Effect<void> =>
      Effect.suspend(() => {
        const until = now + ticks * tick
        const after = Effect.suspend(() => {
          now += tick
          return settlings.size === 0 ? Effect.void : Effect.map(everyRead, (all) => settledChecked(all, false))
        })
        const beside = Effect.suspend(() => settling(host.settled(), stage.life, true))
        return Effect.andThen(host.advance(ticks, beside, after, firing), Effect.sync(() => void (now = until)))
      })

    /** A step of each entity that changes nothing of it: a creation of what is created already. */
    const touched = Effect.forEach(everyMember, (on) =>
      Effect.suspend(() => {
        if (unread(on)) return Effect.void
        const { program, id } = members[on]
        met.add(on)
        return Effect.map(
          answered('a creation', host.handle(program).create(id, { requestId: 'again', flags: id }), ({ _tag }) => _tag),
          (answer) => {
            if (answer !== 'AlreadyExists' && answer !== 'Failed') fault('an entity is created twice', answer)
          },
        )
      }), { discard: true })

    const forkedAct = (act: Forked): Effect.Effect<string, never, Scope.Scope> =>
      Effect.suspend(() => {
        switch (act.act) {
          case 'Send': {
            if (unread(act.to)) return Effect.succeed('unread')
            const at = sent++
            const message = messageOf({ ...act.say, nonce: `n${at}` })
            const request: Request = { to: act.to, messages: [message], reply: null, taken: null, calls: 0, unsure: false }
            requests[at] = request
            return asked(request, `q${at}`, message)
          }
          case 'Retry':
          case 'Reuse': {
            const at = sent === 0 ? 0 : act.pick % sent
            const request = requests[at]
            if (request === undefined || unread(request.to)) return Effect.succeed('nothing to send again')
            if (act.act === 'Retry') return asked(request, `q${at}`, request.messages[0]!)
            const message = messageOf({ ...act.say, nonce: `n${at}+${request.messages.length}` })
            request.messages.push(message)
            return asked(request, `q${at}`, message)
          }
          case 'Joined': {
            const sends = act.sends.filter(({ to }) => !unread(to))
            if (sends.length === 0) return Effect.succeed('unread')
            const begun: Array<{ readonly request: Request; readonly message: Inbound; answer: string }> = []
            const all = Effect.gen(function*() {
              for (const { to, say } of sends) {
                const at = sent++
                const message = messageOf({ ...say, nonce: `n${at}` })
                const request: Request = { to, messages: [message], reply: null, taken: null, calls: 0, unsure: false }
                requests[at] = request
                const one = { request, message, answer: 'given up' }
                begun.push(one)
                one.answer = yield* sending(request, `q${at}`, message, true)
              }
              if (act.rolls) return yield* Effect.fail('rolled back' as const)
            })
            return Effect.map(host.transaction(all), (how) => {
              for (const { request, message, answer } of begun) {
                if (how === 'committed') heard(request, message, answer)
                // The request was never made, or no one knows, and it may be sent again.
                else request.calls--
                if (how === 'unsure') request.unsure = true
              }
              return `${how}: ${begun.map(({ answer }) => answer).join()}`
            })
          }
          case 'Wait':
            return unread(act.on) ? Effect.succeed('unread') : waited(act.on, act.beyond)
          case 'Release':
            return Effect.sync(() => stage.release(act.pick, act.then, act.answered))
          case 'Reindex':
            if (versions[act.program].unread) return Effect.succeed('unread')
            return answered('a reindex', Effect.catchIf(host.handle(act.program).reindex, givenUp, () => Effect.succeed(null)), (done) => {
              if (done === null) return 'given up'
              if (done.failed.length > 0) fault('a reindex leaves a row', done.failed)
              reindexed.add(act.program)
              return 'reindexed'
            })
          case 'Sweep':
            if (versions[act.program].unread) return Effect.succeed('unread')
            return answered('a sweep', host.handle(act.program).sweep, () => 'swept')
        }
      })

    const played = (act: Act): Effect.Effect<Json, never, Scope.Scope> =>
      Effect.suspend((): Effect.Effect<Json, never, Scope.Scope> => {
        const atOnce = act.act === 'Together' || act.act === 'Lossy' ? act.acts : []
        crossing = atOnce.filter((one) => one.act === 'Joined').length > 1
        switch (act.act) {
          case 'Together':
            return Effect.gen(function*() {
              const answers = yield* Effect.all(atOnce.map(forkedAct), { concurrency: 'unbounded' })
              // On a server a deadlock may end the send of a run, and a `reindex` may hold an entity whose timer is due.
              // The runtime tries either again after `retry`, which is a tick. No other host has a reason to wait for it.
              if (crossing || atOnce.some((one) => one.act === 'Reindex')) {
                yield* host.quiet
                if (host.name !== 'pg') yield* looked
                yield* passing(1)
              }
              return answers
            })
          case 'Lossy':
            return Effect.gen(function*() {
              losing = true
              yield* host.losing(act.commits)
              const answers = yield* Effect.all(act.acts.map(forkedAct), { concurrency: 'unbounded' })
              yield* host.quiet
              yield* host.losing([])
              losing = false
              if (act.touched === true) {
                yield* settling(host.settled())
                yield* host.quiet
                yield* touched
                yield* host.quiet
              }
              // A run may have created entities of `late`, which no caller steps.
              settledChecked(yield* everyRead, act.touched !== true || act.acts.some((one) => one.act === 'Release'))
              // What failed is tried again after `retry`, which is a tick.
              yield* passing(1)
              return answers
            })
          case 'Advance':
            return Effect.as(passing(act.ticks), 'advanced')
          case 'Fire':
            return Effect.flatMap(read(act.on), (one) => {
              const due = one === null || one.found.suspension !== null ? [] : one.found.work.flatMap(({ work }) =>
                isTimer(work) ? [(DateTime.toEpochMillis(work.at) - now) / tick] : []
              )
              const [ticks] = due
              // A timer due at the last date is no time that a world reaches.
              if (ticks === undefined || ticks <= 0 || ticks > 40) return Effect.succeed('no timer soon')
              return Effect.as(passing(ticks, act.on), 'fired')
            })
          case 'Slow':
            return Effect.as(host.slow(act.yields), 'slow')
          case 'Restart':
            stage.life++
            met.clear()
            return Effect.as(host.restart(versions, null, act.beside === true ? 'Beside' : 'Dead'), 'restarted')
          case 'Crash': {
            const run = stage.ending(act.pick)
            stage.life++
            met.clear()
            return Effect.as(host.restart(versions, null, 'Dead', run), run ?? 'no run ends')
          }
          case 'Deploy':
            versions[act.program] = act.version
            stage.life++
            met.clear()
            reindexed.delete(act.program)
            return Effect.as(host.restart(versions, act.program, act.beside === true ? 'Beside' : 'Dead'), 'deployed')
          case 'Drain':
            return Effect.gen(function*() {
              const answers: Array<string> = []
              yield* host.drain
              yield* host.quiet
              for (const one of act.acts) {
                if (yield* host.drained) break
                answers.push(yield* forkedAct(one))
                yield* host.quiet
              }
              answers.push((yield* host.drained) ? 'drained' : 'cut')
              now += tick
              stage.life++
              met.clear()
              if (act.deploys !== undefined) {
                versions[act.deploys.program] = act.deploys.version
                reindexed.delete(act.deploys.program)
              }
              yield* host.restart(versions, act.deploys?.program ?? null, 'Drained')
              return answers
            })
          case 'Resume': {
            if (unread(act.on)) return Effect.succeed('unread')
            return answered('a resumption', host.resume(act.on, act.own === true), ({ _tag }) => _tag)
          }
          default:
            return forkedAct(act)
        }
      })

    /** The entity `on` as an operator and a caller read it, or null where it is not read. */
    const read = (on: Member) =>
      Effect.suspend(() => {
        if (unread(on)) return Effect.succeed(null)
        const { program, id } = members[on]
        const handle = host.handle(program)
        const reading = Effect.all([
          handle.inspect(id),
          handle.read(id),
          handle.query({ limit: members.length, order: { index: 'alarm' } }),
          handle.suspended,
        ])
        return Effect.map(Effect.exit(reading), (exit) => {
          if (Exit.isFailure(exit)) {
            fault(`an entity stored is not read back: ${textOf(Cause.squash(exit.cause))}`, id)
            return null
          }
          const [found, shown, rows, suspended] = exit.value
          if (found === null || shown === null) {
            fault('an entity is lost', id)
            return null
          }
          return { id, found, shown, rows, suspended, state: projected(found.state) }
        })
      })
    type Read = NonNullable<Effect.Success<ReturnType<typeof read>>>
    const everyRead = Effect.forEach(everyMember, read)

    /** The promises each reading of the entities shows. */
    const checked = (on: Member, { id, found, shown, rows, suspended, state }: Read, all: ReadonlyArray<Read | null>) => {
      if (!same(state, shown.projection)) fault('a row of the read model is not the projection of the state', id)
      const { program } = members[on]
      const { shift } = versions[program]
      const row = rows.find((one) => one.id === id)
      if (row === undefined || !same(row.projection, state)) fault('a query does not give an entity as it is', id)
      // A row holds the index of the version that wrote it, until a `reindex`.
      else if (reindexed.has(program) && row.indexes.alarm !== indexed(state.alarm, shift)) {
        fault('a reindex leaves an index as it was', id)
      }
      const listed = suspended.filter((one) => one.id === id)
      if (JSON.stringify(listed) !== JSON.stringify(found.suspension === null ? [] : [found.suspension])) {
        fault('the suspended entities are not listed as each is read', id)
      }
      const since = suspended.map((one) => DateTime.toEpochMillis(one.since))
      if (since.some((at, place) => at < since[place - 1]!)) fault('the longest suspended is not listed first', since)
      const before = last.get(on)
      if (before !== undefined && (before.step < shown.step) === same(before.projection, shown.projection)) {
        fault('the step of a reading does not follow its projection', id)
      }
      last.set(on, shown)
      for (const { on: other, status, after, life } of waits) {
        if (other !== on) continue
        if (status === 'waits') {
          if (life !== stage.life) fault('a reading outlives its process', id)
          if (shown.step > after) fault('a reading waits past its step', id)
        } else if (status === 'cut') {
          if (life === stage.life) fault('a reading is cut with no restart', id)
        } else if (status.step <= after) fault('a reading ends before its step', id)
        else if (status.step === shown.step && !same(status.projection, shown.projection)) {
          fault('a reading that waited is not the one of its step', id)
        }
      }
      for (const said of state.applied) {
        const run = said.endsWith('@free') ? said.slice(0, -'@free'.length) : null
        if (run === null || stage.freed.has(run) || cut.has(run)) continue
        cut.add(run)
        fault('a run cut short sends from its finalizers', run)
      }
      for (const { message } of found.mailbox) {
        if (message._tag !== 'Done' && message._tag !== 'Watched') continue
        const run = runOf(message._tag === 'Done' ? { by: id, ...message } : { by: id, slot: 'loose', ...message })
        if (host.dropped.has(run)) fault('a completion told as dropped is kept', run)
      }
      if (found.suspension !== null) {
        const { cause } = found.suspension
        if (!causes.some((known) => cause.includes(known))) fault(`an entity is suspended by no act: ${textOf(cause)}`, id)
        return
      }
      const running = stage.waiting()
      const held = found.work.flatMap(({ work }) => isTimer(work) ? [] : [runOf(work)])
      for (const one of running) {
        if (one.startsWith(`${id}/`) && !held.some((run) => one.startsWith(`${run}@`))) {
          fault('a run goes on that the state does not hold', one)
        }
      }
      for (const { work } of found.work) {
        if (isTimer(work)) {
          const at = DateTime.toEpochMillis(work.at)
          if (at <= now) fault('a timer that is due does not fire', id)
          if (met.has(on) && at !== indexed(state.alarm, shift)) fault('a step leaves the timer of the version before', id)
          continue
        }
        if (running.filter((one) => one.startsWith(`${runOf(work)}@`)).length > 1) {
          fault('a run is called twice at once', runOf(work))
        }
        // A run whose receiver is suspended waits for its reply.
        if (work._tag !== 'Loose' && [work.to, work.holds].some((to) => to !== null && all[to]?.found.suspension)) continue
        if (!running.some((one) => one.startsWith(`${runOf(work)}@`))) {
          fault('the state holds an operation that does not run', runOf(work))
        }
      }
    }

    /** Every entity as it is read, once the promises that the readings show are checked. */
    const looked = Effect.map(everyRead, (all) => {
      for (const on of everyMember) {
        const one = all[on]
        if (one) checked(on, one, all)
      }
      settledChecked(all, false)
      return all
    })

    const shownOf = (one: Read | null): Json =>
      one === null ? null : {
        state: one.state,
        mailbox: one.found.mailbox.map(({ incarnation, message }) => ({ incarnation, ...message })),
        work: one.found.work.map(({ key, incarnation, work }) => ({
          key: key.name,
          incarnation,
          work: isTimer(work) ? DateTime.toEpochMillis(work.at) : runOf(work),
        })),
        suspended: one.found.suspension?.cause ?? null,
      } as Json

    const looks: Array<Look> = []
    let alike = true
    let before: ReadonlyArray<Read | null> = []
    for (const act of world) {
      if (act.act !== 'Advance' && act.act !== 'Fire') {
        busy = false
        for (const one of settlings) one.busy = false
      }
      const [life, calm] = [stage.life, host.settled()]
      yield* settling(calm)
      const answers = yield* played(act)
      if (host.ended()) return { faults: [...faults, ...host.faults], looks }
      // The process that stopped is asked once more.
      if (life !== stage.life) yield* settling(calm, life)
      yield* host.quiet
      const all = yield* looked
      if (act.act === 'Lossy' || (act.act === 'Together' && !commute(act.acts))) alike = false
      // A run dies by itself where the entity it `holds` is one that no version reads, and its own entity is suspended.
      // That death has no order with what else the act began, as a timer due or a message of another run.
      const fell = (one: Read | null, on: number) =>
        one !== null && !before[on]?.found.suspension && one.found.suspension?.cause.includes(readsNothing)
      if (all.some(fell)) alike = false
      before = all
      if (alike) looks.push({ answers, running: stage.waiting(), entities: all.map(shownOf) })
    }

    const lossy = world.some(({ act }) => act === 'Lossy')
    // Of the messages sent under one request, the one that was answered first is applied, once, where it was accepted.
    for (const [on, one] of (yield* everyRead).entries()) {
      if (one === null) continue
      const { applied, seen } = one.state
      if (new Set(applied).size < applied.length) fault('a message is applied twice', applied)
      for (const request of requests) {
        if (request?.to !== on) continue
        const nonces = request.messages.map(({ nonce }) => nonce)
        const taken = nonces.filter((nonce) => applied.includes(nonce))
        if (taken.length > 1) fault('two messages of one request are applied', taken)
        if (request.reply === null && request.unsure) continue
        const accepted = request.reply === '{"_tag":"Accepted"}'
        if (!accepted && taken.length > 0) fault('a message not accepted is applied', taken)
        if (accepted && !(request.taken === null ? taken.length > 0 : taken.includes(request.taken))) {
          fault('a message accepted is not applied', nonces)
        }
      }
      for (const told of seen) {
        if (told.startsWith('stale')) fault('an answer of an earlier run is delivered', told)
        // A commit given as failed may store an operation in the last step of a process, which nobody then starts.
        const run = `${members[on]!.id}/${told.replace(' unknown', '')}`
        if (told.endsWith(' unknown') && !lossy && !stage.begun.includes(run)) fault('a run that never began is given unknown', run)
      }
    }
    if (!host.calledAgain) {
      const once = stage.begun.filter((run) => run.includes('/once/'))
      if (new Set(once).size < once.length) fault('a run at most once is called twice', once)
    }
    return { faults: [...faults, ...host.faults], looks }
  })

const field = (json: Json | undefined, name: string): Json =>
  (typeof json === 'object' && json !== null ? (json as Readonly<Record<string, Json>>)[name] : undefined) ?? null

/** What of two states differs: its fields, and of what the entity's work told it, each kind of thing told. */
const partsApart = (one: Json, two: Json): string => {
  const told = (state: Json) => (field(state, 'seen') ?? []) as ReadonlyArray<string>
  const kinds = [one, two].flatMap((state, at) => told(state).filter((what) => !told(at === 0 ? two : one).includes(what)))
    .map((what) => what.replace(/\w+\/\d+ |[ ].*/g, ''))
  const fields = ['applied', 'value', 'alarm', 'starts', 'errands', 'watch'].filter((name) => !same(field(one, name), field(two, name)))
  return [...new Set([...kinds, ...fields])].sort().join(' and ')
}

/** Where the host `name` first shows a caller or a runner what the runtime, `reference`, does not. */
export const differences = (
  name: string,
  world: World,
  reference: ReadonlyArray<Look>,
  other: ReadonlyArray<Look>,
): ReadonlyArray<Fault> => {
  const versions: [Version, Version] = [first, first]
  for (const [at, look] of reference.entries()) {
    const act = world[at]!
    if (act.act === 'Deploy') versions[act.program] = act.version
    if (act.act === 'Drain' && act.deploys !== undefined) versions[act.deploys.program] = act.deploys.version
    const beside = versions.some(({ unread }) => unread) ? ', beside a program that reads nothing' : ''
    const second = other[at]
    // The world ended on this host, which says why by a fault of its own.
    if (second === undefined) return []
    const apart = (what: string, one: Json, two: Json): ReadonlyArray<Fault> | undefined =>
      same(one, two) ? undefined : [{
        kind: `${name}: ${what} not as on the runtime${beside}`,
        detail: `after act ${at}, ${act.act}: ${JSON.stringify(one)} on the runtime, and ${JSON.stringify(two)}`,
      }]
    const answers = apart(`the answer of ${act.act} is`, look.answers, second.answers)
    if (answers !== undefined) return answers
    for (const on of everyMember) {
      const [one, two] = [look.entities[on]!, second.entities[on]!]
      // The first field apart names the kind, and the suspension comes first since it explains the others.
      for (const what of ['suspended', 'state', 'work', 'mailbox']) {
        const [left, right] = [field(one, what), field(two, what)]
        const found = apart(
          `the ${what} of an entity is${what === 'state' ? `, in ${partsApart(left, right)},` : ''}`,
          left,
          right,
        )
        if (found !== undefined) return found
      }
    }
    const runners = apart('a runner is', look.running, second.running)
    if (runners !== undefined) return runners
  }
  return []
}
