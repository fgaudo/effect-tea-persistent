/**
 * The design's guarantees, checked on the pure machine under random sequences of events, crashes included: what
 * a caller is answered, what `update` is given, what runs, and what survives a crash or a defect.
 */
import { describe, expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Equal from 'effect/Equal'
import * as Schema from 'effect/Schema'
import * as SchemaTransformation from 'effect/SchemaTransformation'
import fc from 'fast-check'
import * as Machine from './machine.ts'
import {
  defect,
  type IdempotencyKey,
  idempotencyKey,
  type Index,
  index,
  InvariantDefect,
  isText,
  isTimer,
  type Json,
  keyedBytes,
  noWork,
  operation,
  type Origin,
  type Program,
  program as declare,
  reject,
  type Request,
  rejectWith,
  runnerOf,
  timer,
  type Types,
  type TypesOf,
  key as keyWithParameter,
} from './program.ts'
import { freezing, frozen } from './testing.ts'

// A program whose work is chosen by its callers: `a` is idempotent, `b` at most once, `c` at least once, `t` a
// timer, whose time moves with each message applied. `Break` is a bug, and dropping or changing an operation under
// way (`Retune` changes `a`) is a defect the machine finds.
const keys = ['a', 'b', 'c', 't'] as const
type Key = (typeof keys)[number]

type State = Readonly<{ want: ReadonlyArray<Key>; applied: ReadonlyArray<string>; tune: number }>

type Inbound =
  | Readonly<{ _tag: 'Want'; key: Key; on: boolean; nonce: string }>
  | Readonly<{ _tag: 'Refuse'; nonce: string }>
  | Readonly<{ _tag: 'Break'; nonce: string }>
  | Readonly<{ _tag: 'Retune'; nonce: string }>

type Internal =
  /** `Again` keeps the key, so new work starts; `Break` is a bug. */
  | Readonly<{ _tag: 'Done'; key: Key; then: 'End' | 'Again' | 'Break' }>
  | Readonly<{ _tag: 'Unknown'; key: Key }>
  | Readonly<{ _tag: 'Rang'; key: Key }>

type T = {
  state: State
  flags: null
  inbound: Inbound
  internal: Internal
  operation: Readonly<{ _tag: 'A'; tune: number }> | Readonly<{ _tag: 'B' | 'C'; key: Key }>
  key: Key
  parameter: {}
  rejection: 'Refused'
  sender: 'ann' | 'bob'
  projection: number
  index: {}
  services: never
}

const notHeld = 'an internal message for a key the state does not hold'

const epoch = DateTime.makeUnsafe(0)
/** The meta of a creation, at `epoch`, by a caller whose sender is `null`. */
const began = { at: epoch, from: { _tag: 'Caller', sender: null } } as const

const done = (key: Key): Internal => ({ _tag: 'Done', key, then: 'End' })

const Key = Schema.Literals(keys)

// The machine encodes what it would store, to check that a runtime can write it.
const schemas: Program<T>['schemas'] = {
  state: Schema.Struct({ want: Schema.Array(Key), applied: Schema.Array(Schema.String), tune: Schema.Number }),
  flags: Schema.Null,
  inbound: Schema.Union([
    Schema.TaggedStruct('Want', { key: Key, on: Schema.Boolean, nonce: Schema.String }),
    Schema.TaggedStruct('Refuse', { nonce: Schema.String }),
    Schema.TaggedStruct('Break', { nonce: Schema.String }),
    Schema.TaggedStruct('Retune', { nonce: Schema.String }),
  ]),
  internal: Schema.Union([
    Schema.TaggedStruct('Done', { key: Key, then: Schema.Literals(['End', 'Again', 'Break']) }),
    Schema.TaggedStruct('Unknown', { key: Key }),
    Schema.TaggedStruct('Rang', { key: Key }),
  ]),
  operation: Schema.Union([
    Schema.TaggedStruct('A', { tune: Schema.Number }),
    Schema.Struct({ _tag: Schema.Literals(['B', 'C']), key: Key }),
  ]),
  rejection: Schema.Literal('Refused'),
  sender: Schema.Literals(['ann', 'bob']),
  projection: Schema.Number,
}

const program: Program<T> = {
  name: 'Toy',
  keys: { a: null, b: null, c: null, t: null },
  schemas,
  init: () => ({ want: keys, applied: [], tune: 0 }),
  update: (message) => (state) => {
    switch (message._tag) {
      case 'Want': {
        const others = state.want.filter((key) => key !== message.key)
        const want = message.on ? keys.filter((key) => key === message.key || others.includes(key)) : others
        return { ...state, want, applied: [...state.applied, message.nonce] }
      }
      case 'Retune':
        return { ...state, applied: [...state.applied, message.nonce], tune: state.tune + 1 }
      case 'Refuse':
        return state.applied.length % 2 === 0 ? rejectWith('Refused') : reject
      case 'Break':
        return defect('broken')
      default:
        return !state.want.includes(message.key)
          ? defect(notHeld)
          : message._tag === 'Done' && message.then === 'Break'
          ? defect('broken')
          : message._tag === 'Done' && message.then === 'Again'
          ? state
          : { ...state, want: state.want.filter((key) => key !== message.key) }
    }
  },
  work: (state) =>
    state.want.length === 0 ? noWork : Object.fromEntries(state.want.map((key) => [
      key,
      key === 'a'
        ? { _tag: 'A', tune: state.tune } as const
        : key === 'b'
        ? { _tag: 'B', key } as const
        : key === 'c'
        ? { _tag: 'C', key } as const
        : timer<Internal>(DateTime.makeUnsafe(state.applied.length), { _tag: 'Rang', key: 't' }),
    ])),
  operations: {
    A: operation(() => Effect.succeed(done('a'))),
    B: operation.atMostOnce(({ key }) => Effect.succeed(done(key)), ({ key }): Internal => ({ _tag: 'Unknown', key })),
    C: operation.atLeastOnce(({ key }) => Effect.succeed(done(key))),
  },
  project: (state) => state.want.length,
  indexes: {},
}

// A new version of the program that tunes `a` differently: a deploy that changes `a` while it runs is a defect.
const retuned: Program<T> = {
  ...program,
  work: (state) => {
    const work = program.work(state)
    return work['a'] === undefined ? work : { ...work, a: { _tag: 'A', tune: state.tune + 10 } }
  },
}

// A new version of the program that runs `b` at least once: a deploy that changes it while it runs is a defect.
const redelivered: Program<T> = {
  ...program,
  operations: { ...program.operations, B: operation.atLeastOnce(({ key }) => Effect.succeed(done(key))) },
}

// A new version of the program that runs `t` as an at-most-once operation instead of a timer: at an activation the
// key is new work, which never ran, so it starts instead of delivering `unknown`.
const retimed: Program<T> = {
  ...program,
  work: (state) => {
    const work = program.work(state)
    return work['t'] === undefined ? work : { ...work, t: { _tag: 'B', key: 't' } as const }
  },
}

// A version fixed so that its `update` handles the completion it broke on: what an operator deploys before resuming
// an entity suspended on a completion.
const mend = (version: Program<T>): Program<T> => ({
  ...version,
  update: (message, meta) =>
    version.update(message._tag === 'Done' && message.then === 'Break' ? { ...message, then: 'End' } : message, meta),
})

const versions = { first: program, retuned, redelivered, retimed, mended: mend(program) } as const

/** The program a restart or a resumption brings: the one running, or one of the versions, deployed. */
type Version = 'same' | keyof typeof versions

const versionOf = (version: Version) => (version === 'same' ? undefined : versions[version])

type Command =
  /** A caller's message, under a new request id: the boundary makes each one unique among the callers. */
  | Readonly<{ _tag: 'Send'; kind: Inbound['_tag']; key: Key; on: boolean; sender: T['sender'] }>
  /**
   * A request sent again: as it was, or under its request id with another message from the other sender, which is
   * the same request.
   */
  | Readonly<{ _tag: 'Retry'; pick: number; reused: boolean }>
  /** Creates the entity again, with the request that created it or another. */
  | Readonly<{ _tag: 'Create'; again: boolean }>
  | Readonly<{ _tag: 'Complete'; pick: number; then: 'End' | 'Again' | 'Break' }>
  | Readonly<{ _tag: 'Stale'; fire: boolean; key: Key; incarnation: number }>
  /** Drops a key and brings it back at once: a firing already in the mailbox is then stale. */
  | Readonly<{ _tag: 'Toggle'; key: Key }>
  | Readonly<{ _tag: 'Fire'; pick: number }>
  | Readonly<{ _tag: 'Handle' }>
  | Readonly<{ _tag: 'Die'; pick: number }>
  | Readonly<{ _tag: 'Restart'; version: Version }>
  | Readonly<{ _tag: 'Resume'; version: Version }>

const key = fc.constantFrom(...keys)
const version = fc.constantFrom<Version>('same', 'same', 'same', 'first', 'retuned', 'redelivered', 'retimed')
const pick = fc.nat()

const command: fc.Arbitrary<Command> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      _tag: fc.constant('Send' as const),
      kind: fc.constantFrom(
        'Want' as const,
        'Want' as const,
        'Want' as const,
        'Refuse' as const,
        'Break' as const,
        'Retune' as const,
      ),
      key,
      on: fc.boolean(),
      sender: fc.constantFrom<T['sender']>('ann', 'bob'),
    }),
  },
  { weight: 1, arbitrary: fc.record({ _tag: fc.constant('Retry' as const), pick, reused: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ _tag: fc.constant('Create' as const), again: fc.boolean() }) },
  {
    weight: 3,
    arbitrary: fc.record({
      _tag: fc.constant('Complete' as const),
      pick,
      then: fc.constantFrom('End' as const, 'End' as const, 'Again' as const, 'Break' as const),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      _tag: fc.constant('Stale' as const),
      fire: fc.boolean(),
      key,
      incarnation: fc.integer({ min: 0, max: 4 }),
    }),
  },
  { weight: 1, arbitrary: fc.record({ _tag: fc.constant('Toggle' as const), key }) },
  { weight: 2, arbitrary: fc.record({ _tag: fc.constant('Fire' as const), pick }) },
  { weight: 6, arbitrary: fc.constant({ _tag: 'Handle' as const }) },
  { weight: 1, arbitrary: fc.record({ _tag: fc.constant('Die' as const), pick }) },
  { weight: 2, arbitrary: fc.record({ _tag: fc.constant('Restart' as const), version }) },
  { weight: 1, arbitrary: fc.record({ _tag: fc.constant('Resume' as const), version }) },
)

type Toy = Machine.Machine<T>

/** The text the machine indexes the toy's key `name` by: no key of the toy takes a parameter. */
const textOf = (name: string) => Machine.keyText({ name })

/** The work the stored state holds, by the text the machine indexes each key by. */
const workByText = (stored: Machine.Stored<T>) =>
  Object.fromEntries(Object.entries(Machine.workOf(stored)).map(([text, { work }]) => [text, work]))

/** The work of `kind` under way, with the key of each, in the order it started. */
const runningOf = (machine: Toy, kind: Machine.Running['kind']) =>
  Object.entries(machine.running).flatMap(([text, running]): ReadonlyArray<readonly [{ name: Key }, Machine.Running]> => {
    const name = keys.find((key) => textOf(key) === text)
    return running.kind === kind && name !== undefined ? [[{ name }, running]] : []
  })

/** The runs of the operations under way, as a process that started each and saw none end holds them. */
const runsOf = (machine: Toy): Machine.Runs =>
  runningOf(machine, 'Operation').map(([key, { incarnation }]) => ({ key, incarnation }))

const at = DateTime.makeUnsafe(1_000)

type Receive = Extract<Machine.Offered<T>, { _tag: 'Receive' }>

const creation = { _tag: 'Caller', id: 'creation' } as const

const receive = (
  requests: Array<Receive>,
  message: (nonce: string) => Inbound,
  sender: T['sender'] = 'ann',
): Receive => {
  const event: Receive = {
    _tag: 'Receive',
    request: { _tag: 'Caller', id: `r${requests.length}` },
    from: { _tag: 'Caller', sender },
    message: message(`n${requests.length}`),
  }
  requests.push(event)
  return event
}

/** A request sent again under its request id, by the other sender, with another message. */
const reuse = (sent: Receive, nonce: string): Receive => ({
  ...sent,
  from: { _tag: 'Caller', sender: sent.from._tag === 'Caller' && sent.from.sender === 'ann' ? 'bob' : 'ann' },
  message: sent.message._tag === 'Refuse' ? { _tag: 'Retune', nonce } : { _tag: 'Refuse', nonce },
})

/** The death of the process, and the activation by the next one, which holds nothing. The machine has no such event. */
type Restart = Readonly<{ _tag: 'Restart' }>

const stepOf = <U extends Types>(program: Program<U>, machine: Machine.Machine<U>, event: Machine.Event<U> | Restart) =>
  event._tag === 'Restart' ? Machine.meet(program, machine.stored, null) : Machine.step(program, machine, event)

/** An event, and the version deployed to step it and what follows, if it brings one. */
type Stepped = Readonly<{ event: Machine.Offered<T> | Restart; deploy?: Program<T> }>

/**
 * Turns a command into events of the machine as it is: none when it has nothing to act on. A resumption with a fix
 * is a deploy of it, a `Restart` the suspended entity stays suspended through, and then the resumption.
 */
const toEvents = (machine: Toy, command: Command, requests: Array<Receive>): ReadonlyArray<Stepped> => {
  if (command._tag === 'Toggle') {
    return [
      { event: receive(requests, (nonce) => ({ _tag: 'Want', key: command.key, on: false, nonce })) },
      { event: receive(requests, (nonce) => ({ _tag: 'Want', key: command.key, on: true, nonce })) },
    ]
  }
  if (command._tag === 'Restart' || command._tag === 'Resume') {
    const fixed = versionOf(command.version)
    const restart: Stepped = { event: { _tag: 'Restart' }, ...(fixed === undefined ? {} : { deploy: fixed }) }
    const resume: Stepped = { event: { _tag: 'Resume' } }
    return command._tag === 'Restart' ? [restart] : fixed === undefined ? [resume] : [restart, resume]
  }
  const event = toEvent(machine, command, requests)
  return event === null ? [] : [{ event }]
}

const toEvent = (
  machine: Toy,
  command: Exclude<Command, Readonly<{ _tag: 'Toggle' | 'Restart' | 'Resume' }>>,
  requests: Array<Receive>,
): Machine.Offered<T> | null => {
  switch (command._tag) {
    case 'Send':
      return receive(requests, (nonce) =>
        command.kind === 'Want'
          ? { _tag: 'Want', key: command.key, on: command.on, nonce }
          : { _tag: command.kind, nonce }, command.sender)
    case 'Retry': {
      const sent = requests[command.pick % Math.max(requests.length, 1)]
      if (sent === undefined || !command.reused) return sent ?? null
      // Kept with the others, so that every message sent carries its own nonce.
      const reused = reuse(sent, `n${requests.length}`)
      requests.push(reused)
      return reused
    }
    case 'Create':
      return { _tag: 'Create', request: command.again ? creation : { _tag: 'Caller', id: `c${requests.length}` } }
    case 'Complete': {
      const operations = runningOf(machine, 'Operation')
      const chosen = operations[command.pick % Math.max(operations.length, 1)]
      return chosen === undefined ? null : {
        _tag: 'Complete',
        key: chosen[0],
        incarnation: chosen[1].incarnation,
        message: { _tag: 'Done', key: chosen[0].name, then: command.then },
      }
    }
    case 'Stale': {
      // An incarnation names one run, so the runtime never gives an event of the other kind under it.
      const held = machine.running[textOf(command.key)]
      if (held?.incarnation === command.incarnation && held.kind !== (command.fire ? 'Timer' : 'Operation')) return null
      return command.fire
        ? { _tag: 'Fire', key: { name: command.key }, incarnation: command.incarnation }
        : { _tag: 'Complete', key: { name: command.key }, incarnation: command.incarnation, message: done(command.key) }
    }
    case 'Fire': {
      const timers = runningOf(machine, 'Timer')
      const chosen = timers[command.pick % Math.max(timers.length, 1)]
      return chosen === undefined ? null : { _tag: 'Fire', key: chosen[0], incarnation: chosen[1].incarnation }
    }
    case 'Handle':
      return { _tag: 'Handle', at }
    case 'Die': {
      const operations = runningOf(machine, 'Operation')
      const chosen = operations[command.pick % Math.max(operations.length, 1)]
      return chosen === undefined
        ? null
        : { _tag: 'Die', key: chosen[0], incarnation: chosen[1].incarnation, cause: 'an operation died' }
    }
    default:
      return command
  }
}

type Traced = Readonly<{
  event: Machine.Event<T> | Restart
  /** The program that stepped the event. */
  program: Program<T>
  /** Whether it is another than the one that stepped the event before: the event is a deploy's. */
  deployed: boolean
  before: Toy
  after: Toy
  outputs: ReadonlyArray<Machine.Output<T>>
  written: Machine.Written | null
}>

/**
 * The replies of a table as a storage holds them, read back from the rows a step writes: what a `Receive` is given,
 * since the machine holds none.
 */
type Replies<Reason> = Map<string, Machine.StoredReply<Reason>>

const store = <Reason>(
  replies: Replies<Reason>,
  written: Machine.Written | null,
  reason: (json: unknown) => Reason,
) => {
  for (const row of written?.replies ?? []) {
    replies.set(
      row.request,
      row.tag === 'Accepted'
        ? { _tag: 'Accepted' }
        : { _tag: 'Rejected', reason: row.reason === null ? null : reason(row.reason) },
    )
  }
}

/**
 * A message offered with or without who sent it. Without it, the sender is the one a request of a program whose
 * sender is `null` reads.
 */
type Sent<U extends Types> =
  | Machine.Offered<U>
  | Restart
  | Omit<Extract<Machine.Offered<U>, Readonly<{ _tag: 'Receive' }>>, 'from'>

/** An offered event, given the reply stored under its request when it is a message. */
const given = <U extends Types>(
  replies: Replies<U['rejection']>,
  offered: Sent<U>,
): Machine.Event<U> | Restart =>
  offered._tag === 'Receive'
    ? {
      from: offered.request._tag === 'Operation'
        ? { _tag: 'Entity', entity: offered.request.entity }
        : { _tag: 'Caller', sender: null as U['sender'] },
      ...offered,
      reply: replies.get(Machine.requestKey(offered.request)) ?? null,
      at,
    }
    : offered

/**
 * The message an event handles: a step's, or a message's, which its own event handles unless it is answered by a
 * stored reply, the entity is suspended, or it fails.
 */
const handledBy = (
  event: Machine.Event<T> | Restart,
  before: Toy,
  outputs: ReadonlyArray<Machine.Output<T>>,
): Readonly<{ kind: 'Inbound' | 'Internal'; message: Json }> | undefined => {
  if (before.stored.suspension !== null) return undefined
  if (event._tag === 'Handle') {
    const head = before.stored.mailbox[0]
    return head === undefined ? undefined : { kind: 'Internal', message: head.message }
  }
  return event._tag === 'Receive' && event.reply === null && !outputs.some((output) => output._tag === 'Failed')
    ? { kind: 'Inbound', message: event.message }
    : undefined
}

/**
 * The machine under a sequence of commands, and what it did. `freeze` runs it on values frozen through — what the
 * program gives and what callers offer — so that a mutation of the machine's throws.
 */
const run = (commands: ReadonlyArray<Command>, freeze = false) => {
  const as = (version: Program<T>) => (freeze ? freezing(version) : version)
  const created = Machine.start(as(program), 'toy', null, { ...began, from: { _tag: 'Caller', sender: 'ann' } }, freeze ? frozen({ ...creation }) : creation)
  if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
  let machine = created.machine
  // The program deployed, which steps every event until another is.
  let deployed = as(program)
  const requests: Array<Receive> = []
  const replies: Replies<T['rejection']> = new Map()
  // Creation, as an activation that found nothing.
  const trace: Array<Traced> = [
    {
      event: { _tag: 'Restart' },
      program: as(program),
      deployed: false,
      before: machine,
      after: machine,
      outputs: created.outputs,
      written: created.written,
    },
  ]
  const apply = (offered: Machine.Offered<T> | Restart, deploy?: Program<T>) => {
    const was = deployed
    deployed = deploy === undefined ? deployed : as(deploy)
    const event = given<T>(replies, freeze ? frozen(offered) : offered)
    const { machine: after, outputs, written } = stepOf(deployed, machine, event)
    trace.push({ event, program: deployed, deployed: deployed !== was, before: machine, after, outputs, written })
    store(replies, written, Schema.decodeUnknownSync(deployed.schemas.rejection))
    machine = after
  }
  for (const command of commands) {
    for (const { event, deploy } of toEvents(machine, command, requests)) apply(event, deploy)
  }
  // Then everything ends: operations complete, timers fire, and the mailbox is handled. A suspended entity is
  // resumed by each version in turn, mended, until one keeps what runs and handles what it died on.
  const fixes = [program, retuned, redelivered, retimed] as const
  let tried = 0
  for (let turn = 0; turn < 200; turn++) {
    const { stored } = machine
    const operation = runningOf(machine, 'Operation')[0]
    const firing = runningOf(machine, 'Timer')[0]
    if (stored.suspension !== null) {
      // A fix is a deploy, which the suspended entity stays suspended through, and then a resumption.
      apply({ _tag: 'Restart' }, mend(fixes[tried++ % fixes.length] ?? program))
      apply({ _tag: 'Resume' })
    } else if (stored.mailbox.length > 0) apply({ _tag: 'Handle', at })
    else if (operation !== undefined) {
      const [key, { incarnation }] = operation
      apply({ _tag: 'Complete', key, incarnation, message: done(key.name) })
    } else if (firing !== undefined) apply({ _tag: 'Fire', key: firing[0], incarnation: firing[1].incarnation })
    else break
  }
  return { machine, trace, requests, replies }
}

type Run = ReturnType<typeof run>

const property = (check: (run: Run) => void, options?: fc.Parameters<[ReadonlyArray<Command>]>) =>
  fc.assert(fc.property(fc.array(command, { maxLength: 40 }), (commands) => check(run(commands))), {
    numRuns: 300,
    ...options,
  })

/** The id of the database in these tests. */
const database = 'in-the-tests'

/** The idempotency key that the runner of the work stored under `key` is given. */
const givenTo = <U extends Types>({ stored }: Machine.Machine<U>, key: Machine.Keyed<U>['key']) =>
  Machine.idempotencyKeyOf(database, stored, stored.keys[Machine.keyText(key)]!)

const kindOf = (work: unknown): Machine.Running['kind'] => (isTimer(work) ? 'Timer' : 'Operation')

const queued = (machine: Toy, text: string, incarnation: number) =>
  machine.stored.mailbox.some((envelope) =>
    envelope._tag === 'Internal' && Machine.keyText(envelope.key) === text && envelope.incarnation === incarnation
  )

describe('the machine', () => {
  // A mutation of the machine's throws on a frozen value, and so fails the run, or, where the program's schemas
  // encode it, suspends the entity on it: the run is then another than on values that are not frozen.
  test('mutates nothing the program gives or a caller offers', () =>
    fc.assert(
      fc.property(fc.array(command, { maxLength: 40 }), (commands) => {
        const free = run(commands)
        const held = run(commands, true)
        expect(held.trace.map(({ written }) => written)).toEqual(free.trace.map(({ written }) => written))
        expect(held.trace.map(({ outputs }) => outputs)).toEqual(free.trace.map(({ outputs }) => outputs))
        expect(held.machine.stored).toEqual(free.machine.stored)
      }),
      { numRuns: 200 },
    ))

  // A rehearsal's `sendFrom` stands for a run of another entity under an incarnation below 1, which no entity's own
  // run then shares.
  test('every incarnation an entity draws is 1 or more, through creation, steps, deploys and restarts', () =>
    property(({ trace }) => {
      for (const { after, written } of trace) {
        for (const row of Object.values(after.stored.keys)) expect(row.incarnation).toBeGreaterThanOrEqual(1)
        for (const running of Object.values(after.running)) expect(running.incarnation).toBeGreaterThanOrEqual(1)
        for (const ended of written?.ended ?? []) expect(ended.incarnation).toBeGreaterThanOrEqual(1)
      }
    }))

  test('a request is answered the same each time, and applied once', () =>
    property(({ trace, machine }) => {
      const replies = new Map<string, unknown>()
      for (const { outputs } of trace) {
        for (const output of outputs) {
          if (output._tag !== 'Replied' && output._tag !== 'CreationReplied') continue
          if (output.reply._tag === 'Suspended') continue
          // A creation and a message are requests apart, whose ids may be the same.
          const request = `${output._tag} ${Machine.requestKey(output.request)}`
          const first = replies.get(request)
          if (first === undefined) replies.set(request, output.reply)
          else expect<unknown>(output.reply).toEqual(first)
        }
      }
      expect(new Set(machine.stored.state.applied).size).toBe(machine.stored.state.applied.length)
    }))

  test('a message its own event accepts is applied', () =>
    property(({ trace, machine }) => {
      for (const { event, outputs } of trace) {
        if (event._tag !== 'Receive' || event.reply !== null) continue
        if (!outputs.some((output) => output._tag === 'Replied' && output.reply._tag === 'Accepted')) continue
        expect(machine.stored.state.applied).toContain(event.message.nonce)
      }
    }))

  // A sender that sends under a request id another used gets the first one's reply: the boundary makes the ids
  // unique, and the machine keys a request by its id alone.
  test('a request with a stored reply is answered by it, whatever message it carries, and changes nothing', () =>
    property(({ trace }) => {
      for (const { event, before, after, outputs, written } of trace) {
        if (event._tag !== 'Receive' || event.reply === null) continue
        expect(outputs).toEqual([{ _tag: 'Repeated', request: event.request, reply: event.reply }])
        expect(after).toBe(before)
        expect(written).toBeNull()
      }
    }))

  test('every message is answered in its own event: by a reply, Suspended, or its failure', () =>
    property(({ trace }) => {
      for (const { event, outputs } of trace) {
        if (event._tag !== 'Receive') continue
        const answers = outputs.filter(({ _tag }) => _tag === 'Replied' || _tag === 'Repeated' || _tag === 'Failed')
        expect(answers).toEqual([expect.objectContaining({ request: event.request })])
      }
    }))

  test('an inbound message is never queued: its event leaves the mailbox as it was', () =>
    property(({ trace }) => {
      for (const { event, before, after } of trace) {
        if (event._tag === 'Receive') expect(after.stored.mailbox).toEqual(before.stored.mailbox)
      }
    }))

  // The request fails alone: the timers stay armed and the operations run, and the next message is handled.
  test('a defect on an inbound message fails its request alone, and changes and writes nothing', () =>
    property(({ trace }) => {
      for (const { event, before, after, outputs, written } of trace) {
        const failed = outputs.filter((output) => output._tag === 'Failed')
        if (failed.length === 0) continue
        expect(event._tag).toBe('Receive')
        expect(outputs).toEqual(failed)
        expect(after).toBe(before)
        expect(written).toBeNull()
      }
    }))

  test('update is given an internal message only while its work is in the state, once per incarnation', () =>
    property(({ trace }) => {
      const delivered = new Set<string>()
      for (const { before, outputs } of trace) {
        for (const output of outputs) {
          if (output._tag === 'Suspended') {
            expect(output.cause instanceof InvariantDefect && output.cause.reason === notHeld).toBe(false)
          }
          if (output._tag !== 'Delivered') continue
          const id = `${Machine.keyText(output.key)}@${output.incarnation}`
          expect(delivered.has(id)).toBe(false)
          delivered.add(id)
          expect(before.stored.keys[Machine.keyText(output.key)]?.incarnation).toBe(output.incarnation)
        }
      }
    }))

  test('what runs is what the stored state says, unless its message is already in the mailbox', () =>
    property(({ trace }) => {
      for (const { after } of trace) {
        const work = workByText(after.stored)
        if (after.stored.suspension !== null) {
          // Only operations run, each one the stored work holds in its incarnation.
          for (const [key, running] of Object.entries(after.running)) {
            expect(running.kind).toBe('Operation')
            expect(work[key] !== undefined && !isTimer(work[key])).toBe(true)
            expect(after.stored.keys[key]?.incarnation).toBe(running.incarnation)
          }
          continue
        }
        for (const [key, piece] of Object.entries(work)) {
          const incarnation = after.stored.keys[key]?.incarnation ?? -1
          if (!queued(after, key, incarnation)) {
            expect(after.running[key]).toEqual({ kind: kindOf(piece), incarnation })
          }
        }
        for (const [key, running] of Object.entries(after.running)) {
          expect(work[key] === undefined ? undefined : kindOf(work[key])).toBe(running.kind)
          expect(after.stored.keys[key]?.incarnation).toBe(running.incarnation)
        }
      }
    }))

  test('a timer is armed at the time the stored state says', () =>
    property(({ trace }) => {
      const armedAt = new Map<string, DateTime.Utc>()
      for (const { after, outputs } of trace) {
        for (const output of outputs) {
          if (output._tag === 'Armed') armedAt.set(`${Machine.keyText(output.key)}@${output.incarnation}`, output.timer.at)
        }
        const work = workByText(after.stored)
        for (const [key, running] of Object.entries(after.running)) {
          const timer = work[key]
          if (running.kind !== 'Timer' || !isTimer(timer)) continue
          const armed = armedAt.get(`${key}@${running.incarnation}`)
          expect(armed !== undefined && DateTime.Equivalence(armed, timer.at)).toBe(true)
        }
      }
    }))

  // So an operation restarted after a crash, rebuilt from the stored state, is the one that was running.
  test('an operation under way is the one the stored state holds', () =>
    property(({ trace }) => {
      const startedWith = new Map<string, unknown>()
      for (const { after, outputs } of trace) {
        for (const output of outputs) {
          if (output._tag === 'Started') startedWith.set(`${Machine.keyText(output.key)}@${output.incarnation}`, output.operation)
        }
        const work = workByText(after.stored)
        for (const [key, running] of Object.entries(after.running)) {
          if (running.kind !== 'Operation') continue
          expect(Equal.equals(startedWith.get(`${key}@${running.incarnation}`), work[key])).toBe(true)
        }
      }
    }))

  test('an operation leaves the state only through its completion', () =>
    property(({ trace }) => {
      for (const { before, after, outputs } of trace) {
        const next = Machine.workOf(after.stored)
        for (const [text, { key, work }] of Object.entries(Machine.workOf(before.stored))) {
          const incarnation = before.stored.keys[text]?.incarnation ?? -1
          const kept = next[text] !== undefined && after.stored.keys[text]?.incarnation === incarnation
          if (isTimer(work) || kept) continue
          expect(outputs).toContainEqual(expect.objectContaining({ _tag: 'Delivered', key, incarnation }))
        }
      }
    }))

  // At most once as the program that started it declared, whatever a later version says.
  test('an at-most-once operation is started once per incarnation, and any other is given again what it was given', () =>
    property(({ trace }) => {
      const started = new Map<string, IdempotencyKey | null>()
      const atMostOnce = new Set<string>()
      for (const { program, after, outputs } of trace) {
        for (const output of outputs) {
          if (output._tag !== 'Started') continue
          const id = `${Machine.keyText(output.key)}@${output.incarnation}`
          const known = started.get(id)
          if (known === undefined && runnerOf(program, output.operation)?.delivery === 'AtMostOnce') {
            atMostOnce.add(id)
          } else expect(atMostOnce.has(id)).toBe(false)
          const given = givenTo(after, output.key)
          if (known !== undefined) expect(given).toBe(known)
          started.set(id, given)
        }
      }
      const given = [...started.values()].filter((key) => key !== null)
      expect(new Set(given).size).toBe(given.length)
    }))

  // So a payment provider, or another entity's stored reply, never answers one operation for another.
  test('an idempotency key is started for one operation only, and never once its work is done', () =>
    property(({ trace }) => {
      const started = new Map<IdempotencyKey, unknown>()
      const done = new Set<string>()
      for (const { after, outputs } of trace) {
        for (const output of outputs) {
          if (output._tag === 'Delivered') done.add(`${Machine.keyText(output.key)}@${output.incarnation}`)
          if (output._tag !== 'Started') continue
          expect(done.has(`${Machine.keyText(output.key)}@${output.incarnation}`)).toBe(false)
          const given = givenTo(after, output.key)
          if (given === null) continue
          const known = started.get(given)
          if (known !== undefined) expect(Equal.equals(known, output.operation)).toBe(true)
          started.set(given, output.operation)
        }
      }
    }))

  // So the runtime may delete a reply another entity's work no longer holds: it never asks for it again.
  test('work that is no longer held never is again, and never starts again', () =>
    property(({ trace }) => {
      const started = new Map<string, Readonly<{ key: Machine.Run<T>['key']; incarnation: number }>>()
      const ended = new Set<string>()
      for (const { after, outputs } of trace) {
        for (const output of outputs) {
          if (output._tag !== 'Started') continue
          const id = `${Machine.keyText(output.key)}@${output.incarnation}`
          expect(ended.has(id)).toBe(false)
          started.set(id, { key: output.key, incarnation: output.incarnation })
        }
        for (const [id, { key, incarnation }] of started) {
          const held = Machine.holds(after.stored, key, incarnation)
          expect(held && ended.has(id)).toBe(false)
          if (!held) ended.add(id)
        }
      }
    }))

  test('work whose message is recorded never runs again in its incarnation', () =>
    property(({ trace }) => {
      const recorded = new Set<string>()
      for (const { outputs } of trace) {
        for (const output of outputs) {
          if (output._tag !== 'Started' && output._tag !== 'Armed' && output._tag !== 'Recorded') continue
          const id = `${Machine.keyText(output.key)}@${output.incarnation}`
          if (output._tag === 'Recorded') recorded.add(id)
          else expect(recorded.has(id)).toBe(false)
        }
      }
    }))

  test('an unknown is delivered only for an at-most-once operation that started', () =>
    property(({ trace }) => {
      const started = new Set<string>()
      for (const { after, outputs } of trace) {
        for (const output of outputs) {
          if (output._tag === 'Started') started.add(`${Machine.keyText(output.key)}@${output.incarnation}`)
        }
        for (const envelope of after.stored.mailbox) {
          if (envelope._tag === 'Internal' && envelope.message._tag === 'Unknown') {
            expect(started.has(`${Machine.keyText(envelope.key)}@${envelope.incarnation}`)).toBe(true)
          }
        }
      }
    }))

  test('a crash loses nothing stored, and an at-most-once operation under way delivers its unknown', () =>
    property(({ trace }) => {
      for (const { event, deployed, before, after } of trace) {
        if (event._tag !== 'Restart' || deployed || before === after) continue
        const { mailbox, ...stored } = after.stored
        const { mailbox: previous, ...was } = before.stored
        expect(stored).toEqual(was)
        expect(mailbox.slice(0, previous.length)).toEqual([...previous])
        for (const envelope of mailbox.slice(previous.length)) {
          expect(envelope).toMatchObject({ _tag: 'Internal', message: { _tag: 'Unknown' } })
          if (envelope._tag === 'Internal') {
            expect(before.running[Machine.keyText(envelope.key)]?.incarnation ?? envelope.incarnation)
              .toBe(envelope.incarnation)
          }
        }
      }
    }))

  test('a defect suspends the entity, with its state and its mailbox as they were', () =>
    property(({ trace }) => {
      for (const { event, before, after, outputs } of trace) {
        if (!outputs.some((output) => output._tag === 'Suspended')) continue
        // Only an internal message, an operation or an activation suspends the entity.
        expect(event._tag).not.toBe('Receive')
        expect({ ...after.stored, suspension: null }).toEqual({ ...before.stored, suspension: null })
        // The timers leave what runs. The operations stay, but the one that died, and none survives a restart.
        const died = event._tag === 'Die' || event._tag === 'Complete' ? Machine.keyText(event.key) : null
        const kept = event._tag === 'Restart' ? {} : Object.fromEntries(
          Object.entries(before.running).filter(([key, running]) => running.kind === 'Operation' && key !== died),
        )
        expect(after.running).toEqual(kept)
      }
    }))

  test('a suspended entity handles nothing, and its operations run to their end', () =>
    property(({ trace }) => {
      for (const { event, before, after, outputs } of trace) {
        if (before.stored.suspension === null || event._tag === 'Resume') continue
        const { mailbox, ...stored } = after.stored
        const { mailbox: previous, ...was } = before.stored
        expect(stored).toEqual(was)
        expect(mailbox.slice(0, previous.length)).toEqual([...previous])
        // What is recorded behind the message is the completion of an operation that was running.
        for (const envelope of mailbox.slice(previous.length)) {
          expect(envelope._tag).toBe('Internal')
          if (envelope._tag === 'Internal') {
            expect(before.running[Machine.keyText(envelope.key)])
              .toEqual({ kind: 'Operation', incarnation: envelope.incarnation })
          }
        }
        for (const [key, running] of Object.entries(after.running)) {
          expect(running.kind).toBe('Operation')
          expect(before.running[key]).toEqual(running)
        }
        expect(outputs.some((output) => output._tag === 'Started' || output._tag === 'Armed')).toBe(false)
      }
    }))

  // A runtime holds no entity in memory: each transaction gives `meet` what it read and the runs its process holds.
  test('a process that holds the operations under way meets the machine as its last event left it', () =>
    property(({ trace }) => {
      for (const { program: deployed, after } of trace) {
        const met = Machine.meet(deployed, after.stored, runsOf(after))
        expect(met.machine.stored).toBe(after.stored)
        expect(met.machine.running).toEqual(after.running)
        expect(met.outputs).toEqual([])
        expect(met.written).toBeNull()
      }
    }))

  test('a process that does not run an operation the entity holds starts it, and keeps those it runs', () =>
    property(({ trace }) => {
      for (const { program: deployed, after } of trace) {
        const runs = runsOf(after)
        for (const lost of runs) {
          const text = Machine.keyText(lost.key)
          const kept = Object.fromEntries(Object.entries(after.running).filter(([key]) => key !== text))
          const met = Machine.meet(deployed, after.stored, runs.filter((run) => run !== lost))
          if (after.stored.suspension !== null) {
            // A suspended entity starts nothing, and the operations the process runs still run.
            expect(met).toEqual({ machine: { stored: after.stored, running: kept, closing: false }, outputs: [], written: null })
            continue
          }
          expect(met.machine.stored).toEqual(after.stored)
          expect(met.machine.running).toEqual(after.running)
          // No operation the process runs is started again, and none is given `unknown`, an at-most-once one neither.
          const acted = met.outputs.filter((output) => output._tag === 'Started' || output._tag === 'Recorded')
          expect(acted).toMatchObject([{ _tag: 'Started', ...lost }])
        }
      }
    }))

  // Each event is stepped again as a process that closes would step it, and the next process then meets what it stored.
  test('a process that closes starts no operation, and the next one starts each that it left, and gives none unknown', () => {
    let left = 0
    property(({ trace }) => {
      for (const { program: deployed, event, before } of trace) {
        const restarts = event._tag === 'Restart'
        const outputs: Array<Machine.Output<T>> = []
        const given = (transition: Machine.Transition<T>) => (outputs.push(...transition.outputs), transition.machine)
        let machine = given(Machine.meet(deployed, before.stored, restarts ? null : runsOf(before), true))
        if (!restarts) machine = given(Machine.step(deployed, machine, event))
        while (machine.stored.suspension === null && machine.stored.mailbox.length > 0) {
          machine = given(Machine.step(deployed, machine, { _tag: 'Handle', at }))
        }
        expect(outputs.filter((output) => output._tag === 'Started')).toEqual([])
        const { stored } = machine
        const operations = Object.values(stored.keys).filter(({ work }) => !isTimer(work))
        // An operation stored before keeps the incarnation it had, and so its idempotency key, whether it runs or not.
        for (const { key, incarnation } of operations) {
          if (incarnation !== 0) expect(before.stored.keys[Machine.keyText(key)]?.incarnation).toBe(incarnation)
        }
        // Another process that closes leaves them as they are, whether it has met the entity before or not.
        const least = operations.filter((run) => run.incarnation === 0).map(({ key }) => Machine.keyText(key))
        for (const runs of [[], null]) {
          const again = Machine.meet(deployed, stored, runs, true)
          const said = again.outputs.filter((output) =>
            output._tag === 'Started' || output._tag === 'Recorded' && least.includes(Machine.keyText(output.key)))
          expect([said, again.machine.stored.keys]).toEqual([[], stored.keys])
        }
        if (stored.suspension !== null) continue
        const next = Machine.meet(deployed, stored, null)
        for (const { key, incarnation } of operations.filter((run) => run.incarnation === 0)) {
          left++
          const drawn = next.machine.stored.keys[Machine.keyText(key)]!.incarnation
          expect(drawn).toBeGreaterThan(stored.incarnations + incarnation)
          expect(next.written?.keys.some((row) => row.incarnation === drawn)).toBe(true)
          expect(next.outputs.filter((output) => 'key' in output && Machine.keyText(output.key) === Machine.keyText(key)))
            .toMatchObject([{ _tag: 'Started', incarnation: drawn }])
        }
      }
    })
    expect(left).toBeGreaterThan(0)
  })

  // A process forgets a run after the commit of the step that recorded its end, so a transaction that begins in
  // between is given the run still, and steps its end again.
  test('an end stepped again by a process that has not forgotten its run changes nothing', () =>
    property(({ trace }) => {
      for (const { program: deployed, event, before, after, outputs } of trace) {
        if (event._tag !== 'Complete' && event._tag !== 'Die') continue
        const met = Machine.meet(deployed, after.stored, runsOf(before))
        expect(met.written).toBeNull()
        const again = Machine.step(deployed, met.machine, event)
        expect(again.machine.stored).toBe(after.stored)
        expect(again.machine.running).toEqual(after.running)
        expect(again.written).toBeNull()
        if (outputs.some((output) => output._tag === 'Recorded')) {
          expect(again.outputs).toEqual([{ _tag: 'Dropped', key: event.key, incarnation: event.incarnation }])
        }
      }
    }))

  test('once the work ends, nothing is left: no suspension, no message waiting, nothing running', () =>
    property(({ machine }) => {
      expect(machine.stored.suspension).toBeNull()
      expect(machine.stored.mailbox).toEqual([])
      expect(machine.running).toEqual({})
    }))

  // The properties would hold for sequences that did nothing: the sequences reach every output.
  test('the sequences reach every output, and every way a message is dropped', () => {
    const reached = new Set<string>()
    property(({ trace }) => {
      for (const { event, outputs } of trace) {
        for (const output of outputs) {
          reached.add(
            output._tag === 'Dropped'
              ? `Dropped on ${event._tag}`
              : output._tag === 'Replied' || output._tag === 'Repeated' || output._tag === 'CreationReplied'
              ? `${output._tag} ${output.reply._tag}`
              : output._tag === 'Started'
              ? `Started ${runnerOf(program, output.operation)?.delivery}`
              : output._tag,
          )
        }
      }
    }, { numRuns: 500, seed: 42 })
    expect([...reached].sort()).toEqual([
      'Armed',
      'CreationReplied AlreadyExists',
      'CreationReplied Created',
      'Delivered',
      'Dropped on Complete',
      'Dropped on Fire',
      'Dropped on Handle',
      'Failed',
      'Recorded',
      'Repeated Accepted',
      'Repeated Rejected',
      'Replied Accepted',
      'Replied Rejected',
      'Replied Suspended',
      'Started AtLeastOnce',
      'Started AtMostOnce',
      'Started Idempotent',
      'Suspended',
    ])
  })
})

/** A caller's request, under the request id `id`. */
const by = (id: string) => ({ _tag: 'Caller', id }) as const

// The state is the last message, held in an object as every state is, and the work each state
// holds is given: enough to break each check of a step.
type Tiny = {
  state: Readonly<{ last: string }>
  flags: null
  inbound: string
  internal: string
  operation: Readonly<{ _tag: 'Work'; size: number }>
  key: string
  parameter: {}
  rejection: never
  sender: null
  projection: string
  index: { shown: string | null }
  services: never
}

type TinyWork = Readonly<
  Record<
    string,
    | 'operation'
    | 'larger operation'
    | 'unmeasured operation'
    | 'annotated operation'
    | 'timer'
    | 'later timer'
    | 'other timer'
  >
>

const tiny = (
  update: (message: string) => string | typeof reject,
  work: (state: string) => TinyWork,
  project: (state: string) => string = (state) => state,
  name = 'Tiny',
  shown: Index<string, 'string'> = index.string((projection) => projection),
): Program<Tiny> => ({
  name,
  // Every key these tests hold work under: the machine checks what `work` returns against them.
  keys: { charge: null, deadline: null, work: null, reminder: null, mail: null },
  schemas: {
    state: Schema.Struct({ last: Schema.String }),
    flags: Schema.Null,
    inbound: Schema.String,
    internal: Schema.String,
    operation: Schema.TaggedStruct('Work', { size: Schema.Number }),
    rejection: Schema.Never,
    sender: Schema.Null,
    projection: Schema.String,
  },
  init: () => ({ last: 'start' }),
  update: (message) => () => {
    const next = update(message)
    return next === reject ? reject : { last: next }
  },
  work: ({ last }) =>
    Object.fromEntries(Object.entries(work(last)).map(([key, kind]) => [
      key,
      // An annotated operation carries a property its schema does not declare, which the types let through a
      // spread: it is not stored.
      kind === 'annotated operation'
        ? { ...{ _tag: 'Work', size: 1 } as const, ...{ note: last } }
        : kind === 'operation' || kind === 'larger operation' || kind === 'unmeasured operation'
        ? { _tag: 'Work', size: kind === 'operation' ? 1 : kind === 'larger operation' ? 2 : Number.NaN } as const
        : timer(kind === 'later timer' ? at : epoch, kind === 'other timer' ? 'rang again' : 'rang'),
    ])),
  operations: { Work: operation(() => Effect.succeed('done')) },
  project: ({ last }) => project(last),
  indexes: { shown },
})

/**
 * An entity of a tiny program: its machine, with the program deployed for it, which steps its events, and the
 * replies its steps stored, as a storage holds them.
 */
type Entity = Machine.Machine<Tiny> & Readonly<{ program: Program<Tiny>; replies: Replies<never> }>

const checked = (...args: Parameters<typeof tiny>): Entity => {
  const program = tiny(...args)
  const created = Machine.start(program, 'tiny', null, began, by('creation'))
  if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
  return { ...created.machine, program, replies: new Map() }
}

/**
 * One event, stepped by the entity's program, or by `deploy`, which is the entity's from then on: a deploy is a
 * `Restart` stepped by another program, and a fix a deploy before a resumption. A message is given
 * the reply the entity's steps stored under its request.
 */
const stepped = (entity: Entity, offered: Sent<Tiny>, deploy: Program<Tiny> = entity.program) => {
  const transition = stepOf(deploy, entity, given<Tiny>(entity.replies, offered))
  if (transition.machine === entity && transition.written === null && deploy === entity.program) {
    return { ...transition, machine: entity }
  }
  const replies = new Map(entity.replies)
  store(replies, transition.written, Schema.decodeUnknownSync(deploy.schemas.rejection))
  const machine: Entity = { ...transition.machine, program: deploy, replies }
  return { ...transition, machine }
}

/** Deploys `fixed`, through which the suspended entity stays suspended, and resumes it. */
const resumedBy = (entity: Entity, fixed: Program<Tiny>) =>
  stepped(stepped(entity, { _tag: 'Restart' }, fixed).machine, { _tag: 'Resume' })

/** Handles a message: an inbound one as it arrives, and an internal one recorded, then stepped. */
const handled = (machine: Entity, event: Sent<Tiny>) =>
  event._tag === 'Receive' ? stepped(machine, event) : stepped(stepped(machine, event).machine, { _tag: 'Handle', at })

/** An entity of `base` whose operations run by `Work`. */
const runningBy = (Work: Program<Tiny>['operations']['Work'], base: Program<Tiny>): Entity => {
  const program: Program<Tiny> = { ...base, operations: { Work } }
  const created = Machine.start(program, 'tiny', null, began, by('creation'))
  if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
  return { ...created.machine, program, replies: new Map() }
}

/** An entity of a tiny program whose operations are droppable. */
const droppable = (...args: Parameters<typeof tiny>): Entity =>
  runningBy(operation.droppable(() => Effect.succeed('done')), tiny(...args))

const reasonOfCause = (cause: unknown) =>
  cause instanceof InvariantDefect ? cause.reason : cause === undefined ? null : String(cause)

const reasonOfSuspension = (transition: Machine.Transition<Tiny>) =>
  reasonOfCause(transition.machine.stored.suspension?.cause)

/** The cause of the defect a message failed on, as the output `Failed` gives it, or undefined for none. */
const causeOfFailure = (transition: Machine.Transition<Tiny>) => {
  const failed = transition.outputs.find((output) => output._tag === 'Failed')
  return failed?._tag === 'Failed' ? failed.cause : undefined
}

/**
 * The reason a message failed on, from a step that changed nothing, wrote nothing and suspended nothing: a defect
 * on an inbound message fails its request alone.
 */
const reasonOfFailure = (before: Entity, transition: Machine.Transition<Tiny>) => {
  expect(transition.machine).toBe(before)
  expect(transition.written).toBeNull()
  expect(transition.outputs).toHaveLength(1)
  return reasonOfCause(causeOfFailure(transition))
}

describe('the checks of a step', () => {
  const inbound = { _tag: 'Receive', request: by('r'), message: 'go' } as const

  test('a step that drops an operation before its completion is a defect', () => {
    const machine = checked((message) => message, (state) => (state === 'start' ? { charge: 'operation' } : {}))
    expect(reasonOfFailure(machine, handled(machine, inbound))).toBe(
      "the step dropped the operation under 'charge' before its completion",
    )
  })

  // A program that keeps an attempt and its backoff under one key moves so.
  test('a step, or a deploy, that arms a timer under the key of an operation under way drops the operation', () => {
    const machine = checked((message) => message, (state) => ({ work: state === 'start' ? 'operation' : 'timer' }))
    expect(reasonOfFailure(machine, handled(machine, inbound)))
      .toBe("the step dropped the operation under 'work' before its completion")
    const armed = tiny((message) => message, () => ({ work: 'timer' }))
    expect(reasonOfSuspension(stepped(machine, { _tag: 'Restart' }, armed)))
      .toBe("the program dropped the operation under 'work' before its completion")
  })

  test('a step may drop a droppable operation, which no longer runs, and its late completion is dropped', () => {
    const machine = droppable((message) => message, (state) => (state === 'start' ? { charge: 'operation' } : {}))
    const transition = handled(machine, inbound)
    expect(transition.machine.stored.suspension).toBeNull()
    expect(transition.machine.running[Machine.keyText({ name: 'charge' })]).toBeUndefined()
    // The runtime interrupts it, and a completion that lands before the interruption is dropped.
    const late = stepped(transition.machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'done' })
    expect(late.outputs).toEqual([{ _tag: 'Dropped', key: { name: 'charge' }, incarnation: 1 }])
    expect(late.machine.stored.mailbox).toEqual([])
  })

  // Run twice, it has acted on nothing twice, so a crash runs it again as an at-least-once one.
  test('a crash runs a droppable operation again, in the same incarnation', () => {
    const machine = droppable((message) => message, () => ({ charge: 'operation' }))
    const restarted = stepped(machine, { _tag: 'Restart' })
    expect(restarted.outputs).toContainEqual(
      expect.objectContaining({ _tag: 'Started', key: { name: 'charge' }, incarnation: 1 }),
    )
    expect(restarted.machine.stored.mailbox).toEqual([])
  })

  test('a step may change a droppable operation, which starts again as new work', () => {
    const machine = droppable(
      (message) => message,
      (state) => (state === 'start' ? { charge: 'operation' } : { charge: 'larger operation' }),
    )
    const transition = handled(machine, inbound)
    expect(transition.machine.stored.suspension).toBeNull()
    expect(transition.machine.running[Machine.keyText({ name: 'charge' })]?.incarnation).toBe(2)
    expect(transition.outputs).toContainEqual(
      expect.objectContaining({ _tag: 'Started', key: { name: 'charge' }, incarnation: 2, operation: { _tag: 'Work', size: 2 } }),
    )
  })

  test('a step may drop a timer, which is disarmed', () => {
    const machine = checked((message) => message, (state) => (state === 'start' ? { deadline: 'timer' } : {}))
    const transition = handled(machine, inbound)
    expect(transition.machine.stored.suspension).toBeNull()
    expect(transition.machine.running[Machine.keyText({ name: 'deadline' })]).toBeUndefined()
  })

  test('a timer whose time changes is armed again, as new work', () => {
    const machine = checked(
      (message) => message,
      (state) => (state === 'start' ? { deadline: 'timer' } : { deadline: 'later timer' }),
    )
    const transition = handled(machine, inbound)
    expect(transition.machine.running[Machine.keyText({ name: 'deadline' })]?.incarnation).toBe(2)
    expect(transition.outputs).toContainEqual(
      expect.objectContaining({ _tag: 'Armed', key: { name: 'deadline' }, incarnation: 2, timer: timer(at, 'rang') }),
    )
  })

  test('a timer whose message changes is armed again, as new work', () => {
    const machine = checked(
      (message) => message,
      (state) => (state === 'start' ? { deadline: 'timer' } : { deadline: 'other timer' }),
    )
    const transition = handled(machine, inbound)
    expect(transition.machine.running[Machine.keyText({ name: 'deadline' })]?.incarnation).toBe(2)
    expect(transition.outputs).toContainEqual(
      expect.objectContaining({ _tag: 'Armed', key: { name: 'deadline' }, incarnation: 2 }),
    )
  })

  test('a step that changes an operation before its completion is a defect', () => {
    const machine = checked(
      (message) => message,
      (state) => (state === 'start' ? { charge: 'operation' } : { charge: 'larger operation' }),
    )
    expect(reasonOfFailure(machine, handled(machine, inbound))).toBe(
      "the step changed the operation under 'charge' before its completion",
    )
  })

  test('a step that keeps an operation equal by value keeps it running', () => {
    const machine = checked((message) => message, () => ({ charge: 'operation' }))
    const transition = handled(machine, inbound)
    expect(transition.machine.stored.suspension).toBeNull()
    expect(transition.outputs.filter((output) => output._tag === 'Started')).toEqual([])
  })

  test('an operation is compared by what is stored: a property its schema does not declare is not', () => {
    const machine = checked((message) => message, () => ({ charge: 'annotated operation' }))
    const transition = handled(machine, inbound)
    expect(transition.machine.stored.suspension).toBeNull()
    expect(transition.outputs.filter((output) => output._tag === 'Started')).toEqual([])
    expect(transition.machine.stored.keys[Machine.keyText({ name: 'charge' })]?.incarnation).toBe(1)
  })

  test('a field that its schema lacks is gone from the state and from the operation a step goes on with', () => {
    const base = checked((message) => message, () => ({ charge: 'annotated operation' }))
    // The spread lets the type accept a field that no schema declares.
    const noted = { last: 'charging', ...{ note: 'lost' } }
    const seen: Array<unknown> = []
    const program: Program<Tiny> = {
      ...base.program,
      init: () => noted,
      work: (state) => (seen.push(state), base.program.work(state)),
      project: (state) => (seen.push(state), base.program.project(state)),
    }
    const created = Machine.start(program, 'tiny', null, began, by('creation'))
    if (created._tag !== 'Created') throw new Error(created._tag)
    expect(new Set(seen.map((state) => JSON.stringify(state)))).toEqual(new Set(['{"last":"charging"}']))
    expect(created.machine.stored.state).toEqual({ last: 'charging' })
    const started = created.outputs.flatMap((output) => (output._tag === 'Started' ? [output.operation] : []))
    expect(started).toEqual([{ _tag: 'Work', size: 1 }])
  })

  // A record is written with its fields in the order they were set, where a struct writes its schema's order: the
  // JSON is compared with its fields in any order.
  test('an operation is the same whatever the order its schema writes its fields in', () => {
    const base = tiny((message) => message, () => ({}))
    const program = {
      ...base,
      schemas: {
        ...base.schemas,
        operation: Schema.TaggedStruct('Work', {
          size: Schema.Number,
          weights: Schema.Record(Schema.String, Schema.Number),
        }),
      },
      work: ({ last }: Tiny['state']) => ({
        charge: { _tag: 'Work', size: 1, weights: last === 'start' ? { a: 1, b: 2 } : { b: 2, a: 1 } },
      }),
    } as unknown as Program<Tiny>
    const created = Machine.start(program, 'tiny', null, began, by('creation'))
    if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
    const transition = handled({ ...created.machine, program, replies: new Map() }, inbound)
    expect(transition.machine.stored.suspension).toBeNull()
    expect(transition.outputs.filter((output) => output._tag === 'Started')).toEqual([])
    expect(transition.machine.stored.keys[Machine.keyText({ name: 'charge' })]?.incarnation).toBe(1)
  })

  test('a key whose timer becomes an operation is new work', () => {
    const machine = checked(
      (message) => message,
      (state) => (state === 'start' ? { work: 'timer' } : { work: 'operation' }),
    )
    const transition = handled(machine, inbound)
    expect(transition.machine.running[Machine.keyText({ name: 'work' })]).toEqual({ kind: 'Operation', incarnation: 2 })
    expect(transition.outputs).toContainEqual(expect.objectContaining({ _tag: 'Started', key: { name: 'work' }, incarnation: 2 }))
  })

  test('an operation\'s completion that update rejects is a defect', () => {
    const machine = checked(() => reject, (state) => (state === 'start' ? { charge: 'operation' } : {}))
    const transition = handled(machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'done' })
    expect(reasonOfSuspension(transition)).toBe("update rejected the message of the work under 'charge'")
  })

  test('a timer\'s message that update rejects is a defect', () => {
    const machine = checked(() => reject, (state) => (state === 'start' ? { deadline: 'timer' } : {}))
    const transition = handled(machine, { _tag: 'Fire', key: { name: 'deadline' }, incarnation: 1 })
    expect(reasonOfSuspension(transition)).toBe("update rejected the message of the work under 'deadline'")
    expect(transition.machine.stored.suspension?.on).toEqual({ _tag: 'Message' })
  })

  test('a state that work, project or an index dies on is a defect, and fails the request it was the step of', () => {
    const broken = new Error('broken')
    for (
      const machine of [
        checked((message) => message, (state) => {
          if (state === 'go') throw broken
          return {}
        }),
        checked((message) => message, () => ({}), (state) => {
          if (state === 'go') throw broken
          return state
        }),
        // An index is read where `project` is, and one that dies suspends the entity the same way.
        checked((message) => message, () => ({}), undefined, undefined, index.string((projection) => {
          if (projection === 'go') throw broken
          return projection
        })),
      ]
    ) {
      const transition = handled(machine, inbound)
      expect(reasonOfFailure(machine, transition)).toBe('Error: broken')
      expect(transition.outputs).toEqual([{ _tag: 'Failed', request: by('r'), cause: broken }])
    }
  })
  test('a deploy whose program dies on the stored state suspends the entity on the activation, as it was', () => {
    const broken = new Error('broken')
    const machine = checked((message) => message, () => ({}))
    for (
      const deploy of [
        tiny((message) => message, () => ({}), () => {
          throw broken
        }),
        tiny((message) => message, () => ({}), undefined, undefined, index.string(() => {
          throw broken
        })),
      ]
    ) {
      const transition = stepped(machine, { _tag: 'Restart' }, deploy)
      expect(transition.machine.stored.suspension).toEqual({ cause: broken, on: { _tag: 'Activation' } })
      expect(transition.machine.stored.state).toEqual({ last: 'start' })
    }
  })
})

// A defect is what the program does; anything else thrown in a step is the runtime's, which crashes the entity
// instead of suspending it as the program's.
describe('what the program throws', () => {
  const inbound = { _tag: 'Receive', request: by('r'), message: 'go' } as const
  /**
   * A machine the runtime corrupted: the row of a timer the state keeps, which only the machine's own code reads
   * where the work is kept, throws.
   */
  const corrupt = (): Entity => {
    const machine = checked((message) => message, () => ({ deadline: 'timer' }))
    const held = machine.stored.keys[Machine.keyText({ name: 'deadline' })]
    if (held === undefined) throw new Error('the state holds no timer under deadline')
    const deadline = {
      key: held.key,
      incarnation: held.incarnation,
      work: held.work,
      get delivery(): never {
        throw new TypeError('a row the runtime corrupted')
      },
    }
    const keys = { ...machine.stored.keys, [Machine.keyText(held.key)]: deadline }
    return { ...machine, stored: { ...machine.stored, keys } }
  }

  test('an exception of the machine in a step is no defect of the program: it leaves the step', () => {
    expect(() => stepped(corrupt(), inbound)).toThrow('a row the runtime corrupted')
  })

  test('an exception of the machine in an activation is no defect of the program: it leaves the event', () => {
    expect(() => stepped(corrupt(), { _tag: 'Restart' })).toThrow('a row the runtime corrupted')
  })

  test('what update throws is its defect, with what it threw as the cause', () => {
    const broken = new TypeError('a bug of the program')
    const machine = checked((message) => {
      if (message === 'go' || message === 'rang') throw broken
      return message
    }, (state) => (state === 'start' ? { deadline: 'timer' } : {}))
    expect(causeOfFailure(handled(machine, inbound))).toBe(broken)
    const fired = handled(machine, { _tag: 'Fire', key: { name: 'deadline' }, incarnation: 1 })
    expect(fired.machine.stored.suspension).toEqual({ cause: broken, on: { _tag: 'Message' } })
  })

  // PostgreSQL holds U+0000 in no text, and no database gives a lone surrogate back as written.
  test('the cause a suspension writes is text a database holds, with each character none holds escaped', () => {
    const machine = checked((message) => {
      if (message === 'rang') throw new TypeError('a\u0000b\ud800c😀')
      return message
    }, (state) => (state === 'start' ? { deadline: 'timer' } : {}))
    expect(handled(machine, { _tag: 'Fire', key: { name: 'deadline' }, incarnation: 1 }).written?.suspension?.cause)
      .toBe('TypeError: a\\u0000b\\ud800c😀')
    expect(Machine.render('\udc00')).toBe('\\udc00')
  })

  test('what a cast lets through as work that is none is a defect', () => {
    const base = checked((message) => message, () => ({}))
    const machine = { ...base, program: { ...base.program, work: () => ({ charge: 5 as never }) } }
    expect(reasonOfFailure(machine, handled(machine, inbound))).toBe("the state holds what is no work under 'charge'")
  })

  test('what a cast lets through as a record of work that is none is a defect', () => {
    const base = checked((message) => message, () => ({}))
    for (const work of [null, 'charge', new Map([['charge', 5]])]) {
      const machine = { ...base, program: { ...base.program, work: () => work as never } }
      expect(reasonOfFailure(machine, handled(machine, inbound))).toBe('work gave no record')
    }
  })

  // A time that is no `DateTime` would be stored as no time, and the timer would never fire.
  test('a timer a cast lets through with no time, or a time that is no DateTime, is a defect', () => {
    const base = checked((message) => message, () => ({}))
    for (const at of [null, {}, 5]) {
      const work = () => ({ deadline: timer(at as never, 'rang') })
      const machine = { ...base, program: { ...base.program, work } }
      expect(reasonOfFailure(machine, handled(machine, inbound))).toBe("the timer under 'deadline' is due at no time")
    }
  })

  // A sum of durations may leave a time between two milliseconds, which the storage would not read back.
  test('a timer due at no whole millisecond is a defect', () => {
    const base = checked((message) => message, () => ({}))
    const at = DateTime.addDuration(epoch, Duration.micros(500n))
    const work = () => ({ deadline: timer(at, 'rang') })
    const machine = { ...base, program: { ...base.program, work } }
    expect(reasonOfFailure(machine, handled(machine, inbound))).toBe(
      `the timer under 'deadline' is due at ${DateTime.toEpochMillis(at)}, which is no whole millisecond`,
    )
    expect(DateTime.toEpochMillis(at) % 1).toBe(0.5)
  })

  // The arithmetic of `DateTime` passes its last date, and no schema reads back what it gives.
  test('a timer due past the last date of a DateTime is a defect, and one due at the last date is none', () => {
    const base = checked((message) => message, () => ({}))
    const armed = (millis: number) => {
      const work = () => ({ deadline: timer(DateTime.addDuration(epoch, millis - DateTime.toEpochMillis(epoch)), 'rang') })
      return { ...base, program: { ...base.program, work } }
    }
    const last = 8_640_000_000_000_000
    for (const at of [last + 1, -last - 1]) {
      const machine = armed(at)
      expect(reasonOfFailure(machine, handled(machine, inbound))).toBe(
        "the timer under 'deadline' encodes to what its schema does not decode: Invalid DateTime input",
      )
    }
    for (const at of [last, -last]) expect(handled(armed(at), inbound).written?.keys).toMatchObject([{ due: at }])
  })

  // `String` throws on each, and a cause with no text would leave the entity neither suspended nor stepped.
  test('a cause that no text shows is given a text of its own', () => {
    const silent = { toString: () => defect('no text') }
    const unread = Object.defineProperty(new Error(), 'message', { get: () => defect('no message') })
    for (const cause of [Object.create(null), /(?<code>\d+)/.exec('error 42')!.groups, silent, unread]) {
      expect(Machine.render(cause)).toBe('a value that no text shows')
    }
  })

  // The stack ends at another depth for each function that walks a value, and moves as the engine compiles them. So the
  // test tries depths on both sides of each end. A throw that is no defect would suspend nothing, and leave the step.
  // Between the last two depths a schema takes seconds to write its refusal, which this test is not about.
  test('a value nested deeper than the stack holds is a defect wherever a step stores it, at every depth', () => {
    const nested = (depth: number): Json => {
      let json: Json = 1
      for (let at = 0; at < depth; at++) json = { a: json }
      return json
    }
    const places = ['state', 'reason', 'projection', 'operation', 'timer', 'parameter'] as const
    const holding = (place: (typeof places)[number], json: Json) => {
      const deepened = place === 'reason' ? rejectWith({ why: json }) : { deep: true, held: place === 'state' ? json : 1 }
      return declare({
        state: Schema.Struct({ deep: Schema.Boolean, held: Schema.Json }),
        flags: Schema.Boolean,
        inbound: Schema.TaggedStruct('Deepen', {}),
        internal: Schema.TaggedStruct('Done', { json: Schema.Json }),
        operation: Schema.TaggedStruct('Work', { json: Schema.Json }),
        rejection: Schema.Struct({ why: Schema.Json }),
        projection: Schema.Json,
      })({
        name: 'Deep',
        keys: ['alarm', 'work', keyWithParameter('line', Schema.Json)],
        init: (deep) => (deep ? deepened : { deep, held: 1 }),
        update: () => () => deepened,
        work: ({ deep }) => ({
          ...(deep && place === 'operation' ? { work: { _tag: 'Work', json } as const } : {}),
          ...(deep && place === 'timer' ? { alarm: timer(epoch, { _tag: 'Done', json } as const) } : {}),
          ...(deep && place === 'parameter' ? { line: [[json, { _tag: 'Work', json: 1 } as const] as const] } : {}),
        }),
        operations: { Work: operation(() => Effect.never) },
        project: ({ deep }) => (deep && place === 'projection' ? json : 1),
      })
    }
    const from = { _tag: 'Caller', sender: null } as const
    const message = { _tag: 'Deepen' } as const
    for (const place of places) {
      const outcomes = [1, 8_000, 10_000, 12_000, 14_000, 16_000, 18_000, 20_000, 22_000, 40_000].map((depth) => {
        const program = holding(place, nested(depth))
        const begun = Machine.start(program, 'd', true, began, by('creation'))._tag
        const created = Machine.start(program, 'd', false, began, by('creation'))
        if (created._tag !== 'Created') throw new Error(created._tag)
        const { outputs } = Machine.step(program, created.machine, {
          _tag: 'Receive', request: by('r'), from, message, reply: null, at: epoch,
        })
        return [begun, outputs[0]!._tag]
      })
      const begun = place === 'reason' ? 'Rejected' : 'Created'
      expect([place, outcomes[0], outcomes.at(-1)]).toEqual([place, [begun, 'Replied'], ['Defect', 'Failed']])
    }
  }, 20_000)

  test('init is given the time of the creation and who asked, as update is of a message', () => {
    const seen: Array<unknown> = []
    const program: Program<Tiny> = {
      ...tiny((message) => message, () => ({})),
      init: (_, meta) => {
        seen.push(meta)
        return { last: 'start' }
      },
    }
    const entity = { name: 'Other', id: 'o' }
    const asked = [began, { at: DateTime.add(epoch, { hours: 1 }), from: { _tag: 'Entity', entity } }] as const
    for (const meta of asked) expect(Machine.start(program, 'tiny', null, meta, by('creation'))._tag).toBe('Created')
    expect(seen).toEqual([...asked])
  })

  test('what init throws is its defect, and the creation stores nothing', () => {
    const broken = new TypeError('a bug of the program')
    const program: Program<Tiny> = {
      ...tiny((message) => message, () => ({})),
      init: () => {
        throw broken
      },
    }
    expect(Machine.start(program, 'tiny', null, began, by('creation'))).toEqual({ _tag: 'Defect', cause: broken })
  })

  test('flags init rejects create nothing, and the creator is given the reason', () => {
    const base = tiny((message) => message, () => ({}))
    const refusing = (init: Program<Tiny>['init'], rejection: Program<Tiny>['schemas']['rejection'] = Schema.String as never) => ({
      ...base,
      schemas: { ...base.schemas, rejection },
      init,
    })
    expect(Machine.start(refusing(() => rejectWith('closed' as never)), 'tiny', null, began, by('creation')))
      .toEqual({ _tag: 'Rejected', reply: { _tag: 'Rejected', reason: 'closed' as never } })
    expect(Machine.start(refusing(() => reject), 'tiny', null, began, by('creation')))
      .toEqual({ _tag: 'Rejected', reply: { _tag: 'Rejected', reason: null } })
    // A reason its schema refuses is a defect, as `update`'s is.
    const unencoded = Machine.start(
      refusing(() => rejectWith('closed' as never), Schema.Never),
      'tiny',
      null,
      began,
      by('creation'),
    )
    expect(unencoded._tag === 'Defect' && unencoded.cause instanceof InvariantDefect && unencoded.cause.reason)
      .toStartWith('the reason of the rejection does not encode')
  })

  // A retry is given the reason its storage decodes from JSON, which writes `-0` as `0`.
  test('a reason is given as a caller reads it from its JSON, -0 as 0', () => {
    const base = tiny((message) => message, () => ({}))
    const numbered: Program<Tiny> = {
      ...base,
      schemas: { ...base.schemas, rejection: Schema.Number as never },
      update: () => () => rejectWith(-0 as never),
    }
    const refused = Machine.start({ ...numbered, init: () => rejectWith(-0 as never) }, 'tiny', null, began, by('c'))
    expect(refused._tag === 'Rejected' && Object.is(refused.reply.reason, 0)).toBe(true)
    const created = Machine.start(numbered, 'tiny', null, began, by('creation'))
    if (created._tag !== 'Created') throw new Error(created._tag)
    const entity: Entity = { ...created.machine, program: numbered, replies: new Map() }
    const { outputs } = handled(entity, { _tag: 'Receive', request: by('r'), message: 'm' })
    const reply = outputs.find((output) => output._tag === 'Replied')
    expect(reply?._tag === 'Replied' && reply.reply._tag === 'Rejected' && Object.is(reply.reply.reason, 0)).toBe(true)
  })
})

describe('what a runtime writes', () => {
  const inbound = { _tag: 'Receive', request: by('r'), message: 'go' } as const

  test('a state whose projection or work does not encode to JSON is a defect, and is not stored', () => {
    for (
      const [machine, reason] of [
        // A projection the schema refuses, under an index that reads none of it.
        [
          checked(
            (message) => message,
            () => ({}),
            (state) => (state === 'go' ? 1 as never : state),
            undefined,
            index.string(() => 'any'),
          ),
          'the projection does not encode',
        ],
        // An operation the schema takes, holding a number JSON writes as `null`.
        [
          checked((message) => message, (state) => (state === 'go' ? { charge: 'unmeasured operation' } : {})),
          "the operation under 'charge' encodes to what JSON does not hold",
        ],
        // An index that is a number JSON writes as `null`, which no schema encodes.
        [
          checked(
            (message) => message,
            () => ({}),
            undefined,
            undefined,
            index.number((projection) => (projection === 'go' ? Number.POSITIVE_INFINITY : 0)) as never,
          ),
          "the index 'shown' is a number JSON does not hold",
        ],
        // An index that reads past an array's end is `undefined`, which no store writes as JSON. A scalar of another
        // type would be ordered among the strings as each database orders it.
        ...[undefined, {}, [], 1n, 1, true].map((value) =>
          [
            checked((message) => message, () => ({}), undefined, undefined, index.string((projection) =>
              projection === 'go' ? value as never : projection)),
            "the index 'shown' is neither a string nor null",
          ] as const
        ),
        // An index that is a string holding U+0000, which PostgreSQL holds in no text.
        [
          checked((message) => message, () => ({}), undefined, undefined, index.string((projection) =>
            projection === 'go' ? 'a\u0000b' : projection)),
          "the index 'shown' is a string a database does not hold",
        ],
        // An index that is a string holding a lone surrogate, which no database gives back as written.
        [
          checked((message) => message, () => ({}), undefined, undefined, index.string((projection) =>
            projection === 'go' ? '\ud800' : projection)),
          "the index 'shown' is a string a database does not hold",
        ],
        // An index past 256 bytes of UTF-8, which an entry of an index of PostgreSQL may not hold.
        [
          checked((message) => message, () => ({}), undefined, undefined, index.string((projection) =>
            projection === 'go' ? 'é'.repeat(129) : projection)),
          "the index 'shown' is a string a database does not hold",
        ],
      ] as const
    ) {
      expect(reasonOfFailure(machine, handled(machine, inbound))).toStartWith(reason)
    }
  })

  // A caller's message fails its request alone, as above. The message of an operation is stored, and would come again.
  test('an index that dies on the message of an operation, or reads what no database holds, suspends the entity', () => {
    const reads = [() => defect('the index dies'), () => 'é'.repeat(129)]
    const reasons = reads.map((read) => {
      const machine = checked(
        (message) => message,
        (state) => (state === 'start' ? { charge: 'operation' } : {}),
        undefined,
        undefined,
        index.string((projection) => (projection === 'done' ? read() : projection)),
      )
      const done = handled(machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'done' })
      expect(done.machine.stored.suspension?.on).toEqual({ _tag: 'Message' })
      expect(done.machine.stored.state).toEqual({ last: 'start' })
      return reasonOfSuspension(done)
    })
    expect(reasons).toEqual(['the index dies', "the index 'shown' is a string a database does not hold"])
  })

  // The types refuse a projection of another type than its JSON. In each of these the two sides have one type.
  test('a projection that reads otherwise than its JSON is a defect, though its schema gives it back', () => {
    const noted = <const Projection extends Schema.Codec<string | number, string | number>>(
      projection: Projection,
      shown: Projection['Type'],
    ) => {
      const base = tiny((message) => message, () => ({}))
      const program = {
        ...base,
        schemas: { ...base.schemas, projection },
        project: () => shown,
        indexes: {},
      } as unknown as Program<Tiny>
      const started = Machine.start(program, 'tiny', null, began, by('creation'))
      return started._tag === 'Defect' ? reasonOfCause(started.cause) : started._tag
    }
    const reason = 'the projection reads otherwise than its JSON'
    expect(noted(Schema.String, 'hello')).toBe('Created')
    expect(noted(Schema.StringFromBase64, 'hello')).toBe(reason)
    expect(noted(Schema.Union([Schema.NumberFromString, Schema.Number]), 1)).toBe(reason)
  })

  test('a first state that does not encode, or does not come back, stores nothing', () => {
    const base = tiny((message) => message, () => ({}))
    const Last = Schema.Struct({ last: Schema.String })
    const forgetful = Last.pipe(Schema.decodeTo(
      Schema.toType(Last),
      SchemaTransformation.transform({ decode: () => ({ last: 'gone' }), encode: (state) => state }),
    ))
    for (
      const program of [
        tiny((message) => message, () => ({ charge: 'unmeasured operation' })),
        { ...base, schemas: { ...base.schemas, state: forgetful } },
      ]
    ) expect(Machine.start(program, 'tiny', null, began, by('creation'))._tag).toBe('Defect')
  })

  // A database may hold the fields in the order it was given them, and a schema may decode them in another.
  test('a value whose fields come back in another order is admitted', () => {
    const Fields = Schema.Record(Schema.String, Schema.Int)
    const sorting = Fields.pipe(Schema.decodeTo(
      Schema.toType(Fields),
      SchemaTransformation.transform({
        decode: (fields) => Object.fromEntries(Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1))),
        encode: (fields) => fields,
      }),
    ))
    const base = tiny((message) => message, () => ({}))
    const program = {
      ...base,
      schemas: { ...base.schemas, state: sorting },
      init: () => ({ b: 1, a: 2 }),
      project: () => '',
    } as unknown as Program<Tiny>
    const created = Machine.start(program, 'tiny', null, began, by('creation'))
    expect(created._tag === 'Created' && JSON.stringify(created.machine.stored.state)).toBe('{"a":2,"b":1}')
  })

  test('a state its own schema refuses is a defect, and is not stored', () => {
    const base = checked((message) => message, () => ({}))
    // A refinement is no rule of the types: a state of the right type its schema refuses.
    const last = Schema.String.check(Schema.makeFilter((last: string) => last !== 'go' || 'a state its schema refuses'))
    const program: Program<Tiny> = {
      ...base.program,
      schemas: { ...base.program.schemas, state: Schema.Struct({ last }) },
    }
    const machine = { ...base, program }
    const transition = handled(machine, inbound)
    expect(reasonOfFailure(machine, transition)).toStartWith('the state does not encode')
    expect(transition.outputs).toEqual([expect.objectContaining({ _tag: 'Failed', request: by('r') })])
  })

  test('a reason of a rejection its schema does not encode is a defect, and no rejection is stored', () => {
    const base = checked((message) => message, () => ({}))
    // The toy's schema of the reasons is `Schema.Never`: any reason is one it refuses.
    const program: Program<Tiny> = { ...base.program, update: () => () => rejectWith('a reason' as never) }
    const machine = { ...base, program }
    const transition = handled(machine, inbound)
    expect(reasonOfFailure(machine, transition)).toStartWith('the reason of the rejection does not encode')
    expect(transition.outputs).toEqual([expect.objectContaining({ _tag: 'Failed', request: by('r') })])
  })

  // What a step stores is what the next step reads. A value that no reading gives back would leave the entity
  // answering no call, and one that comes back as another would change with nobody told.
  test('a value its schema does not give back from its JSON is a defect wherever a step stores it', () => {
    const base = tiny((message) => message, () => ({})).schemas
    /** The schema `held`, whose decoding of the value `lapses` finds throws, or gives another value. */
    const lapsing = <A>(held: Schema.Codec<A, Json>, lapses: (value: A) => boolean, other: A | null) =>
      held.pipe(Schema.decodeTo(
        Schema.toType(held),
        SchemaTransformation.transform({
          decode: (value: A): A => !lapses(value) ? value : other ?? defect('no such value'),
          encode: (value: A): A => value,
        }),
      )) as unknown as Schema.Codec<A, Json>
    const started = (schemas: Partial<Program<Tiny>['schemas']>, work: (state: string) => TinyWork, more: object = {}) => {
      const program: Program<Tiny> = { ...tiny((message) => message, work), ...more, schemas: { ...base, ...schemas } }
      const created = Machine.start(program, 'tiny', null, began, by('creation'))
      if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
      return { ...created.machine, program, replies: new Map() } satisfies Entity
    }
    const on = (state: string, work: TinyWork) => (held: string) => (held === state ? work : {})
    for (
      const [lapse, otherwise] of [
        ['encodes to what its schema does not decode: ', false],
        ['is decoded to a value that encodes otherwise', true],
      ] as const
    ) {
      const internal = lapsing(base.internal, (message) => message !== 'kept', otherwise ? 'kept' : null)
      const work = lapsing<Tiny['operation']>(base.operation, () => true, otherwise ? { _tag: 'Work', size: 2 } : null)
      const reasons = lapsing(Schema.String, () => true, otherwise ? 'another reason' : null) as never
      for (
        const [entity, what] of [
          [started({ state: lapsing(base.state, ({ last }) => last === 'go', otherwise ? { last: 'gone' } : null) }, () => ({})), 'state'],
          [started({ operation: work }, on('go', { charge: 'operation' })), "operation under 'charge'"],
          [started({ internal }, on('go', { deadline: 'timer' })), "timer under 'deadline'"],
          [started({ projection: lapsing(base.projection, (last) => last === 'go', otherwise ? 'gone' : null) }, () => ({})), 'projection'],
          [
            started({ rejection: reasons }, () => ({}), { update: () => () => rejectWith('a reason' as never) }),
            'reason of the rejection',
          ],
        ] as const
      ) expect(reasonOfFailure(entity, handled(entity, inbound))).toStartWith(`the ${what} ${lapse}`)
      const running = started({ internal }, on('start', { charge: 'operation' }), {
        operations: { Work: operation.atMostOnce(() => Effect.succeed('done'), () => 'unknown') },
      })
      const ended = stepped(running, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'done' })
      expect(ended.machine.stored.suspension?.on).toEqual({ _tag: 'Operation', key: { name: 'charge' }, incarnation: 1 })
      expect(reasonOfSuspension(ended)).toStartWith(`the message of the operation under 'charge' ${lapse}`)
      const restarted = stepped(running, { _tag: 'Restart' })
      expect(restarted.machine.stored.suspension?.on).toEqual({ _tag: 'Activation' })
      expect(reasonOfSuspension(restarted)).toStartWith(`the unknown of the operation under 'charge' ${lapse}`)
    }
  })

  // JSON holds no `-0`, so a program that told it from `0` would do one thing now and another after a crash.
  test('a step goes on with what its storage gives back: a -0 it stores is 0 to whatever it calls next', () => {
    const met: Array<readonly [string, number]> = []
    const meet = (where: string, value: number) => (met.push([where, value]), value)
    const Size = Schema.Struct({ size: Schema.Number })
    const program = declare({
      state: Size,
      flags: Schema.Null,
      inbound: Schema.TaggedStruct('Go', {}),
      internal: Schema.TaggedStruct('Done', { size: Schema.Number }),
      operation: Schema.TaggedStruct('Work', { size: Schema.Number }),
      projection: Size,
    })({
      name: 'Sized',
      keys: ['work'],
      init: () => ({ size: 1 }),
      update: (message) => () => ({ size: message._tag === 'Done' ? meet('update', message.size) : -0 }),
      work: ({ size }) => (meet('work', size) === 0 ? { work: { _tag: 'Work', size: -0 } as const } : {}),
      operations: { Work: operation(() => Effect.never) },
      project: ({ size }) => ({ size: -meet('project', size) }),
      indexes: { size: index.number(({ size }) => meet('index', size)) },
    })
    const created = Machine.start(program, 's', null, began, by('creation'))
    if (created._tag !== 'Created') throw new Error(created._tag)
    met.length = 0
    const from = { _tag: 'Caller', sender: null } as const
    const gone = Machine.step(program, created.machine, {
      _tag: 'Receive', request: by('r'), from, message: { _tag: 'Go' }, reply: null, at: epoch,
    })
    const run = gone.outputs.find((output) => output._tag === 'Started')
    if (run?._tag !== 'Started') throw new Error('no operation started')
    meet('operation', run.operation.size)
    const { key, incarnation } = run
    const ended = Machine.step(program, gone.machine, { _tag: 'Complete', key, incarnation, message: { _tag: 'Done', size: -0 } })
    Machine.step(program, ended.machine, { _tag: 'Handle', at: epoch })
    expect(new Set(met.map(([where]) => where))).toEqual(new Set(['work', 'project', 'index', 'operation', 'update']))
    expect(met.filter(([, value]) => !Object.is(value, 0))).toEqual([])
  })

  test('an operation whose message does not encode suspends the entity on the operation', () => {
    const machine = checked((message) => message, (state) => (state === 'start' ? { charge: 'operation' } : {}))
    const transition = stepped(machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 1 as never })
    expect(transition.machine.stored.suspension?.on).toEqual({ _tag: 'Operation', key: { name: 'charge' }, incarnation: 1 })
    expect(transition.machine.stored.mailbox).toEqual([])
  })

  test('an unknown that does not encode suspends the entity on the activation', () => {
    const base = tiny((message) => message, () => ({ charge: 'operation' }))
    const program: Program<Tiny> = {
      ...base,
      operations: { Work: operation.atMostOnce(() => Effect.succeed('done'), () => 1 as never) },
    }
    const created = Machine.start(program, 'tiny', null, began, by('creation'))
    if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
    const transition = stepped({ ...created.machine, program, replies: new Map() }, { _tag: 'Restart' })
    expect(transition.machine.stored.suspension?.on).toEqual({ _tag: 'Activation' })
    expect(reasonOfSuspension(transition)).toStartWith("the unknown of the operation under 'charge' does not encode")
    expect(transition.machine.stored.mailbox).toEqual([])
  })

  test('an unknown that dies at an activation suspends the entity on the activation', () => {
    const base = tiny((message) => message, () => ({ charge: 'operation' }))
    const program: Program<Tiny> = {
      ...base,
      operations: {
        Work: operation.atMostOnce(() => Effect.succeed('done'), (): string => {
          throw new Error('no unknown')
        }),
      },
    }
    const created = Machine.start(program, 'tiny', null, began, by('creation'))
    if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
    const transition = stepped({ ...created.machine, program, replies: new Map() }, { _tag: 'Restart' })
    expect(transition.machine.stored.suspension?.on).toEqual({ _tag: 'Activation' })
    expect(transition.machine.stored.mailbox).toEqual([])
  })
})

// A suspension stops the handling of messages and the timers, and the operations run to their end.
describe('what a suspension stops', () => {
  const working = (state: string): TinyWork =>
    state === 'start'
      ? { charge: 'operation', mail: 'operation', deadline: 'later timer', work: 'operation' }
      : state === 'charged'
      ? { mail: 'operation', deadline: 'later timer', work: 'operation' }
      : {}
  // The operation under `work` dies: the entity suspends on it, and the program needs no fix to resume.
  const suspended = () =>
    stepped(checked((message) => message, working), { _tag: 'Die', key: { name: 'work' }, incarnation: 4, cause: 'died' })

  test('an operation under way when the entity suspends runs to its end, and is kept at the resumption', () => {
    const died = suspended()
    expect(died.machine.stored.suspension?.on).toEqual({ _tag: 'Operation', key: { name: 'work' }, incarnation: 4 })
    // The timer leaves what runs, and the operations stay.
    expect(died.machine.running).toEqual({
      [Machine.keyText({ name: 'charge' })]: { kind: 'Operation', incarnation: 1 },
      [Machine.keyText({ name: 'mail' })]: { kind: 'Operation', incarnation: 2 },
    })
    const completed = stepped(died.machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'charged' })
    expect(completed.outputs).toEqual([{ _tag: 'Recorded', key: { name: 'charge' }, incarnation: 1 }])
    expect(completed.machine.stored.mailbox.map((envelope) => envelope.message)).toEqual(['charged'])
    expect(completed.machine.stored.suspension).toEqual(died.machine.stored.suspension)
    // Nothing is handled meanwhile.
    expect(stepped(completed.machine, { _tag: 'Handle', at }).machine).toBe(completed.machine)
    // The completion waits in the mailbox and `mail` still runs: neither is started again. The operation that died
    // starts again, and the timer is armed again.
    const resumed = stepped(completed.machine, { _tag: 'Resume' })
    expect(resumed.machine.stored.suspension).toBeNull()
    expect(resumed.outputs.flatMap((output) => (output._tag === 'Started' ? [output.key.name] : []))).toEqual(['work'])
    expect(resumed.outputs).toContainEqual(expect.objectContaining({ _tag: 'Armed', key: { name: 'deadline' }, incarnation: 3 }))
    expect(resumed.machine.running[Machine.keyText({ name: 'mail' })]).toEqual({ kind: 'Operation', incarnation: 2 })
    const after = stepped(resumed.machine, { _tag: 'Handle', at })
    expect(after.machine.stored.state).toEqual({ last: 'charged' })
    expect(after.outputs).toContainEqual(expect.objectContaining({ _tag: 'Delivered', key: { name: 'charge' }, incarnation: 1 }))
  })

  test('an operation that dies while the entity is suspended leaves the suspension as it is, and runs again once resumed', () => {
    const died = suspended()
    const again = stepped(died.machine, { _tag: 'Die', key: { name: 'charge' }, incarnation: 1, cause: 'died too' })
    expect(again.outputs).toEqual([])
    expect(again.written).toBeNull()
    expect(again.machine.stored).toEqual(died.machine.stored)
    expect(again.machine.running).toEqual({ [Machine.keyText({ name: 'mail' })]: { kind: 'Operation', incarnation: 2 } })
    const resumed = stepped(again.machine, { _tag: 'Resume' })
    const started = resumed.outputs.flatMap((output) => (output._tag === 'Started' ? [output.key.name] : []))
    expect(started.sort()).toEqual(['charge', 'work'])
  })

  test('an at-most-once operation that dies while the entity is suspended gives its unknown at the resumption', () => {
    const Work = operation.atMostOnce(() => Effect.succeed('done'), () => 'not known')
    const entity = runningBy(Work, tiny((message) => message, working))
    const died = stepped(entity, { _tag: 'Die', key: { name: 'work' }, incarnation: 4, cause: 'died' })
    const again = stepped(died.machine, { _tag: 'Die', key: { name: 'charge' }, incarnation: 1, cause: 'died too' })
    expect(again.machine.stored.mailbox).toEqual([])
    const resumed = stepped(again.machine, { _tag: 'Resume' })
    expect(resumed.outputs.filter((output) => output._tag === 'Started')).toEqual([])
    // `mail` still runs, so its outcome is not lost.
    expect(resumed.machine.stored.mailbox.map(({ key, message }) => [key.name, message]))
      .toEqual([['charge', 'not known'], ['work', 'not known']])
  })

  test('a restart keeps no operation of a suspended entity running, and the resumption starts them again', () => {
    const died = suspended()
    const restarted = stepped(died.machine, { _tag: 'Restart' })
    expect(restarted.machine.running).toEqual({})
    expect(restarted.machine.stored).toEqual(died.machine.stored)
    const resumed = stepped(restarted.machine, { _tag: 'Resume' })
    const started = resumed.outputs.flatMap((output) => (output._tag === 'Started' ? [output.key.name] : []))
    expect(started.sort()).toEqual(['charge', 'mail', 'work'])
  })
})

// A defect on an internal message suspends the entity: the work that sent the message is stored, and would send it
// again, so only a fix gets the entity past it.
describe('a fix', () => {
  const breaksOnDone = (message: string) => (message === 'done' ? defect('broken') : message)
  const charging = (state: string): TinyWork => (state === 'start' ? { charge: 'operation' } : {})

  test('a completion update dies on suspends the entity on the message, which the same program dies on again', () => {
    const machine = checked(breaksOnDone, charging)
    const died = handled(machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'done' })
    expect(died.machine.stored.suspension?.on).toEqual({ _tag: 'Message' })
    expect(died.machine.stored.mailbox.map((envelope) => envelope.message)).toEqual(['done'])
    const again = stepped(stepped(died.machine, { _tag: 'Resume' }).machine, { _tag: 'Handle', at })
    expect(again.machine.stored.suspension?.on).toEqual({ _tag: 'Message' })
  })

  test('a fixed program gets the entity past the completion it died on', () => {
    const machine = checked(breaksOnDone, charging)
    const died = handled(machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'done' })
    const resumed = resumedBy(died.machine, tiny((message) => message, charging))
    expect(resumed.machine.stored.suspension).toBeNull()
    expect(resumed.outputs.filter((output) => output._tag === 'Started')).toEqual([])
    const after = stepped(resumed.machine, { _tag: 'Handle', at })
    expect(after.machine.stored.state).toEqual({ last: 'done' })
    expect(after.outputs).toContainEqual(expect.objectContaining({ _tag: 'Delivered', key: { name: 'charge' }, incarnation: 1 }))
  })

  test('a fixed program gets the entity past the firing it died on', () => {
    const deadline = (state: string): TinyWork => (state === 'start' ? { deadline: 'timer' } : {})
    const machine = checked((message) => (message === 'rang' ? defect('broken') : message), deadline)
    const died = handled(machine, { _tag: 'Fire', key: { name: 'deadline' }, incarnation: 1 })
    expect(died.machine.stored.suspension?.on).toEqual({ _tag: 'Message' })
    const resumed = resumedBy(died.machine, tiny((message) => message, deadline))
    expect(resumed.machine.stored.suspension).toBeNull()
    expect(resumed.outputs.filter((output) => output._tag === 'Armed')).toEqual([])
    const after = stepped(resumed.machine, { _tag: 'Handle', at })
    expect(after.machine.stored.state).toEqual({ last: 'rang' })
    expect(after.outputs).toContainEqual(expect.objectContaining({ _tag: 'Delivered', key: { name: 'deadline' }, incarnation: 1 }))
  })
})

describe('the keys a program declares', () => {
  const inbound = { _tag: 'Receive', request: by('r'), message: 'go' } as const

  test('a state that holds work under a key the program does not declare is a defect', () => {
    const machine = checked((message) => message, (state) => (state === 'start' ? {} : { charg: 'operation' }))
    expect(reasonOfFailure(machine, handled(machine, inbound))).toBe(
      "the state holds work under 'charg', which the program does not declare",
    )
  })

  test('a key it does not declare is a defect even where it holds no work', () => {
    const machine = checked((message) => message, (state) => (state === 'start' ? {} : { charg: undefined } as never))
    expect(reasonOfFailure(machine, handled(machine, inbound))).toBe(
      "the state holds work under 'charg', which the program does not declare",
    )
  })

  test('a first state that holds one stores nothing', () => {
    const created = Machine.start(
      tiny((message) => message, () => ({ charg: 'operation' })),
      'tiny',
      null,
      began,
      by('creation'),
    )
    expect(created._tag).toBe('Defect')
    expect(created._tag === 'Defect' && created.cause instanceof InvariantDefect && created.cause.reason)
      .toBe("the state holds work under 'charg', which the program does not declare")
  })

  test('a deploy that stops declaring a key the state holds leaves the entity as it was', () => {
    const machine = checked((message) => message, () => ({ deadline: 'timer' }))
    const transition = stepped(machine, { _tag: 'Restart' }, { ...machine.program, keys: {} })
    expect(reasonOfSuspension(transition)).toBe(
      "the state holds work under 'deadline', which the program does not declare",
    )
    expect(transition.machine.stored).toEqual({ ...machine.stored, suspension: transition.machine.stored.suspension })
    expect(transition.machine.stored.suspension?.on).toEqual({ _tag: 'Activation' })
    expect(transition.outputs.filter((output) => output._tag === 'Armed')).toEqual([])
  })
})

// The runtime and the rehearsal fire an entity's timers by one function of the machine.
describe("the choice of an entity's next timer", () => {
  const next = (entity: Entity, until: DateTime.Utc) => Machine.nextTimer(entity, until)?.key.name

  test('is the timer due earliest, and none due later than the time', () => {
    const entity = checked((message) => message, () => ({ deadline: 'later timer', charge: 'operation', reminder: 'timer' }))
    expect(next(entity, at)).toBe('reminder')
    expect(next(entity, epoch)).toBe('reminder')
    expect(next(entity, DateTime.subtractDuration(epoch, '1 millis'))).toBeUndefined()
    const { incarnation } = Machine.nextTimer(entity, epoch)!
    const fired = stepped(entity, { _tag: 'Fire', key: { name: 'reminder' }, incarnation }).machine
    expect(fired.running['["reminder"]']).toBeUndefined()
    expect(next(fired, epoch)).toBeUndefined()
    expect(next(fired, at)).toBe('deadline')
  })

  test('is none for a Fire of a timer fired already, which writes nothing', () => {
    const entity = checked((message) => message, () => ({ reminder: 'timer' }))
    const fire = { _tag: 'Fire', key: { name: 'reminder' }, incarnation: Machine.nextTimer(entity, epoch)!.incarnation } as const
    const fired = stepped(entity, fire).machine
    expect(Machine.nextTimer(fired, at)).toBeUndefined()
    const again = stepped(fired, fire)
    expect(again.written).toBeNull()
    expect(again.outputs).toEqual([{ _tag: 'Dropped', key: fire.key, incarnation: fire.incarnation }])
  })

  // The storage reads an entity's keys in an order each dialect chooses, so the order of the stored work is no order
  // a restart keeps.
  test('is, of the timers due at one time, the one whose key comes first, whatever the order of the stored work', () => {
    expect(next(checked((message) => message, () => ({ reminder: 'timer', deadline: 'timer' })), epoch)).toBe('deadline')
    expect(next(checked((message) => message, () => ({ deadline: 'timer', reminder: 'timer' })), epoch)).toBe('deadline')
  })

  // A timer armed again leaves `running` and enters it at its end, and is ordered by its key as before.
  test('orders a timer armed again by its key', () => {
    const entity = checked(
      (message) => message,
      (state) => state === 'start' ? { deadline: 'timer', reminder: 'timer' } : { deadline: 'other timer', reminder: 'timer' },
    )
    const moved = handled(entity, { _tag: 'Receive', request: by('move'), message: 'moved' }).machine
    expect(Object.keys(moved.running)).toEqual(['["reminder"]', '["deadline"]'])
    expect(moved.running['["deadline"]']?.incarnation).not.toBe(entity.running['["deadline"]']?.incarnation)
    expect(next(moved, at)).toBe('deadline')
  })

  test('is no timer of a suspended entity', () => {
    const entity = checked(
      (message) => (message === 'rang' ? defect('broken') : message),
      () => ({ reminder: 'timer', deadline: 'later timer' }),
    )
    expect(next(entity, epoch)).toBe('reminder')
    const { incarnation } = Machine.nextTimer(entity, epoch)!
    const suspended = handled(entity, { _tag: 'Fire', key: { name: 'reminder' }, incarnation }).machine
    expect(suspended.stored.suspension).not.toBeNull()
    expect(next(suspended, at)).toBeUndefined()
  })
})

describe('the runners a program gives', () => {
  const inbound = { _tag: 'Receive', request: by('r'), message: 'go' } as const
  // A cast lets a program through with no runner for an operation it holds: the machine admits none.
  const unrun = (program: Program<Tiny>): Program<Tiny> => ({
    ...program,
    operations: {} as Program<Tiny>['operations'],
  })
  const missing = "the state holds the operation 'Work' under 'charge', which the program has no runner for"

  test('a state that holds an operation the program has no runner for is a defect, and starts nothing', () => {
    const machine = checked((message) => message, (state) => (state === 'start' ? {} : { charge: 'operation' }))
    const unrunning = { ...machine, program: unrun(machine.program) }
    expect(reasonOfFailure(unrunning, handled(unrunning, inbound))).toBe(missing)
  })

  test('a first state that holds one stores nothing', () => {
    const created = Machine.start(
      unrun(tiny((message) => message, () => ({ charge: 'operation' }))),
      'tiny',
      null,
      began,
      by('creation'),
    )
    expect(created._tag === 'Defect' && created.cause instanceof InvariantDefect && created.cause.reason)
      .toBe(missing)
  })

  test('a deploy with no runner for an operation under way leaves the entity as it was', () => {
    const machine = checked((message) => message, () => ({ charge: 'operation' }))
    const transition = stepped(machine, { _tag: 'Restart' }, unrun(machine.program))
    expect(reasonOfSuspension(transition)).toBe(missing)
    expect(transition.machine.stored).toEqual({ ...machine.stored, suspension: transition.machine.stored.suspension })
    expect(transition.machine.stored.suspension?.on).toEqual({ _tag: 'Activation' })
    expect(transition.outputs.filter((output) => output._tag === 'Started')).toEqual([])
  })

  test('a timer needs no runner', () => {
    const machine = checked((message) => message, () => ({ deadline: 'timer' }))
    const transition = stepped(machine, { _tag: 'Restart' }, unrun(machine.program))
    expect(transition.machine.stored.suspension).toBeNull()
    expect(transition.outputs.map((output) => output._tag)).toEqual(['Armed'])
  })
})

describe('a suspended entity', () => {
  const accepted = { _tag: 'Accepted' } as const
  const reminder = { name: 'reminder' }
  // Accepts any message, and dies on its timer's firing.
  const dying = () => checked((message) => (message === 'rang' ? defect('bug') : message), () => ({ reminder: 'timer' }))
  const suspended = () => {
    const answered = handled(dying(), { _tag: 'Receive', request: by('first'), message: 'ok' })
    return handled(answered.machine, { _tag: 'Fire', key: reminder, incarnation: 1 }).machine
  }
  const fix = (machine: Entity) => ({ ...machine.program, update: (message: string) => () => ({ last: message }) })

  test('gives the replies it stored, and answers anything else Suspended', () => {
    const machine = suspended()
    expect(stepped(machine, { _tag: 'Receive', request: by('first'), message: 'ok' }).outputs)
      .toEqual([expect.objectContaining({ _tag: 'Repeated', request: by('first'), reply: { _tag: 'Accepted' } })])
    expect(stepped(machine, { _tag: 'Receive', request: by('third'), message: 'ok' }).outputs)
      .toEqual([expect.objectContaining({ _tag: 'Replied', request: by('third'), reply: { _tag: 'Suspended' } })])
    expect(stepped(machine, { _tag: 'Create', request: by('creation') }).outputs)
      .toEqual([expect.objectContaining({ _tag: 'CreationReplied', request: by('creation'), reply: { _tag: 'Created' } })])
  })

  test('stores nothing of a message it answers Suspended, which is a new request once it is resumed', () => {
    const machine = suspended()
    const refused = stepped(machine, { _tag: 'Receive', request: by('third'), message: 'later' })
    expect(refused.machine).toBe(machine)
    expect(refused.written).toBeNull()
    expect(refused.machine.stored.mailbox).toBe(machine.stored.mailbox)
    const resumed = resumedBy(refused.machine, fix(machine))
    const again = stepped(resumed.machine, { _tag: 'Receive', request: by('third'), message: 'later' })
    expect(again.outputs).toContainEqual(expect.objectContaining({ _tag: 'Replied', request: by('third'), reply: accepted }))
    expect(again.machine.stored.state).toEqual({ last: 'later' })
  })

  // The program is not the machine's: a fix is deployed, and the resumption is stepped by it.
  test('stays as it was through the deploy of a fix, and is resumed by the program deployed', () => {
    const machine = suspended()
    const deployed = stepped(machine, { _tag: 'Restart' }, fix(machine))
    expect(deployed.machine.stored).toBe(machine.stored)
    expect(deployed.outputs).toEqual([])
    expect(deployed.written).toBeNull()
    // Resumed by the program that died on it, it dies on it again; by the one deployed, it handles it.
    const again = stepped(stepped(machine, { _tag: 'Resume' }).machine, { _tag: 'Handle', at })
    expect(again.machine.stored.suspension?.on).toEqual({ _tag: 'Message' })
    const resumed = stepped(deployed.machine, { _tag: 'Resume' })
    expect(stepped(resumed.machine, { _tag: 'Handle', at }).machine.stored.state).toEqual({ last: 'rang' })
  })

  test('resumed with a fixed program, handles the message it died on', () => {
    const machine = suspended()
    const resumed = resumedBy(machine, fix(machine))
    const transition = stepped(resumed.machine, { _tag: 'Handle', at })
    expect(transition.machine.stored.state).toEqual({ last: 'rang' })
    expect(transition.outputs).toContainEqual(expect.objectContaining({ _tag: 'Delivered', key: reminder, incarnation: 1 }))
  })

  test('stays suspended when the fixed program dies on its state', () => {
    const machine = suspended()
    const broken = new Error('broken')
    const resumed = resumedBy(machine, {
      ...machine.program,
      work: () => {
        throw broken
      },
    })
    expect(resumed.machine.stored.suspension).toEqual({ cause: broken, on: { _tag: 'Message' } })
    expect(resumed.machine.running).toEqual({})
  })
})

// A runtime passivates an entity as a restart: its timers wait in the stored work while it is unloaded.
describe('passivation', () => {
  test('a restart with only timers under way arms them again, in their incarnations, and changes nothing stored', () => {
    const machine = checked((message) => message, () => ({ deadline: 'later timer', reminder: 'timer' }))
    const transition = stepped(machine, { _tag: 'Restart' })
    expect(transition.machine.stored).toEqual(machine.stored)
    expect(transition.machine.running).toEqual(machine.running)
    expect(transition.outputs).toEqual([
      { _tag: 'Armed', key: { name: 'deadline' }, incarnation: 1, timer: timer(at, 'rang') },
      { _tag: 'Armed', key: { name: 'reminder' }, incarnation: 2, timer: timer(epoch, 'rang') },
    ])
  })
})

describe('a new program', () => {
  /** Restarts the entity with a program whose work on each state is `work`: a deploy. */
  const deployed = (machine: Entity, work: (state: string) => TinyWork) =>
    stepped(machine, { _tag: 'Restart' }, tiny((message) => message, work))

  test('restarts an operation it keeps equal under the same key', () => {
    const machine = checked((message) => message, () => ({ charge: 'operation' }))
    const transition = deployed(machine, () => ({ charge: 'operation' }))
    expect(transition.outputs).toContainEqual(
      expect.objectContaining({ _tag: 'Started', key: { name: 'charge' }, incarnation: 1 }),
    )
  })

  test('keeps an operation that differs only by what its schema does not store', () => {
    const machine = checked((message) => message, () => ({ charge: 'operation' }))
    const transition = deployed(machine, () => ({ charge: 'annotated operation' }))
    expect(transition.machine.stored.suspension).toBeNull()
    expect(transition.outputs).toContainEqual(
      expect.objectContaining({ _tag: 'Started', key: { name: 'charge' }, incarnation: 1 }),
    )
  })

  test('returning a key whose work was delivered starts new work, under a new key', () => {
    const machine = checked((message) => message, (state) => (state === 'start' ? { charge: 'operation' } : {}))
    const delivered = handled(machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'charged' })
    const transition = deployed(delivered.machine, () => ({ charge: 'operation' }))
    expect(transition.outputs).toContainEqual(
      expect.objectContaining({ _tag: 'Started', key: { name: 'charge' }, incarnation: 2 }),
    )
  })

  test('a timer it changes is armed again, as new work', () => {
    const machine = checked((message) => message, () => ({ deadline: 'timer' }))
    const transition = deployed(machine, () => ({ deadline: 'later timer' }))
    expect(transition.outputs).toContainEqual(
      expect.objectContaining({ _tag: 'Armed', key: { name: 'deadline' }, incarnation: 2, timer: timer(at, 'rang') }),
    )
  })

  test('a timer whose message alone it changes is armed again, as new work', () => {
    const machine = checked((message) => message, () => ({ deadline: 'timer' }))
    const transition = deployed(machine, () => ({ deadline: 'other timer' }))
    expect(transition.outputs).toContainEqual(
      expect.objectContaining({ _tag: 'Armed', key: { name: 'deadline' }, incarnation: 2, timer: timer(epoch, 'rang again') }),
    )
  })

  test('changing or dropping an operation under way is a defect, and the entity stays as it was', () => {
    const machine = checked((message) => message, () => ({ charge: 'operation' }))
    const changed = deployed(machine, () => ({ charge: 'larger operation' }))
    expect(reasonOfSuspension(changed)).toBe("the program changed the operation under 'charge' before its completion")
    expect(changed.machine.stored).toEqual({ ...machine.stored, suspension: changed.machine.stored.suspension })
    expect(changed.machine.stored.suspension?.on).toEqual({ _tag: 'Activation' })
    expect(changed.outputs.filter((output) => output._tag === 'Started')).toEqual([])
    const dropped = deployed(machine, () => ({}))
    expect(reasonOfSuspension(dropped)).toBe("the program dropped the operation under 'charge' before its completion")
  })

  test('a droppable operation under way may be changed or dropped by a new program', () => {
    const machine = droppable((message) => message, () => ({ charge: 'operation' }))
    const by = (work: (state: string) => TinyWork) => {
      const base = tiny((message) => message, work)
      return stepped(machine, { _tag: 'Restart' }, {
        ...base,
        operations: { Work: operation.droppable(() => Effect.succeed('done')) },
      })
    }
    const changed = by(() => ({ charge: 'larger operation' }))
    expect(changed.machine.stored.suspension).toBeNull()
    expect(changed.outputs).toContainEqual(expect.objectContaining({ _tag: 'Started', key: { name: 'charge' }, incarnation: 2 }))
    const dropped = by(() => ({}))
    expect(dropped.machine.stored.suspension).toBeNull()
    expect(dropped.outputs.filter((output) => output._tag === 'Started')).toEqual([])
    // A program that delivers it otherwise starts it as the delivery it now declares, as new work: the one stopped
    // acted on nothing, and another delivery is another run.
    const delivered = deployed(machine, () => ({ charge: 'operation' }))
    expect(delivered.machine.stored.suspension).toBeNull()
    expect(delivered.machine.stored.keys[Machine.keyText({ name: 'charge' })]).toMatchObject({ incarnation: 2, delivery: 'Idempotent' })
    expect(delivered.outputs).toContainEqual(expect.objectContaining({ _tag: 'Started', key: { name: 'charge' }, incarnation: 2 }))
    expect(delivered.written?.ended).toEqual([{ key: { name: 'charge' }, incarnation: 1 }])
    // The other way is a defect: an operation delivered otherwise may have acted.
    const plain = checked((message) => message, () => ({ charge: 'operation' }))
    const declared = stepped(plain, { _tag: 'Restart' }, {
      ...plain.program,
      operations: { Work: operation.droppable(() => Effect.succeed('done')) },
    })
    expect(reasonOfSuspension(declared)).toBe(
      "the program changed how the operation under 'charge' is delivered before its completion",
    )
  })

  // An incarnation kept would be read as a run at most once that may have acted, and its `unknown` recorded.
  test('a droppable operation a new program delivers at most once starts, since it acted on nothing', () => {
    const machine = droppable((message) => message, () => ({ charge: 'operation' }))
    const base = tiny((message) => message, () => ({ charge: 'operation' }))
    const transition = stepped(machine, { _tag: 'Restart' }, {
      ...base,
      operations: { Work: operation.atMostOnce(() => Effect.succeed('done'), () => '?') },
    })
    expect(transition.machine.stored.suspension).toBeNull()
    expect(transition.outputs).toContainEqual(
      expect.objectContaining({ _tag: 'Started', key: { name: 'charge' }, incarnation: 2 }),
    )
    expect(transition.machine.stored.mailbox).toEqual([])
    // The run of the new delivery may have acted: a crash after it records its `unknown`, and runs nothing.
    const crashed = stepped(transition.machine, { _tag: 'Restart' })
    expect(crashed.outputs).toEqual([{ _tag: 'Recorded', key: { name: 'charge' }, incarnation: 2, unknown: true }])
  })

  test('a key it names otherwise is another key: a timer is armed anew, and an operation under way is dropped', () => {
    const timed = checked((message) => message, () => ({ deadline: 'timer' }))
    const armed = deployed(timed, () => ({ reminder: 'timer' }))
    expect(armed.machine.stored.suspension).toBeNull()
    expect(armed.written?.gone).toEqual([{ name: 'deadline' }])
    expect(armed.outputs).toEqual([
      expect.objectContaining({ _tag: 'Armed', key: { name: 'reminder' }, incarnation: 2 }),
    ])
    const charging = checked((message) => message, () => ({ charge: 'operation' }))
    const dropped = deployed(charging, () => ({ work: 'operation' }))
    expect(reasonOfSuspension(dropped)).toBe("the program dropped the operation under 'charge' before its completion")
    expect(dropped.outputs.filter((output) => output._tag === 'Started')).toEqual([])
  })

  test('an at-most-once operation that is new work at an activation starts: it never ran', () => {
    const machine = checked((message) => message, () => ({ deadline: 'timer' }))
    const program = machine.program
    const transition = stepped(machine, { _tag: 'Restart' }, {
      ...program,
      work: (state) => ({ ...program.work(state), mail: { _tag: 'Work', size: 1 } as const }),
      operations: { Work: operation.atMostOnce(() => Effect.succeed('done'), () => '?') },
    })
    expect(transition.outputs).toContainEqual(expect.objectContaining({ _tag: 'Started', key: { name: 'mail' }, incarnation: 2 }))
    expect(transition.machine.stored.mailbox).toEqual([])
  })

  test('changing how an operation under way is delivered is a defect', () => {
    const machine = checked((message) => message, () => ({ charge: 'operation' }))
    const program = machine.program
    const transition = stepped(machine, { _tag: 'Restart' }, {
      ...program,
      operations: { Work: operation.atMostOnce(() => Effect.succeed('done'), () => '?') },
    })
    expect(reasonOfSuspension(transition)).toBe(
      "the program changed how the operation under 'charge' is delivered before its completion",
    )
    expect(transition.outputs.filter((output) => output._tag === 'Started')).toEqual([])
  })

  test('an operation declared with its digest is started with the digest of its idempotency key', () => {
    const plain = checked((message) => message, () => ({ charge: 'operation' }))
    const program = { ...plain.program, operations: { Work: operation.digest(() => Effect.succeed('done')) } }
    const created = Machine.start(program, 'tiny', null, began, by('creation'))
    if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
    const digest = Machine.digestOf(idempotencyKey({ name: 'Tiny', id: 'tiny' }, { name: 'charge' }, 1, database))
    expect(givenTo(created.machine, { name: 'charge' })).toBe(digest)
    // A restart starts the operation again under the same digest, as the stored delivery says.
    const machine: Entity = { ...created.machine, program, replies: new Map() }
    const restarted = stepped(machine, { _tag: 'Restart' })
    expect(restarted.outputs).toMatchObject([{ _tag: 'Started', incarnation: 1 }])
    expect(givenTo(restarted.machine, { name: 'charge' })).toBe(digest)
  })

  test('declaring the digest of an operation under way is a defect, as changing its delivery is', () => {
    const machine = checked((message) => message, () => ({ charge: 'operation' }))
    const transition = stepped(machine, { _tag: 'Restart' }, {
      ...machine.program,
      operations: { Work: operation.digest(() => Effect.succeed('done')) },
    })
    expect(reasonOfSuspension(transition)).toBe(
      "the program changed how the operation under 'charge' is delivered before its completion",
    )
    expect(transition.outputs.filter((output) => output._tag === 'Started')).toEqual([])
  })

  test('a program of another name is a defect, even brought while the entity is suspended', () => {
    const machine = checked((message) => message, () => ({ charge: 'operation' }))
    const renamed = { ...machine.program, name: 'Renamed' }
    const reason = "the program 'Renamed' replaces the entity's program 'Tiny'"
    expect(reasonOfSuspension(stepped(machine, { _tag: 'Restart' }, renamed))).toBe(reason)
    const suspended = deployed(machine, () => ({ charge: 'larger operation' })).machine
    expect(reasonOfSuspension(resumedBy(suspended, renamed))).toBe(reason)
  })

  test('an entity it suspended is resumed by a program that keeps the operation', () => {
    const machine = checked((message) => message, () => ({ charge: 'operation' }))
    const suspended = deployed(machine, () => ({ charge: 'larger operation' })).machine
    const resumed = resumedBy(suspended, machine.program)
    expect(resumed.machine.stored.suspension).toBeNull()
    expect(resumed.outputs).toContainEqual(expect.objectContaining({ _tag: 'Started', key: { name: 'charge' }, incarnation: 1 }))
  })
})

/** The request named `name` of a run of an operation of another entity, which a reply is kept for. */
const ran = (program: string, name: string, incarnation = 1) =>
  ({ _tag: 'Operation', entity: { name: program, id: 'b1' }, key: { name: 'hold' }, incarnation, name }) as const

// A suspended entity stores a wait for each operation it answers `Suspended`, in the step that answers, and the
// step that takes it out of its suspension says so, for the storage to delete them.
describe('the operations a suspended entity answers', () => {
  const dying = () =>
    checked((message) => {
      if (message === 'rang') throw new Error('broken')
      return message
    }, (state) => (state === 'start' ? { deadline: 'timer' } : {}))
  const asker = { name: 'Booking', id: 'b1', key: { name: 'hold' }, incarnation: 1 }

  test('an operation answered Suspended is written as a wait, a caller is not, and the resumption wakes them', () => {
    const suspended = handled(dying(), { _tag: 'Fire', key: { name: 'deadline' }, incarnation: 1 })
    expect(suspended.machine.stored.suspension).not.toBeNull()
    expect(suspended.written?.waits).toEqual([])
    const operation = stepped(suspended.machine, { _tag: 'Receive', request: ran('Booking', 'want'), message: 'x' })
    expect(operation.outputs).toEqual([expect.objectContaining({ _tag: 'Replied', request: ran('Booking', 'want'), reply: { _tag: 'Suspended' } })])
    expect(operation.machine.stored).toBe(suspended.machine.stored)
    expect(operation.written).toMatchObject({ waits: [{ asked: asker, name: 'want' }], woken: false, handled: 0, queued: [] })
    const caller = stepped(suspended.machine, { _tag: 'Receive', request: by('s'), message: 'x' })
    expect(caller.written).toBeNull()
    const resumed = resumedBy(operation.machine, operation.machine.program)
    expect(resumed.machine.stored.suspension).toBeNull()
    expect(resumed.written).toMatchObject({ woken: true, waits: [] })
  })
})

describe('who a request belongs to', () => {
  // The boundary makes a request id unique among the callers of an entity, and the sender is stored nowhere.
  test("a caller's request is keyed by its request id alone, and holds no sender", () => {
    expect(Machine.requestKey(by('r'))).toBe('{"_tag":"Caller","id":"r"}')
    expect(Machine.requestKey({ _tag: 'Caller', id: 'r' })).toBe(Machine.requestKey(by('r')))
    // A sender a cast puts on a request is not part of it.
    expect(Machine.requestKey({ _tag: 'Caller', id: 'r', sender: 'ann' } as unknown as Request))
      .toBe(Machine.requestKey(by('r')))
  })

  // Each part of an operation's request is bounded where it enters, by its JSON, so the request always fits a key of
  // the table of replies, beside the entity's name and id. An entry of an index of PostgreSQL holds 2,704 bytes.
  test("an operation's request whose every part is at its bound is one the storage keys a row by", () => {
    const text = `${'\u0001'.repeat(42)}ab`
    expect(JSON.stringify(text)).toHaveLength(keyedBytes)
    expect(isText(text)).toBe(true)
    expect(isText(`${text}c`)).toBe(false)
    const asked: Request = {
      _tag: 'Operation',
      entity: { name: text, id: text },
      key: { name: text, parameter: text },
      incarnation: Number.MAX_SAFE_INTEGER,
      name: text,
    }
    const bytes = new TextEncoder().encode(Machine.requestKey(asked)).length
    expect(bytes + 2 * keyedBytes).toBeLessThanOrEqual(2_704)
  })

  test("a caller's request and an operation's under the same id are different requests, each answered its own reply", () => {
    const machine = checked((message) => (message === 'no' ? reject : message), () => ({}))
    const first = handled(machine, { _tag: 'Receive', request: by('k'), message: 'no' })
    const second = handled(first.machine, { _tag: 'Receive', request: ran('Booking', 'k'), message: 'yes' })
    const third = handled(second.machine, { _tag: 'Receive', request: ran('Waitlist', 'k'), message: 'go' })
    const rejected = { _tag: 'Rejected', reason: null } as const
    const accepted = { _tag: 'Accepted' } as const
    expect(first.outputs).toContainEqual(expect.objectContaining({ _tag: 'Replied', request: by('k'), reply: rejected }))
    expect(second.outputs).toContainEqual(expect.objectContaining({ _tag: 'Replied', request: ran('Booking', 'k'), reply: accepted }))
    expect(third.outputs).toContainEqual(expect.objectContaining({ _tag: 'Replied', request: ran('Waitlist', 'k'), reply: accepted }))
    expect(third.machine.stored.state).toEqual({ last: 'go' })
  })

  test('two runs of an operation are different requests, though they give the same name', () => {
    const machine = checked((message) => message, () => ({}))
    const first = handled(machine, { _tag: 'Receive', request: ran('Booking', 'hold'), message: 'one' })
    const second = handled(first.machine, { _tag: 'Receive', request: ran('Booking', 'hold', 2), message: 'two' })
    expect(second.machine.stored.state).toEqual({ last: 'two' })
  })

  // Nothing parses a request back: it is a value, the same whoever built it, with its fields in any order.
  test('a request is the same as one that encodes alike, and a retry of it gets the stored reply', () => {
    const machine = checked((message) => message, () => ({}))
    const first = handled(machine, { _tag: 'Receive', request: ran('Booking', 'hold'), message: 'one' })
    const { name, incarnation, key, entity, _tag } = ran('Booking', 'hold')
    const again = stepped(first.machine, {
      _tag: 'Receive',
      request: { name, incarnation, key, entity: { id: entity.id, name: entity.name }, _tag },
      message: 'two',
    })
    expect(again.machine).toBe(first.machine)
    expect(again.outputs.map((output) => output._tag === 'Repeated' && output.reply)).toEqual([{ _tag: 'Accepted' }])
  })

  // Two callers that send under one request id are one request: the second is answered the first one's reply.
  test('a request with a stored reply is answered by it, whatever message and sender it carries, and update is not called', () => {
    const updated: Array<string> = []
    const base = checked((message) => message, () => ({}))
    const machine: Entity = {
      ...base,
      program: {
        ...base.program,
        update: (message) => () => {
          updated.push(message)
          return message === 'no' ? reject : { last: message }
        },
      },
    }
    const rejected = { _tag: 'Rejected', reason: null } as const
    for (const [message, reply] of [['one', { _tag: 'Accepted' } as const], ['no', rejected]] as const) {
      const first = handled(machine, { _tag: 'Receive', request: by(message), message })
      updated.length = 0
      const other = stepped(first.machine, {
        _tag: 'Receive',
        request: by(message),
        from: { _tag: 'Caller', sender: 'bob' as never },
        message: 'two',
      })
      expect(other.outputs).toEqual([{ _tag: 'Repeated', request: by(message), reply }])
      expect(other.machine).toBe(first.machine)
      expect(other.written).toBeNull()
      expect(updated).toEqual([])
    }
  })

  // The machine holds no reply: what answers a retry is what storage read for it.
  test('a message is answered the reply it is given, and handled when it is given none', () => {
    const machine = checked((message) => message, () => ({}))
    const accepted = { _tag: 'Accepted' } as const
    const from = { _tag: 'Caller', sender: null } as const
    const given = Machine.step(machine.program, machine, {
      _tag: 'Receive',
      request: by('r'),
      from,
      message: 'go',
      reply: accepted,
      at,
    })
    expect(given.machine).toBe(machine)
    expect(given.outputs).toEqual([{ _tag: 'Repeated', request: by('r'), reply: accepted }])
    expect(given.written).toBeNull()
    const none = Machine.step(machine.program, machine, {
      _tag: 'Receive',
      request: by('r'),
      from,
      message: 'go',
      reply: null,
      at,
    })
    expect(none.outputs).toEqual([{ _tag: 'Replied', request: by('r'), reply: accepted }])
    expect(none.machine.stored.mailbox).toEqual([])
    expect(none.written?.queued).toEqual([])
    expect(Object.keys(none.machine.stored)).not.toContain('replies')
  })

  // The machine does not read who sent a message off its request: the event says, as the runtime was told.
  test("update is given the event's from as meta.from", () => {
    const seen: Array<unknown> = []
    const base = checked((message) => message, () => ({}))
    const machine = {
      ...base,
      program: {
        ...base.program,
        update: (message: string, meta: Parameters<Program<Tiny>['update']>[1]) => () => {
          seen.push(meta.from)
          return { last: message }
        },
      },
    }
    const froms: ReadonlyArray<Origin<null>> = [
      { _tag: 'Entity', entity: { name: 'Waitlist', id: 'w1' } },
      { _tag: 'Caller', sender: 'ann' as never },
      { _tag: 'Self' },
    ]
    for (const from of froms) handled(machine, { _tag: 'Receive', request: ran('Booking', 'hold'), from, message: 'go' })
    expect(seen).toEqual([...froms])
  })

  /** An entity whose `update` records the meta of each message it is given. */
  const telling = (work: (state: string) => TinyWork) => {
    const seen: Array<Parameters<Program<Tiny>['update']>[1]> = []
    const base = checked((message) => message, work)
    const program: Program<Tiny> = {
      ...base.program,
      update: (message, meta) => () => {
        seen.push(meta)
        return { last: message }
      },
    }
    return { machine: { ...base, program }, seen }
  }

  test("update is given Self as meta.from for the messages of the entity's own work", () => {
    const { machine, seen } = telling((state) =>
      state === 'start' ? { charge: 'operation' } : state === 'done' ? { deadline: 'timer' } : {}
    )
    const completed = handled(machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'done' })
    const incarnation = completed.machine.stored.keys[textOf('deadline')]?.incarnation ?? 0
    handled(completed.machine, { _tag: 'Fire', key: { name: 'deadline' }, incarnation })
    expect(seen.map((meta) => meta.from)).toEqual([{ _tag: 'Self' }, { _tag: 'Self' }])
  })

  // The time is read once, before update, so what update reads and what the step stores agree.
  test("update is given the step's time as meta.at, which the step's reply is kept from", () => {
    const { machine, seen } = telling((state) => (state === 'start' ? { charge: 'operation' } : {}))
    const received = DateTime.makeUnsafe(5_000)
    const reply = Machine.step(machine.program, machine, {
      _tag: 'Receive',
      request: by('r'),
      from: { _tag: 'Caller', sender: null },
      message: 'start',
      reply: null,
      at: received,
      keep: 500,
    })
    expect(reply.written?.replies.map((stored) => stored.until)).toEqual([5_500])
    const recorded = Machine.step(machine.program, reply.machine, {
      _tag: 'Complete',
      key: { name: 'charge' },
      incarnation: 1,
      message: 'done',
    })
    const handledAt = DateTime.makeUnsafe(7_000)
    Machine.step(machine.program, recorded.machine, { _tag: 'Handle', at: handledAt })
    expect(seen.map((meta) => DateTime.toEpochMillis(meta.at))).toEqual([5_000, 7_000])
  })

  // So its reply goes once that work no longer holds, which only the storage sees of another entity.
  test("a reply to another entity's operation says which work asked, and a caller's says none", () => {
    const machine = checked((message) => message, () => ({}))
    const operation = handled(machine, { _tag: 'Receive', request: ran('Booking', 'hold', 3), message: 'go' })
    expect(operation.written?.replies.map((reply) => reply.asked))
      .toEqual([{ name: 'Booking', id: 'b1', key: { name: 'hold' }, incarnation: 3 }])
    const caller = handled(machine, { _tag: 'Receive', request: by('r'), message: 'go' })
    expect(caller.written?.replies.map((reply) => reply.asked)).toEqual([null])
  })

  test('entities of two programs with the same id give their work different idempotency keys, and so do two databases', () => {
    const run = { key: { name: 'charge' }, incarnation: 1, delivery: 'Idempotent' } as const
    const given = [['Order', database], ['Booking', database], ['Order', 'another']].map(([name, database]) =>
      Machine.idempotencyKeyOf(database!, { name: name!, id: 'o-1' }, run))
    expect(given.map(String)).toEqual([
      `["Order","o-1","charge",1,"${database}"]`,
      `["Booking","o-1","charge",1,"${database}"]`,
      '["Order","o-1","charge",1,"another"]',
    ])
  })

  test('a run whose runner is given no idempotency key has none, and neither has an operation that no process started', () => {
    const given = (delivery: Machine.Delivery | undefined, incarnation: number) =>
      Machine.idempotencyKeyOf(database, { name: 'Order', id: 'o-1' }, { key: { name: 'charge' }, incarnation, delivery })
    expect((['AtLeastOnce', 'AtMostOnce', 'Droppable', undefined] as const).map((delivery) => given(delivery, 1)))
      .toEqual([null, null, null, null])
    expect([given('Idempotent', 0), given('IdempotentDigest', 0)]).toEqual([null, null])
  })
})

// A defect on an inbound message fails its request alone: nothing of it is stored, the entity is not suspended, its
// timers stay armed and its operations run, and whoever sent it is given the cause.
describe('a defect on an inbound message', () => {
  const thrown = new TypeError('thrown')
  const working = (state: string): TinyWork => (state === 'bad work' ? defect('bad work') : { charge: 'operation', deadline: 'later timer' })
  const entity = () =>
    checked(
      (message) => {
        if (message === 'throw') throw thrown
        return message === 'defect' ? defect('returned') : message
      },
      working,
      (state) => (state === 'bad project' ? defect('bad project') : state),
    )

  test('gives Failed with the request and the cause, changes nothing, writes nothing and suspends nothing', () => {
    for (const [message, reason] of [
      ['throw', 'TypeError: thrown'],
      ['defect', 'returned'],
      ['bad work', 'bad work'],
      ['bad project', 'bad project'],
    ] as const) {
      const machine = entity()
      const failed = stepped(machine, { _tag: 'Receive', request: by(message), message })
      expect(reasonOfFailure(machine, failed)).toBe(reason)
      expect(failed.outputs).toEqual([{ _tag: 'Failed', request: by(message), cause: causeOfFailure(failed) }])
      expect(failed.machine.stored.suspension).toBeNull()
      // The timer stays armed, and the operation runs on.
      expect(failed.machine.running).toEqual({
        [Machine.keyText({ name: 'charge' })]: { kind: 'Operation', incarnation: 1 },
        [Machine.keyText({ name: 'deadline' })]: { kind: 'Timer', incarnation: 2 },
      })
      expect(Machine.nextTimer(failed.machine, at)?.key).toEqual({ name: 'deadline' })
    }
  })

  test('stores no reply, so a retry is handled again, and the next message is handled as usual', () => {
    const machine = entity()
    const failed = stepped(machine, { _tag: 'Receive', request: by('r'), message: 'throw' })
    expect(failed.machine.replies).toEqual(new Map())
    expect(causeOfFailure(stepped(failed.machine, { _tag: 'Receive', request: by('r'), message: 'throw' }))).toBe(thrown)
    const next = stepped(failed.machine, { _tag: 'Receive', request: by('s'), message: 'ok' })
    expect(next.outputs).toEqual([{ _tag: 'Replied', request: by('s'), reply: { _tag: 'Accepted' } }])
    expect(next.machine.stored.state).toEqual({ last: 'ok' })
    const completed = handled(next.machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'done' })
    expect(completed.machine.stored.suspension).toBeNull()
    expect(completed.outputs).toContainEqual(expect.objectContaining({ _tag: 'Delivered', key: { name: 'charge' }, incarnation: 1 }))
  })

  test('fails the operation of another entity that sent it, which no wait is stored for', () => {
    const machine = entity()
    const failed = stepped(machine, { _tag: 'Receive', request: ran('Booking', 'hold'), message: 'defect' })
    expect(reasonOfFailure(machine, failed)).toBe('returned')
    expect(failed.outputs).toEqual([expect.objectContaining({ _tag: 'Failed', request: ran('Booking', 'hold') })])
  })
})

// An inbound message is never queued: the mailbox holds internal messages alone.
describe('an inbound message', () => {
  test('is handled in its own event, ahead of what the mailbox holds', () => {
    const machine = checked((message) => message, (state) => (state === 'start' ? { charge: 'operation' } : {}))
    const completed = stepped(machine, { _tag: 'Complete', key: { name: 'charge' }, incarnation: 1, message: 'done' })
    expect(completed.machine.stored.mailbox).toHaveLength(1)
    const received = stepped(completed.machine, { _tag: 'Receive', request: by('r'), message: 'start' })
    expect(received.outputs).toEqual([{ _tag: 'Replied', request: by('r'), reply: { _tag: 'Accepted' } }])
    expect(received.machine.stored.mailbox).toBe(completed.machine.stored.mailbox)
    expect(received.written).toMatchObject({ handled: 0, queued: [] })
  })

  test('is answered Suspended by a suspended entity, which leaves its mailbox as it was', () => {
    const machine = checked(
      (message) => (message === 'rang' ? defect('broken') : message),
      (state) => (state === 'start' ? { deadline: 'timer' } : {}),
    )
    const died = handled(machine, { _tag: 'Fire', key: { name: 'deadline' }, incarnation: 1 }).machine
    expect(died.stored.mailbox).toHaveLength(1)
    for (const request of [by('r'), ran('Booking', 'want')]) {
      const received = stepped(died, { _tag: 'Receive', request, message: 'go' })
      expect(received.outputs).toEqual([{ _tag: 'Replied', request, reply: { _tag: 'Suspended' } }])
      expect(received.machine.stored).toBe(died.stored)
    }
  })
})

describe('how long a reply is kept', () => {
  test("a caller's reply is kept for its keep from the step that answers it, and for ever without one", () => {
    const machine = checked((message) => message, () => ({}))
    const kept = handled(machine, { _tag: 'Receive', request: by('r'), message: 'go', keep: 500 })
    expect(kept.written?.replies.map((reply) => reply.until)).toEqual([DateTime.toEpochMillis(at) + 500])
    const forever = handled(machine, { _tag: 'Receive', request: by('r'), message: 'go' })
    expect(forever.written?.replies.map((reply) => reply.until)).toEqual([null])
  })

  test("another entity's reply has no time, whatever keep it is given: it goes with the work that asked", () => {
    const machine = checked((message) => message, () => ({}))
    const operation = handled(machine, { _tag: 'Receive', request: ran('Booking', 'hold'), message: 'go', keep: 500 })
    expect(operation.written?.replies.map((reply) => reply.until)).toEqual([null])
  })

  // A retry reads a stored reply, so a rejection that changes nothing still writes its reply.
  test('a rejection stores its reply, though it leaves the state as it was', () => {
    const machine = checked(() => reject, () => ({}))
    const rejected = handled(machine, { _tag: 'Receive', request: by('r'), message: 'go' })
    expect(rejected.machine.stored).toBe(machine.stored)
    expect(rejected.written?.replies).toEqual([
      { request: Machine.requestKey(by('r')), tag: 'Rejected', reason: null, asked: null, until: null },
    ])
    expect(rejected.written?.entity).toBeNull()
    expect(stepped(rejected.machine, { _tag: 'Receive', request: by('r'), message: 'go' }).outputs)
      .toEqual([{ _tag: 'Repeated', request: by('r'), reply: { _tag: 'Rejected', reason: null } }])
  })

  // A reply is read before its time alone, so one kept for no time is one no retry reads.
  test('a keep of 0 stores no reply: an acceptance writes no reply row, and a rejection that changes nothing writes nothing', () => {
    const accepting = checked((message) => message, () => ({}))
    const accepted = handled(accepting, { _tag: 'Receive', request: by('r'), message: 'go', keep: 0 })
    expect(accepted.outputs).toEqual([{ _tag: 'Replied', request: by('r'), reply: { _tag: 'Accepted' } }])
    expect(accepted.written?.entity).not.toBeNull()
    expect(accepted.written?.replies).toEqual([])
    const rejecting = checked(() => reject, () => ({}))
    const rejected = handled(rejecting, { _tag: 'Receive', request: by('r'), message: 'go', keep: 0 })
    expect(rejected.outputs).toEqual([{ _tag: 'Replied', request: by('r'), reply: { _tag: 'Rejected', reason: null } }])
    expect(rejected.written).toBeNull()
  })
})

describe('creation', () => {
  test('answers the request that created the entity Created, any other AlreadyExists, and stores nothing', () => {
    const machine = checked((message) => message, () => ({}))
    const create = (request: Request) => stepped(machine, { _tag: 'Create', request })
    for (const [request, reply] of [
      [by('creation'), { _tag: 'Created' }],
      // The same request id from an operation is another request.
      [ran('Booking', 'creation'), { _tag: 'AlreadyExists' }],
      [by('other'), { _tag: 'AlreadyExists' }],
    ] as const) {
      const created = create(request)
      expect(created.outputs).toEqual([{ _tag: 'CreationReplied', request, reply }])
      expect(created.machine).toBe(machine)
      expect(created.written).toBeNull()
    }
  })

  // A runtime waits for each apart: a reply to the one must not reach a caller of the other.
  test('a creation is answered apart from a message under the same request id', () => {
    const machine = checked((message) => message, () => ({}))
    expect(stepped(machine, { _tag: 'Create', request: by('creation') }).outputs)
      .toEqual([expect.objectContaining({ _tag: 'CreationReplied', request: by('creation'), reply: { _tag: 'Created' } })])
    const sent = handled(machine, { _tag: 'Receive', request: by('creation'), message: 'go' })
    expect(sent.outputs.filter((output) => output._tag === 'Replied' || output._tag === 'CreationReplied'))
      .toEqual([expect.objectContaining({ _tag: 'Replied', request: by('creation'), reply: { _tag: 'Accepted' } })])
  })

  test('a creation is not a message: its request id may be used again to send one', () => {
    const machine = checked((message) => message, () => ({}))
    const sent = handled(machine, { _tag: 'Receive', request: by('creation'), message: 'go' })
    expect(sent.machine.stored.state).toEqual({ last: 'go' })
  })
})

describe('what an event writes', () => {
  // A step encodes what it stores, decodes it and encodes it again, and publishing compares the projections before and
  // after: what was computed is kept by the value, and written as it is.
  test('a step that changes the state projects it once, and admits it and its projection once', () => {
    const count = { projected: 0, state: 0, projection: 0 }
    const counted = (what: keyof typeof count) =>
      Schema.makeFilter(() => {
        count[what]++
        return true
      })
    const base = tiny((message) => message, () => ({}), (state) => {
      count.projected++
      return state
    })
    const program: Program<Tiny> = {
      ...base,
      schemas: {
        ...base.schemas,
        state: base.schemas.state.check(counted('state')),
        projection: base.schemas.projection.check(counted('projection')),
      },
    }
    const created = Machine.start(program, 'tiny', null, began, by('creation'))
    if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
    const machine: Entity = { ...created.machine, program, replies: new Map() }
    count.projected = count.state = count.projection = 0
    const transition = handled(machine, { _tag: 'Receive', request: by('r'), message: 'go' })
    expect(transition.written?.published).toMatchObject({ projection: 'go' })
    expect(count).toEqual({ projected: 1, state: 3, projection: 3 })
  })

  test('a step that gives the state it was given stores its reply, and neither the state nor the read model', () => {
    const base = checked((message) => message, () => ({}))
    const machine: Entity = { ...base, program: { ...base.program, update: () => (state) => state } }
    const { machine: after, written } = handled(machine, { _tag: 'Receive', request: by('r'), message: 'go' })
    expect(after.stored.state).toBe(machine.stored.state)
    expect(written).toMatchObject({ entity: null, shown: null, published: null, replies: [{ tag: 'Accepted' }] })
  })

  /** The rows of what is stored, as the machine encodes them: what a storage holds of the entity. */
  const table = (version: Program<T>, stored: Machine.Stored<T>) => {
    const written = Machine.writes(version, null, stored, null, null)
    if (written === null) throw new Error('an entity has rows')
    return {
      entity: written.entity,
      suspension: written.suspension?.on ?? null,
      keys: Object.fromEntries(written.keys.map((row) => [Machine.keyText(row.key), row])),
      incarnations: written.incarnations,
      mailbox: written.queued,
    }
  }

  type Table = ReturnType<typeof table>

  const applied = (rows: Table, written: Machine.Written): Table => ({
    entity: written.entity ?? rows.entity,
    suspension: written.suspension?.on ?? null,
    keys: Object.fromEntries(
      Object.entries({ ...rows.keys, ...Object.fromEntries(written.keys.map((row) => [Machine.keyText(row.key), row])) })
        .filter(([text]) => !written.gone.some((key) => Machine.keyText(key) === text)),
    ),
    incarnations: written.incarnations,
    mailbox: [...rows.mailbox.slice(written.handled), ...written.queued],
  })

  test('applied to the rows before the event, it gives the rows after it, and nothing when nothing changed', () =>
    property(({ trace }) => {
      for (const { program, before, after, written } of trace.slice(1)) {
        const was = table(program, before.stored)
        expect(written === null ? was : applied(was, written)).toEqual(table(program, after.stored))
      }
    }))

  // A storage gives back what a step wrote, and the machine holds none of it.
  test('a step writes the reply it answers the message it handles, and no other event writes one', () =>
    property(({ trace }) => {
      for (const { event, before, outputs, written } of trace.slice(1)) {
        const stored = outputs.flatMap((output) =>
          output._tag === 'Replied' && output.reply._tag !== 'Suspended' && handledBy(event, before, outputs) !== undefined
            ? [{
              request: Machine.requestKey(output.request),
              tag: output.reply._tag,
              reason: output.reply._tag === 'Rejected' ? output.reply.reason : null,
            }]
            : []
        )
        expect((written?.replies ?? []).map(({ request, tag, reason }) => ({ request, tag, reason })))
          .toEqual(stored)
      }
    }))

  test('it says which work ended, so that the replies to its requests go with it', () =>
    property(({ trace }) => {
      for (const { before, after, written } of trace.slice(1)) {
        const ended = Object.values(before.stored.keys)
          .filter((held) => !Machine.holds(after.stored, held.key, held.incarnation))
          .map((held) => ({ key: held.key, incarnation: held.incarnation }))
        expect(written?.ended ?? []).toEqual(ended)
      }
    }))

  test('a step publishes what callers read when it changes, with the message it handled, and nothing else does', () =>
    property(({ trace }) => {
      const [creation, ...events] = trace
      expect(creation?.written?.published).toEqual({
        kind: 'Creation',
        message: null,
        projection: keys.length,
      })
      for (const { event, program, before, after, outputs, written } of events) {
        const head = handledBy(event, before, outputs)
        const { project } = program
        const shows = head !== undefined && before.stored.state !== after.stored.state &&
          project(before.stored.state) !== project(after.stored.state)
        expect(written?.published ?? null).toEqual(
          shows
            ? {
              kind: head.kind,
              message: head.message,
              projection: project(after.stored.state),
            }
            : null,
        )
      }
    }))

  test('a step that changes the state writes the row a query reads, and only such a step', () =>
    property(({ trace }) => {
      for (const { program, before, after, written } of trace.slice(1)) {
        expect(written?.shown ?? null).toEqual(
          before.stored.state === after.stored.state
            ? null
            : { projection: program.project(after.stored.state), indexes: {} },
        )
      }
    }))
})

// A key may take a parameter, and every piece of work of an entity draws its incarnation from one counter.
describe('keys with a parameter', () => {
  // A message `+x` charges the line `x`, whose charge leaves once it completes with `charged x`. The shipment of
  // each line charged is a timer under `ship`, whose parameter `flip` writes with its properties in the other
  // order. `fee` arms or drops a timer under a key without a parameter.
  const lines = declare({
    state: Schema.Struct({ lines: Schema.Array(Schema.String), fee: Schema.Boolean, flipped: Schema.Boolean }),
    flags: Schema.Null,
    inbound: Schema.String,
    internal: Schema.String,
    operation: Schema.TaggedStruct('Charge', { line: Schema.String }),
    rejection: Schema.Never,
    sender: Schema.Null,
    projection: Schema.Number,
  })({
    name: 'Lines',
    keys: [
      'fee',
      keyWithParameter('charge', Schema.String),
      keyWithParameter('ship', Schema.Record(Schema.String, Schema.String)),
    ],
    init: () => ({ lines: [], fee: false, flipped: false }),
    update: (message) => (state) =>
      message === 'fee'
        ? { ...state, fee: !state.fee }
        : message === 'flip'
        ? { ...state, flipped: !state.flipped }
        : message.startsWith('+')
        ? { ...state, lines: [...state.lines, message.slice(1)] }
        : message.startsWith('charged ')
        ? { ...state, lines: state.lines.filter((line) => line !== message.slice('charged '.length)) }
        : state,
    work: (state) => ({
      fee: state.fee ? timer(at, 'due') : undefined,
      charge: state.lines.map((line) => [line, { _tag: 'Charge', line }] as const),
      ship: state.lines.map((line) => [state.flipped ? { box: 'one', line } : { line, box: 'one' }, timer(at, 'ship')]),
    }),
    operations: { Charge: operation(() => Effect.succeed('charged')) },
    project: (state) => state.lines.length,
    indexes: {},
  })
  type L = TypesOf<typeof lines>

  let requests = 0
  /** A message from a caller, handled as it arrives. */
  const send = (message: string): Machine.Event<L> =>
    ({ _tag: 'Receive', request: by(`r-${++requests}`), from: { _tag: 'Caller', sender: null }, message, reply: null, at })
  /** The events, stepped in order, from the creation of the entity. */
  const run = (events: ReadonlyArray<Machine.Event<L>>) => {
    const created = Machine.start(lines, 'l', null, began, by('creation'))
    if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
    let machine = created.machine
    const transitions: Array<Machine.Transition<L>> = []
    for (const event of events) {
      const transition = Machine.step(lines, machine, event)
      transitions.push(transition)
      machine = transition.machine
    }
    return { machine, transitions }
  }
  const begun = (transition: Machine.Transition<L> | undefined) =>
    (transition?.outputs ?? []).flatMap((output) =>
      output._tag === 'Started' || output._tag === 'Armed' ? [[output.key, output.incarnation]] : []
    )
  const charge = { name: 'charge', parameter: 'a' }
  const ship = { name: 'ship', parameter: { box: 'one', line: 'a' } }
  const fee = { name: 'fee' }

  test('holds a piece of work for each parameter, under the name and the encoded parameter', () => {
    const { machine, transitions } = run([send('+a'), send('+b')])
    expect(Object.values(machine.stored.keys).map((held) => held.key)).toEqual([
      charge,
      { name: 'charge', parameter: 'b' },
      ship,
      { name: 'ship', parameter: { box: 'one', line: 'b' } },
    ])
    expect(begun(transitions[1])).toEqual([
      [{ name: 'charge', parameter: 'b' }, 3],
      [{ name: 'ship', parameter: { box: 'one', line: 'b' } }, 4],
    ])
    // The key is JSON in the idempotency key, not a string of it, and a key without a parameter is its name.
    expect(String(givenTo(machine, charge))).toBe(`["Lines","l",["charge","a"],1,"${database}"]`)
    expect(String(idempotencyKey({ name: 'Lines', id: 'l' }, fee, 5, database))).toBe(`["Lines","l","fee",5,"${database}"]`)
    expect(Machine.keyOf(lines, 'charge', 'a')).toEqual(charge)
    expect(Machine.keyOf(lines, 'fee')).toEqual(fee)
  })

  // Nothing tells a key with a parameter from a name by its text, so a name may read as one.
  test('a name that reads as the JSON of a key with a parameter is a key of its own', () => {
    const bracketed = { ...lines, keys: { ...lines.keys, '["charge","a"]': null } } as unknown as Program<L>
    const work = (state: L['state']) => ({ ...lines.work(state), '["charge","a"]': timer(at, 'odd') })
    const program = { ...bracketed, work } as Program<L>
    const created = Machine.start(program, 'l', null, began, by('creation'))
    if (created._tag !== 'Created') throw created._tag === 'Defect' ? created.cause : created.reply
    const added = Machine.step(program, created.machine, send('+a'))
    expect(Object.values(added.machine.stored.keys).map((held) => held.key)).toEqual([
      charge,
      ship,
      { name: '["charge","a"]' },
    ])
  })

  test('a key that leaves loses its row, and comes back in an incarnation no run of it had', () => {
    const { machine, transitions } = run([
      send('+a'),
      send('fee'),
      { _tag: 'Complete', key: charge, incarnation: 1, message: 'charged a' },
      { _tag: 'Handle', at },
      send('fee'),
      send('+a'),
      send('fee'),
    ])
    const [added, paid, , charged, unpaid, again, repaid] = transitions
    expect(begun(added)).toEqual([[charge, 1], [ship, 2]])
    expect(begun(paid)).toEqual([[fee, 3]])
    expect(charged?.machine.stored.keys[Machine.keyText(charge)]).toBeUndefined()
    expect(charged?.written?.gone).toEqual([charge, ship])
    expect(unpaid?.written?.gone).toEqual([fee])
    expect(unpaid?.machine.stored.keys).toEqual({})
    expect(begun(again)).toEqual([[charge, 4], [ship, 5]])
    expect(begun(repaid)).toEqual([[fee, 6]])
    expect(machine.stored.incarnations).toBe(6)
    // A late message of a first run is dropped, since its incarnation is no longer the key's.
    for (const [key, incarnation] of [[charge, 1], [ship, 2], [fee, 3]] as const) {
      const late = Machine.step(lines, machine, { _tag: 'Complete', key, incarnation, message: 'charged a' })
      expect(late.outputs).toEqual([{ _tag: 'Dropped', key, incarnation }])
    }
  })

  test('a parameter is compared by its JSON: one that encodes alike keeps its work', () => {
    const { transitions } = run([send('+a'), send('flip')])
    const [added, flipped] = transitions
    expect(begun(flipped)).toEqual([])
    expect(flipped?.machine.stored.keys).toEqual(added?.machine.stored.keys)
    expect(flipped?.written?.keys).toEqual([])
  })

  // A key is its name and its parameter as stored, which the idempotency key and the requests of a run are made of.
  // So no migration reads a stored key, and a deploy that encodes a parameter otherwise holds other keys.
  test('a deploy whose key parameter encodes otherwise drops the operation under way, and arms a timer anew', () => {
    const { machine } = run([send('+a')])
    // Version 2 declares the parameter of `charge` as a struct, and charges each line under `{ line }`.
    const charged = {
      ...lines,
      keys: { ...lines.keys, charge: Schema.Struct({ line: Schema.String }) },
      work: (state: L['state']) => ({
        ...lines.work(state),
        charge: state.lines.map((line) => [{ line }, { _tag: 'Charge', line }] as const),
      }),
    } as unknown as Program<L>
    const dropped = Machine.meet(charged, machine.stored, null)
    const cause = dropped.machine.stored.suspension?.cause
    expect(cause instanceof InvariantDefect && cause.reason)
      .toBe(`the program dropped the operation under '["charge","a"]' before its completion`)
    expect(dropped.machine.stored).toEqual({ ...machine.stored, suspension: dropped.machine.stored.suspension })
    expect(begun(dropped)).toEqual([])
    // Version 2 declares the parameter of `ship`, which holds a timer, as the line alone.
    const shipped = {
      ...lines,
      keys: { ...lines.keys, ship: Schema.String },
      work: (state: L['state']) => ({
        ...lines.work(state),
        ship: state.lines.map((line) => [line, timer(at, 'ship')] as const),
      }),
    } as unknown as Program<L>
    const armed = Machine.meet(shipped, machine.stored, null)
    expect(armed.machine.stored.suspension).toBeNull()
    expect(begun(armed)).toEqual([[charge, 1], [{ name: 'ship', parameter: 'a' }, 3]])
    expect(armed.written?.gone).toEqual([ship])
  })

  test('a deploy that changes the type of a parameter and keeps its JSON keeps the work under its key', () => {
    const { machine } = run([send('+a')])
    // Version 2 reads the parameter of `charge` as a struct, and still writes it as the line's text.
    const Line = Schema.String.pipe(Schema.decodeTo(
      Schema.Struct({ line: Schema.String }),
      SchemaTransformation.transform({ decode: (line) => ({ line }), encode: ({ line }) => line }),
    ))
    const typed = {
      ...lines,
      keys: { ...lines.keys, charge: Line },
      work: (state: L['state']) => ({
        ...lines.work(state),
        charge: state.lines.map((line) => [{ line }, { _tag: 'Charge', line }] as const),
      }),
    } as unknown as Program<L>
    const kept = Machine.meet(typed, machine.stored, null)
    expect(kept.machine.stored.suspension).toBeNull()
    expect(begun(kept)).toEqual([[charge, 1], [ship, 2]])
    expect(kept.written).toBeNull()
  })

  test('a parameter its schema refuses, two that encode alike, or no list under such a key is a defect', () => {
    const work = { _tag: 'Charge', line: 'a' } as const
    const broken: ReadonlyArray<readonly [() => unknown, string]> = [
      [() => ({ charge: [[7, work]] }), "parameter of the key 'charge'"],
      // The storage keys a row by the parameter's JSON, here 257 bytes.
      [() => ({ charge: [['a'.repeat(255), work]] }), "the parameter of the key 'charge' encodes to more than 256 bytes"],
      [() => ({ charge: [['a', work], ['a', work]] }), `the state holds two pieces of work under '["charge","a"]'`],
      [() => ({ charge: work }), "the state holds no list of work under 'charge', which takes a parameter"],
      [() => ({ fee: [['a', work]] }), "the state holds what is no work under 'fee'"],
      [() => ({ charge: [['a']] }), "the state holds what is no pair of a parameter and its work under 'charge'"],
      [() => ({ charge: [['a', work, work]] }), "the state holds what is no pair of a parameter and its work under 'charge'"],
    ]
    for (const [given, reason] of broken) {
      const program = { ...lines, work: given as Program<L>['work'] }
      const created = Machine.start(program, 'l', null, began, by('creation'))
      const cause = created._tag === 'Defect' ? created.cause : null
      expect(cause instanceof InvariantDefect ? cause.reason : String(cause)).toContain(reason)
    }
  })
})

// The digests were computed apart from this code, with Python's `hashlib` and `base64.urlsafe_b64encode`: a
// digest that changed would run an operation under way again under a new key.
test('the digest of an idempotency key is the SHA-256 of its JSON, in unpadded base64url', () => {
  const of = (id: string): string => Machine.digestOf(idempotencyKey({ name: 'Order', id }, { name: 'charge' }, 1, database))
  expect(of('42')).toBe('R3SE5ENKfNKRRFrLBeA3oPAxMDwNmbYN6-DVeG2Nd78')
  expect(of('caf\u00e9 \u2713')).toBe('soEV1mCBI7ZQA7saRtPV6_bZRfIMcE1v9QIxT49HUbo')
  // JSON escapes a lone surrogate, which UTF-8 would turn into U+FFFD: two such ids keep two digests.
  expect(of('\ud800')).toBe('feG4zK6dU_DQ_lVaxJ9efuDSWXlXw-BHEJIANwPmMRU')
  expect(of('\udbff')).not.toBe(of('\ud800'))
  expect(of('x'.repeat(1000))).toMatch(/^[A-Za-z0-9_-]{43}$/)
})

// A key's text and its idempotency key are what the work under way is found by after a restart: two parameters
// that are one value must give one, and two values two.
test('a key is one text for one parameter, whatever the order of its fields, and an idempotency key one digest', () => {
  const slots = declare({
    state: Schema.Struct({}),
    flags: Schema.Null,
    inbound: Schema.Literal('Go'),
    internal: Schema.Literal('Booked'),
    operation: Schema.TaggedStruct('Book', {}),
    projection: Schema.Null,
  })({
    name: 'Slots',
    keys: [keyWithParameter('slot', Schema.Record(Schema.String, Schema.Int))],
    init: () => ({}),
    update: () => (state) => state,
    work: () => ({ slot: [] }),
    operations: { Book: operation(() => Effect.succeed('Booked' as const)) },
    project: () => null,
  })
  const field = fc.string({ unit: 'binary', maxLength: 4 })
  const parameter = fc.dictionary(field, fc.integer({ min: -3, max: 3 }), { maxKeys: 5 })
  fc.assert(
    fc.property(parameter, parameter, fc.string({ unit: 'binary' }), fc.nat(3), (left, right, id, incarnation) => {
      const reversed = Object.fromEntries(Object.entries(left).reverse())
      const text = (value: object) => Machine.keyText(Machine.keyOf(slots, 'slot', value))
      expect(text(reversed)).toBe(text(left))
      const alike = JSON.stringify(Object.entries(left).sort()) === JSON.stringify(Object.entries(right).sort())
      expect(text(left) === text(right)).toBe(alike)
      // JSON escapes a lone surrogate, so the key is text UTF-8 writes as it is, and its digest tells it apart.
      const keyed = (value: object) =>
        idempotencyKey({ name: 'Slots', id }, Machine.keyOf(slots, 'slot', value), incarnation, database)
      expect(keyed(left)).toMatch(/^[^\p{Cs}]*$/u)
      expect(Machine.digestOf(keyed(left)) === Machine.digestOf(keyed(right))).toBe(alike)
      expect(Machine.digestOf(keyed(left))).toMatch(/^[A-Za-z0-9_-]{43}$/)
    }),
    { numRuns: 2_000 },
  )
}, 60_000)

// An operation's request is found by its run and name, and what it carries is not compared. A run after a crash that
// builds another message is given the first message's reply, and the first message alone is applied.
describe("a run after a crash that sends another message under an operation's request", () => {
  const accepted = { _tag: 'Accepted' } as const
  test('is given the reply stored for the first message, which alone was applied', () => {
    const first = handled(checked((message) => message, () => ({})), { _tag: 'Receive', request: ran('Booking', 'hold'), message: 'one' })
    const again = stepped(first.machine, { _tag: 'Receive', request: ran('Booking', 'hold'), message: 'two' })
    expect(again.outputs).toContainEqual(expect.objectContaining({ _tag: 'Repeated', request: ran('Booking', 'hold'), reply: accepted }))
    expect(again.machine.stored.state).toEqual({ last: 'one' })
  })
})

describe('what a check of the machine refuses or keeps', () => {
  const entity = () => checked((message) => message, () => ({ charge: 'operation', reminder: 'timer' }))

  test('keyOf refuses a key the program does not declare', () => {
    expect(() => Machine.keyOf(entity().program, 'nothing')).toThrow("the program 'Tiny' declares no key 'nothing'")
  })

  // A test of a program reads what these throw, and `send` gives it to the caller.
  test('a call outside a step throws the defect of the program as the step fails on it, and no error around it', () => {
    const base = entity().program
    const program = { ...base, keys: { ...base.keys, line: Schema.Int } } as unknown as Program<Tiny>
    for (
      const [call, reason] of [
        [() => Machine.offered(program, 'inbound', 1 as never), 'the inbound message does not encode'],
        [() => Machine.offered(program, 'flags', 1 as never), 'the value of the flags does not encode'],
        [() => Machine.keyOf(program, 'line', 1.5), "the parameter of the key 'line' does not encode"],
        [() => Machine.candidate(program, { last: 1 as never }, at), 'the state does not encode'],
      ] as const
    ) {
      let thrown: unknown
      try {
        call()
      } catch (cause) {
        thrown = cause
      }
      expect(thrown).toBeInstanceOf(InvariantDefect)
      expect(reasonOfCause(thrown)).toStartWith(reason)
    }
  })

  // A schema writes the fields of a struct in its own order, and those of a record in the value's.
  test('two pieces of work whose JSON holds the same fields in another order are the same work', () => {
    const base = entity().program
    const tagged = {
      ...base,
      schemas: {
        ...base.schemas,
        operation: Schema.TaggedStruct('Work', { size: Schema.Number, tags: Schema.Record(Schema.String, Schema.Number) }),
      },
    } as unknown as Program<Tiny>
    const work = (tags: Readonly<Record<string, number>>) => ({ _tag: 'Work', size: 1, tags }) as unknown as Tiny['operation']
    expect(Machine.isSame(tagged, { name: 'charge' }, work({ a: 1, b: 2 }), work({ b: 2, a: 1 }))).toBe(true)
    expect(Machine.isSame(tagged, { name: 'charge' }, work({ a: 1, b: 2 }), work({ a: 1, b: 3 }))).toBe(false)
  })

  test('a resumption of an entity that is not suspended does nothing, and arms no timer again', () => {
    const before = entity()
    const resumed = stepped(before, { _tag: 'Resume' })
    expect(resumed.outputs).toEqual([])
    expect(resumed.written).toBeNull()
  })

  // A message that arrives is handled ahead of the mailbox, so it may drop a timer whose message is queued.
  test('a queued message of a timer a step dropped since is dropped, and given to no update', () => {
    const entity = checked((message) => message, (state) => state === 'drop' ? {} : { reminder: 'timer' })
    const incarnation = entity.stored.keys['["reminder"]']!.incarnation
    const fired = stepped(entity, { _tag: 'Fire', key: { name: 'reminder' }, incarnation }).machine
    expect(fired.stored.mailbox).toHaveLength(1)
    const dropped = stepped(fired, { _tag: 'Receive', request: by('drop'), message: 'drop' }).machine
    const handled = stepped(dropped, { _tag: 'Handle', at })
    expect(handled.outputs).toEqual([{ _tag: 'Dropped', key: { name: 'reminder' }, incarnation }])
    expect(handled.machine.stored.state).toEqual({ last: 'drop' })
    expect(handled.machine.stored.mailbox).toEqual([])
  })

  test('the death of an operation of another incarnation suspends nothing', () => {
    const before = entity()
    const incarnation = before.stored.keys['["charge"]']!.incarnation
    const died = stepped(before, { _tag: 'Die', key: { name: 'charge' }, incarnation: incarnation + 10, cause: 'late' })
    expect(died.outputs).toEqual([])
    expect(died.machine.stored.suspension).toBeNull()
  })
})
