/**
 * The runtime: a process of `process.ts` with its fibers. It decides only when. One fiber, the hand, takes the jobs
 * that the steps leave, and starts and stops the fibers of the operations. Each deployment has a waker, which takes a
 * round of the process and sleeps until the next timer, and a sweep.
 */
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import type * as Fiber from 'effect/Fiber'
import * as FiberSet from 'effect/FiberSet'
import * as Option from 'effect/Option'
import * as Queue from 'effect/Queue'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { type Address, type Entities, type Program, type Types } from './program.ts'
import { createTables, outside, raise } from './storage.ts'
import * as Process from './process.ts'
import { type Handle, type Keep, keptFor, type Point } from './process.ts'

export {
  type Handle,
  type Inspected,
  type Keep,
  keptFor,
  type Operated,
  type Point,
  Replaced,
  Unavailable,
} from './process.ts'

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

/** A runtime launched on one client. */
export interface Runtime {
  /**
   * Deploys a program with its services, restarts the operations a crash interrupted, and gives its handle. The
   * program's timers fire from the start of the restarts, and a restart that fails in the database is tried again
   * after the launch's retry, so a deploy that ends leaves no entity it did not restart. A deploy is the deployer's
   * defect once the scope the runtime was launched in has begun to close, since no timer of the program would fire.
   * It dies where a newer launch holds the database.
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
   * owes no entity a step. It ends too once a newer launch or the closing of its scope has stopped this process.
   */
  readonly settled: Effect.Effect<void>
}

/**
 * How long the waker sleeps at most before a timer, so that it reads again a clock that a suspended host left behind.
 * With no timer stored it waits for a signal alone, since nothing is then late.
 */
const longest = 3_600_000

/**
 * The fiber of a deployment that waits on time. It takes a round of the process, and another at once while one
 * leaves a page or a step owed, and once every page is read if a timer fired on one. It then sleeps until the earliest
 * time stored, or until a step arms a timer before that time or owes its entity a step. It takes its mark before the round, so that what a step tells during the round
 * ends the sleep.
 */
const waking = <T extends Types>(p: Process.Process, d: Process.Deployment<T>): Effect.Effect<never> =>
  Effect.forever(Effect.gen(function*() {
    const taken = yield* Process.mark(d.poked)
    const done = yield* Process.round(p, d)
    if (done !== null && (done.more || done.fired > 0)) return
    // A reading that failed in the database, and a timer that is due and did not fire, are read again after `retry`,
    // and so is a step owed. The time is read again after the round, which waits on the network on a server.
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    const soon = done === null || d.restarts === null || done.ready > 0 || d.owed.size > 0
    const timed = done === null || done.next === null ? null : Math.max(0, done.next - now)
    const wait = soon ? Math.min(timed ?? p.retry, p.retry) : timed
    if (done !== null) d.next = done.next
    const slept = wait === null ? Effect.never : Effect.sleep(`${Math.min(wait, longest)} millis`)
    yield* Effect.race(Process.moved(taken), slept)
  }))

/**
 * Runs `expire` on a program's entities every `millis`, for ever. A sweep that fails is logged with its cause, and
 * the deployment goes on.
 */
const sweeping = <T extends Types>(p: Process.Process, d: Process.Deployment<T>, millis: number): Effect.Effect<never> =>
  Effect.forever(Effect.andThen(
    Effect.sleep(`${millis} millis`),
    Effect.catchCause(Process.expiring(p, d), (cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.failCause(cause)
        : Effect.logWarning('a sweep failed; the next one runs at the next interval', cause).pipe(
          Effect.annotateLogs({ name: d.program.name }),
        )),
  ))

/** `launch` with a probe, for the library's own tests: `index.ts` does not export it. */
export const launchProbed = (options: Probed = {}): Effect.Effect<Runtime, never, SqlClient.SqlClient | Scope.Scope> =>
  Effect.gen(function*() {
    const retry = Process.given('retry', options.retry, 1, 50)
    const sweep = options.sweep === 'none' ? 'none' : Process.given('sweep', options.sweep, 1, 300_000)
    const drain = Process.given('drain', options.drain, 0, 0)
    const sql = yield* SqlClient.SqlClient
    yield* createTables([])
    const launch = yield* raise
    const work = yield* Scope.make()
    const clocks = yield* Scope.make()
    const sets: Array<Iterable<Fiber.Fiber<void, unknown>>> = []
    // The jobs of the steps, in the order of their commits. Unbounded, and offered by a call that never waits.
    const jobs = yield* Queue.unbounded<Process.Job>()
    const p = Process.make({
      sql,
      launch,
      retry,
      probe: options.probe ?? (() => Effect.void),
      perform: (job) => void Queue.offerUnsafe(jobs, job),
      suspended: () => {},
      stop: () => sets.forEach((set) => [...set].forEach((fiber) => fiber.interruptUnsafe())),
    })
    // A send with no reply is sent again after `retry`, or sooner once an entity is resumed or a program deployed.
    const wait: Process.Wait = (_, taken) => Effect.race(Process.moved(taken), Effect.sleep(`${retry} millis`))
    // The fibers live in two scopes of the runtime's own, which one finalizer closes in its order, whatever order
    // the launcher's scope runs its finalizers in. The timers and the sweeps stop first, so that the wait is for
    // what already runs and what it starts. A reading that waits runs on its caller's fiber, which `halt` interrupts.
    yield* Effect.addFinalizer((exit) =>
      Effect.gen(function*() {
        p.phase = 'Closing'
        yield* Scope.close(clocks, exit)
        if (drain > 0) yield* Effect.timeoutOption(Process.awaiting([p.changed], drained), `${drain} millis`)
        yield* Process.halt(p)
        yield* Scope.close(work, exit)
      }))

    /**
     * A function that starts a fiber at once, interruptible, with the context of the fiber that asks for it, in a
     * set that the closing of `scope` interrupts. The fiber runs on the caller's stack until its first yield.
     */
    const forksIn = (scope: Scope.Scope): Effect.Effect<(effect: Effect.Effect<void>) => Fiber.Fiber<void>> =>
      // Forks from the deploy's context: the deploy refuses a transaction before its first fork. The hand alone
      // forks from the launch's, and it reads and writes nothing.
      Effect.flatMap(Effect.provideService(FiberSet.make<void>(), Scope.Scope, scope), (set) => {
        sets.push(set)
        // Forks from the deploy's context: the deploy refuses a transaction before its first fork.
        return FiberSet.runtime(set)()
      })

    /** Whether the process holds no run that acts at most once, which is what a drain waits for. */
    const drained = Effect.sync(() =>
      [...p.operations.values()].some((runs) => [...runs.values()].some((run) => run.delivery === 'AtMostOnce'))
        ? Option.none()
        : Option.some(undefined)
    )

    /** Starts the run of `job`, or stops the fiber of one. A run that a later step dropped is not started. */
    const performed = (job: Process.Job): void => {
      if (job._tag === 'Stop') return void job.fiber.interruptUnsafe()
      const entity: Address = { name: job.d.program.name, id: job.id }
      if (!Process.holds(p, entity, job.run)) return
      // The fiber is forked with the context of the deploy, which holds the program's services.
      const life = Process.life(p, job.d, job.id, job.started, job.run, wait) as Effect.Effect<void>
      job.run.fiber = forks.get(job.d)?.(life) ?? null
      // The run goes on this stack to its first yield, and a step it made may have dropped it, with no fiber to stop.
      if (!Process.holds(p, entity, job.run)) job.run.fiber?.interruptUnsafe()
    }
    // The hand performs a job on its own stack, and not on that of the step that left it, so that a chain of runs
    // that end at once nests no stack.
    const hand = Effect.forever(Effect.flatMap(Queue.take(jobs), (job) => Effect.sync(() => performed(job))))
    ;(yield* forksIn(work))(hand)
    const forks = new WeakMap<Process.Deployment<any>, (effect: Effect.Effect<void>) => Fiber.Fiber<void>>()

    const deploy = <T extends Types>(program: Program<T>, options: Readonly<{ keep: Keep; outbox?: boolean }>) =>
      Effect.gen(function*() {
        const keep = yield* Effect.sync(() => keptFor(options.keep))
        const fork = yield* forksIn(work)
        const clock = yield* forksIn(clocks)
        // The deployment is whole before the restarts, which its waker takes, so that a deploy whose caller gives up
        // leaves the program deployed with its waker and its sweep, and its operations restarted.
        const d = yield* Process.deployed(p, program, options.outbox === true, (d) => {
          forks.set(d, fork)
          clock(waking(p, d))
          if (sweep !== 'none') clock(sweeping(p, d, sweep))
        })
        yield* Process.restarted(p, d)
        return Process.handleOf(p, d, keep)
      }) as Effect.Effect<Handle<T>, never, Exclude<T['services'], Entities>>

    const quiet = Effect.gen(function*() {
      // What is owed and due there is the newer launch's, or the next process's.
      if (p.phase === 'Replaced' || p.phase === 'Closed') return Option.some(undefined)
      const { runs } = p
      if (p.operations.size > 0) return Option.none()
      const now = DateTime.toEpochMillis(yield* DateTime.now)
      for (const d of p.deployments.values()) {
        if ((yield* Process.dueOf(d, now)).ready.length > 0) return Option.none()
      }
      // A fire that commits beside those readings leaves nothing due, and may leave a run or a step owed.
      const owes = [...p.deployments.values()].some((d) => d.restarts === null || d.owed.size > 0)
      return owes || p.runs !== runs ? Option.none() : Option.some(undefined)
    })
    return { deploy, settled: outside(sql, Process.awaiting([p.changed], quiet)) }
  })

/**
 * Launches the runtime on the client. It creates the tables of the storage, and holds the database from then on: it
 * waits for the steps under way of an older launch, whose process then steps nothing more. A retry or a sweep that is
 * no positive integer of milliseconds is the launcher's defect, and so is a drain that is no non-negative one.
 */
export const launch = (options: Options = {}): Effect.Effect<Runtime, never, SqlClient.SqlClient | Scope.Scope> =>
  launchProbed(options)
