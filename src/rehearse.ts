/**
 * A rehearsal is a host of the process of `process.ts`, as the runtime is, on a database of SQLite in memory of its
 * own. The test holds the clock and answers the operations: the rehearsal starts no run and takes no round by itself.
 * So a rehearsal stores and reads back what the runtime does, through the migrations, and answers what the runtime
 * answers. It runs an operation, takes a round of the timers and restarts the entities by the process's own
 * functions, and chooses only when. It steps no machine and writes no storage itself, and imports nothing of the
 * runtime's fibers.
 */
import { SqliteClient } from '@effect/sql-sqlite-node'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Scope from 'effect/Scope'
import * as Semaphore from 'effect/Semaphore'
import { SqlClient } from 'effect/sql'
import * as Machine from './machine.ts'
import {
  type Address,
  addressText,
  callerOf,
  canonical,
  checkProgram,
  type Creation,
  encode,
  Entities,
  type Flagged,
  type FlagsOf,
  type IdempotencyKey,
  idFault,
  InvariantDefect,
  isTimer,
  type Key,
  type Origin,
  type Piece,
  type Program,
  type Request,
  requestIdFault,
  runnerOf,
  type SenderOf,
  type ServicesOf,
  type Types,
} from './program.ts'
import * as Process from './process.ts'
import { type Deployment, type Handle, type Keep, keptFor, type Resumption, type Unavailable } from './process.ts'
import { createTables, outside, type Suspended } from './storage.ts'

/**
 * The defect of an act that suspended an entity, or of a send to an entity that is suspended: the entity, and the
 * cause of its suspension. The entity stays suspended, as the runtime leaves it, and `resume` acts on it as an
 * operator does. The cause of an entity suspended before the act is the text an operator reads. A send whose message
 * is a defect of the program suspends nothing, and fails with that defect, as `Handle.send` does.
 */
export class EntitySuspended extends Error {
  readonly _tag = 'EntitySuspended'
  constructor(readonly entity: Address, override readonly cause: unknown) {
    super(`${entity.name} '${entity.id}' is suspended: ${Machine.render(cause)}`)
  }
}

/**
 * The defect of a run whose receiver has no reply yet, since it is suspended or its program is not deployed. The
 * runtime sends again after the resumption or the deploy, and a rehearsal would wait for ever, so the run ends with this
 * defect, beside its runner, and no step records it.
 */
export class Unanswered extends Error {
  readonly _tag = 'Unanswered'
}

/**
 * Work under way under a key, in one incarnation. The key is its name, and the parameter as its schema encodes it
 * for a key that takes one.
 */
export interface Pending<Work = unknown> {
  /** The key the work is under. */
  readonly key: Key
  /** The incarnation of the run under way, which its answer carries. */
  readonly incarnation: number
  /**
   * The idempotency key the operation's runner is given: its digest for a runner declared with `operation.digest`. It is
   * null for a timer, and for an operation whose runner is given none, as in `Handle.inspect`. In a rehearsal the id of
   * the database, which ends the key, is `in-rehearsal`.
   */
  readonly idempotencyKey: IdempotencyKey | null
  /** The operation or the timer, as the stored state holds it: a test asserts it by value. */
  readonly work: Work
}

/** The parameter a key takes after its name, or nothing for a key without one. */
type Parameter<T extends Types, K> = K extends keyof T['parameter'] ? [parameter: T['parameter'][K]] : []

/** The last argument of a call, which may be left out where each of its fields may. */
type Last<Request> = {} extends Request ? [request?: Request] : [request: Request]

/**
 * The request of a rehearsal's message: who sends it, and the request id the test names, if any. A program whose
 * sender is `null` may leave the sender out, and then the request whole, as a caller of the runtime does.
 */
type SentBy<T extends Types> = Last<Readonly<{ requestId?: string }> & SenderOf<T>>

/** The request of a creation in a world: its flags and who asks, each left out where the program's is `null`. */
type CreatedBy<T extends Types> = Last<FlagsOf<T> & SenderOf<T>>

/** The work under way under a key of `T`, as `pending` gives it. */
type PendingOf<T extends Types> = Pending<Piece<T['operation'], T['internal']>>

/** What a rehearsal does to one entity, whether it runs alone or in a world. */
interface Acts<T extends Types> {
  /** The entity's state, as the runtime reads it back after the last act of the test. */
  readonly state: Effect.Effect<T['state']>
  /** The entity's projection, as a caller reads it after the last act of the test. */
  readonly projection: Effect.Effect<T['projection']>
  /**
   * Delivers an inbound message from a caller, as `Handle.send` does. Given a request id, it is a request the test
   * names, whose reply is kept for the whole rehearsal, as by a deploy with `keep: 'forever'`: a second send under the
   * same request id is given that reply, whatever message it carries. Without a request id, each send is a new
   * request, which stores no reply. A message that is a defect of the program fails the send with that defect: the
   * entity is not suspended, and nothing of the message is stored. A send to the entity while it is suspended fails
   * with `EntitySuspended`, and nothing of its message is stored either.
   */
  readonly send: (message: T['inbound'], ...request: SentBy<T>) => Effect.Effect<Machine.StoredReply<T['rejection']>>
  /**
   * Delivers an inbound message from another entity's operation, as a new run of it. The entity need not exist: the
   * test answers for it. Under the address of an entity of the world, the run is none of that entity's own.
   */
  readonly sendFrom: (message: T['inbound'], entity: Address) => Effect.Effect<Machine.StoredReply<T['rejection']>>
  /**
   * The work under way under `key`, one of the program's own, with its parameter for a key that takes one. Fails
   * the test when there is none.
   */
  readonly pending: <K extends T['key']>(key: K, ...parameter: Parameter<T, K>) => Effect.Effect<PendingOf<T>>
  /** The work under way under `key`, as `pending` gives it, or null when there is none. */
  readonly underWay: <K extends T['key']>(key: K, ...parameter: Parameter<T, K>) => Effect.Effect<PendingOf<T> | null>
  /**
   * Completes an operation with `message`. It is dropped when the operation's incarnation has moved on. It fails the
   * test when the step that handles it returns the same operation under its key, which would run again at once.
   * Given a key, it completes the work under way under the key, and fails the test when there is none. It fails the test
   * on a timer too, which `fire` is for.
   */
  readonly answer: {
    <K extends T['key']>(
      key: K,
      ...rest: [...parameter: Parameter<T, K>, message: T['internal']]
    ): Effect.Effect<'Delivered' | 'Dropped'>
    (pending: Pending, message: T['internal']): Effect.Effect<'Delivered' | 'Dropped'>
  }
  /**
   * Time moves to the timer's time, never back, and every timer of the world due by then fires, as `advance` fires
   * them. So a test does nothing between two timers due at one time, which the runtime may. It is `Dropped` when the
   * timer is not under way by its turn, and moves no time when it is not under way at the call. Given a key, it is
   * the timer under way under the key. It fails the test on an operation, which `answer` is for.
   */
  readonly fire: {
    <K extends T['key']>(key: K, ...parameter: Parameter<T, K>): Effect.Effect<'Delivered' | 'Dropped'>
    (pending: Pending): Effect.Effect<'Delivered' | 'Dropped'>
  }
  /** The entity's suspension, as `Handle.suspended` lists it, or null for an entity that is not suspended. */
  readonly suspension: Effect.Effect<Suspended | null>
  /**
   * An operator resumes the entity, as `Handle.resume` does, and is told what the resumption did. It fails the test, as
   * `answer` does, where the end of an operation that the suspension kept returns the same operation.
   */
  readonly resume: Effect.Effect<Resumption>
}

/** A rehearsal of one entity, as `rehearse` gives it to the scenario: what the test does to the entity, and reads of it. */
export interface Rehearsal<T extends Types> extends Acts<T> {
  /**
   * The process dies after the last commit, and a new one runs the entity from what was stored. As in the runtime,
   * it activates the entity at once where the entity holds an operation, and at its next transaction otherwise: an
   * act of the test, or the time of a stored timer. At-most-once operations under way deliver their `unknown`
   * message instead of running again.
   */
  readonly restart: Effect.Effect<void>
  /**
   * A deploy: the process dies, and `program`, a new version, runs the entity from what was stored, as `restart`
   * says. A program that changes or drops an operation under way, or delivers it otherwise, suspends the entity,
   * and the deploy fails with `EntitySuspended`. What the new version changes of an entity that holds no operation
   * shows at the entity's next transaction, so a test acts on the entity before it reads the new work. A program
   * that cannot run as written, or one under another name, fails before the process dies.
   */
  readonly deploy: (program: Program<T>) => Effect.Effect<void>
  /**
   * Time passes by `duration`. Each timer due within it fires at its time, in the order of the times, and its
   * message is handled before the next one fires. Of two timers of one entity due at one time, the one whose key
   * comes first by the JSON of its name and its parameter fires first, as in the runtime. It fails the test where a
   * timer fires twice in one state with no message accepted and no `unknown` told between, whatever time has passed, or
   * where an entity arms 1,000 timers due no later than one that fired, since the runtime would go on for ever. A defect
   * suspends its entity alone, and fails the act once time has passed.
   */
  readonly advance: (duration: Duration.Input) => Effect.Effect<void>
}

/** An entity of a world: what a rehearsal does to one entity, and the runs of its operations. */
export interface Member<T extends Types> extends Acts<T> {
  /**
   * Runs the operation's runner, and completes the operation with its message, as `answer` does. What the runner sends
   * reaches the entities of the world, each in a step of its own. A runner that dies suspends its entity, as in the
   * runtime. A receiver has no reply while it is suspended, or while the world does not run its program. The run then
   * fails beside its runner, which is told nothing, and the operation stays under way. A restart or a deploy during the
   * run interrupts it, and leaves its operation under way too. So does a test that interrupts it, unless the run had
   * recorded its end. A run cut so stores nothing more by a send, a handle or a transaction, from its finalizers either, as
   * in the runtime. What it does by a member or by `World.create` is the test's own act, and is stored. A droppable
   * operation that a step drops meanwhile goes on to its end, and its message is dropped, while the runtime would
   * interrupt it. It fails the test when the work under `pending` is not an operation running in that incarnation.
   */
  readonly run: {
    (pending: Pending): Effect.Effect<'Delivered' | 'Dropped', never, ServicesOf<T>>
    /**
     * Runs the runner to its end, drops its message, and restarts the world: the process died between the replies
     * the runner was given and the completion. The next run of the operation is given the stored replies. A runner that
     * dies has no message to drop: its entity is suspended, as without `crash`, and nothing restarts.
     */
    (pending: Pending, options: Readonly<{ crash: true }>): Effect.Effect<void, never, ServicesOf<T>>
    /** Runs the operation under way under `key`, and fails the test when there is none. */
    <K extends T['key']>(
      key: K,
      ...parameter: Parameter<T, K>
    ): Effect.Effect<'Delivered' | 'Dropped', never, ServicesOf<T>>
    <K extends T['key']>(
      key: K,
      ...rest: [...parameter: Parameter<T, K>, options: Readonly<{ crash: true }>]
    ): Effect.Effect<void, never, ServicesOf<T>>
  }
}

/**
 * Entities on one process together, with one time for all of them. An act happens whole, as each send of a run does. So
 * an act under way that the test interrupts, as by `Effect.timeout`, goes on to its end, and the next act tells what the
 * interrupted act suspended, unless the exit of that act already does. A `transaction` alone is undone, and a `run` is
 * cut, as `Member.run` says.
 */
export interface World {
  /**
   * Creates an entity of `program` for a caller, as `Handle.create` does with the `flags` and the `sender` of its request.
   * The world runs the program under its name from then on. It fails the test when the world runs another program under
   * that name, and when the program's `init` rejects the creation: a test of a rejection calls `init` itself, which is
   * pure, or creates by a handle or from a runner, whose `create` is answered `Rejected`.
   */
  readonly create: <T extends Types>(program: Program<T>, id: string, ...request: CreatedBy<T>) => Effect.Effect<Member<T>>
  /**
   * Creates an entity of `program` for another entity's operation, as a new run of it, and otherwise as `create` does. The
   * other entity need not exist, as for `sendFrom`. The flags come last, and are left out where the program's flags
   * are `null`.
   */
  readonly createFrom: <T extends Types>(
    program: Program<T>,
    id: string,
    entity: Address,
    ...flags: Flagged<T>
  ) => Effect.Effect<Member<T>>
  /**
   * The member of an entity of `program` that exists, whoever created it: a handle, as a boundary does, or a runner.
   * The test then runs its operations, or answers them. It fails the test when no such entity is stored, which a
   * handle's `read` answers by null, and when the world runs another program under that name.
   */
  readonly member: <T extends Types>(program: Program<T>, id: string) => Effect.Effect<Member<T>>
  /**
   * The handle of `program`, as the runtime's `deploy` gives it, for a boundary the test runs against the world. The
   * reply to each `send` of the handle is kept for `keep`, on the world's time, as the `keep` of a deploy says. It
   * fails the test when the world runs another program under that name. Each call is an act of the test, at the world's
   * time, answered as the runtime answers it: a send to a suspended entity is answered `Suspended`. Where a runner
   * makes it, the run fails with what the call suspended, and not the call. A call reaches the version of the program
   * the world runs when it is made, so a handle taken before a deploy reaches the new version. A `readAfter` is no act:
   * a test forks it, and the act that changes the projection answers it. A restart or a deploy interrupts one that
   * still waits, as the death of the process does.
   */
  readonly handle: <T extends Types>(program: Program<T>, options: Readonly<{ keep: Keep }>) => Effect.Effect<Handle<T>>
  /**
   * The process dies after the last commit, and a new one runs every entity from what was stored, as
   * `Rehearsal.restart` says: it activates at once the entities that hold an operation.
   */
  readonly restart: Effect.Effect<void>
  /**
   * A deploy of a new version of a program: the process dies, and a new one runs every entity, those of the program
   * by the new version, as `Rehearsal.deploy` says. A program under a name the world does not run yet is deployed in
   * the process that runs, as the runtime's `deploy` does it. So a test deploys a program that only a runner
   * reaches: until then, a send to it has no reply. A program that cannot run as written fails the test before the
   * process dies.
   */
  readonly deploy: <T extends Types>(program: Program<T>) => Effect.Effect<void>
  /** Time passes by `duration` for every entity of the world, as `Rehearsal.advance` says. */
  readonly advance: (duration: Duration.Input) => Effect.Effect<void>
  /**
   * The runtime's `transaction` on the world's database, `sql`, for a boundary the test runs against the world. It is
   * one act of the test, and the work it started is under way as it ends. Any other act within it is a defect, save a
   * call of a handle that joins it or that only reads. It fails once it has committed where a call suspended an entity,
   * save one that a runner makes, whose run fails in its place. A transaction under way that the test interrupts is
   * undone. So is one asked for before a `restart`, before a `deploy` of a new version, and before the end of the
   * scenario. It then ends interrupted, as one that the test interrupts does, and either may have committed just
   * before. What `effect` leaves to the client's `afterCommit` runs after the act, and its calls are acts of their own.
   */
  readonly transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E | Unavailable, R>
  /**
   * The world's database, a SQLite in memory, for the application's own tables and for a boundary that writes them. A
   * test may have it fail a step, as by a trigger. The act or the run that the step is a part of then fails with that
   * failure, save a run whose runner was given it by a call of a handle. An act that moves the time stops there. A step
   * that the test asked for, as by `send`, `answer` or the end of a `run`, is the test's to ask for again. Where the
   * database failed the end of an operation, a `run` of it stores that end and calls no runner, or drops it with
   * `{ crash: true }`. Any other step, as that of a timer, is taken by the next act that moves the time, as
   * `advance(0)`, or that steps its entity, and by a transaction. A restart or the deploy of a new version takes that of
   * an operation alone, and fires no timer.
   */
  readonly sql: SqlClient.SqlClient
}

/** What a library's test watches of a world: each run a committed step started, and the points of each transaction. */
export type Watch = Readonly<{
  started?: (entity: Address, pending: Pending) => void
  probe?: Process.Process['probe']
}>

const isSame = (one: Address, other: Address) => addressText(one) === addressText(other)

type Run = Readonly<{ key: Key; incarnation: number }>

/** Whether two runs are one: the same key, in the same incarnation. */
const isRun = (one: Run, other: Run) => Machine.runText(one) === Machine.runText(other)

/** A program's own deaths, with the reason the runtime gives them. */
const invariant = (reason: string) => Effect.die(new InvariantDefect({ reason }))

const millisOf = DateTime.toEpochMillis

/** The id of the database in a rehearsal: the same in every one, and as long as one that is drawn. */
const database = 'in-rehearsal'

/** An act, or a run with its sends: whoever takes turns, and tells what fell in them. Once over, it tells nothing more. */
type Teller = { over: boolean }

/**
 * A run of a world that goes on: who tells what fell in it, and the process that it began in. It is `cut` from when
 * something cuts it until its finalizers have ended. A context that holds its `key` is that of its runner, of a fiber of
 * it, or of whoever calls a service that it made.
 */
type Life = {
  readonly key: Context.Reference<boolean>
  readonly teller: Teller
  readonly began: Process.Process
  readonly cut: Deferred.Deferred<void>
}

/** How many worlds were made, which tells apart the runs of two worlds, as where a runner of one rehearses another. */
let worlds = 0

/**
 * What fell in a turn of `by`: an entity that a step suspended, that a round passed over or that loops, or a step that the
 * database failed, which names no entity.
 */
type Fall = Readonly<{ entity: Address | null; cause: Cause.Cause<never>; by: Teller }>

/** How many timers an entity arms, each due no later than one that fired, until a rehearsal says they never end. */
const mostArmed = 1_000

/**
 * The strict rule of a world, which hears what each committed step gave: a program that the runtime would run round
 * without end fails the test.
 */
const makeStrict = () => {
  // By entity, the latest due time that a timer of it fired with. From then on, the states its timers fired in, and the
  // timers it armed due no later. Each is held by its incarnation, since a step that joins a transaction tells of the
  // timers stored already too.
  const firings = new Map<string, { due: number; states: Set<string>; armed: Set<number> }>()
  // The runs that ended by `unknown`, whose message a suspension may keep past its step.
  const unknown = new Set<string>()
  return {
    /**
     * Why the program never stops after `outputs`, or undefined. It is pure, and its state alone says when a timer is
     * due. So a timer that fires twice in one state, with no message accepted and no `unknown` told between, fires for
     * as long as the operations answer alike, whatever the time. States that never come back end at `mostArmed`. An
     * operation loops where the step of its own end returns it.
     */
    loop: (entity: Address, program: Program<any>, outputs: ReadonlyArray<Machine.Output<any>>): string | undefined => {
      const which = addressText(entity)
      const shown = (key: Key) => `under '${Machine.shownKey(key)}' of ${entity.name} '${entity.id}'`
      for (const output of outputs) {
        if (output._tag === 'Recorded' && output.unknown === true) unknown.add(which + Machine.runText(output))
        else if (output._tag === 'Replied' && output.reply._tag === 'Accepted') firings.delete(which)
        else if (output._tag === 'Armed') {
          const last = firings.get(which)
          if (last !== undefined && millisOf(output.timer.at) <= last.due) last.armed.add(output.incarnation)
        } else if (output._tag === 'Delivered') {
          const { key, work, before, next } = output
          if (!isTimer(work)) {
            // The run was cut and did not end, so what the program starts again may end this time. Its `unknown` may also
            // send the entity back to a state that a timer fired in.
            const cut = unknown.delete(which + Machine.runText(output))
            if (cut) firings.delete(which)
            if (cut || !Machine.isSame(program, key, work, next)) continue
            return `the operation ${shown(key)} came back the same on its completion, and runs again at once`
          }
          const due = millisOf(work.at)
          let last = firings.get(which)
          // A due time later than every one before is no loop, as of a timer that catches up.
          if (last === undefined || due > last.due) firings.set(which, last = { due, states: new Set(), armed: new Set() })
          const state = canonical(encode(program.schemas.state, before, 'state'))
          const met = last.states.has(state)
          last.states.add(state)
          if (!met && last.armed.size < mostArmed) continue
          return `the timer ${shown(key)}, due at ${DateTime.formatIso(work.at)}, fires ` +
            (met
              ? 'again in a state it fired in before, and would for ever: where it is due at the time of a step, move ' +
                'the time between the two'
              : `after ${mostArmed} timers armed due no later, and time would never pass`)
        }
      }
      return undefined
    },
    /** A process that starts anew forgets the firings, since a crash is no loop, and a deploy brings another program. */
    restarted: () => firings.clear(),
  }
}

/** A rehearsal starts at a whole millisecond, as `advance` moves by whole milliseconds. */
const startsAt = (at: DateTime.Utc): Effect.Effect<void> =>
  Effect.suspend(() =>
    Number.isInteger(millisOf(at))
      ? Effect.void
      : Effect.die(`a rehearsal starts at a whole millisecond, not ${millisOf(at)}`)
  )

/** Whether `outputs` delivered the work of `pending`. */
const outcome = (pending: Pending, outputs: ReadonlyArray<Machine.Output<Types>>) =>
  outputs.some((output) => output._tag === 'Delivered' && isRun(output, pending)) ? 'Delivered' as const : 'Dropped' as const

/** What `makeWorld` gives: the world, and the end of its process. */
type Made = World & {
  /**
   * The end of the scenario. It waits for the turns asked for before, halts the process, so that a fiber that outlives the
   * scenario sends nothing more, and tells whatever fell and no one told.
   */
  readonly ended: Effect.Effect<void>
  /** Begins to close the process, as the closing of a runtime does, until a restart. No act of the public API does. */
  readonly closing: Effect.Effect<void>
}

/**
 * The world of a rehearsal on the client `sql`: the programs it runs by name, the process, and the time, which every
 * entity shares. Nothing happens by itself. Each act of the test is a turn under one lock, and so is each part of a send of
 * a run, so that a scenario that acts from two fibers steps as the runtime would, one transaction after another.
 */
const makeWorld = Effect.fnUntraced(function*(sql: SqlClient.SqlClient, at: DateTime.Utc, watch: Watch) {
  const prefix = `effecttea/rehearse/Running/${++worlds}`
  /** Who tells what falls in an act of a run of this world, one that is over too, or null for an act of the test. */
  const Running = Context.Reference<Teller | null>(prefix, { defaultValue: () => null })
  /** The runs of this world that go on, in the order that they began. */
  const going = new Set<Life>()
  let runs = 0
  /**
   * The runs that go on in which an act of `context` may be made. A service that keeps the context of a run adds it to that
   * of its caller. So each run has a key of its own, or the service would hide the run that calls it.
   */
  const goingIn = (context: Context.Context<never>) => [...going].filter(({ key }) => Context.get(context, key))
  /** Who tells what falls in the act made here: of the runs that go on the last that began, or else what `Running` holds. */
  const tellerHere = Effect.map(Effect.context<never>(), (context) =>
    goingIn(context).at(-1)?.teller ?? Context.get(context, Running))
  let now = millisOf(at)
  // What fell and no one has told, and who takes the turn under way.
  let fallen: Array<Fall> = []
  let teller: Teller = { over: true }
  // How many falls an act that moves the time stops at: a loop, and a step that the database failed.
  let stops = 0
  const fell = (entity: Address | null, cause: Cause.Cause<never>, isStop = false) => {
    if (isStop) stops++
    fallen.push({ entity, cause, by: teller })
  }
  const strict = makeStrict()
  // The request ids the test named, which a drawn one never is.
  const named = new Set<string>()
  let requests = 0
  // The incarnations of the runs a `sendFrom` or a `createFrom` stands for, drawn down from 0, which no entity draws.
  let forged = 0
  const forgedBy = (entity: Address): Request => ({
    _tag: 'Operation',
    entity,
    key: { name: 'rehearsal' },
    incarnation: --forged,
    name: 'request',
  })
  // The earliest time of a timer that a step armed since the rounds of an act last moved the time. The timer may be gone.
  let armed = Infinity

  // The world holds a database of its own, and kills the process before it makes the next. A process queues no job
  // here: a test runs what a step started. It is given the test's time, so a scenario keeps its own `Clock`.
  const making = () =>
    Process.make({
      sql,
      database,
      // A step that failed is taken by the next act: no time passes for it.
      retry: 0,
      now: Effect.sync(() => DateTime.makeUnsafe(now)),
      probe: watch.probe ?? (() => Effect.void),
      perform: () => {},
      stepped: ({ program }, id, { outputs }) => {
        const entity: Address = { name: program.name, id }
        for (const output of outputs) {
          if (output._tag === 'Suspended') fell(entity, Cause.die(new EntitySuspended(entity, output.cause)))
          else if (output._tag === 'Started') {
            const { key, incarnation, operation: work } = output
            const run = { key, incarnation, delivery: runnerOf(program, work)?.delivery }
            watch.started?.(entity, { key, incarnation, idempotencyKey: Machine.idempotencyKeyOf(database, entity, run), work })
          } else if (output._tag === 'Armed') armed = Math.min(armed, millisOf(output.timer.at))
        }
        const loop = strict.loop(entity, program, outputs)
        if (loop !== undefined) fell(entity, Cause.die(loop), true)
        // A rehearsal logs no suspension, and records no metric.
        return Effect.void
      },
      passed: (entity, cause) => fell(entity, cause),
      failed: (cause) => Effect.sync(() => fell(null, cause, true)),
      stop: () => {},
    })
  let process = yield* making()
  /** Whether the scenario has ended, after which no process takes the place of the last one. */
  let finished = false

  /**
   * The process that a call of a handle or a transaction reaches. While a run that was cut ends, its runner finds the
   * process that the run began in, as one that has closed. That process still reads, and steps nothing, as on the runtime.
   * Three corners differ. A call within a transaction that is open already may be told otherwise, and stores nothing on
   * either host. `reindex` and `sweep` give `Unavailable` after a restart, since the next process has raised the number.
   * The test itself is refused where it calls a service that keeps the context of a run, while that run is cut and ends,
   * and a `readAfter` that it waits for by such a service is interrupted as the run is cut.
   */
  const reached = Effect.map(Effect.context<never>(), (context) => {
    const [run, ...others] = goingIn(context)
    const ends = ({ began, cut }: Life) => Deferred.isDoneUnsafe(cut) || began !== process
    return run !== undefined && ends(run) && others.every(ends) ? { ...run.began, phase: 'Closed' as const } : process
  })

  /** The deployment of `program`, which the act that names it deploys where the world does not run it yet. */
  const deployedAs = <T extends Types>(program: Program<T>): Effect.Effect<Deployment<T>> =>
    Effect.suspend(() => {
      const held = process.deployments.get(program.name)
      return held === undefined ? Process.deployed(process, program, false) : Effect.succeed(held as Deployment<T>)
    })

  const lock = Semaphore.makeUnsafe(1)
  /**
   * One turn of `by`: an act of the test, or a part of a send of a run, which looks for its receiver and then steps it.
   * Every step of the world is taken in a turn, under the lock, so what falls in one is its own doing. The wait for the lock is the caller's to give up. From the lock on, no
   * interruption divides the turn, so it happens whole or not at all.
   */
  const turn = <A, E, R>(by: Teller, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    lock.withPermit(Effect.uninterruptible(Effect.suspend(() => {
      teller = by
      return effect
    })))

  /**
   * What `turns` gives, which fails with each fall that is its own to tell: those of its own turns, and those that `also`
   * takes from others. Its own failure comes after them, save one that says again that such an entity is suspended. It
   * gives an answer that `says` each of these falls, since that answer tells them.
   *
   * A fall leaves the list once the exit that tells it is the caller's. An answer is given by the operation that takes the
   * falls, so no interruption comes between the two. A failure is given one operation later, and an interruption there
   * joins it. A caller that gave up before leaves the falls to the next act.
   *
   * An act of a runner is a part of its run, which tells the test what falls in it, whatever the runner was answered. So a
   * call of a handle or a transaction is answered as on the runtime, and the runner's own entity does not fall for another.
   */
  const telling = <A, E, R>(
    turns: (mine: Teller) => Effect.Effect<A, E, R>,
    also: (by: Teller) => boolean = () => false,
    says: (answer: A, entity: Address) => boolean = () => false,
  ): Effect.Effect<A, E, R> =>
    Effect.flatMap(tellerHere, (run) => run !== null ? turns(run) : Effect.uninterruptibleMask((restore) => {
      const mine: Teller = { over: false }
      return Effect.flatMap(Effect.exit(restore(turns(mine))), (exit) => {
        const told = ({ by }: Fall) => by === mine || also(by)
        const said = ({ by, entity }: Fall) => by === mine && entity !== null && Exit.isSuccess(exit) && says(exit.value, entity)
        const answers = () => Exit.isSuccess(exit) && fallen.filter(told).every(said)
        const take = (which: (fall: Fall) => boolean) => {
          mine.over = true
          const taken = fallen.filter(which)
          fallen = fallen.filter((one) => !taken.includes(one))
          return taken
        }
        const left = Effect.suspend(() => {
          mine.over = true
          return exit
        })
        // A caller that is interrupted may drop its exit, as a run that is cut does, so it tells nothing.
        if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) return left
        const tell: Effect.Effect<A, E, R> = Effect.suspend(() => {
          if (Exit.isSuccess(exit) && answers()) {
            // An entity that fell by another since `answers` stays on the list, as this answer does not tell it.
            const given = Effect.sync(() => {
              take(said)
              return exit.value
            })
            // Nothing else may follow `given`: a value passes a handler of failures with no operation of its own.
            return Effect.catchCause(restore(given), () => left)
          }
          return Effect.matchCauseEffect(restore(Effect.sync(() => answers() ? undefined : take(told))), {
            onFailure: () => left,
            onSuccess: (falls) => {
              // Another act told first what this one was to fail by, so this one chooses again.
              if (falls === undefined) return tell
              const own = Exit.isFailure(exit) ? exit.cause : Cause.empty
              const thrown = Cause.squash(own)
              const again = thrown instanceof EntitySuspended &&
                falls.some(({ entity }) => entity !== null && isSame(entity, thrown.entity))
              const causes = falls.map(({ cause }): Cause.Cause<E> => cause)
              return Effect.failCause([...causes, again ? Cause.empty : own].reduce((all, one) => Cause.combine(all, one)))
            },
          })
        })
        return tell
      })
    }))

  /** One act of the test. It tells too what fell by whoever is over: a run that the test cut, or a fiber that one left. */
  const act = <A, E, R>(effect: Effect.Effect<A, E, R>, says?: (answer: A, entity: Address) => boolean) =>
    outside(sql, telling((mine) => turn(mine, effect), ({ over }) => over, says))

  /** One act of the test that ends the process of the world. */
  const killing = (ends: Effect.Effect<void>) => outside(sql, telling((mine) => lastTurn(mine, ends), ({ over }) => over))

  // How the process of the world will end: `asked` undoes the transactions asked for until then, and `over` tells their
  // callers. `begins` is the end asked for before this one. A transaction waits for it, or it could take the turn of that
  // end, and so does this end, so that whoever waits for the last of them has waited for each.
  const ending = (begins: Effect.Effect<void>) => ({ begins, asked: Deferred.makeUnsafe<void>(), over: Deferred.makeUnsafe<void>() })
  let end = ending(Effect.void)
  /**
   * The turn of `by` that ends the process of the world. It undoes first the transactions asked for before it, as the
   * death of a process does, since one that the test left open would hold the turn for ever. Their callers are told once
   * the process has ended, so that a run whose transaction is undone is cut, and records and sends nothing. So no one
   * gives this turn up once it is asked for. One that is to end the process `of`, which has ended already, is a turn as
   * any other, which its caller may give up, and undoes no transaction of a run of the next process.
   */
  const lastTurn = <A, E, R>(by: Teller, ends: Effect.Effect<A, E, R>, of?: Process.Process): Effect.Effect<A, E, R> =>
    Effect.uninterruptibleMask((restore) => Effect.suspend(() => {
      if (of !== undefined && of !== process) return restore(turn(by, ends))
      const { begins, asked, over } = end
      end = ending(Deferred.await(over))
      const ended = Effect.andThen(Deferred.succeed(asked, undefined), Effect.andThen(begins, turn(by, ends)))
      return Effect.ensuring(ended, Deferred.succeed(over, undefined))
    }))

  /** `inside` within a transaction of the world's client, whose turn it is a part of, and `otherwise` outside one. */
  const either = <A, E, R>(inside: Effect.Effect<A, E, R>, otherwise: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Effect.serviceOption(sql.transactionService), (open) => Option.isSome(open) ? inside : otherwise)

  /** A call of a handle that a transaction may join, or that reads within one. */
  const calling = <A, E, R>(call: Effect.Effect<A, E, R>) => either(call, act(call))

  /**
   * Runs `effect` on a fiber of its own, which the `end` of the process interrupts until its turn is `over`. The
   * runtime runs `effect` on its caller's fiber, so a child that `effect` forks lives as long as the caller. A race of the
   * two would end that child with `effect`. So the fiber goes on until its children have ended, or its caller has.
   */
  const severed = <A, E, R>(effect: Effect.Effect<A, E, R>, over: () => boolean): Effect.Effect<A, E, R> =>
    Effect.uninterruptibleMask((restore) => {
      const ended = Deferred.makeUnsafe<A, E>()
      const dying = end
      const cut = Effect.andThen(Deferred.await(dying.asked), Effect.suspend(() => over() ? Effect.never : Effect.succeedNone))
      return Effect.flatMap(
        // Forks from the scenario's context: a transaction within another is not severed, so it holds none.
        Effect.forkChild(Effect.awaitAllChildren(Deferred.into(Effect.andThen(dying.begins, effect), ended)), { startImmediately: true }),
        (fiber) =>
          Effect.onExit(
            restore(Effect.flatMap(Effect.raceFirst(Effect.asSome(Deferred.await(ended)), cut), (found) =>
              Option.isSome(found)
                ? Effect.succeed(found.value)
                : Effect.andThen(Fiber.interrupt(fiber), Deferred.await(dying.over)).pipe(Effect.andThen(Effect.interrupt)))),
            () => Deferred.isDoneUnsafe(ended) ? Effect.void : Fiber.interrupt(fiber),
          ),
      )
    })

  /**
   * `World.transaction`: a turn that its caller may give up, as in the runtime. The steps that the transaction left owed
   * are taken in it. It ends before what the body left to the client's `afterCommit`, whose calls are acts of their own.
   */
  const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) => {
    const turned = (mine: Teller) =>
      Effect.suspend(() => {
        // The scope is bound to the lock as it is taken, so no interruption comes between the two. It closes once.
        const held = Scope.makeUnsafe()
        const back = Scope.close(held, Exit.void)
        const whole = Effect.uninterruptibleMask((restore) =>
          Effect.andThen(restore(Scope.provide(lock.takeScoped(1), held)), Effect.suspend(() => {
            teller = mine
            const left = Effect.forEach([...process.deployments.values()], (d) => Process.owing(process, d), { discard: true })
            return restore(Effect.flatMap(reached, (p) => Process.transaction(p, effect, Effect.andThen(left, back))))
          })).pipe(Effect.ensuring(back)))
        return severed(whole, () => held.state._tag === 'Closed')
      })
    return either(Effect.flatMap(reached, (p) => Process.transaction(p, effect)), telling(turned, ({ over }) => over))
  }

  /** Whether `answer`, of an operator's act on `address`, tells the suspension that the act would fail with. */
  const resuming = (address: Address) => ({ _tag }: Resumption, entity: Address): boolean =>
    _tag === 'StillSuspended' && isSame(entity, address)

  // The next process takes the older one's place once every program is deployed in it. A reading asked for until then is
  // interrupted, since it takes no turn. A send of a run that waits for its turn is ended by the stop of its process.
  const restart = (deployed?: Program<any>): Effect.Effect<void> =>
    Effect.gen(function*() {
      if (finished) return yield* Effect.interrupt
      const older = process
      yield* Process.halt(older)
      const next = yield* making()
      for (const { program } of older.deployments.values()) {
        yield* Process.deployed(next, program.name === deployed?.name ? deployed : program, false)
      }
      process = next
      strict.restarted()
      // The new process steps the entities that hold an operation, as a launch's deploy does. Any other entity is
      // activated at its next transaction, by a test's act or a timer's time.
      for (const d of process.deployments.values()) yield* Process.owing(process, d)
    })

  /**
   * Fires the timers of the world due by `until`, in the order of their times, and moves the time to `until`. The
   * timers due by the time reached fire at it, by rounds of the process, as the waker takes them: one timer of each
   * entity in a round, each entity's in the machine's order. `each` hears each timer fired. An entity that fell holds
   * back no other, and one that loops ends the act, since the time would never pass. So does a step that the database
   * failed, as the time would pass the timer that it was to fire.
   */
  const fireBy = (until: number, each: (entity: Address, timer: Machine.Due) => void = () => {}): Effect.Effect<void> =>
    Effect.gen(function*() {
      // A process that closes takes no round, as a runtime stops its wakers first. A round there fires no timer, and may
      // find the same one due without end.
      if (process.phase === 'Closing') return void (now = Math.max(now, until))
      // What fell before stops nothing here: an interrupted act left it, or it is of an earlier act of the same run. They
      // are counted, since another act may take a fall off the list as soon as it is there.
      const before = stops
      const stopped = () => stops > before
      // An act that stopped between two pages left the rounds there, and another act may since have left a timer due on a
      // page before. So each act reads from the first page.
      for (const d of process.deployments.values()) {
        d.cursor = ''
        d.pass = { fired: 0, ready: 0 }
      }
      while (true) {
        let again = false
        let next = Infinity
        for (const d of [...process.deployments.values()]) {
          const done = yield* Process.round(process, d, (id, timer) => {
            each({ name: d.program.name, id }, timer)
            return stopped()
          })
          if (stopped()) return
          if (done === null) continue
          // `fired` counts from the first page of the entities due, whose next timers are read once the last page is.
          if (done.fired > 0 || done.more) again = true
          next = Math.min(next, done.next ?? Infinity)
        }
        // A step may arm a timer that the rounds have read past: one of a round, as where a new version moves a timer
        // later, or one that is owed, whose entity lies on an earlier page. So the time moves no further than such a timer.
        if (again) continue
        next = Math.min(next, armed)
        armed = Infinity
        now = Math.max(now, Math.min(next, until))
        if (next > until) return
      }
    })

  const advance = (duration: Duration.Input): Effect.Effect<void> =>
    Effect.suspend(() => {
      const length = Duration.fromInputUnsafe(duration)
      if (Duration.isNegative(length) || !Duration.isFinite(length)) {
        return Effect.die(`time passes by a finite duration of zero or more, not ${Duration.format(length)}`)
      }
      // The time stays at a whole millisecond, as the runtime's clock reads it, so that a timer a program arms from
      // the time a message is handled at is due at a whole millisecond.
      if (!Number.isInteger(Duration.toMillis(length))) {
        return Effect.die(`time passes by whole milliseconds, not ${Duration.format(length)}`)
      }
      return fireBy(now + Duration.toMillis(length))
    })

  const memberOf = <T extends Types>(address: Address): Member<T> => {
    const { id } = address
    const d = () => process.deployments.get(address.name) as Deployment<T>
    const program = () => d().program
    const machine = Effect.suspend(() =>
      Effect.flatMap(Process.machineOf(process, d(), id), (found) =>
        found === null ? Effect.die(`${address.name} '${id}' is not stored`) : Effect.succeed(found))
    )
    const kindOf = (held: Machine.Machine<T>, { key, incarnation }: Pending) => {
      const running = held.running[Machine.keyText(key)]
      return running?.incarnation === incarnation ? running.kind : undefined
    }

    /** The work under way under the key `name`, with its parameter for a key that takes one, or null. */
    const underWay = (name: T['key'], parameter: unknown) =>
      Effect.map(machine, (held): PendingOf<T> | null => {
        const key = Machine.keyOf(program(), name, parameter)
        const running = held.running[Machine.keyText(key)]
        const run = held.stored.keys[Machine.keyText(key)]
        return running === undefined || run === undefined ? null : {
          key,
          incarnation: running.incarnation,
          idempotencyKey: Machine.idempotencyKeyOf(database, address, run),
          work: run.work,
        }
      })

    const pending = (name: T['key'], parameter: unknown) =>
      Effect.flatMap(underWay(name, parameter), (found) => {
        if (found !== null) return Effect.succeed(found)
        const key = Machine.keyOf(program(), name, parameter)
        return Effect.die(`no work is under way under '${Machine.shownKey(key)}'`)
      })

    /**
     * The pending an act is given, and the arguments after it. A key is followed by its parameter only where the
     * program declares one for it, so the schema tells a parameter from the message or the options after it.
     */
    const given = (args: ReadonlyArray<unknown>): Effect.Effect<readonly [Pending, ReadonlyArray<unknown>]> =>
      // The keys are read when the act runs, so an act built before a deploy reads the program deployed.
      Effect.suspend(() => {
        const [first, ...rest] = args
        if (typeof first !== 'string') return Effect.succeed([first as Pending, rest] as const)
        const keys = program().keys as unknown as Readonly<Record<string, unknown>>
        const takes = Object.hasOwn(keys, first) && (keys[first] ?? null) !== null
        return Effect.map(
          pending(first as T['key'], takes ? rest[0] : undefined),
          (found) => [found, takes ? rest.slice(1) : rest] as const,
        )
      })

    /** Steps the end of the operation of `pending`, its completion or its death, and the process forgets the run. */
    const complete = (pending: Pending, event: Machine.Event<T>) =>
      Effect.gen(function*() {
        const { key, incarnation } = pending
        const run = Process.runOf(process, address, key, incarnation)
        // A run the process does not hold has ended, or never began: the entity is stepped, and the end is dropped.
        const outputs = (yield* Process.finish(process, d(), id, run, event)) ?? []
        const delivered = outcome(pending, outputs)
        // An end that the machine neither delivered nor dropped is kept by a suspension: a completion waits behind
        // the message its entity is suspended on, and a death is run again at the resumption. The act then fails as
        // a send to the entity does. A suspension of this step fails the act already, with its live cause.
        const dropped = outputs.some((output) => output._tag === 'Dropped' && isRun(output, pending))
        if (delivered === 'Dropped' && !dropped && run !== undefined) {
          const found = yield* d().storage.inspect(id)
          if (found !== null && found.suspension !== null) {
            return yield* Effect.die(new EntitySuspended(address, found.suspension.cause))
          }
        }
        return delivered
      })

    const answer = (pending: Pending, message: T['internal']) =>
      Effect.flatMap(machine, (held) =>
        kindOf(held, pending) === 'Timer'
          ? Effect.die(`the work under '${Machine.shownKey(pending.key)}' is a timer: it fires`)
          : complete(pending, { _tag: 'Complete', key: pending.key, incarnation: pending.incarnation, message }))

    const fire = (pending: Pending) =>
      Effect.flatMap(machine, (held): Effect.Effect<'Delivered' | 'Dropped'> => {
        const kind = kindOf(held, pending)
        if (kind === 'Operation') {
          return Effect.die(`the work under '${Machine.shownKey(pending.key)}' is an operation: it is answered`)
        }
        const work = held.stored.keys[Machine.keyText(pending.key)]?.work
        if (kind === 'Timer' && isTimer(work)) {
          let fired = false
          const each = (entity: Address, timer: Machine.Due) => {
            if (isSame(entity, address) && isRun(timer, pending)) fired = true
          }
          return Effect.map(fireBy(Math.max(now, millisOf(work.at)), each), () => fired ? 'Delivered' : 'Dropped')
        }
        return Effect.succeed('Dropped')
      })

    /** What a run begins from, as one turn reads it. */
    const beginning = (pending: Pending) =>
      Effect.flatMap(machine, (held) => {
        const { key, incarnation } = pending
        const run = Process.runOf(process, address, key, incarnation)
        if (kindOf(held, pending) !== 'Operation' || run === undefined) {
          return invariant(`no operation is running under '${Machine.shownKey(key)}' in incarnation ${incarnation}`)
        }
        const operation = held.stored.keys[Machine.keyText(key)]?.work as T['operation']
        return Effect.succeed({ began: process, d: d(), run, work: { key, incarnation, operation } })
      })

    const run = (args: ReadonlyArray<unknown>) =>
      outside(sql, telling((mine) => Effect.gen(function*() {
        const { pending, options, began, ...started } = yield* turn(mine, Effect.flatMap(given(args), ([pending, [options]]) =>
          Effect.map(beginning(pending), (one) => ({ ...one, pending, options: options as Readonly<{ crash: true }> | undefined }))))
        // The run lives in the process it began in. A send of it with no reply ends the run beside its runner, with
        // `Unanswered`, where the runtime would send again: no step records it, and its runner is told of nothing.
        const unanswered = Deferred.makeUnsafe<never>()
        const key = Context.Reference<boolean>(`${prefix}/${++runs}`, { defaultValue: () => false })
        const life: Life = { key, teller: mine, began, cut: Deferred.makeUnsafe<void>() }
        const sends: Process.Sends = {
          // A run that is cut sends nothing more. A fiber that a runner left sends on once the run has ended.
          // A test may make the database fail, by `world.sql`. The runtime would send again for as long as it does. Here
          // the run ends with that failure, beside its runner, which the runtime tells nothing. It falls too, as the
          // runner may have ended, and nothing then hears of `unanswered`. `telling` joins the two, which are one failure.
          turn: (attempt) =>
            turn(mine, Effect.catchCauseIf(
              Effect.suspend(() => Deferred.isDoneUnsafe(life.cut) ? Effect.interrupt : attempt),
              Process.failedInDatabase,
              (cause) => Effect.sync(() => {
                fell(null, cause)
                Deferred.doneUnsafe(unanswered, Exit.failCause(cause))
                return Option.none()
              }),
            )),
          wait: (receiver, taken) =>
            Effect.suspend(() => {
              const reason = process.deployments.has(receiver)
                ? `a receiver of ${receiver} has no reply yet`
                : `the world runs no program '${receiver}', which 'world.deploy' deploys`
              // The send may stand in a region no interruption reaches, and the end of the run waits for its runner. The
              // send of a fiber that a runner left ends no run, so it waits for the signals of the runtime's wait.
              return Effect.andThen(
                Deferred.die(unanswered, new Unanswered(reason)),
                Effect.interruptible(Process.moved(taken)),
              )
            }),
        }
        // The death of the process interrupts the run, as it interrupts a fiber of the runtime.
        const killed = Process.until(began, [], Effect.succeedNone, () => Effect.interrupt)
        // A run that a runner of this world asks for may be cut alone, so its context holds the key of no other run. A key
        // set to false would hide the other run, where that one calls a service that this one made.
        const others = goingIn(yield* Effect.context<never>()).map(({ key }) => key)
        const alone = (context: Context.Context<any>): Context.Context<any> =>
          others.reduce((held, key) => Context.omit(key)(held), context)
        // The runner runs outside the lock, so its sends step their receivers one transaction at a time.
        const ran = Process.ran(began, started.d, id, started.work, started.run, sends).pipe(
          Effect.provideService(Running, mine),
          Effect.provideService(key, true),
          Effect.updateContext(alone),
        )
        // The process keeps an end whose step the database failed, whether a run or an `answer` gave it. So that step is
        // taken again, and no runner is called, as on the runtime.
        const { end } = started.run
        // The run lives on a fiber of its own, and this is the one place that cuts it, whatever asks for it: its life is
        // over first, so that the finalizers of its runner send nothing. A runner that ended by itself was not cut, and
        // a fiber it left may still send, as in the runtime.
        const exit = end !== null ? Exit.succeed(end) : yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function*() {
            going.add(life)
            // Forks from the scenario's context: the world alone is given its client, so it holds no transaction of it.
            const runner = yield* Effect.forkChild(restore(ran), { startImmediately: true })
            const ends = Effect.raceFirst(Deferred.await(unanswered), killed)
            const exit = yield* Effect.exit(restore(Effect.raceFirst(Fiber.join(runner), ends)))
            if (runner.pollUnsafe() === undefined) {
              Deferred.doneUnsafe(life.cut, Effect.void)
              yield* Fiber.interrupt(runner)
            }
            going.delete(life)
            return exit
          }))
        const crashes = options?.crash === true && Exit.isSuccess(exit) && exit.value._tag === 'Complete'
        const ends = Effect.flatMap(exit, (event): Effect.Effect<'Delivered' | 'Dropped' | void> =>
          began !== process ? Effect.interrupt : crashes ? restart() : complete(pending, event))
        return yield* crashes ? lastTurn(mine, ends, began) : turn(mine, ends)
      })))

    /**
     * An operator's act. The entity was suspended, so a step that leaves it suspended fails no act: `StillSuspended`
     * says so, with the cause.
     */
    const resumed = Effect.suspend(() => Process.resume(process, d(), id))

    /** Delivers `message` under `request`, and gives its reply. A suspended entity has none, and fails the act. */
    const receive = (message: T['inbound'], request: Request, from: Origin<T['sender']>, keep?: number) =>
      Effect.flatMap(Process.send(process, d(), id, message, request, from, keep), (answer) => {
        if (answer._tag === 'Accepted' || answer._tag === 'Rejected') {
          return Effect.succeed<Machine.StoredReply<T['rejection']>>(answer)
        }
        if (answer._tag === 'NotFound') return Effect.die(`${address.name} '${id}' is not stored`)
        // A step that suspended the entity fails the act with its live cause, and one suspended before with its text.
        return Effect.flatMap(d().storage.inspect(id), (found) =>
          Effect.die(new EntitySuspended(address, found?.suspension?.cause ?? 'suspended')))
      })

    return {
      state: act(Effect.map(machine, (held) => held.stored.state)),
      projection: act(Effect.flatMap(Effect.suspend(() => d().storage.projected(id)), (found) =>
        found === null ? Effect.die(`${address.name} '${id}' is not stored`) : Effect.succeed(found.projection))),
      send: (message, ...[given]: SentBy<T>) =>
        act(Effect.suspend(() => {
          const from = callerOf(given)
          if (given?.requestId !== undefined) {
            const fault = requestIdFault(given.requestId)
            if (fault !== undefined) return invariant(fault)
            named.add(given.requestId)
            return receive(message, { _tag: 'Caller', id: given.requestId }, from)
          }
          // A drawn id is never one the test named, and its reply is kept for no time, so none is stored.
          let drawn: string
          do drawn = `request-${++requests}`
          while (named.has(drawn))
          return receive(message, { _tag: 'Caller', id: drawn }, from, 0)
        })),
      sendFrom: (message, entity) =>
        act(Effect.suspend(() => receive(message, forgedBy(entity), { _tag: 'Entity', entity }))),
      pending: (name, ...parameter) => act(pending(name, parameter[0])),
      underWay: (name, ...parameter) => act(underWay(name, parameter[0])),
      // Each act takes a pending or a key, and the overloads of its type say which arguments follow.
      answer: ((...args: ReadonlyArray<unknown>) =>
        act(Effect.flatMap(given(args), ([found, [message]]) => answer(found, message as T['internal'])))) as Member<
          T
        >['answer'],
      fire: ((...args: ReadonlyArray<unknown>) =>
        act(Effect.flatMap(given(args), ([found]) => fire(found)))) as Member<T>['fire'],
      run: ((...args: ReadonlyArray<unknown>) => run(args)) as Member<T>['run'],
      suspension: act(Effect.map(Effect.suspend(() => d().storage.inspect(id)), (found) => found?.suspension ?? null)),
      resume: act(resumed, resuming(address)),
    }
  }

  /**
   * The deployment of `program`, which the test names itself. A runner reaches a program by name, as in the runtime,
   * so another program under that name is the test's mistake, and is not run in silence.
   */
  const ownDeployment = <T extends Types>(program: Program<T>) =>
    Effect.flatMap(deployedAs(program), (d) =>
      d.program === program
        ? Effect.succeed(d)
        : Effect.die(`the world runs another program under the name '${program.name}'`))

  /**
   * The runtime's handle of `program`, each call an act. A call reads the deployment when it runs, since a restart
   * makes a new process. A request id the handle is given is one the test named, which a drawn one never is.
   */
  const handleOf = <T extends Types>(program: Program<T>, keep: number | undefined): Handle<T> => {
    const now = <A, E>(call: (handle: Handle<T>) => Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.flatMap(reached, (p) => {
        // A run that was cut may be given a handle of a program that the world has run only since.
        const d = p.deployments.get(program.name) ?? process.deployments.get(program.name)
        return call(Process.handleOf(p, d as Deployment<T>, keep))
      })
    // The cut of a run ends a reading that waits in a region no interruption reaches, as the end of the process does. A
    // reading that may be of several runs ends once each of them was cut.
    const untilCut = <A, E>(reading: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.flatMap(Effect.context<never>(), (context) => {
        const runs = goingIn(context)
        if (runs.length === 0) return reading
        const cut = Effect.forEach(runs, (run) => Deferred.await(run.cut), { discard: true })
        return Effect.raceFirst(reading, Effect.andThen(cut, Effect.interrupt))
      })
    const naming = (requestId: string) => Effect.sync(() => void named.add(requestId))
    return {
      create: (id, request) =>
        calling(Effect.andThen(naming(request.requestId), now((handle) => handle.create(id, request)))),
      send: (id, message, request) =>
        calling(Effect.andThen(naming(request.requestId), now((handle) => handle.send(id, message, request)))),
      read: (id) => calling(now((handle) => handle.read(id))),
      // A reading that waits is no act: it holds the lock of no act while it waits, so that the act it waits for runs.
      readAfter: (id, step) => untilCut(now((handle) => handle.readAfter(id, step))),
      query: (query) => calling(now((handle) => handle.query(query))),
      reindex: act(now((handle) => handle.reindex)),
      sweep: act(now((handle) => handle.sweep)),
      suspended: calling(now((handle) => handle.suspended)),
      inspect: (id) => calling(now((handle) => handle.inspect(id))),
      // An operator's act, whose answer tells the test the suspension of the entity it resumes, as a member's `resume`.
      resume: (id) =>
        act(now((handle) => handle.resume(id)), resuming({ name: program.name, id })),
    }
  }

  /** The test's own creation of an entity of `program`, asked for by `from`, which must not exist yet. */
  const creating = <T extends Types>(
    program: Program<T>,
    id: string,
    flags: T['flags'] | undefined,
    request: () => Request,
    from: Origin<T['sender']>,
  ): Effect.Effect<Member<T>> =>
    act(Effect.gen(function*() {
      const d = yield* ownDeployment(program)
      const fault = idFault(id)
      if (fault !== undefined) return yield* invariant(fault)
      const given = flags === undefined ? null : flags
      const created: Creation<unknown> = yield* Process.create(process, d, id, given, request(), from)
      if (created._tag === 'AlreadyExists') {
        return yield* Effect.die(`${program.name} '${id}' exists in the world already`)
      }
      if (created._tag === 'Rejected') {
        const reason = created.reason === null ? '' : `: ${canonical(encode(program.schemas.rejection, created.reason, 'rejection'))}`
        return yield* Effect.die(`the init of ${program.name} rejected the creation of '${id}'${reason}`)
      }
      return memberOf({ name: program.name, id })
    }))

  const finish = Effect.suspend(() => {
    finished = true
    return Process.halt(process)
  })
  const world: Made = {
    transaction,
    sql,
    ended: outside(sql, telling((mine) => lastTurn(mine, finish), () => true)),
    closing: Effect.suspend(() => Process.halt(process, 'Closing')),
    handle: (program, options) =>
      act(Effect.flatMap(Effect.sync(() => keptFor(options.keep)), (keep) =>
        Effect.as(ownDeployment(program), handleOf(program, keep)))),
    create: <T extends Types>(program: Program<T>, id: string, ...[request]: CreatedBy<T>) =>
      // No one retries the test's creation, so its request is no caller's, which the test could name too. Each has an id
      // of its own, so that an entity stored already is answered `AlreadyExists`, whoever created it.
      creating(
        program,
        id,
        request?.flags,
        () => ({ _tag: 'Self', id: `creation-${++requests}` }),
        callerOf(request),
      ),
    createFrom: (program, id, entity, ...[flags]) =>
      creating(program, id, flags, () => forgedBy(entity), { _tag: 'Entity', entity }),
    member: <T extends Types>(program: Program<T>, id: string) =>
      act(Effect.gen(function*() {
        const d = yield* ownDeployment(program)
        const fault = idFault(id)
        if (fault !== undefined) return yield* invariant(fault)
        // `examine` finds an entity too whose state or projection the program does not read, which a deploy may mend.
        if ((yield* d.storage.examine(id)) === null) return yield* Effect.die(`${program.name} '${id}' is not stored`)
        return memberOf<T>({ name: program.name, id })
      })),
    restart: killing(restart()),
    advance: (duration) => act(advance(duration)),
    deploy: (program) =>
      Effect.suspend(() => {
        const deployed = Effect.suspend(() => {
          if (!process.deployments.has(program.name)) return Effect.asVoid(deployedAs(program))
          checkProgram(program)
          return restart(program)
        })
        if (!process.deployments.has(program.name)) return act(deployed)
        // A program refused ends no process, and so undoes no transaction.
        checkProgram(program)
        return killing(deployed)
      }),
  }
  return world
})

/** A database of SQLite in memory for one rehearsal, which ends with it. */
const memory = Layer.orDie(SqliteClient.layer({ filename: ':memory:' }))

/**
 * Runs `body` on a world of its own database in memory. The client is given to the world alone, so that a scenario
 * that reads a `SqlClient` of its own reads its own.
 */
const inWorld = <A, E, R>(
  at: DateTime.Utc,
  watch: Watch,
  body: (world: Made) => Effect.Effect<A, E, R>,
) =>
  Effect.andThen(
    startsAt(at),
    Effect.acquireUseRelease(
      Scope.make(),
      (scope) =>
        Effect.flatMap(Layer.buildWithScope(memory, scope), (context) => {
          const sql = Context.get(context, SqlClient.SqlClient)
          return Effect.andThen(
            Effect.provideService(createTables([]), SqlClient.SqlClient, sql),
            // What the scenario itself failed with comes first, since a test's runner shows the first failure alone.
            Effect.flatMap(makeWorld(sql, at, watch), (world) =>
              Effect.ensuring(body(world), world.ended)),
          )
        }),
      (scope, exit) => Scope.close(scope, exit),
    ),
  )

/**
 * Runs a scenario of one entity, with no database to set up and no clock. Nothing happens by itself: the test
 * answers operations, fires timers and restarts the process. Time stands still at `start.at`, and moves to a timer's
 * time when the timer fires later, and by a duration with `advance`.
 */
const rehearseOne = <T extends Types, E>(
  program: Program<T>,
  start: Readonly<{ at: DateTime.Utc }> & FlagsOf<T> & SenderOf<T>,
  scenario: (rehearsal: Rehearsal<T>) => Effect.Effect<void, E>,
): Effect.Effect<void, E> =>
  // A program the runtime would refuse is refused here too, before the scenario runs.
  Effect.andThen(Effect.sync(() => checkProgram(program)), () =>
    inWorld(start.at, {}, (world) =>
      Effect.flatMap(world.create(program, 'rehearsal', ...[start] as unknown as CreatedBy<T>), ({ run: _, ...acts }) =>
        scenario({
          ...acts,
          restart: world.restart,
          advance: world.advance,
          deploy: (next) =>
            next.name === program.name
              ? world.deploy(next)
              // A deploy under another name reaches the entity in the runtime as a defect of the activation.
              : invariant(`the program '${next.name}' replaces the entity's program '${program.name}'`),
        }))))

/**
 * Runs a scenario on a world of entities, with one time and one process for all of them. The scenario creates the
 * entities, and runs the operations' runners with `run`, or answers them as `rehearse` does. What a runner sends
 * reaches the receiver's step.
 */
const together = <E, R>(
  at: DateTime.Utc,
  scenario: (world: World) => Effect.Effect<void, E, R>,
): Effect.Effect<void, E, R> => inWorld(at, {}, scenario)

/** `rehearse.together`, with what a library's test watches of the world. It is no part of the library's entries. */
export const watched = <E, R>(
  at: DateTime.Utc,
  watch: Watch,
  scenario: (world: Made) => Effect.Effect<void, E, R>,
): Effect.Effect<void, E, R> => inWorld(at, watch, scenario)

/**
 * Runs a scenario of one entity of `program`, created at `start.at` from `start.flags` by the caller `start.sender`, on
 * the process's own step over a database in memory of its own, with no database to set up and no clock. A program whose
 * flags are `null` may leave `start.flags` out, and one whose sender is `null` may leave `start.sender` out. The scenario
 * is given a `Rehearsal`, and the test answers the entity's operations, fires its timers and restarts the process.
 * `rehearse.together(at, scenario)` runs several entities in one world instead, where a runner's requests reach the other
 * entities. An entity that only another entity may create is rehearsed there, by `world.createFrom`.
 */
export const rehearse: typeof rehearseOne & { readonly together: typeof together } = Object.assign(rehearseOne, {
  together,
})
