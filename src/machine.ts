/**
 * The runtime's semantics as a pure state machine: the executable form of the design's crash table, the engine
 * of `rehearse`, and the oracle of the real runtime's tests. Nothing here runs an effect: an event gives the next
 * machine, what it writes, encoded, and the outputs a runtime acts on (an operation to start, a timer to arm, a
 * reply to send).
 */
import * as DateTime from 'effect/DateTime'
import { Base64Url } from 'effect/encoding'
import * as Records from 'effect/Record'
import * as Schema from 'effect/Schema'
import * as SchemaTransformation from 'effect/SchemaTransformation'
import { createHash } from 'node:crypto'
import {
  type Admitted,
  canonical,
  type Creation,
  type Piece,
  encode,
  fits,
  keyedBytes,
  readBack,
  type IdempotencyKey,
  idempotencyKey,
  declaredIndexes,
  indexesOf,
  InvariantDefect,
  isPlainRecord,
  isRejected,
  isText,
  isTimer,
  type Json,
  type Key,
  KeyCodec,
  madeOnce,
  type Meta,
  ordered,
  type Origin,
  type Program,
  reasonOf,
  type Reply,
  type Rejected,
  type Request,
  type Runner,
  runnerOf,
  type Scalar,
  textOf,
  timer,
  type Timer,
  type Types,
} from './program.ts'

/**
 * What the program threw, or a rule of the design it broke: the one exception that suspends the entity. Anything
 * else thrown while an event is applied is the runtime's, and leaves the step: a bug of the machine, or a machine
 * the runtime gave it corrupted. A runtime crashes the entity on it.
 */
class Defect extends Error {
  // Legible where it leaves the machine: `shownOf`, which `reindex` calls, throws it too.
  constructor(override readonly cause: unknown) {
    super(`a defect of the program: ${render(cause)}`)
  }
}

/** Calls the program, each of its functions and schemas on its own: what it throws is its defect. */
const byProgram = <A>(call: () => A): A => {
  try {
    return call()
  } catch (cause) {
    throw new Defect(cause)
  }
}

/** A rule of the design the program broke: its defect, as what it throws is. */
const broken = (reason: string): never => {
  throw new Defect(new InvariantDefect({ reason }))
}

/** The cause of the program's defect `thrown`. Anything else is thrown again, as the runtime's. */
const defectOf = (thrown: unknown): unknown => {
  if (thrown instanceof Defect) return thrown.cause
  throw thrown
}

/** `call`, for a caller outside a step: the program's defect is thrown as the program threw it. */
const told = <A>(call: () => A): A => {
  try {
    return call()
  } catch (thrown) {
    throw defectOf(thrown)
  }
}

/** A value encoded by one of the program's schemas: one it refuses, or that JSON does not hold, is its defect. */
const encodeBy = <A>(codec: Schema.Codec<A, Json>, value: A, what: string): Json =>
  byProgram(() => encode(codec, value, what))

/**
 * A value's JSON with the fields of each object in order, and its text, which the machine compares it by. A value nested
 * deeper than the stack holds is the program's defect, as one its schema refuses.
 */
const compared = (json: Json): Encoded =>
  byProgram(() => {
    const held = ordered(json)
    return { json: held, text: JSON.stringify(held) }
  })

/** The schema of each key's parameter, or null for a key without one, by its name. */
const declaredKeys = <T extends Types>(program: Program<T>) =>
  program.keys as unknown as Readonly<Record<string, Schema.Codec<unknown, Json> | null>>

/**
 * The key `name` with `parameter`: the name alone for a key without one, and otherwise the name and the parameter
 * as its schema encodes it, with the fields of each object in order. A parameter its schema refuses is a defect, and
 * so is one whose JSON holds more than `keyedBytes` bytes.
 */
const keyBy = (name: string, schema: Schema.Codec<unknown, Json> | null, parameter: unknown): Key => {
  if (schema === null) return { name }
  const { json: encoded, text } = compared(encodeBy(schema, parameter, `parameter of the key '${name}'`))
  // The storage keys the rows of the work by the parameter's JSON, and an index of PostgreSQL bounds a key.
  if (!fits(text, keyedBytes)) {
    broken(`the parameter of the key '${name}' encodes to more than ${keyedBytes} bytes of UTF-8`)
  }
  return { name, parameter: encoded }
}

/**
 * The text the machine indexes its records of a key by, in `Stored.keys` and `Machine.running`: the JSON of the
 * name, with the parameter's after it for a key that has one. Nothing reads it back for the name or the parameter,
 * which every value that leaves the machine carries as data.
 */
export const keyText = (key: Key): string =>
  JSON.stringify(key.parameter === undefined ? [key.name] : [key.name, key.parameter])

/** A key as the reason of a defect names it: its name, or the JSON of its name and its parameter. */
export const shownKey = (key: Key): string =>
  key.parameter === undefined ? key.name : JSON.stringify([key.name, key.parameter])

/**
 * The key `name`, with its parameter for a key that takes one: what the work under it is held under, in the
 * outputs, the mailbox and the idempotency key. A key the program does not declare, or a
 * parameter its schema refuses, throws.
 */
export const keyOf = <T extends Types>(program: Program<T>, name: T['key'], parameter?: unknown): Key => {
  const keys = declaredKeys(program)
  if (!Object.hasOwn(keys, name)) throw new Error(`the program '${program.name}' declares no key '${name}'`)
  return told(() => keyBy(name, keys[name] ?? null, parameter))
}

/**
 * Refuses what is no piece of work the program can run: a timer, or an operation it gives a runner for. `workCodec`
 * refuses a timer at such a time too. The time is checked here first, so that the reason of the defect names it.
 */
const checkWork = <T extends Types>(program: Program<T>, key: string, work: unknown): void => {
  if (isTimer(work)) {
    // A time a cast lets through that is no `DateTime` would be stored as no time, and never fire.
    if (!DateTime.isDateTime(work.at)) broken(`the timer under '${key}' is due at no time`)
    // The storage holds a timer's time as whole milliseconds, and a rehearsal's `advance` ends only on times that
    // are, so a time a sum of durations left between two milliseconds is a defect.
    if (!Number.isInteger(DateTime.toEpochMillis(work.at))) {
      broken(`the timer under '${key}' is due at ${DateTime.toEpochMillis(work.at)}, which is no whole millisecond`)
    }
    return
  }
  const tag: unknown = typeof work === 'object' && work !== null ? (work as { _tag?: unknown })._tag : undefined
  if (typeof tag !== 'string') broken(`the state holds what is no work under '${key}'`)
  if (runnerOf(program, work as T['operation']) === undefined) {
    broken(`the state holds the operation '${tag}' under '${key}', which the program has no runner for`)
  }
}

/**
 * The work the state holds, by the `keyText` of each key, under the keys the program declares and no others:
 * a key it does not declare is a defect, where the state holding it is read. The types catch a key a
 * program never declared where the state holds that key alone, and not where it holds a declared key beside a
 * misspelt one. So is an operation the program gives no runner for, which a cast lets through, and
 * anything a cast lets through that is no work at all. Under a key with a parameter, a parameter its schema refuses
 * is a defect, and so are two pieces of work whose parameters encode alike.
 */
const workUnder = <T extends Types>(program: Program<T>, state: T['state']): Held<T> => {
  const work: unknown = byProgram(() => program.work(state))
  if (!isPlainRecord(work)) return broken('work gave no record')
  const keys = declaredKeys(program)
  const held: Record<string, Keyed<T>> = {}
  for (const [name, returned] of Object.entries(work)) {
    if (!Object.hasOwn(keys, name)) {
      broken(`the state holds work under '${name}', which the program does not declare`)
    }
    if (returned === undefined) continue
    const schema = keys[name] ?? null
    if (schema === null) {
      checkWork(program, name, returned)
      const key = { name }
      held[keyText(key)] = { key, work: returned as Piece<T['operation'], T['internal']> }
      continue
    }
    if (!Array.isArray(returned)) broken(`the state holds no list of work under '${name}', which takes a parameter`)
    for (const entry of returned as ReadonlyArray<unknown>) {
      if (!Array.isArray(entry) || entry.length !== 2) {
        broken(`the state holds what is no pair of a parameter and its work under '${name}'`)
      }
      const [parameter, piece] = entry as unknown as readonly [unknown, unknown]
      const key = keyBy(name, schema, parameter)
      const text = keyText(key)
      if (Object.hasOwn(held, text)) broken(`the state holds two pieces of work under '${shownKey(key)}'`)
      checkWork(program, shownKey(key), piece)
      held[text] = { key, work: piece as Piece<T['operation'], T['internal']> }
    }
  }
  return held
}

/**
 * A value's JSON as `codec` writes it, kept by the value, so that what the checks of a step encoded is what is
 * written: a value is never mutated. A value that is no object is encoded each time.
 */
const encodings = new WeakMap<object, WeakMap<object, Json>>()

const keepEncoding = (codec: object, value: unknown, json: Json): Json => {
  if (typeof value !== 'object' || value === null) return json
  madeOnce(encodings, codec, () => new WeakMap<object, Json>()).set(value, json)
  return json
}

const encodeOnce = <A>(codec: Schema.Codec<A, Json>, value: A, what: string): Json =>
  encodings.get(codec)?.get(value as object) ?? keepEncoding(codec, value, encodeBy(codec, value, what))

/**
 * A value of the program as the storage will give it back, which is the value the step goes on with. So a step, the
 * steps after it and a process after a crash all act on one value. It is the one way in for what a step stores: the
 * state, an operation, a message of the entity's own work, a rejection's reason and the projection. A value that does
 * not come back the same, as `readBack` says, is a defect.
 */
const admitted = <A>(codec: Schema.Codec<A, Json>, value: A, what: string): Admitted<A> => {
  const back = byProgram(() => readBack(codec, value, what))
  keepEncoding(codec, back.value, back.json)
  return back
}

/** The reason a rejection is answered with, null for a bare `reject`. */
const replied = <T extends Types>(program: Program<T>, rejected: Rejected<T['rejection']>): T['rejection'] | null => {
  const given = reasonOf(rejected)
  return given === null ? null : admitted(program.schemas.rejection, given, 'reason of the rejection').value
}

/** A value's JSON and the canonical text it is compared by. */
type Encoded = Readonly<{ json: Json; text: string }>

const workCodecs = new WeakMap<object, Schema.Codec<Piece<any, any>, Json>>()

/**
 * How a piece of work is stored: an operation as its schema writes it, or a timer's time in milliseconds and its
 * message. The arithmetic of `DateTime` goes past its last date, and the schema of the time decodes no such time.
 */
export const workCodec = <T extends Types>(
  program: Program<T>,
): Schema.Codec<Piece<T['operation'], T['internal']>, Json> =>
  madeOnce(workCodecs, program, () =>
    Schema.Union([
      Schema.TaggedStruct('Operation', { operation: program.schemas.operation }),
      Schema.TaggedStruct('Timer', { at: Schema.DateTimeUtcFromMillis, message: program.schemas.internal }),
    ]).pipe(Schema.decodeTo(
      Schema.Any,
      SchemaTransformation.transform({
        decode: (held) => held._tag === 'Timer' ? timer(held.at, held.message) : held.operation,
        encode: (work: Piece<T['operation'], T['internal']>) =>
          isTimer(work)
            ? { _tag: 'Timer' as const, at: work.at, message: work.message }
            : { _tag: 'Operation' as const, operation: work },
      }),
    )) as unknown as Schema.Codec<Piece<any, any>, Json>)

/** A piece of work under a key, as the reason of a defect names it. */
const shownWork = (under: Key, work: unknown) => `${isTimer(work) ? 'timer' : 'operation'} under '${shownKey(under)}'`

const works = new WeakMap<object, WeakMap<object, Encoded>>()

/** The work under a key as it is stored, kept by the work, for each program, which is never mutated. */
const encodeWork = <T extends Types>(
  program: Program<T>,
  under: Key,
  work: Piece<T['operation'], T['internal']>,
): Encoded =>
  madeOnce(madeOnce(works, program, () => new WeakMap<object, Encoded>()), work, () => {
    const json = encodeOnce(workCodec(program), work, shownWork(under, work))
    return { json, text: compared(json).text }
  })

/**
 * A piece of new work, admitted. It is encoded here, where a defect is the step's, since nothing else compares new
 * work before `writes` reads it, outside the step.
 */
const workAdmitted = <T extends Types>(
  program: Program<T>,
  under: Key,
  work: Piece<T['operation'], T['internal']>,
): Piece<T['operation'], T['internal']> => {
  const { value } = admitted(workCodec(program), work, shownWork(under, work))
  encodeWork(program, under, value)
  return value
}

/** What callers read of a state, encoded, with the value of each index on it: the row a query reads. */
export type Shown = Readonly<{ projection: Json; indexes: Readonly<Record<string, Scalar>> }>

/**
 * What callers read of a state, with its canonical text, which a step compares with the step before to decide
 * whether it writes a row of the outbox.
 */
export type ShownRow = Shown & Readonly<{ text: string }>

const shown = new WeakMap<object, WeakMap<object, ShownRow>>()

/**
 * What callers read of `state`, computed once for each program: a step compares its text with the one the step
 * before computed. A projection that does not come back from its JSON, or that reads otherwise than its JSON, is a
 * defect. So is an index that is neither of its type nor null, one that is a number JSON does not hold, and one that is
 * a string a database does not hold.
 */
export const shownOf = <T extends Types>(
  program: Program<T>,
  state: T['state'],
): ShownRow =>
  madeOnce(madeOnce(shown, program, () => new WeakMap<object, ShownRow>()), state, () => {
    const projected = byProgram(() => program.project(state))
    const { value: projection, json } = admitted(program.schemas.projection, projected, 'projection')
    const { text } = compared(json)
    // `read` gives the value, and the outbox holds the JSON. The types refuse a schema that tells the two apart, but for
    // one whose two sides have one type, as a text held in Base64.
    if (compared(projection as Json).text !== text) broken('the projection reads otherwise than its JSON')
    const indexes = byProgram(() => indexesOf(program, projection))
    const declared = declaredIndexes(program)
    for (const [name, value] of Object.entries(indexes)) {
      const { type } = declared[name]!
      // The types say an index holds its type, and an index that reads past an array's end is `undefined` all the
      // same, which the storage would write as no JSON. A value of another type would be stored under the index's
      // type, where the cast of PostgreSQL dies on it and SQLite orders it in its own way.
      if (value !== null && typeof value !== type) {
        broken(`the index '${name}' is neither a ${type} nor null`)
      }
      if (typeof value === 'number' && !Number.isFinite(value)) {
        broken(`the index '${name}' is a number JSON does not hold`)
      }
      // The database parses the indexes, as JSON.
      if (typeof value === 'string' && !isText(value)) {
        broken(`the index '${name}' is a string a database does not hold`)
      }
    }
    return { projection: json, indexes, text }
  })

/**
 * The work of an admitted state, once `work` and what callers read of the state are checked. Any of them may die, and
 * one that does suspends the entity. `renew` admits the work that is new.
 */
const checkedWork = <T extends Types>(program: Program<T>, state: T['state']): Held<T> => {
  const work = workUnder(program, state)
  shownOf(program, state)
  return work
}

/**
 * A message waiting in the mailbox: one of the entity's own work, in one incarnation. An inbound message is never
 * queued. The event that receives it handles it, and a suspended entity answers it `Suspended`.
 */
export type Envelope<T extends Types> = Readonly<{
  _tag: 'Internal'
  key: Key
  incarnation: number
  message: T['internal']
}>

/**
 * An inbound message as the event that receives it handles it: under its request, from whoever sent it. A caller's
 * may carry `keep`, how many milliseconds its reply is kept once it is answered. Without it the reply is kept for
 * ever, and another entity's is kept while the work that asked holds.
 */
type Arrived<T extends Types> = Readonly<{
  _tag: 'Inbound'
  request: Request
  from: Origin<T['sender']>
  message: T['inbound']
  keep?: number
}>

/** The message a step handles: one that arrived, or the mailbox's first. */
type Taken<T extends Types> = Arrived<T> | Envelope<T>

/**
 * Why the entity is suspended: a defect while handling the mailbox's first message, in an operation, or in
 * activating the stored state with a new program. A defect on an inbound message suspends nothing: it fails the
 * request alone.
 */
export type Suspension = Readonly<{
  cause: unknown
  on:
    | Readonly<{ _tag: 'Message' }>
    | Readonly<{ _tag: 'Operation'; key: Key; incarnation: number }>
    | Readonly<{ _tag: 'Activation' }>
}>

/** The replies stored under requests: never `NotFound`, which the runtime answers for no entity. */
export type StoredReply<Reason> = Exclude<Reply<Reason>, Readonly<{ _tag: 'NotFound' }>>

const Address = Schema.Struct({ name: Schema.String, id: Schema.String })

/** How a request is stored: a tagged value, and nothing of it is the program's, so no migration reads it. */
export const RequestCodec = Schema.Union([
  Schema.TaggedStruct('Caller', { id: Schema.String }),
  Schema.TaggedStruct('Operation', {
    entity: Address,
    key: KeyCodec,
    incarnation: Schema.Int,
    name: Schema.String,
  }),
  Schema.TaggedStruct('Self', { id: Schema.String }),
]) as unknown as Schema.Codec<Request, Json>

const keyed = new WeakMap<Request, string>()

/**
 * What a request is deduplicated by: its JSON as text, with the fields of each object in order. Two requests are
 * the same when they encode alike, whoever built them. The text is an index of the machine's, and nothing parses
 * it back. Each part of a request is bounded where it enters, so the text fits a key of the storage.
 */
export const requestKey = (request: Request): string => {
  const cached = keyed.get(request)
  if (cached !== undefined) return cached
  const text = canonical(encode(RequestCodec, request, 'request'))
  keyed.set(request, text)
  return text
}

/**
 * The run of the work under a key the state holds work under. A key whose work is gone has no row, since its
 * incarnation is drawn from the entity's counter, which never goes back.
 */
export type Run<T extends Types> = Readonly<{
  key: Key
  /** The run's own, or `unstarted` for an operation that no process has started. */
  incarnation: number
  /**
   * The work the state holds under the key, as the program that stored it computed it: what an activation compares
   * a new program's work with.
   */
  work: Piece<T['operation'], T['internal']>
  /**
   * How the operation under the key is delivered, as the program that started it declared: what an activation
   * compares a new program's runners with.
   */
  delivery?: Delivery
}>

/**
 * What is stored, and survives a crash. Each event changes it at once or not at all: one transaction. The replies
 * are stored too, and are not here: a `Receive` is given the one stored under its request, and the reply a step
 * stores is in what it writes.
 */
export type Stored<T extends Types> = Readonly<{
  /** The name of the program the entity was created by: with its id, the entity's address. */
  name: string
  id: string
  state: T['state']
  /** The work under way, by the `keyText` of each key, which each run carries as data. */
  keys: Readonly<Record<string, Run<T>>>
  /**
   * The last incarnation the entity drew. Each piece of work that starts anew, under any key, draws the next one,
   * so no two runs of the entity's work share an incarnation.
   */
  incarnations: number
  mailbox: ReadonlyArray<Envelope<T>>
  /** The request that created the entity: its retries are answered `Created`, whatever flags they carry. */
  creation: Request
  suspension: Suspension | null
}>

/**
 * What an operation that no process has started holds for its incarnation: one that a process stored as it closed. An
 * incarnation names a run, and the counter draws the first as 1. So the next process draws one as it starts the operation.
 */
const unstarted = 0

/** Work under way under a key: an operation running, or a timer armed. */
export type Running = Readonly<{ kind: 'Operation' | 'Timer'; incarnation: number }>

/**
 * An entity as the machine sees it. The program is not part of it: each event is stepped by the program that runs
 * the entity, which a deploy changes, so the machine and the runtime never see two programs.
 */
export type Machine<T extends Types> = Readonly<{
  stored: Stored<T>
  /** What the process is doing, lost in a crash, by the `keyText` of each key. */
  running: Readonly<Record<string, Running>>
  /** Whether the process closes. It then starts no operation, and leaves each to the next process. */
  closing: boolean
}>

export type Event<T extends Types> =
  /**
   * An inbound message arrives, under its request and from `from`, with the reply stored under that request, or null
   * for none: a runtime reads it just before the step, where no other event of the entity is applied. A reply past
   * its time is none. A request with a stored reply is answered by it, whatever message it carries. Any other is
   * handled at `at` in the same event, one transaction, and is never queued. `keep` is how long a caller's reply is
   * kept once it is answered.
   */
  | Readonly<{
    _tag: 'Receive'
    request: Request
    from: Origin<T['sender']>
    message: T['inbound']
    reply: StoredReply<T['rejection']> | null
    at: DateTime.Utc
    keep?: number
  }>
  /** A request to create the entity, which exists. Whatever flags it carries change nothing of the entity. */
  | Readonly<{ _tag: 'Create'; request: Request }>
  /** An operation's effect ends with its message, recorded in the mailbox. */
  | Readonly<{ _tag: 'Complete'; key: Key; incarnation: number; message: T['internal'] }>
  /** A timer's time comes, and its message is recorded in the mailbox. */
  | Readonly<{ _tag: 'Fire'; key: Key; incarnation: number }>
  /** The mailbox's first message is handled, at `at`: one step. */
  | Readonly<{ _tag: 'Handle'; at: DateTime.Utc }>
  /** An operation dies with a defect. */
  | Readonly<{ _tag: 'Die'; key: Key; incarnation: number; cause: unknown }>
  /** An operator resumes a suspended entity. A fixed program is a deploy, before the resume. */
  | Readonly<{ _tag: 'Resume' }>

/**
 * An event as it is offered, before what it reads of storage and of the clock is given to it: a `Receive` with no
 * reply and no time yet.
 */
export type Offered<T extends Types> =
  | Exclude<Event<T>, Readonly<{ _tag: 'Receive' }>>
  | Omit<Extract<Event<T>, Readonly<{ _tag: 'Receive' }>>, 'reply' | 'at'>

export type Output<T extends Types> =
  /** A message's request answered by the reply stored before the step, which applies nothing of the message. */
  | Readonly<{ _tag: 'Repeated'; request: Request; reply: StoredReply<T['rejection']> }>
  /** A message's request answered: by the reply its step stores, or `Suspended`. */
  | Readonly<{
    _tag: 'Replied'
    request: Request
    reply: StoredReply<T['rejection']> | Readonly<{ _tag: 'Suspended' }>
  }>
  /**
   * A message's request failed: its message was a defect of the program. Nothing of it is stored, the entity runs
   * on, and whoever sent the request is given the cause, as a creation's defect is given to its creator.
   */
  | Readonly<{ _tag: 'Failed'; request: Request; cause: unknown }>
  /**
   * A creation's request answered: apart from a message's, since a creation and a message share request ids.
   */
  | Readonly<{ _tag: 'CreationReplied'; request: Request; reply: Creation }>
  /** A completion, a firing or an `unknown` written to the mailbox. */
  | Readonly<{ _tag: 'Recorded'; key: Key; incarnation: number; unknown?: true }>
  /**
   * An internal message `update` handled: the work that sent it, the state it was handled in, and the work that the next
   * state holds under its key.
   */
  | Readonly<{
    _tag: 'Delivered'
    key: Key
    incarnation: number
    work: Piece<T['operation'], T['internal']>
    before: T['state']
    next: Piece<T['operation'], T['internal']> | undefined
  }>
  /** An internal message dropped, since its work is not under way in that incarnation. */
  | Readonly<{ _tag: 'Dropped'; key: Key; incarnation: number }>
  | Readonly<{
    _tag: 'Started'
    key: Key
    incarnation: number
    idempotencyKey: IdempotencyKey
    operation: T['operation']
  }>
  | Readonly<{ _tag: 'Armed'; key: Key; incarnation: number; timer: Timer<T['internal']> }>
  /** The entity is suspended: its timers stop, and its operations run to their end. */
  | Readonly<{ _tag: 'Suspended'; cause: unknown }>

/** A key's row: its incarnation and the work it holds, as stored, with how it is delivered and when it is due. */
export type KeyRow = Readonly<{
  key: Key
  incarnation: number
  work: Json
  delivery: Delivery | null
  /** A timer's time, in milliseconds, by which an entity nothing else holds loaded is woken. */
  due: number | null
}>

/** A message queued at the end of the mailbox, encoded, with the key and the incarnation of the work that sent it. */
export type EnvelopeRow = Readonly<{ message: Json; key: Key; incarnation: number }>

/** The work of another entity that sent a request: its reply is kept while that work holds. */
export type Asker = Readonly<{ name: string; id: string; key: Key; incarnation: number }>

/** An operation of another entity that waits for the entity's resumption: its run, and the name it sent under. */
export type Wait = Readonly<{ asked: Asker; name: string }>

/** A request one of another entity's operations sent. */
export type OperationRequest = Extract<Request, Readonly<{ _tag: 'Operation' }>>

/** Which request an operation was given an answer to: a creation, or a message. */
export type Answered = 'Create' | 'Message'

/**
 * An answer no entity stores: a creation `init` rejected, or a request to no entity. An operation's is kept for
 * its work, so that a run after a crash is given it again.
 */
export type Unstored<Reason = unknown> =
  | Readonly<{ _tag: 'Rejected'; reason: Reason | null }>
  | Readonly<{ _tag: 'NotFound' }>

/**
 * A reply stored under a request: `request` is its `requestKey`, the request's JSON as text, which the reply is
 * found by. A rejection's reason is null for a bare `reject`, and `asked` is the operation of another entity that
 * sent the request, read off it. `until` is the time in milliseconds from which a caller's reply
 * is no longer read, or null for one kept for ever.
 */
export type ReplyRow = Readonly<{
  request: string
  tag: StoredReply<unknown>['_tag']
  reason: Json | null
  asked: Asker | null
  until: number | null
}>

/**
 * What other systems learn of a step whose projection changed, or of a creation: the message the step handled, null
 * for a creation, which handles none, and what callers read after it.
 */
export type Publication = Readonly<{
  kind: 'Inbound' | 'Internal' | 'Creation'
  message: Json | null
  projection: Json
}>

/**
 * What an event writes, encoded, in one transaction: a storage writes it and decides nothing.
 * The one thing it checks is what only it sees, another entity's keys: a reply whose asker's work no longer holds
 * is deleted as it is stored.
 */
export type Written = Readonly<{
  /** Whether the entity is new: its row is inserted. */
  created: boolean
  /** The state, with the request that created the entity, when the event changed the state. */
  entity: Readonly<{ state: Json; creation: Json }> | null
  /** Why the entity is suspended, its cause rendered, or null when it is not. */
  suspension: Readonly<{ on: Suspension['on']; cause: string }> | null
  /** The keys that changed, whole. */
  keys: ReadonlyArray<KeyRow>
  /** The keys whose work is gone: their rows are deleted. */
  gone: ReadonlyArray<Key>
  /** The last incarnation the entity drew, after the event. */
  incarnations: number
  /** How many messages leave the head of the mailbox, before `queued` is added at its end. */
  handled: number
  queued: ReadonlyArray<EnvelopeRow>
  /** The replies added. */
  replies: ReadonlyArray<ReplyRow>
  /** The work of the entity that ended: the replies to the requests it sent are deleted. */
  ended: ReadonlyArray<Readonly<{ key: Key; incarnation: number }>>
  /** The operations of other entities the event answered `Suspended`: each waits for the resumption. */
  waits: ReadonlyArray<Wait>
  /** Whether the event took the entity out of its suspension: the waits stored for it are deleted. */
  woken: boolean
  /** The row a query reads, when the state changed. */
  shown: Shown | null
  /** The row of the outbox, for a creation and a step whose projection changed, or null for any other event. */
  published: Publication | null
}>

export type Transition<T extends Types> = Readonly<{
  machine: Machine<T>
  outputs: ReadonlyArray<Output<T>>
  /** What the event writes, or null when it changes nothing stored. */
  written: Written | null
}>

/**
 * A transition before what it writes is worked out, with the message it handles and the reply it stores for an
 * inbound one.
 */
type Moved<T extends Types> =
  & Omit<Transition<T>, 'written'>
  & Readonly<{ handled?: Taken<T>; answered?: StoredReply<T['rejection']>; at?: DateTime.Utc }>

/**
 * Whether the work under `key` in `incarnation` is stored, and not yet done. Once it is not, it never is again, and
 * its idempotency key is never used again: a reply stored for a request it sent may be deleted.
 */
export const holds = <T extends Types>(stored: Stored<T>, key: Key, incarnation: number) =>
  stored.keys[keyText(key)]?.incarnation === incarnation

/**
 * The digest of an idempotency key, for a service that caps a key's length: the SHA-256 of its UTF-8 bytes, in
 * unpadded base64url, 43 characters of `[A-Za-z0-9_-]`. It never changes: a digest that did would run an
 * operation under way again under a new key.
 */
export const digestOf = (key: IdempotencyKey): IdempotencyKey =>
  // Effect's `Digest` runs SHA-256 only on `crypto.subtle`, which answers with a promise, and the key a runner is
  // given is a pure function of what is stored, so its digest is synchronous. It is computed here, and not in
  // `src/program.ts`, since a browser that imports a program's schemas has no `node:crypto`.
  Base64Url.encode(createHash('sha256').update(key, 'utf8').digest()) as IdempotencyKey

/**
 * The idempotency key a runner of `delivery` is given for the work under `key` in `incarnation`: the readable one,
 * or its digest. It is a pure function of what is stored, so a restart gives the same one.
 */
const givenKey = <T extends Types>(stored: Stored<T>, key: Key, incarnation: number, delivery?: Delivery) => {
  const readable = idempotencyKey({ name: stored.name, id: stored.id }, key, incarnation)
  return delivery === 'IdempotentDigest' ? digestOf(readable) : readable
}

/** The idempotency key the runner of the work under `key` is given, as its stored delivery says. */
export const idempotencyKeyOf = <T extends Types>(machine: Machine<T>, key: Key, incarnation: number) =>
  givenKey(machine.stored, key, incarnation, machine.stored.keys[keyText(key)]?.delivery)

/** A piece of work a state holds, with the key it is held under. */
export type Keyed<T extends Types> = Readonly<{ key: Key; work: Piece<T['operation'], T['internal']> }>

/**
 * The work a state holds, by the `keyText` of each key, as the machine reads it: any key, which `workUnder` checks
 * against the declared ones. A program writes its own as `Work`, typed by its keys.
 */
export type Held<T extends Types> = Readonly<Record<string, Keyed<T>>>

/** The work the stored state holds, by key. */
export const workOf = <T extends Types>(stored: Stored<T>): Held<T> => {
  const work: Record<string, Keyed<T>> = {}
  for (const [text, { key, work: held }] of Object.entries(stored.keys)) work[text] = { key, work: held }
  return work
}

/** A timer armed, under its key and incarnation, with the time it is due at. */
export type Due = Readonly<{ key: Key; incarnation: number; at: DateTime.Utc }>

/**
 * The entity's next timer to fire, of its timers armed and due no later than `until`: the one due earliest, and of
 * those due at one time the one whose key's text comes first, or undefined for none. The order of the keys is the
 * machine's own, since the storage reads an entity's keys in an order each dialect chooses, and a restart reads
 * them again. The runtime and the rehearsal both fire by it.
 */
export const nextTimer = <T extends Types>(machine: Machine<T>, until: DateTime.Utc): Due | undefined => {
  let next: Due | undefined
  let nextText = ''
  for (const [text, held] of Object.entries(machine.stored.keys)) {
    const running = machine.running[text]
    if (running?.kind !== 'Timer' || !isTimer(held.work)) continue
    const { at } = held.work
    if (DateTime.isGreaterThan(at, until)) continue
    const first = next === undefined || DateTime.isLessThan(at, next.at) ||
      (DateTime.Equivalence(at, next.at) && text < nextText)
    if (!first) continue
    next = { key: held.key, incarnation: held.incarnation, at }
    nextText = text
  }
  return next
}

export type Delivery = Runner<unknown, unknown, unknown>['delivery']

/** How `program` delivers an operation, or `undefined` for a timer. The work was admitted, so it has a runner. */
const deliveryOf = <T extends Types>(program: Program<T>, work: Piece<T['operation'], T['internal']>) =>
  isTimer(work) ? undefined : runnerOf(program, work)?.delivery

/**
 * The keys once the state holds `next`, as `program` delivers it: what is the same as in `previous`, the stored work
 * less any that is done, delivered the same way, keeps its run, and anything else is new work, which draws the next
 * incarnation of the entity's counter. A key that `next` leaves has no row. A key that does not change is the same
 * object, so that only the keys that changed are written. New work is admitted, and may be a defect. An operation that
 * is new to a process that closes is `unstarted`, and one that is `unstarted` is new to a process that runs.
 */
const renew = <T extends Types>(
  program: Program<T>,
  stored: Pick<Stored<T>, 'keys' | 'incarnations'>,
  previous: Held<T>,
  next: Held<T>,
  closing: boolean,
): Pick<Stored<T>, 'keys' | 'incarnations'> => {
  const renewed: Record<string, Run<T>> = {}
  let incarnations = stored.incarnations
  for (const [text, { key, work }] of Object.entries(next)) {
    const held = stored.keys[text]
    const delivery = deliveryOf(program, work)
    // An operation delivered otherwise is another run. Only a droppable one reaches here so, which acted on nothing.
    const same = held !== undefined && Object.hasOwn(previous, text) && held.delivery === delivery &&
      (closing || held.incarnation !== unstarted) && isSame(program, key, held.work, work)
    renewed[text] = same
      ? held
      : {
        key,
        incarnation: closing && !isTimer(work) ? unstarted : ++incarnations,
        work: workAdmitted(program, key, work),
        ...(delivery === undefined ? {} : { delivery }),
      }
  }
  return { keys: renewed, incarnations }
}

const kindOf = (work: unknown): Running['kind'] => (isTimer(work) ? 'Timer' : 'Operation')

/**
 * Whether `next` is the work `previous` was: the same JSON, as the program stores them. An operation is stored
 * by its schema, a timer by its time and its message. That JSON is what a crash compares.
 */
export const isSame = <T extends Types>(
  program: Program<T>,
  key: Key,
  previous: Piece<T['operation'], T['internal']>,
  next: Piece<T['operation'], T['internal']> | undefined,
) => next !== undefined && encodeWork(program, key, previous).text === encodeWork(program, key, next).text

/** The run of the work under `key` in `incarnation`, as a set or a map of an entity's runs names it. */
export const runText = ({ key, incarnation }: Readonly<{ key: Key; incarnation: number }>): string =>
  `${keyText(key)}@${incarnation}`

/**
 * The stored work that has not ended, by the `keyText` of each key: the work whose message does not wait in the
 * mailbox. All of it runs in an entity that is not suspended. The mailbox is read once, since a suspended entity may
 * hold thousands of messages and of keys.
 */
const unended = <T extends Types>(stored: Stored<T>): ReadonlyArray<readonly [text: string, run: Run<T>]> => {
  const queued = new Set(stored.mailbox.map(runText))
  return Object.entries(stored.keys).filter(([, run]) => !queued.has(runText(run)))
}

/**
 * The runs of operations a process holds of an entity, by key and incarnation: each run it started whose end no
 * committed step has recorded. They are facts of the process, which a crash loses, and a runtime gives them with
 * what a transaction read.
 */
export type Runs = ReadonlyArray<Readonly<{ key: Key; incarnation: number }>>

/**
 * The entity as a process that holds `runs` holds it: what is stored, and what runs of it. A stored timer is armed
 * unless the entity is suspended. A stored operation runs where the process holds its run. Work whose message waits
 * in the mailbox has ended, whatever the process holds: an end stepped again, by a process that has not forgotten
 * the run yet, is then dropped.
 */
export const heldBy = <T extends Types>(stored: Stored<T>, runs: Runs, closing = false): Machine<T> => {
  const held = new Set(runs.map(runText))
  const running: Record<string, Running> = {}
  for (const [text, run] of unended(stored)) {
    if (isTimer(run.work) ? stored.suspension === null : held.has(runText(run))) {
      running[text] = { kind: kindOf(run.work), incarnation: run.incarnation }
    }
  }
  return { stored, running, closing }
}

/** Starts the work under `key`, held in `stored` with how it is delivered. */
const startWork = <T extends Types>(
  stored: Stored<T>,
  key: Key,
  incarnation: number,
  work: Piece<T['operation'], T['internal']>,
): Output<T> =>
  isTimer(work)
    ? { _tag: 'Armed', key, incarnation, timer: work }
    : {
      _tag: 'Started',
      key,
      incarnation,
      idempotencyKey: givenKey(stored, key, incarnation, stored.keys[keyText(key)]?.delivery),
      operation: work,
    }

/**
 * Refuses `next` in place of the work of `run`, where that is an operation before its completion that `next` drops or
 * changes. A timer has done nothing yet, and a droppable operation acts on nothing, so either may go. `by` names what
 * computed `next`.
 */
const checkKept = <T extends Types>(
  program: Program<T>,
  by: 'program' | 'step',
  { key, work, delivery }: Run<T>,
  next: Piece<T['operation'], T['internal']> | undefined,
): void => {
  if (isTimer(work) || delivery === 'Droppable' || isSame(program, key, work, next)) return
  const did = next === undefined || isTimer(next) ? 'dropped' : 'changed'
  broken(`the ${by} ${did} the operation under '${shownKey(key)}' before its completion`)
}

/**
 * The work a program returns on the stored state, against the work stored with it: what is the same keeps its
 * incarnation, and anything else is new work. A program of another name, or one that changes, drops or delivers
 * otherwise an operation before its completion, is a defect, as in a step.
 */
const reconcile = <T extends Types>(program: Program<T>, { stored, closing }: Machine<T>): Stored<T> => {
  if (program.name !== stored.name) {
    broken(`the program '${program.name}' replaces the entity's program '${stored.name}'`)
  }
  const work = checkedWork(program, stored.state)
  const { keys, incarnations } = renew(program, stored, workOf(stored), work, closing)
  for (const [text, run] of Object.entries(stored.keys)) {
    checkKept(program, 'program', run, work[text]?.work)
    // A droppable operation acts on nothing, so a new program may deliver it otherwise too.
    if (!isTimer(run.work) && run.delivery !== 'Droppable' && keys[text]?.delivery !== run.delivery) {
      broken(`the program changed how the operation under '${shownKey(run.key)}' is delivered before its completion`)
    }
  }
  return { ...stored, keys, incarnations }
}

/**
 * Starts what the stored state says, as `program` computes it: the work under each key, unless its message is
 * already in the mailbox, or its operation is still running in `machine`, which a resumption keeps, and a process
 * that meets the entity.
 * An at-most-once operation that may have run before may have acted, so its `unknown` is recorded instead of
 * running it again. `mayHaveRun` says so after a crash or a suspension, and never at a creation. One that is new
 * work at this activation never ran, and starts: its incarnation is one the stored work did not hold. A process that
 * closes leaves each other operation as it is stored: one that ran before keeps its incarnation, and so its idempotency
 * key. A suspended entity starts nothing, and keeps what runs: a deploy of a fix leaves it as it is. A defect leaves the entity as it was before the
 * event, suspended on `on`: what suspended it for a resumption, the activation otherwise. The defect is the
 * program's on the stored state, or an `unknown` that dies or is not admitted.
 */
const activate = <T extends Types>(
  program: Program<T>,
  machine: Machine<T>,
  mayHaveRun: boolean,
  on: Suspension['on'],
): Moved<T> => {
  if (machine.stored.suspension !== null) return { machine, outputs: [] }
  try {
    const stored = reconcile(program, machine)
    const running: Record<string, Running> = {}
    const mailbox = [...stored.mailbox]
    const outputs: Array<Output<T>> = []
    for (const [text, { key, incarnation, work }] of unended(stored)) {
      const runner = isTimer(work) ? null : runnerOf(program, work)
      const started = incarnation === machine.stored.keys[text]?.incarnation
      const kept = machine.running[text]
      if (kept?.kind === 'Operation' && kept.incarnation === incarnation) {
        // Still running: an incarnation names one run, and `reconcile` checked that the program keeps it as it was.
        running[text] = kept
        continue
      }
      if (incarnation === unstarted) continue
      if (started && mayHaveRun && runner?.delivery === 'AtMostOnce') {
        const unknown = byProgram(() => runner.unknown(work as T['operation']))
        const what = `unknown of the operation under '${shownKey(key)}'`
        const message = admitted(program.schemas.internal, unknown, what).value
        mailbox.push({ _tag: 'Internal', key, incarnation, message })
        outputs.push({ _tag: 'Recorded', key, incarnation, unknown: true })
      } else if (isTimer(work) || !machine.closing) {
        running[text] = { kind: kindOf(work), incarnation }
        outputs.push(startWork(stored, key, incarnation, work))
      }
    }
    return { machine: { ...machine, stored: { ...stored, mailbox }, running }, outputs }
  } catch (thrown) {
    const cause = defectOf(thrown)
    return suspend(machine, { cause, on })
  }
}

export type Start<T extends Types> =
  | Readonly<{ _tag: 'Created'; machine: Machine<T>; outputs: ReadonlyArray<Output<T>>; written: Written }>
  /**
   * `init` rejected the creation: nothing is stored, and the creator is answered with the reply, which is not stored
   * either.
   */
  | Readonly<{ _tag: 'Rejected'; reply: Readonly<{ _tag: 'Rejected'; reason: T['rejection'] | null }> }>
  /** `init`, `work`, `project` or an index died on the first state: nothing is stored. */
  | Readonly<{ _tag: 'Defect'; cause: unknown }>

/**
 * Checks what a caller gave, before anything of the entity is read: a message or flags that do not encode are the
 * caller's defect, whatever the entity holds. A `send`, a `create` and the checks of a program ask it alike.
 */
export const offered = <T extends Types, K extends 'inbound' | 'flags'>(program: Program<T>, of: K, value: T[K]): void => {
  encode(program.schemas[of] as Schema.Codec<T[K], Json>, value, of === 'flags' ? 'value of the flags' : 'inbound message')
}

/** The entity `id` as it begins in `state`, which a program gives: the state admitted, with its first work. */
const beginning = <T extends Types>(
  program: Program<T>,
  id: string,
  given: T['state'],
  creation: Request,
  closing: boolean,
): Stored<T> => {
  const state = admitted(program.schemas.state, given, 'state').value
  const work = renew(program, { keys: {}, incarnations: 0 }, {}, checkedWork(program, state), closing)
  return { name: program.name, id, state, ...work, mailbox: [], creation, suspension: null }
}

/**
 * An entity in the state `given`, as the storage gives it back, and what a caller's message does to it, which stores
 * nothing. The answer is that of the step the runtime would take, with its checks of the work, the projection and the
 * indexes the message leaves, and a message that does not encode is `Failed`, as the send of it dies. A state no entity
 * could hold throws, as one `work` or `project` dies on.
 */
export const candidate = <T extends Types>(program: Program<T>, given: T['state'], at: DateTime.Utc) => {
  const request: Request = { _tag: 'Caller', id: 'candidate' }
  // Nothing runs of it: a step reads the work under way off what is stored.
  const stored = told(() => beginning(program, 'candidate', given, request, false))
  const machine: Machine<T> = { stored, running: {}, closing: false }
  return {
    state: machine.stored.state,
    answer: (message: T['inbound'], sender: T['sender']) => {
      const from: Origin<T['sender']> = { _tag: 'Caller', sender }
      try {
        offered(program, 'inbound', message)
      } catch (cause) {
        return { _tag: 'Failed', cause } as const
      }
      const { outputs } = receive(program, machine, { _tag: 'Receive', request, from, message, reply: null, at })
      const answer = outputs.find((output) => output._tag === 'Failed' || output._tag === 'Replied')
      if (answer === undefined) throw new Error('the step of a message gave no answer to it')
      return answer._tag === 'Failed' ? answer : answer.reply
    },
  }
}

/**
 * Creates the entity `id` from its flags, which `offered` has checked, and the `meta` of the creation. It answers the
 * request `Created`, and activates the entity. An `init` that rejects the creation creates nothing. `closing` is the process's, as `meet` is given it.
 */
export const start = <T extends Types>(
  program: Program<T>,
  id: string,
  flags: T['flags'],
  meta: Meta<T['sender']>,
  request: Request,
  closing = false,
): Start<T> => {
  let stored: Stored<T>
  try {
    const first = byProgram(() => program.init(flags, meta))
    if (isRejected(first)) {
      return { _tag: 'Rejected', reply: { _tag: 'Rejected', reason: replied(program, first) } }
    }
    stored = beginning(program, id, first, request, closing)
  } catch (thrown) {
    return { _tag: 'Defect', cause: defectOf(thrown) }
  }
  const created: Machine<T> = { stored, running: {}, closing }
  const { machine, outputs } = activate(program, created, false, { _tag: 'Activation' })
  const reply: Output<T> = { _tag: 'CreationReplied', request, reply: { _tag: 'Created' } }
  // A new entity always writes its row.
  const writing = writes(program, null, machine.stored, null, null)
  if (writing === null) throw new Error(`the creation of '${program.name}' '${id}' writes nothing`)
  return { _tag: 'Created', machine, outputs: [reply, ...outputs], written: writing }
}

/**
 * Suspends the entity. The timers leave what runs, and the operations stay: each runs to its end, and its completion
 * is recorded behind the message. No caller waits in the mailbox, which holds no inbound message.
 */
const suspend = <T extends Types>(machine: Machine<T>, suspension: Suspension): Moved<T> => ({
  machine: {
    ...machine,
    stored: { ...machine.stored, suspension },
    running: Records.filter(machine.running, (held) => held.kind === 'Operation'),
  },
  outputs: [{ _tag: 'Suspended', cause: suspension.cause }],
})

/**
 * An inbound message arrives. A request with a stored reply is answered by it, whatever it carries, and a suspended
 * entity gives the stored reply too. A suspended entity has no reply for any other request, and queues nothing: its
 * sender asks again once the entity is resumed. Any other request is handled at once, ahead of what the mailbox
 * holds, which a runtime handles to its end in each transaction.
 */
const receive = <T extends Types>(
  program: Program<T>,
  machine: Machine<T>,
  event: Extract<Event<T>, { _tag: 'Receive' }>,
): Moved<T> => {
  const { request, reply, message, from } = event
  if (reply !== null) return { machine, outputs: [{ _tag: 'Repeated', request, reply }] }
  if (machine.stored.suspension !== null) {
    return { machine, outputs: [{ _tag: 'Replied', request, reply: { _tag: 'Suspended' } }] }
  }
  // Only a caller's reply has a time: another entity's is kept while the work that asked holds.
  const arrived: Arrived<T> = event.keep === undefined || request._tag !== 'Caller'
    ? { _tag: 'Inbound', request, from, message }
    : { _tag: 'Inbound', request, from, message, keep: event.keep }
  return take(program, machine, machine.stored.mailbox, arrived, event.at)
}

/**
 * Records the message of the work under way under `key` in `incarnation`. An incarnation is drawn once in an entity,
 * so it names one run, whose kind is the kind of the event. An operation's message that is not admitted is the
 * operation's defect. A timer's was admitted with the timer.
 */
const record = <T extends Types>(
  program: Program<T>,
  machine: Machine<T>,
  kind: Running['kind'],
  key: Key,
  incarnation: number,
  message: (work: Piece<T['operation'], T['internal']>) => T['internal'],
): Moved<T> => {
  const text = keyText(key)
  const running = machine.running[text]
  const work = machine.stored.keys[text]?.work
  if (running === undefined || running.incarnation !== incarnation || work === undefined) {
    return { machine, outputs: [{ _tag: 'Dropped', key, incarnation }] }
  }
  let recorded = message(work)
  const { [text]: _, ...others } = machine.running
  if (kind === 'Operation') {
    try {
      recorded = admitted(program.schemas.internal, recorded, `message of the operation under '${shownKey(key)}'`).value
    } catch (thrown) {
      return died({ ...machine, running: others }, { cause: defectOf(thrown), on: { _tag: 'Operation', key, incarnation } })
    }
  }
  const envelope: Envelope<T> = { _tag: 'Internal', key, incarnation, message: recorded }
  return {
    machine: {
      ...machine,
      stored: { ...machine.stored, mailbox: [...machine.stored.mailbox, envelope] },
      running: others,
    },
    outputs: [{ _tag: 'Recorded', key, incarnation }],
  }
}

/**
 * One step: the mailbox's first message, given to `update`. An internal message whose work is not under way in
 * its incarnation is dropped.
 */
const handle = <T extends Types>(program: Program<T>, machine: Machine<T>, at: DateTime.Utc): Moved<T> => {
  const { stored } = machine
  const [head, ...rest] = stored.mailbox
  if (stored.suspension !== null || head === undefined) return { machine, outputs: [] }
  if (!holds(stored, head.key, head.incarnation)) {
    return {
      machine: { ...machine, stored: { ...stored, mailbox: rest } },
      outputs: [{ _tag: 'Dropped', key: head.key, incarnation: head.incarnation }],
    }
  }
  return take(program, machine, rest, head, at)
}

/**
 * Gives `taken` to `update`, and leaves the mailbox as `mailbox`. The step is checked before it is stored. A defect
 * on an internal message suspends the entity, with the state and the mailbox as they were, since the work that sent
 * the message is stored and would send it again. A defect on an inbound message fails its request alone: nothing is
 * stored, the entity runs on, and whoever sent the request is given the cause.
 */
const take = <T extends Types>(
  program: Program<T>,
  machine: Machine<T>,
  mailbox: ReadonlyArray<Envelope<T>>,
  taken: Taken<T>,
  at: DateTime.Utc,
): Moved<T> => {
  const { stored } = machine
  try {
    const from: Origin<T['sender']> = taken._tag === 'Inbound' ? taken.from : { _tag: 'Self' }
    const result = byProgram(() => program.update(taken.message, { at, from })(stored.state))
    if (isRejected(result)) {
      if (taken._tag === 'Internal') {
        return broken(`update rejected the message of the work under '${shownKey(taken.key)}'`)
      }
      const reply = { _tag: 'Rejected', reason: replied(program, result) } as const
      return {
        machine,
        outputs: [{ _tag: 'Replied', request: taken.request, reply }],
        handled: taken,
        answered: reply,
        at,
      }
    }
    // A step that gives the state it was given stores none, and that state came from the storage.
    const state: T['state'] = result === stored.state ? result : admitted(program.schemas.state, result, 'state').value
    const after = checkedWork(program, state)

    // The work whose message is handled is done: its key counts as gone.
    const previous: Record<string, Keyed<T>> = { ...workOf(stored) }
    if (taken._tag === 'Internal') delete previous[keyText(taken.key)]

    const { keys, incarnations } = renew(program, stored, previous, after, machine.closing)
    const running = { ...machine.running }
    const outputs: Array<Output<T>> = []
    if (taken._tag === 'Internal') {
      const { key, incarnation } = taken
      const text = keyText(key)
      const { work } = stored.keys[text]!
      outputs.push({ _tag: 'Delivered', key, incarnation, work, before: stored.state, next: after[text]?.work })
    }
    for (const [text, { key, work }] of Object.entries(previous)) {
      checkKept(program, 'step', stored.keys[text]!, after[text]?.work)
      if (isSame(program, key, work, after[text]?.work)) continue
      // A process stops the run once the step has committed, since the stored keys no longer hold it.
      delete running[text]
    }
    for (const [text, { key, work }] of Object.entries(after)) {
      const was = previous[text]?.work
      if (was !== undefined && isSame(program, key, was, work)) continue
      const run = keys[text]!
      if (run.incarnation === unstarted) continue
      running[text] = { kind: kindOf(work), incarnation: run.incarnation }
      outputs.push(startWork({ ...stored, keys, incarnations }, key, run.incarnation, run.work))
    }
    if (taken._tag === 'Inbound') {
      outputs.unshift({ _tag: 'Replied', request: taken.request, reply: { _tag: 'Accepted' } })
    }
    return {
      machine: { ...machine, stored: { ...stored, state, keys, incarnations, mailbox }, running },
      outputs,
      handled: taken,
      ...(taken._tag === 'Inbound' ? { answered: { _tag: 'Accepted' } as const, at } : {}),
    }
  } catch (thrown) {
    const cause = defectOf(thrown)
    return taken._tag === 'Inbound'
      ? { machine, outputs: [{ _tag: 'Failed', request: taken.request, cause }] }
      : suspend(machine, { cause, on: { _tag: 'Message' } })
  }
}

/**
 * Activates a suspended entity again, as after a crash, by the program that runs it, which a fix deployed, keeping the operations still running. A program whose `work`, `project` or
 * index dies on the stored state, or that changes an operation under way, leaves it suspended, with that cause.
 */
const resume = <T extends Types>(program: Program<T>, machine: Machine<T>): Moved<T> => {
  const { suspension } = machine.stored
  if (suspension === null) return { machine, outputs: [] }
  return activate(program, { ...machine, stored: { ...machine.stored, suspension: null } }, true, suspension.on)
}

/**
 * An operation died, or ended with a message that does not encode: it has left `machine.running`. The defect
 * suspends the entity, unless it is suspended already: then the suspension keeps its first cause, and the operation
 * is started again at the resumption, as after a crash.
 */
const died = <T extends Types>(machine: Machine<T>, suspension: Suspension): Moved<T> =>
  machine.stored.suspension === null ? suspend(machine, suspension) : { machine, outputs: [] }

/**
 * A defect's cause as an operator reads it: a suspension stores this, not the value. The cause holds
 * the program's data wherever `defect` or an error of a schema cites it, so it is made text every database holds:
 * each U+0000 and each lone surrogate is written as the escape JSON gives it, such as `\u0000`. A
 * regular expression with the flag `u` reads a pair of surrogates as one code point, so `\p{Cs}` finds a lone one
 * only.
 */
export const render = (cause: unknown): string =>
  textOf(cause).replace(/\u0000|\p{Cs}/gu, (unheld) => `\\u${unheld.charCodeAt(0).toString(16).padStart(4, '0')}`)

/**
 * The cause of the program's defect `thrown`, as a suspension stores it. Anything else is thrown again, as the
 * runtime's.
 */
export const programCause = (thrown: unknown): string => render(defectOf(thrown))

const envelopeRow = <T extends Types>(program: Program<T>, envelope: Envelope<T>): EnvelopeRow => ({
  message: encodeOnce(program.schemas.internal, envelope.message, 'internal message'),
  key: envelope.key,
  incarnation: envelope.incarnation,
})

/**
 * The work of another entity that sent a request, read off the request: an operation's is its run's, with its
 * entity, key and incarnation. Null for any other request.
 */
const askerOf = (request: Request): Asker | null =>
  request._tag === 'Operation'
    ? { name: request.entity.name, id: request.entity.id, key: request.key, incarnation: request.incarnation }
    : null

/**
 * What an event writes: the difference from what was stored before it, null for a new entity, to what is stored
 * after it. It carries the message the event handled and the reply it stored for it, and is nothing for an event
 * that changed nothing stored. Only a step that handles a message changes the state of an
 * entity that exists, so the row it publishes is that message's.
 */
export const writes = <T extends Types>(
  program: Program<T>,
  before: Stored<T> | null,
  after: Stored<T>,
  handled: Taken<T> | null,
  answered: StoredReply<T['rejection']> | null,
  at: DateTime.Utc | null = null,
  waits: ReadonlyArray<Wait> = [],
): Written | null => {
  const changed = before === null || before.state !== after.state
  const keys: Array<KeyRow> = []
  for (const [text, held] of Object.entries(after.keys)) {
    if (before?.keys[text] === held) continue
    keys.push({
      key: held.key,
      incarnation: held.incarnation,
      work: encodeWork(program, held.key, held.work).json,
      delivery: held.delivery ?? null,
      due: isTimer(held.work) ? DateTime.toEpochMillis(held.work.at) : null,
    })
  }
  const gone = Object.entries(before?.keys ?? {}).flatMap(([text, held]) =>
    Object.hasOwn(after.keys, text) ? [] : [held.key]
  )
  // An event takes at most the mailbox's first message, and queues what it records at its end.
  const was = before?.mailbox ?? []
  const left = was.length > 0 && after.mailbox[0] !== was[0] ? 1 : 0
  const queued = after.mailbox.slice(was.length - left).map((envelope) => envelopeRow(program, envelope))
  // The machine stores a reply only for the inbound message it handles. A reply kept for no time is one no retry
  // reads, since a reply is read before its time alone, so it is not written.
  const stores = answered !== null && handled?._tag === 'Inbound' && handled.keep !== 0
  const replies: ReadonlyArray<ReplyRow> = !stores ? [] : [{
    request: requestKey(handled.request),
    tag: answered._tag,
    reason: answered._tag === 'Rejected' && answered.reason !== null
      ? encodeOnce(program.schemas.rejection, answered.reason, 'reason of the rejection')
      : null,
    asked: askerOf(handled.request),
    // Counted from the step that answers.
    until: handled.keep === undefined || at === null ? null : DateTime.toEpochMillis(at) + handled.keep,
  }]
  const ended: Array<Readonly<{ key: Key; incarnation: number }>> = []
  for (const held of Object.values(before?.keys ?? {})) {
    if (holds(after, held.key, held.incarnation)) continue
    ended.push({ key: held.key, incarnation: held.incarnation })
  }
  const row = changed ? shownOf(program, after.state) : null
  let published: Publication | null = null
  // A step is written in the outbox where its projection changed, as the program deployed computes the projection
  // before and after, and so is every creation. A state that changed under a projection that did not is no news.
  if (row !== null && (before === null || shownOf(program, before.state).text !== row.text)) {
    if (before !== null && handled === null) {
      throw new Error(`the state of '${after.name}' '${after.id}' changed with no message handled`)
    }
    published = {
      kind: handled === null ? 'Creation' : handled._tag,
      message: handled === null
        ? null
        : handled._tag === 'Inbound'
        ? encodeOnce(program.schemas.inbound, handled.message, 'inbound message')
        : envelopeRow(program, handled).message,
      projection: row.projection,
    }
  }
  if (
    before !== null && !changed && keys.length === 0 && gone.length === 0 && left === 0 && queued.length === 0 &&
    replies.length === 0 && ended.length === 0 && before.suspension === after.suspension && waits.length === 0
  ) {
    return null
  }
  return {
    created: before === null,
    entity: changed
      ? {
        state: encodeOnce(program.schemas.state, after.state, 'state'),
        creation: encodeOnce(RequestCodec, after.creation, 'request'),
      }
      : null,
    suspension: after.suspension === null
      ? null
      : { on: after.suspension.on, cause: render(after.suspension.cause) },
    keys,
    gone,
    incarnations: after.incarnations,
    handled: left,
    queued,
    replies,
    ended,
    waits,
    woken: before !== null && before.suspension !== null && after.suspension === null,
    shown: row === null ? null : { projection: row.projection, indexes: row.indexes },
    published,
  }
}

/**
 * One event, stepped by the program that runs the entity: the one `meet` activated it by, until the next deploy.
 */
export const step = <T extends Types>(program: Program<T>, machine: Machine<T>, event: Event<T>): Transition<T> => {
  const { handled = null, answered = null, at = null, ...moved } = move(program, machine, event)
  const waits = waitsOf(moved.outputs)
  return {
    ...moved,
    // A rejection leaves what is stored as it was, and still stores its reply.
    written: moved.machine.stored === machine.stored && waits.length === 0 && answered === null
      ? null
      : writes(program, machine.stored, moved.machine.stored, handled, answered, at, waits),
  }
}

/**
 * The entity as a process meets it in a transaction, from what the transaction read and from the facts of the
 * process: `runs`, the runs it holds, or null where it has not activated the entity. The machine decides from them
 * whether the entity is activated, and a runtime decides nothing. A process that has not activated the entity
 * activates it, as after a crash, by the program it runs: when it is another than the one before, a deploy. So does
 * a process that holds the entity where a piece of its work neither runs nor has its message in the mailbox, since
 * no step would end that work: a commit that was given as failed stored it. The activation keeps the operations the
 * process runs and starts the rest. A process that has activated the entity holds each run it started, so an operation
 * it does not hold never ran, and none is given `unknown`. Where `runs` is null nobody can tell, and an at-most-once
 * operation is given `unknown`, though a commit given as failed may have stored it and nothing started it. A suspended
 * entity starts nothing, and a process that is `closing` starts no operation, in this event and in each after it.
 */
export const meet = <T extends Types>(
  program: Program<T>,
  stored: Stored<T>,
  runs: Runs | null,
  closing = false,
): Transition<T> => {
  const machine = heldBy(stored, runs ?? [], closing)
  const whole = unended(stored).every(([text]) => Object.hasOwn(machine.running, text))
  if (runs !== null && whole) return { machine, outputs: [], written: null }
  return activated(program, machine, runs === null)
}

/**
 * The entity as a step within a transaction of the caller's meets it. The step can tell nothing of the process, which
 * may be about to hold a run that is stored. So it activates the entity by the program whatever the process holds,
 * starts no operation, as a process that closes, and gives none `unknown`.
 */
export const visit = <T extends Types>(program: Program<T>, stored: Stored<T>): Transition<T> =>
  activated(program, heldBy(stored, [], true), false)

const activated = <T extends Types>(program: Program<T>, machine: Machine<T>, mayHaveRun: boolean): Transition<T> => {
  const { stored } = machine
  const moved = activate(program, machine, mayHaveRun, { _tag: 'Activation' })
  return {
    ...moved,
    written: moved.machine.stored === stored ? null : writes(program, stored, moved.machine.stored, null, null),
  }
}

/**
 * The operations an event answered `Suspended`. Each is stored as a wait in the event's own step, so that every
 * runner lists it, after a restart too, and a resumption committed before it is never missed.
 */
const waitsOf = <T extends Types>(outputs: ReadonlyArray<Output<T>>): ReadonlyArray<Wait> =>
  outputs.flatMap((output): ReadonlyArray<Wait> => {
    if (output._tag !== 'Replied' || output.reply._tag !== 'Suspended') return []
    const asked = askerOf(output.request)
    return asked === null || output.request._tag !== 'Operation' ? [] : [{ asked, name: output.request.name }]
  })

const move = <T extends Types>(program: Program<T>, machine: Machine<T>, event: Event<T>): Moved<T> => {
  switch (event._tag) {
    case 'Receive':
      return receive(program, machine, event)
    case 'Create': {
      // Read from storage, as a stored reply: a suspended entity answers it too. The request that created the entity
      // is answered `Created` again, whatever flags it carries now.
      const { request } = event
      const reply: Creation = requestKey(request) === requestKey(machine.stored.creation)
        ? { _tag: 'Created' }
        : { _tag: 'AlreadyExists' }
      return { machine, outputs: [{ _tag: 'CreationReplied', request, reply }] }
    }
    case 'Complete':
      return record(program, machine, 'Operation', event.key, event.incarnation, () => event.message)
    case 'Fire':
      return record(program, machine, 'Timer', event.key, event.incarnation, (work) =>
        // The runtime fires only an armed timer, and its incarnation names that run alone.
        (work as Timer<T['internal']>).message as T['internal'])
    case 'Handle':
      return handle(program, machine, event.at)
    case 'Die': {
      const { key, incarnation, cause } = event
      const { [keyText(key)]: running, ...others } = machine.running
      return running?.incarnation === incarnation
        ? died({ ...machine, running: others }, { cause, on: { _tag: 'Operation', key, incarnation } })
        : { machine, outputs: [] }
    }
    case 'Resume':
      return resume(program, machine)
  }
}
