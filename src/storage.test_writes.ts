/**
 * The storage as the tests write to it by hand: each write is a transaction of its own through the gate, as an owner's
 * is, which no launch replaces.
 */
import * as Effect from 'effect/Effect'
import type { SqlClient } from 'effect/sql'
import type { Program, Types } from './program.ts'
import { batch, type Storage, storage, type Writer } from './storage.ts'

export const writable = <T extends Types>(
  program: Program<T>,
  sql: SqlClient.SqlClient,
  outbox: boolean = false,
): Storage<T> & Writer<T> => {
  const store = storage(program, sql, outbox)
  const through = <A>(write: (to: Writer<T>) => Effect.Effect<A>) => Effect.orDie(store.writing(Infinity, null, write))
  return {
    ...store,
    keepAnswer: (...given) => through((to) => to.keepAnswer(...given)),
    write: (...given) => through((to) => to.write(...given)),
    indexed: through((to) => to.indexed),
    reindex: (ids) => through((to) => to.reindex(ids)),
    expire: (at) => through((to) => to.expire(at)),
  }
}

/** A page of `reindex` past the id `after`, as `Handle.reindex` takes it, and the id the next begins past, or null. */
export const reindexed = <T extends Types>(store: Storage<T> & Writer<T>, after: string) =>
  Effect.flatMap(store.entities(after), (found) => {
    const ids = found.map(({ id }) => id)
    return Effect.map(store.reindex(ids), ({ written, failed }) =>
      ({ written, failed, next: ids.length < batch ? null : ids[ids.length - 1]! }))
  })
