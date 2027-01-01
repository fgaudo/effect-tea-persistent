import type * as Brand from 'effect/Brand'
import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import { identity } from 'effect/Function'
import * as Schema from 'effect/Schema'
import * as Str from 'effect/String'
import type * as EffectTypes from 'effect/Types'

/**
 * What `update` returns for an inbound message that does not apply in the state, and what a program's `init` returns
 * for flags it does not create an entity from, with no reason given.
 */
export const reject: unique symbol = Symbol.for('@fgaudo/effect-tea-persistent/Rejected')

const RejectedWithTypeId: unique symbol = Symbol.for('@fgaudo/effect-tea-persistent/RejectedWith')

/** A rejection with a reason the caller can act on, stored with the reply. No state can be taken for it. */
export interface RejectedWith<Reason> {
  readonly [RejectedWithTypeId]: typeof RejectedWithTypeId
  /** The reason the caller is answered, in `Rejected`. */
  readonly reason: Reason
}

/**
 * Rejects with `reason`. Its type parameter is `const`, so a reason keeps its literal type where nothing around the
 * call types it, as in a case of `Match.valueTags`. A reply holds null for a rejection with no reason, so a
 * `rejection` schema that may encode a reason to null does not compile.
 */
export const rejectWith = <const Reason>(reason: Reason): RejectedWith<Reason> => ({
  [RejectedWithTypeId]: RejectedWithTypeId,
  reason,
})

/** A rejection, with a reason of the program's `rejection` schema or with none: what `update` gives for a message. */
export type Rejected<Reason = never> = typeof reject | RejectedWith<Reason>

/**
 * Whether what `update` or `init` returned is a rejection, with a reason or with none. Anything else is a state. So an
 * `update` may run one function on every state that its branches give, and return a rejection as it is.
 * `isRejected` does not read the reply of `send`, whose rejection is the case with the `_tag` `Rejected`.
 */
export const isRejected = (result: unknown): result is Rejected<unknown> =>
  result === reject || (typeof result === 'object' && result !== null && RejectedWithTypeId in result)

/** The reason of a rejection, null for a bare `reject`. */
export const reasonOf = <Reason>(rejected: Rejected<Reason>): Reason | null =>
  rejected === reject ? null : rejected.reason

/**
 * A rule of the program broken, which `defect` throws: a message that cannot arrive, a state that cannot be.
 * `reason` says which rule.
 */
export class InvariantDefect extends Data.TaggedError('InvariantDefect')<
  Readonly<{ reason: string; message: string }>
> {
  constructor({ reason }: Readonly<{ reason: string }>) {
    super({ reason, message: reason })
  }
}

/**
 * Thrown by `update` on a message that cannot arrive. On an internal message it suspends the entity, and on an
 * inbound one it fails the caller's request alone. An expression, so that it fits a
 * branch of a ternary or a `Match`; inside an operation, `Effect.die` is the way.
 */
export const defect = (reason: string): never => {
  throw new InvariantDefect({ reason })
}

/** A value JSON holds: what a schema encodes to, so that a runtime can write it. */
export type Json = Schema.Json

/**
 * Whether a value is JSON as it is, so that `JSON.stringify` writes what is read back: the type `Json` admits
 * `NaN` and `Infinity`, which are written `null`.
 */
const isJson = (value: unknown): boolean => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  // `every` passes over the holes of a sparse array, which `JSON.stringify` writes as `null`.
  if (Array.isArray(value)) return Array.from(value.keys(), (at) => at in value && isJson(value[at])).every(Boolean)
  return isPlainRecord(value) && Object.values(value).every(isJson)
}

/**
 * Whether a value is an object of plain fields, told by its prototype. `Predicate.isObject` takes a `Map` too, whose
 * entries `Object.entries` does not see.
 */
export const isPlainRecord = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** JSON with the fields of each object in order: two values that encode alike are then equal, field for field. */
export const ordered = (json: Json): Json =>
  Array.isArray(json)
    ? json.map(ordered)
    : typeof json === 'object' && json !== null
    ? Object.fromEntries(
      Object.entries(json)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([field, value]) => [field, ordered(value as Json)]),
    )
    : json

/** JSON as text with the fields of each object in order: two values that encode alike give the same text. */
export const canonical = (json: Json): string => JSON.stringify(ordered(json))

const encoders = new WeakMap<object, (value: unknown) => unknown>()
const decoders = new WeakMap<object, (json: unknown) => unknown>()

/** What `make` gives for `of`, a schema, a program or a value of one, made once for each. */
export const madeOnce = <A>(held: WeakMap<object, A>, of: object, make: () => A): A => {
  const made = held.get(of) ?? make()
  held.set(of, made)
  return made
}

/** The value `codec` reads from `json`, or what the schema throws. */
export const decode = <A>(codec: Schema.Codec<A, Json>, json: Json): A =>
  madeOnce(decoders, codec, () => Schema.decodeUnknownSync(codec))(json) as A

/**
 * What was thrown, as text: `ofError` of an error, and `String` of any other value. `String` throws on an object with
 * no prototype, as the `groups` of a match, and either throws on a value whose own text throws. `format` of
 * `effect/Formatter` shows any value, but it walks the whole of it, and a cause may hold a client or a response.
 */
const thrownText = (cause: unknown, ofError: (error: Error) => string): string => {
  try {
    return cause instanceof Error ? ofError(cause) : String(cause)
  } catch {
    return 'a value that no text shows'
  }
}

/** What was thrown, as text: an error's name and its whole message. */
export const textOf = (cause: unknown): string => thrownText(cause, (error) => `${error.name}: ${error.message}`)

/** Why a schema or a migration refused a value, as a reason holds it: the first line of what it threw. */
export const refusalOf = (cause: unknown): string => thrownText(cause, (error) => error.message.split('\n')[0]!)

/**
 * A value without the fields that its program left `undefined`, of a record, of an instance of a class of Schema, and of
 * the elements of an array. Any other object stays the one it is: a copy of a `Date` is no `Date`, and a `BigDecimal`
 * holds itself. A symbol stays, as the one of a timer.
 */
const withoutUnset = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) {
    const elements = value.map(withoutUnset)
    return elements.some((held, at) => held !== value[at]) ? elements : value
  }
  if (!isPlainRecord(value) && !Schema.isSchema(value.constructor)) return value
  const fields: Record<string, PropertyDescriptor> = Object.getOwnPropertyDescriptors(value)
  let isCopied = false
  for (const field of Object.keys(fields)) {
    const described = fields[field]!
    if (!('value' in described)) continue
    const held = withoutUnset(described.value)
    if (held !== undefined && held === described.value) continue
    isCopied = true
    if (held === undefined) delete fields[field]
    else described.value = held
  }
  return isCopied ? Object.create(Object.getPrototypeOf(value), fields) : value
}

/**
 * A value encoded by its schema, as a runtime writes it: one the schema refuses, or that encodes to what JSON
 * does not hold as it is, cannot be stored, and is a defect. `what` names it in the defect. A field that the program left
 * `undefined` is left out. One that the schema itself writes as `undefined`, as `Schema.OptionFromNullishOr` writes
 * `None`, is a defect, since left out it would be read as a field that the program left.
 */
export const encode = <A>(codec: Schema.Codec<A, Json>, value: A, what: string): Json => {
  const encodedOf = (given: () => unknown): unknown => {
    try {
      return madeOnce(encoders, codec, () => Schema.encodeSync(codec as Schema.Codec<unknown, unknown>))(given())
    } catch (cause) {
      throw new InvariantDefect({ reason: `the ${what} does not encode: ${refusalOf(cause)}` })
    }
  }
  const encoded = encodedOf(() => value)
  // The value is copied and encoded again only where it needs to be, since a state may be large.
  if (isJson(encoded)) return encoded as Json
  // The fields go from the value, where the program left them: what the schema wrote does not say whose an `undefined`
  // is. The two encodings are one text, or the schema wrote something in the place of a field that went.
  const written = encodedOf(() => withoutUnset(value))
  if (!isJson(written) || JSON.stringify(written) !== JSON.stringify(encoded)) {
    throw new InvariantDefect({ reason: `the ${what} encodes to what JSON does not hold` })
  }
  return written as Json
}

/** A value as a database gives it back, and the JSON it is stored as. */
export type Admitted<A> = Readonly<{ value: A; json: Json }>

/**
 * A value as a database gives it back: encoded by its schema, written as text, parsed and decoded, so `-0` is `0`. A
 * value that does not encode is a defect, as `encode` says. So is a value its schema does not decode back, since no
 * call would read it once stored. So is a value that comes back as one of another JSON, since each step would store
 * another. The order of the fields is no difference.
 */
export const readBack = <A>(codec: Schema.Codec<A, Json>, value: A, what: string): Admitted<A> => {
  const text = JSON.stringify(encode(codec, value, what))
  const json = JSON.parse(text) as Json
  let back: A
  try {
    back = decode(codec, json)
  } catch (cause) {
    throw new InvariantDefect({ reason: `the ${what} encodes to what its schema does not decode: ${refusalOf(cause)}` })
  }
  const again = encode(codec, back, what)
  if (JSON.stringify(again) !== text && canonical(again) !== canonical(json)) {
    throw new InvariantDefect({ reason: `the ${what} is decoded to a value that encodes otherwise` })
  }
  return { value: back, json }
}

/**
 * How the JSON one version of a program wrote is read by the next, by kind of stored value. Each kind is a pure
 * function from the JSON a version wrote to the JSON the one after it reads, and a kind left out is unchanged. It
 * works on the JSON, not on decoded values, because every schema encodes to what JSON holds: the
 * types and schemas of the version before do not live on in the code.
 */
export type Migration = Readonly<{
  /** Reads a stored state. */
  state?: (json: Json) => Json
  /** Reads a stored internal message: a timer's, and one waiting in the mailbox of a suspended entity. */
  internal?: (json: Json) => Json
  /** Reads an operation stored as work under way. */
  operation?: (json: Json) => Json
  /** Reads the reason of a stored reply. It gives null to drop the reason, and no migration after it runs. */
  rejection?: (json: Exclude<Json, null>) => Json
  /** Reads a stored projection, in the read model. */
  projection?: (json: Json) => Json
}>

/** A kind of stored value a migration reads: what a program's schemas write, each on its own. */
export type Migrated = keyof Migration

/**
 * What an index holds, and what a query compares it with: a string, a number or a boolean, or null where the entity
 * holds no value of the index. A time is its milliseconds, as a stored time is.
 */
export type Scalar = string | number | boolean | null

/** What an index of each type holds, by the name `typeof` gives the type. */
type Indexed = Readonly<{ string: string; number: number; boolean: boolean }>

/** The types an index is declared with. */
const indexTypes: ReadonlyArray<keyof Indexed> = ['string', 'number', 'boolean']

/**
 * An index, as `index` declares it: the type of its values, and the pure function that reads one off the projection,
 * or null for an entity that holds none. A store keeps the values of one type in one order, so an index has one.
 */
export type Index<Projection, Type extends keyof Indexed = keyof Indexed> = {
  readonly [Name in Type]: Readonly<{
    /** The type of the index's values, as `typeof` names it. */
    type: Name
    /** The value of the index on a projection, or null where the entity holds none. */
    read: (projection: Projection) => Indexed[Name] | null
  }>
}[Type]

/**
 * Declares an index by the type of its values: `index.string`, `index.number` or `index.boolean` of the function
 * that reads the value off the projection. Strings are ordered by their bytes of UTF-8, numbers as numbers, and
 * `false` before `true`.
 */
export const index: {
  /** An index of strings, or null. */
  readonly string: <Projection>(read: (projection: Projection) => string | null) => Index<Projection, 'string'>
  /** An index of finite numbers, or null. */
  readonly number: <Projection>(read: (projection: Projection) => number | null) => Index<Projection, 'number'>
  /** An index of booleans, or null. */
  readonly boolean: <Projection>(read: (projection: Projection) => boolean | null) => Index<Projection, 'boolean'>
} = {
  string: (read) => ({ type: 'string', read }),
  number: (read) => ({ type: 'number', read }),
  boolean: (read) => ({ type: 'boolean', read }),
}

/** An entity: the name of its program and its id. */
export type Address = Readonly<{ name: string; id: string }>

/** An entity as text, by which a map or a set of entities names it. */
export const addressText = ({ name, id }: Address): string => JSON.stringify([name, id])

/**
 * A key of an entity's work, as the machine, the storage and the runtime hold it: the name the program declares,
 * and for a key that takes one, its parameter as the key's schema encodes it, with the fields of each object in
 * order. Two keys are one when their names are the same and their parameters encode alike. A key without a
 * parameter has no `parameter`, so nothing reads a key's text to tell the two kinds apart.
 */
export type Key = Readonly<{ name: string; parameter?: Json }>

/** How a key is stored: in a suspension, and in a request that another entity's operation sent. */
export const KeyCodec = Schema.Struct({
  name: Schema.String,
  parameter: Schema.optionalKey(Schema.Json),
}) as unknown as Schema.Codec<Key, Json>

/** Who sent a message, or asked for a creation: a caller, another entity, or the entity's own work. */
export type Origin<Sender> =
  | Readonly<{ _tag: 'Self' }>
  | Readonly<{ _tag: 'Caller'; sender: Sender }>
  /** An operation of another entity. The runtime says which: an entity cannot pass for another. */
  | Readonly<{ _tag: 'Entity'; entity: Address }>

/**
 * A request, as it is stored and deduplicated: what names it among the requests to one entity. A caller's is the
 * request id its boundary gave, which the boundary makes unique among the callers of the entity. It holds no sender:
 * the sender is given with the call and reaches `init` or `update`, and nothing stores it. Another entity's is a run of
 * one of its operations, its entity, key and incarnation, under the name the operation gave the request. The entity's own
 * is the rehearsal's creation, which no one retries.
 */
export type Request =
  | Readonly<{ _tag: 'Caller'; id: string }>
  | Readonly<{ _tag: 'Operation'; entity: Address; key: Key; incarnation: number; name: string }>
  | Readonly<{ _tag: 'Self'; id: string }>

/** Who a caller's request is from. A sender left out is `null`, the sender of a program that takes none. */
export const callerOf = <Sender>(request: Readonly<{ sender?: Sender }> | undefined): Origin<Sender | null> => ({
  _tag: 'Caller',
  sender: request?.sender === undefined ? null : request.sender,
})

/**
 * What `update` is told of a message besides the message itself, and `init` of a creation besides the flags: when it is
 * handled, and who asked.
 */
export type Meta<Sender> = Readonly<{
  /** When the runtime handles the message or the creation, read once before `update` or `init`. */
  at: DateTime.Utc
  /**
   * Who sent the message: a caller with its sender, another entity, or the entity's own work. A creation is a caller's or
   * another entity's.
   */
  from: Origin<Sender>
}>

/**
 * What an inbound message is answered. `Accepted` and `Rejected` are stored under the request, and a retry gets them
 * again. A caller's are kept for the `keep` of the deploy, and an operation's for as long as its work.
 * `NotFound` is the runtime's, and is not: a caller's retry once the entity exists is applied. An operation's is kept
 * for its work, so a run after a crash is given it again. A caller outside may also get `Suspended`,
 * not stored either; `send` never does, since it waits.
 */
export type Reply<Reason> =
  | Readonly<{ _tag: 'Accepted' }>
  /** `reason` is null for a bare `reject`. */
  | Readonly<{ _tag: 'Rejected'; reason: Reason | null }>
  | Readonly<{ _tag: 'NotFound' }>

/**
 * The type of `update`: given a message and its meta, a function from the state to the next state or to a rejection.
 * It is pure, and reads time only from `meta.at`.
 */
export type Update<State, Message, Sender, Reason> = (
  message: Message,
  meta: Meta<Sender>,
) => (state: State) => State | Rejected<Reason>

/**
 * The entity's program and id, the work's key and its incarnation, and the id of the database: the same when a crash
 * restarts the work, and different for every other piece of work of every entity, in another database too. Only in a
 * copy of the database may other work have a key of the original. An idempotent runner passes it on to a service
 * outside, readable as JSON, or as its digest when the runner is declared with `operation.digest`. `inspect` gives it
 * while the work is under way.
 */
export type IdempotencyKey = string & Brand.Brand<'IdempotencyKey'>

/**
 * The idempotency key of the work under `key`, on the database of the id `database`. It holds the key's name, or for a
 * key with a parameter the name and the parameter's JSON, as JSON in place and not as a string of it:
 * `["Order","o-1",["charge","line-7"],4,"lu6xKovHDMBa"]`.
 */
export const idempotencyKey = (entity: Address, key: Key, incarnation: number, database: string): IdempotencyKey =>
  JSON.stringify([
    entity.name,
    entity.id,
    key.parameter === undefined ? key.name : [key.name, key.parameter],
    incarnation,
    database,
  ]) as IdempotencyKey

/** What a runner is told of an operation besides the operation itself: the id of its entity. */
export type RunnerMeta = Readonly<{ id: string }>

/** What an idempotent runner is told besides the operation: the id of its entity, and the idempotency key of the run. */
export type IdempotentRunnerMeta = RunnerMeta & Readonly<{ idempotencyKey: IdempotencyKey }>

/**
 * How an operation runs, and what a crash does to it, declared for each kind of operation. It sees the operation and
 * its meta, never the state: what else it uses is in the operation.
 */
export type Runner<Operation, Message, R> =
  /** Runs again with the same idempotency key, which it passes on: the world recognises it. */
  | Readonly<{
    delivery: 'Idempotent'
    /** Runs the operation, and ends with the internal message its entity is delivered. */
    run: (operation: Operation, meta: IdempotentRunnerMeta) => Effect.Effect<Message, never, R>
  }>
  /** Runs again as an idempotent one does, given the digest of its idempotency key. */
  | Readonly<{
    delivery: 'IdempotentDigest'
    /** Runs the operation, and ends with the internal message its entity is delivered. */
    run: (operation: Operation, meta: IdempotentRunnerMeta) => Effect.Effect<Message, never, R>
  }>
  /** Runs again, and may act twice. */
  | Readonly<{
    delivery: 'AtLeastOnce'
    /** Runs the operation, and ends with the internal message its entity is delivered. */
    run: (operation: Operation, meta: RunnerMeta) => Effect.Effect<Message, never, R>
  }>
  /** Never runs again: where the process holds no run of it and it may have started, `unknown` is delivered. */
  | Readonly<{
    delivery: 'AtMostOnce'
    /** Runs the operation, and ends with the internal message its entity is delivered. */
    run: (operation: Operation, meta: RunnerMeta) => Effect.Effect<Message, never, R>
    /** The message delivered for an operation whose process or whose runner died, so that its outcome is not known. */
    unknown: (operation: Operation) => Message
  }>
  /**
   * Acts on nothing: a state may drop it or change it while it runs, which interrupts it, and a crash runs it again.
   * It sends to no entity and creates none, since a request is an act on the receiver.
   */
  | Readonly<{
    delivery: 'Droppable'
    /** Runs the operation, and ends with the internal message its entity is delivered. */
    run: (operation: Operation, meta: RunnerMeta) => Effect.Effect<Message, never, R>
  }>

/** What a droppable runner's effect is checked against where its services `R` hold `Entities`. */
interface SendsToNoEntity {
  readonly 'a droppable operation sends to no entity, and creates none': unique symbol
}

/**
 * The services `R` of a droppable runner, or `SendsToNoEntity` where `R` holds `Entities`. The runner's effect is
 * checked against it, and the compiler's message names the rule. TypeScript still infers `R` from the runner.
 */
type WithoutEntities<R> = [Extract<R, Entities>] extends [never] ? R : SendsToNoEntity

/**
 * The runner of an operation, with its delivery: what a crash during the operation does to it. Called as a
 * function, it declares an idempotent runner: one run again after a crash, under the same idempotency key, which it
 * passes to the service it calls.
 */
export const operation: {
  /** An idempotent operation, which passes its idempotency key on. */
  <Operation, Message, R>(
    run: (operation: Operation, meta: IdempotentRunnerMeta) => Effect.Effect<Message, never, R>,
  ): Runner<Operation, Message, R>
  /** An idempotent operation given the digest of its idempotency key, for a service that caps a key's length. */
  readonly digest: <Operation, Message, R>(
    run: (operation: Operation, meta: IdempotentRunnerMeta) => Effect.Effect<Message, never, R>,
  ) => Runner<Operation, Message, R>
  /**
   * An operation run again after a crash, with no idempotency key: for an action that is the same however many
   * times it runs, as a request to another entity under a name.
   */
  readonly atLeastOnce: <Operation, Message, R>(
    run: (operation: Operation, meta: RunnerMeta) => Effect.Effect<Message, never, R>,
  ) => Runner<Operation, Message, R>
  /**
   * An operation never run again after a crash, as an email a second copy of is worse than none. An operation whose
   * process or whose runner died delivers the message that `unknown` gives instead, which says that its outcome is not
   * known.
   */
  readonly atMostOnce: <Operation, Message, R>(
    run: (operation: Operation, meta: RunnerMeta) => Effect.Effect<Message, never, R>,
    unknown: (operation: Operation) => Message,
  ) => Runner<Operation, Message, R>
  /**
   * An operation that acts on nothing, which a state may drop or change while it runs. A runner
   * whose services hold `Entities` does not compile, since a droppable operation sends to no entity.
   */
  readonly droppable: <Operation, Message, R>(
    run: (operation: Operation, meta: RunnerMeta) => Effect.Effect<Message, never, WithoutEntities<R>>,
  ) => Runner<Operation, Message, R>
} = Object.assign(
  <Operation, Message, R>(
    run: (operation: Operation, meta: IdempotentRunnerMeta) => Effect.Effect<Message, never, R>,
  ): Runner<Operation, Message, R> => ({ delivery: 'Idempotent', run }),
  {
    digest: <Operation, Message, R>(
      run: (operation: Operation, meta: IdempotentRunnerMeta) => Effect.Effect<Message, never, R>,
    ): Runner<Operation, Message, R> => ({ delivery: 'IdempotentDigest', run }),
    atLeastOnce: <Operation, Message, R>(
      run: (operation: Operation, meta: RunnerMeta) => Effect.Effect<Message, never, R>,
    ): Runner<Operation, Message, R> => ({ delivery: 'AtLeastOnce', run }),
    atMostOnce: <Operation, Message, R>(
      run: (operation: Operation, meta: RunnerMeta) => Effect.Effect<Message, never, R>,
      unknown: (operation: Operation) => Message,
    ): Runner<Operation, Message, R> => ({ delivery: 'AtMostOnce', run, unknown }),
    droppable: <Operation, Message, R>(
      run: (operation: Operation, meta: RunnerMeta) => Effect.Effect<Message, never, WithoutEntities<R>>,
    ): Runner<Operation, Message, R> => ({
      delivery: 'Droppable',
      // The runner that compiles needs `R`, since where `R` holds `Entities` no runner compiles.
      run: run as (operation: Operation, meta: RunnerMeta) => Effect.Effect<Message, never, R>,
    }),
  },
)

const TimerTypeId: unique symbol = Symbol.for('@fgaudo/effect-tea-persistent/Timer')

/** A timer, as `work` returns it under a key: data, which the runtime arms while the state holds it. */
export interface Timer<Message> {
  readonly [TimerTypeId]: typeof TimerTypeId
  /** When the timer fires, a whole millisecond. */
  readonly at: DateTime.Utc
  /** The internal message the timer sends its entity when it fires. */
  readonly message: Message
}

/**
 * A timer that sends `message` to its entity at `at`, a whole millisecond: a step whose work holds a timer due
 * between two milliseconds, or past the last date of a `DateTime`, is a defect. `Message` is `const`, so that a message's tag stays its literal
 * where nothing gives the call a type to infer from, as in a branch of `Match.valueTags`. `work` checks it against
 * the program's internal messages. `const` also makes an array a readonly tuple, which a mutable array of
 * `Schema.mutable` does not take, so a program with one writes `timer<Internal>(…)`.
 */
export const timer = <const Message>(at: DateTime.Utc, message: Message): Timer<Message> => ({
  [TimerTypeId]: TimerTypeId,
  at,
  message,
})

export const isTimer = (work: unknown): work is Timer<unknown> =>
  typeof work === 'object' && work !== null && TimerTypeId in work

/** The work under a key: an operation, which is the program's own data, or a timer. */
export type Piece<Operation, Message> = Operation | Timer<Message>

/**
 * The work a state holds, by key. A program's keys are declared, so a state holds work under those and no
 * others. Under a key with a parameter, the work is a piece for each parameter, as pairs: two
 * parameters are the same when they encode alike, which a map does not compare by. A key whose
 * value is `undefined` holds no work, as a key left out does.
 */
export type Work<Key extends string, Parameter, Operation, Message> = {
  readonly [K in Key]?:
    | (K extends keyof Parameter ? ReadonlyArray<readonly [Parameter[K], Piece<Operation, Message>]>
      : Piece<Operation, Message>)
    | undefined
}

/**
 * How a program holds its keys: for each name, the schema of its parameter, or null for a key without one. A
 * declaration lists them, and `program` makes this record of the list.
 */
export type Keys<Key extends string, Parameter> = {
  readonly [K in Key]: K extends keyof Parameter ? Schema.Codec<Parameter[K], Json> : null
}

const KeyWithParameterTypeId: unique symbol = Symbol.for('@fgaudo/effect-tea-persistent/KeyWithParameter')

/** A key that takes a parameter, as a declaration lists it: its name, and the schema of its parameter. */
export interface KeyWithParameter<Name extends string, Parameter> {
  readonly [KeyWithParameterTypeId]: typeof KeyWithParameterTypeId
  /** The key's name, which `work` returns the key's work under. */
  readonly name: Name
  /** The schema of the key's parameter, which tells apart two pieces of work under one name. */
  readonly parameter: Schema.Codec<Parameter, Json>
}

/**
 * A key that takes a parameter, for the list of a declaration's keys: `keys: ['fee', key('charge', Schema.String)]`.
 * A key without one is its name alone.
 */
export const key = <const Name extends string, Parameter>(
  name: Name,
  parameter: Schema.Codec<Parameter, Json>,
): KeyWithParameter<Name, Parameter> => ({ [KeyWithParameterTypeId]: KeyWithParameterTypeId, name, parameter })

/** What a declaration lists as its keys: a name for a key without a parameter, or a `key` for one with. */
export type DeclaredKeys = ReadonlyArray<string | KeyWithParameter<string, unknown>>

/** The name of an entry of a declaration's list of keys. */
type NameOf<Entry> = Entry extends KeyWithParameter<infer Name, unknown> ? Name : Entry & string

/** The record of keys a declaration's list makes, as `Keys` holds them. */
type KeysOf<List extends DeclaredKeys> = {
  readonly [Entry in List[number] as NameOf<Entry>]:
    Entry extends KeyWithParameter<string, infer Parameter> ? Schema.Codec<Parameter, Json> : null
}

/**
 * What a list of keys must also be: nothing more where every name is a literal type. A list whose names widened to
 * `string`, as an array written outside the call without `as const` does, would make every key declared, so it does
 * not compile.
 */
type LiteralNames<List extends DeclaredKeys> = string extends NameOf<List[number]>
  ? Readonly<{ 'each key is named by a literal: write the list in the call, or `as const`': never }>
  : unknown

/** What `work` returns for a state that holds no work: no operation and no timer. */
export const noWork: Readonly<Record<string, never>> = Object.freeze({})

/**
 * The types of a program, as one record: what its schemas decode to, the names of its keys, and what its indexes hold.
 * `TypesOf<typeof program>` gives the record of a declared program, which a handle and a rehearsal are typed by.
 */
export type Types = Readonly<{
  state: object
  flags: unknown
  inbound: unknown
  internal: unknown
  /** The operations a state may hold, as data: a union tagged by `_tag`, with its schema. */
  operation: Readonly<{ _tag: string }>
  /** The names of the keys the work under way is held under: a program declares them all. */
  key: string
  /** The parameter of each key that takes one, by its name. */
  parameter: object
  rejection: unknown
  sender: unknown
  projection: unknown
  /** What each index holds, by its name: a query across the program's entities filters and orders by them. */
  index: Readonly<Record<string, Scalar>>
  services: unknown
}>

/**
 * The sender of a caller's request, as the program's schema types it. A program whose sender is `null` takes none,
 * and a request may leave it out.
 */
export type SenderOf<T extends Types> = [T['sender']] extends [null] ? Readonly<{ sender?: null }>
  : Readonly<{ sender: T['sender'] }>

/**
 * The services a program's runners need from outside the library: those a deploy asks for, and a run of a member of a
 * world. `Entities` is not among them, since the runtime and the world give it to each run. A key may hold any operation
 * of the program, so no type tells which runner a run reaches.
 */
export type ServicesOf<T extends Types> = Exclude<T['services'], Entities>

/**
 * The flags of a creation, as the program's schema writes them. A program whose flags are `null` takes none, and a
 * request may leave them out.
 */
export type FlagsOf<T extends Types> = [T['flags']] extends [null] ? Readonly<{ flags?: null }>
  : Readonly<{ flags: T['flags'] }>

/**
 * The flags of a creation as the last argument of a call, left out where the program's flags are `null`: an
 * argument that may be left out comes last.
 */
export type Flagged<T extends Types> = [T['flags']] extends [null] ? [flags?: null] : [flags: T['flags']]


/** The type an index is declared with, from what it holds. */
type IndexTypeOf<Value> = Value extends string ? 'string'
  : Value extends number ? 'number'
  : Value extends boolean ? 'boolean'
  : never

/**
 * The columns a query reads the entities by: for each name of `T['index']`, an index of the type the name holds. A
 * program asked nothing across its entities declares none.
 */
export type Indexes<T extends Types> = {
  readonly [Name in keyof T['index']]: Index<T['projection'], IndexTypeOf<T['index'][Name]>>
}

/** A runner for each kind of operation, by its tag. */
export type Runners<T extends Types> = {
  readonly [Tag in T['operation']['_tag']]: Runner<
    Extract<T['operation'], Readonly<{ _tag: Tag }>>,
    T['internal'],
    T['services']
  >
}

/**
 * How everything that leaves the process is written. That is the flags and messages that arrive; the state and the
 * operations it holds, stored with each step; the reasons of rejections, stored with the replies; and the
 * projection, which callers read. Each of them encodes to what JSON holds, and what is stored is decoded back as it was
 * encoded, or is a defect. The schema of the sender only types it:
 * a sender is given with a call and read by `init` and `update`, and nothing stores it.
 */
export type Schemas<State, Flags, Inbound, Internal, Operation, Rejection, Sender, Projection> = Readonly<{
  state: Schema.Codec<State, Json>
  flags: Schema.Codec<Flags, Json>
  inbound: Schema.Codec<Inbound, Json>
  internal: Schema.Codec<Internal, Json>
  operation: Schema.Codec<Operation, Json>
  rejection: Schema.Codec<Rejection, Exclude<Json, null>>
  sender: Schema.Codec<Sender, Json>
  projection: Schema.Codec<Projection, Json>
}>

/** Only a type: the key under which a reference carries its program's types. Nothing is stored under it. */
declare const ReferenceTypes: unique symbol

/**
 * A program as a sender names it: its name, with its types, and none of its code. `send` and `create`
 * take a reference or the program, and reach the program the runtime deployed under the name.
 * `reference<typeof p>(name)` makes one where an `import type` of `p` brings only its types.
 */
export interface Reference<T extends Types, Name extends string = string> {
  /** The name of the program, which the runtime deployed it under. */
  readonly name: Name
  /**
   * Only a type, never set: it carries `T` to `send` and `create`, which infer it. A program has none, so that a
   * program stays assignable to one of wider types, as tests of migrations write.
   */
  readonly [ReferenceTypes]: EffectTypes.Invariant<T>
}

/** What a sender names a receiver by: the receiver's program, or a reference to it. */
export type Receiver<T extends Types> = Program<T> | Reference<T>

/**
 * A reference to the program `P` under its name, made without `P`'s code: `P` is `typeof p` of an `import type`. The
 * name is the type of `P`'s, so a name that is not the program's does not compile, where a send under it would
 * wait for ever for a deploy of that name. A program whose name is typed `string`, as one typed `Program<T>` by hand,
 * has no reference: no name could be checked against it, and a sender passes the program itself.
 */
export const reference = <P extends Program<any, string>>(
  name: LiteralName<P['name']>,
): Reference<TypesOf<P>, P['name']> =>
  // The types are all the reference carries, and nothing reads them at run time.
  Object.freeze({ name }) as unknown as Reference<TypesOf<P>, P['name']>

/**
 * The types of `P`, a program or a reference to one, which `Handle` and `Rehearsal` take:
 * `Handle<TypesOf<typeof p>>`, and `TypesOf<typeof p>['inbound']` for its inbound messages. Any
 * other type gives `never`.
 */
export type TypesOf<P> = P extends Program<infer T, string> ? T
  : P extends Reference<infer T, string> ? T
  : never

/** A program's name where its type is a literal, and `never`, which no name is, where it is any `string`. */
type LiteralName<Name extends string> = string extends Name ? never : Name

/**
 * Whether a receiver is a program, whose code a rehearsal can run, and not a reference, which brings only the name
 * of the program deployed under it.
 */
export const isProgram = <T extends Types>(receiver: Receiver<T>): receiver is Program<T> =>
  Object.hasOwn(receiver, 'init')

/**
 * A program, as `program` declares it: the pieces the runtime runs every entity of one kind with. A deploy takes it,
 * and a rehearsal runs it with no database to set up and no clock.
 */
export interface Program<T extends Types, Name extends string = string> {
  /** What other entities read in `Address.name`, and the runtime stores the entity under. */
  readonly name: Name
  /**
   * Every key the program's work is held under, with the schema of its parameter, or null for a key without one:
   * the record `program` makes of the declaration's list. The machine checks `work` against them, and a deploy that renames one is a change of the type.
   */
  readonly keys: Keys<T['key'], T['parameter']>
  /** The schemas the declaration gave, by their keys: `state`, `flags`, `inbound` and the others. */
  readonly schemas: Schemas<
    T['state'],
    T['flags'],
    T['inbound'],
    T['internal'],
    T['operation'],
    T['rejection'],
    T['sender'],
    T['projection']
  >
  /**
   * The first state, or a rejection of the creation: the entity is then not created, nothing is stored, and the creator
   * is answered `Rejected`.
   */
  readonly init: (flags: T['flags'], meta: Meta<T['sender']>) => T['state'] | Rejected<T['rejection']>
  /** The next state for an inbound or an internal message, or a rejection of the message. */
  readonly update: Update<T['state'], T['inbound'] | T['internal'], T['sender'], T['rejection']>
  /**
   * The work each state holds, which the machine reads by key, under the keys the program declares: a piece, or for a
   * key with a parameter a piece for each.
   */
  readonly work: (state: T['state']) => Readonly<
    Record<
      string,
      | Piece<T['operation'], T['internal']>
      | ReadonlyArray<readonly [unknown, Piece<T['operation'], T['internal']>]>
      | undefined
    >
  >
  /** The runner of each operation, by its tag, with its delivery. */
  readonly operations: Runners<T>
  /** The projection of a state: what callers read, what a query filters on, and what the outbox holds. */
  readonly project: (state: T['state']) => T['projection']
  /**
   * What a query across the program's entities may filter and order by, each a pure function of the projection:
   * the read model is the projection, and nothing is queried that a caller cannot read.
   */
  readonly indexes: Indexes<T>
  /**
   * How the versions before this one are read, in order: the first is the step from version 1 to version 2. A
   * program whose schemas never changed declares none, and is version 1.
   */
  readonly migrations?: ReadonlyArray<Migration>
}

/** The version a program writes: a migration is the bump, so there is none to declare or to forget. */
export const versionOf = (program: Pick<Program<Types>, 'migrations'>): number => (program.migrations?.length ?? 0) + 1

/**
 * What one migration reads a stored value of one kind as. Null is no reason, so a migration of `rejection` is never
 * given it: neither the null of a bare `reject`, nor the one by which a version before dropped the reason. A migration
 * that gives what JSON does not hold, as `NaN`, dies here, since a step that wrote it again would die.
 */
export const migrated = (migration: Migration | undefined, of: Migrated, json: Json): Json => {
  const up = migration?.[of] as ((json: Json) => Json) | undefined
  if (up === undefined || (of === 'rejection' && json === null)) return json
  const read = up(json)
  return isJson(read) ? read : defect(`the migration of '${of}' gives what JSON does not hold`)
}

/**
 * How the JSON a version wrote of one kind is read at the program's version: the migrations from `from` on, of
 * that kind, composed. A version the program does not have is not read at all — nothing of it can be decoded —
 * and this throws, which the runtime dies on.
 */
export const migrationOf = <T extends Types>(
  program: Program<T>,
  of: Migrated,
  from: number,
): (json: Json) => Json => {
  const migrations = program.migrations ?? []
  const version = migrations.length + 1
  if (!Number.isInteger(from) || from < 1 || from > version) {
    throw new Error(`'${program.name}' is version ${version}, and has no reading of version ${from}`)
  }
  const steps = migrations.slice(from - 1)
  return (json) => steps.reduce((held, migration) => migrated(migration, of, held), json)
}

/**
 * The value of the kind `of` that the version `from` wrote as `json`, read at the program's version: through the
 * migrations, and then through the schema. A reason is null for a bare `reject`, and for one a version dropped.
 */
export const readFrom = <T extends Types, K extends Migrated>(
  program: Program<T>,
  of: K,
  from: number,
  json: Json,
): T[K] | (K extends 'rejection' ? null : never) => {
  const held = migrationOf(program, of, from)(json)
  // The type cannot say that `of` is `rejection` here.
  if (of === 'rejection' && held === null) return null as never
  return decode(program.schemas[of] as unknown as Schema.Codec<T[K], Json>, held)
}

/**
 * The most bytes of UTF-8 the JSON of a text that keys a row holds: an id, a request id, a name, the name an operation
 * sends under, a string an index holds, and a key's parameter. A text is measured by its JSON, since a request holds
 * it as JSON, which writes a control character as six bytes. An entry of an index of PostgreSQL holds 2,704 bytes,
 * where SQLite holds any text. The widest key of the storage, of `effecttea_waiting`, holds seven such texts and an
 * integer, so 1,800 bytes at most. A request holds four such texts, a parameter, an integer and less than 120 bytes
 * besides, so every request fits a key of `effecttea_replies`.
 */
export const keyedBytes = 256

const utf8 = new TextEncoder()

/** Whether `text` holds at most `most` bytes of UTF-8. A code unit of UTF-16 is one byte at least. */
export const fits = (text: string, most: number): boolean =>
  text.length <= most && (text.length * 3 <= most || utf8.encode(text).length <= most)

/**
 * Whether every database holds a string as it is written, at any length. The string holds no U+0000, which PostgreSQL
 * holds in no text and parses in no JSON. It holds no lone surrogate, which PostgreSQL writes as U+FFFD, so that two
 * strings would be one, and SQLite gives back as U+FFFD for each of its bytes, so that the string read finds no row.
 * A regular expression with the flag `u` reads a pair of surrogates as one code point, so `\p{Cs}` finds a lone one
 * only.
 */
export const isHeld = (text: string): boolean => !text.includes('\u0000') && !/\p{Cs}/u.test(text)

/**
 * Whether a string is text every database holds as it is, in a key: a string every database holds, whose JSON holds
 * at most `keyedBytes` bytes of UTF-8.
 */
export const isText = (text: string): boolean => fits(JSON.stringify(text), keyedBytes) && isHeld(text)

/**
 * Why a string a caller gave as an id is no id, or `undefined` when it is one. An id is text a database holds, and
 * not empty: the waker and `reindex` page the entities from the empty string up, so an entity under the empty id
 * would never be woken nor indexed. The types do not hold a cast or a call from JavaScript, so a
 * value that is no string is refused too.
 */
export const idFault = (id: unknown): string | undefined =>
  typeof id !== 'string' || !isText(id)
    ? `the id is ${JSON.stringify(id)}, which is no text a database holds`
    : Str.isEmpty(id)
    ? 'the id is empty, and an id is not'
    : undefined

/**
 * Why a string a caller gave as a request id is no request id, or `undefined` when it is one. A request id is text a
 * database holds, since the storage keys a reply by the request that holds it. The empty string is a request id,
 * since nothing pages by it. The types do not hold a cast or a call from JavaScript, so a value that is no string is
 * refused too.
 */
export const requestIdFault = (requestId: unknown): string | undefined =>
  typeof requestId !== 'string' || !isText(requestId)
    ? `the request id is ${JSON.stringify(requestId)}, which is no text a database holds`
    : undefined

/** An index's name is a word, so that a store writes it as it is, in a query and in an index of its own. */
const isWord = (name: string) => /^[A-Za-z][A-Za-z0-9_]*$/.test(name)

/**
 * Refuses a program that cannot run as it is written: an empty name, a name no database holds as it is, an index
 * whose name is not a word or that `index` did not declare. It is pure, and
 * called where a program enters, before anything is stored or run: `deploy`, which a fix is too, and `rehearse`. A
 * program is never mutated, so the check holds for as long as the program runs. A missing
 * runner is the machine's to find, where an operation is held.
 */
export const checkProgram = <T extends Types>(program: Program<T>): void => {
  const refuse = (reason: string): never => {
    throw new InvariantDefect({ reason: `the program '${program.name}' ${reason}` })
  }
  if (program.name.length === 0) refuse('has an empty name')
  // A name and a key's name are each stored as text of their own.
  if (!isText(program.name)) refuse('has a name that is no text a database holds')
  for (const key of Object.keys(program.keys)) {
    if (!isText(key)) refuse(`has a key ${JSON.stringify(key)} whose name is no text a database holds`)
  }
  for (const [name, declared] of Object.entries(declaredIndexes(program))) {
    if (!isWord(name)) refuse(`has an index '${name}' whose name is not a word`)
    // The types do not hold a cast, and a store writes the type into a statement as it writes the name.
    if (!indexTypes.includes(declared?.type) || typeof declared.read !== 'function') {
      refuse(`has an index '${name}' that is not declared by index.string, index.number or index.boolean`)
    }
  }
}

/**
 * The runner of an operation, found by its tag, or `undefined` for a tag the program gives none for: the types
 * give one for every tag, and a cast does not.
 */
export const runnerOf = <T extends Types>(
  program: Program<T>,
  operation: T['operation'],
): Runner<T['operation'], T['internal'], T['services']> | undefined => {
  // `Runners` has a runner for every tag of `T['operation']`, which TypeScript cannot index by a tag it holds.
  const runners = program.operations as unknown as Readonly<
    Record<string, Runner<T['operation'], T['internal'], T['services']>>
  >
  return Object.hasOwn(runners, operation._tag) ? runners[operation._tag] : undefined
}

/**
 * The indexes of a program by any name: `Indexes` has an index for every name of `T['index']`, which TypeScript
 * cannot index by a name it holds.
 */
export const declaredIndexes = <T extends Types>(
  program: Pick<Program<T>, 'indexes'>,
): Readonly<Record<string, Index<T['projection']>>> =>
  program.indexes as unknown as Readonly<Record<string, Index<T['projection']>>>

/**
 * The value of each index on a projection: what the machine checks and a runtime writes. An index that dies is
 * a defect, as a `project` that dies is.
 */
export const indexesOf = <T extends Types>(
  program: Program<T>,
  projection: T['projection'],
): Readonly<Record<string, Scalar>> =>
  Object.fromEntries(
    Object.entries(declaredIndexes(program)).map(([name, { read }]): readonly [string, Scalar] => [
      name,
      read(projection),
    ]),
  )

/**
 * A runner for each kind of operation, as a program declares it: the runner says which messages the operation
 * answers, and they are messages of the program's internal union.
 */
type Declared<Operation extends Readonly<{ _tag: string }>, Internal> = {
  readonly [Tag in Operation['_tag']]: Runner<Extract<Operation, Readonly<{ _tag: Tag }>>, Internal, unknown>
}

/** What the runners of a declaration run in: the services they need, together. */
type ServicesOfRunners<Operations> = Effect.Services<
  Operations[keyof Operations] extends Readonly<{ run: (...args: never[]) => infer Running }> ? Running : never
>

/** The parameter of each key a declaration gives a schema, by its name. */
type ParametersOf<Keys> = {
  readonly [K in keyof Keys as Keys[K] extends null ? never : K]: Keys[K] extends Schema.Codec<infer P, Json> ? P
    : never
}

/**
 * `work`: it may be left out exactly where no key is declared, since a state then holds no work. What it gives there is
 * a record of nothing, since TypeScript lets work under any key into a record of no key.
 */
type WorkOf<State, Internal, Operation, Keys> = [keyof Keys] extends [never]
  ? Readonly<{ work?: (state: State) => Readonly<Record<string, never>> }>
  : Readonly<{ work: (state: State) => Work<Extract<keyof Keys, string>, ParametersOf<Keys>, Operation, Internal> }>

/** `update`: it may be left out exactly where there is no message, and leaves the state as it is then. */
type UpdateOf<State, Message, Sender, Rejection> = [Message] extends [never]
  ? Readonly<{ update?: Update<State, Message, Sender, Rejection> }>
  : Readonly<{ update: Update<State, Message, Sender, Rejection> }>

/** `operations`, a runner for each kind of operation: left out exactly where there is no kind. */
type OperationsOf<Operation, Operations> = [Operation] extends [never] ? Readonly<{ operations?: Operations }>
  : Readonly<{ operations: Operations }>

/** What each index a program declares holds, by its name, or none where the program leaves `indexes` out. */
type IndexValues<Indexes> = string extends keyof Indexes ? {} : {
  readonly [Name in Extract<keyof Indexes, string>]: Indexes[Name] extends
    Readonly<{ type: infer Type extends keyof Indexed }> ? Indexed[Type] | null : never
}

/** The types of a program, as its schemas, its keys, its runners and its indexes give them. */
type Declaring<
  State extends object,
  Flags,
  Inbound,
  Internal,
  Operation extends Readonly<{ _tag: string }>,
  Rejection,
  Sender,
  Projection,
  Keys,
  Operations,
  Indexes,
> = Readonly<{
  state: State
  flags: Flags
  inbound: Inbound
  internal: Internal
  operation: Operation
  key: Extract<keyof Keys, string>
  parameter: ParametersOf<Keys>
  rejection: Rejection
  sender: Sender
  projection: Projection
  services: ServicesOfRunners<Operations>
  index: IndexValues<Indexes>
}>

/**
 * The schemas as a program declares them: those of the internal messages, the operations, the reasons and the sender
 * may be left out.
 */
type DeclaredSchemas = Readonly<Record<'state' | 'flags' | 'inbound' | 'projection', Schema.Codec<unknown, Json>>>
  & Partial<Readonly<Record<'internal' | 'operation' | 'rejection' | 'sender', Schema.Codec<unknown, Json>>>>

/**
 * The schemas with each one left out in its place: `Schema.Never` for the internal messages, the operations and the
 * reasons, since a program without them has none to store, and `Schema.Null` for the sender, as for a program that
 * reads none. `??` and not `Struct.assign`: a schema given as `undefined` from JavaScript would replace the default
 * under `assign`.
 */
const filledSchemas = <S extends DeclaredSchemas>(schemas: S) => ({
  ...schemas,
  internal: schemas.internal ?? Schema.Never,
  operation: schemas.operation ?? Schema.Never,
  rejection: schemas.rejection ?? Schema.Never,
  sender: schemas.sender ?? Schema.Null,
})

/**
 * The pieces a declaration may leave out, their types out of the way: `UpdateOf`, `WorkOf` and `OperationsOf` say
 * when each may be, which the compiler does not read back from a type parameter.
 */
type LeftOut = Readonly<{
  update?: Update<unknown, unknown, unknown, unknown>
  work?: (state: unknown) => Readonly<Record<string, unknown>>
  operations?: Readonly<Record<string, Runner<unknown, unknown, unknown>>>
}>

const noRunners: Readonly<Record<string, never>> = Object.freeze({})
const noIndexes: Readonly<Record<string, never>> = Object.freeze({})
const noWorkHeld = () => noWork
const noMessages = () => identity

const isKeyWithParameter = (entry: unknown): entry is KeyWithParameter<string, unknown> =>
  typeof entry === 'object' && entry !== null && KeyWithParameterTypeId in entry

/**
 * The record of a declaration's list of keys. A list may hold a name twice, which a record cannot, so a name listed
 * twice is refused where it is declared, with or without a parameter.
 */
const keysOf = (list: DeclaredKeys): Readonly<Record<string, Schema.Codec<unknown, Json> | null>> => {
  const keys = new Map<string, Schema.Codec<unknown, Json> | null>()
  for (const entry of list) {
    const [name, schema] = isKeyWithParameter(entry) ? [entry.name, entry.parameter] : [entry, null]
    if (keys.has(name)) defect(`a declaration lists the key '${name}' twice`)
    keys.set(name, schema)
  }
  // An assignment to `__proto__` sets the prototype, where `Object.fromEntries` defines a key of that name.
  return Object.freeze(Object.fromEntries(keys))
}

/**
 * The one place a program is declared: its schemas, which give every type the program is written in, and then
 * what it does. An object literal typed `Program<T>` names each type twice, and holds neither
 * the keys `work` may use nor the messages an operation answers. Here each piece says its own type. The
 * schemas say what the state, the flags, the messages, the operations, the rejections, the senders and the
 * projection are. `keys` says the space of keys the work is held under. Each runner says which
 * messages its kind of operation answers, and which services it needs. `indexes` says what a
 * query filters and orders by. A piece left out is empty: `keys` and `operations` hold nothing, `work` holds no
 * work, and `update` leaves the state as it is.
 */
export const program = <
  State extends object,
  Flags,
  Inbound,
  // The projection is JSON, and of the type its schema encodes to: what `read`, a query, an index and the outbox read
  // is one shape. A schema that decodes to a `DateTime`, or a number from a text, is refused here. `Shown` alone would
  // let through a class, whose instance has the fields of its JSON and getters beside them.
  Projection extends Shown & Json,
  // A schema left out gives its type nothing to infer from, so the type is its default, the type of the schema
  // `filledSchemas` puts in its place.
  Internal = never,
  Operation extends Readonly<{ _tag: string }> = never,
  Rejection = never,
  Sender = null,
  Shown extends Json = Json,
>(
  schemas: Readonly<{
    state: Schema.Codec<State, Json>
    flags: Schema.Codec<Flags, Json>
    inbound: Schema.Codec<Inbound, Json>
    internal?: Schema.Codec<Internal, Json>
    operation?: Schema.Codec<Operation, Json>
    /** The schema of the reasons `rejectWith` gives. A schema that may encode a reason to null does not compile. */
    rejection?: Schema.Codec<Rejection, Exclude<Json, null>>
    sender?: Schema.Codec<Sender, Json>
    projection: Schema.Codec<Projection, Shown>
  }>,
) =>
<
  // No default for either: a type parameter is fixed to its default before a context-sensitive selector is typed,
  // and the selectors' parameters would be the default's. With none, a record left out is inferred as its
  // constraint, whose keys are any string, and `IndexValues` reads that as none.
  Indexes extends Readonly<Record<string, Index<Projection>>>,
  // The name is a type too, so that a reference made without the program's code is checked against it.
  const Name extends string,
  const List extends DeclaredKeys = [],
  Operations extends Declared<Operation, Internal> = Declared<Operation, Internal>,
>(
  declaration:
    & Readonly<{
      name: Name
      /**
       * Every key `work` may return a piece under: its name, or `key` with the schema of its parameter. Work under any
       * other key is refused: by the compiler where the state holds that key alone, and by the machine beside a
       * declared one. A list whose names are typed `string`, not literals, does not
       * compile. A name listed twice is a defect where the program is declared. A declaration that
       * leaves the list out declares no key.
       */
      keys?: List & LiteralNames<List>
      /**
       * The first state, from the flags of the creation and its `meta`: when it is handled, and who asked. It may
       * reject the creation, as `update` rejects a message, with its own reasons: the entity is not created, and
       * nothing is stored.
       */
      init: (flags: Flags, meta: Meta<Sender>) => State | Rejected<Rejection>
      /** What callers read of a state, with the actions it allows. */
      project: (state: State) => Projection
      /** What a query filters and orders by: a program that leaves it out has no index. */
      indexes?: Indexes
      /** How the versions before this one are read, in order: none for a first version. */
      migrations?: ReadonlyArray<Migration>
    }>
    & UpdateOf<State, Inbound | Internal, Sender, Rejection>
    & WorkOf<State, Internal, Operation, KeysOf<List>>
    & OperationsOf<Operation, Operations>,
): Program<
  Declaring<
    State,
    Flags,
    Inbound,
    Internal,
    Operation,
    Rejection,
    Sender,
    Projection,
    KeysOf<List>,
    Operations,
    Indexes
  >,
  Name
> => {
  type Of = Declaring<
    State,
    Flags,
    Inbound,
    Internal,
    Operation,
    Rejection,
    Sender,
    Projection,
    KeysOf<List>,
    Operations,
    Indexes
  >
  const { update, work, operations } = declaration as unknown as LeftOut
  return {
    name: declaration.name,
    indexes: (declaration.indexes ?? noIndexes) as unknown as Program<Of>['indexes'],
    ...(declaration.migrations === undefined ? {} : { migrations: declaration.migrations }),
    // The declaration's pieces as they are, with the types `Of` writes out of the list of keys and of the runners.
    keys: keysOf(declaration.keys ?? []) as unknown as Program<Of>['keys'],
    schemas: filledSchemas(schemas as unknown as DeclaredSchemas) as unknown as Program<Of>['schemas'],
    init: declaration.init,
    update: (update ?? noMessages) as Program<Of>['update'],
    work: (work ?? noWorkHeld) as Program<Of>['work'],
    operations: (operations ?? noRunners) as unknown as Runners<Of>,
    project: declaration.project,
  }
}

/**
 * What creating an entity is answered. `Created` is stored, as the request that created the entity, so its retry is
 * answered so whatever the `keep`. `Rejected` is the program's `init`'s, and stores no entity. A caller's is stored
 * nowhere, so a retry runs `init` again. An operation's is kept for its work, so a run after a crash is given it again.
 */
export type Creation<Reason = never> =
  | Readonly<{ _tag: 'Created' }>
  | Readonly<{ _tag: 'AlreadyExists' }>
  /** `reason` is null for a bare `reject`. */
  | Readonly<{ _tag: 'Rejected'; reason: Reason | null }>

/**
 * What a caller is answered for a message: the replies stored under its request id, `NotFound` for no entity, or
 * `Suspended`, which says that the request has no reply yet.
 */
export type Answer<Reason = never> = Reply<Reason> | Readonly<{ _tag: 'Suspended' }>

/** The reason of a rejection, stored or on the wire: the program's reason, or null for a bare `reject`. */
export const reasonOn = <Reason>(rejection: Schema.Codec<Reason, Exclude<Json, null>>): Schema.Codec<Reason | null, Json> =>
  Schema.Union([Schema.Null, rejection])

/**
 * The schema of what creating an entity is answered, for a program's `rejection` schema, or for none where the
 * program rejects with no reason. A boundary declares with it what its caller decodes, so that the caller and the
 * runtime cannot drift apart.
 */
export const Creation = <Reason = never>(
  rejection: Schema.Codec<Reason, Exclude<Json, null>> = Schema.Never as unknown as Schema.Codec<Reason, never>,
): Schema.Codec<Creation<Reason>, Json> =>
  Schema.Union([
    Schema.TaggedStruct('Created', {}),
    Schema.TaggedStruct('AlreadyExists', {}),
    Schema.TaggedStruct('Rejected', { reason: reasonOn(rejection) }),
  ]) as unknown as Schema.Codec<Creation<Reason>, Json>

/**
 * The schema of what a message is answered, for a program's `rejection` schema, or for none where the program
 * rejects with no reason. A boundary declares with it what its caller decodes, so that the caller and the runtime
 * cannot drift apart.
 */
export const Answer = <Reason = never>(
  rejection: Schema.Codec<Reason, Exclude<Json, null>> = Schema.Never as unknown as Schema.Codec<Reason, never>,
): Schema.Codec<Answer<Reason>, Json> =>
  Schema.Union([
    Schema.TaggedStruct('Accepted', {}),
    Schema.TaggedStruct('Rejected', { reason: reasonOn(rejection) }),
    Schema.TaggedStruct('NotFound', {}),
    Schema.TaggedStruct('Suspended', {}),
  ]) as unknown as Schema.Codec<Answer<Reason>, Json>

/**
 * The schema of an id a caller gives: text a database holds, and not empty. A boundary decodes a caller's id with it,
 * so that an id a handle would refuse as the caller's defect is refused where it enters, as a bad request.
 */
export const Id: Schema.Codec<string> = Schema.String.check(Schema.makeFilter((id: string) => idFault(id)))

/**
 * The schema of a request id a caller gives: text a database holds, which may be empty. A request is its request id
 * alone, so two callers of one entity that send under one request id are one request. A boundary that serves
 * several callers makes a request id unique among them, as by putting the authenticated caller before it.
 */
export const RequestId: Schema.Codec<string> = Schema.String.check(
  Schema.makeFilter((requestId: string) => requestIdFault(requestId)),
)

/**
 * The service through which an operation sends messages to other entities, as its own entity. The runtime
 * provides it to each run of an operation, filling in the request from that run: its entity, key and incarnation,
 * with the name the operation gives. One kept past its run still sends as that run, and may apply a message twice.
 */
export class Entities extends Context.Service<Entities, {
  /** Sends an inbound message to another entity, as `send` does. */
  readonly send: <T extends Types>(
    program: Receiver<T>,
    id: string,
    message: T['inbound'],
    name: string,
  ) => Effect.Effect<Reply<T['rejection']>>
  /** Creates another entity, as `create` does. */
  readonly create: <T extends Types>(
    program: Receiver<T>,
    id: string,
    name: string,
    ...flags: Flagged<T>
  ) => Effect.Effect<Creation<T['rejection']>>
}>()('@fgaudo/effect-tea-persistent/Entities') {}

/**
 * Sends an inbound message to another entity from an operation, and waits for the reply. The request is the run of
 * the operation and `name`, which names it among those the operation makes. So a restarted
 * operation sends the same requests, and gets the stored replies, and the `NotFound` the run before it was given. One that sends twice under the same name to the
 * same entity dies. While the receiver is suspended, it waits, and it sends again when the receiver's transaction fails in the
 * database. The stop of the process interrupts it, in a region closed to interruption too.
 */
export const send = <T extends Types>(
  program: Receiver<T>,
  id: string,
  message: T['inbound'],
  name: string,
): Effect.Effect<Reply<T['rejection']>, never, Entities> =>
  Effect.flatMap(Effect.service(Entities), (entities) => entities.send(program, id, message, name))

/**
 * Creates an entity from an operation, under the run of the operation and `name`, as `send` sends. The receiver's `init`
 * reads the entity of the operation in `meta.from`. A creation is
 * stored apart from messages, so the same operation may then send the entity a message under the same name. A restarted operation is given the rejection of `init` the run before it was given,
 * though the entity may exist since. The flags come last, and are left out where the program's flags
 * are `null`.
 */
export const create = <T extends Types>(
  program: Receiver<T>,
  id: string,
  name: string,
  ...flags: Flagged<T>
): Effect.Effect<Creation<T['rejection']>, never, Entities> =>
  Effect.flatMap(Effect.service(Entities), (entities) => entities.create(program, id, name, ...flags))
