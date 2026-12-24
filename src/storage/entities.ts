/**
 * The entities of a program as the storage keeps them: the rows of `effecttea_entities`, their keys in
 * `effecttea_entity_keys`, the mailbox and the replies. A step's `write` lies here, since a step writes its entity's
 * row first, and then the read model and the outbox.
 */
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import * as Machine from '../machine.ts'
import { type Address, decode, type Key, reasonOn, type Request, type Types } from '../program.ts'
import type { Storage, Writer } from '../storage.ts'
import type { Held } from './held.ts'
import { rowOf } from './projections.ts'
import { batch, type Guard, keyOfRow, keyRow, Rows, suspendedOn, unguarded } from './rows.ts'

/**
 * A suspended entity, as an operator sees it: what it died on, the cause as it was rendered when the entity
 * suspended, and since when, by the runtime's clock.
 */
export type Suspension = Readonly<{
  id: string
  /** The mailbox's first message, which is an internal one, an operation, or the activation of the stored state. */
  on: Machine.Suspension['on']
  cause: string
  since: DateTime.Utc
}>

/**
 * An operation of another entity whose `send` waits for the entity's resumption: its run, and the name it sent under.
 */
export type Waiting = Readonly<{ entity: Address; key: Key; incarnation: number; name: string }>

/**
 * A suspended entity, as `Handle.suspended` lists it: what the storage holds of the suspension, and the operations
 * stored as waiting for its resumption whose run still holds.
 */
export type Suspended = Suspension & Readonly<{ waiting: ReadonlyArray<Waiting> }>

export type Inspection<T extends Types> = Readonly<{ stored: Machine.Stored<T>; suspension: Suspended | null }>

/**
 * One entity as `check` reads it: what is stored, or the cause of what the program read of a row and died on, a
 * migration or a schema.
 */
export type Examined<T extends Types> =
  | Readonly<{ _tag: 'Read'; stored: Machine.Stored<T> }>
  | Readonly<{ _tag: 'Unread'; cause: string }>

/** What the program read of a row and died on, thrown out of the reading for `examine` to catch. */
class Unread {
  constructor(readonly reason: string) {}
}

/** The entities an unloaded timer is due for, and the next time one is. */
export type Due = Readonly<{
  /** The entities with a stored timer due at or before the time asked: each is activated, and its timer fires. */
  ready: ReadonlyArray<string>
  /** The earliest time a stored timer of another entity is due, by which the process sleeps, or null for none. */
  next: number | null
}>

const sender = ['sender_name', 'sender_id', 'sender_key', 'sender_parameter', 'sender_incarnation']

/**
 * Every table that holds a row for a run of an operation, by the columns that tell its rows apart under one program. A
 * sweep deletes a row whose run has ended from each. The step that ends the run deletes first what it finds by an index
 * on the sender, from the tables marked `atEnd`. A wait has no such index, since the step would search it at the end of
 * every operation, and few entities are ever suspended.
 */
export const keptForRuns = {
  effecttea_replies: { keys: ['id', 'request'], decode: Rows.replyKey, atEnd: true },
  effecttea_answers: { keys: ['id', 'request', 'kind'], decode: Rows.answerKey, atEnd: true },
  effecttea_waiting: { keys: ['id', ...sender, 'request'], decode: Rows.waiting, atEnd: false },
} as const

/**
 * The part of the storage of one program that reads and writes its entities. `outbox` says whether a step writes
 * its row of the outbox.
 */
export const entitiesOf = <T extends Types>(held: Held<T>, outbox: boolean): Readonly<{
  reads: Pick<
    Storage<T>,
    'load' | 'reply' | 'answer' | 'interrupted' | 'due' | 'suspended' | 'inspect' | 'examine' | 'entities'
  >
  writes: Pick<Writer<T>, 'keepAnswer' | 'write' | 'expire'>
}> => {
  const { program, sql, name, version, upsert, rows, read, readWork, snapshot } = held
  const { lockingTheConditionSkipping } = held
  const row = rowOf(held)
  const encodeReason = Schema.encodeSync(reasonOn(program.schemas.rejection))

  /** The condition that the work `asker` names has ended: its key holds no longer the incarnation that asked. */
  const endedWork = (asker: Readonly<Record<'name' | 'id' | 'key' | 'parameter' | 'incarnation', unknown>>) =>
    sql`NOT EXISTS (
      SELECT 1 FROM effecttea_entity_keys AS asking
      WHERE asking.name = ${asker.name} AND asking.id = ${asker.id} AND asking.key = ${asker.key}
        AND asking.parameter = ${asker.parameter} AND asking.incarnation = ${asker.incarnation}
    )`

  /**
   * The entity's rows, read through the migrations, and its cause and the time it suspended, if it is. What the
   * program reads of a row runs inside `guard`.
   */
  const entity = (id: string, guard: Guard = unguarded) =>
    Effect.gen(function*() {
      const entities = yield* rows('effecttea_entities', Rows.entity)(
        sql`SELECT state, version, creation, incarnations, suspended_on, suspended_cause, suspended_at
            FROM effecttea_entities WHERE name = ${name} AND id = ${id}`,
      )
      const row = entities[0]
      if (row === undefined) return null
      const held = yield* rows('effecttea_entity_keys', Rows.key)(
        sql`SELECT key, parameter, incarnation, version, work, delivery FROM effecttea_entity_keys
            WHERE name = ${name} AND id = ${id}`,
      )
      const queued = yield* rows('effecttea_mailbox', Rows.envelope)(
        sql`SELECT version, message, key, parameter, incarnation FROM effecttea_mailbox
            WHERE name = ${name} AND id = ${id} ORDER BY seq`,
      )
      const keys: Record<string, Machine.Run<T>> = {}
      for (const row of held) {
        const key = keyOfRow(row.key, row.parameter)
        keys[Machine.keyText(key)] = {
          key,
          incarnation: row.incarnation,
          work: readWork(row.work, row.version, guard),
          ...(row.delivery === null ? {} : { delivery: row.delivery }),
        }
      }
      const mailbox = queued.map((envelope): Machine.Envelope<T> => ({
        _tag: 'Internal',
        key: keyOfRow(envelope.key, envelope.parameter),
        incarnation: envelope.incarnation,
        message: read('internal', envelope.message, envelope.version, guard),
      }))
      const stored = {
        name,
        id,
        state: read('state', row.state, row.version, guard),
        keys,
        incarnations: row.incarnations,
        mailbox,
        // A request holds nothing of the program's, so no migration reads it.
        creation: decode(Machine.RequestCodec, JSON.parse(row.creation)),
        // The cause is what was rendered when the entity suspended: an operator reads it, nothing acts on it.
        suspension: row.suspended_on === null
          ? null
          : { cause: row.suspended_cause, on: suspendedOn(row.suspended_on) },
      } satisfies Machine.Stored<T>
      return {
        stored,
        held: row.suspended_on === null ? null : { cause: row.suspended_cause, at: row.suspended_at },
      }
    })

  const load = (id: string) => entity(id).pipe(Effect.map((found) => found?.stored ?? null), Effect.orDie)

  // The rows are read from one snapshot, so that a step between two readings is not read in half.
  const inspect = (id: string): Effect.Effect<Inspection<T> | null> =>
    snapshot(Effect.all([entity(id), waitingOf(id)])).pipe(
      Effect.flatMap(([found, waiting]): Effect.Effect<Inspection<T> | null> => {
        if (found === null) return Effect.succeed(null)
        const { stored, held } = found
        if (stored.suspension === null || held === null) return Effect.succeed({ stored, suspension: null })
        const suspension = listedAs(id, stored.suspension.on, held.cause, held.at)
        return Effect.succeed({ stored, suspension: { ...suspension, waiting: waiting.get(id) ?? [] } })
      }),
      Effect.orDie,
    )

  // What the program reads of a row and dies on is told apart from what the runtime throws, a row that is no JSON
  // included, which still fails the call.
  const examine = (id: string): Effect.Effect<Examined<T> | null> =>
    snapshot(entity(id, (read) => {
      try {
        return read()
      } catch (thrown) {
        throw new Unread(Machine.render(thrown))
      }
    })).pipe(
      Effect.map((found): Examined<T> | null => found === null ? null : { _tag: 'Read', stored: found.stored }),
      Effect.catchDefect((defect) =>
        defect instanceof Unread ? Effect.succeed({ _tag: 'Unread', cause: defect.reason } as const) : Effect.die(defect)
      ),
      Effect.orDie,
    )

  /** The reason a stored rejection carries, read through the migrations of the version that stored it. */
  const reasonIn = (held: Readonly<{ reason: string | null; version: number }>) =>
    held.reason === null ? null : read('rejection', held.reason, held.version)

  const entities = (after: string) =>
    rows('effecttea_entities', Rows.listed)(sql`
      SELECT id, CASE WHEN suspended_on IS NULL THEN 0 ELSE 1 END AS suspended FROM effecttea_entities
      WHERE name = ${name} AND id > ${after} ORDER BY id LIMIT ${batch}
    `).pipe(
      Effect.map((page) => page.map(({ id, suspended }) => ({ id, suspended: suspended > 0 }))),
      Effect.orDie,
    )

  // A request is found by its text, as the machine keys it, by the table's primary key. A reply past its time at
  // `at` is not read, whether its row is deleted yet or not.
  const reply = (id: string, asked: Request, at: number) =>
    Effect.gen(function*() {
      const found = yield* rows('effecttea_replies', Rows.reply)(sql`
        SELECT tag, version, reason FROM effecttea_replies
        WHERE name = ${name} AND id = ${id} AND request = ${Machine.requestKey(asked)}
          AND (until IS NULL OR until > ${at})
      `)
      const held = found[0]
      if (held === undefined) return null
      return held.tag === 'Accepted'
        ? { _tag: 'Accepted' } as const
        : { _tag: 'Rejected', reason: reasonIn(held) } as const
    }).pipe(Effect.orDie)

  // Kept under the receiver and the request, by `kind`, so that a creation and a message an operation names alike
  // keep an answer each.
  const answer = (id: string, kind: Machine.Answered, asked: Machine.OperationRequest) =>
    Effect.gen(function*() {
      const found = yield* rows('effecttea_answers', Rows.answer)(sql`
        SELECT tag, version, reason FROM effecttea_answers
        WHERE name = ${name} AND id = ${id} AND request = ${Machine.requestKey(asked)} AND kind = ${kind}
      `)
      const held = found[0]
      if (held === undefined) return null
      return held.tag === 'NotFound'
        ? { _tag: 'NotFound' } as const
        : { _tag: 'Rejected', reason: reasonIn(held) } as const
    }).pipe(Effect.orDie)

  // The answer of work that already ended goes as it is written, as a reply
  // to such work does, since no step of the work's entity is left to delete it.
  const keepAnswer = (
    id: string,
    kind: Machine.Answered,
    asked: Machine.OperationRequest,
    given: Machine.Unstored<T['rejection']>,
  ) =>
    Effect.gen(function*() {
      const asking = keyRow(asked.key)
      const request = Machine.requestKey(asked)
      yield* upsert('effecttea_answers', ['name', 'id', 'request', 'kind'], {
        name,
        id,
        request,
        kind,
        tag: given._tag,
        version,
        reason: given._tag === 'Rejected' && given.reason !== null ? JSON.stringify(encodeReason(given.reason)) : null,
        sender_name: asked.entity.name,
        sender_id: asked.entity.id,
        sender_key: asking.key,
        sender_parameter: asking.parameter,
        sender_incarnation: asked.incarnation,
      })
      yield* sql`
        DELETE FROM effecttea_answers
        WHERE name = ${name} AND id = ${id} AND request = ${request} AND kind = ${kind}
          AND ${endedWork({ ...asked.entity, ...asking, incarnation: asked.incarnation })}
      `
    }).pipe(Effect.orDie)

  const write = (id: string, written: Machine.Written, at: number) =>
    Effect.gen(function*() {
      const { entity, suspension } = written
      const state = entity === null ? null : JSON.stringify(entity.state)
      const on = suspension === null ? null : JSON.stringify(suspension.on)
      const cause = suspension === null ? null : suspension.cause
      if (written.created) {
        if (entity === null) throw new Error(`the entity '${name}' '${id}' is created with no state`)
        yield* sql`INSERT INTO effecttea_entities ${
          sql.insert({
            name,
            id,
            state,
            version,
            creation: JSON.stringify(entity.creation),
            incarnations: written.incarnations,
            suspended_on: on,
            suspended_cause: cause,
            suspended_at: on === null ? null : at,
            steps: 1,
          })
        }`
      } else {
        // The request that created the entity is written with the state, at the version that reads both. The time
        // of the suspension is the first step's that suspended the entity, kept while it stays suspended.
        const changed = entity === null ? sql`` : sql`
          state = ${state}, version = ${version}, creation = ${JSON.stringify(entity.creation)},`
        yield* sql`
          UPDATE effecttea_entities
          SET ${changed} incarnations = ${written.incarnations}, suspended_on = ${on}, suspended_cause = ${cause},
              suspended_at = CASE WHEN CAST(${on} AS TEXT) IS NULL THEN NULL WHEN suspended_at IS NULL THEN ${at} ELSE suspended_at END,
              steps = steps + 1
          WHERE name = ${name} AND id = ${id}
        `
      }
      if (written.shown !== null) yield* row(id, written.shown, written.published !== null)
      for (const held of written.keys) {
        yield* upsert('effecttea_entity_keys', ['name', 'id', 'key', 'parameter'], {
          name,
          id,
          ...keyRow(held.key),
          incarnation: held.incarnation,
          version,
          work: JSON.stringify(held.work),
          delivery: held.delivery,
          due: held.due,
        })
      }
      for (const key of written.gone) {
        const { key: held, parameter } = keyRow(key)
        yield* sql`
          DELETE FROM effecttea_entity_keys WHERE name = ${name} AND id = ${id} AND key = ${held} AND parameter = ${parameter}
        `
      }
      // The mailbox's rows are numbered as they are queued: its first message is the lowest.
      if (written.handled > 0) {
        yield* sql`
          DELETE FROM effecttea_mailbox WHERE name = ${name} AND id = ${id} AND seq IN (
            SELECT seq FROM effecttea_mailbox WHERE name = ${name} AND id = ${id} ORDER BY seq LIMIT ${written.handled}
          )
        `
      }
      if (written.queued.length > 0) {
        const last = yield* rows('effecttea_mailbox', Rows.last)(
          sql`SELECT max(seq) AS seq FROM effecttea_mailbox WHERE name = ${name} AND id = ${id}`,
        )
        const first = (last[0]?.seq ?? -1) + 1
        for (const [at, envelope] of written.queued.entries()) {
          yield* sql`INSERT INTO effecttea_mailbox ${
            sql.insert({
              name,
              id,
              seq: first + at,
              version,
              message: JSON.stringify(envelope.message),
              ...keyRow(envelope.key),
              incarnation: envelope.incarnation,
            })
          }`
        }
      }
      // A reply to another entity is kept while the work that asked holds. The work of this entity that ended takes the
      // replies to its requests with it. A reply stored for work of another entity that already ended goes as it is
      // stored, since only the storage sees the asker's keys: an at-most-once operation that delivered `unknown` while
      // its request waited for the receiver's lock. No machine holds a reply, so none is told. On a pool the asker's
      // step may run at once and miss the row, which `expire` then deletes.
      for (const reply of written.replies) {
        const { asked } = reply
        const asking = asked === null ? null : keyRow(asked.key)
        yield* upsert('effecttea_replies', ['name', 'id', 'request'], {
          name,
          id,
          request: reply.request,
          tag: reply.tag,
          version,
          reason: reply.reason === null ? null : JSON.stringify(reply.reason),
          until: reply.until,
          sender_name: asked?.name ?? null,
          sender_id: asked?.id ?? null,
          sender_key: asking?.key ?? null,
          sender_parameter: asking?.parameter ?? null,
          sender_incarnation: asked?.incarnation ?? null,
        })
        if (asked === null || asking === null) continue
        yield* sql`
          DELETE FROM effecttea_replies
          WHERE name = ${name} AND id = ${id} AND request = ${reply.request}
            AND ${endedWork({ ...asked, ...asking })}
        `
      }
      for (const { key, incarnation } of written.ended) {
        const ended = keyRow(key)
        for (const [table, { atEnd }] of Object.entries(keptForRuns)) {
          if (!atEnd) continue
          yield* sql`
            DELETE FROM ${sql(table)}
            WHERE sender_name = ${name} AND sender_id = ${id} AND sender_key = ${ended.key}
              AND sender_parameter = ${ended.parameter} AND sender_incarnation = ${incarnation}
          `
        }
      }
      // The step that takes the entity out of its suspension takes its waits with it, before the step's own are
      // written.
      if (written.woken) yield* sql`DELETE FROM effecttea_waiting WHERE name = ${name} AND id = ${id}`
      for (const { asked, name: request } of written.waits) {
        const sending = keyRow(asked.key)
        yield* sql`
          INSERT INTO effecttea_waiting ${
          sql.insert({
            name,
            id,
            sender_name: asked.name,
            sender_id: asked.id,
            sender_key: sending.key,
            sender_parameter: sending.parameter,
            sender_incarnation: asked.incarnation,
            request,
          })
        }
          ON CONFLICT (name, id, sender_name, sender_id, sender_key, sender_parameter, sender_incarnation, request)
          DO NOTHING
        `
      }
      // The row of the outbox takes its `step` from the entity's row, which the step wrote first.
      if (outbox && written.published !== null) {
        const { kind, message } = written.published
        yield* sql`
          INSERT INTO effecttea_outbox (name, id, step, kind, version, written_at, message, projection)
          SELECT name, id, steps, ${kind}, version, ${at}, ${message === null ? null : JSON.stringify(message)},
            ${JSON.stringify(written.published.projection)}
          FROM effecttea_entities WHERE name = ${name} AND id = ${id}
        `
      }
    }).pipe(Effect.orDie)

  // A batch is read in the order of the times, by the index of each table by program and time. It locks the rows it
  // selects and skips those a step holds, so that a reply a step wrote again with a new time is read again on the row
  // committed.
  const expire = (at: number) =>
    Effect.gen(function*() {
      const replies = yield* rows('effecttea_replies', Rows.id)(sql`
        DELETE FROM effecttea_replies
        WHERE name = ${name} AND (id, request) IN (
          SELECT id, request FROM effecttea_replies
          WHERE name = ${name} AND until IS NOT NULL AND until <= ${at}
          ORDER BY until LIMIT ${batch} ${lockingTheConditionSkipping}
        )
        RETURNING id
      `)
      const swept = yield* Effect.forEach(Object.keys(keptForRuns) as Array<keyof typeof keptForRuns>, ended)
      return swept.reduce((sum, count) => sum + count, replies.length)
    }).pipe(Effect.orDie)

  const kept = (column: string) => sql.literal(`kept.sender_${column}`)
  const keptEnded = endedWork({
    name: kept('name'),
    id: kept('id'),
    key: kept('key'),
    parameter: kept('parameter'),
    incarnation: kept('incarnation'),
  })

  // The rows of `table` kept for work that has ended, which the asker's step did not delete. That step deletes no wait.
  // On a pool it runs at once with the receiver's step, and each reads the other's row only once committed. A work that
  // ended never holds again, so a key absent from what is committed stays absent. The first statement locks a batch and
  // skips the rows a step holds. The second deletes them on the condition read again from its own snapshot, taken once
  // the rows are locked, so that a row whose sender was written again after the first snapshot is read as committed.
  const ended = (table: keyof typeof keptForRuns) =>
    Effect.gen(function*() {
      const { keys, decode } = keptForRuns[table]
      const locked = yield* rows(table, decode)(sql`
        SELECT ${sql.literal(keys.join(', '))} FROM ${sql(table)} AS kept
        WHERE name = ${name} AND sender_name IS NOT NULL AND ${keptEnded}
        ORDER BY ${sql.literal(keys.join(', '))} LIMIT ${batch} ${lockingTheConditionSkipping}
      `)
      if (locked.length === 0) return 0
      const these = sql.or(locked.map((row) =>
        sql.and(keys.map((key) => sql`${sql(key)} = ${(row as Record<string, string | number>)[key]!}`))
      ))
      const removed = yield* sql`
        DELETE FROM ${sql(table)} AS kept WHERE name = ${name} AND (${these}) AND ${keptEnded} RETURNING 1 AS gone
      `
      return removed.length
    })

  /** The condition that the entity of a row of `keys` is not suspended: nothing of one is handled, and no timer fires. */
  const awake = (keys: string) =>
    sql`NOT EXISTS (
      SELECT 1 FROM effecttea_entities AS held
      WHERE held.name = ${name} AND held.id = ${sql.literal(keys)}.id AND held.suspended_on IS NOT NULL
    )`

  // A key holding an operation has no `due`: the time of a timer is what that column is for. The mailbox is not
  // read, since each transaction handles it to its end, and only a suspended entity holds a message.
  const interrupted = rows('effecttea_entity_keys', Rows.id)(sql`
    SELECT DISTINCT id FROM effecttea_entity_keys AS work
    WHERE name = ${name} AND due IS NULL AND ${awake('work')} ORDER BY id
  `).pipe(Effect.map((found) => found.map(({ id }) => id)), Effect.orDie)

  // The timers due are read first, in the order of their index. Read by id with a limit, SQLite walks every timer
  // of the program, and so does PostgreSQL where its statistics are old. The next time is no `min`, which PostgreSQL
  // reads from every timer beside `NOT EXISTS`.
  const due = (now: number, after: string = '') =>
    Effect.gen(function*() {
      const ready = (yield* rows('effecttea_entity_keys', Rows.id)(sql`
        WITH timer AS MATERIALIZED (
          SELECT id FROM effecttea_entity_keys WHERE name = ${name} AND due <= ${now} AND id > ${after} ORDER BY due
        )
        SELECT DISTINCT id FROM timer WHERE ${awake('timer')} ORDER BY id LIMIT ${batch}
      `)).map(({ id }) => id)
      const [earliest] = ready.length === batch ? [] : yield* rows('effecttea_entity_keys', Rows.earliest)(sql`
        SELECT due FROM effecttea_entity_keys AS timer
        WHERE name = ${name} AND due > ${now} AND ${awake('timer')}
        ORDER BY due LIMIT 1
      `)
      return { ready, next: earliest?.due ?? null } satisfies Due
    }).pipe(Effect.orDie)

  const listedAs = (id: string, on: Machine.Suspension['on'], cause: string, at: number): Suspension => ({
    id,
    on,
    cause,
    since: DateTime.makeUnsafe(at),
  })

  // A wait is listed while the run that sent holds: a row whose run ended or was restarted under another
  // incarnation is left out, and goes at the next sweep, or when the entity is taken out of its suspension.
  const waitingOf = (id: string | null) =>
    Effect.map(
      rows('effecttea_waiting', Rows.waiting)(sql`
        SELECT w.id, w.sender_name, w.sender_id, w.sender_key, w.sender_parameter, w.sender_incarnation, w.request
        FROM effecttea_waiting AS w JOIN effecttea_entity_keys AS k
          ON k.name = w.sender_name AND k.id = w.sender_id AND k.key = w.sender_key
            AND k.parameter = w.sender_parameter AND k.incarnation = w.sender_incarnation
        WHERE ${sql.and([sql`w.name = ${name}`, ...(id === null ? [] : [sql`w.id = ${id}`])])}
        ORDER BY w.id, w.sender_name, w.sender_id, w.sender_key, w.sender_parameter, w.sender_incarnation, w.request
      `),
      (held) => {
        const waiting = new Map<string, Array<Waiting>>()
        for (const row of held) {
          const listed = waiting.get(row.id) ?? []
          listed.push({
            entity: { name: row.sender_name, id: row.sender_id },
            key: keyOfRow(row.sender_key, row.sender_parameter),
            incarnation: row.sender_incarnation,
            name: row.request,
          })
          waiting.set(row.id, listed)
        }
        return waiting
      },
    )

  const suspensions = snapshot(Effect.gen(function*() {
    const waiting = yield* waitingOf(null)
    const held = yield* rows('effecttea_entities', Rows.suspended)(sql`
      SELECT id, suspended_on, suspended_cause, suspended_at
      FROM effecttea_entities WHERE name = ${name} AND suspended_on IS NOT NULL ORDER BY suspended_at, id
    `)
    return held.map((row): Suspended => ({
      ...listedAs(row.id, suspendedOn(row.suspended_on), row.suspended_cause, row.suspended_at),
      waiting: waiting.get(row.id) ?? [],
    }))
  })).pipe(Effect.orDie)

  return {
    reads: { load, reply, answer, interrupted, due, suspended: suspensions, inspect, examine, entities },
    writes: { keepAnswer, write, expire },
  }
}
