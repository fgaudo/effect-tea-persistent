/**
 * The check of a program against the stored entities, before its deploy: what it finds, against what a deploy of the
 * same program then does, and what it refuses.
 */
import { SqliteClient } from '@effect/sql-sqlite-bun'
import { describe, expect, test } from 'bun:test'
import * as Cause from 'effect/Cause'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Context from 'effect/Context'
import * as Layer from 'effect/Layer'
import * as Scope from 'effect/Scope'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SqlClient, Statement } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { check } from './check.ts'
import { defect, index, operation, type Program } from './program.ts'
import { storage } from './storage.ts'
import * as Schema from 'effect/Schema'
import { acts, all, database, hands, onBoth, process, program, ran, State, type T, tester } from './check.test_toy.ts'

/** The cause a check dies with, as its message. */
const diesWith = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) => {
    const cause = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
    return cause instanceof Error ? cause.message : null
  })

/** Three toys whose operations ran, each left with its timer under way; 't-2' applied a message. */
const settled = Effect.gen(function*() {
  const at = yield* DateTime.now
  yield* process({}, (runtime) =>
    Effect.gen(function*() {
      const { layer } = yield* hands()
      const toy = yield* Effect.provide(runtime.deploy(program, { keep: 'forever' }), layer)
      for (const id of ['t-1', 't-2', 't-3']) {
        yield* toy.create(id, { flags: { at }, requestId: `c-${id}`, sender: tester })
      }
      yield* toy.send('t-2', { _tag: 'Want', key: 't', on: true, nonce: 'n' }, {
        requestId: 'w',
        sender: tester,
      })
      yield* runtime.settled
    }))
})

/** A new version that dies on the state of an entity that applied a message. */
const dying: Program<T> = {
  ...program,
  project: (state) => state.applied.length > 0 ? defect('project dies on a message applied') : program.project(state),
}

describe('the check of a program', () => {
  test('finds the entities whose activation the new program suspends, as a deploy then suspends them', () =>
    onBoth(Effect.gen(function*() {
      yield* settled
      const sql = yield* SqlClient.SqlClient
      const before = yield* sql`SELECT name, id, state, version, suspended_on FROM effecttea_entities ORDER BY id`
      // The old version holds the database while the new one is checked: the check launches nothing, and holds
      // nothing.
      const checked = yield* process({}, () => check(dying, { limit: all }))
      expect(checked).toEqual({
        active: {
          checked: 3,
          failing: 1,
          failed: [{
            id: 't-2',
            on: 'Activation',
            cause: expect.stringContaining('project dies on a message applied'),
          }],
        },
        suspended: { checked: 0, failing: 0, failed: [] },
      })
      // Nothing was written.
      expect(yield* sql`SELECT name, id, state, version, suspended_on FROM effecttea_entities ORDER BY id`)
        .toEqual(before)
      // A deploy of the program checked suspends the entity the check named, on its activation, with that cause.
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands()
          const toy = yield* Effect.provide(runtime.deploy(dying, { keep: 'forever' }), layer)
          for (const id of ['t-1', 't-2', 't-3']) yield* toy.read(id)
          yield* TestClock.adjust('60 millis')
          yield* runtime.settled
          const suspended = yield* toy.suspended
          expect(suspended.map(({ id, on, cause }) => ({ id, on, cause }))).toEqual([{
            id: 't-2',
            on: { _tag: 'Activation' },
            cause: checked.active.failed[0]!.cause,
          }])
        }))
    })), 60_000)

  test('compares the operations under way with the new work, and calls the unknown of an at-most-once one', () =>
    database(Effect.gen(function*() {
      const at = yield* DateTime.now
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          // The hands never come back, so every operation stays under way.
          const { layer } = yield* hands({ holds: true })
          const toy = yield* Effect.provide(runtime.deploy(program, { keep: 'forever' }), layer)
          yield* ran(toy.create('t-1', { flags: { at }, requestId: 'c', sender: tester }))
        }))
      const dropped: Program<T> = {
        ...program,
        work: (state) => Object.fromEntries(Object.entries(program.work(state)).filter(([key]) => key !== 'c')),
      }
      expect((yield* check(dropped, { limit: all })).active.failed).toEqual([{
        id: 't-1',
        on: 'Activation',
        cause: expect.stringContaining("the program dropped the operation under 'c' before its completion"),
      }])
      const unknowing: Program<T> = {
        ...program,
        operations: {
          ...program.operations,
          B: { ...program.operations.B, unknown: () => defect('unknown dies') } as typeof program.operations.B,
        },
      }
      expect((yield* check(unknowing, { limit: all })).active.failed).toEqual([{
        id: 't-1',
        on: 'Activation',
        cause: expect.stringContaining('unknown dies'),
      }])
      expect(yield* check(program, { limit: all })).toEqual({
        active: { checked: 1, failing: 0, failed: [] },
        suspended: { checked: 0, failing: 0, failed: [] },
      })
    })))

  test('passes a program that dies on the unknown of an at-most-once operation, since it handles no message', () =>
    database(Effect.gen(function*() {
      const at = yield* DateTime.now
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands({ holds: true })
          const toy = yield* Effect.provide(runtime.deploy(program, { keep: 'forever' }), layer)
          yield* ran(toy.create('t-1', { flags: { at }, requestId: 'c', sender: tester }))
        }))
      const deaf: Program<T> = {
        ...program,
        update: (message, meta) => message._tag === 'Unknown' ? defect('nobody handles Unknown') : program.update(message, meta),
      }
      expect((yield* check(deaf, { limit: all })).active).toEqual({ checked: 1, failing: 0, failed: [] })
      // The deploy then handles that message, and the entity suspends on it.
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands({ holds: true })
          const toy = yield* ran(Effect.provide(runtime.deploy(deaf, { keep: 'forever' }), layer))
          expect(yield* toy.suspended).toMatchObject([{ id: 't-1', on: { _tag: 'Message' } }])
        }))
    })))

  test('gives as Activation an operation under way that the new program changes, or delivers otherwise', () =>
    database(Effect.gen(function*() {
      const at = yield* DateTime.now
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands({ holds: true })
          const toy = yield* Effect.provide(runtime.deploy(program, { keep: 'forever' }), layer)
          yield* ran(toy.create('t-1', { flags: { at }, requestId: 'c', sender: tester }))
        }))
      const changed: Program<T> = {
        ...program,
        work: (state) => ({ ...program.work(state), c: { _tag: 'C', key: 'a' } }),
      }
      expect((yield* check(changed, { limit: all })).active.failed).toEqual([{
        id: 't-1',
        on: 'Activation',
        cause: expect.stringContaining("the program changed the operation under 'c' before its completion"),
      }])
      const otherwise: Program<T> = {
        ...program,
        operations: {
          ...program.operations,
          C: operation.atMostOnce(({ key }) => acts(key, null), ({ key }) => ({ _tag: 'Unknown', key })),
        },
      }
      expect((yield* check(otherwise, { limit: all })).active.failed).toEqual([{
        id: 't-1',
        on: 'Activation',
        cause: expect.stringContaining("the program changed how the operation under 'c' is delivered before its completion"),
      }])
    })))

  test('passes a droppable operation under way that the new program changes or drops', () =>
    database(Effect.gen(function*() {
      const at = yield* DateTime.now
      const droppable: Program<T> = {
        ...program,
        operations: { ...program.operations, C: operation.droppable(({ key }) => acts(key, null)) },
      }
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands({ holds: true })
          const toy = yield* Effect.provide(runtime.deploy(droppable, { keep: 'forever' }), layer)
          yield* ran(toy.create('t-1', { flags: { at }, requestId: 'c', sender: tester }))
          expect((yield* toy.inspect('t-1'))?.work.map(({ key }) => key.name)).toContain('c')
        }))
      const changed: Program<T> = {
        ...droppable,
        work: (state) => ({ ...program.work(state), c: { _tag: 'C', key: 'a' } }),
      }
      const dropped: Program<T> = { ...droppable, work: (state) => ({ ...program.work(state), c: undefined }) }
      for (const next of [changed, dropped]) {
        expect((yield* check(next, { limit: all })).active).toEqual({ checked: 1, failing: 0, failed: [] })
      }
    })))

  test('gives as Activation an index that dies on the stored state', () =>
    database(Effect.gen(function*() {
      yield* settled
      const indexing: Program<T> = { ...program, indexes: { wanted: index.number(() => defect('index dies')) } }
      const { active } = yield* check(indexing, { limit: all })
      expect(active.failing).toBe(3)
      expect(active.failed[0]).toEqual({ id: 't-1', on: 'Activation', cause: expect.stringContaining('index dies') })
    })))

  test('gives as Load a row the new schema of the state refuses', () =>
    database(Effect.gen(function*() {
      yield* settled
      // The new schema refuses every nonce, and only 't-2' applied a message.
      const refusing = Schema.Struct({ ...State.fields, applied: Schema.Array(Schema.Never) })
      const strict: Program<T> = {
        ...program,
        schemas: { ...program.schemas, state: refusing as unknown as typeof program.schemas.state },
      }
      const { active } = yield* check(strict, { limit: all })
      expect(active.checked).toBe(3)
      expect(active.failed).toEqual([{ id: 't-2', on: 'Load', cause: expect.stringContaining('applied') }])
    })))

  test('gives the suspended entities it cannot read apart, by id, and at most the limit of them', () =>
    database(Effect.gen(function*() {
      const at = yield* DateTime.now
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands({ dies: 'a' })
          const toy = yield* Effect.provide(runtime.deploy(program, { keep: 'forever' }), layer)
          for (const id of ['t-3', 't-1', 't-2']) {
            yield* toy.create(id, { flags: { at }, requestId: 'c', sender: tester })
          }
          yield* runtime.settled
          expect(yield* toy.suspended).toHaveLength(3)
        }))
      const unread: Program<T> = { ...program, migrations: [{ state: () => defect('migration dies') }] }
      const cause = expect.stringContaining('migration dies')
      expect(yield* check(unread, { limit: 2 })).toEqual({
        active: { checked: 0, failing: 0, failed: [] },
        suspended: {
          checked: 3,
          failing: 3,
          failed: [{ id: 't-1', on: 'Load', cause }, { id: 't-2', on: 'Load', cause }],
        },
      })
    })))

  test('reads no stored projection, so it passes a migration of projection that dies', () =>
    database(Effect.gen(function*() {
      yield* settled
      const unread: Program<T> = { ...program, migrations: [{ projection: () => defect('migration dies') }] }
      expect((yield* check(unread, { limit: all })).active).toEqual({ checked: 3, failing: 0, failed: [] })
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands()
          const toy = yield* Effect.provide(runtime.deploy(unread, { keep: 'forever' }), layer)
          expect(yield* diesWith(toy.read('t-1'))).toBe('migration dies')
        }))
    })))

  test('gives as Load a row that a migration reads as what JSON does not hold', () =>
    database(Effect.gen(function*() {
      yield* settled
      const lost: Program<T> = { ...program, migrations: [{ state: (json) => ({ ...(json as object), lost: NaN }) }] }
      const { active } = yield* check(lost, { limit: 1 })
      const cause = expect.stringContaining("the migration of 'state' gives what JSON does not hold")
      expect(active).toEqual({ checked: 3, failing: 3, failed: [{ id: 't-1', on: 'Load', cause }] })
    })))

  test('tells a row the migrations do not read from an activation that suspends', () =>
    database(Effect.gen(function*() {
      const at = yield* DateTime.now
      const next: Program<T> = { ...program, migrations: [{}] }
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands()
          const toy = yield* Effect.provide(runtime.deploy(next, { keep: 'forever' }), layer)
          yield* toy.create('t-1', { flags: { at }, requestId: 'c', sender: tester })
          yield* runtime.settled
        }))
      // A rollback to version 1 reads no row version 2 wrote.
      expect((yield* check(program, { limit: all })).active.failed).toEqual([{
        id: 't-1',
        on: 'Load',
        cause: "Error: 'Toy' is version 1, and has no reading of version 2",
      }])
      // A migration that dies is the program's too.
      const migrating: Program<T> = { ...next, migrations: [{}, { state: () => defect('migration dies') }] }
      expect((yield* check(migrating, { limit: all })).active.failed).toEqual([{
        id: 't-1',
        on: 'Load',
        cause: expect.stringContaining('migration dies'),
      }])
    })))

  test('checks a suspended entity as a resume would activate it', () =>
    database(Effect.gen(function*() {
      const at = yield* DateTime.now
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          // The runner of 'a' dies, which suspends the entity on that operation.
          const { layer } = yield* hands({ dies: 'a' })
          const toy = yield* Effect.provide(runtime.deploy(program, { keep: 'forever' }), layer)
          yield* toy.create('t-1', { flags: { at }, requestId: 'c', sender: tester })
          yield* runtime.settled
          expect((yield* toy.suspended).map(({ id, on }) => ({ id, on })))
            .toEqual([{ id: 't-1', on: { _tag: 'Operation', key: { name: 'a' }, incarnation: expect.any(Number) } }])
        }))
      // The program deployed gets past the activation: the operation it died in is not run by the check.
      expect(yield* check(program, { limit: all })).toEqual({
        active: { checked: 0, failing: 0, failed: [] },
        suspended: { checked: 1, failing: 0, failed: [] },
      })
      const workless: Program<T> = { ...program, work: () => defect('work died') }
      const checked = yield* check(workless, { limit: all })
      expect(checked.suspended.failed).toEqual([{ id: 't-1', on: 'Activation', cause: expect.stringContaining('work died') }])
      // A resume by that program leaves the entity suspended, with the cause the check gave.
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands()
          const toy = yield* Effect.provide(runtime.deploy(workless, { keep: 'forever' }), layer)
          expect(yield* toy.resume('t-1')).toEqual({ _tag: 'StillSuspended', cause: checked.suspended.failed[0]!.cause })
        }))
    })))

  test('passes a suspended entity with a fix that dies on the message it died on, since it handles no message', () =>
    database(Effect.gen(function*() {
      const at = yield* DateTime.now
      // The completion of 'a' is a defect, which suspends the entity on that message.
      const dying: Program<T> = {
        ...program,
        update: (message, origin) =>
          message._tag === 'Done' && message.key === 'a'
            ? () => defect('dies on the completion of a')
            : program.update(message, origin),
      }
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands()
          const toy = yield* Effect.provide(runtime.deploy(dying, { keep: 'forever' }), layer)
          yield* toy.create('t-1', { flags: { at }, requestId: 'c', sender: tester })
          yield* runtime.settled
          expect((yield* toy.suspended).map(({ id, on }) => ({ id, on }))).toEqual([{ id: 't-1', on: { _tag: 'Message' } }])
        }))
      expect(yield* check(dying, { limit: all })).toEqual({
        active: { checked: 0, failing: 0, failed: [] },
        suspended: { checked: 1, failing: 0, failed: [] },
      })
      // A resume by that program gets past the activation, and then dies on the message again.
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands()
          const toy = yield* Effect.provide(runtime.deploy(dying, { keep: 'forever' }), layer)
          expect(yield* toy.resume('t-1')).toEqual({ _tag: 'Resumed' })
          yield* runtime.settled
          expect((yield* toy.suspended).map(({ id, on, cause }) => ({ id, on, cause }))).toEqual([{
            id: 't-1',
            on: { _tag: 'Message' },
            cause: expect.stringContaining('dies on the completion of a'),
          }])
        }))
    })))

  test('reads past a page of ids, and gives the failures by id, and no entity of another program', () =>
    database(Effect.gen(function*() {
      const at = yield* DateTime.now
      // More entities than a page holds, created against the order of their ids.
      const ids = Array.from({ length: 300 }, (_, n) => `e-${String(n).padStart(3, '0')}`)
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          const { layer } = yield* hands()
          const toy = yield* Effect.provide(runtime.deploy(program, { keep: 'forever' }), layer)
          const other = yield* Effect.provide(runtime.deploy({ ...program, name: 'Other' }, { keep: 'forever' }), layer)
          for (const id of [...ids].reverse()) yield* toy.create(id, { flags: { at }, requestId: `c-${id}`, sender: tester })
          yield* other.create('e-500', { flags: { at }, requestId: 'c', sender: tester })
          yield* runtime.settled
        }))
      const failing: Program<T> = { ...program, project: () => defect('project dies') }
      const { active } = yield* check(failing, { limit: all })
      expect(active.checked).toBe(300)
      expect(active.failing).toBe(300)
      expect(active.failed.map(({ id }) => id)).toEqual(ids)
    })), 60_000)

  test('writes no row of any table, and runs no runner', () =>
    database(Effect.gen(function*() {
      const at = yield* DateTime.now
      yield* settled
      yield* process({}, (runtime) =>
        Effect.gen(function*() {
          // An operation under way, which an activation would run again.
          const { layer } = yield* hands({ holds: true })
          const toy = yield* Effect.provide(runtime.deploy(program, { keep: 'forever' }), layer)
          yield* ran(toy.create('t-4', { flags: { at }, requestId: 'c', sender: tester }))
        }))
      const sql = yield* SqlClient.SqlClient
      const tables = [
        'effecttea_entities',
        'effecttea_entity_keys',
        'effecttea_mailbox',
        'effecttea_projections',
        'effecttea_outbox',
        'effecttea_replies',
        'effecttea_answers',
        'effecttea_waiting',
        'effecttea_migrations',
        'effecttea_launch',
      ]
      const rows = Effect.forEach(tables, (table) =>
        Effect.map(sql.unsafe(`SELECT * FROM ${table}`), (found) => found.map((row) => JSON.stringify(row)).sort()))
      const before = yield* rows
      expect(before.flat().length).toBeGreaterThan(0)
      const { acted, layer } = yield* hands()
      const failing: Program<T> = { ...program, project: () => defect('project dies') }
      for (const checked of [program, failing]) yield* Effect.provide(check(checked, { limit: all }), layer)
      expect(acted).toEqual([])
      expect(yield* rows).toEqual(before)
    })))

  test('gives at most the limit of failures, and counts them all', () =>
    database(Effect.gen(function*() {
      yield* settled
      const failing: Program<T> = { ...program, project: () => defect('project dies') }
      const { active } = yield* check(failing, { limit: 2 })
      expect(active.checked).toBe(3)
      expect(active.failing).toBe(3)
      expect(active.failed.map(({ id }) => id)).toEqual(['t-1', 't-2'])
      expect((yield* check(failing, { limit: 0 })).active).toEqual({ checked: 3, failing: 3, failed: [] })
      expect(yield* diesWith(check(failing, { limit: -1 })))
        .toBe('the check is given a limit of -1, which is no non-negative integer under 2^53')
            for (const limit of [1.5, Number.NaN, 2 ** 53]) {
        expect(yield* diesWith(check(failing, { limit }))).toContain(`the check is given a limit of ${limit},`)
      }
      expect((yield* check(failing, { limit: Number.MAX_SAFE_INTEGER })).active.failing).toBe(3)
    })))

  test('dies on what the runtime throws: a row that is no JSON, and tables another release made', () =>
    database(Effect.gen(function*() {
      yield* settled
      const sql = yield* SqlClient.SqlClient
      yield* sql`INSERT INTO effecttea_migrations (migration_id, name) VALUES (2, 'later')`
      expect(yield* diesWith(check(program, { limit: all })))
        .toContain('a newer release of the library migrated the tables, by 0002_later')
      yield* sql`DELETE FROM effecttea_migrations WHERE migration_id = 2`
      yield* sql`UPDATE effecttea_entities SET state = '{' WHERE id = 't-2'`
      const exit = yield* Effect.exit(check(program, { limit: all }))
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause) instanceof SyntaxError).toBe(true)
      // The storage reads the other entities as it did.
      expect((yield* storage(program, sql).load('t-1'))?.state.want).toEqual(['t'])
    })))

  // A check reads the tables a launch would read, so it dies where the launch dies.
  test('dies on PostgreSQL where a schema further on the search_path holds the tables', () =>
    database(
      Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        yield* sql.withTransaction(Effect.gen(function*() {
          yield* sql`CREATE SCHEMA runtime`
          yield* sql`SET LOCAL search_path TO runtime, public`
          expect(yield* diesWith(check(program, { limit: all }))).toContain(
            "the tables are in the schema 'public', and the search_path names 'runtime' before it",
          )
        }))
      }),
      ['pg'],
    ))

  test('refuses a program that cannot run as written for the reason a deploy gives, before it reads a row', () =>
    database(Effect.gen(function*() {
      const unnamed = { ...program, name: '' } as Program<T>
      const unindexed = { ...program, indexes: { 'not a word': index.string(() => null) } } as unknown as Program<T>
      for (const [broken, reason] of [[unnamed, 'has an empty name'], [unindexed, "has an index 'not a word'"]] as const) {
        const refusal = yield* process({}, (runtime) =>
          Effect.flatMap(hands(), ({ layer }) => diesWith(Effect.provide(runtime.deploy(broken, { keep: 'forever' }), layer))))
        expect(refusal).toContain(reason)
        expect(yield* diesWith(check(broken, { limit: all }))).toBe(refusal)
      }
    })))

  // The check runs in the new version's process, on a client of its own, while the old version's runtime holds the
  // database. On SQLite the runtime holds a file of its own beside the database, and leaves the
  // database to any reader. The check's client is opened `readonly`, with no busy wait, so that it
  // waits for no step of the old version, and a reading it cannot take fails at once.
  test('a check from a client of its own waits for no step of the old version, holds none up, and stops no runtime', () => {
    const directory = mkdtempSync(join(tmpdir(), 'effect-tea-persistent-'))
    const filename = join(directory, 'store.db')
    const client = (scope: Scope.Scope, readonly = false) =>
      Effect.map(
        Scope.provide(Layer.build(Layer.orDie(SqliteClient.layer({ filename, busyTimeout: 0, readonly }))), scope),
        (context) => Context.get(context, SqlClient.SqlClient),
      )
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const outer = yield* Effect.scope
      const old = yield* client(outer)
      const at = yield* DateTime.now
      yield* Effect.provideService(
        process({}, (runtime) =>
          Effect.gen(function*() {
            const { layer } = yield* hands()
            const toy = yield* Effect.provide(runtime.deploy(program, { keep: 'forever' }), layer)
            yield* toy.create('t-1', { flags: { at }, requestId: 'c-t-1', sender: tester })
            // The new version's process opens its own client, and checks its program before it deploys it.
            const exit = yield* Effect.exit(Effect.flatMap(
              client(outer, true),
              (other) => Effect.provideService(check(program, { limit: all }), SqlClient.SqlClient, other),
            ))
            expect(Exit.isSuccess(exit) ? exit.value.active.checked : Cause.pretty(exit.cause)).toBe(1)
            const want = (nonce: string) =>
              toy.send('t-1', { _tag: 'Want', key: 't', on: true, nonce }, { requestId: nonce, sender: tester })
            const applied = Effect.map(toy.inspect('t-1'), (found) => found?.state.applied)
            let sent = 0
            const wanted = Effect.suspend(() => want(`n${++sent}`))
            for (const readonly of [true, false]) {
              const checking = Effect.flatMap(
                client(outer, readonly),
                (other) => Effect.provideService(check(program, { limit: all }), SqlClient.SqlClient, other),
              )
              // The old version holds the writer, with a step of the entity not committed yet.
              const within = yield* runtime.transaction(Effect.andThen(wanted, checking))
              expect(within.active).toEqual({ checked: 1, failing: 0, failed: [] })
              expect(yield* applied).toHaveLength(sent)
              // The old version steps the entity before each statement of the check, with no wait allowed.
              const before = sent
              const stepping: Statement.Transformer = (statement) =>
                Effect.as(Effect.promise(() => Effect.runPromise(wanted)), statement)
              const beside = yield* Effect.provideService(checking, Statement.CurrentTransformer, stepping)
              expect(beside.active).toEqual({ checked: 1, failing: 0, failed: [] })
              expect(sent).toBeGreaterThan(before + 1)
              expect(yield* applied).toHaveLength(sent)
            }
          })),
        SqlClient.SqlClient,
        old,
      )
    })).pipe(Effect.provide(TestClock.layer()))).finally(() => rmSync(directory, { recursive: true, force: true }))
  })
})
