/**
 * The process: what one launch holds of its entities in memory, and every way it steps one. It keeps one rule: every
 * event is one transaction that reads the entity under a lock, steps `Machine.step` from what it read, and writes. No
 * entity is held in memory. The process holds facts: the runs of the operations it started, each with its end, and the
 * entities it activated, at most `remembered` of them. Each transaction gives them to the machine, which decides.
 *
 * A step has one owner in the process, from before its transaction until the process has acted on its commit. So no two
 * steps of an entity overlap in a process, and a fact of an entity changes only under its owner, save that a run has
 * ended, which the run's own fiber records. A step performs nothing itself: it changes the facts, tells the signals,
 * and leaves each run to start or to stop as a job to its host. The runtime and a rehearsal are the two hosts. Each
 * decides only when a run lives, when a round of the timers is taken, and how long a send with no reply waits.
 */
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import type * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import * as Semaphore from 'effect/Semaphore'
import { SqlClient, SqlError } from 'effect/sql'
import * as TxRef from 'effect/TxRef'
import * as Machine from './machine.ts'
import {
  type Address,
  addressText,
  type Answer,
  checkProgram,
  type Creation,
  defect,
  Entities,
  type Flagged,
  type FlagsOf,
  idFault,
  isText,
  type Key,
  type Origin,
  originOf,
  type Piece,
  type Program,
  type Receiver,
  type Reply,
  type Request,
  requestIdFault,
  runnerOf,
  type SenderOf,
  type Types,
} from './program.ts'
import {
  batch,
  type Found,
  outside,
  passes,
  type Query,
  raise,
  type Reading,
  type Reindexed,
  Replaced,
  type Storage,
  storage,
  type Suspended,
  type Writer,
} from './storage.ts'

export { Replaced } from './storage.ts'

/**
 * An entity, as `Handle.inspect` gives it: what is stored of it, read through the migrations as a step reads it,
 * from one snapshot outside a transaction the caller left open, and at the caller's level within one.
 */
export type Inspected<T extends Types> = Readonly<{
  id: string
  state: T['state']
  /**
   * The messages queued for the entity, the next one first, each with the run of the work that sent it. Only a
   * suspended entity holds any, since an inbound message is never queued: the message it died on, and the completions
   * recorded behind it.
   */
  mailbox: ReadonlyArray<Readonly<{ _tag: 'Internal'; key: Key; incarnation: number; message: T['internal'] }>>
  /**
   * The work under way, the oldest first: each key the state holds work under, its incarnation, and the operation or
   * the timer. The operations that a process stored as it closed come last, in no order. Each has an incarnation of 0
   * until the next process starts it.
   */
  work: ReadonlyArray<Readonly<{ key: Key; incarnation: number; work: Piece<T['operation'], T['internal']> }>>
  /** The suspension, as `suspended` lists it, or null for an entity that is not suspended. */
  suspension: Suspended | null
}>

/** What an operator's `resume` did. */
export type Operated =
  /** The entity was stepped again: the message it died on is handled next, by the program deployed. */
  | Readonly<{ _tag: 'Resumed' }>
  /** The program deployed dies on the stored state too, with this cause. */
  | Readonly<{ _tag: 'StillSuspended'; cause: string }>
  | Readonly<{ _tag: 'NotSuspended' }>
  | Readonly<{ _tag: 'NotFound' }>

/** How long a caller's reply is kept from the step that answers: `millis`, a non-negative integer, or `'forever'`. */
export type Keep = Readonly<{ millis: number }> | 'forever'

/**
 * A point of an event's transaction where a test stops the process, to see what a crash there leaves. `Recorded` is
 * inside the transaction, after an event queued a message and before the message is handled. `BeforeCommit` is at the
 * transaction's end, and `AfterCommit` after the commit and before the process acts on it, where a death is a commit
 * given as failed.
 */
export type Point = 'Recorded' | 'BeforeCommit' | 'AfterCommit'

/**
 * How many entities a process remembers it activated. An entity with no operation in this process is activated by
 * the program deployed in its first transaction of the process, as after a crash. One forgotten is activated again,
 * which writes nothing where its stored work agrees with the program. So the bound costs time alone, save for an entity
 * forgotten while it is owed a step: an at-most-once operation it never started is given `unknown`, as after a crash.
 */
const remembered = 10_000

/** How many of the steps owed a round takes before it fires timers, so that many restarts hold back no timer. */
const share = 16

/**
 * The error of a call of a handle that failed for a reason that passes. The database failed it, as by a connection
 * that dropped, a server that restarts or a deadlock, and any other failure of the database is a defect. Or a newer
 * launch holds the database, and the call succeeds at its process. The call may have been applied, since the answer to
 * its commit may be what was lost. So `create` and `send` are called again under the same request id, which applies
 * them once while the reply is kept. Within a transaction the caller left open, the caller runs the whole transaction
 * again.
 */
export class Unavailable extends Data.TaggedError('Unavailable')<Readonly<{ cause: unknown }>> {
  override readonly message = 'the call failed for a reason that passes'
}

/**
 * What a caller does with one program's entities. An id that is empty or no text a database holds is the caller's
 * defect, and so is a request id that is no such text. Nothing is read or stored for a call refused. A call that writes,
 * which is `create`, `send`, `resume`, `reindex` or `expire`, is refused within a transaction of the runtime's client,
 * since it commits on a connection of its own. So is `readAfter`, whose wait would hold the connection that the step it
 * waits for may need. From the start of the closing of the scope the runtime was launched in, an operation that a call
 * stores is started by the next process. Once the scope has closed, `create`, `send` and `resume` are the caller's defect.
 *
 * Each call fails with `Unavailable` where the database failed it for a reason that passes. Where a newer launch holds
 * the database, a call that writes fails with `Unavailable` and stops the process, and `readAfter` fails so from then
 * on. The older process still serves the calls that only read what is stored.
 *
 * A request is its request id alone, among the requests to one entity. The boundary makes a request id unique among
 * the callers of an entity, as a UUID is, or as an id a caller chose is once the boundary puts the caller's identity
 * before it. The sender is given with the call and reaches `update` as `meta.from`, and nothing stores a caller's.
 */
export interface Handle<T extends Types> {
  /**
   * Creates the entity `id` with the request's `flags`, left out where the program's flags are `null`. A retry of the
   * request that created it is answered `Created`, whatever flags it carries, and any other request `AlreadyExists`.
   * Flags the program's `init` rejects are answered `Rejected`, and nothing is stored, so a retry runs `init` again.
   * A defect of the program at the creation is given to the caller, and nothing is stored.
   */
  readonly create: (
    id: string,
    request: Readonly<{ requestId: string } & FlagsOf<T> & SenderOf<T>>,
  ) => Effect.Effect<Creation<T['rejection']>, Unavailable>
  /**
   * Sends an inbound message, and gives its reply. A request under a request id that has a stored reply is answered
   * by that reply, whatever message it carries, and nothing of it is applied. The reply is kept for the `keep` of the
   * deploy, and a request stepped after that time is a new request, applied again. A defect of the program on the
   * message is given to the caller: nothing of the message is stored, the entity runs on, and a retry after a fix is
   * applied.
   */
  readonly send: (
    id: string,
    message: T['inbound'],
    request: Readonly<{ requestId: string } & SenderOf<T>>,
  ) => Effect.Effect<Answer<T['rejection']>, Unavailable>
  /** What callers read of the entity `id` now, with the step that left it, or null when there is none. */
  readonly read: (id: string) => Effect.Effect<Reading<T> | null, Unavailable>
  /**
   * What callers read of the entity `id` once its step is past `step`, the step of a reading before. The call waits
   * until then, and a `step` of 0 waits for the entity's creation. A step that leaves the projection as it was ends
   * no wait, and neither does `reindex`. The wait has no time limit. Its caller's interruption ends it, as
   * `Effect.timeout` does, and so does the closing of the scope the runtime was launched in, which interrupts the
   * caller. The call holds no connection and no lock while it waits. A `step` that is no non-negative integer is the
   * caller's defect.
   */
  readonly readAfter: (id: string, step: number) => Effect.Effect<Reading<T>, Unavailable>
  /**
   * What callers read of the entities whose indexes match, at most `query.limit` of them. A query that is no object,
   * or a limit that is no non-negative integer, is the caller's defect.
   */
  readonly query: (query: Query<T>) => Effect.Effect<ReadonlyArray<Found<T>>, Unavailable>
  /**
   * Writes the read model of every entity of the program again from its stored state, a page of entities in each
   * transaction. A step of an entity of the page waits for the transaction, or `reindex` for the step.
   */
  readonly reindex: Effect.Effect<Reindexed, Unavailable>
  /**
   * Deletes the callers' replies past their time, and what is kept for work that has ended, its replies, its answers and
   * its waits, and gives how many rows went. No step reads them again. The sweep runs it at an interval.
   */
  readonly expire: Effect.Effect<number, Unavailable>
  /** The suspended entities of the program, the longest suspended first, read from what is stored. */
  readonly suspended: Effect.Effect<ReadonlyArray<Suspended>, Unavailable>
  /**
   * What is stored of the entity `id`, read from one snapshot, or null when there is none. It steps nothing and
   * activates nothing, so an operator reads it before a `resume`.
   */
  readonly inspect: (id: string) => Effect.Effect<Inspected<T> | null, Unavailable>
  /**
   * Resumes the suspended entity `id`, and says what the resumption did. Called again after `Unavailable`, it answers
   * `NotSuspended` where the first call had resumed the entity.
   */
  readonly resume: (id: string) => Effect.Effect<Operated, Unavailable>
}

/**
 * A signal: a count of the times it was told. A wait takes its mark before it checks, and ends once a signal of the
 * mark is told again, so that what changes between the check and the wait ends the wait. `Effect.tx` wakes a fiber
 * that waits by a task of the scheduler, never on the stack of the fiber that tells.
 */
export type Signal = TxRef.TxRef<number>

const signal = (): Signal => TxRef.makeUnsafe(0)

/**
 * Runs `effect` in a transaction of its own. In an `Effect.tx` its caller holds open, what a stored step tells would be
 * dropped as that one runs again.
 */
const apart = <A>(effect: Effect.Effect<A, never, Effect.Transaction>): Effect.Effect<A> =>
  Effect.updateContext(Effect.tx(effect), (held: Context.Context<never>) => Context.omit(Effect.Transaction)(held))

export const tell = (told: Signal): Effect.Effect<void> => apart(TxRef.update(told, (count) => count + 1))

/** The counts of some signals, as a wait takes them before it checks. */
export type Mark = ReadonlyArray<readonly [signal: Signal, count: number]>

export const mark = (...signals: ReadonlyArray<Signal>): Effect.Effect<Mark> =>
  apart(Effect.forEach(signals, (told) => Effect.map(TxRef.get(told), (count) => [told, count] as const)))

/** Ends once a signal of `taken` was told after the mark was taken. */
export const moved = (taken: Mark): Effect.Effect<void> =>
  apart(Effect.flatMap(
    Effect.forEach(taken, ([told, count]) => Effect.map(TxRef.get(told), (now) => now !== count)),
    (told) => told.includes(true) ? Effect.void : Effect.txRetry,
  ))

/** What `check` gives once it gives a value, checked again once one of `signals` is told, or once `wait` ends. */
const awaiting = <A>(
  signals: ReadonlyArray<Signal>,
  check: Effect.Effect<Option.Option<A>>,
  wait: (taken: Mark) => Effect.Effect<void> = moved,
): Effect.Effect<A> =>
  Effect.flatMap(mark(...signals), (taken) =>
    Effect.flatMap(check, (found) =>
      Option.isSome(found)
        ? Effect.succeed(found.value)
        : Effect.flatMap(wait(taken), () => awaiting(signals, check, wait))))

/**
 * The wait of every call. It is refused within a transaction of the client, whose connection the step it waits for may
 * need. Once the process has stopped it gives what `stopped` says, in the place of a check that the stop made fail too.
 * It stands in its caller's region: made interruptible, it would lose the send of a finalizer.
 */
export const until = <A>(
  p: Process,
  signals: ReadonlyArray<Signal>,
  check: Effect.Effect<Option.Option<A>>,
  stopped: (phase: 'Closed' | 'Replaced') => Effect.Effect<A>,
  wait?: (taken: Mark) => Effect.Effect<void>,
): Effect.Effect<A> => {
  const unlessStopped = (otherwise: Effect.Effect<Option.Option<A>>) =>
    Effect.suspend(() => p.phase === 'Closed' || p.phase === 'Replaced' ? Effect.asSome(stopped(p.phase)) : otherwise)
  const checked = Effect.catchCause(check, (cause) => unlessStopped(Effect.failCause(cause)))
  return outside(p.sql, awaiting([p.stopped, ...signals], unlessStopped(checked), wait))
}

/** A record of facts as `change` alone may write it. */
type Open<X> = {
  -readonly [K in keyof X]: X[K] extends ReadonlyMap<infer N, infer V>
    ? Map<N, V extends ReadonlyMap<infer M, infer W> ? Map<M, W> : V>
    : X[K]
}

/**
 * Changes facts of the process in one synchronous act, and then tells the fibers that wait on them. It alone gives
 * `open`, by which a fact is written, so no fact changes in silence, and an act that opens none tells no one.
 */
const change = (
  p: Process,
  act: (open: <X extends Process | Deployment<any>>(of: X) => Open<X>) => void,
): Effect.Effect<void> =>
  Effect.uninterruptible(Effect.suspend(() => {
    const { changes, phase, deployments: { size } } = p
    act((of) => {
      ;(p as Open<Process>).changes++
      return of as unknown as Open<typeof of>
    })
    if (p.changes === changes) return Effect.void
    return tell(p.changed).pipe(
      Effect.andThen(p.phase === phase || p.phase === 'Closing' ? Effect.void : tell(p.stopped)),
      Effect.andThen(p.deployments.size === size ? Effect.void : tell(p.resumed)),
    )
  }))

export interface Deployment<T extends Types> {
  readonly program: Program<T>
  readonly storage: Storage<T>
  /** Told once a step arms a timer due before the time the waker sleeps until, or owes its entity a step. */
  readonly poked: Signal
  /**
   * The time the waker sleeps until, in milliseconds. It is null while a round reads what is due and fires it, and
   * where the waker waits for a signal alone, so that every timer armed then tells `poked`.
   */
  next: number | null
  /** The id a round reads the due timers past, so that the first entities by id hold back no other. */
  cursor: string
  /** What the rounds fired and read as due since the one that read the first page. */
  pass: { fired: number; ready: number }
  /** The entities whose step or fire died, as on a row no migration reads, each with what it died of. */
  readonly passed: ReadonlyMap<string, Cause.Cause<never>>
  /**
   * The entities a round owes a step: those whose step's commit was given as failed, which may have stored a run to
   * start or to stop, and those the deploy read as holding an operation. One leaves at its next commit, whoever
   * began the step, since the entity's owner orders its steps. Each has the time from which a round takes the step,
   * in milliseconds, which is `retry` after a step that failed in the database.
   */
  readonly owed: ReadonlyMap<string, number>
  /** The entities the deploy read as holding an operation, or null until a round has read them. */
  readonly restarts: ReadonlySet<string> | null
}

/**
 * A run of an operation the process holds, from the commit that stores it until a committed step has recorded its
 * end. The fiber is null until the host starts one, and for ever in a rehearsal. `end` is the event the run ended
 * with, and null while it runs. `outputs` is what the machine gave for that end, once a step that stepped it commits.
 * `stuck` says that the step of the end died. The process goes on holding the run, since the machine starts again an
 * operation that no run is held of, and no wait counts it.
 */
export interface Held {
  readonly key: Key
  readonly incarnation: number
  /** How the operation is delivered: a drain waits for an at-most-once run. */
  readonly delivery: Machine.Delivery | undefined
  fiber: Fiber.Fiber<void> | null
  end: Machine.Event<any> | null
  stuck: boolean
  outputs: ReadonlyArray<Machine.Output<any>> | null
}

export type Started<T extends Types> = Extract<Machine.Output<T>, Readonly<{ _tag: 'Started' }>>

/** What a committed step leaves to the host of the process: a run to start, or the fiber of a run dropped to stop. */
export type Job =
  | Readonly<{ _tag: 'Start'; d: Deployment<any>; id: string; started: Started<any>; run: Held }>
  | Readonly<{ _tag: 'Stop'; fiber: Fiber.Fiber<void> }>

/** What the process holds of an entity while a step or a reading that waits holds it. */
type Entity = {
  /** The owner of the entity's steps: one step at a time, from before its transaction until it has acted. */
  readonly owner: Semaphore.Semaphore
  /** Told once a step of the entity commits another projection, or commits after a commit given as failed. */
  readonly published: Signal
  /** How many steps and readings hold the entity. */
  holders: number
}

export interface Process {
  readonly sql: SqlClient.SqlClient
  /** The number the launch raised the database's to. A step that reads a higher one is a newer launch's to do. */
  readonly launch: number
  readonly retry: number
  /** The time, as the host counts it. */
  readonly now: Effect.Effect<DateTime.Utc>
  readonly probe: (point: Point, entity: Address) => Effect.Effect<void>
  /**
   * Takes a job from a committed step, in the step's own synchronous act: it queues the job, and performs nothing. The
   * act may drop a run after its job to start, and `ran` then calls no runner.
   */
  readonly perform: (job: Job) => void
  /** Hears what a committed step gave, whoever began it, in the act that makes it facts of the process. */
  readonly stepped: (entity: Address, program: Program<any>, outputs: ReadonlyArray<Machine.Output<any>>) => void
  /** Hears that a round passed an entity over, as its step or its fire died, in the act that makes it a fact. */
  readonly passed: (entity: Address, cause: Cause.Cause<never>) => void
  /** Interrupts the fibers of the process, and waits for none: the fiber that calls it may be one of them. */
  readonly stop: () => void
  // The types of each deployment are those of its program, which a map by name cannot say.
  readonly deployments: ReadonlyMap<string, Deployment<any>>
  /** The runs of operations this process holds, by entity and by run. */
  readonly operations: ReadonlyMap<string, ReadonlyMap<string, Held>>
  /** How many facts `change` opened. It rises in the act itself, before any signal, for a check that takes time. */
  readonly changes: number
  /**
   * The entities this process activated, the most recently stepped last, at most `remembered` of them. A set keeps
   * the order of its additions, which is all the bound needs: Effect's `Cache` computes its values by an effect.
   */
  readonly activated: Set<string>
  /** The owner and the signal of each entity that a step or a reading holds, and of no other. */
  readonly entities: Map<string, Entity>
  /**
   * Told by `change` as a fact changes, and as a round ends, which may have fired what was due in the database. It is
   * what `settled`, a drain and a deploy wait on.
   */
  readonly changed: Signal
  /** Told when an entity is resumed or a program deployed: what a sender's retry waits on. */
  readonly resumed: Signal
  /** Told when the process stops, closed or replaced: what ends a reading that waits. */
  readonly stopped: Signal
  /**
   * `Closing` from the start of the closing, which refuses a deploy and starts no operation. `Closed` refuses a step and
   * a wait too. `Replaced` refuses a deploy and a wait, from the step that read the number of a newer launch.
   */
  readonly phase: typeof phases[number]
}

/** Whether the process has stopped, closed or replaced: it holds no run, acts on no commit and forks no fiber. */
export const isStopped = ({ phase }: Process): boolean => phase === 'Closed' || phase === 'Replaced'

/** A process with no deployment, which holds the database from then on: it takes the number of a launch. */
export const make = (
  given: Pick<Process, 'sql' | 'retry' | 'now' | 'probe' | 'perform' | 'stepped' | 'passed' | 'stop'>,
): Effect.Effect<Process> => Effect.map(Effect.provideService(raise, SqlClient.SqlClient, given.sql), (launch) => ({
  ...given,
  launch,
  deployments: new Map(),
  operations: new Map(),
  changes: 0,
  activated: new Set(),
  entities: new Map(),
  changed: signal(),
  resumed: signal(),
  stopped: signal(),
  phase: 'Running',
}))

/** The run the process holds of `entity` under `key` in `incarnation`, or undefined. */
export const runOf = (p: Process, entity: Address, key: Key, incarnation: number): Held | undefined =>
  p.operations.get(addressText(entity))?.get(Machine.runText({ key, incarnation }))

/** The runs the process holds of `entity`. */
const runsOf = (p: Process, entity: Address) => [...(p.operations.get(addressText(entity))?.values() ?? [])]

/** Whether the process holds `run`, and not a run started again under its name. */
export const holds = (p: Process, entity: Address, run: Held) => runOf(p, entity, run.key, run.incarnation) === run

/** Owes the entity `id` a step from `at`, behind every other, so that one that goes on failing holds back none. */
const owe = ({ owed }: Open<Deployment<any>>, id: string, at: number): void => {
  owed.delete(id)
  owed.set(id, at)
}

/** Forgets a run that the process holds of `entity`, as its owner alone may. */
const release = ({ operations }: Open<Process>, address: string, held: Held) => {
  const runs = operations.get(address)
  if (runs?.delete(Machine.runText(held)) === true && runs.size === 0) operations.delete(address)
}

/** Remembers that the process activated the entity, and forgets the one stepped least recently past the bound. */
const remember = (p: Process, address: string) => {
  p.activated.delete(address)
  p.activated.add(address)
  if (p.activated.size <= remembered) return
  const oldest = p.activated.values().next()
  if (oldest.done !== true) p.activated.delete(oldest.value)
}

/** What an event's transaction is given: the entity as it read it, and how to step an event of it. */
export interface Transaction<T extends Types> {
  /** The entity as the transaction read it and as its events left it, or null where none is stored. */
  machine: Machine.Machine<T> | null
  /** The time of the transaction, read once. */
  readonly now: DateTime.Utc
  /** Whether the process was closing as the transaction began, and so starts no operation of what it stores. */
  readonly closing: boolean
  /** What writes in the transaction. */
  readonly to: Writer<T>
  /** What the machine gave for the events stepped so far. */
  readonly outputs: Array<Machine.Output<T>>
  /**
   * Steps an event and writes what it gives, then handles the mailbox until it is empty or the entity is suspended.
   * It gives the entity as the event left it, before the mailbox was handled.
   */
  readonly apply: (event: Machine.Event<T>) => Effect.Effect<Machine.Machine<T>>
  /** Writes the entity a creation started. */
  readonly created: (started: Extract<Machine.Start<T>, Readonly<{ _tag: 'Created' }>>) => Effect.Effect<void>
}

/**
 * One step of the entity `id`: its owner, one transaction, and then what the process does for what the transaction
 * stored. The wait for the owner is the caller's to give up. From the owner on, the step is one region no interruption
 * divides, so that a caller that gives up after the commit still leaves the stored operations to run. A call within a
 * transaction of the client is refused before the wait, since the step that owns the entity may need its connection.
 */
export const step = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  body: (tx: Transaction<T>) => Effect.Effect<A>,
): Effect.Effect<A> =>
  outside(p.sql, held(p, d, id, (entity) => entity.owner.withPermit(Effect.uninterruptible(owned(p, d, id, entity, body)))))

/**
 * Runs `use` with what the process holds of the entity `id`, which it holds until `use` ends, however it ends.
 * Effect's `RcMap` holds by key too, but in a scope: its map closes with that scope, and a `get` after the closing
 * interrupts its caller, where a step of a closed process is a defect.
 */
const held = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  use: (entity: Entity) => Effect.Effect<A>,
): Effect.Effect<A> => {
  const address = addressText({ name: d.program.name, id })
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const entity = p.entities.get(address) ?? { owner: Semaphore.makeUnsafe(1), published: signal(), holders: 0 }
      entity.holders++
      p.entities.set(address, entity)
      return entity
    }),
    use,
    (entity) => Effect.sync(() => void (--entity.holders === 0 && p.entities.delete(address))),
  )
}

/**
 * The entity `id` as it is stored, with the runs the process holds of it, or null where none is stored. It is read under
 * the entity's owner. Between a commit and the act on it, the two would be of two moments.
 */
export const machineOf = <T extends Types>(p: Process, d: Deployment<T>, id: string) =>
  held(p, d, id, ({ owner }) =>
    owner.withPermit(Effect.map(d.storage.load(id), (stored) =>
      stored === null ? null : Machine.heldBy(stored, runsOf(p, { name: d.program.name, id })))))

/** A transaction of the process that writes, through the gate of the storage. A process the gate refuses stops. */
const writing = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string | null,
  body: (to: Writer<T>) => Effect.Effect<A>,
): Effect.Effect<A> => Effect.catch(d.storage.writing(p.launch, id, body), () => replaced(p))

/**
 * The step of the entity `id` under its owner. The transaction takes the entity's lock in the database as it begins,
 * which holds off another process, and reads the time and the entity. The time is read after the lock, so that a
 * transaction that waited steps at the time it holds the entity.
 *
 * The transaction first gives `Machine.meet` what the process holds of the entity: its runs, or that it has not
 * activated the entity, where it holds no run of it and does not remember it, and whether the process is closing. The
 * machine activates the entity where those facts ask for it. The transaction then steps each end the process recorded,
 * and runs `body`.
 *
 * The facts change after the commit alone, in one synchronous act, and stay the entity's owner's until then. A
 * transaction that failed changes none. A commit given as failed may have committed, so its entity is owed a step,
 * which reads what is stored and gives the machine the facts as they were.
 */
const owned = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  mine: Entity,
  body: (tx: Transaction<T>) => Effect.Effect<A>,
): Effect.Effect<A> =>
  Effect.suspend(() => {
    // The process goes on with nothing of what this step would store, and tells no reading that waits of it.
    if (p.phase === 'Closed') return defect('the runtime has closed, and steps no entity')
    const entity: Address = { name: d.program.name, id }
    const address = addressText(entity)
    const runs = runsOf(p, entity)
    const outputs: Array<Machine.Output<T>> = []
    const ended = new Map<Held, ReadonlyArray<Machine.Output<T>>>()
    let woken = false
    let published = false
    let reached = false // A failure once the transaction reached its commit is a commit given as failed.
    let stored: Machine.Stored<T> | null = null
    const stepped = (to: Writer<T>) => Effect.gen(function*() {
      const now = yield* p.now
      const millis = DateTime.toEpochMillis(now)
      // Read under the owner, for which a drain waits, and once the transaction holds its connection and its lock, so
      // that a step that waited for them while the process closed starts nothing either.
      const closing = p.phase !== 'Running'
      const write = (moved: Machine.Transition<T>) =>
        Effect.gen(function*() {
          tx.machine = moved.machine
          for (const output of moved.outputs) outputs.push(output)
          if (moved.written !== null) yield* to.write(id, moved.written, millis)
          if (moved.written?.woken === true) woken = true
          if (moved.written !== null && moved.written.published !== null) published = true
          return moved.machine
        })
      /** Writes what `moved` gives, then handles the mailbox until it is empty or the entity is suspended. */
      const settled = (moved: Machine.Transition<T>) =>
        Effect.gen(function*() {
          const after = yield* write(moved)
          let machine = after
          while (machine.stored.suspension === null && machine.stored.mailbox.length > 0) {
            yield* p.probe('Recorded', entity)
            machine = yield* write(Machine.step(d.program, machine, { _tag: 'Handle', at: now }))
          }
          return after
        })
      const tx: Transaction<T> = {
        machine: null,
        now,
        closing,
        to,
        outputs,
        apply: (event) =>
          Effect.suspend(() =>
            tx.machine === null
              ? Effect.die(new Error(`an event of '${id}', which is not stored`))
              : settled(Machine.step(d.program, tx.machine, event))
          ),
        created: (started) => Effect.asVoid(write(started)),
      }
      const read = yield* d.storage.load(id)
      if (read !== null) {
        const facts = runs.length === 0 && !p.activated.has(address) ? null : runs
        yield* settled(Machine.meet(d.program, read, facts, closing))
        for (const run of runs) {
          if (run.end === null) continue
          const from = outputs.length
          yield* tx.apply(run.end)
          ended.set(run, outputs.slice(from))
        }
      }
      const result = yield* body(tx)
      stored = (tx.machine as Machine.Machine<T> | null)?.stored ?? null
      yield* p.probe('BeforeCommit', entity)
      reached = true
      return result
    })
    // The caller of a commit given as failed may never step the entity again, so a round owes it a step.
    const lost = Effect.suspend(() => {
      if (!reached) return Effect.void
      return Effect.andThen(change(p, (open) => owe(open(d), id, 0)), tell(d.poked))
    })
    // What the process does for what the transaction stored is one synchronous act, so that no other fiber changes
    // the process between a check and the change it guards. It starts and stops no fiber: its host does.
    const acted = Effect.suspend(() => {
      // The work of a process that stopped is the next one's, which reads what is stored.
      if (isStopped(p)) return Effect.void
      remember(p, address)
      const told = new Set<Signal>()
      const act = change(p, (open) => {
        // The ends the transaction stepped are stored, so the process forgets their runs.
        for (const [run, given] of ended) {
          run.outputs = given
          release(open(p), address, run)
        }
        for (const output of outputs) {
          if (output._tag === 'Started') {
            const delivery = runnerOf(d.program, output.operation)?.delivery
            const run: Held = { key: output.key, incarnation: output.incarnation, delivery, fiber: null, end: null, stuck: false, outputs: null }
            const { operations } = open(p)
            const holding = operations.get(address) ?? new Map<string, Held>()
            operations.set(address, holding.set(Machine.runText(run), run))
            p.perform({ _tag: 'Start', d, id, started: output, run })
          } else if (output._tag === 'Armed') {
            const at = DateTime.toEpochMillis(output.timer.at)
            if (d.next === null || at < d.next) told.add(d.poked)
          }
        }
        // A run that no key stored holds stops, whoever dropped it, as read under the lock. The machine lets a program
        // drop the run of a droppable operation alone.
        for (const run of runsOf(p, entity)) {
          if (stored !== null && Machine.holds(stored, run.key, run.incarnation)) continue
          release(open(p), address, run)
          if (run.fiber !== null) p.perform({ _tag: 'Stop', fiber: run.fiber })
        }
        // A sender that was answered `Suspended` sends again once an entity leaves its suspension.
        if (woken) told.add(p.resumed)
        // The readings that wait read again once a step has committed another projection. A commit given as failed
        // told none, and this step took the owner after it, so what it stored is there to read.
        if (d.owed.has(id)) {
          open(d).owed.delete(id)
          published = true
        }
        if (published) told.add(mine.published)
        p.stepped(entity, d.program, outputs)
      })
      return Effect.andThen(act, Effect.forEach(told, tell, { discard: true }))
    })
    const committed = Effect.tap(writing(p, d, id, stepped), p.probe('AfterCommit', entity))
    return Effect.flatMap(Effect.onError(committed, () => lost), (result) => Effect.as(acted, result))
  })

/** One life of a run, which its host may end before its runner does. A run whose life is over sends nothing more. */
export type Life = { over: boolean }

/**
 * The event one run of the operation `started` ends with: `Complete` with its message, or `Die` with its cause. The
 * runner is given the idempotency key its delivery asks for, and what it sends with, for as long as `life` lasts. A run
 * that ends interrupted by itself dies, since it neither completed nor died, and a run that ended with no event would be
 * held as running for ever. A runner is called only where the process still holds the run, with no yield between, and the
 * event of a run it no longer holds is recorded nowhere.
 */
export const ran = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  started: Omit<Started<T>, '_tag'>,
  held: Held,
  wait: Wait,
  life: Life = { over: false },
): Effect.Effect<Machine.Event<T>, never, Exclude<T['services'], Entities>> => {
  const { key, incarnation, operation } = started
  const entity: Address = { name: d.program.name, id }
  const runner = runnerOf(d.program, operation)
  if (runner === undefined) return Effect.die(new Error(`no runner for the operation under '${Machine.shownKey(key)}'`))
  // Called as the run begins, so that a runner that throws, and gives no effect, ends its own run alone.
  const run = Effect.suspend(() =>
    !holds(p, entity, held)
      ? Effect.interrupt
      : runner.delivery === 'Idempotent' || runner.delivery === 'IdempotentDigest'
      ? runner.run(operation, started.idempotencyKey)
      : runner.run(operation)
  )
  const entities = entitiesOf(p, entity, key, incarnation, runner.delivery === 'Droppable', wait, life)
  const sent = Effect.provideService(run, Entities, entities)
  return Effect.flatMap(Effect.exit(sent), (exit): Effect.Effect<Machine.Event<T>> => {
    // The stop of the process ends the calls of the runner, so what the run ended with since may be the stop's doing.
    if (isStopped(p)) return Effect.interrupt
    if (Exit.isSuccess(exit)) return Effect.succeed({ _tag: 'Complete', key, incarnation, message: exit.value })
    // An interruption from outside ends this fiber before it gets here, since Effect skips the handler of
    // `Effect.exit` in a fiber that is interrupted and interruptible. So an interruption here is the operation's own.
    const cause = Cause.hasInterruptsOnly(exit.cause)
      ? new Error(`the operation under '${Machine.shownKey(key)}' ended interrupted, and neither completed nor died`)
      : Cause.squash(exit.cause)
    return Effect.succeed({ _tag: 'Die', key, incarnation, cause })
  })
}

/**
 * Records that `run` ended with `event`, as a fact of the process, and steps the entity. The step that steps the end
 * is this one, or another's that took the owner before it. It gives what the machine gave for the end, or null where
 * no committed step stepped it, as the process no longer held the run.
 */
export const finish = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  run: Held | undefined,
  event: Machine.Event<T>,
): Effect.Effect<ReadonlyArray<Machine.Output<T>> | null> =>
  Effect.suspend(() => {
    if (run !== undefined) run.end = event
    return Effect.map(step(p, d, id, () => Effect.void), () => run?.outputs ?? null)
  })

/**
 * How long a send with no reply waits before it sends again, given the receiver's program and the mark of `resumed`
 * taken before the send. The runtime waits for its retry, or for a resumption or a deploy. A rehearsal ends the run,
 * and a send of a fiber that the run left waits for a resumption or a deploy.
 */
export type Wait = (receiver: string, taken: Mark) => Effect.Effect<void>

/**
 * One life of the run `run` of an operation: its runner, and the step of its end. The run takes a step that fails in the
 * database again after `retry` by itself, and not by the waker, which a drain has stopped. The end is a fact of the
 * process from then on, so another step may step it meanwhile. A run its host interrupts, as a step dropped it or as the process stops, records nothing.
 */
export const life = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  started: Started<T>,
  run: Held,
  wait: Wait,
): Effect.Effect<void, never, Exclude<T['services'], Entities>> => {
  const ended = (event: Machine.Event<T>): Effect.Effect<void> =>
    Effect.catchCauseIf(Effect.asVoid(finish(p, d, id, run, event)), failedInDatabase, (cause) =>
      Effect.andThen(retried(cause), Effect.sleep(`${p.retry} millis`)).pipe(Effect.andThen(() => ended(event))))
  return Effect.flatMap(ran(p, d, id, started, run, wait), (event) =>
    alone(p, d, id, 'the end of an operation', ended(event), () =>
      change(p, (open) => {
        open(p)
        run.stuck = true
      })))
}

/** Whether `cause` is a statement or a commit that failed, which the storage gives as a defect of `SqlError`. */
const failedInDatabase = (cause: Cause.Cause<never>) => SqlError.isSqlError(Cause.squash(cause))

/** `call`, a call of a handle, with a failure of the database that passes as its error, and any other as it is. */
const answering = <A>(call: Effect.Effect<A>): Effect.Effect<A, Unavailable> =>
  Effect.catchCause(call, (cause) => {
    const thrown = Cause.squash(cause)
    const again = passes(thrown) || thrown instanceof Replaced
    return again ? Effect.fail(new Unavailable({ cause: thrown })) : Effect.failCause(cause)
  })

/** Logs a transaction, or another reading, that failed in the database and is tried again, with its cause. */
const retried = (cause: Cause.Cause<never>, what = 'a transaction') =>
  Effect.logWarning(`${what} failed in the database; it is tried again after the retry`, cause)

/** What `effect` gives, or null where it fails in the database, which is logged as `retried` says. */
const orRetried = <A>(effect: Effect.Effect<A>, what?: string): Effect.Effect<A | null> =>
  Effect.catchCauseIf(effect, failedInDatabase, (cause) => Effect.as(retried(cause, what), null))

/**
 * `Handle.readAfter`: the reading of the entity `id` once its step is past `after`. It holds the entity's signal
 * while it waits, and nothing of the database. A process that stopped steps nothing, so its readings end.
 */
const awaited = <T extends Types>(p: Process, d: Deployment<T>, id: string, after: number): Effect.Effect<Reading<T>> =>
  held(p, d, id, (entity) =>
    until(
      p,
      [entity.published],
      Effect.map(d.storage.projected(id), (read) =>
        read !== null && read.step > after ? Option.some(read) : Option.none()),
      (phase) => phase === 'Closed' ? Effect.interrupt : Effect.die(new Replaced()),
    ))

/**
 * The phases of a process, in the order it goes through them. It may skip one, and never goes back. Otherwise a process
 * that a newer launch stopped would act on its commits again once its scope begins to close.
 */
const phases = ['Running', 'Closing', 'Replaced', 'Closed'] as const

/**
 * Moves the process to `phase`. Any but `Closing` stops it: the process refuses every step and every wait from then on,
 * ends each wait, and then interrupts its fibers. A caller is uninterruptible, as a finalizer is, since it may be one.
 */
export const halt = (p: Process, phase: 'Closing' | 'Closed' | 'Replaced' = 'Closed'): Effect.Effect<void> =>
  Effect.andThen(
    change(p, (open) => {
      if (phases.indexOf(phase) <= phases.indexOf(p.phase)) return
      // A process that stopped holds no run: a closing leaves them to the next process, and a newer launch has its own.
      if (phase !== 'Closing') open(p).operations.clear()
      open(p).phase = phase
    }),
    Effect.sync(() => isStopped(p) && p.stop()),
  )

/**
 * Stops the process the gate refused, and gives the refusal of what it was to write. The process stops as a closing
 * with no drain stops it, since its work is the newer launch's, and says so in the log. The one that writes may be one
 * of the fibers it interrupts, so no interruption divides this. A process that has stopped has nothing to stop.
 */
const replaced = (p: Process): Effect.Effect<never> =>
  Effect.uninterruptible(Effect.suspend(() => {
    const told = isStopped(p) ? Effect.void : Effect.logError(new Replaced().message)
    return Effect.andThen(Effect.andThen(halt(p, 'Replaced'), told), Effect.die(new Replaced()))
  }))

/** The last output of a transaction that `pick` reads an answer from. */
const answerOf = <T extends Types, A>(tx: Transaction<T>, pick: (output: Machine.Output<T>) => A | undefined): A => {
  const answer = tx.outputs.map(pick).reverse().find((picked) => picked !== undefined)
  if (answer === undefined) throw new Error('the transaction of a request gave no answer to it')
  return answer
}

/**
 * Sends `message` to the entity `id` under `request`, from `from`. A defect of the program on the message is given to
 * whoever sent it, as a defect at a creation is, and stores nothing of the message.
 */
export const send = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  message: T['inbound'],
  request: Request,
  from: Origin<T['sender']>,
  keep?: number,
): Effect.Effect<Answer<T['rejection']>> =>
  Effect.gen(function*() {
    yield* Effect.sync(() => Machine.offered(d.program, 'inbound', message))
    // An operation is given again the `NotFound` a run before it was given, so that a run after a crash acts alike.
    if (request._tag === 'Operation') {
      const kept = yield* d.storage.answer(id, 'Message', request)
      if (kept?._tag === 'NotFound') return kept
    }
    const answered = yield* step(p, d, id, (tx) =>
      Effect.gen(function*() {
        if (tx.machine === null) {
          const none = { _tag: 'NotFound' } as const
          if (request._tag === 'Operation') yield* tx.to.keepAnswer(id, 'Message', request, none)
          return none
        }
        const reply = yield* d.storage.reply(id, request, DateTime.toEpochMillis(tx.now))
        yield* tx.apply({
          _tag: 'Receive',
          request,
          from,
          message,
          reply,
          at: tx.now,
          ...(keep === undefined ? {} : { keep }),
        })
        return answerOf(
          tx,
          (output) => output._tag === 'Replied' ? output.reply : output._tag === 'Failed' ? output : undefined,
        )
      }))
    // The defect is given once the transaction has committed, since the transaction may have activated the entity.
    return answered._tag === 'Failed' ? yield* Effect.die(answered.cause) : answered
  })

export const create = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  flags: T['flags'],
  request: Request,
): Effect.Effect<Creation<T['rejection']>> =>
  Effect.gen(function*() {
    yield* Effect.sync(() => Machine.offered(d.program, 'flags', flags))
    if (request._tag === 'Operation') {
      const kept = yield* d.storage.answer(id, 'Create', request)
      if (kept?._tag === 'Rejected') return kept
    }
    return yield* step(p, d, id, (tx): Effect.Effect<Creation<T['rejection']>> =>
      Effect.gen(function*() {
        if (tx.machine === null) {
          const started = Machine.start(d.program, id, flags, tx.now, request, tx.closing)
          // A defect at creation stores nothing, and its creator is given the defect.
          if (started._tag === 'Defect') return yield* Effect.die(started.cause)
          if (started._tag === 'Rejected') {
            if (request._tag === 'Operation') yield* tx.to.keepAnswer(id, 'Create', request, started.reply)
            return started.reply
          }
          yield* tx.created(started)
        } else yield* tx.apply({ _tag: 'Create', request })
        return answerOf(tx, (output) => output._tag === 'CreationReplied' ? output.reply : undefined)
      }))
  })

/** An operator's resumption, in one transaction, with what it did read off the entity around it. */
export const resume = <T extends Types>(p: Process, d: Deployment<T>, id: string) =>
  step(p, d, id, (tx): Effect.Effect<Operated> =>
    Effect.gen(function*() {
      const before = tx.machine
      if (before === null) return { _tag: 'NotFound' }
      if (before.stored.suspension === null) return { _tag: 'NotSuspended' }
      const after = yield* tx.apply({ _tag: 'Resume' })
      return after.stored.suspension === null
        ? { _tag: 'Resumed' }
        : { _tag: 'StillSuspended', cause: Machine.render(after.stored.suspension.cause) }
    }))

/**
 * What one run of an operation sends with. Its request is the run's, with the name the operation gives, so a run
 * after a crash sends the same requests and is given the stored replies. A receiver that is suspended, or whose
 * program is not deployed, has no reply, and neither has a transaction that failed in the database: the run then
 * waits as `wait` says, and sends again. A receiver whose program dies on the message, or at the creation, gives its
 * defect to the run. The run dies of it unless its runner handles it, and its entity then suspends.
 */
const entitiesOf = (
  p: Process,
  entity: Address,
  key: Key,
  incarnation: number,
  droppable: boolean,
  wait: Wait,
  life: Life,
) => {
  const used = new Set<string>()
  const requested = (kind: 'sent' | 'created', program: string, id: string, name: string) =>
    Effect.sync(() => {
      if (droppable) defect(`the droppable operation under '${Machine.shownKey(key)}' sent to ${program} '${id}'`)
      const fault = idFault(id)
      if (fault !== undefined) defect(fault)
      // The storage keys a wait by the name, and a reply by the request, which holds the name.
      if (!isText(name)) {
        defect(`the operation sent under the name ${JSON.stringify(name)}, which is no text a database holds`)
      }
      // A name used twice with one entity would be answered the first request's reply, and never applied.
      const to = JSON.stringify([kind, program, id, name])
      if (used.has(to)) defect(`the operation ${kind} '${name}' to ${program} '${id}' twice`)
      used.add(to)
      return { _tag: 'Operation', entity, key, incarnation, name } as const
    })
  const answered = <A>(
    program: Receiver<any>,
    attempt: (d: Deployment<any>) => Effect.Effect<A | null>,
  ): Effect.Effect<A> =>
    until(
      p,
      [p.resumed],
      Effect.suspend((): Effect.Effect<Option.Option<A>> => {
        if (life.over) return Effect.interrupt
        const d = p.deployments.get(program.name)
        if (d === undefined) return Effect.succeedNone
        // A commit that failed may have committed, and the attempt sent again is then given the reply it stored.
        return Effect.map(orRetried(attempt(d)), (answer) => answer === null ? Option.none() : Option.some(answer))
      }),
      () => Effect.interrupt,
      (taken) => wait(program.name, taken),
    )
  return Entities.of({
    send: <T extends Types>(program: Receiver<T>, id: string, message: T['inbound'], name: string) =>
      Effect.flatMap(requested('sent', program.name, id, name), (request) =>
        answered(program, (d: Deployment<T>) =>
          Effect.map(
            send(p, d, id, message, request, { _tag: 'Entity', entity }),
            (reply): Reply<T['rejection']> | null => reply._tag === 'Suspended' ? null : reply,
          ))),
    create: <T extends Types>(program: Receiver<T>, id: string, name: string, ...[flags]: Flagged<T>) =>
      Effect.flatMap(requested('created', program.name, id, name), (request) =>
        answered(program, (d: Deployment<T>): Effect.Effect<Creation<T['rejection']> | null> =>
          create(p, d, id, flags === undefined ? null : flags, request))),
  })
}

/**
 * Fires the next timer of the entity `id` due by the transaction's time, in a step of the entity, and gives the
 * timer it fired, or undefined for none. The timers are read inside the transaction, so a timer a step dropped since
 * the storage read it as due fires nothing.
 */
const firing = <T extends Types>(p: Process, d: Deployment<T>, id: string): Effect.Effect<Machine.Due | undefined> =>
  step(p, d, id, (tx) =>
    Effect.gen(function*() {
      const next = tx.machine === null ? undefined : Machine.nextTimer(tx.machine, tx.now)
      if (next !== undefined) yield* tx.apply({ _tag: 'Fire', key: next.key, incarnation: next.incarnation })
      return next
    }))

/**
 * A page of the entities with a timer due by `now`, past the id `from`, without the entities passed over. A page of
 * those alone is read past, so that they hold back no other timer. `after` is the id the next page begins past, and
 * empty where this one ended the entities.
 */
export const dueOf = <T extends Types>(d: Deployment<T>, now: number, from = '') =>
  Effect.gen(function*() {
    let after = from
    while (true) {
      const due = yield* d.storage.due(now, after)
      const ready = due.ready.filter((id) => !d.passed.has(id))
      after = due.ready.length < batch ? '' : due.ready[due.ready.length - 1]!
      if (ready.length > 0 || after === '') return { ready, next: due.next, after }
    }
  })

/**
 * `effect`, which steps the entity `id` with no caller to hear of its death. One that dies, as on a row no migration
 * reads, is logged, and `died` keeps the death as a fact. A process that stopped refuses the step, which is no death.
 */
const alone = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  what: string,
  effect: Effect.Effect<A>,
  died: (cause: Cause.Cause<never>) => Effect.Effect<void>,
): Effect.Effect<A | undefined> =>
  // No test holds the guards of an interruption and of a closing, since the stop interrupts the fiber of each such step.
  Effect.catchCauseIf(
    effect,
    (cause) => !Cause.hasInterrupts(cause) && !isStopped(p),
    (cause) =>
      Effect.andThen(died(cause), Effect.logError(`${what} of ${d.program.name} '${id}' died; it waits for a deploy`, cause))
        .pipe(Effect.as(undefined)),
  )

/**
 * A step or a fire of a round on the entity `id`. One that fails in the database owes the entity a step after `retry`.
 * One that dies otherwise passes the entity over in this process.
 */
const guarded = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  what: string,
  effect: Effect.Effect<A | undefined>,
): Effect.Effect<A | undefined> => {
  const stepped = Effect.catchCauseIf(effect, failedInDatabase, (cause) =>
    Effect.flatMap(Effect.andThen(retried(cause), p.now), (now) =>
      Effect.as(change(p, (open) => owe(open(d), id, DateTime.toEpochMillis(now) + p.retry)), undefined)))
  return alone(p, d, id, what, stepped, (cause) => {
    const entity: Address = { name: d.program.name, id }
    // The step may be owed for a commit that stored what a reading waits for, and no other step comes to tell it.
    const waited = p.entities.get(addressText(entity))
    return Effect.andThen(
      change(p, (open) => {
        open(d).passed.set(id, cause)
        open(d).owed.delete(id)
        p.passed(entity, cause)
      }),
      waited === undefined ? Effect.void : tell(waited.published),
    )
  })
}

/**
 * Takes the steps a deployment owes: first to each entity whose state holds an operation, which runs again the
 * operations a crash interrupted, and then after each commit given as failed. It takes at most `most` steps, and gives
 * whether it left one to the next round. A step that fails in the database stays owed, and is taken after `retry`.
 */
export const owing = <T extends Types>(p: Process, d: Deployment<T>, most = Infinity): Effect.Effect<boolean> =>
  Effect.gen(function*() {
    if (d.restarts === null) {
      const found = yield* orRetried(d.storage.interrupted, 'a reading of the operations to restart')
      if (found === null) return false
      yield* change(p, (open) => {
        for (const id of found) owe(open(d), id, 0)
        open(d).restarts = new Set(found)
      })
    }
    const now = DateTime.toEpochMillis(yield* p.now)
    const taken = new Set<string>()
    for (const id of d.owed.keys()) {
      // A step that fails is owed again behind the others, where this loop meets it again.
      if (taken.has(id) || isLater(p, d, id, now)) continue
      if (taken.size === most) return true
      taken.add(id)
      yield* guarded(p, d, id, 'a step', step(p, d, id, () => Effect.void))
    }
    return false
  })

/** Whether the entity `id` is owed a step at a later time than `now`, as one whose step or fire failed is. */
const isLater = <T extends Types>(p: Process, d: Deployment<T>, id: string, now: number): boolean => {
  const from = d.owed.get(id)
  // A time further than `retry` was written before the clock was set back.
  return from !== undefined && from > now && from - now <= p.retry
}

/**
 * What the rounds did since the one that read the first page, this one the last: the timers they fired, and the
 * entities they read as due. `next` is the time of the next timer. `more` says that this round left a page to read, or
 * a step owed to take.
 */
export type Round = Readonly<{ fired: number; ready: number; next: number | null; more: boolean }>

/**
 * One round of the waker on a deployment. It takes a share of the steps owed, reads a page of the entities with a timer
 * due, and fires one timer of each, so that an entity whose timers catch up holds back no other. It gives null where a
 * reading failed in the database. `each` is given each timer fired, and ends the round where it gives true.
 */
export const round = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  each: (id: string, timer: Machine.Due) => boolean = () => false,
): Effect.Effect<Round | null> =>
  Effect.gen(function*() {
    // The time slept until is cleared before the reading, so that a step of another entity that commits its timer
    // after the reading's snapshot tells the waker, whatever the time of the round before.
    d.next = null
    // The timers fire between two shares of the restarts, and while the reading of what to restart fails.
    const left = yield* owing(p, d, share)
    const now = DateTime.toEpochMillis(yield* p.now)
    const due = yield* orRetried(dueOf(d, now, d.cursor), 'a reading of the due timers')
    if (due === null) return null
    d.cursor = due.after
    const pass = d.pass
    pass.ready += due.ready.length
    if (due.after === '') d.pass = { fired: 0, ready: 0 }
    for (const id of due.ready) {
      // An entity whose step or fire failed waits for the retry, however soon the next round begins.
      if (isLater(p, d, id, now)) continue
      const timer = yield* guarded(p, d, id, 'a fire', firing(p, d, id))
      if (timer === undefined) continue
      pass.fired++
      if (each(id, timer)) break
    }
    yield* tell(p.changed)
    return { ...pass, next: due.next, more: due.after !== '' || left }
  })

/**
 * Ends once the deployment has restarted each entity it read as holding an operation. It dies where a restart died,
 * of what it died of, and in a process that stopped.
 */
export const restarted = <T extends Types>(p: Process, d: Deployment<T>): Effect.Effect<void> =>
  until(
    p,
    [p.changed],
    Effect.suspend((): Effect.Effect<Option.Option<void>> => {
      if (d.restarts === null) return Effect.succeedNone
      for (const [id, died] of d.passed) if (d.restarts.has(id)) return Effect.failCause(died)
      for (const id of d.owed.keys()) if (d.restarts.has(id)) return Effect.succeedNone
      return Effect.succeed(Option.some(undefined))
    }),
    (phase) =>
      phase === 'Replaced'
        ? Effect.die(new Replaced())
        : defect(`the runtime has closed, and restarts no entity of '${d.program.name}'`),
  )

/**
 * Ends once each step under way has acted on its commit. A step holds the owner of its entity until then, and an owner
 * serves its waiters in order, so this waits for every owner at once, and for no step that begins later.
 */
export const acted = (p: Process): Effect.Effect<void> =>
  Effect.forEach([...p.entities.values()], ({ owner }) => owner.withPermit(Effect.void), { concurrency: 'unbounded', discard: true })

/** Whether the process waits for the end of a run that `counts`. */
const isRunning = (p: Process, counts: (run: Held) => boolean = () => true): boolean =>
  [...p.operations.values()].some((runs) => [...runs.values()].some((run) => !run.stuck && counts(run)))

/**
 * Ends once no operation that acts at most once runs, which is what a drain waits for, in a process that is closing. Each
 * step that began before the closing has acted once `acted` ends, and a step after it starts nothing. So no run is added
 * from then on, whatever goes on beside the drain. A process that stopped holds no run, so its drain ends too.
 */
export const drained = (p: Process): Effect.Effect<void> => {
  const once = ({ delivery }: Held) => delivery === 'AtMostOnce'
  const none = Effect.sync(() => isRunning(p, once) ? Option.none() : Option.some(undefined))
  return Effect.andThen(Effect.suspend(() => acted(p)), until(p, [p.changed], none, () => Effect.void))
}

/**
 * Ends once no operation runs, no stored timer is due, save one passed over, and no step is owed. A process that stopped
 * has nothing left to do. The runs and the timers are read at two moments, and work that passes from a run to a timer
 * between them may show at neither. So it ends only where no fact changed until the steps under way have acted.
 */
export const settled = (p: Process): Effect.Effect<void> =>
  until(
    p,
    [p.changed],
    Effect.gen(function*() {
      const { changes } = p
      if (isRunning(p)) return Option.none()
      const now = DateTime.toEpochMillis(yield* p.now)
      for (const d of p.deployments.values()) {
        if (d.restarts === null || d.owed.size > 0 || (yield* dueOf(d, now)).ready.length > 0) return Option.none()
      }
      yield* acted(p)
      return p.changes === changes ? Option.some(undefined) : Option.none()
    }),
    () => Effect.void,
  )

/**
 * `Handle.expire`. Each batch is a transaction, so that a sweep holds SQLite's one writer for a batch at a time. A
 * batch skips the rows a step holds, so the sweep ends at one that deletes nothing, and not at one that is not full.
 */
export const expiring = <T extends Types>(p: Process, d: Deployment<T>): Effect.Effect<number> =>
  Effect.gen(function*() {
    const now = DateTime.toEpochMillis(yield* p.now)
    let count = 0
    while (true) {
      const deleted = yield* writing(p, d, null, (to) => to.expire(now))
      if (deleted === 0) return count
      count += deleted
    }
  })

/** `Handle.reindex`. Each page is a transaction, so a crash leaves the rest to the next run. */
const reindexing = <T extends Types>(p: Process, d: Deployment<T>): Effect.Effect<Reindexed> =>
  Effect.gen(function*() {
    let after: string | null = ''
    let written = 0
    const failed: Array<Reindexed['failed'][number]> = []
    while (after !== null) {
      const from: string = after
      const page = yield* writing(p, d, null, (to) => to.reindex(from))
      written += page.written
      for (const one of page.failed) failed.push(one)
      after = page.next
    }
    return { written, failed }
  })

/** What `inspect` gives of what the storage read: the work under way by incarnation, and last what has none yet. */
const inspected = <T extends Types>(
  id: string,
  stored: Machine.Stored<T>,
  suspension: Suspended | null,
): Inspected<T> => ({
  id,
  state: stored.state,
  mailbox: stored.mailbox,
  work: Object.values(stored.keys)
    .map(({ key, incarnation, work }) => ({ key, incarnation, work }))
    .sort((one, other) => (one.incarnation || Number.MAX_VALUE) - (other.incarnation || Number.MAX_VALUE)),
  suspension,
})

/**
 * Runs `read` on a query once it is an object whose limit is a non-negative integer, since the types do not hold a
 * call from JavaScript. `read` reads the query's fields as it is called, so it is called only after the check.
 */
const asked = <T extends Types, A>(query: Query<T>, read: (query: Query<T>) => Effect.Effect<A>): Effect.Effect<A> =>
  Effect.suspend(() => {
    if (typeof query !== 'object' || query === null) return defect(`the query is ${String(query)}, which is no object`)
    if (!Number.isSafeInteger(query.limit) || query.limit < 0) {
      return defect(`the limit is ${query.limit}, which is no non-negative integer`)
    }
    return read(query)
  })

/**
 * Runs `effect` once the id and the request id a caller gave, where it gave one, are text a database holds, and the
 * id is not empty. Anything refused is the caller's defect, and nothing is read or stored for it.
 */
const checked = <A>(id: string, requestId: string | null, effect: Effect.Effect<A>): Effect.Effect<A> =>
  Effect.suspend(() => {
    const reason = idFault(id) ?? (requestId === null ? undefined : requestIdFault(requestId))
    return reason === undefined ? effect : defect(reason)
  })

/** The milliseconds, at least `least`, of the option `what`, or `otherwise` where it is left out, else a defect. */
export const given = (what: string, option: unknown, least: 0 | 1, otherwise?: number): number => {
  const millis = option === undefined ? otherwise : (option as { millis?: unknown } | null)?.millis
  if (typeof millis === 'number' && Number.isSafeInteger(millis) && millis >= least) return millis
  const integer = least === 0 ? 'non-negative integer' : 'positive integer'
  return defect(`the ${what} is ${JSON.stringify(option)}, which is no ${integer} of millis`)
}

/** The time a caller's reply is kept, in milliseconds, or undefined for ever. A `keep` left out is a defect. */
export const keptFor = (keep: Keep): number | undefined => keep === 'forever' ? undefined : given('keep', keep, 0)

/** Deploys `program` in the process once it is checked, and starts the fibers `start` forks with it. */
export const deployed = <T extends Types>(
  p: Process,
  program: Program<T>,
  outbox: boolean,
  start: (d: Deployment<T>) => void = () => {},
): Effect.Effect<Deployment<T>> =>
  Effect.gen(function*() {
    yield* Effect.sync(() => checkProgram(program))
    const d: Deployment<T> = {
      program,
      storage: storage(program, p.sql, outbox),
      poked: signal(),
      next: null,
      cursor: '',
      pass: { fired: 0, ready: 0 },
      passed: new Map(),
      owed: new Map(),
      restarts: null,
    }
    yield* writing(p, d, null, (to) => to.indexed)
    // The checks, the deployment and its fibers are one synchronous step, so that two deploys of one name take it
    // once, a deploy refused as deployed already finds a whole deployment, and no waker is forked once they stop.
    return yield* Effect.suspend(() => {
      if (p.phase !== 'Running') return defect(`the runtime closes, and does not deploy '${program.name}'`)
      if (p.deployments.has(program.name)) return defect(`the program '${program.name}' is deployed already`)
      return Effect.as(change(p, (open) => {
        open(p).deployments.set(program.name, d)
        start(d)
      }), d)
    })
  })

/** The handle of the deployment `d`. A caller's reply is kept for `keep` milliseconds, or for ever if undefined. */
export const handleOf = <T extends Types>(p: Process, d: Deployment<T>, keep: number | undefined): Handle<T> => {
  const caller = (request: Readonly<{ requestId: string }>): Request => ({ _tag: 'Caller', id: request.requestId })
  return {
    create: (id, request) => {
      const flags = (request as { flags?: unknown }).flags ?? null
      return answering(checked(id, request.requestId, create(p, d, id, flags, caller(request))))
    },
    send: (id, message, request) => {
      const asked = caller(request)
      // A sender left out is `null`, the sender of a program that takes none.
      const from = originOf<T['sender']>(asked, request.sender === undefined ? null : request.sender)
      return answering(checked(id, request.requestId, send(p, d, id, message, asked, from, keep)))
    },
    read: (id) => answering(checked(id, null, d.storage.projected(id))),
    readAfter: (id, step) =>
      answering(checked(
        id,
        null,
        Effect.suspend(() => {
          if (Number.isSafeInteger(step) && step >= 0) return awaited(p, d, id, step)
          return defect(`the reading is after ${String(step)}, which is no non-negative integer`)
        }),
      )),
    query: (query) => answering(asked(query, d.storage.query)),
    reindex: answering(reindexing(p, d)),
    expire: answering(expiring(p, d)),
    suspended: answering(d.storage.suspended),
    inspect: (id) =>
      answering(checked(
        id,
        null,
        Effect.map(d.storage.inspect(id), (found) =>
          found === null ? null : inspected(id, found.stored, found.suspension)),
      )),
    resume: (id) => answering(checked(id, null, resume(p, d, id))),
  }
}
