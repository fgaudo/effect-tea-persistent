/**
 * Entities that talk on the runtime of `runtime.ts`, which the histories of one entity do not reach: the
 * booking and the inventory of `src/fixtures/`. An operation's request is sent in a transaction of the receiver,
 * on the sender's fiber, and a request with no reply yet waits for a resumption or a deploy. Each test runs on SQLite and
 * on PostgreSQL.
 */
import { expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as Clock from 'effect/Clock'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Logger from 'effect/Logger'
import * as Schema from 'effect/Schema'
import * as Scheduler from 'effect/Scheduler'
import * as Scope from 'effect/Scope'
import { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { booking } from './fixtures/booking.ts'
import { inventory } from './fixtures/inventory.ts'
import {
  create,
  defect,
  Entities,
  operation,
  program,
  type Program,
  reference,
  reject,
  rejectWith,
  send,
  timer,
  type Types,
} from './program.ts'
import { storage } from './storage.ts'
import { counted, counter } from './runtime.test_counter.ts'
import { launchProbed, type Probed } from './runtime.ts'
import { onEach } from './storage.test_databases.ts'
import { clientOf, dialects, failure, onTestClock, quiet } from './runtime.test_shared.ts'

const organizer = { _tag: 'Organizer' } as const
const gig = { flags: { capacity: 10 }, requestId: 'c-gig', sender: organizer }
const b1 = { flags: { customer: 'ann', event: 'gig', seats: 3 }, requestId: 'c-b1', sender: { _tag: 'Customer', id: 'ann' } } as const

/** A retry so long that no step a run takes again after a failure of the database ends within a test. */
const hour = { retry: { millis: 3_600_000 } }

/** A process: a runtime launched in a scope of its own, which `die` closes as a crash does. */
const launched = (options?: Probed) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const runtime = yield* Effect.provideService(launchProbed(options), Scope.Scope, scope)
    const deploy = <T extends Types>(program: Program<T>) => runtime.deploy(program, { keep: 'forever' })
    return { deploy, die: Scope.close(scope, Exit.void) }
  })

/** Runs `body` on a new database of each dialect, and gives what it gave on each. */
const run = async <A>(body: Effect.Effect<A, unknown, SqlClient.SqlClient>): Promise<Array<A>> => {
  const results: Array<A> = []
  await onTestClock(Effect.map(body, (result) => void results.push(result)))
  return results
}

/**
 * An inventory whose projection dies while `broken.now` holds. A process that activates a stored inventory computes
 * its projection, so the activation suspends it, and an operator mends it in place, with no deploy.
 */
const breakable = (broken: { now: boolean }): typeof inventory => ({
  ...inventory,
  project: (state) => broken.now ? defect('broken') : inventory.project(state),
})

/**
 * Creates the inventory `gig` in a process that then dies. A process activates an entity it has not stepped at its
 * first transaction of it, so the next process that steps `gig` activates it.
 */
const gigBefore = Effect.gen(function*() {
  const before = yield* launched()
  yield* (yield* before.deploy(inventory)).create('gig', gig)
  yield* before.die
})

const statusOf = (read: Effect.Effect<{ projection: { status: string } } | null, unknown>) =>
  Effect.map(read, (found) => found?.projection.status)
const availableIn = (read: Effect.Effect<{ projection: { available: number } } | null, unknown>) =>
  Effect.map(read, (found) => found?.projection.available)

test('a hold the suspended inventory has no reply to is answered once an operator resumes the inventory', () =>
  run(Effect.gen(function*() {
    const broken = { now: true }
    yield* gigBefore
    const { deploy, die } = yield* launched(hour)
    const inventories = yield* deploy(breakable(broken))
    const bookings = yield* deploy(booking)
    yield* bookings.create('b1', b1)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Holding')
    expect((yield* inventories.suspended).map(({ on }) => on)).toEqual([{ _tag: 'Activation' }])
    broken.now = false
    expect(yield* inventories.resume('gig')).toEqual({ _tag: 'Resumed' })
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    expect(yield* availableIn(inventories.read('gig'))).toBe(7)
    yield* die
  })), 60_000)

// The sweep deletes what was kept for work that has ended. The hold has not ended: it waits for the resumption.
// Who may act: the sweep, in a wait.
test('a sweep while a hold waits for its suspended inventory deletes nothing of the hold, which a resumption answers', () =>
  run(Effect.gen(function*() {
    const broken = { now: true }
    yield* gigBefore
    const { deploy, die } = yield* launched({ ...hour, sweep: { millis: 10 } })
    const inventories = yield* deploy(breakable(broken))
    const bookings = yield* deploy(booking)
    yield* bookings.create('b1', b1)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Holding')
    yield* TestClock.adjust(30)
    yield* quiet
    broken.now = false
    expect(yield* inventories.resume('gig')).toEqual({ _tag: 'Resumed' })
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    expect(yield* availableIn(inventories.read('gig'))).toBe(7)
    yield* die
  })), 60_000)

// Who may act: a caller, in a wait.
// The hold's fiber yields after each operation, and the resumption, once its turn comes, never does. So the
// resumption ends between the answer and the wait.
test('a resumption begun before the hold is given Suspended waits for that step, and the hold is then answered', () =>
  run(Effect.gen(function*() {
    const broken = { now: true }
    yield* gigBefore
    // Once armed, the probe begins to resume the inventory after the transaction that suspended it commits, and
    // before the hold is given `Suspended`.
    let early: boolean | undefined
    let resumeNext: Effect.Effect<unknown, unknown> | null = null
    const { deploy, die } = yield* launched({
      ...hour,
      probe: (point, entity) =>
        Effect.suspend(() => {
          const resumption = resumeNext
          if (point !== 'AfterCommit' || entity.name !== 'Inventory' || resumption === null) return Effect.void
          resumeNext = null
          broken.now = false
          return Effect.gen(function*() {
            const resuming = yield* Effect.forkDetach(Effect.provideService(resumption, Scheduler.MaxOpsBeforeYield, 1_000_000_000))
            yield* quiet
            early = resuming.pollUnsafe() !== undefined
          })
        }),
    })
    const inventories = yield* deploy(breakable(broken))
    const bookings = yield* Effect.provideService(deploy(booking), Scheduler.MaxOpsBeforeYield, 1)
    resumeNext = inventories.resume('gig')
    yield* bookings.create('b1', b1)
    // The probe waits a turn of the host itself, and the resumption ends after it.
    yield* quiet
    yield* quiet
    expect(early).toBe(false)
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    yield* die
  })))

/** Whether the fiber is of a run of `marked`, and not of the waker, which steps the inventory too. */
const byHold = Context.Reference<boolean>('test/byHold', { defaultValue: () => false })

/** The runner of the booking's hold, without its types. */
const holding = booking.operations.Hold as unknown as { run: (...given: ReadonlyArray<unknown>) => Effect.Effect<unknown> }

/** The booking, with `around` its hold. */
const wrapped = (around: (hold: Effect.Effect<unknown>) => Effect.Effect<unknown>) => ({
  ...booking,
  operations: {
    ...booking.operations,
    Hold: { ...holding, run: (...given: ReadonlyArray<unknown>) => around(holding.run(...given)) },
  },
}) as unknown as typeof booking

/** The booking, whose hold sends under `byHold`. */
const marked = wrapped((hold) => Effect.provideService(hold, byHold, true))

/** The time of each try of a hold of `marked` that reached its commit, and a probe that adds them and runs `probe`. */
const triesOf = (probe: NonNullable<Probed['probe']>) => {
  const tries: Array<number> = []
  const counts: NonNullable<Probed['probe']> = (point, entity) =>
    Effect.gen(function*() {
      if (point === 'BeforeCommit' && entity.name === 'Inventory' && (yield* byHold)) {
        tries.push(yield* Clock.currentTimeMillis)
      }
      yield* probe(point, entity)
    })
  return { tries, probe: counts }
}

// Each try is a transaction of the inventory, so tries on a clock would slow the whole process for as long as the
// inventory is suspended.
test('a hold that waits for its suspended inventory tries once, while nothing is resumed or deployed', () =>
  run(Effect.gen(function*() {
    const losing = { now: false }
    yield* gigBefore
    const { tries, probe } = triesOf((point, entity) =>
      Effect.suspend(() => {
        if (point !== 'AfterCommit' || entity.name !== 'Booking' || !losing.now) return Effect.void
        losing.now = false
        return Effect.die(failure)
      }))
    const { deploy, die } = yield* launched({ sweep: 'none', probe })
    const inventories = yield* deploy(breakable({ now: true }))
    const bookings = yield* deploy(marked)
    yield* bookings.create('b1', b1)
    yield* quiet
    expect((yield* inventories.suspended).map(({ waiting }) => waiting.length)).toEqual([1])
    expect(tries).toEqual([0])
    yield* TestClock.adjust(60_000)
    yield* quiet
    // A commit given as failed that resumed nothing tells the hold nothing either.
    losing.now = true
    const cancel = { requestId: 'cancel', sender: { _tag: 'Customer', id: 'ann' } } as const
    expect(Exit.isFailure(yield* Effect.exit(bookings.send('b1', { _tag: 'CancelRequested' }, cancel)))).toBe(true)
    yield* quiet
    expect(losing.now).toBe(false)
    expect(tries).toEqual([0])
    yield* die
  })))

// The process acts on nothing of a commit given as failed. The clock never moves, so only the failure itself tells the
// hold to send again, and its send reads what became of the commit.
test('a hold whose inventory a commit given as failed resumed is answered, with no move of the clock', () =>
  run(Effect.gen(function*() {
    const broken = { now: true }
    const losing = { now: false }
    yield* gigBefore
    const { deploy, die } = yield* launched({
      probe: (point, entity) =>
        Effect.suspend(() => {
          if (point !== 'AfterCommit' || entity.name !== 'Inventory' || !losing.now) return Effect.void
          losing.now = false
          return Effect.die('the commit was given as failed')
        }),
    })
    const inventories = yield* deploy(breakable(broken))
    const bookings = yield* deploy(booking)
    yield* bookings.create('b1', b1)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Holding')
    broken.now = false
    losing.now = true
    expect(Exit.isFailure(yield* Effect.exit(inventories.resume('gig')))).toBe(true)
    yield* quiet
    expect(losing.now).toBe(false)
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    expect(yield* availableIn(inventories.read('gig'))).toBe(7)
    yield* die
  })))

test('a hold whose every commit is given as failed sends again at each retry of 50 ms by default, and not sooner', () =>
  run(Effect.gen(function*() {
    const losing = { now: false }
    const { tries, probe } = triesOf((point, entity) =>
      Effect.suspend(() => losing.now && point === 'AfterCommit' && entity.name === 'Inventory' ? Effect.die(failure) : Effect.void))
    const { deploy, die } = yield* launched({ sweep: 'none', probe })
    const inventories = yield* deploy(inventory)
    const bookings = yield* deploy(marked)
    yield* inventories.create('gig', gig)
    losing.now = true
    yield* bookings.create('b1', b1)
    yield* quiet
    expect(tries).toEqual([0])
    yield* TestClock.adjust(49)
    yield* quiet
    expect(tries).toEqual([0])
    yield* TestClock.adjust(1)
    yield* quiet
    expect(tries).toEqual([0, 50])
    yield* TestClock.adjust(50)
    yield* quiet
    expect(tries).toEqual([0, 50, 100])
    expect(yield* statusOf(bookings.read('b1'))).toBe('Holding')
    losing.now = false
    yield* TestClock.adjust(50)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    expect(yield* availableIn(inventories.read('gig'))).toBe(7)
    yield* die
  })))

// The hold waits in the older process, which learns of the newer launch at its next write, here that of its sweep. The
// newer launch has run the hold again at its deploy, under the same request, so the seats are held once.
// Who may act: a newer launch, in a wait.
test('a hold that waits across a newer launch sends nothing more, and the newer process holds the seats once', () =>
  run(Effect.gen(function*() {
    const broken = { now: true }
    yield* gigBefore
    const older = yield* launched({ sweep: { millis: 1_000 } })
    yield* older.deploy(breakable(broken))
    const before = yield* older.deploy(booking)
    yield* before.create('b1', b1)
    yield* quiet
    const newer = yield* launched({ sweep: 'none' })
    const inventories = yield* newer.deploy(inventory)
    const bookings = yield* newer.deploy(booking)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Holding')
    // A reading of the older process that waits is refused once that process has stopped.
    const waiting = yield* Effect.forkChild(Effect.exit(before.readAfter('b1', 1)))
    yield* TestClock.adjust(999)
    yield* quiet
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* TestClock.adjust(1)
    yield* quiet
    expect(Exit.isFailure(yield* Fiber.join(waiting))).toBe(true)
    broken.now = false
    expect(yield* inventories.resume('gig')).toEqual({ _tag: 'Resumed' })
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    expect(yield* availableIn(inventories.read('gig'))).toBe(7)
    yield* newer.die
    yield* older.die
  })))

// Who may act: a deploy, in a wait.
test('a hold whose inventory is not deployed yet is answered once the inventory is deployed', () =>
  run(Effect.gen(function*() {
    const before = yield* launched()
    yield* (yield* before.deploy(inventory)).create('gig', gig)
    yield* before.die
    const { deploy, die } = yield* launched(hour)
    const bookings = yield* deploy(booking)
    yield* bookings.create('b1', b1)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Holding')
    const inventories = yield* deploy(inventory)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    expect(yield* availableIn(inventories.read('gig'))).toBe(7)
    yield* die
  })))

test('a hold whose transaction of the inventory fails in the database sends again at the retry, unsuspended', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const retry = { millis: 100 }
    const attempts: Array<number> = []
    let fails = false
    const { deploy, die } = yield* launched({
      retry,
      // Once armed, the first transaction of the inventory fails as a write that fails before the commit.
      probe: (point, entity) =>
        point !== 'BeforeCommit' || entity.name !== 'Inventory' || attempts.length === 0 && !fails
          ? Effect.void
          : Effect.flatMap(Clock.currentTimeMillis, (now) => {
            attempts.push(now)
            if (!fails) return Effect.void
            fails = false
            return Effect.die(failure)
          }),
    })
    const inventories = yield* deploy(inventory)
    const bookings = yield* deploy(booking)
    yield* inventories.create('gig', gig)
    fails = true
    yield* bookings.create('b1', b1)
    yield* quiet
    expect(attempts).toHaveLength(1)
    expect(yield* statusOf(bookings.read('b1'))).toBe('Holding')
    expect(yield* storage(booking, sql).suspended).toEqual([])
    yield* TestClock.adjust(retry.millis - 1)
    yield* quiet
    expect(attempts).toHaveLength(1)
    yield* TestClock.adjust(1)
    yield* quiet
    expect(attempts).toEqual([0, retry.millis])
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    expect(yield* availableIn(inventories.read('gig'))).toBe(7)
    yield* die
  })))

// A runner may send in such a region, as one that acquires a resource. The clock never moves, so nothing but the stop
// ends the wait.
// Who may act: the closing of the scope, in a wait.
test('a closing ends at once a hold that waits for the retry in a region no interruption reaches', () =>
  run(Effect.gen(function*() {
    let fails = false
    const { deploy, die } = yield* launched({
      ...hour,
      probe: (point, entity) =>
        Effect.suspend(() => fails && point === 'BeforeCommit' && entity.name === 'Inventory' ? Effect.die(failure) : Effect.void),
    })
    const inventories = yield* deploy(inventory)
    const bookings = yield* deploy(wrapped(Effect.uninterruptible))
    yield* inventories.create('gig', gig)
    fails = true
    yield* bookings.create('b1', b1)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Holding')
    const closing = yield* Effect.forkChild(die)
    yield* quiet
    expect(closing.pollUnsafe()).toBeDefined()
  })))

/**
 * A probe that fails the `nth` transaction of the booking at its commit, once, and counts the booking's transactions
 * that reach their commit.
 */
const failingBooking = (nth: number) => {
  const reached = { count: 0 }
  const probe: Probed['probe'] = (point, entity) =>
    Effect.suspend(() => {
      if (point !== 'BeforeCommit' || entity.name !== 'Booking') return Effect.void
      reached.count++
      return reached.count === nth ? Effect.die(failure) : Effect.void
    })
  return { reached, probe }
}

test('an operation whose end fails in the database is recorded at the retry', () =>
  run(Effect.gen(function*() {
    const retry = { millis: 100 }
    // The booking's first transaction creates it, and its second records the end of the hold.
    const { reached, probe } = failingBooking(2)
    const { deploy, die } = yield* launched({ retry, probe })
    const inventories = yield* deploy(inventory)
    const bookings = yield* deploy(booking)
    yield* inventories.create('gig', gig)
    yield* bookings.create('b1', b1)
    yield* quiet
    expect(reached.count).toBe(2)
    expect(yield* statusOf(bookings.read('b1'))).toBe('Holding')
    yield* TestClock.adjust(retry.millis)
    yield* quiet
    expect(reached.count).toBe(3)
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    expect(yield* availableIn(inventories.read('gig'))).toBe(7)
    yield* die
  })))

test('a timer whose fire fails in the database fires at the retry', () =>
  run(Effect.gen(function*() {
    const retry = { millis: 100 }
    // The third transaction of the booking fires the deadline, once the hold has ended.
    const { reached, probe } = failingBooking(3)
    const { deploy, die } = yield* launched({ retry, probe })
    const inventories = yield* deploy(inventory)
    const bookings = yield* deploy(booking)
    yield* inventories.create('gig', gig)
    yield* bookings.create('b1', b1)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    yield* TestClock.adjust(15 * 60_000)
    yield* quiet
    expect(reached.count).toBe(3)
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    yield* TestClock.adjust(retry.millis)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).not.toBe('Held')
    yield* die
  })))

/** An inventory whose `update` dies on a hold of 13 seats, and handles any other message as the inventory does. */
const superstitious: typeof inventory = {
  ...inventory,
  update: (message, meta) =>
    message._tag === 'HoldRequested' && message.seats === 13 ? () => defect('thirteen') : inventory.update(message, meta),
}

test('an operation whose receiver dies on its message suspends its sender, and the receiver runs on', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const { deploy, die } = yield* launched(hour)
    const inventories = yield* deploy(superstitious)
    const bookings = yield* deploy(booking)
    yield* inventories.create('gig', gig)
    yield* bookings.create('b13', { ...b1, requestId: 'c-b13', flags: { ...b1.flags, seats: 13 } })
    yield* quiet
    // The hold dies of the inventory's defect, and its booking suspends on it, with that cause.
    const suspended = yield* bookings.suspended
    expect(suspended.map(({ id, on }) => ({ id, on: on._tag }))).toEqual([{ id: 'b13', on: 'Operation' }])
    expect(suspended[0]?.cause).toContain('thirteen')
    // The inventory is not suspended, and stored nothing of the hold.
    expect(yield* storage(inventory, sql).suspended).toEqual([])
    expect(yield* availableIn(inventories.read('gig'))).toBe(10)
    yield* bookings.create('b1', b1)
    yield* quiet
    expect(yield* statusOf(bookings.read('b1'))).toBe('Held')
    expect(yield* availableIn(inventories.read('gig'))).toBe(7)
    yield* die
  })))

const hold = (seats: number) => ({ _tag: 'HoldRequested', seats }) as const

type Hold = Readonly<{ event: string; seats: number }>

test('an operation that catches its receiver\'s defect completes, and neither entity is suspended', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const careful = operation.atLeastOnce((op: Hold) =>
      send(superstitious, op.event, hold(op.seats), 'hold').pipe(
        Effect.as({ _tag: 'SeatsHeld' } as const),
        Effect.catchDefect(() => Effect.succeed({ _tag: 'SeatsUnavailable', reason: 'SoldOut' } as const)),
      )
    )
    const { deploy, die } = yield* launched(hour)
    const inventories = yield* deploy(superstitious)
    const bookings = yield* deploy({ ...booking, operations: { ...booking.operations, Hold: careful } })
    yield* inventories.create('gig', gig)
    yield* bookings.create('b13', { ...b1, requestId: 'c-b13', flags: { ...b1.flags, seats: 13 } })
    yield* quiet
    expect(yield* statusOf(bookings.read('b13'))).toBe('Cancelled')
    expect(yield* storage(booking, sql).suspended).toEqual([])
    expect(yield* storage(inventory, sql).suspended).toEqual([])
    expect(yield* availableIn(inventories.read('gig'))).toBe(10)
    yield* die
  })))

/** A hold that sends `times` holds under the name `hold`, and reports the seats held. */
const sending = (times: number) => (op: Hold) =>
  Effect.gen(function*() {
    for (let at = 0; at < times; at++) yield* send(inventory, op.event, hold(op.seats), 'hold')
    return { _tag: 'SeatsHeld' } as const
  })

/** Runs one booking whose hold is `Hold`, and gives the cause its suspension shows and the seats left. */
const refused = (Hold: (typeof booking)['operations']['Hold']) =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const { deploy, die } = yield* launched()
    const inventories = yield* deploy(inventory)
    const bookings = yield* deploy({ ...booking, operations: { ...booking.operations, Hold } })
    yield* inventories.create('gig', gig)
    yield* bookings.create('b1', b1)
    yield* quiet
    const suspended = yield* storage(booking, sql).suspended
    const available = yield* availableIn(inventories.read('gig'))
    const made = yield* inventories.read('made')
    yield* die
    return { causes: suspended.map(({ cause }) => cause), available, made }
  }))

test('a droppable operation that sends dies, and suspends its entity', async () => {
  // The types refuse a droppable operation that sends, so only a program typed by hand reaches the runtime's check.
  const dropping = operation.droppable(sending(1) as unknown as (op: Hold) => Effect.Effect<{ _tag: 'SeatsHeld' }>)
  for (const { causes, available } of await refused(dropping as unknown as (typeof booking)['operations']['Hold'])) {
    expect(causes).toHaveLength(1)
    expect(causes[0]).toContain("the droppable operation under 'hold' sent to Inventory 'gig'")
    expect(available).toBe(10)
  }
})

test('a droppable operation that creates an entity dies, suspends its entity, and creates none', async () => {
  const creating = () => Effect.as(create(inventory, 'made', 'make', { capacity: 1 }), { _tag: 'SeatsHeld' } as const)
  // The types refuse it as they refuse one that sends.
  const dropping = operation.droppable(creating as unknown as (op: Hold) => Effect.Effect<{ _tag: 'SeatsHeld' }>)
  for (const { causes, made } of await refused(dropping as unknown as (typeof booking)['operations']['Hold'])) {
    expect(causes).toHaveLength(1)
    expect(causes[0]).toContain("the droppable operation under 'hold' sent to Inventory 'made'")
    expect(made).toBeNull()
  }
})

test('an operation that sends twice under a name to an entity dies at the second, and suspends its entity', async () => {
  for (const { causes, available } of await refused(operation.atLeastOnce(sending(2)))) {
    expect(causes).toHaveLength(1)
    expect(causes[0]).toContain("the operation sent 'hold' to Inventory 'gig' twice")
    expect(available).toBe(7)
  }
})

/** An inventory whose creation `init` rejects where its capacity is 0. */
const gated: typeof inventory = {
  ...inventory,
  init: (flags, meta) => flags.capacity === 0 ? rejectWith('SoldOut') : inventory.init(flags, meta),
}

/**
 * A hold that sends to the inventory, after it creates it with no seats where `creates` is true. While
 * `holding.now` is true, the hold never ends once it is answered, so that its process dies with it under way.
 */
const crashing = (holding: { now: boolean }, creates: boolean) => (op: Hold) =>
  Effect.gen(function*() {
    const made = creates ? yield* create(gated, op.event, 'make', { capacity: 0 }) : null
    const reply = made?._tag === 'Rejected' ? made : yield* send(gated, op.event, hold(op.seats), 'hold')
    if (holding.now) yield* Effect.never
    return reply._tag === 'Accepted'
      ? { _tag: 'SeatsHeld' } as const
      : { _tag: 'SeatsUnavailable', reason: reply._tag === 'NotFound' ? 'NoSuchEvent' : 'SoldOut' } as const
  })

/**
 * Runs a hold of `crashing` to its answer in a process that then dies. The inventory is created before the hold
 * where `before` is true, and after the hold's answer otherwise. A second process runs the hold again, and this
 * gives the booking's status and the seats left.
 */
const afterCrash = (creates: boolean, before: boolean) =>
  run(Effect.gen(function*() {
    const holding = { now: true }
    const program = { ...booking, operations: { ...booking.operations, Hold: operation.atLeastOnce(crashing(holding, creates)) } }
    const first = yield* launched()
    const inventories = yield* first.deploy(gated)
    const bookings = yield* first.deploy(program)
    if (before) yield* inventories.create('gig', gig)
    yield* bookings.create('b1', b1)
    yield* quiet
    if (!before) expect(yield* inventories.create('gig', gig)).toEqual({ _tag: 'Created' })
    yield* first.die
    holding.now = false
    const second = yield* launched()
    const mended = yield* second.deploy(gated)
    const again = yield* second.deploy(program)
    yield* quiet
    const found = { status: yield* statusOf(again.read('b1')), available: yield* availableIn(mended.read('gig')) }
    yield* second.die
    return found
  }))

test('a hold run again after a crash sends the same request, and is given the reply the inventory stored', async () => {
  expect(await afterCrash(false, true)).toEqual(dialects.map(() => ({ status: 'Held', available: 7 })))
})

test('a hold run again after a crash is given the NotFound of its first run, though the inventory exists since', async () => {
  expect(await afterCrash(false, false)).toEqual(dialects.map(() => ({ status: 'Cancelled', available: 10 })))
})

test('a hold run again after a crash is given the rejection of its first creation, though another made it since', async () => {
  expect(await afterCrash(true, false)).toEqual(dialects.map(() => ({ status: 'Cancelled', available: 10 })))
})

/** A deed that keeps who asked for it, and that `mallory` may not make. */
const deed = program({
  state: Schema.Struct({ by: Schema.String }),
  flags: Schema.Null,
  inbound: Schema.Never,
  sender: Schema.String,
  projection: Schema.String,
})({
  name: 'Deed',
  init: (_, { from }) => from._tag === 'Caller' && from.sender === 'mallory' ? reject : { by: JSON.stringify(from) },
  project: ({ by }) => by,
})

/** An entity that asks for the deed `made`. */
const notary = program({
  state: Schema.Struct({ asks: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.Never,
  internal: Schema.Literal('Made'),
  operation: Schema.TaggedStruct('Make', {}),
  projection: Schema.Boolean,
})({
  name: 'Notary',
  keys: ['make'],
  init: () => ({ asks: true }),
  update: () => () => ({ asks: false }),
  work: ({ asks }) => (asks ? { make: { _tag: 'Make' } as const } : {}),
  operations: { Make: operation.atLeastOnce(() => Effect.as(create(deed, 'made', 'make'), 'Made' as const)) },
  project: ({ asks }) => asks,
})

test('init is given who asked for the entity, a caller or an entity, and may reject them', async () => {
  const found = await run(Effect.gen(function*() {
    const { deploy, die } = yield* launched()
    const deeds = yield* deploy(deed)
    const notaries = yield* deploy(notary)
    const made = (id: string) => Effect.map(deeds.read(id), (reading) => reading?.projection ?? null)
    const answers = [
      yield* deeds.create('d', { requestId: 'r', sender: 'mallory' }),
      yield* made('d'),
      // The rejection is not stored, so the same request from another sender runs `init` again.
      yield* deeds.create('d', { requestId: 'r', sender: 'ann' }),
      // A retry is its request id, whoever sends it, and changes nothing.
      yield* deeds.create('d', { requestId: 'r', sender: 'bob' }),
      yield* made('d'),
    ]
    yield* notaries.create('n', { requestId: 'c' })
    yield* quiet
    answers.push(yield* made('made'))
    yield* die
    return answers
  }))
  expect(found).toEqual(dialects.map(() => [
    { _tag: 'Rejected', reason: null },
    null,
    { _tag: 'Created' },
    { _tag: 'Created' },
    JSON.stringify({ _tag: 'Caller', sender: 'ann' }),
    JSON.stringify({ _tag: 'Entity', entity: { name: 'Notary', id: 'n' } }),
  ]))
})

// The step would commit with the runner's transaction, and the receiver's operation would run though it rolled back. A
// send to a program not deployed would wait with the transaction open, and hold the connection its deploy needs.
test('an operation that sends within a transaction of the client is refused, whether its receiver is deployed or not', () =>
  run(Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    let ran = 0
    const refused: Array<unknown> = []
    const receiver = counter(() => Effect.sync(() => (ran++, counted)), 1, 'Receiver')
    const absent = counter(() => Effect.never, 1, 'Absent')
    const within = (to: typeof receiver) =>
      Effect.exit(sql.withTransaction(Effect.andThen(send(to, 'r', { _tag: 'Go' }, 'go'), Effect.fail('rolled back'))))
    const sender = counter<Entities>(() =>
      Effect.gen(function*() {
        for (const to of [receiver, absent]) {
          const exit = yield* within(to)
          refused.push(Exit.isFailure(exit) ? (Cause.squash(exit.cause) as { reason?: unknown }).reason : 'sent')
        }
        return counted
      })
    )
    const { deploy, die } = yield* launched()
    const receivers = yield* deploy(receiver)
    const senders = yield* deploy(sender)
    yield* receivers.create('r', { requestId: 'create' })
    yield* senders.create('s', { requestId: 'create' })
    yield* senders.send('s', { _tag: 'Go' }, { requestId: 'go' })
    yield* quiet
    const reason = 'the call runs within a transaction of the client of the runtime'
    expect(refused).toEqual([reason, reason])
    expect({ ran, count: (yield* receivers.read('r'))?.projection }).toEqual({ ran: 0, count: 0 })
    expect((yield* senders.read('s'))?.projection).toBe(1)
    yield* die
  })))

/** A kitchen that tells the table of a dish as soon as it is asked for one. */
const kitchen = program({
  state: Schema.Struct({ asked: Schema.Boolean }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Cook', {}),
  internal: Schema.TaggedStruct('Told', {}),
  operation: Schema.TaggedStruct('Tell', {}),
  projection: Schema.Boolean,
})({
  name: 'Kitchen',
  keys: ['tell'],
  init: () => ({ asked: false }),
  update: (message) => () => ({ asked: message._tag === 'Cook' }),
  work: ({ asked }) => (asked ? { tell: { _tag: 'Tell' } as const } : {}),
  operations: {
    Tell: operation((): Effect.Effect<{ _tag: 'Told' }, never, Entities> =>
      Effect.as(send(reference<ReturnType<typeof tableOf>>('Table'), 't', { _tag: 'Ready' }, 'ready'), {
        _tag: 'Told',
      })
    ),
  },
  project: ({ asked }) => asked,
})

/** A table that asks the kitchen for a dish. Its run ends once `gate` is open, after the kitchen has answered. */
const tableOf = (gate: Deferred.Deferred<void>) =>
  program({
    state: Schema.Struct({ asking: Schema.Boolean, heard: Schema.Array(Schema.String) }),
    flags: Schema.Null,
    inbound: Schema.TaggedStruct('Ready', {}),
    internal: Schema.TaggedStruct('Asked', { answer: Schema.String }),
    operation: Schema.TaggedStruct('Ask', {}),
    projection: Schema.Array(Schema.String),
  })({
    name: 'Table',
    keys: ['ask'],
    init: () => ({ asking: true, heard: [] }),
    update: (message) => ({ asking, heard }) =>
      message._tag === 'Ready'
        ? { asking, heard: [...heard, 'Ready'] }
        : { asking: false, heard: [...heard, message.answer] },
    work: ({ asking }) => (asking ? { ask: { _tag: 'Ask' } as const } : {}),
    operations: {
      Ask: operation(() =>
        Effect.gen(function*() {
          const { _tag: answer } = yield* send(kitchen, 'k', { _tag: 'Cook' }, 'cook')
          yield* Deferred.await(gate)
          return { _tag: 'Asked', answer } as const
        })
      ),
    },
    project: ({ heard }) => heard,
  })

test('a message of a receiver arrives while the operation that asked it still runs, and both are applied', () =>
  run(Effect.gen(function*() {
    const gate = yield* Deferred.make<void>()
    const { deploy, die } = yield* launched()
    const kitchens = yield* deploy(kitchen)
    const tables = yield* deploy(tableOf(gate))
    yield* kitchens.create('k', { requestId: 'c' })
    yield* tables.create('t', { requestId: 'c' })
    yield* quiet
    expect((yield* tables.read('t'))?.projection).toEqual(['Ready'])
    yield* Deferred.succeed(gate, undefined)
    yield* quiet
    expect((yield* tables.read('t'))?.projection).toEqual(['Ready', 'Accepted'])
    yield* die
  })))

/** Dies on the first ring of its bell. */
const shop = program({
  state: Schema.Struct({ ringAt: Schema.DateTimeUtcFromMillis }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Reserve', {}),
  internal: Schema.TaggedStruct('Rang', {}),
  projection: Schema.Null,
})({
  name: 'Shop',
  keys: ['bell'],
  init: (_, { at }) => ({ ringAt: at }),
  update: (message) => (state) => {
    if (message._tag === 'Rang') throw new Error('a bug of the shop')
    return state
  },
  work: ({ ringAt }) => ({ bell: timer(ringAt, { _tag: 'Rang' } as const) }),
  project: () => null,
})

/** Asks the shop, waits a few milliseconds for its answer, and asks again behind a timer. */
const buyer = program({
  state: Schema.Struct({ tries: Schema.Int, next: Schema.NullOr(Schema.DateTimeUtcFromMillis) }),
  flags: Schema.Null,
  inbound: Schema.Never,
  internal: Schema.TaggedUnion({ Reserved: {}, NoAnswer: {}, Retry: {} }),
  operation: Schema.TaggedStruct('Reserve', { attempt: Schema.Int }),
  projection: Schema.Int,
})({
  name: 'Buyer',
  keys: ['reserve', 'backoff'],
  init: () => ({ tries: 1, next: null }),
  update: (message, { at }) => ({ tries }) =>
    message._tag === 'Retry' ? { tries: tries + 1, next: null } : { tries, next: DateTime.add(at, { milliseconds: 1 }) },
  work: ({ tries, next }) =>
    next === null
      ? { reserve: { _tag: 'Reserve', attempt: tries } as const }
      : { backoff: timer(next, { _tag: 'Retry' } as const) },
  operations: {
    Reserve: operation(() =>
      send(shop, 's', { _tag: 'Reserve' }, 'reserve').pipe(
        Effect.as({ _tag: 'Reserved' } as const),
        Effect.timeoutOrElse({ duration: 50, orElse: () => Effect.succeed({ _tag: 'NoAnswer' } as const) }),
      )),
  },
  project: ({ tries }) => tries,
})

// An operation that bounds its wait and asks again leaves a wait at each try, which no step deletes. Its time is longer
// than a step of the receiver takes, since a send given up before its commit stores nothing.
test('the waits of runs that ended leave the storage while their receiver is suspended', () =>
  onEach(dialects, (dialect) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const runtime = yield* launchProbed()
      const shops = yield* runtime.deploy(shop, { keep: 'forever' })
      const buyers = yield* runtime.deploy(buyer, { keep: 'forever' })
      yield* shops.create('s', { requestId: 'create' })
      yield* runtime.settled
      yield* buyers.create('b', { requestId: 'create' })
      let seen = { step: 0, projection: 0 }
      while (seen.projection < 10) seen = yield* buyers.readAfter('b', seen.step)
      const sql = yield* SqlClient.SqlClient
      const waits = Effect.orDie(sql`SELECT * FROM effecttea_waiting`)
      expect((yield* waits).length).toBeGreaterThan(2)
      yield* shops.sweep
      // One operation is under way at most. A run may have asked since the sweep.
      expect((yield* waits).length).toBeLessThanOrEqual(2)
    })).pipe(Effect.provide([clientOf(dialect), Logger.layer([])])))), 60_000)

/**
 * Asks the shop that `to` names, and runs on for ever once it is answered or has given up its send after `patience`. One
 * that `dies` dies as it gives up. `met` hears how each send ended.
 */
const wanderer = (to: { now: string }, met: Array<string>, patience: number, dies: boolean) =>
  program({
    state: Schema.Struct({}),
    flags: Schema.Null,
    inbound: Schema.Never,
    internal: Schema.Never,
    operation: Schema.TaggedStruct('Reserve', {}),
    projection: Schema.Null,
  })({
    name: 'Wanderer',
    keys: ['reserve'],
    init: () => ({}),
    update: () => (state) => state,
    work: () => ({ reserve: { _tag: 'Reserve' } as const }),
    operations: {
      Reserve: operation(() =>
        Effect.suspend(() => send(shop, to.now, { _tag: 'Reserve' }, 'reserve')).pipe(
          Effect.map(({ _tag }): string => _tag),
          Effect.timeoutOrElse({ duration: patience, orElse: () => Effect.succeed('gave up') }),
          Effect.flatMap((how) => {
            met.push(how)
            return dies ? Effect.die(new Error('no answer')) : Effect.never
          }),
        )),
    },
    project: () => null,
  })

// A wait is the history of a run that its entity holds. To take it out as the run goes on would cost each send a write.
for (const by of ['gives up its send', 'dies as it gives up its send', 'sends elsewhere once a crash ran it again'] as const) {
  test(`an operation that ${by} is listed by the suspension it met, until the resumption`, () =>
    run(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const to = { now: 'broken' }
      const met: Array<string> = []
      const crashes = by === 'sends elsewhere once a crash ran it again'
      const dies = by === 'dies as it gives up its send'
      const wandering = wanderer(to, met, crashes ? 3_600_000 : 1_000, dies)
      const listed = Effect.map(storage(shop, sql).suspended, (found) =>
        found.map(({ id, waiting }) => [id, waiting.map(({ entity, incarnation }) => [entity.id, incarnation])]))
      // The bell of a shop created rings at once, and suspends it. The mended shop has no bell.
      const before = yield* launched(hour)
      yield* (yield* before.deploy(shop)).create('broken', { requestId: 'c' })
      yield* quiet
      yield* (yield* before.deploy(wandering)).create('w', { requestId: 'c' })
      yield* quiet
      expect(met).toEqual([])
      expect(yield* listed).toEqual([['broken', [['w', 1]]]])
      if (!crashes) yield* TestClock.adjust(2_000)
      yield* quiet
      expect(met).toEqual(crashes ? [] : ['gave up'])
      expect((yield* storage(wandering, sql).suspended).length).toBe(dies ? 1 : 0)
      expect(yield* listed).toEqual([['broken', [['w', 1]]]])
      yield* before.die
      to.now = 'open'
      const { deploy, die } = yield* launched(hour)
      const shops = yield* deploy({ ...shop, update: () => (state) => state, work: () => ({}) })
      yield* shops.create('open', { requestId: 'c' })
      if (crashes) yield* deploy(wandering)
      yield* quiet
      expect(met).toEqual(crashes ? ['Accepted'] : ['gave up'])
      expect(yield* listed).toEqual([['broken', [['w', 1]]]])
      expect(yield* shops.resume('broken')).toEqual({ _tag: 'Resumed' })
      expect(yield* sql`SELECT * FROM effecttea_waiting`).toEqual([])
      yield* die
    })))
}

/** Keeps who signed it. */
const guestbook = program({
  state: Schema.Struct({ signed: Schema.Array(Schema.String) }),
  flags: Schema.Null,
  inbound: Schema.TaggedStruct('Sign', {}),
  projection: Schema.Array(Schema.String),
})({
  name: 'Guestbook',
  keys: [],
  init: () => ({ signed: [] }),
  update: (_, { from }) => ({ signed }) => ({ signed: [...signed, from?._tag === 'Entity' ? from.entity.id : 'a caller'] }),
  work: () => ({}),
  project: ({ signed }) => signed,
})

// No type and no check sees an `Entities` that a runner reads from a variable. Its request is the run's that it was given
// to, as one of a fiber that a run left, so the runtime tells neither who sends nor by which delivery.
test('a droppable operation that sends by the Entities of another run sends as that run, and does not die', () =>
  run(Effect.gen(function*() {
    let kept: Entities['Service'] | undefined
    const visitor = program({
      state: Schema.Struct({ keeps: Schema.Boolean, done: Schema.Boolean }),
      flags: Schema.Boolean,
      inbound: Schema.Never,
      internal: Schema.TaggedStruct('Done', {}),
      operation: Schema.TaggedUnion({ Keep: {}, Sign: {} }),
      projection: Schema.Boolean,
    })({
      name: 'Visitor',
      keys: ['visit'],
      init: (keeps) => ({ keeps, done: false }),
      update: () => (state) => ({ ...state, done: true }),
      work: ({ keeps, done }) => (done ? {} : { visit: { _tag: keeps ? 'Keep' : 'Sign' } as const }),
      operations: {
        Keep: operation(() =>
          Effect.map(Effect.service(Entities), (entities) => {
            kept = entities
            return { _tag: 'Done' } as const
          })),
        Sign: operation.droppable(() =>
          Effect.as(Effect.suspend(() => kept!.send(guestbook, 'g', { _tag: 'Sign' }, 'sign')), { _tag: 'Done' } as const)),
      },
      project: ({ done }) => done,
    })
    const { deploy, die } = yield* launched()
    const books = yield* deploy(guestbook)
    const visitors = yield* deploy(visitor)
    yield* books.create('g', { requestId: 'c' })
    yield* visitors.create('keeper', { requestId: 'c', flags: true })
    yield* quiet
    yield* visitors.create('sender', { requestId: 'c', flags: false })
    yield* quiet
    expect((yield* visitors.read('sender'))?.projection).toBe(true)
    expect((yield* books.read('g'))?.projection).toEqual(['keeper'])
    yield* die
  })))

// Bug 247. Each try is a transaction, so an operator who resumes many entities one by one would pay for each pair of them.
for (const act of ['another inventory is resumed', 'another program is deployed'] as const) {
  test.failing(`a hold that waits for its suspended inventory sends nothing as ${act}`, () =>
    run(Effect.gen(function*() {
      const before = yield* launched()
      const stored = yield* before.deploy(inventory)
      for (const id of ['gig', 'ball']) yield* stored.create(id, gig)
      yield* before.die
      const broken = { now: true }
      const { tries, probe } = triesOf(() => Effect.void)
      const { deploy, die } = yield* launched({ sweep: 'none', probe })
      const inventories = yield* deploy(breakable(broken))
      const bookings = yield* deploy(marked)
      yield* bookings.create('b1', b1)
      yield* bookings.create('b2', { ...b1, flags: { ...b1.flags, event: 'ball' } })
      yield* quiet
      expect(tries.length).toBe(2)
      broken.now = false
      const resumes = act === 'another inventory is resumed'
      if (resumes) yield* inventories.resume('ball')
      else yield* deploy(counter(() => Effect.as(Effect.void, counted)))
      yield* quiet
      // The hold whose own inventory is resumed sends again, and the other does not.
      expect(tries.length).toBe(resumes ? 3 : 2)
      expect((yield* inventories.suspended).map(({ id }) => id)).toEqual(resumes ? ['gig'] : ['ball', 'gig'])
      yield* die
    })))
}
