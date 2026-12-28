/**
 * What a release keeps of what the releases before it stored, by the files of `stored/`: what the present code stores,
 * what its migrations make of an older file, and what a user finds who opens one. `runtime.test_stored.ts` says how a file
 * is written.
 */
import { describe, expect, test } from 'bun:test'
import * as DateTime from 'effect/DateTime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import * as SchemaAST from 'effect/SchemaAST'
import { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import * as Machine from './machine.ts'
import { launch } from './runtime.ts'
import { later } from './runtime.test_release.ts'
import { type Act, databaseId, due, ends, large, line, odd, plain, type Worker, worker, World } from './runtime.test_scenario.ts'
import { onTestClock, quiet } from './runtime.test_shared.ts'
import { amiss, fileOf, last, releases, restored, type Row, type Rows, rowsOf, shapeOf, written } from './runtime.test_stored.ts'
import { createTables, type Dialect, dialectOf, Rows as Schemas, SuspendedOn } from './storage.ts'

const present = { createTables, launch }
const { rows, statements } = fileOf(last)
const patience = 30_000

// A change of what is stored fails here. `bun run stored <release>` then writes the file of the release that will hold the
// change: the last file again until its release is published, and another from then on. A migration goes with the change
// where an older release would misread the rows, as `docs/design.md` says under What the storage writes.
test('the present code stores what the last file holds', () =>
  onTestClock(Effect.gen(function*() {
    const dialect = dialectOf(yield* SqlClient.SqlClient)
    expect(yield* written(present)).toEqual({ statements: statements[dialect], rows } as never)
  })), patience)

describe('the last file holds a row of every form that the runtime writes', () => {
  /** Whether a value may be one of the member `ast` of a union: it has the literals and the nulls of its fields. */
  const fits = (ast: SchemaAST.AST, value: unknown): boolean => {
    if (SchemaAST.isUnion(ast)) return ast.types.some((type) => fits(type, value))
    if (SchemaAST.isLiteral(ast)) return value === ast.literal
    if (SchemaAST.isNull(ast)) return value === null
    if (value === null || value === undefined) return false
    return !SchemaAST.isObjects(ast) || ast.propertySignatures.every(({ name, type }) =>
      Object.hasOwn(value, name) ? fits(type, (value as Record<PropertyKey, unknown>)[name]) : SchemaAST.isOptional(type))
  }
  /** Each literal, null, field left out and other value of a schema that none of `values` holds, by its path. */
  const lackingOf = (ast: SchemaAST.AST, values: ReadonlyArray<unknown>, path: string): ReadonlyArray<string> => {
    if (SchemaAST.isUnion(ast)) return ast.types.flatMap((type) => lackingOf(type, values, path))
    const held = values.filter((value) => fits(ast, value)) as ReadonlyArray<Record<PropertyKey, unknown>>
    if (!SchemaAST.isObjects(ast)) {
      const what = SchemaAST.isLiteral(ast) ? String(ast.literal) : SchemaAST.isNull(ast) ? 'null' : 'a value'
      return held.length > 0 ? [] : [`${path}: ${what}`]
    }
    return ast.propertySignatures.flatMap(({ name, type }) => {
      const having = held.filter((value) => Object.hasOwn(value, name))
      const field = `${path}.${String(name)}`
      const absent = SchemaAST.isOptional(type) && having.length === held.length ? [`${field}: absent`] : []
      return [...absent, ...lackingOf(type, having.map((value) => value[name]), field)]
    })
  }
  const lacking = (schema: Schema.Top, values: ReadonlyArray<unknown>) => lackingOf(Schema.toEncoded(schema).ast, values, '')

  const { effecttea_answers, effecttea_entities, effecttea_entity_keys, effecttea_mailbox, effecttea_outbox, effecttea_projections,
    effecttea_replies, effecttea_waiting } = rows as Readonly<Record<string, ReadonlyArray<Row>>>
  const texts = (column: string, ...tables: ReadonlyArray<ReadonlyArray<Row> | undefined>) =>
    tables.flatMap((table) => table!.flatMap((row) => row[column] === null ? [] : [JSON.parse(String(row[column])) as unknown]))

  test('of each schema of a row', () => {
    const { answer, entity, envelope, key, projection, reply, waiting, ...others } = Schemas
    const written = [
      [answer, effecttea_answers], [entity, effecttea_entities], [envelope, effecttea_mailbox], [key, effecttea_entity_keys],
      [projection, effecttea_projections], [reply, effecttea_replies], [waiting, effecttea_waiting],
    ] as const
    for (const [schema, held] of written) expect(lacking(schema.row, held!)).toEqual([])
    // The others read a part of a row that one of these reads whole, or what `Migrator` and a launch write.
    expect(Object.keys(others).sort()).toEqual([
      'answerKey', 'earliest', 'id', 'last', 'launch', 'listed', 'migration', 'raised', 'replyKey', 'state', 'suspended',
    ])
  })

  test('of each codec of the machine', () => {
    // No row holds the request of the entity itself, by which a rehearsal alone creates an entity.
    expect(lacking(Machine.RequestCodec, [
      ...texts('creation', effecttea_entities),
      ...texts('request', effecttea_replies, effecttea_answers),
    ])).toEqual(['._tag: Self', '.id: a value'])
    expect(lacking(SuspendedOn, texts('suspended_on', effecttea_entities))).toEqual([])
    // Below its tag and its time, a work holds what the program wrote.
    expect(lacking(Machine.workCodec(worker), texts('work', effecttea_entity_keys)).filter((form) => !/^\.(operation|message)\./.test(form)))
      .toEqual([])
  })

  test('of each column that may hold none', () =>
    onTestClock(Effect.gen(function*() {
      yield* restored(fileOf(last))
      const lacks: Array<string> = []
      for (const [table, held] of Object.entries(rows)) {
        for (const [column, type] of Object.entries((yield* shapeOf(table)).columns)) {
          // A key with no parameter is held as an empty text.
          const none = type.endsWith(' or null') ? null : /(^|_)parameter$/.test(column) ? '' : undefined
          if (none === undefined) continue
          if (!held.some((row) => row[column] === none)) lacks.push(`${table}.${column}: none`)
          if (!held.some((row) => row[column] !== none && row[column] !== null)) lacks.push(`${table}.${column}: a value`)
        }
      }
      expect(lacks).toEqual([])
    }), ['sqlite']))

  test('of each column that no schema reads', () => {
    const forms = (table: ReadonlyArray<Row> | undefined, of: (row: Row) => ReadonlyArray<unknown>) =>
      [...new Set(table!.map((row) => JSON.stringify(of(row))))].sort().map((text) => JSON.parse(text) as unknown)
    // The types name every kind that the machine gives, so that a new one does not compile until it is held.
    const kinds = { Creation: false, Inbound: true, Internal: true } satisfies Record<Machine.Publication['kind'], boolean>
    expect(forms(effecttea_outbox, ({ kind, message }) => [kind, message !== null])).toEqual(Object.entries(kinds))
    const answered = { Create: 'Rejected', Message: 'NotFound' } satisfies Record<Machine.Answered, string>
    expect(forms(effecttea_answers, ({ kind, tag }) => [kind, tag])).toEqual(Object.entries(answered))
    // A timer has a time and no delivery. The incarnation 0 is that of an operation that no process has started.
    expect(forms(effecttea_entity_keys, ({ delivery, due, incarnation }) => [delivery, due !== null, incarnation === 0])).toEqual([
      ['AtLeastOnce', false, false], ['AtMostOnce', false, false], ['Droppable', false, false], ['Idempotent', false, false],
      ['Idempotent', false, true], ['IdempotentDigest', false, false], [null, true, false],
    ])
    // A reply has a time to a caller alone, and an asker to an operation alone.
    expect(forms(effecttea_replies, ({ sender_name, until }) => [sender_name !== null, until !== null]))
      .toEqual([[false, false], [false, true], [true, false]])
    // No statement of PostgreSQL reads such a JSON, and a migration that parsed one would die.
    for (const [table, column] of [
      [effecttea_entities, 'state'], [effecttea_entity_keys, 'parameter'], [effecttea_entity_keys, 'work'], [effecttea_mailbox, 'message'],
      [effecttea_outbox, 'message'], [effecttea_outbox, 'projection'], [effecttea_projections, 'projection'], [effecttea_replies, 'reason'],
    ] as const) expect(table!.some((row) => String(row[column]).includes(JSON.stringify(odd).slice(1, -1)))).toBe(true)
    expect(effecttea_entities!.map(({ version }) => version)).toEqual(expect.arrayContaining([1, 2]))
  })

  test('and a form that no row holds is told', () => {
    const schema = Schema.Struct({ tag: Schema.Literals(['One', 'Two']), held: Schema.optionalKey(Schema.NullOr(Schema.String)) })
    expect(lacking(schema, [{ tag: 'One' }])).toEqual(['.tag: Two', '.held: a value', '.held: null'])
    expect(lacking(schema, [{ tag: 'One', held: null }, { tag: 'Two', held: 'a' }])).toEqual(['.held: absent'])
    // A field that one member of a union holds is not held for another.
    const member = <const Tag extends string>(tag: Tag) => Schema.TaggedStruct(tag, { why: Schema.NullOr(Schema.String) })
    const held = [{ _tag: 'One', why: null }, { _tag: 'One', why: 'a' }, { _tag: 'Two', why: 'a' }]
    expect(lacking(Schema.Union([member('One'), member('Two')]), held)).toEqual(['.why: null'])
  })
})

describe('the migrations of the tables', () => {
  /**
   * The tables of each older file whose rows, once migrated, are rightly not those of the last one: a release mended a value
   * with no migration, or stores what no older row could give. Such a release writes here the rows of the table, whole.
   */
  const mended: Readonly<Record<string, Rows>> = {}

  test('bring each older file to the rows of the last one, and leave an older process nothing to misread', () =>
    onTestClock(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      for (const release of releases) {
        expect([release, ...(yield* amiss(fileOf(release), rows, present, mended[release]))]).toEqual([release])
        for (const table of Object.keys(rows)) yield* sql`DROP TABLE ${sql(table)}`
      }
    })), patience)

  // A patch is taken, and undone, with no act of an operator. A file of a release holds no migration of a later one.
  test('are each of a release that is no patch, and no later than its file', () => {
    const later = releases.flatMap((release) =>
      fileOf(release).rows['effecttea_migrations']!.filter(({ name }) => {
        const [, of] = /^(\d+\.\d+\.0)_\w+$/.exec(String(name)) ?? []
        return of === undefined || of.localeCompare(release, 'en', { numeric: true }) > 0
      }))
    expect(later).toEqual([])
  })

  // The tables of an older file were made by the migrations that it ran. Where one of them has changed since, a new
  // database has an index or a constraint that an older one never gets.
  test('that made an older file are the first of the last one, unchanged', () => {
    const made = (file: ReturnType<typeof fileOf>, dialect: Dialect) =>
      file.statements[dialect].filter(([first]) => !first!.startsWith('CREATE INDEX IF NOT EXISTS'))
    for (const release of releases) {
      for (const dialect of ['sqlite', 'pg'] as const) {
        const older = made(fileOf(release), dialect)
        expect(older.length).toBeGreaterThan(0)
        expect(made(fileOf(last), dialect).slice(0, older.length)).toEqual(older)
      }
    }
  })

  // A later release, whose new rows hold 1 in a column that it adds.
  const adds = 'ALTER TABLE effecttea_projections ADD COLUMN late INTEGER NOT NULL DEFAULT 1'
  const entities = rows['effecttea_projections']!.length
  const otherRows = (count: number) =>
    `effecttea_projections: ${count} of ${301 * entities} rows are not as the last file holds them, of ${301 * entities}`
  const cases: Readonly<Record<string, readonly [migration: ReadonlyArray<string>, found: Array<string>, on?: ReadonlyArray<Dialect>]>> = {
    'one that gives the old rows what the new ones hold passes': [[adds], [], ['sqlite', 'pg']],
    'one that leaves the old rows as they were is found': [[adds, 'UPDATE effecttea_projections SET late = 0'], [otherRows(301 * entities)]],
    'one that forgets the rows past a page is found': [
      [adds, "UPDATE effecttea_projections SET late = 0 WHERE id LIKE '%copy 300'"],
      [otherRows(entities)],
    ],
    'one that changes a value under its name is found': [
      [`UPDATE effecttea_projections SET indexes = '{}'`],
      ['effecttea_projections: a column that keeps its name holds another value', otherRows(301 * entities)],
    ],
    'one that drops a row is found': [
      [`DELETE FROM effecttea_waiting WHERE request = 'tell waits'`],
      ['effecttea_waiting: a column that keeps its name holds another value',
        'effecttea_waiting: 0 of 301 rows are not as the last file holds them, of 602'],
    ],
    'one that lets an older launch write again is found': [
      ['UPDATE effecttea_launch SET newest = newest - 1'],
      ['effecttea_launch: a migration leaves the number of the newest launch behind'],
    ],
    'one that writes a table anew under its name is found': [
      ['CREATE TABLE anew AS SELECT * FROM effecttea_launch', 'DROP TABLE effecttea_launch', 'ALTER TABLE anew RENAME TO effecttea_launch'],
      ['effecttea_launch: the table is written anew'],
      ['pg'],
    ],
  }
  for (const [name, [migration, found, on]] of Object.entries(cases)) {
    test(name, async () => {
      const newer = await later(...migration)
      let stored: Rows = {}
      await onTestClock(Effect.map(written(newer), ({ rows }) => void (stored = rows)), ['sqlite'])
      await onTestClock(Effect.gen(function*() {
        // The line after one that counts rows shows the first of them.
        expect((yield* amiss(fileOf(last), stored, newer)).map((one) => one.split('\n')[0])).toEqual(found)
      }), on ?? ['sqlite'])
    }, patience)
  }

  test('a row that a release mended is told apart from one that a migration forgot', () =>
    onTestClock(Effect.gen(function*() {
      const [answer, ...answers] = rows['effecttea_answers']!
      const now = { ...rows, effecttea_answers: [{ ...answer!, reason: '"mended"' }, ...answers] }
      expect(yield* amiss(fileOf(last), now, present, { effecttea_answers: rows['effecttea_answers']! })).toEqual([])
    }), ['sqlite']), patience)
})

/** The expression indexes of the programs, each with what tells it from another made in its place. */
const indexes = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  return yield* sql.onDialectOrElse({
    pg: () => sql`SELECT relname AS name, relfilenode::bigint::text AS node FROM pg_class
      WHERE relkind = 'i' AND relname LIKE 'effecttea_projections %' ORDER BY relname`,
    orElse: () => sql`SELECT name, rootpage FROM sqlite_master WHERE type = 'index' AND name LIKE 'effecttea_projections %' ORDER BY name`,
  })
})

/** The columns that an application reads by its own SQL, which every release keeps with their types and their key. */
const contract = (dialect: Dialect) => {
  const [text, integer] = dialect === 'pg' ? ['text C', 'bigint'] : ['TEXT', 'INTEGER']
  return {
    effecttea_projections: {
      columns: { name: text, id: text, projection: text, step: integer, version: integer },
      key: ['name', 'id'],
    },
    effecttea_outbox: {
      columns: {
        name: text, id: text, step: integer, kind: text, version: integer, written_at: integer, message: `${text} or null`,
        projection: text,
      },
      key: ['name', 'id', 'step'],
    },
  }
}

const escaped = String.raw`a\u0000b\ud800c`
/** The idempotency key of a run, written out, since a service that was given one would act again under another. */
const readable = (id: string, key: string, incarnation: number) => `["Worker","${id}",${key},${incarnation},"${databaseId}"]`
const ofLine = (row: number) => `["line",{"name":"${escaped}","row":${row}}]`

/** The entities of the first file, which every file holds. */
const first = new Set(fileOf(releases[0]!).rows['effecttea_entities']!.map(({ id }) => id))

describe.each([...releases])('the file of %s, opened by a user', (release) => {
  test('keeps what an application reads, and goes on with its work, its replies and its timers', () =>
    onTestClock(Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* restored(fileOf(release))
      // The view that the guide teaches names its columns.
      yield* sql`CREATE VIEW shown AS SELECT name, id, projection, step, version FROM effecttea_projections`
      const shown = sql`SELECT * FROM shown ORDER BY name, id`
      const [read, made] = [yield* shown, yield* indexes]
      expect(made).toHaveLength(4)
      yield* TestClock.setTime(ends)
      yield* createTables([worker])
      expect(yield* shown).toEqual(read)
      for (const [table, { columns, key }] of Object.entries(contract(dialectOf(sql)))) {
        const shape = yield* shapeOf(table)
        expect(shape.columns).toMatchObject(columns)
        expect(shape.key).toEqual(key)
      }

      // Each run is held at the gate, so that nothing moves before the first looks.
      const gate = yield* Deferred.make<void>()
      let acts: Array<Act> = []
      const world = World.of({
        act: (act) => Effect.andThen(Effect.sync(() => void acts.push(act)), Effect.as(Deferred.await(gate), 'ended')),
      })
      const acted = Effect.andThen(quiet, Effect.sync(() => {
        const found = acts.filter(({ id }) => first.has(id)).sort((one, other) => one.text < other.text ? -1 : 1)
        acts = []
        return found
      }))
      const works = yield* Effect.flatMap(launch(), (runtime) => runtime.deploy(worker, { keep: 'forever', outbox: true })).pipe(
        Effect.provideService(World, world),
      )

      // The work under way runs again, under the keys that it had. The mail, which may have been sent, is not.
      expect(yield* acted).toEqual([
        { id: 'busy', text: 'charge', does: 'Charge', key: readable('busy', '"job"', 1) },
        { id: 'busy', text: 'charge of a line', does: 'Charge', key: readable('busy', ofLine(1), 2) },
        { id: 'busy', text: 'look', does: 'Look' },
        // The SHA-256 of `["Worker","busy",["line",{"name":"a\u0000b\ud800c","row":2}],3,"aBcDeFgHiJkL"]`, in base64url.
        { id: 'busy', text: 'stamp', does: 'Stamp', key: 'tIi4o7BoqMFSRtRn_22CWFQMsLJ7v7qn31ZGEdFJi7Q' },
        { id: 'late', text: 'unstarted', does: 'Charge', key: readable('late', '"job"', 2) },
      ] as never)
      expect((yield* works.read('busy'))?.projection).toEqual({ text: 'unsure', jobs: 4, alarmed: false })
      expect(yield* indexes).toEqual(made)

      // Each row is found by each of its indexes, one that holds no value too.
      for (const { id, projection } of (yield* rowsOf)['effecttea_projections']!) {
        const read = JSON.parse(String(projection)) as Worker['projection']
        const where = [
          { index: 'text', is: '=', value: read.text === odd ? null : read.text },
          { index: 'jobs', is: '=', value: read.jobs },
          { index: 'alarmed', is: '=', value: read.alarmed },
          { index: 'large', is: '=', value: read.alarmed ? large : null },
        ] as const
        for (const criterion of where) {
          const found = yield* works.query({ where: [criterion], order: { index: criterion.index }, limit: 1_000 })
          expect(found.find((row) => row.id === id)?.projection).toEqual(read)
        }
      }

      // A retry is given its reply, whatever it carries, and changes nothing.
      const before = yield* works.read(plain)
      expect(before).toEqual({ step: 5, projection: { text: 'said by an operation', jobs: 0, alarmed: false } })
      const retried = (requestId: string) => works.send(plain, { _tag: 'Said', text: 'another' }, { requestId })
      expect(yield* retried('said')).toEqual({ _tag: 'Accepted' })
      expect(yield* retried('refused')).toEqual({ _tag: 'Rejected', reason: null })
      expect(yield* retried('refused why')).toEqual({ _tag: 'Rejected', reason: { why: odd, code: 7 } })
      const again = (requestId: string) => works.create(plain, { flags: { text: 'another' }, requestId })
      expect([yield* again('made'), yield* again('another')]).toEqual([{ _tag: 'Created' }, { _tag: 'AlreadyExists' }])

      // The entities suspended are as they were, with the operations that wait for one.
      const waits = [[{ name: 'job' }, 1, 'tell waits'], [{ name: 'line', parameter: line(1) }, 2, 'tell of a line waits']] as const
      const waiting = waits.map(([key, incarnation, name]) => ({ entity: { name: 'Worker', id: 'teller' }, key, incarnation, name }))
      const operation = (key: Machine.Run<never>['key']) => ({ _tag: 'Operation', key, incarnation: 1 })
      const suspended = {
        'stale': { on: { _tag: 'Activation' }, waiting: [] },
        'stuck': { on: { _tag: 'Message' }, waiting },
        'died': { on: operation({ name: 'job' }), waiting: [] },
        'died line': { on: operation({ name: 'line', parameter: line(1) }), waiting: [] },
      }
      const stored = new Map(fileOf(release).rows['effecttea_entities']!.map((row) => [row['id'], row]))
      expect((yield* works.suspended).filter(({ id }) => first.has(id))).toEqual(
        Object.entries(suspended).map(([id, one]) => ({
          id,
          ...one,
          cause: stored.get(id)!['suspended_cause'],
          since: DateTime.makeUnsafe(Number(stored.get(id)!['suspended_at'])),
        })) as never,
      )

      // Resumed, each goes on. The operations that waited are given again what they were told before the crash.
      for (const id of Object.keys(suspended)) expect(yield* works.resume(id)).toEqual({ _tag: 'Resumed' })
      const [accepted, rejected, why] = [{ _tag: 'Accepted' }, { _tag: 'Rejected', reason: null }, { _tag: 'Rejected', reason: { why: odd, code: 7 } }]
      const answers = [accepted, rejected, why, { _tag: 'NotFound' }, rejected, why, { _tag: 'Created' }, accepted]
      expect(yield* acted).toEqual([
        { id: 'died', text: 'died', does: 'Charge', key: readable('died', '"job"', 1) },
        { id: 'died line', text: 'died line', does: 'Charge', key: readable('died line', ofLine(1), 1) },
        { id: 'stale', text: 'stale charge', does: 'Charge', key: readable('stale', '"job"', 1) },
        { id: 'teller', text: 'tell', does: 'Tell', answers },
        { id: 'teller', text: 'tell of a line', does: 'Tell', answers },
      ] as never)
      expect(yield* works.read(plain)).toEqual(before)

      yield* Deferred.succeed(gate, undefined)
      yield* TestClock.setTime(due - 1)
      yield* quiet
      expect((yield* works.read('timed'))?.projection).toEqual({ text: odd, jobs: 0, alarmed: true })
      yield* TestClock.setTime(due)
      yield* quiet
      expect((yield* works.read('timed'))?.projection).toEqual({ text: `rang ${odd}`, jobs: 0, alarmed: false })

      const ended = (yield* works.query({ limit: 1_000 })).filter(({ id }) => first.has(id))
      expect(ended.filter(({ projection }) => projection.jobs > 0 || projection.alarmed)).toEqual([])
      expect((yield* works.suspended).filter(({ id }) => first.has(id))).toEqual([])
      expect(yield* acted).toEqual([])
    })), patience)
})
