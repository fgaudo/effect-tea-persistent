/**
 * The plan of each statement of the storage, on both dialects, with rows enough that a planner tells a scan from an
 * index. A test runs every reading and every write of the storage, records the statements, and reads the plan of each:
 * none walks the rows of a program. It then reads the sources of `src/storage/`, and finds each statement there among
 * those it recorded, so that a statement added is one the test reads the plan of.
 */
import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { SqlClient, Statement } from 'effect/sql'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Machine from './machine.ts'
import { index, noWork, program } from './program.ts'
import { createTables, type Dialect, dialectOf, raise, sealed, tablesMade } from './storage.ts'
import { client, onEach } from './storage.test_databases.ts'
import { writable } from './storage.test_writes.ts'

/** One reading of a table by a statement: the index it goes by, or null for none, and the columns the index is searched by. */
type Access = Readonly<{ table: string; index: string | null; by: ReadonlyArray<string> }>

/**
 * The tables and the indexes that hold few rows however many entities a program has, so that a reading may take them
 * whole: a row for each migration, the row of the launch, the entities suspended, and what the operations under way
 * were given.
 */
const small = new Set([
  'effecttea_migrations',
  'effecttea_launch',
  'effecttea_waiting',
  'effecttea_answers',
  'effecttea_entities_suspended',
  'effecttea_replies_asked',
])

/**
 * The readings of a page by id, which its limit ends: of the entities, for `check` and `reindex`, and of the read
 * model, for a query with no criterion. `src/storage.test.ts` reads the plans of the pages of a query by an index.
 */
const pages = [
  /^SELECT id, CASE WHEN suspended_on .* ORDER BY id LIMIT \S+$/,
  /^SELECT id, state, version FROM effecttea_entities .* ORDER BY id LIMIT \S+( FOR UPDATE)?$/,
  /^SELECT id, projection, .* ORDER BY id ASC LIMIT \S+$/,
]

/**
 * Whether a reading walks the rows of a program: it goes by no index, or by the name alone, or by the name and a range
 * of ids, which leaves out none. The time of a timer or of a reply bounds what a round or a sweep reads, and any other
 * column names an entity. A statement on one entity goes by its id: a range of times would read every entity's rows.
 */
const walks = ({ table, index, by }: Access, page: boolean, one = false) =>
  !small.has(table) && !small.has(index ?? '') && !(page && index !== null)
  && !by.some((term) => /^(?!name\b)\w+ ?=/.test(term) || (!one && /^(due|until)\b/.test(term)))

/** The condition of a statement on one entity. */
const ofOne = /WHERE name = \S+ AND id = /

/** The text of a statement on one line. */
const flat = (text: string) => text.replaceAll(/\s+/g, ' ').trim()

/** The table an index of the runtime is on, by the name of the index, or '' for an index of the database's own. */
const tableOf = (index: string) => /effecttea_(entity_keys|[a-z]+)/.exec(index)?.[0] ?? ''

/** The accesses of a plan of SQLite, each line of it a `SCAN` or a `SEARCH`. A scan of a `WITH` reads what it holds. */
const ofSqlite = (text: string, lines: ReadonlyArray<string>): ReadonlyArray<Access> =>
  lines.flatMap((line) => {
    const [, kind, table, index, by] = /^(SCAN|SEARCH) (\S+)(?: USING (?:COVERING )?INDEX (\S+))?(?: \((.*)\))?/.exec(line) ?? []
    if (kind === undefined || new RegExp(`WITH ${table} AS`).test(text)) return []
    return [{ table: index === undefined ? table! : tableOf(index), index: index ?? null, by: by?.split(' AND ') ?? [] }]
  })

type Node = Readonly<Record<string, unknown>> & Readonly<{ Plans?: ReadonlyArray<Node> }>

/** The accesses of a plan of PostgreSQL, from its tree. The condition of an index names the columns it is searched by. */
const ofPostgres = (node: Node): ReadonlyArray<Access> => {
  const index = node['Index Name'] as string | undefined
  const table = index === undefined ? node['Relation Name'] as string | undefined : tableOf(index)
  const condition = String(node['Index Cond'] ?? '')
  const by = Array.from(condition.matchAll(/\((\w+ (?:=|<=?|>=?|IS)) /g), ([, term]) => term!)
  const reads = index !== undefined || node['Node Type'] === 'Seq Scan'
  return [
    ...(reads && table!.startsWith('effecttea_') ? [{ table: table!, index: index ?? null, by }] : []),
    ...(node.Plans ?? []).flatMap(ofPostgres),
  ]
}

/** The accesses of the plan the database chooses for a statement, which it does not run. */
const accesses = (sql: SqlClient.SqlClient, text: string, bound: ReadonlyArray<unknown>) =>
  dialectOf(sql) === 'sqlite'
    ? Effect.map(sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${text}`, bound), (rows) =>
      ofSqlite(flat(text), rows.map(({ detail }) => detail)))
    : Effect.map(sql.unsafe<{ 'QUERY PLAN': unknown }>(`EXPLAIN (FORMAT JSON) ${text}`, bound), ([row]) => {
      const plan = row!['QUERY PLAN']
      return ofPostgres((typeof plan === 'string' ? JSON.parse(plan) : plan)[0].Plan)
    })

const keyed = program({
  state: Schema.Struct({ rank: Schema.Number }),
  flags: Schema.Null,
  inbound: Schema.Null,
  internal: Schema.Null,
  projection: Schema.Number,
})({
  name: 'P',
  keys: [],
  init: () => ({ rank: 0 }),
  update: () => (state) => state,
  work: () => noWork,
  operations: {},
  project: ({ rank }) => rank,
  indexes: { rank: index.number((rank) => rank) },
})

/** How many entities the program has, each with a timer, a reply and a row of each other table. */
const entities = 3_000
/** The time from which the timers and the replies of the entities are due, one a millisecond. */
const from = 1_000_000

/**
 * Fills the tables by hand. One entity in a thousand is suspended, and one holds an operation in the place of its timer
 * and was given a reply for one, as few are at a time in a program at rest.
 */
const filled = (sql: SqlClient.SqlClient) =>
  Effect.gen(function*() {
    const each = sql.literal(
      dialectOf(sql) === 'pg'
        ? `(SELECT i, 'e' || lpad(i::text, 6, '0') AS id FROM generate_series(1, ${entities}) AS made(i)) AS each`
        : `(WITH RECURSIVE made(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM made WHERE i < ${entities})
            SELECT i, printf('e%06d', i) AS id FROM made) AS each`,
    )
    const rare = (at: number, value: string) => sql.literal(`CASE WHEN i % 1000 = ${at} THEN ${value} END`)
    const usual = sql.literal(`CASE WHEN i % 1000 <> 1 THEN ${from} + i END`)
    yield* sql`INSERT INTO effecttea_entities
      SELECT 'P', id, '{"rank":0}', 1, '{"_tag":"Caller","id":"c"}', 1, ${rare(0, `'{"_tag":"Activation"}'`)}, ${rare(0, `'died'`)}, ${rare(0, 'i')}, 1 FROM ${each}`
    yield* sql`INSERT INTO effecttea_entity_keys SELECT 'P', id, 'k', '', 1, 1,
      '{"_tag":"Timer","at":0,"message":null}', ${rare(1, `'Idempotent'`)}, ${usual} FROM ${each}`
    yield* sql`INSERT INTO effecttea_mailbox SELECT 'P', id, 0, 1, 'null', 'k', '', 1 FROM ${each}`
    yield* sql`INSERT INTO effecttea_projections SELECT 'P', id, '0', '{"rank":{"number":0}}', 1, 1 FROM ${each}`
    yield* sql`INSERT INTO effecttea_outbox SELECT 'P', id, 1, 'Creation', 1, 0, NULL, '0' FROM ${each}`
    yield* sql`INSERT INTO effecttea_replies SELECT 'P', id, 'q', 'Accepted', 1, NULL, ${usual},
      ${rare(1, `'P'`)}, ${rare(1, 'id')}, ${rare(1, `'k'`)}, ${rare(1, `''`)}, ${rare(1, '1')} FROM ${each}`
    yield* sql`INSERT INTO effecttea_answers SELECT 'P', id, 'q', 'Message', 'NotFound', 1, NULL, 'P', id, 'k', '', 1 FROM ${each} WHERE i % 1000 = 1`
    yield* sql`INSERT INTO effecttea_waiting SELECT 'P', id, 'P', 'e000001', 'k', '', 1, 'q' FROM ${each} WHERE i % 1000 = 0`
  })

const key = { name: 'k' }
/** The request `name` of the operation of an entity, which is under way in its first incarnation alone. */
const asked = (name: string, incarnation: number) =>
  ({ _tag: 'Operation', entity: { name: 'P', id: 'e000001' }, key, incarnation, name }) as const

/** A step that writes a row of every table, and deletes from each table a step deletes from. */
const step: Machine.Written = {
  created: false,
  entity: { state: { rank: 1 }, creation: { _tag: 'Caller', id: 'c' } },
  suspension: null,
  keys: [{ key, incarnation: 2, work: {}, delivery: null, due: from }],
  gone: [{ name: 'gone' }],
  incarnations: 2,
  handled: 1,
  queued: [{ message: null, key, incarnation: 2 }],
  replies: [{ request: Machine.requestKey(asked('q', 1)), tag: 'Accepted', reason: null, asked: { ...asked('q', 1).entity, key, incarnation: 1 }, until: null }],
  ended: [{ key, incarnation: 1 }],
  waits: [{ asked: { ...asked('q', 1).entity, key, incarnation: 1 }, name: 'q' }],
  woken: true,
  shown: { projection: 1, indexes: { rank: 1 } },
  published: { kind: 'Inbound', message: null, projection: 1 },
}

/** Calls every reading and every write of the storage, on the tables filled. */
const everyCall = (sql: SqlClient.SqlClient) =>
  Effect.gen(function*() {
    const store = writable(keyed, sql, true)
    yield* createTables([keyed])
    yield* tablesMade
    yield* raise
    yield* store.load('e000002')
    yield* store.reply('e000002', asked('q', 1), 0)
    yield* store.answer('e000001', 'Message', asked('q', 1))
    expect(yield* store.interrupted).toHaveLength(3)
    // The first timer is of an entity that holds an operation, and none is due on the page past it.
    expect(yield* store.due(from + 3)).toEqual({ ready: ['e000002', 'e000003'], next: from + 4 })
    expect(yield* store.suspended).toHaveLength(3)
    yield* store.inspect('e001000')
    yield* store.examine('e000002')
    yield* store.entities('')
    yield* store.query({ limit: 10 })
    yield* store.projected('e000002')
    yield* store.write('new', { ...step, created: true }, 0)
    yield* store.write('e000002', step, 0)
    yield* store.keepAnswer('e000002', 'Message', asked('r', 1), { _tag: 'NotFound' })
    yield* store.reindex('e002990')
    yield* sealed(sql, Infinity)
    // The work of two entities ends unseen by the replies and the answers it was given, which the sweep then finds.
    yield* sql`UPDATE effecttea_entity_keys SET incarnation = 2 WHERE name = 'P' AND id IN ('e001001', 'e002001')`
    expect(yield* store.expire(from + 3)).toBeGreaterThan(4)
  })

type Recorded = Map<string, ReadonlyArray<unknown>>

/** Runs `effect`, and gives each statement it ran, once, with the values it bound. */
const recorded = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    const seen: Recorded = new Map()
    yield* Effect.provideService(effect, Statement.CurrentTransformer, (statement) =>
      Effect.sync(() => {
        const [text, bound] = statement.compile()
        seen.set(text, bound)
        return statement
      }))
    return seen
  })

/** The statements that read or write rows, and not those that make a table or an index. */
const ofRows = /^(SELECT|INSERT|UPDATE|DELETE|WITH)\b/

/**
 * The statements of rows a source writes, each as the pattern of its text: a value or a fragment put into it matches
 * anything. A fragment, as a condition, begins with none of the words of `ofRows`, and is read inside its statement.
 */
const statementsOf = (source: string): ReadonlyArray<string> => {
  const found: Array<string> = []
  for (const { index: at } of source.matchAll(/\bsql(<[^`(]*>)?`/g)) {
    // The text up to the closing quote, with each `${…}` taken out by the depth of its braces.
    let text = ''
    let depth = 0
    for (let i = source.indexOf('`', at) + 1; depth > 0 || source[i] !== '`'; i++) {
      if (depth === 0 && source.startsWith('${', i)) {
        text += '\0'
        depth = 1
        i++
      } else if (depth === 0) text += source[i]
      else if (source[i] === '{') depth++
      else if (source[i] === '}') depth--
    }
    if (ofRows.test(flat(text))) {
      found.push(`^${flat(text).split('\0').map((part) => part.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)
    }
  }
  return found
}

/** The statements of `sources` that no text of `ran` is. */
const unread = (sources: ReadonlyArray<string>, ran: ReadonlyArray<string>) =>
  sources.flatMap(statementsOf).filter((pattern) => !ran.some((text) => new RegExp(pattern).test(flat(text))))

test('no statement of the storage walks the rows of a program, and the plan of each is read', async () => {
  const ran: Array<string> = []
  const read = (dialect: Dialect) =>
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const made = yield* recorded(createTables([keyed]))
      yield* filled(sql)
      // SQLite gathers no statistics by itself, and a server of PostgreSQL does.
      if (dialect === 'pg') yield* sql`ANALYZE`
      const statements = new Map([...made, ...yield* recorded(everyCall(sql))])
      const walked: Array<string> = []
      for (const [text, bound] of statements) {
        if (!ofRows.test(text.trim())) continue
        ran.push(text)
        const page = pages.some((page) => page.test(flat(text)))
        for (const access of yield* accesses(sql, text, bound)) {
          if (walks(access, page, ofOne.test(flat(text)))) walked.push(`${JSON.stringify(access)} of ${flat(text)}`)
        }
      }
      expect(walked).toEqual([])
    }).pipe(Effect.provide(client(dialect)), Effect.orDie)
  await onEach(['sqlite', 'pg'], (dialect) => Effect.runPromise(read(dialect)))
  const folder = join(import.meta.dir, 'storage')
  const sources = readdirSync(folder).map((file) => readFileSync(join(folder, file), 'utf8'))
  expect(sources.flatMap(statementsOf).length).toBeGreaterThan(30)
  expect(unread(sources, ran)).toEqual([])
})

// PostgreSQL chose the plan of a page by id where its statistics said that half of the timers were due. They say so of
// timers fired and armed again since the statistics were gathered.
test('the due timers are read by their time where the statistics of PostgreSQL are old', () =>
  onEach(['pg'], (dialect) =>
    Effect.runPromise(
      Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        yield* createTables([keyed])
        yield* filled(sql)
        yield* sql`ANALYZE`
        yield* sql`UPDATE effecttea_entity_keys SET due = due + 1000000 WHERE due > ${from + 3}`
        const statements = yield* recorded(writable(keyed, sql).due(from + entities / 2))
        const read: Array<Access> = []
        for (const [text, bound] of statements) read.push(...yield* accesses(sql, text, bound))
        const timers = read.filter(({ table }) => table === 'effecttea_entity_keys')
        expect(timers.map(({ index }) => index)).toEqual(['effecttea_entity_keys_due', 'effecttea_entity_keys_due'])
      }).pipe(Effect.provide(client(dialect)), Effect.orDie),
    )))

describe('the check of the plans', () => {
  test('a scan, a search by the name and one by a range of ids walk, and one by an id or by a time does not', () => {
    const read = (line: string) => ofSqlite('', [line]).map((access) => walks(access, false))
    const key = 'sqlite_autoindex_effecttea_entity_keys_1'
    expect(read('SCAN effecttea_entity_keys')).toEqual([true])
    expect(read(`SEARCH timer USING INDEX ${key} (name=?)`)).toEqual([true])
    expect(read(`SEARCH timer USING INDEX ${key} (name=? AND id>?)`)).toEqual([true])
    expect(read(`SEARCH timer USING INDEX ${key} (name=? AND id=?)`)).toEqual([false])
    const timed = 'SEARCH timer USING COVERING INDEX effecttea_entity_keys_due (name=? AND due<?)'
    expect(read(timed)).toEqual([false])
    expect(ofSqlite('', [timed]).map((access) => walks(access, false, true))).toEqual([true])
    const plan = (rest: Node) => ofPostgres({ 'Node Type': 'Limit', Plans: [rest] }).map((access) => walks(access, false))
    const by = (condition: string) =>
      plan({ 'Node Type': 'Index Scan', 'Index Name': 'effecttea_entity_keys_pkey', 'Index Cond': condition })
    expect(plan({ 'Node Type': 'Seq Scan', 'Relation Name': 'effecttea_entities' })).toEqual([true])
    expect(by(`((name = 'P'::text) AND (id > ''::text))`)).toEqual([true])
    expect(by(`((name = 'P'::text) AND (id = timer.id))`)).toEqual([false])
    expect(by(`((name = 'P'::text) AND (due <= 5))`)).toEqual([false])
  })

  test('a statement of a source that did not run is found, and one that ran is not, whatever is put into it', () => {
    const source = 'yield* sql`\n  SELECT id FROM ${sql(table)} WHERE id = ${a.map(() => { return 1 })}\n`; sql`a = ${b}`'
    expect(unread([source], ['SELECT id  FROM "t" WHERE id = ?'])).toEqual([])
    expect(unread([source], ['SELECT id FROM "t"'])).toHaveLength(1)
  })
})
