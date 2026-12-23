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
import * as Clock from 'effect/Clock'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Scope from 'effect/Scope'
import * as Semaphore from 'effect/Semaphore'
import { SqlClient } from 'effect/sql'
import * as Machine from './machine.ts'
import {
  type Address,
  checkProgram,
  type Creation,
  Entities,
  type Flagged,
  type FlagsOf,
  type IdempotencyKey,
  idFault,
  InvariantDefect,
  isTimer,
  type Key,
  originOf,
  type Piece,
  type Program,
  type Request,
  requestIdFault,
  type SenderOf,
  type Types,
} from './program.ts'
import * as Process from './process.ts'
import { type Deployment, type Handle, type Keep, keptFor, type Operated } from './process.ts'
import { createTables, type Suspended } from './storage.ts'

/** The reply `Accepted`, to compare with. */
export const accepted: Readonly<{ _tag: 'Accepted' }> = { _tag: 'Accepted' }

/** Matches any rejection, whatever its reason. */
export const rejected: Readonly<{ _tag: 'Rejected' }> = { _tag: 'Rejected' }

/**
 * The defect of an act that suspended an entity, or of a send to an entity that is suspended: the entity, and the
 * cause of its suspension. The entity stays suspended, as the runtime leaves it, and `resume` acts on it as an
 * operator does. The cause of an entity suspended before the act is the text an operator reads. A send whose message
 * is a defect of the program suspends nothing, and fails with that defect, as `Handle.send` does.
 */
export class EntitySuspended extends Error {
  readonly _tag = 'EntitySuspended'
  constructor(readonly entity: Address, readonly reason: unknown) {
    super(`${entity.name} '${entity.id}' is suspended: ${Machine.render(reason)}`)
  }
}

/**
 * The defect of a run whose receiver has no reply yet, since it is suspended or its program is not deployed. The
 * runtime sends again after its retry, and a rehearsal would wait for ever, so the run ends with this defect, beside
 * its runner, and no step records it.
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
   * The idempotency key the operation's runner is given: its digest for a runner declared with `operation.digest`.
   * A timer's is the readable one, which nothing is given.
   */
  readonly idempotencyKey: IdempotencyKey
  /** The operation or the timer, as the stored state holds it: a test asserts it by value. */
  readonly work: Work
}

/** The parameter a key takes after its name, or nothing for a key without one. */
type Parameter<T extends Types, K> = K extends keyof T['parameter'] ? [parameter: T['parameter'][K]] : []

/**
 * The request of a rehearsal's message: who sends it, and the request id the test names, if any. A program whose
 * sender is `null` may leave the sender out, and then the request whole, as a caller of the runtime does.
 */
type SentBy<T extends Types> = [T['sender']] extends [null] ? [request?: Readonly<{ requestId?: string }> & SenderOf<T>]
  : [request: Readonly<{ requestId?: string }> & SenderOf<T>]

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
   * Given a key, it completes the work under way under the key, and fails the test when there is none.
   */
  readonly answer: {
    <K extends T['key']>(
      key: K,
      ...rest: [...parameter: Parameter<T, K>, message: T['internal']]
    ): Effect.Effect<'Delivered' | 'Dropped'>
    (pending: Pending, message: T['internal']): Effect.Effect<'Delivered' | 'Dropped'>
  }
  /**
   * Time moves to the timer's time, never back, and the timers of the world due before it fire first, in the order of
   * their times. The act ends as this one fires, so another one due at the same time may be left to the next act that
   * moves the time. It is `Dropped` when the timer is not under way by its turn. Given a key, it is the timer
   * under way under the key's.
   */
  readonly fire: {
    <K extends T['key']>(key: K, ...parameter: Parameter<T, K>): Effect.Effect<'Delivered' | 'Dropped'>
    (pending: Pending): Effect.Effect<'Delivered' | 'Dropped'>
  }
  /** The entity's suspension, as `Handle.suspended` lists it, or null for an entity that is not suspended. */
  readonly suspension: Effect.Effect<Suspended | null>
  /** An operator resumes the entity, as `Handle.resume` does, and is told what the resumption did. */
  readonly resume: Effect.Effect<Operated>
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
   * comes first by the JSON of its name and its parameter fires first, as in the runtime. At one time, a key fires again only with a due time later than
   * the one it last fired with, or the test fails. A defect suspends its entity alone, and fails the act once time
   * has passed.
   */
  readonly advance: (duration: Duration.Input) => Effect.Effect<void>
}

/**
 * The services a run of `T` needs from the scenario: those of all its runners but `Entities`, which the world
 * provides. A key may hold any operation of `T`, so no type tells which runner a run reaches.
 */
export type Outside<T extends Types> = Exclude<T['services'], Entities>

/** An entity of a world: what a rehearsal does to one entity, and the runs of its operations. */
export interface Member<T extends Types> extends Acts<T> {
  /**
   * Runs the operation's runner, and completes the operation with its message, as `answer` does. What the runner
   * sends reaches the entities of the world, each in a step of its own. A runner that dies suspends its entity, as
   * in the runtime. A receiver has no reply while it is suspended, or while the world does not run its program. The
   * run then fails beside its runner, which is told nothing, and the operation stays under way. A restart or a deploy
   * during the run interrupts it, and leaves its operation under way too. It fails the test when the work under `pending` is not an operation running in that
   * incarnation.
   */
  readonly run: {
    (pending: Pending): Effect.Effect<'Delivered' | 'Dropped', never, Outside<T>>
    /**
     * Runs the runner to its end, drops its message, and restarts the world: the process died between the replies
     * the runner was given and the completion. The next run of the operation is given the stored replies.
     */
    (pending: Pending, options: Readonly<{ crash: true }>): Effect.Effect<void, never, Outside<T>>
    /** Runs the operation under way under `key`, and fails the test when there is none. */
    <K extends T['key']>(
      key: K,
      ...parameter: Parameter<T, K>
    ): Effect.Effect<'Delivered' | 'Dropped', never, Outside<T>>
    <K extends T['key']>(
      key: K,
      ...rest: [...parameter: Parameter<T, K>, options: Readonly<{ crash: true }>]
    ): Effect.Effect<void, never, Outside<T>>
  }
}

/** Entities on one process together, with one time for all of them. */
export interface World {
  /**
   * Creates an entity of `program`, which the world runs under its name from then on. It fails the test when the
   * world runs another program under that name, and when the program's `init` rejects the flags: a test of a
   * rejection calls `init` itself, which is pure, or creates from a runner, whose `create` is answered `Rejected`.
   * The flags come last, and are left out where the program's flags are `null`.
   */
  readonly create: <T extends Types>(program: Program<T>, id: string, ...flags: Flagged<T>) => Effect.Effect<Member<T>>
  /**
   * The handle of `program`, as the runtime's `deploy` gives it, for a boundary the test runs against the world. The
   * reply to each `send` of the handle is kept for `keep`, on the world's time, as the `keep` of a deploy says. It
   * fails the test when the world runs another program under that name. Each call is an act of the test, at the
   * world's time, answered as the runtime answers it: a send to a suspended entity is answered `Suspended`. A call
   * reaches the version of the program the world runs when it is made, so a handle taken before a deploy reaches the
   * new version. A `readAfter` is no act: a test forks it, and the act that changes the projection answers it.
   * A restart or a deploy interrupts one that still waits, as the death of the process does.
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
}

/** What a library's test watches of a world: each run a committed step started. */
export type Watch = Readonly<{ started?: (entity: Address, pending: Pending) => void }>

/** What a world hears of its processes: each run a committed step started, and each entity one suspended. */
type Hooks = { started: (entity: Address, pending: Pending) => void; suspended: (entity: Address, cause: unknown) => void }

/** A program's own deaths, with the reason the runtime gives them. */
const invariant = (reason: string) => Effect.die(new InvariantDefect({ reason }))

const millisOf = DateTime.toEpochMillis

/** A rehearsal starts at a whole millisecond, as `advance` moves by whole milliseconds. */
const startsAt = (at: DateTime.Utc): Effect.Effect<void> =>
  Effect.suspend(() =>
    Number.isInteger(millisOf(at))
      ? Effect.void
      : Effect.die(`a rehearsal starts at a whole millisecond, not ${millisOf(at)}`)
  )

/** Whether `outputs` delivered the work of `pending`. */
const outcome = (pending: Pending) => (outputs: ReadonlyArray<Machine.Output<Types>>) =>
  outputs.some((output) =>
      output._tag === 'Delivered' && Machine.keyText(output.key) === Machine.keyText(pending.key) &&
      output.incarnation === pending.incarnation
    )
    ? 'Delivered' as const
    : 'Dropped' as const

/** The outputs of the event a transaction applies, without those of a restart before it. */
const applied = <T extends Types>(
  tx: Process.Transaction<any>,
  event: Machine.Event<T>,
) =>
  Effect.suspend(() => {
    const from = tx.outputs.length
    return Effect.map(
      tx.apply(event as Machine.Event<Types>),
      () => tx.outputs.slice(from) as ReadonlyArray<Machine.Output<T>>,
    )
  })

/**
 * The world of a rehearsal on the client `sql`: the programs it runs by name, the process, and the time, which every
 * entity shares. Nothing happens by itself. Each act of the test is one at a time, under a lock, so that a scenario
 * that acts from two fibers steps as the runtime would, one transaction after another.
 */
const makeWorld = (
  sql: SqlClient.SqlClient,
  scope: Scope.Scope,
  at: DateTime.Utc,
  watch: Watch,
  making: () => Process.Process,
  hooks: Hooks,
): World & { readonly memberOf: <T extends Types>(address: Address) => Member<T> } => {
  let now = millisOf(at)
  const nanos = () => BigInt(now) * 1_000_000n
  // The process reads the time through `Clock`, and only its steps are given the test's, so a scenario keeps its own.
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => now,
    currentTimeMillis: Effect.sync(() => now),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: () => Effect.die('a step of a rehearsal waits for no time'),
  }
  const timed = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideService(effect, Clock.Clock, clock)

  // The programs by name, in the order the world deployed them, and their deployments in the process that runs.
  const programs = new Map<string, Program<any>>()
  let deployments = new Map<string, Deployment<any>>()
  // The suspensions the steps since the last act committed, which the act fails with.
  const fallen: Array<EntitySuspended> = []
  // The request ids the test named, which a drawn one never is.
  const named = new Set<string>()
  let requests = 0
  // The incarnations of the runs a `sendFrom` stands for, drawn down from 0, which no entity draws.
  let forged = 0

  hooks.started = (entity, pending) => watch.started?.(entity, pending)
  hooks.suspended = (entity, cause) => void fallen.push(new EntitySuspended(entity, cause))
  let process = making()

  /** The deployment of `program`, which the act that names it deploys where the world does not run it yet. */
  const deployedAs = <T extends Types>(program: Program<T>): Effect.Effect<Deployment<T>> =>
    Effect.suspend(() => {
      const held = deployments.get(program.name)
      if (held !== undefined) return Effect.succeed(held as Deployment<T>)
      return Effect.tap(Process.deployed(process, program, false), (d) =>
        Effect.sync(() => {
          programs.set(program.name, program)
          deployments.set(program.name, d)
        }))
    })

  const lock = Semaphore.makeUnsafe(1)
  /**
   * One act of the test, under the lock, with the test's time. A step that suspended an entity fails it, before
   * what the act itself gave.
   */
  const act = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    lock.withPermit(timed(Effect.flatMap(Effect.exit(effect), (exit) => {
      const first = fallen[0]
      fallen.length = 0
      return first === undefined ? exit : Effect.die(first)
    })))

  /** Drops the suspensions of `address` the act would fail with, once an operator resumed it. */
  const forgive = (address: Address) =>
    Effect.sync(() => {
      const others = fallen.filter(({ entity }) => entity.name !== address.name || entity.id !== address.id)
      fallen.splice(0, fallen.length, ...others)
    })

  const machineOf = <T extends Types>(d: Deployment<T>, id: string) =>
    Effect.map(d.storage.load(id), (stored) =>
      stored === null ? null : Machine.heldBy(stored, Process.runsOf(process, { name: d.program.name, id })))

  /** What each entity passed over died of. */
  const deaths = () => [...deployments.values()].flatMap((d) => [...d.passed.values()])
  /** Fails with what each entity passed over died of, where it is none of `before`, as a deploy of the runtime does. */
  const died = (before: ReadonlyArray<Cause.Cause<never>>) =>
    Effect.suspend(() => {
      const [first, ...others] = deaths().filter((one) => !before.includes(one))
      return first === undefined ? Effect.void : Effect.failCause(others.reduce((all, one) => Cause.combine(all, one), first))
    })

  // A run may restart the world, by a service of its runner, and the restart then interrupts the fiber it runs on. So no
  // interruption divides it. The new process takes the place of the older one in one synchronous act, once every
  // program is deployed in it, since a reading that waits holds no act's lock and may be asked for meanwhile.
  const restart: Effect.Effect<void> = Effect.uninterruptible(Effect.gen(function*() {
    const next = making()
    const made = new Map<string, Deployment<any>>()
    for (const program of programs.values()) {
      made.set(program.name, yield* Process.deployed(next, program, false))
    }
    const older = process
    process = next
    deployments = made
    yield* Process.halt(older)
    // The new process steps the entities that hold an operation, as a launch's deploy does. Any other entity is
    // activated at its next transaction, by a test's act or a timer's time.
    for (const d of deployments.values()) yield* Process.owing(process, d)
    yield* died([])
  }))

  /**
   * Fires the timers of the world due by `until`, in the order of their times, and moves the time to `until`. The
   * timers due by the time reached fire at it, by rounds of the process, as the waker takes them: one timer of each
   * entity in a round, each entity's in the machine's order. Given `stop`, it ends once that timer fires, at its time,
   * with whether it was delivered. At one time, a key fires again only with a due time later than the one it last
   * fired with, or the test fails: a key armed again at a due time not later would fire for ever.
   */
  const fireBy = (until: number, stop?: Readonly<{ entity: Address; pending: Pending }>) =>
    Effect.gen(function*() {
      const fired = new Map<string, DateTime.Utc>()
      const before = deaths()
      // A round that read an entity as due and fired nothing of it is taken once more: its step may have armed the
      // timer anew, later, as a new version does.
      let idle = false
      while (true) {
        let any = false
        let ready = false
        let next: number | null = null
        let again: string | undefined
        let stopped = false
        for (const d of [...deployments.values()]) {
          const done = yield* Process.round(process, d, (id, timer) => {
            const which = JSON.stringify([d.program.name, id, Machine.keyText(timer.key)])
            const last = fired.get(which)
            if (last !== undefined && !DateTime.isGreaterThan(timer.at, last)) {
              again = `the timer under '${Machine.shownKey(timer.key)}' of ${d.program.name} '${id}' fires again at ` +
                `${DateTime.formatIso(DateTime.makeUnsafe(now))}, due at ${DateTime.formatIso(timer.at)}, no ` +
                `later than its last firing's ${DateTime.formatIso(last)}, and time would never pass`
              return true
            }
            fired.set(which, timer.at)
            stopped = stop !== undefined && stop.entity.name === d.program.name && stop.entity.id === id &&
              Machine.keyText(stop.pending.key) === Machine.keyText(timer.key) &&
              stop.pending.incarnation === timer.incarnation
            return stopped
          })
          if (again !== undefined) return yield* Effect.die(again)
          if (stopped) {
            yield* died(before)
            return 'Delivered' as const
          }
          if (done === null) continue
          if (done.fired > 0 || done.more) any = true
          if (done.ready > 0) ready = true
          if (done.next !== null && (next === null || done.next < next)) next = done.next
        }
        if (any || (ready && !idle)) {
          idle = !any
          continue
        }
        idle = false
        if (next === null || next > until) {
          now = Math.max(now, until)
          // An entity whose step died was passed over, and fails the act once time has passed.
          yield* died(before)
          return 'Dropped' as const
        }
        now = next
        fired.clear()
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
      return Effect.asVoid(fireBy(now + Duration.toMillis(length)))
    })

  /**
   * The runner's `Entities` of a run, which step their receivers with the test's time. A run's requests are the
   * run's own, so a run after a restart is given the stored replies.
   */
  const timedEntities = (entities: Entities['Service']): Entities['Service'] =>
    Entities.of({
      send: (program, id, message, name) => timed(entities.send(program, id, message, name)),
      create: (program, id, name, ...flags) => timed(entities.create(program, id, name, ...flags)),
    })

  const memberOf = <T extends Types>(address: Address): Member<T> => {
    const { id } = address
    const d = () => deployments.get(address.name) as Deployment<T>
    const program = () => d().program
    const machine = Effect.suspend(() =>
      Effect.flatMap(machineOf(d(), id), (found) =>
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
        const work = held.stored.keys[Machine.keyText(key)]?.work
        return running === undefined || work === undefined ? null : {
          key,
          incarnation: running.incarnation,
          idempotencyKey: Machine.idempotencyKeyOf(held, key, running.incarnation),
          work,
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
        const before = (yield* machine).stored.keys[Machine.keyText(key)]?.work
        const run = Process.runOf(process, address, key, incarnation)
        // A run the process does not hold has ended, or never began: the entity is stepped, and the end is dropped.
        const outputs = run === undefined
          ? yield* Effect.as(Process.step(process, d(), id, () => Effect.void), [])
          : (yield* Process.finish(process, d(), id, run, event)) ?? []
        const delivered = outcome(pending)(outputs)
        // An end that the machine neither delivered nor dropped is kept by a suspension: a completion waits behind
        // the message its entity is suspended on, and a death is run again at the resumption. The act then fails as
        // a send to the entity does. A suspension of this step fails the act already, with its live cause.
        const dropped = outputs.some((output) =>
          output._tag === 'Dropped' && Machine.keyText(output.key) === Machine.keyText(key) && output.incarnation === incarnation
        )
        if (delivered === 'Dropped' && !dropped && run !== undefined) {
          const found = yield* d().storage.inspect(id)
          if (found !== null && found.suspension !== null) {
            return yield* Effect.die(new EntitySuspended(address, found.suspension.cause))
          }
        }
        // The runtime cannot tell an operation that loops on its completion from a program that wants it, so the
        // rehearsal fails, stricter than the runtime.
        const again = outputs.find((output) =>
          output._tag === 'Started' && Machine.keyText(output.key) === Machine.keyText(key)
        )
        if (
          delivered === 'Delivered' && again?._tag === 'Started' && before !== undefined &&
          Machine.isSame(program(), key, before, again.operation)
        ) {
          return yield* Effect.die(
            `the operation under '${Machine.shownKey(key)}' came back the same on its completion, and runs again at once`,
          )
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
          return fireBy(Math.max(now, millisOf(work.at)), { entity: address, pending })
        }
        // A timer no longer under way is dropped, as the machine drops it.
        const event = { _tag: 'Fire', key: pending.key, incarnation: pending.incarnation } as const
        return Effect.map(Process.step(process, d(), id, (tx) => applied(tx, event)), outcome(pending))
      })

    const run = (pending: Pending, options?: Readonly<{ crash: true }>) =>
      Effect.gen(function*() {
        const { key, incarnation } = pending
        const started = yield* act(Effect.flatMap(machine, (held) => {
          if (kindOf(held, pending) !== 'Operation') {
            return invariant(`no operation is running under '${Machine.shownKey(key)}' in incarnation ${incarnation}`)
          }
          const operation = held.stored.keys[Machine.keyText(key)]?.work as T['operation']
          const idempotencyKey = Machine.idempotencyKeyOf(held, key, incarnation)
          return Effect.succeed({ key, incarnation, operation, idempotencyKey })
        }))
        // The run lives in the process it began in. A send of it with no reply ends the run beside its runner, with
        // `Unanswered`, where the runtime would send again: no step records it, and its runner is told of nothing.
        const began = process
        const unanswered = Deferred.makeUnsafe<never>()
        const wait: Process.Wait = (receiver) =>
          Effect.andThen(
            Deferred.die(
              unanswered,
              new Unanswered(
                deployments.has(receiver)
                  ? `a receiver of ${receiver} has no reply yet`
                  : `the world runs no program '${receiver}', which 'world.deploy' deploys`,
              ),
            ),
            // The run awaits the end of its runner, whose send may stand in a region no interruption reaches.
            Effect.interruptible(Effect.never),
          )
        // The death of the process interrupts the run, as it interrupts a fiber of the runtime.
        const killed = Effect.andThen(
          Process.awaiting([began.stopped], Effect.sync(() => began.phase === 'Running' ? Option.none() : Option.some(null))),
          Effect.interrupt,
        )
        // The runner runs outside the lock, so its sends step their receivers one transaction at a time.
        const sending = (droppable: boolean) =>
          timedEntities(Process.entitiesOf(began, address, key, incarnation, droppable, wait))
        const exit = yield* Effect.exit(Effect.raceFirst(
          Effect.raceFirst(Process.ran(program(), started, sending), Deferred.await(unanswered)),
          killed,
        ))
        // The end is an act too, so that a suspension a send of the run made fails this run, and no later act.
        return yield* act(Effect.flatMap(exit, (event): Effect.Effect<'Delivered' | 'Dropped' | void> =>
          began !== process
            ? Effect.interrupt
            : options?.crash === true && event._tag === 'Complete'
            ? restart
            : complete(pending, event)))
      })

    /**
     * An operator's act. The entity was suspended, so a step that leaves it suspended fails no act: `StillSuspended`
     * says so, with the cause.
     */
    const resumed = Effect.tap(Effect.suspend(() => Process.resume(process, d(), id)), () => forgive(address))

    /** Delivers `message` under `request`, and gives its reply. A suspended entity has none, and fails the act. */
    const receive = (message: T['inbound'], request: Request, sender: T['sender'], keep?: number) =>
      Effect.flatMap(Process.send(process, d(), id, message, request, originOf(request, sender), keep), (answer) => {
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
          const sender: T['sender'] = given?.sender === undefined ? null : given.sender
          if (given?.requestId !== undefined) {
            const fault = requestIdFault(given.requestId)
            if (fault !== undefined) return invariant(fault)
            named.add(given.requestId)
            return receive(message, { _tag: 'Caller', id: given.requestId }, sender)
          }
          // A drawn id is never one the test named, and its reply is kept for no time, so none is stored.
          let drawn: string
          do drawn = `request-${++requests}`
          while (named.has(drawn))
          return receive(message, { _tag: 'Caller', id: drawn }, sender, 0)
        })),
      sendFrom: (message, from) =>
        act(Effect.suspend(() =>
          receive(
            message,
            { _tag: 'Operation', entity: from, key: { name: 'rehearsal' }, incarnation: --forged, name: 'request' },
            null,
          )
        )),
      pending: (name, ...parameter) => act(pending(name, parameter[0])),
      underWay: (name, ...parameter) => act(underWay(name, parameter[0])),
      // Each act takes a pending or a key, and the overloads of its type say which arguments follow.
      answer: ((...args: ReadonlyArray<unknown>) =>
        act(Effect.flatMap(given(args), ([found, [message]]) => answer(found, message as T['internal'])))) as Member<
          T
        >['answer'],
      fire: ((...args: ReadonlyArray<unknown>) =>
        act(Effect.flatMap(given(args), ([found]) => fire(found)))) as Member<T>['fire'],
      run: ((...args: ReadonlyArray<unknown>) =>
        Effect.flatMap(act(given(args)), ([found, [options]]) =>
          run(found, options as Readonly<{ crash: true }> | undefined))) as Member<T>['run'],
      suspension: act(Effect.map(Effect.suspend(() => d().storage.inspect(id)), (found) => found?.suspension ?? null)),
      resume: act(resumed),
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
    const now = () => Process.handleOf(process, deployments.get(program.name) as Deployment<T>, keep)
    const naming = (requestId: string) => Effect.sync(() => void named.add(requestId))
    return {
      create: (id, request) =>
        act(Effect.andThen(naming(request.requestId), Effect.suspend(() => now().create(id, request)))),
      send: (id, message, request) =>
        act(Effect.andThen(naming(request.requestId), Effect.suspend(() => now().send(id, message, request)))),
      read: (id) => act(Effect.suspend(() => now().read(id))),
      // A reading that waits is no act: it holds the lock of no act while it waits, so that the act it waits for runs.
      readAfter: (id, step) => Effect.suspend(() => now().readAfter(id, step)),
      query: (query) => act(Effect.suspend(() => now().query(query))),
      reindex: act(Effect.suspend(() => now().reindex)),
      expire: act(Effect.suspend(() => now().expire)),
      suspended: act(Effect.suspend(() => now().suspended)),
      inspect: (id) => act(Effect.suspend(() => now().inspect(id))),
      // An operator's act, which drops the suspension of the entity it resumes, as a member's `resume` does.
      resume: (id) =>
        act(Effect.tap(Effect.suspend(() => now().resume(id)), () => forgive({ name: program.name, id }))),
    }
  }

  return {
    memberOf,
    handle: (program, options) =>
      act(Effect.flatMap(Effect.sync(() => keptFor(options.keep)), (keep) =>
        Effect.as(ownDeployment(program), handleOf(program, keep)))),
    create: (program, id, ...[flags]) =>
      act(Effect.gen(function*() {
        const d = yield* ownDeployment(program)
        const fault = idFault(id)
        if (fault !== undefined) return yield* invariant(fault)
        if ((yield* d.storage.load(id)) !== null) {
          return yield* Effect.die(`${program.name} '${id}' exists in the world already`)
        }
        // No one retries the test's creation, so it is the entity's own request: no sender is needed.
        const created: Creation<unknown> = yield* Process.create(process, d, id, flags === undefined ? null : flags, {
          _tag: 'Self',
          id: 'creation',
        })
        if (created._tag === 'Rejected') {
          return yield* Effect.die(`the init of ${program.name} rejected the flags of '${id}'`)
        }
        return memberOf({ name: program.name, id })
      })),
    restart: act(restart),
    advance: (duration) => act(advance(duration)),
    deploy: (program) =>
      act(Effect.suspend(() => {
        if (!deployments.has(program.name)) return Effect.asVoid(deployedAs(program))
        checkProgram(program)
        programs.set(program.name, program)
        return restart
      })),
  }
}

/** A database of SQLite in memory for one rehearsal, which ends with it. */
const memory = Layer.orDie(SqliteClient.layer({ filename: ':memory:' }))

/**
 * Runs `body` on a world of its own database in memory. The client is given to the world alone, so that a scenario
 * that reads a `SqlClient` of its own reads its own.
 */
const inWorld = <A, E, R>(
  at: DateTime.Utc,
  watch: Watch,
  body: (world: ReturnType<typeof makeWorld>) => Effect.Effect<A, E, R>,
) =>
  Effect.andThen(
    startsAt(at),
    Effect.acquireUseRelease(
      Scope.make(),
      (scope) =>
        Effect.flatMap(Layer.buildWithScope(memory, scope), (context) => {
          const sql = Context.get(context, SqlClient.SqlClient)
          const hooks: Hooks = { started: () => {}, suspended: () => {} }
          // A process of a rehearsal takes no number. Its world holds a database of its own, and kills the process
          // before it makes the next. It queues no job: a test is told of each run a step started, and runs it.
          const making = () =>
            Process.make({
              sql,
              launch: Infinity,
              retry: 1,
              probe: () => Effect.void,
              perform: (job) => {
                if (job._tag !== 'Start') return
                const { key, incarnation, idempotencyKey, operation } = job.started
                hooks.started({ name: job.d.program.name, id: job.id }, { key, incarnation, idempotencyKey, work: operation })
              },
              suspended: (entity, cause) => hooks.suspended(entity, cause),
              stop: () => {},
            })
          return Effect.andThen(
            Effect.provideService(createTables([]), SqlClient.SqlClient, sql),
            Effect.suspend(() => body(makeWorld(sql, scope, at, watch, making, hooks))),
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
  start: Readonly<{ at: DateTime.Utc }> & FlagsOf<T>,
  scenario: (rehearsal: Rehearsal<T>) => Effect.Effect<void, E>,
): Effect.Effect<void, E> =>
  // A program the runtime would refuse is refused here too, before the scenario runs.
  Effect.andThen(Effect.sync(() => checkProgram(program)), () =>
    inWorld(start.at, {}, (world) => {
      const flags = (start.flags === undefined ? null : start.flags) as T['flags']
      return Effect.flatMap(world.create(program, 'rehearsal', ...[flags] as Flagged<T>), ({ run: _, ...acts }) =>
        scenario({
          ...acts,
          restart: world.restart,
          advance: world.advance,
          deploy: (next) =>
            next.name === program.name
              ? world.deploy(next)
              // A deploy under another name reaches the entity in the runtime as a defect of the activation.
              : invariant(`the program '${next.name}' replaces the entity's program '${program.name}'`),
        }))
    }))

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
  scenario: (world: World) => Effect.Effect<void, E, R>,
): Effect.Effect<void, E, R> => inWorld(at, watch, scenario)

/**
 * Runs a scenario of one entity of `program`, created from `start.flags` at `start.at`, on the process's own step
 * over a database in memory of its own, with no database to set up and no clock. A program whose flags are `null`
 * may leave `start.flags` out. The scenario is given a `Rehearsal`, and the test answers the entity's operations,
 * fires its timers and restarts the process. `rehearse.together(at, scenario)` runs several entities in one world
 * instead, where a runner's requests reach the other entities.
 */
export const rehearse: typeof rehearseOne & { readonly together: typeof together } = Object.assign(rehearseOne, {
  together,
})
