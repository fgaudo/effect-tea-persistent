/**
 * The runtime on the transaction. It keeps one rule: every event is one transaction that reads the entity under a
 * lock, steps `Machine.step` from what it read, and writes. No entity is held in memory. The process holds facts:
 * the runs of the operations it started, each with its end, and the entities it activated, at most `remembered` of
 * them. Each transaction gives them to the machine, which decides: the runtime chooses no event from what it lacks.
 *
 * A reading that steps nothing, as `query` or `inspect`, reads the storage outside any lock of an entity. A reading
 * that waits holds nothing of the database while it waits: the process holds its signal, by entity.
 */
import * as Arr from 'effect/Array'
import * as Cause from 'effect/Cause'
import * as Data from 'effect/Data'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as FiberSet from 'effect/FiberSet'
import * as Latch from 'effect/Latch'
import * as Option from 'effect/Option'
import * as Queue from 'effect/Queue'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError } from 'effect/sql'
import * as Machine from './machine.ts'
import {
  type Address,
  checkProgram,
  type Answer,
  type Creation,
  defect,
  encode,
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
  createTables,
  type Found,
  passes,
  type Query,
  raise,
  type Reading,
  type Reindexed,
  type Storage,
  storage,
  type Suspended,
  transaction,
} from './storage.ts'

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
   * the timer.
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

/** What a launch takes. */
export interface Options {
  /**
   * How long the runtime waits before it tries again an operation's send to a receiver that has no reply yet, and a
   * transaction that failed in the database: a positive integer of milliseconds, 50 by default. A receiver resumed in
   * this process ends the wait of a send sooner.
   */
  readonly retry?: Readonly<{ millis: number }>
  /**
   * How often the runtime runs `expire` on each program deployed: every `millis`, a positive integer, 300 000 by
   * default. `'none'` leaves `expire` to an operator. A sweep that fails logs a warning with its cause, and the next
   * one runs at the next interval.
   */
  readonly sweep?: Readonly<{ millis: number }> | 'none'
  /**
   * How often the runtime looks for the steps of another runtime on its database, while a reading waits: every
   * `millis`, a positive integer, 1 000 by default. A step of this runtime ends the wait of a reading at once, and a
   * step of another runtime ends it at the next look. Nothing looks while no reading waits.
   */
  readonly look?: Readonly<{ millis: number }>
  /**
   * How long the closing of the scope waits for the operations under way that act at most once, so that a planned
   * stop gives none `unknown`: up to `millis`, a non-negative integer, 0 by default. The timers and the sweep stop
   * first. Calls are served meanwhile, and a deploy is refused. What still runs after the wait stops as in a crash.
   */
  readonly drain?: Readonly<{ millis: number }>
}

/** What a launch of the library's own tests takes: `probe` runs at each point of a transaction, given its entity. */
export interface Probed extends Options {
  readonly probe?: (point: Point, entity: Address) => Effect.Effect<void>
}

/**
 * How many entities a process remembers it activated. An entity with no operation in this process is activated by
 * the program deployed in its first transaction of the process, as after a crash. One forgotten is activated again,
 * which writes nothing where its stored work agrees with the program, so the bound costs time and never a rule.
 */
const remembered = 10_000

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
 * The defect of a step, a wait or a deploy in a process whose database a newer launch holds. A call of a handle gives
 * it as the cause of `Unavailable`, since the same call succeeds at the process of the newer launch.
 */
export class Replaced extends Error {
  override readonly message = 'a newer launch holds the database, and this runtime has stopped'
}

/**
 * What a caller does with one program's entities. An id that is empty or no text a database holds is the caller's
 * defect, and so is a request id that is no such text. Nothing is read or stored for a call refused. `create`, `send`,
 * `readAfter` and `resume` are refused within a transaction of the runtime's client: a step commits on a connection of
 * its own, and a wait would hold the connection that step may need. Once the scope the runtime was launched in has
 * closed, `create`, `send` and `resume` are the caller's defect, since an operation they stored would run nowhere.
 * Each call fails with `Unavailable` where the database failed it for a reason that passes. So does a `create`, a
 * `send`, a `readAfter` or a `resume` where a newer launch holds the database, and any other call is served there.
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
   * Writes the read model of every entity of the program again from its stored state. A row is written only where the
   * state it was computed from is still the one stored, by a statement that locks the entity's row first.
   */
  readonly reindex: Effect.Effect<Reindexed, Unavailable>
  /**
   * Deletes the callers' replies past their time, and the replies and the answers kept for work that has ended, and
   * gives how many went. No step reads them again. The sweep runs it at an interval.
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

/** A runtime launched on one client. */
export interface Runtime {
  /**
   * Deploys a program with its services, restarts the operations a crash interrupted, and gives its handle. The
   * program's timers fire from the start of the restarts, and a restart that fails in the database is tried again
   * after the launch's retry, so a deploy that ends leaves no entity it did not restart. A deploy is the deployer's
   * defect once the scope the runtime was launched in has begun to close, since no timer of the program would fire.
   * It dies where its restart of an entity finds that a newer launch holds the database, and in a process stopped so.
   *
   * `keep` is the time the callers' protocol retries for, counted to the last retry's step: the reply to each `send`
   * of the handle is kept for `keep.millis` from the step that answers. A `keep.millis` of 0 says the protocol sends
   * no retry, and stores no reply. `'forever'` keeps the replies for ever. A program served over two protocols gives
   * the longer time. A `keep.millis` that is no non-negative integer is the deployer's defect.
   *
   * With `outbox: true`, each creation of an entity and each step that changes its projection writes a row of
   * `effecttea_outbox` in the step's transaction. Without it, no row is written. The library never deletes a row
   * of the outbox: its reader deletes the rows it handled.
   */
  readonly deploy: <T extends Types>(
    program: Program<T>,
    options: Readonly<{ keep: Keep; outbox?: boolean }>,
  ) => Effect.Effect<Handle<T>, never, Exclude<T['services'], Entities>>
  /**
   * Ends once no operation runs in this process, no stored timer is due, save one the waker passed over, and the waker
   * owes no entity a step.
   */
  readonly settled: Effect.Effect<void>
}

/**
 * What drives a process in place of its fibers and its waker, as a rehearsal does. A driven process forks no
 * operation, and fires no timer by itself.
 */
export interface Driver {
  /** A run a committed step stored, which the process holds as under way, with no fiber. */
  readonly started: (entity: Address, started: Started<Types>) => void
  /** A committed step suspended the entity with `cause`. */
  readonly suspended: (entity: Address, cause: unknown) => void
  /** The deployment of a program that a run sends to and the process does not run, or a defect. */
  readonly deploy: (program: Receiver<any>) => Effect.Effect<Deployment<any>>
}

/**
 * The defect of a run of a driven process whose receiver has no reply yet. A launched process sends again after its
 * retry, and a driven one would wait for ever, so the run ends with this defect, and no step records it.
 */
export class Unanswered extends Error {
  readonly _tag = 'Unanswered'
}

/**
 * Starts a fiber at once, interruptible, with the context of a deploy, and holds it in a set of a scope of the
 * runtime. The fiber runs on the caller's stack until its first yield, and the closing of the scope interrupts it.
 */
type Fork = (effect: Effect.Effect<void>) => Fiber.Fiber<void>

export interface Deployment<T extends Types> {
  readonly program: Program<T>
  readonly storage: Storage<T>
  /** Forks an operation's fiber, and the look's, with the context of the deploy, which holds the program's services. */
  readonly fork: Fork
  /** Wakes the fiber that fires the stored timers, once a step arms one due before the time it sleeps until. */
  readonly poke: Queue.Queue<void>
  /**
   * The time the fiber that fires the timers sleeps until, in milliseconds. It is null while the fiber reads what is
   * due and fires it, and where it waits for a poke alone, so that every timer armed then pokes it.
   */
  next: number | null
  /** The entities whose fire died, as on a row no migration reads, which the waker passes over in this process. */
  readonly passed: Set<string>
  /**
   * The entities whose step's commit was given as failed, which the waker steps once more. The commit may have stored
   * a run to start or to stop, and the process acted on nothing of it. Each maps to false once a step of the waker
   * holds the entity's lock, and to true again where a commit of the entity is given as failed after that lock.
   */
  readonly lost: Map<string, boolean>
  /** The readings that wait, by entity: each with the step it waits past, and the signal that ends its wait. */
  readonly waits: Map<string, Set<Waiter>>
  /** Open while a reading waits, and closed otherwise. The fiber that looks for another runtime's steps waits on it. */
  readonly waited: Latch.Latch
}

/** A reading that waits for a step of its entity past `after`. `woken` is done once the entity may have one. */
interface Waiter {
  readonly after: number
  readonly woken: Deferred.Deferred<void>
}

/**
 * A run of an operation the process holds, from the transaction that stores it until a committed step has recorded
 * its end. The fiber is null until the process starts it after that commit, and for ever in a driven process. `end`
 * is the event the run ended with, and null while it runs.
 */
interface Held {
  readonly key: Key
  readonly incarnation: number
  /** How the operation is delivered: a drain waits for an at-most-once run, and a droppable one stops once dropped. */
  readonly delivery: Machine.Delivery | undefined
  fiber: Fiber.Fiber<void> | null
  end: Machine.Event<any> | null
}

interface Process {
  readonly sql: SqlClient.SqlClient
  /** The number the launch raised the database's to. A step that reads a higher one is a newer launch's to do. */
  readonly launch: number
  /** Interrupts the fibers of the process, and waits for none: the fiber that calls it may be one of them. */
  readonly stop: () => void
  readonly retry: number
  readonly look: number
  readonly probe: (point: Point, entity: Address) => Effect.Effect<void>
  readonly driver: Driver | undefined
  // The types of each deployment are those of its program, which a map by name cannot say.
  readonly deployments: Map<string, Deployment<any>>
  /** The runs of operations this process holds, by entity and by run: all the process holds of an entity. */
  readonly operations: Map<string, Map<string, Held>>
  /**
   * The entities this process activated, the most recently stepped last, at most `remembered` of them. A set keeps
   * the order its addresses were added in, which is all the bound needs: Effect's `Cache` computes values through an
   * effect, and this holds none.
   */
  readonly activated: Set<string>
  /** Done when an operation ends in this process or a timer fires, and then made anew: what `settled` waits on. */
  changed: Deferred.Deferred<void>
  /** Done when an entity is resumed or a program deployed, and then made anew: what a sender's retry waits on. */
  resumed: Deferred.Deferred<void>
  /**
   * `Closing` from the start of the closing, which refuses a deploy. `Closed` refuses a step and a wait too.
   * `Replaced` refuses a deploy and a wait, from the step that read the number of a newer launch.
   */
  phase: 'Running' | 'Closing' | 'Closed' | 'Replaced'
}

const addressOf = (entity: Address) => JSON.stringify([entity.name, entity.id])

/** The run of the work under `key` in `incarnation`, as the process names an operation's fiber. */
const under = (key: Key, incarnation: number) => `${Machine.keyText(key)}@${incarnation}`

const tell = (p: Process, signal: 'changed' | 'resumed') => {
  const was = p[signal]
  p[signal] = Deferred.makeUnsafe<void>()
  Deferred.doneUnsafe(was, Effect.void)
}

/** Forgets the run `held`, not a run started again under its name, and gives whether the process held it. */
const release = (p: Process, address: string, held: Held) => {
  const runs = p.operations.get(address)
  const run = under(held.key, held.incarnation)
  if (runs?.get(run) !== held) return false
  if (runs.delete(run) && runs.size === 0) p.operations.delete(address)
  return true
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
 * One transaction of the entity `id`, and then what the process does for what the transaction stored. The
 * transaction takes the entity's lock as it begins, reads the time and the entity, runs `body` and commits. The time
 * is read after the lock, so that a transaction that waited for another steps at the time it holds the entity.
 *
 * The transaction first gives `Machine.meet` what the process holds of the entity: its runs, or that it has not
 * activated the entity, where it holds no run of it and does not remember it. The machine activates the entity
 * where those facts ask for it. The transaction then steps each end the process recorded. An end is stepped by the
 * entity's first transaction after it, whoever began it, and again until the process forgets the run after a commit:
 * the machine drops an end stepped again, so the process's memory need not change with the commit.
 */
const inEntity = <T extends Types, A>(
  p: Process,
  d: Deployment<T>,
  id: string,
  body: (tx: Transaction<T>) => Effect.Effect<A>,
): Effect.Effect<A> =>
  Effect.suspend(() => {
    // An operation this step stored would run nowhere, and the next process would give `unknown` to one never run.
    if (p.phase === 'Closed') return defect('the runtime has closed, and steps no entity')
    const entity: Address = { name: d.program.name, id }
    const address = addressOf(entity)
    const outputs: Array<Machine.Output<T>> = []
    const claimed = new Map<Machine.Output<T>, Readonly<{ run: Held; was: Held | undefined }>>()
    const ended: Array<Held> = []
    const dropped: Array<Held> = []
    let woken = false
    let published = false
    let reached = false // A failure once the transaction reached its commit is a commit given as failed.
    const stepped = Effect.gen(function*() {
      if ((yield* d.storage.lock(id)) > p.launch) return yield* replaced(p)
      const now = yield* DateTime.now
      const millis = DateTime.toEpochMillis(now)
      const stored = yield* d.storage.load(id)
      const write = (moved: Machine.Transition<T>) =>
        Effect.gen(function*() {
          tx.machine = moved.machine
          outputs.push(...moved.outputs)
          if (moved.written !== null) yield* d.storage.write(id, moved.written, millis)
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
        outputs,
        apply: (event) =>
          Effect.suspend(() =>
            tx.machine === null
              ? Effect.die(new Error(`an event of '${id}', which is not stored`))
              : settled(Machine.step(d.program, tx.machine, event))
          ),
        created: (started) => Effect.asVoid(write(started)),
      }
      if (stored !== null) {
        const runs = [...(p.operations.get(address)?.values() ?? [])]
        const held = runs.length === 0 && !p.activated.has(address) ? null : runs
        yield* settled(Machine.meet(d.program, stored, held))
        for (const run of runs) {
          if (run.end === null) continue
          yield* tx.apply(run.end)
          ended.push(run)
        }
      }
      const result = yield* body(tx)
      // The runs the transaction stored are claimed before the commit. Another transaction of the entity may begin
      // between the commit and the fork of the fibers, and would otherwise start them again as runs no process holds.
      const runs = p.operations.get(address) ?? new Map<string, Held>()
      for (const output of outputs) {
        if (output._tag !== 'Started') continue
        const delivery = runnerOf(d.program, output.operation)?.delivery
        const run: Held = { key: output.key, incarnation: output.incarnation, delivery, fiber: null, end: null }
        const name = under(output.key, output.incarnation)
        claimed.set(output, { run, was: runs.get(name) })
        runs.set(name, run)
      }
      if (runs.size > 0) p.operations.set(address, runs)
      // A droppable run no key stored holds stops after the commit, whoever dropped it, as read under the lock.
      const kept = (run: Held) => tx.machine !== null && Machine.holds(tx.machine.stored, run.key, run.incarnation)
      for (const run of runs.values()) if (run.delivery === 'Droppable' && !kept(run)) dropped.push(run)
      yield* p.probe('BeforeCommit', entity)
      reached = true
      return result
    })
    // The process acts on nothing of a transaction that failed. A run it claimed leaves, and the record of a run it
    // started again comes back, with the end the transaction stepped.
    const unclaim = Effect.sync(() => {
      for (const { run, was } of claimed.values()) {
        const runs = p.operations.get(address)
        if (runs?.get(under(run.key, run.incarnation)) !== run) continue
        if (was === undefined) release(p, address, run)
        else runs.set(under(was.key, was.incarnation), was)
      }
      // A commit given as failed may have committed, and its caller may never step the entity again, so the waker
      // owes the entity a step. A step owed already waits for `retry`, as one whose own commit failed does.
      if (reached) {
        if (!d.lost.has(id)) Queue.offerUnsafe(d.poke, undefined)
        d.lost.set(id, true)
      }
      tell(p, 'changed') // A run left with no fiber to end, so whoever waits for the runs looks again.
    })
    // What the process does for what the transaction stored is one synchronous step, so that no other fiber
    // changes the process between a check and the act it guards. The runs are forked last, once the process holds
    // every fact the step changed, since a fiber starts on this stack.
    const acted = () => {
      remember(p, address)
      // The ends the transaction stepped are stored, so the process forgets their runs.
      for (const run of ended) release(p, address, run)
      // A run forgotten already ended in this step, on a fiber that may be this one, or another step stopped it.
      for (const run of dropped) if (release(p, address, run)) run.fiber?.interruptUnsafe()
      const started: Array<Started<T>> = []
      for (const output of outputs) {
        if (output._tag === 'Started') started.push(output)
        else if (output._tag === 'Suspended') p.driver?.suspended(entity, output.cause)
        else if (output._tag === 'Armed') {
          const at = DateTime.toEpochMillis(output.timer.at)
          if (d.next === null || at < d.next) Queue.offerUnsafe(d.poke, undefined)
        }
      }
      // A sender that was answered `Suspended` sends again once an entity leaves its suspension.
      if (woken) tell(p, 'resumed')
      // The readings that wait for the entity read again once a step has committed another projection.
      if (published) wake(d, id)
      for (const output of started) {
        // A transaction that began after the commit may have dropped the run, and so may this step, or the end of
        // a run forked before it, whose first steps run on this stack.
        const run = claimed.get(output)?.run
        if (run === undefined || p.operations.get(address)?.get(under(run.key, run.incarnation)) !== run) continue
        if (p.driver === undefined) run.fiber = d.fork(operating(p, d, id, output, run))
        else p.driver.started(entity, output)
      }
    }
    const committed = Effect.tap(transaction(p.sql, stepped), p.probe('AfterCommit', entity))
    // The commit and what follows it are one region no interruption divides, so that a caller that gives up after
    // the commit still leaves the stored operations running.
    return Effect.uninterruptible(
      Effect.map(committed.pipe(Effect.onError(() => unclaim), Effect.orDie), (result) => (acted(), result)),
    )
  })

type Started<T extends Types> = Extract<Machine.Output<T>, Readonly<{ _tag: 'Started' }>>

/**
 * One run of the operation `started`, and the event the run ends with: `Complete` with its message, or `Die` with its
 * cause. The runner is given the idempotency key its delivery asks for, and `entities` of its delivery to send with.
 * A run that ends interrupted by itself dies, since it neither completed nor died, and a run that ended with no
 * event would be held as running for ever. A run of a driven process that dies of `Unanswered` gives no event, and
 * dies of it. A launched process and a rehearsal both run an operation by this function, and only step its event.
 */
export const ended = <T extends Types>(
  program: Program<T>,
  started: Omit<Started<T>, '_tag'>,
  entities: (droppable: boolean) => Entities['Service'],
): Effect.Effect<Machine.Event<T>, never, Exclude<T['services'], Entities>> => {
  const { key, incarnation, operation } = started
  const runner = runnerOf(program, operation)
  if (runner === undefined) return Effect.die(new Error(`no runner for the operation under '${Machine.shownKey(key)}'`))
  const ran = runner.delivery === 'Idempotent' || runner.delivery === 'IdempotentDigest'
    ? runner.run(operation, started.idempotencyKey)
    : runner.run(operation)
  const sent = Effect.provideService(ran, Entities, entities(runner.delivery === 'Droppable'))
  return Effect.flatMap(Effect.exit(sent), (exit): Effect.Effect<Machine.Event<T>> => {
    if (Exit.isSuccess(exit)) return Effect.succeed({ _tag: 'Complete', key, incarnation, message: exit.value })
    const squashed = Cause.squash(exit.cause)
    if (squashed instanceof Unanswered) return Effect.failCause(exit.cause)
    // An interruption from outside ends this fiber before it gets here, since Effect skips the handler of
    // `Effect.exit` in a fiber that is interrupted and interruptible. So an interruption here is the operation's own.
    const cause = Cause.hasInterruptsOnly(exit.cause)
      ? new Error(`the operation under '${Machine.shownKey(key)}' ended interrupted, and neither completed nor died`)
      : squashed
    return Effect.succeed({ _tag: 'Die', key, incarnation, cause })
  })
}

/**
 * The fiber of the run `run` of an operation. It runs the operation with the program's services, and records the
 * event the run ended with in the run, as a fact of the process. A transaction of the entity then steps the end:
 * the fiber's own, which does nothing else, or another's that took the lock before it. A run the runtime
 * interrupts, as its step dropped it or as the process stops, records nothing.
 */
const operating = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  started: Started<T>,
  run: Held,
): Effect.Effect<void> => {
  const entity: Address = { name: d.program.name, id }
  const { key, incarnation } = started
  const recorded = Effect.flatMap(
    ended(d.program, started, (droppable) => entitiesOf(p, entity, key, incarnation, droppable)),
    (event) => {
      run.end = event
      return persisting(p, inEntity(p, d, id, () => Effect.void))
    },
  )
  // The fiber is forked with the context of the deploy, which holds the program's services.
  return (Effect.asVoid(recorded) as Effect.Effect<void>).pipe(Effect.ensuring(Effect.sync(() => tell(p, 'changed'))))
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

/**
 * Runs the transaction `effect` again after `retry` while it fails in the database, as a deadlock fails it on
 * PostgreSQL. It records an operation's end, which only the operation's fiber holds, so a failure must not lose it.
 * A commit that failed may have committed, and the event run again is then one the machine ignores.
 */
const persisting = <A>(p: Process, effect: Effect.Effect<A>): Effect.Effect<A> =>
  Effect.catchCauseIf(
    effect,
    failedInDatabase,
    (cause) => Effect.andThen(retried(cause), Effect.andThen(Effect.sleep(`${p.retry} millis`), persisting(p, effect))),
  )

/** Ends the wait of each reading of the entity `id` whose `after` is before `step`, or of every one without it. */
const wake = <T extends Types>(d: Deployment<T>, id: string, step?: number) => {
  for (const waiter of d.waits.get(id) ?? []) {
    if (step === undefined || waiter.after < step) Deferred.doneUnsafe(waiter.woken, Effect.void)
  }
}

/**
 * `Handle.readAfter`: the reading of the entity `id` once its step is past `after`. The reading enlists its
 * signal before it reads, so that a step that commits between the reading and the wait ends the wait. One
 * `acquireUseRelease` enlists and delists it, so that a reading interrupted at any point leaves nothing in the
 * process. A set of the waiters of each entity is all the process keeps. Effect's `RcMap` counts the uses of a
 * resource by key, and gives no look at a key that acquires nothing, which a step needs to find no waiter at no cost.
 */
const awaited = <T extends Types>(p: Process, d: Deployment<T>, id: string, after: number): Effect.Effect<Reading<T>> =>
  Effect.suspend(() => {
    // A runtime that stopped steps nothing, so a reading would wait for ever. The reading looks and enlists in one
    // synchronous step, so that no closing of the scope falls between the two and misses it.
    const enlisted = Effect.suspend((): Effect.Effect<Waiter> => {
      if (p.phase === 'Closed') return Effect.interrupt
      if (p.phase === 'Replaced') return Effect.die(new Replaced())
      const waiter: Waiter = { after, woken: Deferred.makeUnsafe<void>() }
      const waiters = d.waits.get(id) ?? new Set<Waiter>()
      waiters.add(waiter)
      d.waits.set(id, waiters)
      Latch.openUnsafe(d.waited)
      return Effect.succeed(waiter)
    })
    const delisted = (waiter: Waiter) =>
      Effect.sync(() => {
        const waiters = d.waits.get(id)
        waiters?.delete(waiter)
        if (waiters?.size === 0) d.waits.delete(id)
        if (d.waits.size === 0) Latch.closeUnsafe(d.waited)
      })
    const once = Effect.acquireUseRelease(
      enlisted,
      (waiter) =>
        Effect.flatMap(d.storage.projected(id), (read) =>
          read !== null && read.step > after ? Effect.succeed(read) : Effect.as(Deferred.await(waiter.woken), null)),
      delisted,
    )
    return Effect.flatMap(once, (read) => read === null ? awaited(p, d, id, after) : Effect.succeed(read))
  })

/**
 * Ends the waits of the readings whose entity another runtime stepped: the one fiber of a deployment that looks at
 * the database on a clock. A step of this process wakes its entity's readings itself, after its commit, and a step
 * of another runtime tells this process nothing. So while a reading waits, the fiber reads the steps of the
 * entities waited for, every `look`, in statements of `batch` entities, and wakes each reading whose entity is past
 * the step it waits past. It reads the entities this process steps too, so a step whose commit was given as failed,
 * and that told no reading, ends their wait at the next look. A look that fails in the database wakes nothing, and
 * the next one reads again.
 */
const looking = <T extends Types>(p: Process, d: Deployment<T>): Effect.Effect<never> =>
  Effect.forever(Effect.gen(function*() {
    // Nothing is read while no reading waits.
    yield* Latch.await(d.waited)
    yield* Effect.sleep(`${p.look} millis`)
    for (const ids of Arr.chunksOf([...d.waits.keys()], batch)) {
      const found = yield* Effect.catchCauseIf(
        d.storage.steps(ids),
        failedInDatabase,
        (cause) => Effect.as(retried(cause, 'a reading of the steps waited for'), []),
      )
      for (const { id, step } of found) wake(d, id, step)
    }
  }))

/**
 * Ends every reading that waits in the process with `end`, and refuses every one that begins after, and every step:
 * what the closing of the runtime's scope does, and the kill of a rehearsal's process. No step would end their wait.
 */
const halt = (p: Process, phase: 'Closed' | 'Replaced' = 'Closed', end: Effect.Effect<never> = Effect.interrupt) => {
  p.phase = phase
  for (const d of p.deployments.values()) {
    for (const waiters of d.waits.values()) {
      for (const waiter of waiters) Deferred.doneUnsafe(waiter.woken, end)
    }
  }
}

/**
 * Stops the process whose step read the number of a newer launch, and gives the step's refusal. The process stops as
 * a closing with no drain stops it, since its work is the newer launch's: its readings end, it forgets its runs, and
 * it steps nothing more. It says so in the log before it interrupts its fibers, since the step may be one of theirs.
 */
const replaced = (p: Process): Effect.Effect<never> =>
  Effect.suspend(() => {
    const told = p.phase === 'Replaced' ? Effect.void : Effect.logError(new Replaced().message)
    halt(p, 'Replaced', Effect.die(new Replaced()))
    p.operations.clear()
    return Effect.andThen(told, Effect.suspend(() => (p.stop(), Effect.die(new Replaced()))))
  })

/** The last output of a transaction that `pick` reads an answer from. */
const answerOf = <T extends Types, A>(tx: Transaction<T>, pick: (output: Machine.Output<T>) => A | undefined): A => {
  for (let at = tx.outputs.length - 1; at >= 0; at--) {
    const output = tx.outputs[at]
    const answer = output === undefined ? undefined : pick(output)
    if (answer !== undefined) return answer
  }
  throw new Error('the transaction of a request gave no answer to it')
}

/**
 * Sends `message` to the entity `id` under `request`, from `from`. A defect of the program on the message is given to
 * whoever sent it, as a defect at a creation is, and stores nothing of the message.
 */
const send = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  message: T['inbound'],
  request: Request,
  from: Origin<T['sender']>,
  keep?: number,
): Effect.Effect<Answer<T['rejection']>> =>
  Effect.gen(function*() {
    // A message that does not encode is its caller's defect, and reaches no entity.
    yield* Effect.sync(() => encode(d.program.schemas.inbound, message, 'inbound message'))
    // An operation is given again the `NotFound` a run before it was given, so that a run after a crash acts alike.
    if (request._tag === 'Operation') {
      const kept = yield* d.storage.answer(id, 'Message', request)
      if (kept?._tag === 'NotFound') return kept
    }
    const answered = yield* inEntity(p, d, id, (tx) =>
      Effect.gen(function*() {
        if (tx.machine === null) {
          const none = { _tag: 'NotFound' } as const
          if (request._tag === 'Operation') yield* d.storage.keepAnswer(id, 'Message', request, none)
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

const create = <T extends Types>(
  p: Process,
  d: Deployment<T>,
  id: string,
  flags: T['flags'],
  request: Request,
): Effect.Effect<Creation<T['rejection']>> =>
  Effect.gen(function*() {
    yield* Effect.sync(() => encode(d.program.schemas.flags, flags, 'value of the flags'))
    if (request._tag === 'Operation') {
      const kept = yield* d.storage.answer(id, 'Create', request)
      if (kept?._tag === 'Rejected') return kept
    }
    return yield* inEntity(p, d, id, (tx): Effect.Effect<Creation<T['rejection']>> =>
      Effect.gen(function*() {
        if (tx.machine === null) {
          const started = Machine.start(d.program, id, flags, tx.now, request)
          // A defect at creation stores nothing, and its creator is given the defect.
          if (started._tag === 'Defect') return yield* Effect.die(started.cause)
          if (started._tag === 'Rejected') {
            if (request._tag === 'Operation') yield* d.storage.keepAnswer(id, 'Create', request, started.reply)
            return started.reply
          }
          yield* tx.created(started)
        } else yield* tx.apply({ _tag: 'Create', request })
        return answerOf(tx, (output) => output._tag === 'CreationReplied' ? output.reply : undefined)
      }))
  })

/** An operator's resumption, in one transaction, with what it did read off the entity around it. */
const resume = <T extends Types>(p: Process, d: Deployment<T>, id: string) =>
  inEntity(p, d, id, (tx): Effect.Effect<Operated> =>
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
 * program is not deployed yet, has no reply: the run sends again after `retry`, or sooner once an entity is resumed
 * or a program deployed in this process. A transaction that failed in the database has no reply either, and the run
 * sends again after `retry`. A receiver whose program dies on the message, or at the creation, gives its defect to
 * the run. The run dies of it unless its runner handles it, and its entity then suspends, as on a defect of its own.
 */
const entitiesOf = (p: Process, entity: Address, key: Key, incarnation: number, droppable: boolean) => {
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
    Effect.suspend(() => {
      // The signal is taken before the attempt, so that a resumption between the answer and the wait ends the wait.
      const resumed = p.resumed
      const d = p.deployments.get(program.name)
      // A commit that failed may have committed, and the attempt sent again is then given the reply it stored.
      const attempted = d === undefined
        ? p.driver === undefined ? Effect.succeed(null) : Effect.flatMap(p.driver.deploy(program), attempt)
        : Effect.catchCauseIf(attempt(d), failedInDatabase, (cause) => Effect.as(retried(cause), null))
      return Effect.flatMap(attempted, (answer) =>
        answer !== null
          ? Effect.succeed(answer)
          : p.driver !== undefined
          ? Effect.die(new Unanswered(`a receiver of ${program.name} has no reply yet`))
          : Effect.flatMap(
            Effect.race(Deferred.await(resumed), Effect.sleep(`${p.retry} millis`)),
            () => answered(program, attempt),
          ))
    })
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
 * Fires the next timer of the entity `id` due by the transaction's time, in a transaction of the entity, and gives
 * the timer it fired, or undefined for none. The timers are read inside the transaction, so a timer a step dropped
 * since the storage read it as due fires nothing. The waker and a rehearsal both fire a timer by this function.
 */
const firing = <T extends Types>(p: Process, d: Deployment<T>, id: string): Effect.Effect<Machine.Due | undefined> =>
  inEntity(p, d, id, (tx) =>
    Effect.gen(function*() {
      const next = tx.machine === null ? undefined : Machine.nextTimer(tx.machine, tx.now)
      if (next !== undefined) yield* tx.apply({ _tag: 'Fire', key: next.key, incarnation: next.incarnation })
      return next
    }))

/**
 * Steps each entity of a program whose state holds an operation, which runs again the operations a crash
 * interrupted: what a deploy does once its program is deployed, and a rehearsal's restart. The restarts are the
 * runtime's own transactions, tried again while they fail in the database.
 */
const restarting = <T extends Types>(p: Process, d: Deployment<T>): Effect.Effect<void> =>
  Effect.flatMap(persisting(p, d.storage.interrupted), (ids) =>
    Effect.forEach(ids, (id) => persisting(p, inEntity(p, d, id, () => Effect.void)), { discard: true }))

/** `due` without the entities passed over, read past a page of them alone, so that they hold back no other timer. */
const dueOf = <T extends Types>(d: Deployment<T>, now: number) =>
  Effect.gen(function*() {
    let after = ''
    while (true) {
      const due = yield* d.storage.due(now, after)
      const ready = due.ready.filter((id) => !d.passed.has(id))
      if (ready.length > 0 || due.ready.length < batch) return { ready, next: due.next }
      after = due.ready[due.ready.length - 1]!
    }
  })

/**
 * A transaction of the waker on the entity `id`. One that fails in the database is read again at a later round. One
 * that dies otherwise, on a row no migration reads, is logged once, and the entity is passed over in this process.
 */
const guarded = <T extends Types, A>(
  d: Deployment<T>,
  id: string,
  what: string,
  effect: Effect.Effect<A | undefined>,
): Effect.Effect<A | undefined> =>
  effect.pipe(
    Effect.catchCauseIf(failedInDatabase, (cause) => Effect.as(retried(cause), undefined)),
    // No test holds the guard of an interruption: the region is uninterruptible, and the closing waits for it.
    Effect.catchCauseIf((cause) => !Cause.hasInterrupts(cause), (cause) => {
      d.passed.add(id)
      d.lost.delete(id)
      return Effect.as(Effect.logError(`${what} of ${d.program.name} '${id}' died; it waits for a deploy`, cause), undefined)
    }),
  )

/**
 * Fires the stored timers of a program's entities: the one fiber of a deployment that waits on time. It reads the
 * entities with a timer due, fires each timer in a transaction of its entity, and sleeps until the earliest time
 * stored, or until a step arms a timer before that time. It first takes the steps owed after a commit lost.
 */
const waking = <T extends Types>(p: Process, d: Deployment<T>): Effect.Effect<never> =>
  Effect.forever(Effect.gen(function*() {
    // The time slept until is cleared before the reading, so that a step of another entity that commits its timer
    // after the reading's snapshot pokes the waker, whatever the time of the round before.
    d.next = null
    // An entity leaves once a step has committed and no commit since its lock was given as failed, so that `settled`
    // waits for the step, and a commit lost after its lock is owed another step. A step that fails stays owed.
    for (const id of [...d.lost.keys()]) {
      const owed = Effect.tap(
        inEntity(p, d, id, () => Effect.sync(() => void d.lost.set(id, false))),
        () => Effect.sync(() => d.lost.get(id) === false && d.lost.delete(id)),
      )
      yield* guarded(d, id, 'a step', owed)
    }
    const now = yield* DateTime.now
    // A reading that fails in the database fires nothing, and is read again after `retry`, or sooner at a poke.
    const due = yield* Effect.catchCauseIf(
      dueOf(d, DateTime.toEpochMillis(now)),
      failedInDatabase,
      (cause) => Effect.as(retried(cause, 'a reading of the due timers'), null),
    )
    if (due === null) {
      yield* Effect.race(Queue.take(d.poke), Effect.sleep(`${p.retry} millis`))
      return
    }
    let fired = 0
    const passed = d.passed.size
    for (const id of due.ready) {
      // A fire that fails in the database fires nothing, and its timer is read again as one due and not fired.
      const fire = guarded(d, id, 'a fire', firing(p, d, id))
      while ((yield* fire) !== undefined) fired++
    }
    tell(p, 'changed')
    // An entity passed over is read past at once, since no reading fires it again.
    if (fired > 0 || d.passed.size > passed) return
    d.next = due.next
    // A timer that is due and did not fire is read again after `retry`, and not at once. The time is read again
    // after the reading of what is due, which waits on the network on a server: a clock that moved meanwhile would
    // make the waker sleep past the time stored.
    const after = DateTime.toEpochMillis(yield* DateTime.now)
    const timed = due.ready.length > 0 ? p.retry : due.next === null ? null : Math.max(0, due.next - after)
    // A step owed is taken again after `retry` at the latest, and a timer due sooner fires at its time.
    const wait = d.lost.size > 0 ? Math.min(timed ?? p.retry, p.retry) : timed
    yield* Effect.race(Queue.take(d.poke), wait === null ? Effect.never : Effect.sleep(`${wait} millis`))
  }))

/**
 * Runs `expire` on a program's entities every `millis`, for ever. A sweep that fails is logged with its cause, and
 * the deployment goes on.
 */
const sweeping = <T extends Types>(d: Deployment<T>, millis: number): Effect.Effect<never> =>
  Effect.forever(Effect.andThen(
    Effect.sleep(`${millis} millis`),
    Effect.catchCause(expiring(d), (cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.failCause(cause)
        : Effect.logWarning('a sweep failed; the next one runs at the next interval', cause).pipe(
          Effect.annotateLogs({ name: d.program.name }),
        )),
  ))

const expiring = <T extends Types>(d: Deployment<T>) =>
  Effect.flatMap(DateTime.now, (now) => d.storage.expire(DateTime.toEpochMillis(now)))

/** What `inspect` gives of what the storage read: the work under way ordered by incarnation, the oldest first. */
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
    .sort((one, other) => one.incarnation - other.incarnation),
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
 * id is not empty. Where `sql` is given, `effect` steps the entity, and a call within a transaction of the client is
 * refused too: the step would commit with the caller's transaction, after the process started the operations the
 * step stored. Anything refused is the caller's defect, and nothing is read or stored for it.
 */
const checked = <A>(
  id: string,
  requestId: string | null,
  effect: Effect.Effect<A>,
  sql?: SqlClient.SqlClient,
): Effect.Effect<A> =>
  Effect.flatMap(
    sql === undefined ? Effect.succeedNone : Effect.serviceOption(sql.transactionService),
    (open) => {
      const reason = idFault(id) ?? (requestId === null ? undefined : requestIdFault(requestId)) ??
        (Option.isSome(open) ? 'the call runs within a transaction of the client of the runtime' : undefined)
      return reason === undefined ? effect : defect(reason)
    },
  )

/** The milliseconds, at least `least`, of the option `what`, or `otherwise` where it is left out, else a defect. */
const given = (what: string, option: unknown, least: 0 | 1, otherwise?: number): number => {
  const millis = option === undefined ? otherwise : (option as { millis?: unknown } | null)?.millis
  if (typeof millis === 'number' && Number.isSafeInteger(millis) && millis >= least) return millis
  const integer = least === 0 ? 'non-negative integer' : 'positive integer'
  return defect(`the ${what} is ${JSON.stringify(option)}, which is no ${integer} of millis`)
}

/** The time a caller's reply is kept, in milliseconds, or undefined for ever. A `keep` left out is a defect. */
export const keptFor = (keep: Keep): number | undefined => keep === 'forever' ? undefined : given('keep', keep, 0)

/** Ends once the process holds no run that acts at most once. It takes its signal before it looks, as `settled`. */
const drained = (p: Process): Effect.Effect<void> =>
  Effect.suspend(() => {
    const next = p.changed
    for (const runs of p.operations.values()) {
      for (const run of runs.values()) {
        if (run.delivery === 'AtMostOnce') return Effect.andThen(Deferred.await(next), drained(p))
      }
    }
    return Effect.void
  })

const processOf = (given: Pick<Process, 'sql' | 'launch' | 'stop' | 'retry' | 'look' | 'probe' | 'driver'>): Process => ({
  ...given,
  deployments: new Map(),
  operations: new Map(),
  activated: new Set(),
  changed: Deferred.makeUnsafe<void>(),
  resumed: Deferred.makeUnsafe<void>(),
  phase: 'Running',
})

/** Deploys `program` in the process once it is checked, and starts the fibers `start` forks with it. */
const deployed = <T extends Types>(
  p: Process,
  program: Program<T>,
  outbox: boolean,
  fork: Fork,
  start: (d: Deployment<T>) => void = () => {},
): Effect.Effect<Deployment<T>> =>
  Effect.gen(function*() {
    yield* Effect.sync(() => checkProgram(program))
    // A deploy steps the entities a crash interrupted, so it is refused within a transaction, as a call is.
    if (Option.isSome(yield* Effect.serviceOption(p.sql.transactionService))) {
      return defect('the deploy runs within a transaction of the client of the runtime')
    }
    const d: Deployment<T> = {
      program,
      storage: storage(program, p.sql, outbox),
      fork,
      poke: yield* Queue.sliding<void>(1),
      next: null,
      passed: new Set(),
      lost: new Map(),
      waits: new Map(),
      waited: Latch.makeUnsafe(),
    }
    yield* d.storage.indexed
    // The checks, the deployment and its fibers are one synchronous step, so that two deploys of one name take it
    // once, a deploy refused as deployed already finds a whole deployment, and no waker is forked once they stop.
    return yield* Effect.suspend(() => {
      if (p.phase === 'Replaced') return Effect.die(new Replaced())
      if (p.phase !== 'Running') return defect(`the runtime closes, and does not deploy '${program.name}'`)
      if (p.deployments.has(program.name)) return defect(`the program '${program.name}' is deployed already`)
      p.deployments.set(program.name, d)
      tell(p, 'resumed')
      start(d)
      return Effect.succeed(d)
    })
  })

/** The handle of the deployment `d`. A caller's reply is kept for `keep` milliseconds, or for ever if undefined. */
const handleOf = <T extends Types>(p: Process, d: Deployment<T>, keep: number | undefined): Handle<T> => {
  const caller = (request: Readonly<{ requestId: string }>): Request => ({ _tag: 'Caller', id: request.requestId })
  return {
    create: (id, request) => {
      const flags = (request as { flags?: unknown }).flags ?? null
      return answering(checked(id, request.requestId, create(p, d, id, flags, caller(request)), p.sql))
    },
    send: (id, message, request) => {
      const asked = caller(request)
      // A sender left out is `null`, the sender of a program that takes none.
      const from = originOf<T['sender']>(asked, request.sender === undefined ? null : request.sender)
      return answering(checked(id, request.requestId, send(p, d, id, message, asked, from, keep), p.sql))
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
        p.sql,
      )),
    query: (query) => answering(asked(query, d.storage.query)),
    reindex: answering(d.storage.reindex),
    expire: answering(expiring(d)),
    suspended: answering(d.storage.suspended),
    inspect: (id) =>
      answering(checked(
        id,
        null,
        Effect.map(d.storage.inspect(id), (found) =>
          found === null ? null : inspected(id, found.stored, found.suspension)),
      )),
    resume: (id) => answering(checked(id, null, resume(p, d, id), p.sql)),
  }
}

/** The steps of a process that a driver runs by hand, as `rehearse` does, on the client given. */
export const drive = (sql: SqlClient.SqlClient, driver: Driver) => {
  // The driver is given each run in place of a fiber.
  const unforked: Fork = () => {
    throw new Error('a driven process forks no fiber')
  }
  // A driven process takes no number. Its world holds a database of its own, and kills it before it drives the next.
  const p = processOf({ sql, launch: Infinity, stop: () => {}, retry: 1, look: 1, probe: () => Effect.void, driver })
  return {
    /** The process is killed: its readings that wait are interrupted and its steps refused, as a closed runtime's. */
    stop: () => halt(p),
    deploy: <T extends Types>(program: Program<T>) =>
      deployed(p, program, false, unforked),
    /** One transaction of the entity `id`, as every event of the runtime runs. */
    step: <T extends Types, A>(d: Deployment<T>, id: string, body: (tx: Transaction<T>) => Effect.Effect<A>) =>
      inEntity(p, d, id, body),
    /** Fires the entity's next timer due by the time, as the waker does, and gives it, or undefined for none. */
    fire: <T extends Types>(d: Deployment<T>, id: string) => firing(p, d, id),
    /** Steps the entities whose state holds an operation, as a deploy does. */
    restart: <T extends Types>(d: Deployment<T>) => restarting(p, d),
    send: <T extends Types>(
      d: Deployment<T>,
      id: string,
      message: T['inbound'],
      request: Request,
      from: Origin<T['sender']>,
      keep?: number,
    ) => send(p, d, id, message, request, from, keep),
    create: <T extends Types>(d: Deployment<T>, id: string, flags: T['flags'], request: Request) =>
      create(p, d, id, flags, request),
    resume: <T extends Types>(d: Deployment<T>, id: string) => resume(p, d, id),
    /** The handle of the deployment, as the runtime's `deploy` gives it. */
    handle: <T extends Types>(d: Deployment<T>, keep: number | undefined) => handleOf(p, d, keep),
    /** The process forgets the run, once its completion was stepped. */
    release: (entity: Address, key: Key, incarnation: number) => {
      const run = p.operations.get(addressOf(entity))?.get(under(key, incarnation))
      if (run !== undefined) release(p, addressOf(entity), run)
    },
    /** A stored entity as the process holds it, with no lock and no activation. */
    machine: <T extends Types>(entity: Address, stored: Machine.Stored<T>): Machine.Machine<T> =>
      Machine.heldBy(stored, [...(p.operations.get(addressOf(entity))?.values() ?? [])]),
    entities: (entity: Address, key: Key, incarnation: number, droppable: boolean) =>
      entitiesOf(p, entity, key, incarnation, droppable),
  }
}

/** A process driven by hand, as `drive` gives it. */
export type Driven = ReturnType<typeof drive>

/** `launch` with a probe, for the library's own tests: `index.ts` does not export it. */
export const launchProbed = (options: Probed = {}): Effect.Effect<Runtime, never, SqlClient.SqlClient | Scope.Scope> =>
  Effect.gen(function*() {
    const retry = given('retry', options.retry, 1, 50)
    const sweep = options.sweep === 'none' ? 'none' : given('sweep', options.sweep, 1, 300_000)
    const look = given('look', options.look, 1, 1_000)
    const drain = given('drain', options.drain, 0, 0)
    const sql = yield* SqlClient.SqlClient
    yield* createTables([])
    const launch = yield* raise
    const work = yield* Scope.make()
    const clocks = yield* Scope.make()
    const sets: Array<Iterable<Fiber.Fiber<void, unknown>>> = []
    const stop = () => sets.forEach((set) => [...set].forEach((fiber) => fiber.interruptUnsafe()))
    const probe = options.probe ?? (() => Effect.void)
    const p = processOf({ sql, launch, stop, retry, look, probe, driver: undefined })
    // The fibers live in two scopes of the runtime's own, which one finalizer closes in its order, whatever order
    // the launcher's scope runs its finalizers in. The timers and the sweeps stop first, so that the wait is for
    // what already runs and what it starts. A reading that waits runs on its caller's fiber, which `halt` interrupts.
    yield* Effect.addFinalizer((exit) =>
      Effect.gen(function*() {
        p.phase = 'Closing'
        yield* Scope.close(clocks, exit)
        if (drain > 0) yield* Effect.timeoutOption(drained(p), `${drain} millis`)
        halt(p)
        yield* Scope.close(work, exit)
      }))

    const forksIn = (scope: Scope.Scope): Effect.Effect<Fork> =>
      // Forks from the deploy's context: the deploy refuses a transaction before its first fork.
      Effect.flatMap(Effect.provideService(FiberSet.make<void>(), Scope.Scope, scope), (set) => {
        sets.push(set)
        // Forks from the deploy's context: the deploy refuses a transaction before its first fork.
        return FiberSet.runtime(set)()
      })

    const deploy = <T extends Types>(program: Program<T>, options: Readonly<{ keep: Keep; outbox?: boolean }>) =>
      Effect.gen(function*() {
        const keep = yield* Effect.sync(() => keptFor(options.keep))
        const fork = yield* forksIn(work)
        const clock = yield* forksIn(clocks)
        // The deployment is whole before the restarts, so that a deploy whose restarts wait on the database, or whose
        // caller gives up, leaves the program deployed with its waker and its sweep.
        const d = yield* deployed(
          p,
          program,
          options.outbox === true,
          fork,
          (d) => {
            clock(waking(p, d))
            fork(looking(p, d))
            if (sweep !== 'none') clock(sweeping(d, sweep))
          },
        )
        // An operation a crash interrupted is one this process does not run, so a transaction of its entity starts it.
        yield* restarting(p, d)
        return handleOf(p, d, keep)
      })

    const quiet = Effect.gen(function*() {
      if (p.operations.size > 0) return false
      const now = DateTime.toEpochMillis(yield* DateTime.now)
      for (const d of p.deployments.values()) {
        if (d.lost.size > 0) return false
        if ((yield* dueOf(d, now)).ready.length > 0) return false
      }
      return true
    })
    // The signal is taken before the look, so whatever ends after the look completes it, and `settled` looks again.
    const settled: Effect.Effect<void> = Effect.suspend(() => {
      const next = p.changed
      return Effect.flatMap(quiet, (is) => is ? Effect.void : Effect.flatMap(Deferred.await(next), () => settled))
    })

    return { deploy, settled }
  })

/**
 * Launches the runtime on the client. It creates the tables of the storage, and holds the database from then on: it
 * waits for the steps under way of an older launch, whose process then steps nothing more. A retry, a sweep or a look
 * that is no positive integer of milliseconds is the launcher's defect, and so is a drain that is no non-negative one.
 */
export const launch = (options: Options = {}): Effect.Effect<Runtime, never, SqlClient.SqlClient | Scope.Scope> =>
  launchProbed(options)
