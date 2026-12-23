/**
 * The hosts that play the worlds of `runtime.test_worlds.ts`: the runtime over SQLite and over PostgreSQL, and a
 * rehearsal. Each host does by itself what the runtime does by itself. So the rehearsal's test runs each operation a
 * step starts, fires each timer once it is due, and runs again a run whose receiver had no reply.
 *
 * A world is played under Effect's own scheduler, or in the order of a seed, by `runtime.test_scheduler.ts`. PGlite
 * answers on turns of the host, so only the runtime over SQLite and a rehearsal are played in an order. SQLite holds one
 * connection, so no order overlaps two transactions there.
 */
import { PGlite } from '@electric-sql/pglite'
import { PgliteClient } from '@effect/sql-pglite'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Scope from 'effect/Scope'
import { SqlClient, SqlError } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { EntitySuspended, type Member as Rehearsed, type Pending, Unanswered, watched } from './rehearse.ts'
import type { TypesOf } from './program.ts'
import { type Handle, launch } from './runtime.ts'
import { scheduled } from './runtime.test_scheduler.ts'
import { clientOf, quiet, quietly } from './runtime.test_shared.ts'
import {
  differences,
  type Fault,
  first,
  type Host,
  isReplaced,
  late,
  type Lost,
  makeStage,
  members,
  play,
  type Played,
  programOf,
  runOf,
  type Stage,
  type T,
  textOf,
  tick,
  type Version,
  type Which,
  type World,
} from './runtime.test_worlds.ts'
import type { Dialect } from './storage.ts'
import { server } from './storage.test_databases.ts'

export type HostName = 'sqlite' | 'rehearsal' | 'pg'

const programs: ReadonlyArray<Which> = [0, 1]

/**
 * `real`, whose next transactions have their commits given as failed, as many as `lost` holds. Each yields before it
 * fails, since a server's answer comes over a network, and another connection may commit before it comes. Each
 * transaction is opened beside what `opening` gives.
 */
const losing = (real: SqlClient.SqlClient, lost: Array<Lost>, opening: () => Effect.Effect<void>): SqlClient.SqlClient => {
  const failed = Effect.andThen(
    Effect.yieldNow,
    Effect.fail(new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: null }) })),
  )
  const withTransaction = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | SqlError.SqlError, R> =>
    Effect.flatMap(Effect.suspend(opening), () => {
      const next = lost.shift()
      if (next === undefined) return real.withTransaction(effect)
      if (next === 'committed') return Effect.andThen(real.withTransaction(effect), failed)
      // A failure of the effect itself is its own, and the client gives it as it is.
      const undone = Effect.flip(real.withTransaction(Effect.andThen(Effect.mapError(effect, (own) => ({ own })), Effect.fail(null))))
      return Effect.flatMap(undone, (why): Effect.Effect<never, E | SqlError.SqlError> =>
        why !== null && 'own' in why ? Effect.fail(why.own) : failed)
    })
  return new Proxy(real, {
    get: (target, property) => property === 'withTransaction' ? withTransaction : Reflect.get(target, property),
  })
}

/**
 * The runtime, whose process a restart kills and launches again on the same database, on the test's clock. `quiet`
 * ends once the runtime has nothing left to do but wait.
 */
const onRuntime = (name: string, world: World, stage: Stage, quiet: Effect.Effect<void>) =>
  Effect.gen(function*() {
    // A launch is told whether its process drains. So each act that ends a process says it of the launch before it.
    const drains = world.flatMap(({ act }) =>
      act === 'Drain' ? [true] : act === 'Restart' || act === 'Deploy' ? [false] : []
    )
    const lost: Array<Lost> = []
    let opening: Effect.Effect<void> = Effect.void
    const sql = losing(yield* SqlClient.SqlClient, lost, () => opening)
    const faults: Array<Fault> = []
    const handles: Array<Handle<T> | undefined> = []
    let lateHandle: Handle<TypesOf<typeof late>> | undefined
    let ended = false
    let scope = yield* Scope.make()
    let settled: Effect.Effect<void> = Effect.void
    let closed = false
    const start = (versions: readonly [Version, Version]) =>
      Effect.gen(function*() {
        const drain = { millis: drains.shift() === true ? tick : 0 }
        const runtime = yield* launch({ retry: { millis: tick }, sweep: 'none', drain })
        settled = runtime.settled
        lateHandle = yield* runtime.deploy(late, { keep: 'forever' })
        for (const which of programs) {
          const deployed = yield* Effect.exit(
            runtime.deploy(programOf(which, versions[which], stage.runners), { keep: 'forever' }),
          )
          handles[which] = Exit.isSuccess(deployed) ? deployed.value : undefined
          if (Exit.isFailure(deployed) && !versions[which].unread) {
            ended = true
            faults.push({
              kind: `${name}: a deploy dies: ${textOf(Cause.squash(deployed.cause))}`,
              detail: Cause.pretty(deployed.cause),
            })
          }
        }
        yield* quiet
      }).pipe(Effect.provideService(Scope.Scope, scope), Effect.provideService(SqlClient.SqlClient, sql))
    yield* Effect.addFinalizer(() => Effect.suspend(() => Scope.close(scope, Exit.void)))
    yield* start([first, first])
    for (const { program, id } of members) {
      yield* Effect.orDie(handles[program]!.create(id, { requestId: 'create', flags: id }))
    }
    yield* quiet
    const host: Host = {
      name,
      handle: (which) => {
        const handle = handles[which]
        if (handle === undefined) throw new Error(`the deploy of ${which} died, and gave no handle`)
        return handle
      },
      settled: () => settled,
      drain: Effect.suspend(() => {
        closed = false
        const closing = Effect.andThen(Scope.close(scope, Exit.void), Effect.sync(() => (closed = true)))
        return Effect.asVoid(Effect.forkScoped(closing))
      }),
      drained: Effect.sync(() => closed),
      restart: (versions, _, how) =>
        Effect.gen(function*() {
          const beside = how === 'Beside'
          const older = { scope, handle: lateHandle! }
          if (how === 'Drained') {
            yield* Effect.andThen(TestClock.adjust(tick), quiet)
            if (!closed) faults.push({ kind: `${name}: a drain lasts longer than it was given`, detail: '' })
          } else if (!beside) yield* Scope.close(older.scope, Exit.void)
          scope = yield* Scope.make()
          yield* start(versions)
          if (!beside) return
          const answer = yield* Effect.exit(older.handle.create('refused', { requestId: 'refused' }))
          const thrown = Exit.isFailure(answer) ? Cause.squash(answer.cause) : null
          if (!isReplaced(thrown)) {
            faults.push({ kind: `${name}: an older process is not refused beside a newer launch`, detail: textOf(thrown) })
          }
          yield* quiet
          if (stage.outlived().length > 0) {
            faults.push({ kind: `${name}: a run goes on in a process replaced`, detail: stage.outlived().join() })
          }
          yield* Scope.close(older.scope, Exit.void)
        }),
      // A tick at a time, since a step on PostgreSQL ends after the clock would have moved on.
      advance: (ticks, beside) =>
        Effect.gen(function*() {
          opening = beside
          yield* Effect.replicateEffect(Effect.andThen(TestClock.adjust(tick), quiet), ticks, { discard: true })
          opening = Effect.void
        }),
      losing: (commits) => Effect.sync(() => void lost.splice(0, lost.length, ...commits)),
      quiet,
      ended: () => ended,
      faults,
      dropped: new Set(),
      calledAgain: false,
    }
    return host
  })

/** A run that a step of the rehearsal started, with the process the step ran in. */
type Begun = Readonly<{ on: number; pending: Pending; life: number }>

/** Gives `body` a rehearsal's world as a host. `quiet` ends once every fiber of the world waits. */
const onRehearsal = (
  stage: Stage,
  quiet: Effect.Effect<void>,
  body: (host: Host) => Effect.Effect<void, never, Scope.Scope>,
) => {
  const name = 'rehearsal'
  const faults: Array<Fault> = []
  const begun: Array<Begun> = []
  const unanswered: Array<Begun> = []
  const dropped = new Set<string>()
  // The runs whose runner is under way, and those whose runner outlived its process: the end of one of these tells
  // nothing of the run started again beside it.
  const under = new Set<string>()
  const doubled = new Set<string>()
  const started = (entity: Readonly<{ id: string }>, pending: Pending) => {
    begun.push({ on: members.findIndex(({ id }) => id === entity.id), pending, life: stage.life })
  }
  return watched(DateTime.makeUnsafe(0), { started }, (world) =>
    Effect.scoped(Effect.gen(function*() {
      const scope = yield* Effect.scope
      let versions: readonly [Version, Version] = [first, first]
      const declared = programs.map((which) => programOf(which, first, stage.runners))
      yield* world.deploy(late)
      const entities: Array<Rehearsed<T>> = []
      for (const { program, id } of members) entities.push(yield* world.create(declared[program]!, id, id))

      /** An act of the world. One failed by a suspension, or by a program that reads nothing, has done what it does. */
      const acted = (what: string, act: Effect.Effect<unknown>): Effect.Effect<void> =>
        Effect.map(Effect.exit(act), (exit) => {
          if (Exit.isSuccess(exit)) return
          const thrown = Cause.squash(exit.cause)
          if (thrown instanceof EntitySuspended || versions.some(({ unread }) => unread)) return
          faults.push({ kind: `${name}: ${what} dies: ${textOf(thrown)}`, detail: Cause.pretty(exit.cause) })
        })

      /** Runs an operation, as a fiber of the runtime does. */
      const running = (run: Begun): Effect.Effect<void> =>
        Effect.suspend(() => {
          const text = runOf(run.pending.work as Parameters<typeof runOf>[0])
          under.add(text)
          return Effect.map(Effect.exit(entities[run.on]!.run(run.pending)), (exit) => {
            under.delete(text)
            if (run.life !== stage.life) return
            if (Exit.isSuccess(exit)) {
              if (exit.value === 'Dropped' && !doubled.has(text)) dropped.add(text)
              return
            }
            const thrown = Cause.squash(exit.cause)
            if (thrown instanceof Unanswered) unanswered.push(run)
            else if (thrown instanceof EntitySuspended) {
              // The suspension of another entity may be told to this run before its runner is called.
              if (thrown.entity.id !== members[run.on]!.id) begun.push(run)
            } else if (!textOf(thrown).includes('no operation is running')) {
              faults.push({ kind: `${name}: a run dies: ${textOf(thrown)}`, detail: Cause.pretty(exit.cause) })
            }
          })
        })

      /** `call`, made again where it was told of an entity that another act suspended. The request is the same. */
      const again = <A, E>(call: Effect.Effect<A, E>): Effect.Effect<A, E> =>
        Effect.catchDefect(call, (defect) => defect instanceof EntitySuspended ? again(call) : Effect.die(defect))
      const handles = yield* Effect.forEach(declared, (program) =>
        Effect.map(world.handle(program, { keep: 'forever' }), (handle): Handle<T> => ({
          ...handle,
          create: (...args) => again(handle.create(...args)),
          send: (...args) => again(handle.send(...args)),
          resume: (...args) => again(handle.resume(...args)),
          read: (...args) => again(handle.read(...args)),
          reindex: again(handle.reindex),
          expire: again(handle.expire),
        })))

      const loose = new Set<Readonly<{ run: Begun; fiber: Fiber.Fiber<void> }>>()
      const calm = Effect.gen(function*() {
        // The runtime sends again to a receiver with no reply, and here the test runs the operation again.
        begun.push(...unanswered.splice(0))
        do {
          for (const run of begun.splice(0)) {
            if (run.life !== stage.life) continue
            const fiber = yield* Effect.forkIn(running(run), scope)
            if (run.pending.key.name === 'loose') loose.add({ run, fiber })
          }
          yield* quiet
          yield* acted('time', world.advance(0))
          yield* quiet
          // A rehearsal interrupts no droppable run that a step dropped, so its test does, as the runtime would.
          for (const one of loose) {
            const { on, pending, life } = one.run
            const held = life === stage.life ? yield* entities[on]!.underWay('loose') : null
            if (held?.incarnation === pending.incarnation) continue
            loose.delete(one)
            yield* Fiber.interrupt(one.fiber)
          }
        } while (begun.length > 0)
      })

      /** Whether the process holds a run of `once` of the entity `on`. A program that reads nothing holds none. */
      const holdsOnce = (on: Rehearsed<T>) =>
        Effect.map(Effect.exit(on.underWay('once')), (exit) => Exit.isSuccess(exit) && exit.value !== null)

      yield* calm
      yield* body({
        name,
        handle: (which) => handles[which]!,
        settled: () => null,
        drain: Effect.void,
        drained: Effect.map(Effect.forEach(entities, holdsOnce), (held) => !held.includes(true)),
        restart: (next, deployed, how) =>
          Effect.suspend(() => {
            versions = [...next]
            for (const run of under) doubled.add(run)
            begun.length = 0
            unanswered.length = 0
            // The tick of a drain passes once the process has restarted, since a process that drains fires no timer.
            const passed = how === 'Drained' ? acted('time', world.advance(tick)) : Effect.void
            return Effect.andThen(
              deployed === null
                ? acted('a restart', world.restart)
                : acted('a deploy', world.deploy(programOf(deployed, next[deployed], stage.runners))),
              passed,
            )
          }),
        advance: (ticks) => acted('time', world.advance(ticks * tick)),
        losing: () => Effect.void,
        quiet: calm,
        ended: () => false,
        faults,
        dropped,
        calledAgain: true,
      })
    })))
}

let live: Promise<PGlite> | undefined

/**
 * A client of an empty database. The worlds a process plays on PGlite share one instance, emptied before each world,
 * since a new instance takes a hundred times as long.
 */
const databaseOf = (dialect: Dialect): Layer.Layer<SqlClient.SqlClient> =>
  dialect === 'sqlite' || server !== undefined
    ? clientOf(dialect)
    : Layer.orDie(Layer.unwrap(Effect.promise(async () => {
      const liveClient = await (live ??= PGlite.create())
      await liveClient.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      return PgliteClient.layer({ liveClient })
    })))

/** Plays `world` on the host `name`, whose fibers all wait once `quiet` ends. */
const playedOn = (world: World, name: HostName, quiet: Effect.Effect<void>): Effect.Effect<Played> =>
  Effect.suspend(() => {
    const stage = makeStage()
    if (name !== 'rehearsal') {
      return Effect.scoped(Effect.flatMap(onRuntime(name, world, stage, quiet), (host) => play(world, host, stage))).pipe(
        Effect.provide([databaseOf(name), TestClock.layer()]),
      )
    }
    let played: Played | undefined
    return Effect.map(
      onRehearsal(stage, quiet, (host) => Effect.map(play(world, host, stage), (all) => void (played = all))),
      () => played!,
    )
  })

/** The hosts whose statements end within the turn that makes them, so that a world is played on them in an order. */
export type InOrder = Exclude<HostName, 'pg'>

/** The promises `world` breaks on `host` in the order of `seed`. */
export const faultsInOrder = (world: World, host: InOrder, seed: number): ReadonlyArray<Fault> => {
  const exit = scheduled((idle) => playedOn(world, host, idle), seed)
  if (exit === undefined) return [{ kind: `${host}: the world waits for ever`, detail: '' }]
  if (Exit.isFailure(exit)) throw Cause.squash(exit.cause)
  return exit.value.faults
}

/**
 * The promises `world` breaks on each of `hosts`, and where a host shows a caller or a runner otherwise than the
 * first. `before` is told each host as its play begins.
 */
export const faultsOf = async (
  world: World,
  hosts: ReadonlyArray<HostName>,
  before: (host: HostName) => void = () => {},
): Promise<ReadonlyArray<Fault>> => {
  const faults: Array<Fault> = []
  let reference: Played | undefined
  for (const host of hosts) {
    before(host)
    const played = await Effect.runPromise(quietly(playedOn(world, host, quiet)))
    faults.push(...played.faults)
    if (reference === undefined) reference = played
    else faults.push(...differences(host, world, reference.looks, played.looks))
  }
  return faults
}
