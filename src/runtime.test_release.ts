/**
 * A later release of the library, for the tests of what a release does beside another one. It is a copy of the sources
 * with one more migration of the tables, so that the two releases run in one process, on one database.
 */
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { SqlClient } from 'effect/sql'
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { check } from './check.ts'
import type { launch, launchProbed } from './runtime.ts'
import type { createTables } from './storage.ts'

export type Release = Readonly<{
  check: typeof check
  createTables: typeof createTables
  launch: typeof launch
  launchProbed: typeof launchProbed
}>

const source = readFileSync(join(import.meta.dir, 'storage/tables.ts'), 'utf8')
/** The list of the migrations as the sources write it, up to its closing brace. */
const [list = ''] = /const migrations: [^=]*= \{[^}]*?(?=,?\s*\})/.exec(source) ?? []

/** The names of the migrations of this release, in their order. */
export const present = [...list.matchAll(/'(\d{4}_[^']+)':/g)].map(([, name]) => name!)
if (present.length === 0) throw new Error('the sources of the tables list no migration')

/** The name of the migration that `later` adds. */
export const added = `${String(present.length + 1).padStart(4, '0')}_99.0.0_later`

/** The release after this one, whose migration runs `statements`, which both dialects take. */
export const later = async (...statements: ReadonlyArray<string>): Promise<Release> => {
  const root = mkdtempSync(join(tmpdir(), 'effecttea-release-'))
  try {
    cpSync(import.meta.dir, join(root, 'src'), { recursive: true, filter: (path) => !/\.test(_\w+)?\.ts$|fixtures/.test(path) })
    symlinkSync(resolve(import.meta.dir, '../node_modules'), join(root, 'node_modules'), 'junction')
    const path = join(root, 'src/storage/tables.ts')
    const migration = `Effect.flatMap(SqlClient.SqlClient, (sql) => Effect.forEach(${JSON.stringify(statements)}, (one) => sql.unsafe(one)))`
    writeFileSync(path, source.replace(list, () => `${list}, '${added}': ${migration} as unknown as typeof tables`))
    const [checking, running, storing] = await Promise.all(
      ['check', 'runtime', 'storage'].map((module) => import(join(root, `src/${module}.ts`))),
    )
    return { ...checking, ...running, ...storing }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** `sql`, which runs `act` before the transaction `at` that begins on it, the first being 1. A savepoint is none. */
export const before = (sql: SqlClient.SqlClient, at: number, act: Effect.Effect<unknown>): SqlClient.SqlClient => {
  let begun = 0
  const hooked = (real: SqlClient.SqlClient): SqlClient.SqlClient =>
    new Proxy(real, {
      get: (target, property, receiver) =>
        property === 'withoutTransforms'
          ? () => hooked(target.withoutTransforms())
          : property === 'withTransaction'
          ? <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            Effect.flatMap(Effect.serviceOption(target.transactionService), (open) =>
              Effect.andThen(Option.isNone(open) && ++begun === at ? act : Effect.void, target.withTransaction(effect)))
          : Reflect.get(target, property, receiver),
    })
  return hooked(sql)
}
