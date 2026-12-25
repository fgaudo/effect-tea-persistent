/**
 * The histories of `machine.test_histories.ts`, played on the machine as a runtime plays them. The target holds what
 * a storage holds, the stored entity and the replies, and what a process holds, the runs it started whose end no
 * step has recorded. Each act is a transaction: the process meets the entity with those facts, steps the act's
 * event, and handles the mailbox to its end, unless the entity is suspended. So a decision the machine takes from
 * the facts of a process fails here, on the machine alone, before it fails on a runtime.
 */
import { expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import fc from 'fast-check'
import * as Machine from './machine.ts'
import {
  type Answer,
  first,
  history,
  type Inbound,
  type Operation,
  play,
  playing,
  sameRun,
  type T,
  type Target,
  toy,
  type Version,
  violations,
} from './machine.test_histories.ts'
import { InvariantDefect, isTimer, type Program, type Request } from './program.ts'

const creation: Request = { _tag: 'Caller', id: 'creation' }

const onMachine = (): Target => {
  let deployed: Program<T> = toy(first)
  let now = DateTime.makeUnsafe(0)
  const created = Machine.start(deployed, 'history', null, { at: now, from: { _tag: 'Caller', sender: null } }, creation)
  if (created._tag !== 'Created') throw new Error(`the toy was not created: ${created._tag}`)
  let stored = created.machine.stored
  // The runs the process holds, by run, or null where it has not activated the entity: a process after a crash.
  let held: Map<string, Machine.Runs[number] & Readonly<{ run: Operation }>> | null = new Map()
  // Whether the process closes, and so starts nothing.
  let closing = false
  const replies = new Map<string, Machine.StoredReply<T['rejection']>>()
  // Each run the machine started, with its key and incarnation, which an answer of the run is stepped under.
  const starts: Array<Readonly<{ run: Operation; key: Machine.Run<T>['key']; incarnation: number }>> = []

  /**
   * What the process does once a transaction that gave `outputs` and stepped `events` has committed. A droppable run,
   * `D`, that the stored keys no longer hold stops, whoever dropped it, as the runtime stops it after a commit.
   */
  const commit = (outputs: ReadonlyArray<Machine.Output<T>>, events: ReadonlyArray<Machine.Event<T>>) => {
    held ??= new Map()
    // The run whose end was stepped is forgotten, and a run the transaction started again is held anew.
    for (const event of events) if (event._tag === 'Complete' || event._tag === 'Die') held.delete(Machine.runText(event))
    for (const output of outputs) {
      if (output._tag !== 'Started') continue
      starts.push({ run: output.operation, key: output.key, incarnation: output.incarnation })
      held.set(Machine.runText(output), { key: output.key, incarnation: output.incarnation, run: output.operation })
    }
    for (const [run, { key, incarnation, run: operation }] of held) {
      if (operation._tag === 'D' && !Machine.holds(stored, key, incarnation)) held.delete(run)
    }
  }
  commit(created.outputs, [])

  /**
   * One transaction: the process meets the entity, steps the events `given` the machine it met, and handles the
   * mailbox to its end after each, unless the entity is suspended. It gives every output. A transaction that is not
   * `acted` commits, and the process acts on nothing of it, as after a commit given as failed.
   */
  const transact = (given: (met: Machine.Machine<T>) => ReadonlyArray<Machine.Event<T>>, acted = true) => {
    const outputs: Array<Machine.Output<T>> = []
    const settle = (transition: Machine.Transition<T>) => {
      let next = transition
      while (true) {
        outputs.push(...next.outputs)
        for (const row of next.written?.replies ?? []) {
          replies.set(
            row.request,
            row.tag === 'Accepted'
              ? { _tag: 'Accepted' }
              : { _tag: 'Rejected', reason: row.reason as T['rejection'] | null },
          )
        }
        const { machine } = next
        if (machine.stored.suspension !== null || machine.stored.mailbox.length === 0) return machine
        next = Machine.step(deployed, machine, { _tag: 'Handle', at: now })
      }
    }
    let machine = settle(Machine.meet(deployed, stored, held === null ? null : [...held.values()], closing))
    const events = given(machine)
    for (const event of events) machine = settle(Machine.step(deployed, machine, event))
    stored = machine.stored
    if (acted) commit(outputs, events)
    return outputs
  }

  const step = (event: Machine.Event<T>, acted = true) => transact(() => [event], acted)

  const receive = (requestId: string, message: Inbound, acted = true) => {
    const request: Request = { _tag: 'Caller', id: requestId }
    const key = Machine.requestKey(request)
    const from = { _tag: 'Caller', sender: null } as const
    const reply = replies.get(key) ?? null
    return { key, outputs: step({ _tag: 'Receive', request, from, message, reply, at: now }, acted) }
  }

  /** The entity as the process holds it, with no transaction. */
  const holding = () => Machine.heldBy(stored, held === null ? [] : [...held.values()])

  /**
   * The process dies, and a new one deploys `version`, or the version deployed. The new process steps the entity
   * where it holds an operation and is not suspended, as a deploy does, and where the creator retries its creation
   * after a new version. Any other entity meets the process at its next transaction.
   */
  const restart = (version: Version | null) => {
    held = null
    closing = false
    if (version !== null) deployed = toy(version)
    const interrupted = stored.suspension === null && Object.values(stored.keys).some(({ work }) => !isTimer(work))
    if (version !== null || interrupted) transact(() => [])
  }

  // The last start of the run: one started again after a crash keeps its incarnation.
  const startOf = (run: Operation) => [...starts].reverse().find((start) => sameRun(start.run, run))

  return {
    send: (requestId: string, message: Inbound) =>
      Effect.sync((): Answer => {
        const { key, outputs } = receive(requestId, message)
        for (const output of outputs) {
          if ((output._tag === 'Replied' || output._tag === 'Repeated') && Machine.requestKey(output.request) === key) return output.reply
          // The caller is given the program's defect: the toy's is an invariant broken, with its reason.
          if (output._tag === 'Failed' && Machine.requestKey(output.request) === key) {
            if (!(output.cause instanceof InvariantDefect)) throw output.cause
            return { _tag: 'Failed', reason: output.cause.reason }
          }
        }
        throw new Error(`${requestId} was not answered`)
      }),
    // The process acts on nothing of the step whose commit was given as failed, and its waker steps the entity again.
    // It has met the entity before. Otherwise it could not tell what the step started from what a crash interrupted.
    lose: (requestId, message) =>
      Effect.sync(() => {
        if (held === null) transact(() => [])
        receive(requestId, message, false)
        transact(() => [])
      }),
    close: Effect.sync(() => void (closing = true)),
    // The runs the process holds, whatever is stored: a machine that ends the work of a run still held fails a check.
    running: Effect.sync(() => [...(held?.values() ?? [])].map(({ run }) => run)),
    started: Effect.sync(() => starts.map(({ run }) => run)),
    complete: (run, then) =>
      Effect.sync(() => {
        const start = startOf(run)
        if (start === undefined) return
        step({
          _tag: 'Complete',
          key: start.key,
          incarnation: start.incarnation,
          message: { _tag: 'Done', run, then },
        })
      }),
    die: (run) =>
      Effect.sync(() => {
        const start = startOf(run)
        if (start === undefined) return
        step({ _tag: 'Die', key: start.key, incarnation: start.incarnation, cause: 'the run died' })
      }),
    advance: (millis) =>
      Effect.sync(() => {
        const until = DateTime.addDuration(now, millis)
        // A timer under `t` arms itself again a period after it fires, so the loop ends within the duration. A
        // transaction begins only where a stored timer is due, as the waker reads what is due before it fires.
        for (let fired = 0; fired < 1_000; fired++) {
          if (Machine.nextTimer(holding(), until) === undefined) break
          transact((met) => {
            const due = Machine.nextTimer(met, until)
            if (due === undefined) return []
            now = DateTime.max(now, due.at)
            return [{ _tag: 'Fire', key: due.key, incarnation: due.incarnation }]
          })
        }
        now = DateTime.max(now, until)
      }),
    restart: (version) => Effect.sync(() => restart(version)),
    resume: (version) =>
      Effect.sync(() => {
        if (version !== null) restart(version)
        step({ _tag: 'Resume' })
      }),
    read: Effect.sync(() => deployed.project(stored.state)),
    suspended: Effect.sync(() => stored.suspension !== null),
  }
}

test('a history on the machine keeps the promises of the design', () =>
  fc.assert(
    fc.property(history, (acts) => {
      expect(violations(Effect.runSync(play(acts, onMachine())))).toEqual([])
    }),
    // The report names the promise the shrunk history broke.
    playing(Bun.env['SCHEDULES'] === 'all' ? 50_000 : 10_000),
  ), 60_000)

