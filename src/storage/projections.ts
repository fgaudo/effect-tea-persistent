/**
 * The read model as the storage keeps it: the rows of `effecttea_projections`, the expression indexes over them, and
 * the queries that read them, alike on both dialects.
 */
import * as Effect from 'effect/Effect'
import type { Statement } from 'effect/sql'
import { createHash } from 'node:crypto'
import * as Machine from '../machine.ts'
import { declaredIndexes, defect, isHeld, type Json, readFrom, type Scalar, type Types } from '../program.ts'
import type { Storage, Writer } from '../storage.ts'
import type { Held } from './held.ts'
import { batch, Rows } from './rows.ts'
import { taking } from './tables.ts'

/** A caller's value as a reason shows it: a string as JSON writes it, so that U+0000 is read. */
const shownValue = (value: unknown): string =>
  typeof value === 'string' || (typeof value === 'object' && value !== null) ? JSON.stringify(value) : String(value)

/** How a query compares an index with a value. */
export type Comparison = '=' | '<>' | '<' | '<=' | '>' | '>='

const comparisons: ReadonlyArray<Comparison> = ['=', '<>', '<', '<=', '>', '>=']

/**
 * One thing that holds of the entities a query finds: the value of an index, compared with a value of the index's
 * type. Against `null`, `=` and `<>` ask whether the index holds one; an order against `null` finds nothing, as in
 * SQL. A value of another type, a number that is not finite, or a string with U+0000 or a lone surrogate, is the
 * caller's defect, since the dialects would answer it otherwise. A string of any length is compared.
 */
export type Criterion<T extends Types> = {
  readonly [Name in Extract<keyof T['index'], string>]: Readonly<{ index: Name; is: Comparison; value: T['index'][Name] }>
}[Extract<keyof T['index'], string>]

/** What a query across the entities of one program asks. */
export type Query<T extends Types> = Readonly<{
  /** Every criterion holds of the entities found; a query with none finds them all. */
  where?: ReadonlyArray<Criterion<T>>
  /**
   * The index they are ordered by, then the id, ascending unless `descending`, which reverses both: entities whose
   * index is null come first ascending and last descending.
   */
  order?: Readonly<{ index: Extract<keyof T['index'], string>; descending?: boolean }>
  /** How many at most, in that order: a query is a page. */
  limit: number
  /**
   * The last row a page gave: the rows given are past it in the order, by the value of the index ordered by and,
   * among the rows that tie, by the id. None, `undefined` included, is the first page, so that the last row of a
   * page is passed as it is, `undefined` where the page was empty.
   */
  after?: After<T> | undefined
}>

/** A row a query gave, as a later page reads past it. */
export type After<T extends Types> = Readonly<{ id: string; indexes: Readonly<T['index']> }>

/**
 * An entity a query found, as a caller reads it, with the value of each index as its row stores it: the values the
 * query compared, which a row written by an older version holds until `reindex`.
 */
export type Found<T extends Types> = Readonly<{
  id: string
  /** The step of the projection, as `Reading` gives it: what `readAfter` takes to wait for the next. */
  step: number
  projection: T['projection']
  indexes: Readonly<T['index']>
}>

/**
 * An entity as `Handle.read` gives it: what callers read of it, and the step that left it. `step` is the entity's
 * count of writes after the last step that changed the projection, its creation the first, which is the `step` of
 * that step's row of the outbox. So of two readings of one entity, the one of the higher step is the later, and
 * `Handle.readAfter` takes the step of the one before.
 */
export type Reading<T extends Types> = Readonly<{ step: number; projection: T['projection'] }>

/**
 * What a `reindex` did: how many rows it wrote, and the entities whose row it could not compute, each with the
 * cause, rendered as a suspension's is. The row of such an entity is left as it was.
 */
export type Reindexed = Readonly<{
  written: number
  failed: ReadonlyArray<Readonly<{ id: string; cause: string }>>
}>

/** What one transaction of a `reindex` did, and the entities it left, since another transaction held them. */
export type Page = Reindexed & Readonly<{ held: ReadonlyArray<string> }>

/** An identifier a database reads as written: a program's name is the author's, and is quoted, not escaped away. */
const quoted = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`

/**
 * The name of an index in the database: the first 50 bytes of `whole`, for a person, and a digest of the whole. The
 * digest tells apart two names that differ by case, which SQLite takes for one, and two long names that begin alike,
 * of which PostgreSQL keeps the first 63 bytes. It is no `Hash.string` of Effect, which another version may change.
 */
const indexName = (whole: string) => {
  const digest = createHash('sha256').update(whole, 'utf8').digest('hex').slice(0, 12)
  // A character cut in the middle of its bytes is decoded as U+FFFD, which is dropped.
  return `${new TextDecoder().decode(new TextEncoder().encode(whole).slice(0, 50)).replace(/\uFFFD$/u, '')} ${digest}`
}

/**
 * A finite number as the digits a row and a query hold. An integer beyond 2^53 has the exact digits of its double,
 * since `String` writes the fewest digits that read back as it, which SQLite reads as the exact integer they spell,
 * another number.
 */
const digitsOf = (value: number): string =>
  Number.isInteger(value) && !Number.isSafeInteger(value) ? BigInt(value).toString() : String(value)

/**
 * The JSON of a row's indexes, each value under its index's name and then its type, as `json_extract` reads them
 * equal to the value a query binds.
 */
const indexesText = <T extends Types>(program: Held<T>['program'], indexes: Machine.Shown['indexes']) =>
  `{${
    Object.entries(indexes).map(([index, value]) =>
      `${JSON.stringify(index)}:{"${declaredIndexes(program)[index]!.type}":${
        typeof value === 'number' ? digitsOf(value) : JSON.stringify(value)
      }}`
    ).join(',')
  }}`

/**
 * The row of the read model the machine computed of a state, written over the entity's. `published`
 * says whether the step changed the projection. The row then takes as its `step` the entity's `steps`, which the
 * step counted before this, as the step's row of the outbox does. A row whose projection the step left keeps the
 * `step` it had, so that a reading that waits is not told of a step that changed nothing a caller reads.
 */
export const rowOf = <T extends Types>(held: Held<T>) => (id: string, shown: Machine.Shown, published: boolean) => {
  const { sql, name, version } = held
  return sql`
      INSERT INTO effecttea_projections (name, id, projection, indexes, version, step)
      SELECT name, id, CAST(${JSON.stringify(shown.projection)} AS TEXT), CAST(${
    indexesText(held.program, shown.indexes)
  } AS TEXT), CAST(${version} AS INTEGER), steps
      FROM effecttea_entities WHERE name = ${name} AND id = ${id}
      ON CONFLICT (name, id)
      DO UPDATE SET projection = excluded.projection, indexes = excluded.indexes, version = excluded.version${
    sql.literal(published ? ', step = excluded.step' : '')
  }
    `
}

/** The part of the storage of one program that reads and writes its read model. */
export const projectionsOf = <T extends Types>(held: Held<T>): Readonly<{
  reads: Pick<Storage<T>, 'query' | 'projected'>
  writes: Pick<Writer<T>, 'indexed' | 'reindex'>
}> => {
  const { program, sql, name, dialect, rows, read, snapshot } = held
  const row = rowOf(held)

  const declared = declaredIndexes(program)

  /**
   * The type of an index. A statement writes the name and the type as they are, so only the program's own are
   * written: its check made sure of both where the program entered, and a query names an index the program declares.
   */
  const typeOf = (index: string) => {
    if (!Object.hasOwn(declared, index)) throw new Error(`'${index}' is no index of the program '${name}'`)
    return declared[index]!.type
  }

  /**
   * The expression that reads an index out of a row, written once. The index created and the query must share it,
   * since a database uses an index of an expression only where the query writes the expression the same way. The
   * value lies under the index's name and then its type. So a row holds no value of an index whose type its version
   * declared otherwise, as it holds none of an index its version did not declare, and each database orders values of
   * one type alone. On SQLite `json_extract` gives the value, a boolean as 1 or 0. On PostgreSQL the value's text is
   * cast to the index's type, and a string is compared by its bytes, as SQLite compares text. The index's name is
   * quoted in the path, since `null` without quotes is no text there.
   */
  const expressionOf = (index: string) => {
    const type = typeOf(index)
    if (dialect === 'sqlite') return `json_extract(indexes, '$.${index}.${type}')`
    const text = `((indexes::jsonb) #>> '{"${index}",${type}}')`
    return type === 'string' ? `(${text} COLLATE "C")` : `(CAST(${text} AS ${type === 'number' ? 'NUMERIC' : 'BOOLEAN'}))`
  }

  const columnOf = (index: string) => sql.literal(expressionOf(index))

  // The indexes not made yet. PostgreSQL refuses `CREATE INDEX IF NOT EXISTS` to a role that does not own the table,
  // though the index exists. So a role that may only read and write rows deploys on those made.
  const missing = Effect.gen(function*() {
    const made = dialect === 'sqlite' ? [] : yield* sql<{ name: string }>`
      SELECT relname AS name FROM pg_index JOIN pg_class ON pg_class.oid = indexrelid
      WHERE indrelid = 'effecttea_projections'::regclass
    `
    return Object.keys(declared).map((index) => ({
      index,
      // The name holds the type, so that an index declared again with another type is made beside the one before.
      named: indexName(`effecttea_projections ${name} ${index} ${typeOf(index)} by id`),
    })).filter(({ named }) => !made.some(({ name }) => name === named))
  })

  const indexed = Effect.gen(function*() {
    if ((yield* missing).length === 0) return
    // Two that make one index at once would both find it missing, and one die of its name. The lock is the weakest that
    // orders them, and holds back the writes that the making holds back anyway.
    if (dialect === 'pg') yield* sql`LOCK TABLE effecttea_projections IN SHARE ROW EXCLUSIVE MODE`
    for (const { index, named } of yield* missing) {
      // The id follows the value, so that the rows that tie are in the order of their id and a page reads them past
      // its cursor as a range. PostgreSQL takes an expression of an index in parentheses, and keeps the rows that hold
      // no value last unless the index says first, which is where SQLite keeps them.
      const on = `effecttea_projections (name, ${expressionOf(index)}${dialect === 'pg' ? ' NULLS FIRST' : ''}, id)`
      yield* Effect.mapError(sql.unsafe(`CREATE INDEX IF NOT EXISTS ${quoted(named)} ON ${on}`), (error) =>
        error.reason._tag !== 'AuthorizationError' ? error : defect(
          `the index '${index}' of the program '${name}' is not made, and the client's role may not make it: ` +
            `the owner of the tables makes it, with createTables`,
        ))
    }
  }).pipe(Effect.orDie)

  /**
   * Whether a caller's value is one a query compares with the index alike on both dialects: null, or a value of the
   * index's type, a number finite and a string one every database holds. A query binds the value as a parameter,
   * which no index holds, so a string has no bound of length.
   */
  const isCompared = (index: string, value: unknown): value is Scalar =>
    value === null
    || (typeof value === typeOf(index) && (typeof value !== 'number' || Number.isFinite(value))
      && (typeof value !== 'string' || isHeld(value)))

  /**
   * A value as a query compares an index with it. On SQLite a boolean is stored as JSON's, which `json_extract`
   * gives as 1 or 0. On PostgreSQL the value is cast from its text, as the expression of an index reads a row of it.
   * A number is bound by the digits a row of it holds, and read off them as a row's is: SQLite 3.46.1 and 3.51.2 read
   * some digits as the double beside theirs, and would find no row by the double itself.
   */
  const bound = (value: Exclude<Scalar, null>): Statement.Fragment => {
    if (dialect === 'sqlite' && typeof value === 'number') return sql`json_extract(${digitsOf(value)}, '$')`
    if (dialect === 'sqlite') return sql`${typeof value === 'boolean' ? (value ? 1 : 0) : value}`
    if (typeof value === 'string') return sql`CAST(${value} AS TEXT)`
    if (typeof value === 'boolean') return sql`CAST(${String(value)} AS BOOLEAN)`
    return sql`CAST(${digitsOf(value)} AS NUMERIC)`
  }

  /** An index compared with a value. As in SQL, an index that holds no value holds of no comparison. */
  const compared = (index: string, is: Comparison, value: Exclude<Scalar, null>) =>
    sql`${columnOf(index)} ${sql.literal(is)} ${bound(value)}`

  /** Whether an index holds no value. */
  const isNull = (index: string) => sql`${columnOf(index)} IS NULL`
  const isNotNull = (index: string) => sql`${columnOf(index)} IS NOT NULL`

  /**
   * The order of an index. The rows that hold no value come first ascending and last descending, which SQLite does
   * by itself and PostgreSQL where the order says so, as the index made says it.
   */
  const orderOf = (index: string, descending: boolean) =>
    sql.literal(
      `${expressionOf(index)} ${descending ? 'DESC' : 'ASC'}${
        dialect === 'pg' ? (descending ? ' NULLS LAST' : ' NULLS FIRST') : ''
      }`,
    )

  /** The clauses every row holds, and no row holds, written alike in both dialects. */
  const always = sql`1 = 1`
  const never = sql`1 = 0`

  /**
   * Checks `after`, and gives its value for the index ordered by, or null without an order. A row that holds no id,
   * or neither null nor a value of that index's type, is the caller's defect.
   */
  const cursorOf = (after: After<T>, index: string | undefined) => {
    if (typeof after !== 'object' || after === null) {
      return defect(`the row after is ${String(after)}, which is no row`)
    }
    // The id is compared as a criterion's string is: PostgreSQL takes no U+0000 in a parameter of text, and a long id
    // is a parameter that no index holds.
    if (typeof after.id !== 'string' || !isHeld(after.id)) {
      return defect(`the id after is ${shownValue(after.id)}, which is no string a query compares`)
    }
    if (index === undefined) return null
    const value: unknown = (after.indexes as Readonly<Record<string, unknown>> | undefined)?.[index]
    if (!isCompared(index, value)) {
      return defect(`the index '${index}' after is ${shownValue(value)}, which is no ${typeOf(index)} a query compares`)
    }
    return value
  }

  /**
   * The parts of the order past `after`, each a clause and the order SQLite reads it in as a range of the index, in
   * the order of the query: the rows that tie with `after` past its id, then the rows past its value, then, in a
   * descending order, the rows that hold no value, which come last there.
   */
  const parts = (after: After<T> | undefined, order: Query<T>['order']) => {
    const descending = order?.descending === true
    const direction = sql.literal(descending ? 'DESC' : 'ASC')
    if (order === undefined) {
      const by = sql`id ASC`
      if (after === undefined) return [{ clause: always, by }]
      cursorOf(after, undefined)
      return [{ clause: sql`id > ${after.id}`, by }]
    }
    const ordered = sql`${orderOf(order.index, descending)}, id ${direction}`
    if (after === undefined) return [{ clause: always, by: ordered }]
    const value = cursorOf(after, order.index)
    const id = sql`id ${sql.literal(descending ? '<' : '>')} ${after.id}`
    // The rows that tie hold one value, so the order of the index is their order by id. PostgreSQL is given the
    // order of the index all the same, since it reads rows ordered by the id alone by the primary key, and filters
    // them.
    const byId = dialect === 'pg' ? ordered : sql`id ${direction}`
    if (value === null) {
      const tied = { clause: sql`${isNull(order.index)} AND ${id}`, by: byId }
      // On SQLite every value an index stores but null is greater than -Infinity, which no stored value is, since
      // the indexes are written by `JSON.stringify`: so the rows past the nulls are a range, where `IS NOT NULL` is
      // not. PostgreSQL reads `IS NOT NULL` as a range of the index.
      const past = dialect === 'pg' ? isNotNull(order.index) : sql`${columnOf(order.index)} > ${-Infinity}`
      return descending ? [tied] : [tied, { clause: past, by: ordered }]
    }
    const tied = { clause: sql`${compared(order.index, '=', value)} AND ${id}`, by: byId }
    const later = { clause: compared(order.index, descending ? '<' : '>', value), by: ordered }
    return descending ? [tied, later, { clause: isNull(order.index), by: byId }] : [tied, later]
  }

  /** The clauses of the rows of the program that match `where`, as a query reads them. */
  const criteria = (where: ReadonlyArray<Criterion<T>>) => {
    const clauses = [sql`name = ${name}`]
    for (const { index, is, value } of where) {
      if (!comparisons.includes(is)) throw new Error(`'${is}' is no comparison`)
      // SQLite finds no row under `NaN`, where PostgreSQL holds it a number past every other. PostgreSQL takes no
      // U+0000 in a parameter of text, and casts no text of another type, where SQLite compares it: so the dialects
      // would answer the same question otherwise.
      if (!isCompared(index, value)) {
        defect(
          `the value compared with the index '${index}' is ${shownValue(value)}, ` +
            `which is no ${typeOf(index)} a query compares`,
        )
      }
      clauses.push(
        // Nothing but `=` and `<>` says anything of an index that holds no value, as in SQL, where a
        // comparison with null is null: `never` is the clause no row holds.
        value === null
          ? is === '=' ? isNull(index) : is === '<>' ? isNotNull(index) : never
          : compared(index, is, value),
      )
    }
    return clauses
  }

  // What the caller gave is checked as the query is made, and not as it runs: a query refused undid nothing, and so
  // fails no transaction that it was made in.
  const query = ({ after, limit, order, where = [] }: Query<T>) => {
    const clauses = criteria(where)
    const ranges = parts(after, order)
    return Effect.gen(function*() {
      const page = (clause: Statement.Fragment, by: Statement.Fragment, left: number) =>
        rows('effecttea_projections', Rows.projection)(sql`
          SELECT id, projection, indexes, version, step FROM effecttea_projections
          WHERE ${sql.and([...clauses, clause])} ORDER BY ${by} LIMIT ${left}
        `)
      // The parts are read from one snapshot, so that a step between two of them moves no row into the page twice.
      const found = yield* snapshot(Effect.gen(function*() {
        const found: Array<Effect.Success<ReturnType<typeof page>>[number]> = []
        for (const { clause, by } of ranges) {
          if (found.length >= limit) break
          // The rows are no arguments of one call, whose number the stack bounds.
          for (const row of yield* page(clause, by, limit - found.length)) found.push(row)
        }
        return found
      }))
      // A row the version before wrote is read through its migrations; `reindex` is what writes it again.
      return found.map((held): Found<T> => ({
        id: held.id,
        step: held.step,
        projection: read('projection', held.projection, held.version),
        indexes: storedIndexes(held.indexes),
      }))
    }).pipe(Effect.orDie)
  }

  /**
   * The value of each index of the program in a stored row, as a query reads it: an index the row lacks under its
   * type, one a later version added or declared with another type, is null, as `json_extract` gives it.
   */
  const storedIndexes = (text: string): Found<T>['indexes'] => {
    const stored = JSON.parse(text) as Readonly<Record<string, Readonly<Record<string, Scalar>> | null>>
    return Object.fromEntries(
      Object.entries(declared).map(([index, { type }]) => [index, stored[index]?.[type] ?? null]),
    ) as Found<T>['indexes']
  }

  const projected = (id: string) =>
    Effect.gen(function*() {
      const found = yield* rows('effecttea_projections', Rows.projection)(
        sql`SELECT id, projection, indexes, version, step FROM effecttea_projections
            WHERE name = ${name} AND id = ${id}`,
      )
      const held = found[0]
      return held === undefined
        ? null
        : { step: held.step, projection: read('projection', held.projection, held.version) }
    }).pipe(Effect.orDie)

  // The page is read with its entities locked, so no step moves an entity between the state read and the row computed from
  // it: a step under way has committed, or waits. A row written again keeps its `step`, since no step of the entity
  // changed what callers read: the program deployed did.
  const reindex = (ids: ReadonlyArray<string>) =>
    Effect.gen(function*() {
      const taken = yield* taking(sql, name, ids)
      // Read by a statement of its own, which reads what the last holder of each lock committed.
      const page = taken.length === 0 ? [] : yield* rows('effecttea_entities', Rows.state)(sql`
        SELECT id, state, version FROM effecttea_entities WHERE name = ${name} AND ${sql.in('id', taken)} ORDER BY id
      `)
      const failed: Array<Readonly<{ id: string; cause: string }>> = []
      for (const held of page) {
        // What the program computes of the row is caught for each entity, and leaves that entity's row: a state no
        // version reads, a migration or the state's schema that dies on it, or the program's defect in `shownOf`.
        // The others are written. What the runtime throws still fails the whole call: a statement, a text that is no
        // JSON, which only a corrupted row holds, and anything `shownOf` throws that is not the program's.
        const text = JSON.parse(held.state) as Json
        let state: T['state']
        try {
          state = readFrom(program, 'state', held.version, text)
        } catch (thrown) {
          failed.push({ id: held.id, cause: Machine.render(thrown) })
          continue
        }
        let shown: Machine.Shown
        try {
          shown = Machine.shownOf(program, state)
        } catch (thrown) {
          failed.push({ id: held.id, cause: Machine.programCause(thrown) })
          continue
        }
        yield* row(held.id, shown, false)
      }
      const free = new Set(taken)
      return { written: page.length - failed.length, failed, held: ids.filter((id) => !free.has(id)) }
    }).pipe(Effect.orDie)

  return { reads: { query, projected }, writes: { indexed, reindex } }
}
