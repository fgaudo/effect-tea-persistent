/**
 * The process: what one launch holds of its entities in memory, and every way it steps one. It keeps one rule: every
 * event is one transaction that reads the entity under a lock, steps `Machine.step` from what it read, and writes. No
 * entity is held in memory. The process holds facts: the runs of the operations it started, each with its end, and the
 * entities it activated, at most `remembered` of them. Each transaction gives them to the machine, which decides.
 *
 * A step has one owner in the process, from before its transaction until the process has acted on its commit. So no two
 * such steps of an entity overlap in a process, and a fact of an entity changes only under its owner, save that a run has
 * ended, which the run's own fiber records. A step that joins a transaction of a caller's takes no owner, and changes no
 * fact. A step performs nothing itself: it changes the facts, tells the signals,
 * and leaves each run to start or to stop as a job to its host. The runtime and a rehearsal are the two hosts. Each
 * decides only when a run lives, a round of the timers is taken, a send is tried, and one with no reply is tried again.
 */
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import type * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import * as Semaphore from 'effect/Semaphore'
import { SqlClient, SqlError } from 'effect/sql'
import type * as Tracer from 'effect/Tracer'
import * as TxRef from 'effect/TxRef'
import { behind, doorOf, passing, undoing } from './door.ts'
import * as Machine from './machine.ts'
import {
  type Address,
  addressText,
  type Answer,
  callerOf,
  checkProgram,
  type Creation,
  defect,
  Entities,
  type Flagged,
  type FlagsOf,
  idFault,
  type IdempotencyKey,
  isText,
  type Key,
  type Origin,
  type Piece,
  type Program,
  type Receiver,
  type Reply,
  type Request,
  requestIdFault,
  runnerOf,
  type SenderOf,
  type ServicesOf,
  type Types,
} from './program.ts'
import {
  batch,
  type Entrance,
  type Found,
  newestIs,
  outside,
  passes,
  type Query,
  raise,
  type Reading,
  type Reindexed,
  Replaced,
  sealed,
  type Storage,
  storage,
  type Suspended,
  Taken,
  transaction as transacting,
  type Writer,
} from './storage.ts'
import * as Telemetry from './telemetry.ts'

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
  work: ReadonlyArray<Readonly<{
    key: Key
    incarnation: number
    work: Piece<T['operation'], T['internal']>
    /** The key that the operation's runner was given, by which a service is asked of it. It is null where none was. */
    idempotencyKey: IdempotencyKey | null
  }>>
  /** The suspension, as `suspended` lists it, or null for an entity that is not suspended. */
  suspension: Suspended | null
}>

/** What an operator's `resume` did. */
export type Resumption =
  /**
   * The entity was stepped again. Where it died on a message, the message is handled next, by the program deployed.
   */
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
 * launch holds the database, or a newer release migrated its tables, and the call succeeds at the newer process. The
 * call may have been applied, since the answer to its commit may be what was lost. So `create` and `send` are called
 * again under the same request id, which applies them once while the reply is kept. A call that failed so within a `Runtime.transaction` fails that transaction, which
 * its caller runs again whole. Within any other transaction the caller left open, the caller runs that one again.
 */
export class Unavailable extends Data.TaggedError('Unavailable')<Readonly<{ cause: unknown }>> {
  override readonly message = 'the call failed for a reason that passes'
}

/**
 * What a caller and an operator do with one program's entities. A boundary that makes a part of the calls takes a
 * `Pick` of it. An id that is empty or no text a database holds is the caller's defect, and so is a request id that is
 * no such text. Nothing is read or stored for a call refused. A `create` or a `send` within a transaction that
 * `Runtime.transaction` opened commits with it, or not at all. In any other transaction of the runtime's client a call
 * that writes, which is `create`, `send`, `resume`, `reindex` or `sweep`, is its caller's defect, and the last three
 * are one in that of the runtime too. So is `readAfter` in either, whose wait would hold the connection that the step
 * it waits for may need. From the start of the closing of the scope the runtime was launched in, an operation that a
 * call stores is started by the next process. Once the scope has closed, `create`, `send` and `resume` are the
 * caller's defect.
 *
 * Each call fails with `Unavailable` where the database failed it for a reason that passes. Where a newer launch or a
 * migration of the tables took the database, a call that writes fails with `Unavailable` and stops the process, and
 * `readAfter` fails so from then on. The older process still serves the calls that only read what is stored, until one
 * meets what the migration changed, or a row that the newer program wrote and the older one cannot read. That call
 * fails and stops the process alike, or may die within a transaction of the client's own. A caller may give a call up,
 * as by `Effect.timeout`, while another step or a transaction holds the entity or the connection, but on SQLite not
 * while another client writes. A `create`, a `send` or a `resume` given up has committed, or stores nothing.
 *
 * A request is its request id alone, among the requests to one entity. The boundary makes a request id unique among an
 * entity's callers, as a UUID is, or as an id a caller chose is once the boundary puts the caller's identity before it.
 * The sender given with the call reaches `init` or `update` as `meta.from`, and nothing stores a caller's.
 */
export interface Handle<T extends Types> {
  /**
   * Creates the entity `id` with the request's `flags`, left out where the program's flags are `null`. A retry of the
   * request that created it is answered `Created`, whatever flags it carries, and any other request `AlreadyExists`.
   * A creation the program's `init` rejects is answered `Rejected`, and nothing is stored, so a retry runs `init` again.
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
   * transaction. A step of an entity of the page waits for the transaction. The call holds back no entity while it
   * waits for one that a step or a `Runtime.transaction` holds. A caller rests on a row only once the call has ended.
   */
  readonly reindex: Effect.Effect<Reindexed, Unavailable>
  /**
   * Deletes the callers' replies past their time, and what is kept for work that has ended, its replies, its answers and
   * its waits, and gives how many rows went. No step reads them again. The runtime does the same at an interval.
   */
  readonly sweep: Effect.Effect<number, Unavailable>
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
  readonly resume: (id: string) => Effect.Effect<Resumption, Unavailable>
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
 * It stands in its caller's region: made interruptible, it would lose the send of a finalizer. The check alone runs on a
 * fiber of its own, which the stop ends. A check that waits for a connection in a region no interruption reaches, as a
 * send that acquires a resource, would else hold the closing for as long as a transaction is left open.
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
  const stop = awaiting([p.stopped], Effect.sync(() => isStopped(p) ? Option.some(undefined) : Option.none()))
  const raced = Effect.raceFirst(check, Effect.andThen(stop, Effect.interrupt))
  const checked = Effect.catchCause(raced, (cause) => unlessStopped(Effect.failCause(cause)))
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
      Effect.andThen(p.deployments.size === size ? Effect.void : tell(p.deployed)),
    )
  }))

/**
 * A step an entity is owed. Each is an object of its own, so that a step that met one leaves a later one.
 */
type Owed = Readonly<{
  /** The time from which a round takes the step, in milliseconds. */
  from: number
  /**
   * Whether a timer of the entity was due and no round could fire it. The step then fires it before its own event, and
   * after the ends of the operations that it steps.
   */
  rings: boolean
  /** Whether a try found that another process or a `reindex` holds the entity, which its span told. */
  taken: boolean
  /** The step that left this one owed, which its span links: one whose commit was given as failed, or a joined call. */
  link: Tracer.ExternalSpan | null
}>

export interface Deployment<T extends Types> {
  readonly program: Program<T>
  readonly storage: Storage<T>
  /**
   * Told once a step arms a timer due before the time the waker sleeps until, or once an entity is left owed a step, as by
   * a transaction that ended.
   */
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
   * start or to stop, those the deploy read as holding an operation, those that a transaction of a caller's joined, and
   * those that a round found held by another step or transaction. One leaves at the commit of a step that met it once
   * it held the entity, whoever began the step. A round takes the step after `retry` where one failed in the database
   * or found the entity held.
   */
  readonly owed: ReadonlyMap<string, Owed>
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
  /** The step that started the run, which the span of the run links. */
  readonly link: Tracer.ExternalSpan | null
  /** The span of the run, which that of its end is a child of, and null until the run begins. */
  span: Tracer.Span | null
}

export type Started<T extends Types> = Extract<Machine.Output<T>, Readonly<{ _tag: 'Started' }>>

/**
 * What the process leaves to its host: a run to start, the fiber of a run dropped to stop, or the entities that a
 * transaction of a caller's stepped, once it has ended.
 */
export type Job =
  | Readonly<{ _tag: 'Visit'; d: Deployment<any>; ids: ReadonlyArray<string> }>
  | Readonly<{ _tag: 'Start'; d: Deployment<any>; id: string; started: Started<any>; run: Held }>
  | Readonly<{ _tag: 'Stop'; fiber: Fiber.Fiber<void> }>

/** What the process holds of an entity while a step, a reading that waits or a send of a run holds it. */
type Entity = {
  /** The owner of the entity's steps: one step at a time, from before its transaction until it has acted. */
  readonly owner: Semaphore.Semaphore
  /** Told once a step of the entity commits another projection, or commits after a commit given as failed. */
  readonly published: Signal
  /**
   * Told once a step takes the entity out of its suspension, by a commit given as failed too. Of the acts on
   * the entity no other ends the wait of a send to it, so whatever takes it out of its suspension tells it.
   */
  readonly resumed: Signal
  /** How many steps, readings and sends hold the entity. */
  holders: number
}

export interface Process {
  readonly sql: SqlClient.SqlClient
  /** The number the launch raised the database's to. A step that reads a higher one is a newer launch's to do. */
  readonly launch: number
  /** The id of the database, which ends each idempotency key. */
  readonly database: string
  readonly retry: number
  /** The time, as the host counts it. */
  readonly now: Effect.Effect<DateTime.Utc>
  readonly probe: (point: Point, entity: Address) => Effect.Effect<void>
  /**
   * Takes a job from a committed step, in the step's own synchronous act: it queues the job, and performs nothing. The
   * act may drop a run after its job to start, and `ran` then calls no runner.
   */
  readonly perform: (job: Job) => void
  /**
   * Hears what a committed step gave, whoever began it, in the act that makes it facts of the process. It hears what a
   * call within a transaction gave once that transaction has committed. What it gives runs after the act, on the fiber of
   * the step.
   */
  readonly stepped: (d: Deployment<any>, id: string, told: Telemetry.Told) => Effect.Effect<void>
  /** Hears that a round passed an entity over, as its step or its fire died, in the act that makes it a fact. */
  readonly passed: (entity: Address, cause: Cause.Cause<never>) => void
  /** Hears that `what` failed in the database, with no caller to hear of it. The process takes it again after `retry`. */
  readonly failed: (cause: Cause.Cause<never>, what: string) => Effect.Effect<void>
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
  /** What the process holds of each entity that a step, a reading or a send holds, and of no other. */
  readonly entities: Map<string, Entity>
  /** The open transactions of callers that joined each entity, and of no other, each done once it has ended. */
  readonly joined: Map<string, Set<Deferred.Deferred<void>>>
  /**
   * Told by `change` as a fact changes, and as a round ends, which may have fired what was due in the database. It is
   * what `settled`, a drain and a deploy wait on.
   */
  readonly changed: Signal
  /** Told when a program is deployed, which ends the wait of a send to it. */
  readonly deployed: Signal
  /** Told when the process stops, closed or replaced: what ends a reading that waits. */
  readonly stopped: Signal
  /**
   * `Closing` from the start of the closing, which refuses a deploy and starts no operation. `Closed` refuses a step, a
   * transaction and a wait too. So does `Replaced`, from the step that read the number of a newer launch.
   */
  readonly phase: typeof phases[number]
}

/** Whether the process has stopped, closed or replaced: it holds no run, acts on no commit and forks no fiber. */
export const isStopped = ({ phase }: Process): boolean => phase === 'Closed' || phase === 'Replaced'

/** The refusal of a step, a transaction or a restart in a process that has stopped, whose host takes no job of it. */
const refused = (p: Process, what: string): Effect.Effect<never> =>
  p.phase === 'Closed' ? defect(`the runtime has closed, and ${what}`) : Effect.die(new Replaced())

/**
 * A process with no deployment, which holds the database from then on: it takes the number of a launch. A rehearsal gives
 * an id in place of the database's.
 */
export const make = (
  given:
    & Pick<Process, 'sql' | 'retry' | 'now' | 'probe' | 'perform' | 'stepped' | 'passed' | 'failed' | 'stop'>
    & Partial<Pick<Process, 'database'>>,
): Effect.Effect<Process> => Effect.map(Effect.provideService(raise, SqlClient.SqlClient, given.sql), ({ newest, database }) => ({
  database,
  ...given,
  // A client that renames what it reads would rename the columns of the storage. No statement of the process runs on it.
  sql: given.sql.withoutTransforms(),
  launch: newest,
  deployments: new Map(),
  operations: new Map(),
  changes: 0,
  activated: new Set(),
  entities: new Map(),
  joined: new Map(),
  changed: signal(),
  deployed: signal(),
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

/** The time from which a step owed at once is taken, whatever the clock says. */
const atOnce = -Infinity

/**
 * Owes the entity `id` a step from `from`, behind every other, so that one that goes on failing holds back none. What the
 * step was owed for already stays, but for what `also` says anew.
 */
const owe = (
  { owed }: Open<Deployment<any>>,
  id: string,
  from: number,
  also: Partial<Pick<Owed, 'rings' | 'taken' | 'link'>> = {},
): void => {
  const before = owed.get(id)
  owed.delete(id)
  owed.set(id, {
    from,
    rings: also.rings ?? before?.rings ?? false,
    taken: also.taken ?? before?.taken ?? false,
    link: also.link ?? before?.link ?? null,
  })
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
  /** The timer that the step fired before its body, as a round found it due. */
  rang?: Machine.Due | undefined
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
 * stored. A call within a transaction of the client is refused before the wait for the owner, since the step that owns
 * the entity may need its connection.
 */
export const step = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  body: (tx: Transaction<T>) => Effect.Effect<A>,
): Effect.Effect<A> => outside(p.sql, owning(p, d, id, (entity) => owned(p, d, id, entity, body)))

/**
 * Runs `use` as the owner of the entity `id`, once its turn comes and the transactions of callers that hold the entity
 * have ended. A process that has stopped refuses it before that wait, which may be long, and `owned` asks again after it.
 */
const owning = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  use: (entity: Entity) => Effect.Effect<A>,
): Effect.Effect<A> =>
  Effect.suspend(() => isStopped(p) ? refused(p, 'steps no entity') : held(p, d, id, (entity) =>
    Effect.ensuring(
      entity.owner.withPermit(Effect.andThen(
        freed(p, d, id),
        Effect.suspend(() => use(entity)),
      )),
      // What this step still leaves owed: its own commit given as failed, or what a round that found the owner taken owed
      // the entity once this step had met it.
      Effect.suspend(() => d.owed.has(id) ? tell(d.poked) : Effect.void),
    )))

/** The open transactions that hold the entity `id`, or that wait for it. */
const joinedOf = <T extends Types>(p: Process, d: Deployment<T>, id: string): ReadonlySet<Deferred.Deferred<void>> =>
  p.joined.get(addressText({ name: d.program.name, id })) ?? new Set()

/**
 * Ends once the open transactions that hold the entity `id` have ended. What steps the entity waits here, in memory, since
 * a wait for their lock keeps a connection, and as many such waits as the pool has connections would stop the runtime. It
 * waits for no transaction that joins after it began, so transactions that follow one another do not hold it for ever.
 */
const freed = <T extends Types>(p: Process, d: Deployment<T>, id: string): Effect.Effect<void> =>
  Effect.suspend(() => Effect.forEach([...joinedOf(p, d, id)], Deferred.await, { discard: true }))

/**
 * The step that a round takes of an entity that is owed one, which gives the timer it fired. A round waits for no
 * entity, since a transaction of a caller's may hold one for long. Where a step owns the entity it does nothing, and
 * that step tells the waker once it lets go. Where a transaction of this process holds the entity, the steps taken once it
 * has ended do what is owed. Where another process or a `reindex` holds the lock, it dies of `Taken`. Each later try then
 * asks for the lock alone first, with no span, since a session that hangs would else give a failed trace at each `retry`.
 */
const tried = <T extends Types>(p: Process, d: Deployment<T>, id: string): Effect.Effect<Machine.Due | undefined> =>
  held(p, d, id, (entity) =>
    joinedOf(p, d, id).size > 0 ? Effect.undefined : Effect.map(
      entity.owner.withPermitsIfAvailable(1)(Effect.suspend(() => {
        const owed = d.owed.get(id)
        const step = owned(p, d, id, entity, (tx) => Effect.succeed(tx.rang), 'tries')
        const spanned = Telemetry.spanned(step, { name: d.program.name, id }, owed?.rings === true ? 'fire' : 'owed')
        if (owed?.taken !== true) return spanned
        return Effect.andThen(Telemetry.silent(writing(p, d, id, () => Effect.void, 'tries')), spanned)
      })),
      Option.getOrUndefined,
    ))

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
      const entity = p.entities.get(address) ?? { owner: Semaphore.makeUnsafe(1), published: signal(), resumed: signal(), holders: 0 }
      entity.holders++
      p.entities.set(address, entity)
      return entity
    }),
    use,
    (entity) => Effect.sync(() => void (--entity.holders === 0 && p.entities.delete(address))),
  )
}

/**
 * The entity `id` as it is stored, with the runs the process holds of it, or null where none is stored. A rehearsal reads
 * it while no step is under way, since the two would be of two moments between a commit and the act on it.
 */
export const machineOf = <T extends Types>(p: Process, d: Deployment<T>, id: string) =>
  Effect.map(d.storage.load(id), (stored) =>
    stored === null ? null : Machine.heldBy(stored, runsOf(p, { name: d.program.name, id })))

/** A transaction of the process that writes, through the gate of the storage. A process the gate refuses stops. */
const writing = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string | null,
  body: (to: Writer<T>) => Effect.Effect<A>,
  how?: Entrance,
): Effect.Effect<A> => Effect.catch(d.storage.writing(p.launch, id, body, how), () => replaced(p))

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
 *
 * Until the commit the step is its caller's to give up, whatever it waits for: a connection, a lock, or a table that a
 * deploy waits to index. Each may be held by a transaction left open, for which a closing would else wait. From the commit on,
 * no interruption divides the step, so that a caller that gives up then leaves the stored operations to run.
 *
 * It runs in the span that its caller opened. It reads the span before the transaction, within which the client opens its
 * own, and writes on it after the act on the commit, which nothing of a tracer may divide.
 */
const owned = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  mine: Entity,
  body: (tx: Transaction<T>) => Effect.Effect<A>,
  how?: Entrance,
): Effect.Effect<A> =>
  Effect.flatMap(Telemetry.current, (span) => {
    // The process goes on with nothing of what this step would store, and tells no reading that waits of it.
    if (isStopped(p)) return refused(p, 'steps no entity')
    const link = Telemetry.linkOf(span)
    const entity: Address = { name: d.program.name, id }
    const address = addressText(entity)
    const runs = runsOf(p, entity)
    // What a transaction that reached its commit did: a failure from then on is a commit given as failed.
    let reached: Stepped<T, A> | undefined
    let kept: Stepped<T, A> | undefined
    let met: Owed | undefined
    const stepped = (to: Writer<T>) => Effect.gen(function*() {
      // Read once the transaction holds the entity: whatever is owed later may be for what this step does not read.
      met = d.owed.get(id)
      span.addLinks(Telemetry.after(met?.link ?? null))
      // No timer fires once the process closes.
      const rings = met?.rings === true && p.phase === 'Running'
      const all = (tx: Transaction<T>) => rings ? Effect.andThen(ringing(tx), () => body(tx)) : body(tx)
      const done = yield* stepping(p, d, id, to, runs, all)
      yield* p.probe('BeforeCommit', entity)
      yield* p.sql.afterCommit(Effect.sync(() => void (kept = done)))
      reached = done
      return done
    })
    // The caller of a commit given as failed may never step the entity again, so a round owes it a step. A run that waits
    // for a resumption sends again, and its send takes the owner and the lock, so it reads what became of the commit.
    const lost = Effect.suspend(() => reached === undefined ? Effect.void : Effect.andThen(
      change(p, (open) => owe(open(d), id, atOnce, { link })),
      reached.woken ? tell(mine.resumed) : Effect.void,
    ))
    // What the process does for what the transaction stored is one synchronous act, so that no other fiber changes
    // the process between a check and the change it guards. It starts and stops no fiber: its host does.
    const acted = (done: Stepped<T, A>) => Effect.suspend(() => {
      const { outputs, ended, stored, woken, published } = done
      // The work of a process that stopped is the next one's, which reads what is stored.
      if (isStopped(p)) return Effect.void
      remember(p, address)
      const told = new Set<Signal>()
      let then: Effect.Effect<void> = Effect.void
      const act = change(p, (open) => {
        // The ends the transaction stepped are stored, so the process forgets their runs.
        for (const [run, given] of ended) {
          run.outputs = given
          release(open(p), address, run)
        }
        for (const output of outputs) {
          if (output._tag === 'Started') {
            const delivery = runnerOf(d.program, output.operation)?.delivery
            const run: Held = { key: output.key, incarnation: output.incarnation, delivery, fiber: null, end: null, stuck: false, outputs: null, link, span: null }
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
        if (woken) told.add(mine.resumed)
        // The readings that wait read again once a step has committed another projection. A commit given as failed told
        // none, whether a step's or a caller's. The step that meets what it left owed has read what it stored.
        const pays = met !== undefined && d.owed.get(id) === met
        if (pays) open(d).owed.delete(id)
        if (published || pays) told.add(mine.published)
        // What the step was owed for may have armed a timer that no one told of. A commit given as failed may land once
        // the waker has read the timers. A round reads them after its own steps anyway.
        if (pays && how !== 'tries') told.add(d.poked)
        then = p.stepped(d, id, done)
      })
      return act.pipe(Effect.andThen(Effect.forEach(told, tell, { discard: true })), Effect.andThen(() => then))
    })
    return Effect.uninterruptibleMask((restore) => {
      // An interruption that comes as the transaction commits hides the commit, of which Effect tells `kept` all the same.
      const written = Effect.catchCause(restore(writing(p, d, id, stepped, how)), (cause) =>
        kept !== undefined && Cause.hasInterrupts(cause) ? Effect.succeed(kept) : Effect.failCause(cause))
      const committed = Effect.tap(written, p.probe('AfterCommit', entity))
      return Effect.flatMap(Effect.onError(committed, () => lost), (done) =>
        Effect.map(acted(done), () => {
          Telemetry.describe(span, done)
          return done.result
        }))
    })
  })

/** What a transaction did with its entity, which the process acts on once it has committed. */
type Stepped<T extends Types, A> = Telemetry.Told & Readonly<{
  /** What the body gave. */
  result: A
  outputs: ReadonlyArray<Machine.Output<T>>
  /** The runs whose ends it stepped, each with what the machine gave for it. */
  ended: ReadonlyMap<Held, ReadonlyArray<Machine.Output<T>>>
  /** What it left stored, or null for no entity. */
  stored: Machine.Stored<T> | null
  woken: boolean
  published: boolean
}>

/**
 * Steps the entity `id` in the transaction that holds its lock. It reads the time and what is stored, which the machine
 * meets by the facts of the process, steps the ends of `runs`, and runs `body`. A step within a caller's transaction may
 * read no fact, and so gives null for `runs`.
 */
const stepping = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  to: Writer<T>,
  runs: ReadonlyArray<Held> | null,
  body: (tx: Transaction<T>) => Effect.Effect<A>,
): Effect.Effect<Stepped<T, A>> =>
  Effect.gen(function*() {
    const entity: Address = { name: d.program.name, id }
    // Read under the owner, for which a drain waits, and once the transaction holds its connection and its lock, so
    // that a step that waited for them while the process closed starts nothing either.
    const closing = runs === null || p.phase !== 'Running'
    const outputs: Array<Machine.Output<T>> = []
    const ended = new Map<Held, ReadonlyArray<Machine.Output<T>>>()
    let woken = false
    let published = false
    const now = yield* p.now
    const millis = DateTime.toEpochMillis(now)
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
      const facts = runs?.length === 0 && !p.activated.has(addressText(entity)) ? null : runs
      yield* settled(runs === null ? Machine.visit(d.program, read) : Machine.meet(d.program, read, facts, closing))
      for (const run of runs ?? []) {
        if (run.end === null) continue
        const from = outputs.length
        yield* tx.apply(run.end)
        ended.set(run, outputs.slice(from))
      }
    }
    const result = yield* body(tx)
    const { rang } = tx
    const fired = rang === undefined ? null : { key: rang.key, late: millis - DateTime.toEpochMillis(rang.at) }
    const stored = tx.machine?.stored ?? null
    const suspended = outputs.some(({ _tag }) => _tag === 'Suspended') ? stored?.suspension ?? null : null
    return { result, outputs, suspended, fired, ended, stored, woken, published }
  })

/**
 * Fires the next timer of the entity due by the transaction's time. The timers are read inside the transaction, so a
 * timer a step dropped since the storage read it as due fires nothing.
 */
const ringing = <T extends Types>(tx: Transaction<T>): Effect.Effect<void> =>
  Effect.gen(function*() {
    tx.rang = tx.machine === null ? undefined : Machine.nextTimer(tx.machine, tx.now)
    if (tx.rang !== undefined) yield* tx.apply({ _tag: 'Fire', key: tx.rang.key, incarnation: tx.rang.incarnation })
  })

/** What the calls of a transaction joined: the entities they stepped, or tried to, and what waits for its end. */
type Joined = {
  /** The process whose `transaction` opened it. */
  by: Process
  entities: Map<string, Readonly<{ d: Deployment<any>; id: string }>>
  /** What each call gave, in order, which the process tells once the transaction has committed. */
  gave: Array<Readonly<{ d: Deployment<any>; id: string; told: Telemetry.Told; published: boolean; link: Tracer.ExternalSpan | null }>>
  /** Hears what a call or a reading that did not end well ended by. */
  readonly fell: (cause: Cause.Cause<unknown>) => void
  ended: Deferred.Deferred<void>
}

/**
 * The door of the transaction of the client that the caller runs within, or null. Another runtime on the same client may
 * have opened it, which would step nothing for what this one is owed.
 */
const doorIn = (p: Process) =>
  Effect.map(doorOf<Joined>(p.sql), (door) =>
    door === null || door.joined.by === p ? door : defect('the call runs within a transaction of another runtime'))

/**
 * A step for a caller's `create` or `send`: one of its own, or a part of the transaction that `transaction` opened and
 * the call runs within. That transaction may yet roll back, so a step within it changes no fact of the process and reads
 * none. It stores what a process that closes stores, and starts nothing. It takes no owner, since the step that holds
 * the owner may wait for the lock or for the connection of this transaction.
 */
const called = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  body: (tx: Transaction<T>) => Effect.Effect<A>,
): Effect.Effect<A> =>
  Effect.flatMap(Effect.zip(doorIn(p), Telemetry.current), ([door, span]) => {
    if (door === null) return step(p, d, id, body)
    const { entities, ended, gave } = door.joined
    const entity: Address = { name: d.program.name, id }
    const address = addressText(entity)
    const visited = (to: Writer<T>) =>
      Effect.map(stepping(p, d, id, to, null, body), (done) => {
        gave.push({ d, id, told: { outputs: done.outputs, suspended: done.suspended, fired: null }, published: done.published, link: Telemetry.linkOf(span) })
        return done
      })
    return passing(door, Effect.suspend(() => {
      if (isStopped(p)) return refused(p, 'steps no entity')
      entities.set(address, { d, id })
      p.joined.set(address, (p.joined.get(address) ?? new Set()).add(ended))
      return Effect.map(undoing(door, writing(p, d, id, visited, 'joins')), (done) => {
        Telemetry.describe(span, done)
        return done.result
      })
    }))
  })

/**
 * `Runtime.transaction`. The calls of `effect` pass a door, which is shut before the transaction ends. A transaction
 * within another passes the outer door as a call does, and is a savepoint.
 *
 * Each entity that a call stepped is owed a step with no event, from when the door shuts. The host takes these steps
 * once the transaction has ended, however it ended, since a commit given as failed may have committed.
 *
 * What the process does at the end is the first `afterCommit` of the client's transaction, so that it comes before every
 * one of the body's. One of these may call the entities joined, whose steps wait for the end. `then` is what the host does
 * next, once.
 */
export const transaction = <A, E, R>(
  p: Process,
  effect: Effect.Effect<A, E, R>,
  then: Effect.Effect<void> = Effect.void,
): Effect.Effect<A, E | Unavailable, R> =>
  Effect.gen(function*() {
    const outer = yield* doorIn(p)
    if (isStopped(p)) return yield* answering(refused(p, 'opens no transaction'))
    // The storage begins the transaction by its own statement, so the caller's would be lost in silence.
    const asked = yield* SqlClient.BeginTransaction
    if (asked !== undefined) {
      return defect(`a transaction of the runtime begins by a statement of its own, and not by '${asked}'`)
    }
    // Whether a call or a reading within it, or within a transaction that it holds, died as `lasts` says.
    let met = false
    const joined: Joined = outer?.joined ?? {
      by: p,
      entities: new Map(),
      gave: [],
      fell: (cause) => void (met ||= lasts(cause)),
      ended: Deferred.makeUnsafe(),
    }
    let failed = false
    const own = Effect.onError(
      // A transaction that the body begins on another client begins as that client does, and not as this one.
      Effect.provideService(effect, SqlClient.BeginTransaction, undefined),
      () => Effect.sync(() => void (failed = true)),
    )
    const body = behind(p.sql, joined, own)
    // A failure of the body is its own. Any other is one of the database, or of a launch that is newer.
    const opened = (whole: Effect.Effect<A, unknown, R>): Effect.Effect<A, E | Unavailable, R> =>
      Effect.catchCause(transacting(p.sql, whole), (cause): Effect.Effect<never, E | Unavailable> => {
        if (failed) return Effect.failCause(cause as Cause.Cause<E>)
        const thrown = Cause.squash(cause)
        return answering(thrown instanceof Replaced ? replaced(p) : Effect.die(thrown))
      })
    if (outer !== null) {
      return yield* passing(outer, Effect.suspend(() => {
        const before = joined.gave.length
        // Within the savepoint: an interruption that comes as the client keeps it fails this fiber, and undoes no call.
        return opened(Effect.onError(body, () => Effect.sync(() => void (joined.gave.length = before))))
      }))
    }
    const owed = change(p, (open) => {
      // The last call of each entity, which the step owed to the entity links.
      const links = new Map(joined.gave.map(({ d, id, link }) => [addressText({ name: d.program.name, id }), link]))
      for (const [address, { d, id }] of joined.entities) owe(open(d), id, atOnce, { link: links.get(address) ?? null })
    })
    const left = (committed: boolean) => Effect.suspend(() => {
      if (Deferred.isDoneUnsafe(joined.ended)) return Effect.void
      const told = new Set<Signal>()
      for (const address of joined.entities.keys()) {
        const open = p.joined.get(address)
        if (open?.delete(joined.ended) === true && open.size === 0) p.joined.delete(address)
      }
      const thens: Array<Effect.Effect<void>> = []
      // A process that stopped tells its host of no suspension, as `acted` does: the next one tells of it by `suspended`.
      for (const { d, id, told: gave, published } of committed && !isStopped(p) ? joined.gave : []) {
        thens.push(p.stepped(d, id, gave))
        // A reading of the entity reads what is stored now, though another transaction may hold off the step owed.
        const waited = p.entities.get(addressText({ name: d.program.name, id }))
        if (published && waited !== undefined) told.add(waited.published)
      }
      for (const d of p.deployments.values()) {
        const ids = [...joined.entities.values()].flatMap((one) => one.d === d ? [one.id] : [])
        if (ids.length === 0) continue
        p.perform({ _tag: 'Visit', d, ids })
        // The visit takes the steps one after the other, and waits where another transaction holds an entity. The waker
        // waits for none, and so takes the steps of the entities after it.
        told.add(d.poked)
      }
      Deferred.doneUnsafe(joined.ended, Effect.void)
      return Effect.forEach([...[...told].map(tell), ...thens, then], (one) => one, { discard: true })
    })
    const whole = Effect.andThen(
      p.sql.afterCommit(left(true)),
      Effect.tap(Effect.ensuring(body, owed), () => sealed(p.sql, p.launch)),
    )
    const ended = Effect.onExit(opened(whole), () => left(false))
    // Asked once the transaction has ended, since nothing is asked within one. It is asked whatever the transaction failed
    // by: on PostgreSQL a body that handled the death fails by the error of its next statement. One given up asks nothing,
    // since its caller may be in a region that no interruption reaches, and would wait there for a connection.
    return yield* Effect.catchCause(ended, (cause) =>
      Effect.andThen(met && !Cause.hasInterrupts(cause) ? answering(standing(p)) : Effect.void, Effect.failCause(cause)))
  })

/**
 * Takes the steps owed to the entities `ids`, which a transaction stepped. Each waits for its turn, where a round only
 * tries: a round alone would find an entity that such transactions hold one after the other never free.
 */
export const visiting = <T extends Types>(p: Process, d: Deployment<T>, ids: ReadonlyArray<string>): Effect.Effect<void> =>
  Effect.forEach(ids, (id) =>
    guarded(p, d, id, owning(p, d, id, (entity) =>
      d.owed.has(id)
        ? Telemetry.spanned(owned(p, d, id, entity, () => Effect.void), { name: d.program.name, id }, 'owed')
        : Effect.void)), { discard: true })

/**
 * The event one run of the operation `started` ends with: `Complete` with its message, or `Die` with its cause. The
 * runner is given the id of its entity, the idempotency key where its delivery asks for one, and what it sends with,
 * taken as `sends` says. A run that ends interrupted by itself dies, since it neither completed nor died, and a run that
 * ended with no event would be held as running for ever. A runner is called only where the process still holds the run,
 * with no yield between, and the event of a run it no longer holds is recorded nowhere. The span of the run opens before
 * that question, so a run dropped before it began has a span, which ends interrupted.
 */
export const ran = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  started: Omit<Started<T>, '_tag'>,
  held: Held,
  sends: Sends,
): Effect.Effect<Machine.Event<T>, never, ServicesOf<T>> => {
  const { key, incarnation, operation } = started
  const entity: Address = { name: d.program.name, id }
  const runner = runnerOf(d.program, operation)
  if (runner === undefined) return Effect.die(new Error(`no runner for the operation under '${Machine.shownKey(key)}'`))
  // Called as the run begins, so that a runner that throws, and gives no effect, ends its own run alone.
  const run = Effect.flatMap(Telemetry.current, (span) => {
    held.span = span
    return !holds(p, entity, held)
      ? Effect.interrupt
      : runner.delivery === 'Idempotent' || runner.delivery === 'IdempotentDigest'
      ? runner.run(operation, { id, idempotencyKey: Machine.idempotencyKeyOf(p.database, entity, held)! })
      : runner.run(operation, { id })
  })
  const entities = entitiesOf(p, entity, key, incarnation, runner.delivery === 'Droppable', sends)
  const sent = Telemetry.spanned(Effect.provideService(run, Entities, entities), entity, `run.${operation._tag}`, {
    links: Telemetry.after(held.link),
    attributes: { 'effecttea.key': Machine.shownKey(key), 'effecttea.incarnation': incarnation },
  })
  return Effect.flatMap(Effect.exit(sent), (exit): Effect.Effect<Machine.Event<T>> => {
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
    const ended = Telemetry.spanned(step(p, d, id, () => Effect.void), { name: d.program.name, id }, 'end', {
      parent: run?.span ?? undefined,
    })
    return Effect.map(ended, () => run?.outputs ?? null)
  })

/** How a host takes the sends of a run. */
export type Sends = Readonly<{
  /**
   * Takes one attempt of a send, a step of its receiver, which gives no value where the receiver has no reply. It takes
   * the look for the receiver's deployment before it too, since a run that is cut must wait for no deploy. The runtime
   * takes one that fails in the database `again`. A rehearsal takes it once, under the lock of its world, and ends the run.
   */
  turn: <A>(attempt: Effect.Effect<Option.Option<A>>) => Effect.Effect<Option.Option<A>>
  /**
   * How long a send with no reply waits before it sends again, given the receiver's program and the mark of the signal
   * that ends the wait, taken before the send. The runtime waits for a resumption or a deploy. A rehearsal ends the run.
   */
  wait: (receiver: string, taken: Mark) => Effect.Effect<void>
}>

/**
 * One life of the run `run` of an operation: its runner, and the step of its end. The run takes a step that fails in the
 * database again by itself, and not by the waker, which a drain has stopped. The end is a fact of the process from then
 * on, so another step may step it meanwhile. A run its host interrupts, as a step dropped it or as the process stops,
 * records nothing.
 */
export const life = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  started: Started<T>,
  run: Held,
  sends: Sends,
): Effect.Effect<void, never, ServicesOf<T>> => {
  return Effect.flatMap(ran(p, d, id, started, run, sends), (event) =>
    // A step may drop the run before its fiber is interrupted, and the end of such a run is no step to take. A process that
    // stopped holds no run. Its stop ends the calls of the runner, so what a run ended with since may be the stop's doing.
    !holds(p, { name: d.program.name, id }, run)
      ? Effect.void
      : alone(p, d, id, 'the end of an operation', Effect.asVoid(again(p, finish(p, d, id, run, event))), () =>
        change(p, (open) => {
          open(p)
          run.stuck = true
        })))
}

/** Whether `cause` is a statement or a commit that failed, which the storage gives as a defect of `SqlError`. */
export const failedInDatabase = (cause: Cause.Cause<never>) => SqlError.isSqlError(Cause.squash(cause))

/** `call`, a call of a handle, with a failure of the database that passes as its error, and any other as it is. */
const answering = <A>(call: Effect.Effect<A>): Effect.Effect<A, Unavailable> =>
  Effect.catchCause(call, (cause) => {
    const thrown = Cause.squash(cause)
    const again = passes(thrown) || thrown instanceof Replaced
    return again ? Effect.fail(new Unavailable({ cause: thrown })) : Effect.failCause(cause)
  })

/**
 * Dies of `Replaced` where the process was replaced, and stops it. It takes no lock, and so waits for no write: a reading
 * that died of a migration read what is committed, and the number raised with it. It asks nothing within a transaction of
 * the client, and a question that itself fails tells nothing.
 */
const standing = (p: Process): Effect.Effect<void> =>
  Effect.suspend(() => {
    if (isStopped(p)) return p.phase === 'Replaced' ? Effect.die(new Replaced()) : Effect.void
    return Effect.catchCause(outside(p.sql, newestIs(p.sql, p.launch)), (cause) =>
      Cause.squash(cause) instanceof Replaced ? replaced(p) : Effect.void)
  })

/**
 * Whether `cause` holds a death that does not pass, which may be one of tables that a newer release migrated. After one
 * that passes nothing is asked, since the question would wait as long again for a server that does not answer. A deadlock
 * with the migration passes too, and the next reading of what the migration changed dies of the tables, and asks.
 */
const lasts = (cause: Cause.Cause<unknown>) => Cause.hasDies(cause) && !passes(Cause.squash(cause))

/**
 * `store`, whose every reading asks `standing` where it dies. A reading passes no gate, and one that dies may have met
 * what a newer release changed: a statement that the database fails, or a row that the schema of its table refuses. The
 * process would else log such a death at each `retry` of its waker, for as long as nothing of it writes. One place asks
 * for all of them, whatever calls them. Within a `transaction` of the runtime, its end asks.
 */
const asking = <T extends Types>(p: Process, { writing, ...readings }: Storage<T>): Storage<T> => {
  const asks = <A>(reading: Effect.Effect<A>) =>
    Effect.catchCause(reading, (cause) =>
      Effect.andThen(lasts(cause) ? standing(p) : Effect.void, Effect.failCause(cause)))
  type Reads = Effect.Effect<unknown> | ((...given: ReadonlyArray<unknown>) => Effect.Effect<unknown>)
  const asked = Object.entries(readings as Readonly<Record<string, Reads>>).map(([name, reading]) =>
    [name, Effect.isEffect(reading) ? asks(reading) : (...given: ReadonlyArray<unknown>) => asks(reading(...given))])
  return { writing, ...Object.fromEntries(asked) } as Storage<T>
}

/**
 * `one`, a step that a run takes, taken again `retry` after each failure in the database. The clock alone ends that wait,
 * since nothing tells the process that the database answers again.
 */
export const again = <A>(p: Process, one: Effect.Effect<A>): Effect.Effect<A> =>
  Effect.catchCauseIf(one, failedInDatabase, (cause) =>
    Effect.andThen(p.failed(cause, 'a transaction'), Effect.sleep(`${p.retry} millis`)).pipe(Effect.andThen(() => again(p, one))))

/** What `effect` gives, or null where it fails in the database, which the host hears under the name `what`. */
const orRetried = <A>(p: Process, effect: Effect.Effect<A>, what: string): Effect.Effect<A | null> =>
  Effect.catchCauseIf(effect, failedInDatabase, (cause) => Effect.as(p.failed(cause, what), null))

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
  Telemetry.answered(Effect.gen(function*() {
    yield* Effect.sync(() => Machine.offered(d.program, 'inbound', message))
    // An operation is given again the `NotFound` a run before it was given, so that a run after a crash acts alike.
    if (request._tag === 'Operation') {
      const kept = yield* d.storage.answer(id, 'Message', request)
      if (kept?._tag === 'NotFound') return kept
    }
    const answered = yield* called(p, d, id, (tx) =>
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
          (output) =>
            output._tag === 'Replied' || output._tag === 'Repeated' ? output.reply : output._tag === 'Failed' ? output : undefined,
        )
      }))
    // The defect is given once the transaction has committed, since the transaction may have activated the entity.
    return answered._tag === 'Failed' ? yield* Effect.die(answered.cause) : answered
  }), { name: d.program.name, id }, 'send')

/** Creates the entity `id` from `flags` under `request`, asked for by `from`. */
export const create = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  flags: T['flags'],
  request: Request,
  from: Origin<T['sender']>,
): Effect.Effect<Creation<T['rejection']>> =>
  Telemetry.answered(Effect.gen(function*() {
    yield* Effect.sync(() => Machine.offered(d.program, 'flags', flags))
    if (request._tag === 'Operation') {
      const kept = yield* d.storage.answer(id, 'Create', request)
      if (kept?._tag === 'Rejected') return kept
    }
    const answered = yield* called(p, d, id, (tx): Effect.Effect<Creation<T['rejection']> | Readonly<{ _tag: 'Defect'; cause: unknown }>> =>
      Effect.gen(function*() {
        if (tx.machine === null) {
          const started = Machine.start(d.program, id, flags, { at: tx.now, from }, request, tx.closing)
          if (started._tag === 'Defect') return started
          if (started._tag === 'Rejected') {
            if (request._tag === 'Operation') yield* tx.to.keepAnswer(id, 'Create', request, started.reply)
            return started.reply
          }
          yield* tx.created(started)
        } else yield* tx.apply({ _tag: 'Create', request })
        return answerOf(tx, (output) => output._tag === 'CreationReplied' ? output.reply : undefined)
      }))
    // A defect at creation stores nothing, and undoes no step, so that a transaction of the caller's may go on.
    return answered._tag === 'Defect' ? yield* Effect.die(answered.cause) : answered
  }), { name: d.program.name, id }, 'create')

/** An operator's resumption, in one transaction, with what it did read off the entity around it. */
export const resume = <T extends Types>(p: Process, d: Deployment<T>, id: string): Effect.Effect<Resumption> =>
  Telemetry.answered(step(p, d, id, (tx): Effect.Effect<Resumption> =>
    Effect.gen(function*() {
      const before = tx.machine
      if (before === null) return { _tag: 'NotFound' }
      if (before.stored.suspension === null) return { _tag: 'NotSuspended' }
      const after = yield* tx.apply({ _tag: 'Resume' })
      return after.stored.suspension === null
        ? { _tag: 'Resumed' }
        : { _tag: 'StillSuspended', cause: Machine.render(after.stored.suspension.cause) }
    })), { name: d.program.name, id }, 'resume')

/**
 * What one run of an operation sends with. Its request is the run's, with the name the operation gives, so a run
 * after a crash sends the same requests and is given the stored replies. A receiver that is suspended, or whose
 * program is not deployed, has no reply, and neither has a transaction that failed in the database: its host says what
 * the run then does. A receiver whose program dies on the message, or at the creation, gives its defect to the run. The
 * run dies of it unless its runner handles it, and its entity then suspends.
 */
const entitiesOf = (
  p: Process,
  entity: Address,
  key: Key,
  incarnation: number,
  droppable: boolean,
  { turn, wait }: Sends,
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
    id: string,
    attempt: (d: Deployment<any>) => Effect.Effect<A | null>,
  ): Effect.Effect<A> => {
    const waited = <B>(signal: Signal, check: Effect.Effect<B | null | undefined>) =>
      until(p, [signal], turn(Effect.map(check, Option.fromNullishOr)), () => Effect.interrupt, (taken) => wait(program.name, taken))
    // Each waits for the one signal that may end its wait, or an act on one entity would have every run that waits send.
    return Effect.flatMap(waited(p.deployed, Effect.sync(() => p.deployments.get(program.name))), (d) =>
      // A commit that failed may have committed, and the attempt sent again is then given the reply it stored.
      held(p, d, id, ({ resumed }) => waited(resumed, Effect.suspend(() => attempt(d)))))
  }
  return Entities.of({
    send: <T extends Types>(program: Receiver<T>, id: string, message: T['inbound'], name: string) =>
      Effect.flatMap(requested('sent', program.name, id, name), (request) =>
        answered(program, id, (d: Deployment<T>) =>
          Effect.map(
            send(p, d, id, message, request, { _tag: 'Entity', entity }),
            (reply): Reply<T['rejection']> | null => reply._tag === 'Suspended' ? null : reply,
          ))),
    create: <T extends Types>(program: Receiver<T>, id: string, name: string, ...[flags]: Flagged<T>) =>
      Effect.flatMap(requested('created', program.name, id, name), (request) =>
        answered(program, id, (d: Deployment<T>): Effect.Effect<Creation<T['rejection']> | null> =>
          create(p, d, id, flags === undefined ? null : flags, request, { _tag: 'Entity', entity }))),
  })
}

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
 * A step that the entity `id` is owed, with no caller to hear how it ends. One that fails in the database, or that found
 * the entity held by another transaction, stays owed, from after `retry`. One that dies otherwise passes the entity over in
 * this process.
 */
const guarded = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  effect: Effect.Effect<A | undefined>,
): Effect.Effect<A | undefined> => {
  const isHeld = (cause: Cause.Cause<never>) => Cause.squash(cause) instanceof Taken
  const stepped = Effect.catchCauseIf(effect, (cause) => failedInDatabase(cause) || isHeld(cause), (cause) =>
    Effect.flatMap(Effect.andThen(isHeld(cause) ? Effect.void : p.failed(cause, 'a transaction'), p.now), (now) => {
      const from = DateTime.toEpochMillis(now) + p.retry
      // Another step may have paid what was owed since this one let the entity go. Owed again, it would wake no one.
      const taken = isHeld(cause) ? { taken: true } : {}
      return Effect.as(change(p, (open) => d.owed.has(id) && owe(open(d), id, from, taken)), undefined)
    }))
  return alone(p, d, id, 'a step', stepped, (cause) => {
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
 * whether it left one to the next round. A step that fails in the database stays owed, and is taken after `retry`. `each`
 * is given each timer that a step fired.
 */
export const owing = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  most = Infinity,
  each: (id: string, timer: Machine.Due) => void = () => {},
): Effect.Effect<boolean> =>
  Effect.gen(function*() {
    if (d.restarts === null) {
      const found = yield* Telemetry.silent(orRetried(p, d.storage.interrupted, 'a reading of the operations to restart'))
      if (found === null) return false
      yield* change(p, (open) => {
        for (const id of found) owe(open(d), id, atOnce)
        open(d).restarts = new Set(found)
      })
    }
    const now = DateTime.toEpochMillis(yield* p.now)
    const tries = new Set<string>()
    let taken = 0
    for (const [id, owed] of d.owed) {
      // A step that fails is owed again behind the others, where this loop meets it again.
      if (tries.has(id) || isLater(p, d, id, now)) continue
      if (taken === most) return true
      tries.add(id)
      const rang = yield* guarded(p, d, id, tried(p, d, id))
      if (rang !== undefined) each(id, rang)
      // One that found the entity held took nothing. Counted, a share of these alone would have the next round begin at once.
      if (d.owed.get(id) !== owed) taken++
    }
    return false
  })

/** Whether the entity `id` is owed a step at a later time than `now`, as one whose step or fire failed or was held is. */
const isLater = <T extends Types>(p: Process, d: Deployment<T>, id: string, now: number): boolean => {
  const from = d.owed.get(id)?.from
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
    const { pass } = d
    // The timers fire between two shares of the restarts, and while the reading of what to restart fails. One that an owed
    // step fires counts too, as its entity may have another due, on a page that this pass has read already.
    const left = yield* owing(p, d, share, (id, timer) => {
      pass.fired++
      each(id, timer)
    })
    const now = DateTime.toEpochMillis(yield* p.now)
    const due = yield* Telemetry.silent(orRetried(p, dueOf(d, now, d.cursor), 'a reading of the due timers'))
    if (due === null) return null
    d.cursor = due.after
    pass.ready += due.ready.length
    if (due.after === '') d.pass = { fired: 0, ready: 0 }
    for (const id of due.ready) {
      // An entity whose step or fire failed waits for the retry, however soon the next round begins.
      if (isLater(p, d, id, now)) continue
      // Owed before it is tried, so that a step that holds the entity finds it owed once it lets go.
      yield* change(p, (open) => owe(open(d), id, now, { rings: true }))
      const timer = yield* guarded(p, d, id, tried(p, d, id))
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
    () => refused(p, `restarts no entity of '${d.program.name}'`),
  )

/**
 * Ends once each step under way has acted on its commit. A step holds the owner of its entity until then, and an owner
 * serves its waiters in order, so this waits for every owner at once, and for no step that begins later.
 */
const acted = (p: Process): Effect.Effect<void> =>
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
 * `Handle.sweep`. Each batch is a transaction, so that a sweep holds SQLite's one writer for a batch at a time. A
 * batch skips the rows a step holds, so the sweep ends at one that deletes nothing, and not at one that is not full.
 */
export const sweep = <T extends Types>(p: Process, d: Deployment<T>): Effect.Effect<number> =>
  Effect.gen(function*() {
    const now = DateTime.toEpochMillis(yield* p.now)
    let count = 0
    while (true) {
      const deleted = yield* writing(p, d, null, (to) => to.sweep(now))
      if (deleted === 0) return count
      count += deleted
    }
  })

/**
 * `Handle.reindex`. Each page is a transaction, so a crash leaves the rest to the next run. An entity that another
 * transaction holds is left to one of its own, which waits for the entity as a step does. So `reindex` holds no entity
 * while it waits for another, which would hold back a step, a timer or a launch for as long as a caller's transaction
 * lasts. It is refused within a transaction before it reads a page.
 */
const reindexing = <T extends Types>(p: Process, d: Deployment<T>): Effect.Effect<Reindexed> =>
  outside(p.sql, Effect.gen(function*() {
    let written = 0
    const failed: Array<Reindexed['failed'][number]> = []
    const taken = (ids: ReadonlyArray<string>, alone: string | null) =>
      Effect.map(writing(p, d, alone, (to) => to.reindex(ids)), (page) => {
        written += page.written
        for (const one of page.failed) failed.push(one)
        return page.held
      })
    const passed: Array<string> = []
    let after: string | undefined = ''
    while (after !== undefined) {
      const ids: ReadonlyArray<string> = (yield* d.storage.entities(after)).map(({ id }) => id)
      // A page of none passes the gate too, which refuses a process that a newer launch replaced.
      for (const id of yield* taken(ids, null)) passed.push(id)
      after = ids.length < batch ? undefined : ids[ids.length - 1]
    }
    for (const id of passed) yield* Effect.andThen(freed(p, d, id), taken([id], id))
    return { written, failed }
  }))

/** What `inspect` gives of what the storage read: the work under way by incarnation, and last what has none yet. */
const inspected = <T extends Types>(
  p: Process,
  id: string,
  stored: Machine.Stored<T>,
  suspension: Suspended | null,
): Inspected<T> => ({
  id,
  state: stored.state,
  mailbox: stored.mailbox,
  work: Object.values(stored.keys)
    .map((run) => ({
      key: run.key,
      incarnation: run.incarnation,
      work: run.work,
      idempotencyKey: Machine.idempotencyKeyOf(p.database, { name: stored.name, id }, run),
    }))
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
      storage: asking(p, storage(program, p.sql, outbox)),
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
      return answering(checked(id, request.requestId, create(p, d, id, flags, caller(request), callerOf(request))))
    },
    send: (id, message, request) =>
      answering(checked(id, request.requestId, send(p, d, id, message, caller(request), callerOf(request), keep))),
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
    sweep: answering(sweep(p, d)),
    suspended: answering(d.storage.suspended),
    inspect: (id) =>
      answering(checked(
        id,
        null,
        Effect.map(d.storage.inspect(id), (found) =>
          found === null ? null : inspected(p, id, found.stored, found.suspension)),
      )),
    resume: (id) => answering(checked(id, null, resume(p, d, id))),
  }
}
