/**
 * What the compiler checks of a program: each schema encodes to what JSON holds, the
 * projection is JSON, a state is an object, the schemas applied first type the
 * pieces, the work is held under the declared keys, and an operation
 * answers the messages of its runner.
 */
import { expect, test } from 'bun:test'
import * as BigDecimal from 'effect/BigDecimal'
import * as Chunk from 'effect/Chunk'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Match from 'effect/Match'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import fc from 'fast-check'
import {
  Answer,
  checkProgram,
  Creation,
  Id,
  RequestId,
  encode,
  Entities,
  index,
  InvariantDefect,
  isProgram,
  isRejected,
  type Json,
  noWork,
  operation,
  type Program,
  program,
  reference,
  reject,
  type Rejected,
  type RejectedWith,
  rejectWith,
  type Reply,
  type RunnerMeta,
  send,
  create,
  timer,
  type TypesOf,
  type Update,
  key,
  type Migration,
} from './program.ts'
import type { check } from './check.ts'
import type { Rehearsal, rehearse, World } from './rehearse.ts'
import type { Handle, Runtime } from './runtime.ts'
import type { Query } from './storage.ts'

test('a time encoded to its milliseconds is a codec of a program, and one declared as a DateTime is not', () => {
  const millis: Schema.Codec<DateTime.Utc, Json> = Schema.DateTimeUtcFromMillis
  // @ts-expect-error `Schema.DateTimeUtc` encodes to a `DateTime.Utc`, which JSON does not hold
  const declared: Schema.Codec<DateTime.Utc, Json> = Schema.DateTimeUtc
  expect([millis, declared]).toHaveLength(2)
})

test('a value is JSON as it is: finite numbers, and plain objects and arrays of such values', () => {
  // A schema that encodes anything as it is: what is checked is the value, not the schema.
  const any = Schema.Unknown as unknown as Schema.Codec<unknown, Json>
  const reasonOf = (value: unknown) => {
    try {
      encode(any, value, 'value')
      return null
    } catch (cause) {
      return cause instanceof InvariantDefect ? cause.reason : String(cause)
    }
  }
  for (const value of [null, 'a', 1, true, [1, ['b']], { a: { b: [null] } }, Object.create(null)]) {
    expect(reasonOf(value)).toBeNull()
  }
  // `JSON.stringify` writes each of these as something else, or not at all, and the value read back is another.
  for (const value of [new Date(0), new Map(), [1, Number.NaN], { a: [undefined] }, { a: () => 1 }, 1n, undefined]) {
    expect(reasonOf(value)).toBe('the value encodes to what JSON does not hold')
  }
})

test('a field that is undefined is left out, as JSON.stringify leaves it, and an element of an array is refused', () => {
  const any = Schema.Unknown as unknown as Schema.Codec<unknown, Json>
  const written = encode(any, { a: undefined, b: [{ c: undefined, d: 1 }], e: { f: undefined } }, 'value')
  expect(written).toStrictEqual({ b: [{ d: 1 }], e: {} })
  expect(() => encode(any, { a: undefined, b: [undefined] }, 'value')).toThrow('the value encodes to what JSON does not hold')
})

test('a field left undefined is told from one that its schema writes so, whatever name or class the schema gives it', () => {
  const Cleared = Schema.optional(Schema.OptionFromNullishOr(Schema.String))
  const note = Schema.optional(Schema.String)
  const written = (schema: unknown, value: unknown) => encode(schema as Schema.Codec<unknown, Json>, value, 'value')
  const notJson = 'the value encodes to what JSON does not hold'

  // `toString` is a name that every object holds, and that what is written here holds of itself no more.
  const Renamed = Schema.Struct({ cleared: Cleared, toString: note })
    .pipe(Schema.encodeKeys({ cleared: 'email', toString: 'remark' }))
  expect(written(Renamed, { cleared: undefined, toString: undefined })).toStrictEqual({})
  expect(() => written(Renamed, { cleared: Option.none(), toString: undefined })).toThrow(notJson)
  class Change extends Schema.TaggedClass<Change>()('Change', { cleared: Cleared, note, count: Schema.Int }) {
    get double(): number {
      return this.count * 2
    }
  }
  expect(written(Schema.Array(Change), [new Change({ cleared: undefined, note: undefined, count: 1 } as never)]))
    .toStrictEqual([{ _tag: 'Change', count: 1 }])
  expect(() => written(Change, new Change({ cleared: Option.none(), note: undefined, count: 1 } as never))).toThrow(notJson)

  // `Unset` writes as null what is left undefined. Taken out beside `note`, the null would be lost, and the value is refused.
  const Unset = Schema.optional(Schema.Null.pipe(Schema.decodeTo(Schema.Undefined, {
    decode: SchemaGetter.transform(() => undefined),
    encode: SchemaGetter.transform(() => null),
  })))
  expect(written(Schema.Struct({ unset: Unset }), { unset: undefined })).toStrictEqual({ unset: null })
  expect(() => written(Schema.Struct({ unset: Unset, note }), { unset: undefined, note: undefined })).toThrow(notJson)
  // Each of the two is written under the name of the other, so the name of an `undefined` does not say whose it is.
  const Swapped = Schema.Struct({ cleared: Cleared, unset: Unset }).pipe(Schema.encodeKeys({ cleared: 'unset', unset: 'cleared' }))
  expect(() => written(Swapped, { cleared: Option.none(), unset: undefined })).toThrow(notJson)
})

test('a value beside a field left undefined is encoded as it is, a Date, a BigDecimal, a Chunk and a getter too', () => {
  const note = Schema.optional(Schema.String)
  const Seen = Schema.Struct({
    note,
    since: Schema.Date.pipe(Schema.encodeTo(Schema.Finite, {
      decode: SchemaGetter.transform((millis: number) => new Date(millis)),
      encode: SchemaGetter.transform((date: Date) => date.getTime()),
    })),
    at: Schema.DateTimeUtcFromMillis,
    price: Schema.BigDecimalFromString,
    list: Schema.toCodecJson(Schema.Chunk(Schema.Int)),
    within: Schema.OptionFromNullOr(Schema.Struct({ note })),
    held: Schema.Struct({ note, count: Schema.Int }),
  })
  const value = {
    note: undefined,
    since: new Date(5),
    at: DateTime.makeUnsafe(7),
    // Each of the two holds itself.
    price: BigDecimal.fromStringUnsafe('12.5'),
    list: Chunk.make(1, 2),
    within: Option.some({ note: 'a' }),
    held: {
      note: undefined,
      get count() {
        return 1
      },
    },
  }
  const codec = Seen as unknown as Schema.Codec<unknown, Json>
  expect(encode(codec, value, 'value')).toStrictEqual({
    since: 5,
    at: 7,
    price: '12.5',
    list: [1, 2],
    within: { note: 'a' },
    held: { count: 1 },
  })
  // The value is used as given, and no field of it goes.
  expect(Object.keys(value)).toContain('note')
  // An Option is none of the objects that lose a field, so the value is refused.
  const unset = { ...value, within: Option.some({ note: undefined }) }
  expect(() => encode(codec, unset, 'value')).toThrow('the value encodes to what JSON does not hold')

  // A field that the schema lacks is left out too, and what it holds may go round.
  const round: Record<string, unknown> = { note: undefined }
  round['self'] = round
  expect(() => encode(Schema.Struct({ note }) as unknown as Schema.Codec<unknown, Json>, round, 'value')).toThrow(InvariantDefect)
})

test('what encode gives is read back from its text as it was, and every value of JSON is let through', () => {
  const any = Schema.Unknown as unknown as Schema.Codec<unknown, Json>
  /** What `encode` gives of `value`, or undefined, which it never gives, where it refuses the value. */
  const given = (value: unknown): unknown => {
    try {
      return encode(any, value, 'value')
    } catch {
      return undefined
    }
  }
  // A hole of an array is told from a value, which `toEqual` would not. `-0` is read back as `0`, which it equals.
  const same = (left: unknown, right: unknown): boolean =>
    Array.isArray(left)
      ? Array.isArray(right) && left.length === right.length && left.every((value, at) => at in right && same(value, right[at]))
      : typeof left === 'object' && left !== null
      ? typeof right === 'object' && right !== null && !Array.isArray(right) &&
        Object.keys(left).length === Object.keys(right).length &&
        Object.entries(left).every(([key, value]) => Object.hasOwn(right, key) && same(value, (right as Record<string, unknown>)[key]))
      : left === right
  fc.assert(
    fc.property(
      fc.anything({
        withNullPrototype: true,
        withSparseArray: true,
        withBoxedValues: true,
        withMap: true,
        withSet: true,
        withDate: true,
        withBigInt: true,
        withObjectString: true,
        withTypedArray: true,
        withUnicodeString: true,
        key: fc.oneof(fc.string(), fc.constantFrom('__proto__', 'toJSON', 'constructor', '')),
        values: [fc.double(), fc.constant(-0), fc.integer(), fc.string({ unit: 'binary' }), fc.boolean(), fc.constant(null), fc.constant(undefined)],
      }),
      (value) => {
        const json = given(value)
        // A field of `value` left out is the one difference between the two texts.
        return json === undefined ||
          (same(JSON.parse(JSON.stringify(json)), json) && same(JSON.parse(JSON.stringify(value)), json))
      },
    ),
    { numRuns: 5_000 },
  )
  fc.assert(fc.property(fc.jsonValue(), (value) => given(value) === value), { numRuns: 2_000 })
}, 60_000)

const schemas = {
  state: Schema.Struct({ charging: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.Literal('Charge'),
  internal: Schema.Literal('Charged'),
  operation: Schema.TaggedStruct('Charge', {}),
  rejection: Schema.Never,
  sender: Schema.Null,
  projection: Schema.Null,
}

const charge = { _tag: 'Charge' } as const

test('a projection is JSON: a schema that decodes to a DateTime is refused where the program is declared', () => {
  const json = program({ ...schemas, projection: Schema.Struct({ until: Schema.Number }) })
  // @ts-expect-error the projection is read as it is, so its type is JSON, which a `DateTime.Utc` is not
  const decoded = program({ ...schemas, projection: Schema.Struct({ until: Schema.DateTimeUtcFromMillis }) })
  expect([json, decoded]).toHaveLength(2)
})

class Priced extends Schema.Class<Priced>('Priced')({ cents: Schema.Int }) {
  get euros(): number {
    return this.cents / 100
  }
}

// `read` gives the value and the outbox its JSON, and the two are one shape.
test('a projection is of the type its schema encodes to: a number written as a text, or a class, does not compile', () => {
  const Cents = Schema.Int.pipe(Schema.brand('Cents'))
  const plain = program({
    ...schemas,
    projection: Schema.Struct({ total: Cents, note: Schema.optionalKey(Schema.String), lines: Schema.Array(Cents) }),
  })
  // @ts-expect-error `read` would give `1`, and the outbox `"1"`
  const text = program({ ...schemas, projection: Schema.Struct({ total: Schema.NumberFromString }) })
  // @ts-expect-error `read` would give the instance with its getter, and the outbox its fields alone
  const instance = program({ ...schemas, projection: Priced })
  expect([plain, text, instance]).toHaveLength(3)
})

test('every schema of a program encodes to what JSON holds, and one that encodes to a DateTime does not compile', () => {
  const Instant = Schema.DateTimeUtc
  const json = program({ ...schemas, state: Schema.Struct({ at: Schema.DateTimeUtcFromMillis }) })
  // @ts-expect-error a state is stored with each step, so it encodes to JSON
  const state = program({ ...schemas, state: Schema.Struct({ at: Instant }) })
  // @ts-expect-error flags arrive from a caller, so they encode to JSON
  const flags = program({ ...schemas, flags: Instant })
  // @ts-expect-error an inbound message arrives from a caller, so it encodes to JSON
  const inbound = program({ ...schemas, inbound: Instant })
  // @ts-expect-error an internal message is stored in the mailbox and with a timer, so it encodes to JSON
  const internal = program({ ...schemas, internal: Instant })
  // @ts-expect-error an operation is stored with the state that holds it, so it encodes to JSON
  const operation = program({ ...schemas, operation: Schema.TaggedStruct('Charge', { at: Instant }) })
  // @ts-expect-error a reason is stored with its reply, so it encodes to JSON
  const rejection = program({ ...schemas, rejection: Instant })
  // @ts-expect-error a sender is given by a boundary, as JSON a schema types
  const sender = program({ ...schemas, sender: Instant })
  expect([json, state, flags, inbound, internal, operation, rejection, sender]).toHaveLength(8)
})

test("a program's state, flags, inbound and projection schemas are required", () => {
  const { state, flags, inbound, projection, ...others } = schemas
  // @ts-expect-error a program says what its state is
  const stateless = program({ flags, inbound, projection, ...others })
  // @ts-expect-error a program says what its flags are, `Schema.Null` where it takes none
  const flagless = program({ state, inbound, projection, ...others })
  // @ts-expect-error a program says what its callers send, `Schema.Never` where they send nothing
  const inboundless = program({ state, flags, projection, ...others })
  // @ts-expect-error a program says what its callers read
  const projectionless = program({ state, flags, inbound, ...others })
  expect([stateless, flagless, inboundless, projectionless]).toHaveLength(4)
})

test('a program says what callers read, and what it does with each message, or does not compile', () => {
  const doors = program({
    state: Schema.Struct({ open: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.Literal('Close'),
    projection: Schema.Boolean,
  })
  const pieces = {
    name: 'Doors',
    init: () => ({ open: true }),
    update: () => () => ({ open: false }),
    project: ({ open }: { open: boolean }) => open,
  }
  const { project, ...unread } = pieces
  const { update, ...unmoved } = pieces
  // @ts-expect-error a program says what its callers read
  const projectless = doors(unread)
  // @ts-expect-error a program that has a message, though an inbound one alone, says what it does with it
  const updateless = doors(unmoved)
  const closing = program({
    state: Schema.Struct({ open: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.Literal('Closed'),
    projection: Schema.Boolean,
  })
  // @ts-expect-error and so does one whose own work alone sends it messages
  const unheard = closing(unmoved)
  // @ts-expect-error `project` is given the state alone, and no clock to read
  const timed = doors({ ...pieces, project: ({ open }: { open: boolean }, _at: DateTime.Utc) => open })
  expect([project, update, projectless, updateless, unheard, timed]).toHaveLength(6)
})

test('a state is an object: a program whose state is a string does not compile', () => {
  // @ts-expect-error a state is an object, as effect-tea's is
  const declaration = program({ ...schemas, state: Schema.String })
  expect(declaration).toBeFunction()
})

test('work under a key the program does not declare does not compile where the state holds that key alone', () => {
  const pieces = {
    name: 'Charges',
    keys: ['charge'],
    init: () => ({ charging: true }),
    update: () => () => ({ charging: false }),
    operations: { Charge: operation(() => Effect.succeed('Charged' as const)) },
    project: () => null,
    indexes: {},
  } as const
  const alone = program(schemas)({
    ...pieces,
    // @ts-expect-error `charg` shares no key with the declared ones
    work: ({ charging }) => (charging ? { charg: charge } : noWork),
  })
  // Beside a declared key, a misspelt one is accepted by the types: the machine is what refuses it.
  const beside = program(schemas)({
    ...pieces,
    work: ({ charging }) => (charging ? { charge, charg: charge } : noWork),
  })
  expect([alone, beside]).toHaveLength(2)
})

test('a list of keys whose names widened to string does not compile, since it would declare every key', () => {
  const pieces = {
    name: 'Charges',
    keys: ['charge'],
    init: () => ({ charging: true }),
    update: () => () => ({ charging: false }),
    operations: { Charge: operation(() => Effect.succeed('Charged' as const)) },
    project: () => null,
    work: ({ charging }: { charging: boolean }) => (charging ? { charg: charge } : noWork),
  }
  // @ts-expect-error `keys` is `string[]` without `as const`, which would let `charg` through
  const widened = program(schemas)(pieces)
  const named: string = 'charge'
  const parameterOf = program(schemas)({
    ...pieces,
    // @ts-expect-error a key with a parameter is named by a literal too
    keys: [key(named, Schema.String)],
    work: () => noWork,
  })
  const literal = program(schemas)({ ...pieces, keys: ['charge'], work: () => ({ charge }) })
  expect([widened, parameterOf, literal]).toHaveLength(3)
})

test('a runner that answers a message the program does not have does not compile', () => {
  const pieces = {
    name: 'Charges',
    keys: ['charge'],
    init: () => ({ charging: true }),
    update: () => () => ({ charging: false }),
    work: ({ charging }: { charging: boolean }) => (charging ? { charge } : noWork),
    project: () => null,
    indexes: {},
  } as const
  const answered = program(schemas)({
    ...pieces,
    // @ts-expect-error `Refunded` is no internal message of the program
    operations: { Charge: operation(() => Effect.succeed('Refunded' as const)) },
  })
  const unknown = program(schemas)({
    ...pieces,
    // @ts-expect-error the `unknown` of an at-most-once operation is checked with its runner
    operations: { Charge: operation.atMostOnce(() => Effect.succeed('Charged' as const), () => 'Lost' as const) },
  })
  expect([answered, unknown]).toHaveLength(2)
})

test('a droppable runner whose services hold `Entities` does not compile', () => {
  class Rates extends Context.Service<Rates, { readonly rate: Effect.Effect<number> }>()('test/Rates') {}
  class Notices extends Context.Service<Notices, { readonly notice: Effect.Effect<void> }>()('test/Notices') {}
  // A layer that builds its service from `Entities`, which a runner may provide to itself.
  const NoticesFromEntities = Layer.effect(
    Notices,
    Effect.map(Effect.service(Entities), () => ({ notice: Effect.void })),
  )
  const pieces = {
    name: 'Charges',
    keys: ['charge'],
    init: () => ({ charging: true }),
    update: () => () => ({ charging: false }),
    work: ({ charging }: { charging: boolean }) => (charging ? { charge } : noWork),
    project: () => null,
    indexes: {},
  } as const
  const reads = program(schemas)({
    ...pieces,
    operations: { Charge: operation.droppable(() => Effect.as(Effect.service(Rates), 'Charged' as const)) },
  })
  // The services a droppable runner needs are still inferred, and are the program's: `Rates`, not `never` or `unknown`.
  type Services = TypesOf<typeof reads>['services']
  const services: [Services] extends [Rates] ? [Rates] extends [Services] ? true : false : false = true
  const sends = program(schemas)({
    ...pieces,
    operations: {
      // @ts-expect-error a droppable operation sends to no entity
      Charge: operation.droppable(() => Effect.as(Effect.service(Entities), 'Charged' as const)),
    },
  })
  const provides = program(schemas)({
    ...pieces,
    operations: {
      Charge: operation.droppable(() =>
        // @ts-expect-error a layer built from `Entities` leaves `Entities` among the runner's services
        Effect.provide(Effect.as(Effect.service(Notices), 'Charged' as const), NoticesFromEntities)
      ),
    },
  })
  expect([reads, services, sends, provides]).toHaveLength(4)
})

test('the schemas applied first type the pieces, where one call would widen a tag to a string', () => {
  const State = Schema.Union([Schema.TaggedStruct('Open', {}), Schema.TaggedStruct('Closed', {})])
  const pieces = {
    name: 'Doors',
    keys: [],
    update: () => (state: typeof State.Type) => state,
    work: () => noWork,
    operations: {},
    project: () => null,
    indexes: {},
  } as const
  const misspelt = program({ ...schemas, state: State, operation: Schema.Never })({
    ...pieces,
    // @ts-expect-error the state is the schema's, and the tag that is none of its names itself
    init: () => ({ _tag: 'Opn' }),
  })
  // One call, as `program` would be with the schemas among the pieces: the state is inferred from `init` too, and
  // its fresh literal widens, so the misspelt tag compiles and the state is any object with a string tag.
  const oneCall = <S extends object>(pieces: Readonly<{ state: Schema.Codec<S, Json>; init: () => S }>) => pieces
  const widened = oneCall({ state: State, init: () => ({ _tag: 'Opn' }) })
  const any: ReturnType<typeof widened.init> = { _tag: 'any string' }
  expect([misspelt, any]).toHaveLength(2)
})

// A name and a key's name are stored as text of their own: no database gives a lone surrogate back as written, so that two
// names would be one, and PostgreSQL holds U+0000 in no text.
test('a program whose name or key is no text a database holds is refused, naming it', () => {
  const charges = program({
    state: Schema.Struct({}),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.Never,
    operation: Schema.Never,
    rejection: Schema.Never,
    sender: Schema.Null,
    projection: Schema.Null,
  })({
    name: 'Charges',
    keys: ['ask'],
    init: () => ({}),
    update: () => (state) => state,
    work: () => noWork,
    operations: {},
    project: () => null,
    indexes: {},
  })
  const keyed = (key: string) => ({ ...charges, keys: { [key]: null } as unknown as typeof charges.keys })
  // The JSON of a name holds at most 256 bytes of UTF-8, the quotes with it.
  for (const name of ['a\u0000', 'a\ud800', 'é'.repeat(128)]) {
    expect(() => checkProgram({ ...charges, name })).toThrow('has a name that is no text a database holds')
    expect(() => checkProgram(keyed(name))).toThrow(
      `the program 'Charges' has a key ${JSON.stringify(name)} whose name is no text a database holds`,
    )
  }
  for (const held of [charges, { ...charges, name: 'é'.repeat(127) }, keyed('é'.repeat(127))]) {
    expect(() => checkProgram(held)).not.toThrow()
  }
})

// A store writes an index's type into a statement, as it writes its name, and reads the value by the type. The types
// say an index is declared by `index`, and a cast or a call from JavaScript does not.
test('a program whose index is not declared with one of the three types is refused, naming it', () => {
  const tally = program({ state: Schema.Struct({}), flags: Schema.Null, inbound: Schema.Never, projection: Schema.Null })({
    name: 'Tally',
    init: () => ({}),
    project: () => null,
    indexes: { count: index.number(() => 1) },
  })
  const undeclared = [() => 1, null, { type: 'date', read: () => 1 }, { type: 'number' }, { type: 'toString', read: () => 1 }]
  for (const count of undeclared) {
    expect(() => checkProgram({ ...tally, indexes: { count } as unknown as typeof tally.indexes })).toThrow(
      "the program 'Tally' has an index 'count' that is not declared by index.string, index.number or index.boolean",
    )
  }
  expect(() => checkProgram(tally)).not.toThrow()
})

test('a program without work leaves out what it does not have, and each piece left out is empty', () => {
  const bare = {
    state: Schema.Struct({ open: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.Literal('Close'),
    projection: Schema.Boolean,
  }
  const pieces = {
    name: 'Doors',
    init: () => ({ open: true }),
    update: () => () => ({ open: false }),
    project: ({ open }: { open: boolean }) => open,
  }
  const doors = program(bare)(pieces)
  type Of = TypesOf<typeof doors>
  const left: [Of['internal'], Of['operation'], Of['rejection'], Of['key'], keyof Of['index']] extends
    [never, never, never, never, never] ? true : false = true
  const sender: [Of['sender']] extends [null] ? [null] extends [Of['sender']] ? true : false : false = true
  // @ts-expect-error a program that leaves `indexes` out has none for a query to order by
  const unindexed: Query<Of> = { order: { index: 'open' }, limit: 10 }
  expect([left, sender, unindexed]).toHaveLength(3)
  // The schemas left out are in the program, since the machine and the storage read them all.
  expect(doors.schemas.internal).toBe(Schema.Never)
  expect(doors.schemas.operation).toBe(Schema.Never)
  expect(doors.schemas.rejection).toBe(Schema.Never)
  expect(doors.schemas.sender).toBe(Schema.Null)
  expect([doors.keys, doors.operations, doors.indexes, doors.work({ open: true })]).toEqual([{}, {}, {}, {}])
  expect(() => checkProgram(doors)).not.toThrow()
})

test('work is left out only with no key, and operations only with no kind of operation', () => {
  const pieces = {
    name: 'Charges',
    init: () => ({ charging: true }),
    update: () => () => ({ charging: false }),
    project: () => null,
  } as const
  const runners = { Charge: operation(() => Effect.succeed('Charged' as const)) }
  // @ts-expect-error a program that declares a key says what work its states hold under it
  const workless = program(schemas)({ ...pieces, keys: ['charge'], operations: runners })
  // @ts-expect-error a program that has operations gives a runner for each kind
  const runnerless = program(schemas)({ ...pieces, keys: ['charge'], work: () => ({ charge }) })
  const whole = program(schemas)({ ...pieces, keys: ['charge'], work: () => ({ charge }), operations: runners })
  expect([workless, runnerless, whole]).toHaveLength(3)
})

test("a program's init may reject with the program's reasons, and with no other", () => {
  const schemas = {
    state: Schema.Struct({ seats: Schema.Int }),
    flags: Schema.Struct({ seats: Schema.Int }),
    inbound: Schema.Literal('Sell'),
    rejection: Schema.Literal('TooFew'),
    projection: Schema.Int,
  }
  const pieces = {
    update: () => () => ({ seats: 0 }),
    project: ({ seats }: { seats: number }) => seats,
  }
  const hall = program(schemas)({
    ...pieces,
    name: 'Hall',
    init: ({ seats }) => seats < 10 ? rejectWith('TooFew') : { seats },
  })
  // @ts-expect-error a program's init rejects with the reasons of its schema, and no other
  const misreasoned = program(schemas)({ ...pieces, name: 'Hall', init: () => rejectWith('Closed') })
  expect([misreasoned]).toHaveLength(1)
  expect(hall.init({ seats: 3 }, { at: DateTime.makeUnsafe(0), from: { _tag: 'Caller', sender: null } })).toEqual(rejectWith('TooFew'))
})

test('isRejected tells a rejection, with a reason or with none, from a state, and leaves each its type', () => {
  type State = Readonly<{ reason: string }>
  const ended = (result: State | Rejected<'Closed'>): State | Rejected<'Closed'> => {
    if (isRejected(result)) {
      const rejection: Rejected<'Closed'> = result
      return rejection
    }
    const state: State = result
    return { reason: `${state.reason}, ended` }
  }
  expect(ended(reject)).toBe(reject)
  expect(ended(rejectWith('Closed'))).toEqual(rejectWith('Closed'))
  expect(ended({ reason: 'a state' })).toEqual({ reason: 'a state, ended' })
  // The reply of `send` is told by its `_tag`, and a state may have that tag too.
  const replies: ReadonlyArray<Reply<'Closed'>> = [{ _tag: 'Rejected', reason: 'Closed' }, { _tag: 'Rejected', reason: null }]
  expect(replies.map(isRejected)).toEqual([false, false])
})

test('an Update takes the reasons it names, and a program an update that rejects with those of its schema alone', () => {
  type State = Readonly<{ open: boolean }>
  // @ts-expect-error a program with no reasons rejects by `reject` alone
  const reasoned: Update<State, 'Close', null, never> = () => () => rejectWith('Closed')
  const plain: Update<State, 'Close', null, never> = () => () => reject
  const declare = program({
    state: Schema.Struct({ open: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.Literal('Close'),
    rejection: Schema.Literal('Closed'),
    projection: Schema.Boolean,
  })
  const pieces = { name: 'Doors', init: () => ({ open: true }), project: ({ open }: { open: boolean }) => open }
  const known = declare({ ...pieces, update: () => ({ open }) => (open ? { open: false } : rejectWith('Closed')) })
  // @ts-expect-error a program's update rejects with the reasons of its schema, and no other
  const unknown = declare({ ...pieces, update: () => () => rejectWith('Locked') })
  expect([reasoned, plain, known, unknown]).toHaveLength(4)
})

// A case of `Match.valueTags` has no return type around it, so a reason typed as its argument alone would widen to
// `string`, and the program would refuse it.
test('rejectWith keeps the literal of its reason where nothing around the call types it', () => {
  const Inbound = Schema.Union([Schema.TaggedStruct('Go', {}), Schema.TaggedStruct('Stop', {})])
  const gate = program({
    state: Schema.Struct({ open: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Inbound,
    rejection: Schema.Literals(['Closed', 'Open']),
    projection: Schema.Struct({}),
  })({
    name: 'Gate',
    init: () => ({ open: false }),
    update: (message) => (state) =>
      Match.valueTags(message, {
        Go: () => state.open ? rejectWith('Open') : rejectWith('Closed'),
        Stop: () => rejectWith('Closed'),
      }),
    project: () => ({}),
  })
  const closed: RejectedWith<'Closed'> = rejectWith('Closed')
  // @ts-expect-error the reason keeps its literal, which is no other
  const other: RejectedWith<'Open'> = rejectWith('Closed')
  expect([closed, other]).toHaveLength(2)
  const meta = { at: DateTime.makeUnsafe(0), from: { _tag: 'Self' } } as const
  expect(gate.update({ _tag: 'Stop' }, meta)({ open: false })).toEqual(rejectWith('Closed'))
})

test('a reference is the name of its program, which the compiler checks, and types send and create as the program does', async () => {
  const hall = program({
    state: Schema.Struct({ seats: Schema.Int }),
    flags: Schema.Struct({ seats: Schema.Int }),
    inbound: Schema.Literal('Sell'),
    rejection: Schema.Literal('TooFew'),
    projection: Schema.Int,
  })({
    name: 'Hall',
    init: ({ seats }) => ({ seats }),
    update: () => (state) => state,
    project: ({ seats }) => seats,
  })
  const Hall = reference<typeof hall>('Hall')
  // @ts-expect-error a reference names the program by its name, and `Hal` is not the name of `hall`
  const misnamed = reference<typeof hall>('Hal')
  // A program typed by hand has a name typed `string`, against which no name could be checked.
  const byHand: Program<TypesOf<typeof hall>> = hall
  // @ts-expect-error a program whose name is any string has no reference, and is passed to `send` itself
  const unchecked = reference<typeof byHand>('Hall')
  // What a sender gives reaches the runtime as the name alone.
  const received: Array<readonly [string, boolean]> = []
  const entities = Entities.of({
    send: (receiver) =>
      Effect.sync(() => received.push([receiver.name, isProgram(receiver)])).pipe(
        Effect.as({ _tag: 'Rejected', reason: 'TooFew' } as const),
      ),
    create: (receiver, _id, _name, ..._flags) =>
      Effect.sync(() => received.push([receiver.name, isProgram(receiver)])).pipe(Effect.as({ _tag: 'Created' } as const)),
  })
  const sending = Effect.gen(function*() {
    const reply = yield* send(Hall, 'hall-1', 'Sell', 'sell')
    // The reasons are the program's, as `send(hall, …)` gives them.
    const reason: 'TooFew' | null = reply._tag === 'Rejected' ? reply.reason : null
    const created = yield* create(Hall, 'hall-2', 'hall', { seats: 3 })
    // @ts-expect-error the message is one of the program's inbound messages
    yield* send(Hall, 'hall-1', 'Buy', 'buy')
    // @ts-expect-error the flags are the program's
    yield* create(Hall, 'hall-3', 'hall', { rows: 3 })
    yield* send(hall, 'hall-1', 'Sell', 'again')
    return [reason, created._tag] as const
  })
  expect(await Effect.runPromise(Effect.provideService(sending, Entities, entities))).toEqual(['TooFew', 'Created'])
  expect(received).toEqual([['Hall', false], ['Hall', false], ['Hall', false], ['Hall', false], ['Hall', true]])
  expect([misnamed, unchecked]).toHaveLength(2)
})

// Each program has one runner. The return type of `serve` is written, and no other annotation stands in either program.
test('two programs whose operations send to each other are declared, once the runners of one have their return type written', () => {
  const Ball = Schema.TaggedStruct('Ball', { count: Schema.Int })
  const Hit = Schema.TaggedStruct('Hit', { count: Schema.Int })
  const Sent = Schema.TaggedStruct('Sent', {})
  const Left = reference<typeof left>('Left')
  const Right = reference<typeof right>('Right')
  const serve = Effect.fn('Serve')(function*(
    { count }: typeof Hit.Type,
  ): Effect.fn.Return<typeof Sent.Type, never, Entities> {
    yield* send(Right, 'r', { _tag: 'Ball', count, spin: 1 }, 'ball')
    // @ts-expect-error a message to a program that sends back is checked as any other is
    yield* send(Right, 'r', { _tag: 'Ball', count }, 'no spin')
    return { _tag: 'Sent' }
  })
  const answer = Effect.fn('Answer')(function*({ count }: typeof Hit.Type) {
    yield* send(Left, 'l', { _tag: 'Ball', count }, 'ball')
    return { _tag: 'Sent' } as const
  })
  const State = Schema.Struct({ count: Schema.NullOr(Schema.Int) })
  const left = program({ state: State, flags: Schema.Null, inbound: Ball, internal: Sent, operation: Hit, projection: State })({
    name: 'Left',
    keys: ['hit'],
    init: () => ({ count: 0 }),
    update: (message) => () => ({ count: message._tag === 'Ball' ? message.count + 1 : null }),
    work: ({ count }) => (count === null ? noWork : { hit: { _tag: 'Hit', count } as const }),
    operations: { Hit: operation(serve) },
    project: (state) => state,
  })
  const right = program({
    state: State,
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Ball', { count: Schema.Int, spin: Schema.Int }),
    internal: Sent,
    operation: Hit,
    projection: State,
  })({
    name: 'Right',
    keys: ['hit'],
    init: () => ({ count: null }),
    update: (message) => () => ({ count: message._tag === 'Ball' ? message.count + message.spin : null }),
    work: ({ count }) => (count === null ? noWork : { hit: { _tag: 'Hit', count } as const }),
    operations: { Hit: operation(answer) },
    project: (state) => state,
  })
  expect([left.name, right.name]).toEqual(['Left', 'Right'])
})

test('TypesOf gives the types of a program, and of a reference to it, and never of anything else', () => {
  const hall = program({
    state: Schema.Struct({ seats: Schema.Int }),
    flags: Schema.Struct({ seats: Schema.Int }),
    inbound: Schema.Literal('Sell'),
    rejection: Schema.Literal('TooFew'),
    projection: Schema.Int,
  })({
    name: 'Hall',
    init: ({ seats }) => ({ seats }),
    update: () => (state) => state,
    project: ({ seats }) => seats,
  })
  const Hall = reference<typeof hall>('Hall')
  type Of = TypesOf<typeof hall>
  type Referred = TypesOf<typeof Hall>
  const same: [Of] extends [Referred] ? [Referred] extends [Of] ? true : false : false = true
  const inbound: Of['inbound'] = 'Sell'
  // @ts-expect-error `Buy` is not an inbound message of `hall`
  const unknown: Referred['inbound'] = 'Buy'
  const reason: Referred['rejection'] = 'TooFew'
  // A receiver of either kind gives the same types, so a function over `Receiver<T>` reads them too.
  const either: [TypesOf<typeof hall | typeof Hall>] extends [Of] ? true : false = true
  const none: [TypesOf<{ name: 'Hall' }>] extends [never] ? true : false = true
  expect([same, inbound, unknown, reason, either, none]).toHaveLength(6)
})

// Nothing stores an inbound message the library reads back, the flags of a creation or a sender, so a migration reads
// none of them.
test('a migration reads what is stored, so a kind of an inbound message, of flags or of a sender does not compile', () => {
  const migrations: ReadonlyArray<Migration> = [
    { state: (json) => json, internal: (json) => json, operation: (json) => json },
    { rejection: (json) => json, projection: (json) => json },
    // @ts-expect-error nothing stores an inbound message that a migration would read
    { inbound: (json: Json) => json },
    // @ts-expect-error nothing stores the flags of a creation
    { flags: (json: Json) => json },
    // @ts-expect-error nothing stores a sender
    { sender: (json: Json) => json },
  ]
  expect(migrations).toHaveLength(5)
})

// The sender is given with a call and stored nowhere, so its schema only types what `update` reads of it.
test("a program's sender types meta.from of a caller's message", () => {
  const seen: Array<unknown> = []
  const desk = program({
    state: Schema.Struct({ rings: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.Literal('Ring'),
    sender: Schema.TaggedStruct('Clerk', { id: Schema.String }),
    projection: Schema.Int,
  })({
    name: 'Desk',
    init: () => ({ rings: 0 }),
    update: (_message, { from }) => (state) => {
      if (from._tag === 'Caller') {
        seen.push(from.sender.id)
        // @ts-expect-error a clerk is named by its id alone
        seen.push(from.sender.name)
      }
      return { rings: state.rings + 1 }
    },
    project: ({ rings }) => rings,
  })
  const at = DateTime.makeUnsafe('2026-10-30T10:00:00Z')
  desk.update('Ring', { at, from: { _tag: 'Caller', sender: { _tag: 'Clerk', id: 'ann' } } })({ rings: 0 })
  expect(seen).toEqual(['ann', undefined])
})

test('a timer needs no type parameter: its message keeps its tag, and work checks it', () => {
  const Doors = Schema.Union([
    Schema.TaggedStruct('Open', { closesAt: Schema.DateTimeUtcFromMillis }),
    Schema.TaggedStruct('Closed', {}),
  ])
  const doors = program({
    ...schemas,
    state: Doors,
    internal: Schema.TaggedStruct('Closing', { doors: Schema.Array(Schema.String) }),
    operation: Schema.Never,
  })
  const pieces = {
    name: 'Doors',
    keys: ['closing'],
    init: () => ({ _tag: 'Closed' }) as const,
    update: () => () => ({ _tag: 'Closed' }) as const,
    project: () => null,
  } as const
  // A branch of `Match.valueTags` gives the call no type, so a tag that widened would be any string.
  const typed = doors({
    ...pieces,
    work: (state) =>
      Match.valueTags(state, {
        Open: ({ closesAt }) => ({ closing: timer(closesAt, { _tag: 'Closing', doors: ['front'] }) }),
        Closed: () => noWork,
      }),
  })
  const misspelt = doors({
    ...pieces,
    work: (state) =>
      // @ts-expect-error `Closin` is no internal message of the program
      Match.valueTags(state, {
        Open: ({ closesAt }) => ({ closing: timer(closesAt, { _tag: 'Closin', doors: ['front'] }) }),
        Closed: () => noWork,
      }),
  })
  const at = DateTime.makeUnsafe(0)
  expect(typed.work({ _tag: 'Open', closesAt: at })).toEqual({
    closing: timer(at, { _tag: 'Closing', doors: ['front'] }),
  })
  expect(misspelt).toBeDefined()
  // `const` makes an array a readonly tuple, which a mutable array of `Schema.mutable` does not take: such a program
  // gives the type parameter.
  type Mutable = { readonly _tag: 'Closing'; doors: Array<string> }
  const opened = { ...pieces, work: () => ({ closing: timer<Mutable>(at, { _tag: 'Closing', doors: ['front'] }) }) }
  const mutable = program({
    ...schemas,
    state: Doors,
    internal: Schema.TaggedStruct('Closing', { doors: Schema.mutable(Schema.Array(Schema.String)) }),
    operation: Schema.Never,
  })
  const given = mutable(opened)
  const inferred = mutable({
    ...pieces,
    // @ts-expect-error the inferred `readonly ['front']` is not the schema's mutable `Array<string>`
    work: () => ({ closing: timer(at, { _tag: 'Closing', doors: ['front'] }) }),
  })
  expect([given, inferred]).toHaveLength(2)
})

test('a rehearsal and a query name only the keys and the indexes the program declares', () => {
  const pieces = {
    name: 'Charges',
    keys: ['charge'],
    init: () => ({ charging: true }),
    update: () => () => ({ charging: false }),
    work: ({ charging }: { charging: boolean }) => (charging ? { charge } : noWork),
    operations: { Charge: operation(() => Effect.succeed('Charged' as const)) },
    project: () => null,
  } as const
  const charges = program(schemas)({ ...pieces, indexes: { charging: index.boolean(() => true) } })
  type Of = TypesOf<typeof charges>
  const pending = (rehearsal: Rehearsal<Of>) => [
    rehearsal.pending('charge'),
    // @ts-expect-error `charg` is no key the program declares
    rehearsal.pending('charg'),
  ]
  const found: Query<Of> = {
    where: [{ index: 'charging', is: '=', value: true }],
    order: { index: 'charging' },
    limit: 10,
  }
  // @ts-expect-error `charged` is no index the program declares
  const misnamed: Query<Of> = { order: { index: 'charged' }, limit: 10 }
  // @ts-expect-error a query compares an index with a value of the index's type
  const mistyped: Query<Of> = { where: [{ index: 'charging', is: '=', value: 1 }], limit: 10 }
  const unstored = program(schemas)({
    ...pieces,
    // @ts-expect-error an index of booleans reads a boolean or null
    indexes: { charging: index.boolean(() => 'true') },
  })
  const undeclared = program(schemas)({
    ...pieces,
    // @ts-expect-error an index is declared with its type
    indexes: { charging: () => true },
  })
  // @ts-expect-error an index holds one value for each entity, and no list
  const listed = index.string(() => ['a', 'b'])
  expect([pending, found, misnamed, mistyped, unstored, undeclared, listed]).toHaveLength(7)
})

// A key with a parameter: `work` returns a list of pairs under it and one piece under a key without, the
// parameter is the schema's type, and `pending` takes it for such a key alone.
test('the work under a key with a parameter is a list of pairs typed by its schema, and pending takes the parameter', () => {
  const pieces = {
    name: 'Lines',
    keys: ['fee', key('charge', Schema.String)],
    init: () => ({ lines: ['a'] }),
    update: () => () => ({ lines: [] }),
    operations: { Charge: operation(() => Effect.succeed('Charged' as const)) },
    project: () => null,
    indexes: {},
  } as const
  const declare = program({ ...schemas, state: Schema.Struct({ lines: Schema.Array(Schema.String) }) })
  const lines = declare({
    ...pieces,
    work: ({ lines }) => ({ fee: charge, charge: lines.map((line) => [line, charge] as const) }),
  })
  const piece = declare({
    ...pieces,
    // @ts-expect-error one piece under a key that takes a parameter
    work: () => ({ charge }),
  })
  const list = declare({
    ...pieces,
    // @ts-expect-error a list under a key that takes no parameter
    work: () => ({ fee: [['a', charge]] }),
  })
  const mistyped = declare({
    ...pieces,
    // @ts-expect-error a parameter of the key's schema, a string, not a number. A pair is typed where the state is read
    work: (_) => ({ charge: [[7, charge]] }),
  })
  const typed = declare({ ...pieces, work: (_) => ({ charge: [['a', charge]] }) })
  const undeclared = declare({
    ...pieces,
    // @ts-expect-error a parameter's schema encodes to what JSON holds, as every schema of a program does
    keys: ['fee', key('charge', Schema.DateTimeUtc)],
    work: () => noWork,
  })
  type Of = TypesOf<typeof lines>
  const pending = (rehearsal: Rehearsal<Of>) => [
    rehearsal.pending('charge', 'a'),
    rehearsal.pending('fee'),
    // @ts-expect-error a key with a parameter is found with it
    rehearsal.pending('charge'),
    // @ts-expect-error a key without a parameter is found by its name alone
    rehearsal.pending('fee', 'a'),
    // @ts-expect-error the parameter is the schema's type
    rehearsal.pending('charge', 7),
  ]
  expect([lines, piece, list, mistyped, typed, undeclared, pending]).toHaveLength(7)
})

// A list may hold a name twice, which the record a program holds cannot.
test('a name listed twice among the keys is refused where it is declared, with or without a parameter', () => {
  const declare = (keys: ReadonlyArray<string | ReturnType<typeof key<string, string>>>) => () =>
    program(schemas)({
      name: 'Charges',
      // A list of names typed `string` does not compile, and the check under test is at runtime.
      keys: keys as unknown as readonly [],
      init: () => ({ charging: true }),
      update: () => () => ({ charging: false }),
      work: () => noWork,
      operations: { Charge: operation(() => Effect.succeed('Charged' as const)) },
      project: () => null,
    })
  expect(declare(['charge', 'charge'])).toThrow("a declaration lists the key 'charge' twice")
  expect(declare(['charge', key('charge', Schema.String)])).toThrow("a declaration lists the key 'charge' twice")
  expect(declare(['charge', key('fee', Schema.String)])).not.toThrow()
  expect(declare(['charge', key('fee', Schema.String)])().keys as unknown).toEqual({ charge: null, fee: Schema.String })
  // An assignment to `__proto__` would set the record's prototype, and leave the key undeclared.
  expect(Object.keys(declare(['__proto__'])().keys)).toEqual(['__proto__'])
  expect(declare(['__proto__', '__proto__'])).toThrow("a declaration lists the key '__proto__' twice")
})

test('an answer and a creation have schemas for a program\'s reasons, and a bare rejection crosses as null', () => {
  const Reason = Schema.TaggedStruct('Late', { by: Schema.Number })
  const answer = Answer(Reason)
  const answers: ReadonlyArray<Answer<typeof Reason.Type>> = [
    { _tag: 'Accepted' },
    { _tag: 'Rejected', reason: { _tag: 'Late', by: 3 } },
    { _tag: 'Rejected', reason: null },
    { _tag: 'NotFound' },
    { _tag: 'Suspended' },
  ]
  for (const each of answers) {
    expect(Schema.decodeUnknownSync(answer)(Schema.encodeSync(answer)(each))).toEqual(each)
  }
  const creations: ReadonlyArray<Creation<typeof Reason.Type>> = [
    { _tag: 'Created' },
    { _tag: 'AlreadyExists' },
    { _tag: 'Rejected', reason: { _tag: 'Late', by: 3 } },
    { _tag: 'Rejected', reason: null },
  ]
  for (const each of creations) {
    expect(Schema.decodeUnknownSync(Creation(Reason))(each)).toEqual(each)
  }
  // Without a schema of reasons, a reason is null alone.
  expect(() => Schema.decodeUnknownSync(Answer())({ _tag: 'Rejected', reason: 'late' })).toThrow()
  expect(Schema.decodeUnknownSync(Answer())({ _tag: 'Rejected', reason: null })).toEqual({
    _tag: 'Rejected',
    reason: null,
  })
  expect(() => Schema.decodeUnknownSync(Creation())({ _tag: 'Rejected', reason: 'late' })).toThrow()
  expect(Schema.decodeUnknownSync(Creation())({ _tag: 'Rejected', reason: null })).toEqual({
    _tag: 'Rejected',
    reason: null,
  })
  expect(() => Schema.decodeUnknownSync(Creation())({ _tag: 'Suspended' })).toThrow()
})

// A reply holds null for a rejection with no reason, so a reason that is null on the wire would be none on a retry.
test('a schema of reasons that may encode to null does not compile, and one with a null inside does', () => {
  const Optional = Schema.OptionFromNullOr(Schema.String)
  const inside = program({ ...schemas, rejection: Schema.Struct({ why: Optional }) })
  // @ts-expect-error a reason that is none encodes to null
  const optional = program({ ...schemas, rejection: Optional })
  // @ts-expect-error a reason that is null encodes to null
  const nullable = program({ ...schemas, rejection: Schema.NullOr(Schema.String) })
  // @ts-expect-error the encoded side is any JSON, null too
  const any = program({ ...schemas, rejection: Schema.Json })
  // @ts-expect-error a boundary's schema of an answer takes the program's schema of reasons
  const answer = Answer(Optional)
  // @ts-expect-error a boundary's schema of a creation takes the program's schema of reasons
  const creation = Creation(Optional)
  expect([inside, optional, nullable, any, answer, creation]).toHaveLength(6)
})

test('work under a key does not compile where the program declares no key', () => {
  const Due = Schema.TaggedStruct('Due', {})
  const declare = program({
    state: Schema.Struct({ n: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Due,
    projection: Schema.Null,
  })
  const pieces = {
    name: 'Keyless',
    init: () => ({ n: 0 }),
    update: () => (state: { readonly n: number }) => state,
    project: () => null,
  } as const
  const idle = declare({ ...pieces, work: () => noWork })
  const forgotten = declare({
    ...pieces,
    // @ts-expect-error the program declares no key
    work: () => ({ due: timer(DateTime.makeUnsafe(0), { _tag: 'Due' }) }),
  })
  expect([idle, forgotten]).toHaveLength(2)
})

test('a misspelt piece or schema does not compile', () => {
  const schemas = {
    state: Schema.Struct({ n: Schema.Int }),
    flags: Schema.Null,
    inbound: Schema.Never,
    projection: Schema.Null,
  }
  const pieces = { name: 'Typos', init: () => ({ n: 0 }), project: () => null } as const
  const declare = program(schemas)
  // @ts-expect-error the piece is `migrations`, and a program without it is of version 1
  const migration = declare({ ...pieces, migration: [{}] })
  // @ts-expect-error the piece is `indexes`
  const index = declare({ ...pieces, index: {} })
  // @ts-expect-error the schema is `rejection`
  const rejections = program({ ...schemas, rejections: Schema.String })
  expect([migration, index, rejections]).toHaveLength(3)
})

test('a program made by a function of a schema types what its callers send', () => {
  const box = <P extends Json>(payload: Schema.Codec<P, Json>) =>
    program({
      state: Schema.Struct({ held: Schema.Array(payload) }),
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Put', { payload }),
      projection: Schema.Int,
    })({
      name: 'Box',
      init: () => ({ held: [] }),
      update: (message) => (state) => ({ held: [...state.held, message.payload] }),
      project: ({ held }) => held.length,
    })
  const texts = box(Schema.String)
  const calls = (handle: Handle<TypesOf<typeof texts>>) => [
    handle.send('b', { _tag: 'Put', payload: 'a' }, { requestId: 'r' }),
    // @ts-expect-error the payload is the schema's, a string
    handle.send('b', { _tag: 'Put', payload: 1 }, { requestId: 'r' }),
  ]
  expect([texts, calls]).toHaveLength(2)
})

test('an id and a request id decode only what a handle takes from a caller', () => {
  const isId = Schema.is(Id)
  const isRequestId = Schema.is(RequestId)
  const unheld = ['a\u0000b', '\uD800', 'x'.repeat(255)]
  for (const text of unheld) {
    expect(isId(text)).toBe(false)
    expect(isRequestId(text)).toBe(false)
  }
  // Nothing pages by a request id, so it may be empty, and an id may not.
  expect(isId('')).toBe(false)
  expect(isRequestId('')).toBe(true)
  expect(isId('seat-12')).toBe(true)
  expect(isRequestId('screen-1/0')).toBe(true)
})

test("an update with no return type widens a case's tag to a string, and does not compile", () => {
  const State = Schema.Union([Schema.TaggedStruct('Open', {}), Schema.TaggedStruct('Closed', {})])
  type State = typeof State.Type
  const declare = program({
    state: State,
    flags: Schema.Null,
    inbound: Schema.Union([Schema.TaggedStruct('OpenRequested', {}), Schema.TaggedStruct('CloseRequested', {})]),
    projection: Schema.Null,
  })
  const pieces = { name: 'Doors', init: (): State => ({ _tag: 'Closed' }), project: () => null } as const
  const typed = declare({
    ...pieces,
    update: (message) => (state) =>
      Match.value(message).pipe(
        Match.withReturnType<State | Rejected>(),
        Match.tagsExhaustive({
          OpenRequested: () => state._tag === 'Open' ? reject : { _tag: 'Open' },
          CloseRequested: () => state._tag === 'Closed' ? reject : { _tag: 'Closed' },
        }),
      ),
  })
  const untyped = declare({
    ...pieces,
    update: (message) => (state) =>
      // @ts-expect-error each case's `{ _tag: 'Open' }` widens to a string tag, which no state has
      Match.value(message).pipe(
        Match.tagsExhaustive({
          OpenRequested: () => state._tag === 'Open' ? reject : { _tag: 'Open' },
          CloseRequested: () => state._tag === 'Closed' ? reject : { _tag: 'Closed' },
        }),
      ),
  })
  expect([typed, untyped]).toHaveLength(2)
})

test("a runner is given its entity's id and never the state, and no other piece is given the id", () => {
  const pieces = {
    name: 'Charges',
    keys: ['charge'],
    init: () => ({ charging: true }),
    update: () => () => ({ charging: false }),
    work: ({ charging }: { charging: boolean }) => (charging ? { charge } : noWork),
    operations: { Charge: operation(() => Effect.succeed('Charged' as const)) },
    project: () => null,
  } as const
  const whole = program(schemas)(pieces)
  const idempotent = program(schemas)({
    ...pieces,
    operations: {
      // @ts-expect-error an idempotent runner is given the operation and its meta alone
      Charge: operation((_charge, _meta, _state: { charging: boolean }) => Effect.succeed('Charged' as const)),
    },
  })
  const atLeastOnce = program(schemas)({
    ...pieces,
    operations: {
      // @ts-expect-error a runner of any other delivery is given the operation and its meta alone
      Charge: operation.atLeastOnce((_charge, _meta, _state: { charging: boolean }) => Effect.succeed('Charged' as const)),
    },
  })
  const byId = program(schemas)({
    ...pieces,
    operations: { Charge: operation.atLeastOnce((_charge, { id }) => Effect.as(Effect.log(id), 'Charged' as const)) },
  })
  const keyed = program(schemas)({
    ...pieces,
    operations: {
      // @ts-expect-error a runner run again under no idempotency key is given none
      Charge: operation.atLeastOnce((_charge, { idempotencyKey }) => Effect.as(Effect.log(idempotencyKey), 'Charged' as const)),
    },
  })
  const unknownById = program(schemas)({
    ...pieces,
    operations: {
      // @ts-expect-error `unknown` is given the operation alone
      Charge: operation.atMostOnce(() => Effect.succeed('Charged' as const), (_charge, _meta: RunnerMeta) => 'Charged' as const),
    },
  })
  const initById = program(schemas)({
    ...pieces,
    // @ts-expect-error `init` is given the flags and its meta alone
    init: (_flags, _meta, _id: string) => ({ charging: true }),
  })
  const updateById = program(schemas)({
    ...pieces,
    // @ts-expect-error `update` is given the message and its meta alone
    update: (_message, _meta, _id: string) => () => ({ charging: false }),
  })
  const metaById = program(schemas)({
    ...pieces,
    // @ts-expect-error the meta says when and from whom, and holds no id of the entity
    update: (_message, meta) => () => ({ charging: meta.id === 'charge-1' }),
  })
  const workById = program(schemas)({
    ...pieces,
    // @ts-expect-error `work` is given the state alone
    work: ({ charging }: { charging: boolean }, _id: string) => (charging ? { charge } : noWork),
  })
  const projectById = program(schemas)({
    ...pieces,
    // @ts-expect-error `project` is given the state alone, and `read` and a query give the id beside the projection
    project: (_state: { charging: boolean }, _id: string) => null,
  })
  // @ts-expect-error an index is given the projection alone
  const indexById = index.string((_projection: null, id: string) => id)
  expect([
    whole, idempotent, atLeastOnce, byId, keyed, unknownById, initById, updateById, metaById, workById, projectById, indexById,
  ]).toHaveLength(12)
})

test('update gives a state or a rejection, and never sends', () => {
  const pieces = {
    name: 'Charges',
    init: () => ({ charging: true }),
    project: () => null,
  } as const
  const charges = program({ ...schemas, internal: Schema.Never, operation: Schema.Never })({
    ...pieces,
    update: () => () => ({ charging: false }),
  })
  const sending = program({ ...schemas, internal: Schema.Never, operation: Schema.Never })({
    ...pieces,
    // @ts-expect-error a send is an effect, which only a runner runs, so a step never waits on another entity
    update: () => () => send(charges, 'charge-2', 'Charge', 'charge'),
  })
  expect([charges, sending]).toHaveLength(2)
})

// Nothing here runs: each call is typed against a handle, a runtime or a check that the test never makes.
test('a call passes what the program declares: flags and a sender that are not null, a keep to send, and a limit', () => {
  class Rates extends Context.Service<Rates, { readonly rate: Effect.Effect<number> }>()('test/Rates') {}
  const hall = program({
    state: Schema.Struct({ seats: Schema.Int }),
    flags: Schema.Struct({ seats: Schema.Int }),
    inbound: Schema.Literal('Sell'),
    internal: Schema.Literal('Rated'),
    operation: Schema.TaggedStruct('Rate', {}),
    sender: Schema.TaggedStruct('Clerk', { id: Schema.String }),
    projection: Schema.Int,
  })({
    name: 'Hall',
    keys: ['rate'],
    init: ({ seats }) => ({ seats }),
    update: () => (state) => state,
    work: () => ({ rate: { _tag: 'Rate' } }) as const,
    operations: { Rate: operation(() => Effect.as(Effect.service(Rates), 'Rated' as const)) },
    project: ({ seats }) => seats,
  })
  const charges = program(schemas)({
    name: 'Charges',
    keys: ['charge'],
    init: () => ({ charging: true }),
    update: () => () => ({ charging: false }),
    work: ({ charging }) => (charging ? { charge } : noWork),
    operations: { Charge: operation(() => Effect.as(send(hall, 'hall-1', 'Sell', 'sell'), 'Charged' as const)) },
    project: () => null,
  })
  const clerk = { _tag: 'Clerk', id: 'ann' } as const
  const calls = (handle: Handle<TypesOf<typeof hall>>) => [
    handle.create('hall-1', { requestId: 'r-1', flags: { seats: 3 }, sender: clerk }),
    // @ts-expect-error the program's flags are not null, so a creation passes them
    handle.create('hall-1', { requestId: 'r-1', sender: clerk }),
    // @ts-expect-error the program's sender is not null, so a creation passes one
    handle.create('hall-1', { requestId: 'r-1', flags: { seats: 3 } }),
    handle.send('hall-1', 'Sell', { requestId: 'r-2', sender: clerk }),
    // @ts-expect-error the program's sender is not null, so a send passes one
    handle.send('hall-1', 'Sell', { requestId: 'r-2' }),
    handle.readAfter('hall-1', 0),
    // @ts-expect-error a reading takes no sender: the boundary decides who reads
    handle.read('hall-1', { sender: clerk }),
    handle.query({ limit: 10 }),
    // @ts-expect-error a query is a page, and says how many rows at most
    handle.query({}),
  ]
  // A program whose flags and sender are null takes neither.
  const bare = (handle: Handle<TypesOf<typeof charges>>) => [
    handle.create('charge-1', { requestId: 'r-1' }),
    handle.send('charge-1', 'Charge', { requestId: 'r-2' }),
    // @ts-expect-error the program's sender is null, so a creation passes none
    handle.create('charge-1', { requestId: 'r-1', sender: clerk }),
    // @ts-expect-error the program's sender is null, so a send passes none
    handle.send('charge-1', 'Charge', { requestId: 'r-2', sender: clerk }),
  ]
  const fromAnOperation = [
    create(hall, 'hall-2', 'hall', { seats: 3 }),
    // @ts-expect-error an operation's creation passes the flags too, where they are not null
    create(hall, 'hall-2', 'hall'),
    create(charges, 'charge-2', 'charge'),
  ]
  const checks = (run: typeof check) => [
    run(hall, { limit: 0 }),
    // @ts-expect-error a check says how many failures it gives at most
    run(hall, {}),
  ]
  const at = DateTime.makeUnsafe(0)
  const rehearsals = (run: typeof rehearse, world: World) => [
    run(hall, { flags: { seats: 3 }, sender: clerk, at }, () => Effect.void),
    // @ts-expect-error the program's sender is not null, so a rehearsal's creation has one
    run(hall, { flags: { seats: 3 }, at }, () => Effect.void),
    run(charges, { at }, () => Effect.void),
    world.create(hall, 'hall-1', { flags: { seats: 3 }, sender: clerk }),
    // @ts-expect-error the program's sender is not null, so a creation in a world passes one
    world.create(hall, 'hall-1', { flags: { seats: 3 } }),
    // @ts-expect-error nor is the request left out
    world.create(hall, 'hall-1'),
    world.create(charges, 'charge-1'),
    world.createFrom(hall, 'hall-1', { name: 'Charges', id: 'charge-1' }, { seats: 3 }),
    // @ts-expect-error the program's flags are not null, so a creation from an entity passes them
    world.createFrom(hall, 'hall-1', { name: 'Charges', id: 'charge-1' }),
    world.createFrom(charges, 'charge-1', { name: 'Hall', id: 'hall-1' }),
  ]
  // A deploy needs the services of the program's runners, and not `Entities`, which the runtime gives each run.
  const deploys = (runtime: Runtime) => {
    const rated = runtime.deploy(hall, { keep: 'forever' })
    const provided: Effect.Effect<unknown> = Effect.provideService(rated, Rates, { rate: Effect.succeed(1) })
    // @ts-expect-error a deploy says how long the replies are kept
    const unkept = runtime.deploy(charges, {})
    // @ts-expect-error the runner of `Rate` needs `Rates`, which nothing provides
    const unprovided: Effect.Effect<unknown> = rated
    const sending: Effect.Effect<unknown> = runtime.deploy(charges, { keep: 'forever' })
    return [provided, unkept, unprovided, sending]
  }
  expect([calls, bare, fromAnOperation, checks, rehearsals, deploys]).toHaveLength(6)
})

test("a handle has no call that drops a message, so a suspended entity's message waits for a fix", () => {
  const doors = program({ ...schemas, internal: Schema.Never, operation: Schema.Never })({
    name: 'Doors',
    init: () => ({ charging: true }),
    update: () => () => ({ charging: false }),
    project: () => null,
  })
  type Calls = keyof Handle<TypesOf<typeof doors>>
  const only: [Calls] extends
    ['create' | 'send' | 'read' | 'readAfter' | 'query' | 'reindex' | 'sweep' | 'suspended' | 'inspect' | 'resume'] ? true : false =
      true
  const resumes = (handle: Handle<TypesOf<typeof doors>>) => [
    handle.resume('door-1'),
    // @ts-expect-error a resumption takes the id alone, and steps the message the entity died on
    handle.resume('door-1', { drop: true }),
  ]
  expect([only, resumes]).toHaveLength(2)
})
