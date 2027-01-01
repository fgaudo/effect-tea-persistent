/**
 * The runtime: a process of `process.ts` with its fibers. It decides only when. One fiber, the hand, takes the jobs
 * that the steps leave, and starts and stops the fibers of the operations. Each deployment has a waker, which takes a
 * round of the process and sleeps until the next timer, and a sweep.
 */
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import type * as Fiber from 'effect/Fiber'
import * as FiberSet from 'effect/FiberSet'
import * as Option from 'effect/Option'
import * as Queue from 'effect/Queue'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import type { Address, Program, ServicesOf, Types } from './program.ts'
import { tablesForLaunch } from './storage.ts'
import * as Process from './process.ts'
import { type Handle, type Keep, keptFor, type Point, type Unavailable } from './process.ts'
import * as Telemetry from './telemetry.ts'

export {
  type Handle,
  type Inspected,
  type Keep,
  keptFor,
  type Resumption,
  type Point,
  Replaced,
  Unavailable,
} from './process.ts'

/** What a launch takes. */
export interface LaunchOptions {
  /**
   * How long the runtime waits before it tries again a transaction that failed in the database, and a timer or a
   * restart of an entity that another process or a `reindex` holds: a positive integer of milliseconds, 50 by default.
   * An operation's `send` to a suspended entity is tried again on no clock, but once the entity is resumed. So is a
   * `send` or a `create` to a program that is not deployed, once it is deployed.
   */
  readonly retry?: Readonly<{ millis: number }>
  /**
   * How often the runtime sweeps each program deployed: every `millis`, a positive integer, 300 000 by default.
   * `'none'` leaves the sweep to an operator, by `Handle.sweep`. A sweep that the database fails logs a warning with
   * its cause, and the next one runs at the next interval.
   */
  readonly sweep?: Readonly<{ millis: number }> | 'none'
  /**
   * How long the closing of the scope waits for the operations under way that act at most once, so that a planned
   * stop gives none `unknown`: up to `millis`, a non-negative integer, 0 by default. The timers and the sweep stop
   * first. Calls are served meanwhile, and a deploy is refused. An operation that a step stores from then on is started
   * by the next process, and not by this one. What still runs after the wait stops as in a crash. A closing within a
   * transaction of the client waits for nothing.
   */
  readonly drain?: Readonly<{ millis: number }>
}

/** What a launch of the library's own tests takes: `probe` runs at each point of a transaction, given its entity. */
export interface Probed extends LaunchOptions {
  readonly probe?: (point: Point, entity: Address) => Effect.Effect<void>
}

/** A runtime launched on one client. */
export interface Runtime {
  /**
   * Deploys a program with its services, restarts the operations a crash interrupted, and gives its handle. The
   * program's timers fire from the start of the restarts, and a restart that fails in the database is tried again
   * after the launch's retry, so a deploy that ends leaves no entity it did not restart. A deploy is the deployer's
   * defect once the scope the runtime was launched in has begun to close, since no timer of the program would fire.
   * It dies where a newer launch or a migration of the tables took the database.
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
  ) => Effect.Effect<Handle<T>, never, ServicesOf<T>>
  /**
   * Runs `effect` in one transaction of the client the runtime was launched on. What `effect` writes with that client
   * commits with every `create` and `send` that it calls on a handle, or none of it is stored. The work these calls start
   * begins once the transaction has ended.
   *
   * It gives what `effect` gives, and fails as `effect` fails, with the `SqlError` of a statement of `effect` that the
   * database failed. It fails with `Unavailable` where the database failed a call within it, its beginning or its
   * commit for a reason that passes. It may then have committed, so its caller runs it again whole, under the same
   * request ids. It fails so too where a newer launch or a migration of the tables holds the database, or is taking it
   * as the transaction ends, and stores nothing. It does so whatever `effect` failed by, once a call or a reading
   * within it, and within no `withTransaction` of the client's own, has died of what the migration changed. It fails
   * too where a call or a reading within it was given up as it ran, failed in the database, or died on a stored row,
   * though `effect` handled the failure. One that `effect` may go on without is made in a `transaction` within, which
   * is undone alone. That `transaction` undoes in silence what another fiber wrote meanwhile, so such an `effect`
   * writes from one fiber.
   *
   * Each entity called stays locked until the transaction ends, and on SQLite every call of the process waits for it. So
   * `effect` is short, and its caller bounds it. The calls go one at a time. A call of a fiber that outlives the
   * transaction is that fiber's defect, and so is any other call that writes or waits within the transaction. So is a
   * `transaction` within one that the client's own `withTransaction`, or another runtime on the client, opened.
   *
   * It dies before `effect` runs, on either database, where its caller provides `SqlClient.BeginTransaction`. On
   * PostgreSQL it runs at `READ COMMITTED`, and dies where `effect` sets another level. A rule over several rows takes a
   * lock instead.
   */
  readonly transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E | Unavailable, R>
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
 * time stored, or until a step arms a timer before that time, or an entity is left owed a step, as by a transaction that
 * ended. It takes its mark before the round, so that what is told during the round ends the sleep.
 */
const waking = <T extends Types>(p: Process.Process, d: Process.Deployment<T>): Effect.Effect<never> =>
  Effect.forever(Effect.gen(function*() {
    const taken = yield* Process.mark(d.poked)
    const done = yield* Process.round(p, d)
    if (done !== null && (done.more || done.fired > 0)) return
    // A reading that failed in the database, and a timer that is due and did not fire, are read again after `retry`,
    // and so is a step owed. The time is read again after the round, which waits on the network on a server. It is the
    // clock's own and not the process's, which is floored: a sleep counted from a floored time ends after the timer.
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    const soon = done === null || d.restarts === null || done.ready > 0 || d.owed.size > 0
    const timed = done === null || done.next === null ? null : Math.max(0, done.next - now)
    const wait = soon ? Math.min(timed ?? p.retry, p.retry) : timed
    if (done !== null) d.next = done.next
    const slept = wait === null ? Effect.never : Effect.sleep(Math.min(wait, longest))
    yield* Effect.race(Process.moved(taken), slept)
  }))

/**
 * Sweeps a program's entities every `millis`, for ever. A sweep that fails is logged with its cause, and
 * the deployment goes on.
 */
const sweeping = <T extends Types>(p: Process.Process, d: Process.Deployment<T>, millis: number): Effect.Effect<never> =>
  Effect.forever(Effect.andThen(
    Effect.sleep(`${millis} millis`),
    Effect.catchCause(Telemetry.silent(Process.sweep(p, d)), (cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.failCause(cause)
        : Effect.logWarning('a sweep failed; the next one runs at the next interval', cause).pipe(
          Effect.annotateLogs({ name: d.program.name }),
        )),
  ))

type Fork = (effect: Effect.Effect<void>) => Fiber.Fiber<void> | null

/** `launch` with a probe, for the library's own tests: `index.ts` does not export it. */
export const launchProbed = (options: Probed = {}): Effect.Effect<Runtime, never, SqlClient.SqlClient | Scope.Scope> =>
  Effect.gen(function*() {
    const retry = Process.given('retry', options.retry, 1, 50)
    const sweep = options.sweep === 'none' ? 'none' : Process.given('sweep', options.sweep, 1, 300_000)
    const drain = Process.given('drain', options.drain, 0, 0)
    const sql = yield* SqlClient.SqlClient
    yield* tablesForLaunch
    // The fibers live in two sets, each in a scope of the runtime's own: the wakers and the sweeps, and the operations.
    const clocks = yield* Scope.make()
    const work = yield* Scope.make()
    // Forks from the deploy's context: `forksIn` takes the context of each deploy.
    const fibers = FiberSet.make<void>()
    const clocking = yield* Effect.provideService(fibers, Scope.Scope, clocks)
    const working = yield* Effect.provideService(fibers, Scope.Scope, work)
    // The jobs of the steps, in the order of their commits. Unbounded, and offered by a call that never waits.
    const jobs = yield* Queue.unbounded<Process.Job>()
    const p = yield* Process.make({
      sql,
      retry,
      // The clock may give a part of a millisecond, as one that a test moves, and a time that is stored is whole. A sleep
      // counts whole nanoseconds, so it may end less than one before a timer. The waker would then sleep for 0 without
      // end, so a clock within a nanosecond of a millisecond has reached it.
      now: Effect.map(DateTime.now, (at) => DateTime.makeUnsafe(Math.floor(DateTime.toEpochMillis(at) + 1e-6))),
      probe: options.probe ?? (() => Effect.void),
      perform: (job) => void Queue.offerUnsafe(jobs, job),
      stepped: (d, id, told) => {
        const context = contexts.get(d)
        return context === undefined ? Effect.void : Telemetry.recorded(context, { name: d.program.name, id }, told)
      },
      passed: () => {},
      // Beside the span of a run, which would keep a line for each try of an outage.
      failed: (cause, what) =>
        Telemetry.aside(Effect.logWarning(`${what} failed in the database; it is tried again after the retry`, cause)),
      // A set that is closed has interrupted its fibers. Its iterator throws in Effect 4.2.2, so the state is read:
      // https://github.com/Effect-TS/effect/issues/12403
      stop: () => [clocking, working].forEach(({ state }) =>
        state._tag === 'Open' && [...state.backing].forEach((fiber) => fiber.interruptUnsafe())),
    })
    // The context of each deploy, whose registry holds the metrics of the program.
    const contexts = new WeakMap<Process.Deployment<any>, Context.Context<never>>()
    const sends: Process.Sends = { turn: (attempt) => Process.again(p, attempt), wait: (_, taken) => Process.moved(taken) }
    // One finalizer closes the two scopes in its order, whatever order the launcher's scope runs its finalizers in. The
    // timers and the sweeps stop first, so that the wait is for what already runs. A reading that waits runs on its
    // caller's fiber, which `halt` interrupts.
    yield* Effect.addFinalizer((exit) =>
      Effect.gen(function*() {
        // The finalizer of an operation may wait for the connection that a closing within a transaction holds. So that
        // closing interrupts the fibers and waits for none, as a newer launch does.
        if (Option.isSome(yield* Effect.serviceOption(sql.transactionService))) {
          yield* Process.halt(p)
          return yield* Effect.logWarning('the runtime closed within a transaction of its client, and waited for no operation')
        }
        yield* Process.halt(p, 'Closing')
        yield* Scope.close(clocks, exit)
        if (drain > 0) yield* Effect.timeoutOption(Process.drained(p), `${drain} millis`)
        yield* Process.halt(p)
        yield* Scope.close(work, exit)
      }))

    /**
     * A function that starts a fiber of `set` at once, interruptible, with the context of the fiber that asks for it: the
     * launch, for the hand alone, which reads and writes nothing, or a deploy. It runs on the caller's stack until its first
     * yield. It gives null once the process has stopped, since `stop` interrupts the fibers forked before it alone. The span
     * of a deploy leaves the context, or each span and each line of the log of the program's own work would be under it.
     */
    const forksIn = (set: typeof working): Effect.Effect<Fork> =>
      // Forks from the deploy's context: the deploy refuses a transaction before its first fork.
      Effect.map(Effect.updateContext(FiberSet.runtime(set)(), Telemetry.spanless), (fork): Fork => (effect) => Process.isStopped(p) ? null : fork(effect))

    /**
     * Starts the run of `job`, stops the fiber of one, or takes the steps that a transaction left. A run that a later step
     * dropped calls no runner, by `ran`.
     */
    const performed = (job: Process.Job): void => {
      if (job._tag === 'Stop') return void job.fiber.interruptUnsafe()
      if (job._tag === 'Visit') return void forks.get(job.d)?.(Process.visiting(p, job.d, job.ids))
      const entity: Address = { name: job.d.program.name, id: job.id }
      // The fiber is forked with the context of the deploy, which holds the program's services.
      const life = Process.life(p, job.d, job.id, job.started, job.run, sends) as Effect.Effect<void>
      const counted = Telemetry.running(life, job.d.program.name, job.started.operation._tag)
      job.run.fiber = forks.get(job.d)?.(counted) ?? null
      // The run goes on this stack to its first yield, and a step it made may have dropped it, with no fiber to stop.
      if (!Process.holds(p, entity, job.run)) job.run.fiber?.interruptUnsafe()
    }
    // The hand performs a job on its own stack, and not on that of the step that left it, so that a chain of runs
    // that end at once nests no stack.
    const hand = Effect.forever(Effect.flatMap(Queue.take(jobs), (job) => Effect.sync(() => performed(job))))
    ;(yield* forksIn(working))(hand)
    const forks = new WeakMap<Process.Deployment<any>, Fork>()

    const deploy = <T extends Types>(program: Program<T>, options: Readonly<{ keep: Keep; outbox?: boolean }>) =>
      Effect.gen(function*() {
        const keep = yield* Effect.sync(() => keptFor(options.keep))
        const fork = yield* forksIn(working)
        const clock = yield* forksIn(clocking)
        const context = Telemetry.spanless(yield* Effect.context<never>())
        // The deployment is whole before the restarts, which its waker takes, so that a deploy whose caller gives up
        // leaves the program deployed with its waker and its sweep, and its operations restarted.
        const d = yield* Process.deployed(p, program, options.outbox === true, (d) => {
          forks.set(d, fork)
          contexts.set(d, context)
          clock(waking(p, d))
          if (sweep !== 'none') clock(sweeping(p, d, sweep))
        })
        yield* Process.restarted(p, d)
        return Process.handleOf(p, d, keep)
      }) as Effect.Effect<Handle<T>, never, ServicesOf<T>>

    return { deploy, transaction: (effect) => Process.transaction(p, effect), settled: Process.settled(p) }
  })

/**
 * Launches the runtime on the client. It creates the tables of the storage where there are none, and holds the database
 * from then on: it waits for the steps under way of an older launch, whose process then steps nothing more. On PostgreSQL
 * it waits a second at a time, for as long as it takes, and logs a warning after each. It dies there, and creates no
 * tables, where its role may write those of another schema than the first of its `search_path`. It dies on tables of
 * another release of the library. `createTables` migrates those of an older one, and a launch never does. A retry or a
 * sweep that is no positive integer of milliseconds is the launcher's defect, and so is a drain that is no non-negative
 * one.
 */
export const launch = (options: LaunchOptions = {}): Effect.Effect<Runtime, never, SqlClient.SqlClient | Scope.Scope> =>
  launchProbed(options)
