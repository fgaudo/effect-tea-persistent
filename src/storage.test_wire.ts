/**
 * A server of PostgreSQL that drops a connection at a word, for the tests of a failure that passes. It is PGlite
 * behind the driver of a server: the driver writes PostgreSQL's protocol to a stream, and the stream gives it to PGlite.
 * So a test drops a connection as a network or a server does, with the driver's own errors, where no server runs.
 */
import { PGlite } from '@electric-sql/pglite'
import { PgClient } from '@effect/sql-pg'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { SqlClient } from 'effect/sql'
import { Duplex } from 'node:stream'
import { copied } from './storage.test_databases.ts'

/**
 * How a connection ends at a statement: `Unsent` before the server is given it, `Unanswered` once the server has run it
 * and before its answer, and a code with the error a server gives as it ends a session, before it runs the statement.
 * `answered` ends the session once the client has the answer, with no statement under way.
 */
export type Drop = 'Unsent' | 'Unanswered' | Readonly<{ code: string; answered?: true }>

/** What the server does with a statement, or with the start of a session, whose text is `startup`. */
export type Dropping = (text: string) => Drop | undefined

/** One message of the protocol: its tag, the length of what follows, and its body. */
const message = (tag: string, body: Uint8Array) => {
  const framed = Buffer.alloc(5 + body.length)
  framed.write(tag, 0, 'latin1')
  framed.writeInt32BE(4 + body.length, 1)
  framed.set(body, 5)
  return framed
}

const refused = (code: string) =>
  message('E', Buffer.from(`SFATAL\0VFATAL\0C${code}\0Mthe server ended the session\0\0`, 'latin1'))

/** The answer to the start of a session: it is authenticated, its key is 0, and it is in no transaction. */
const started = Buffer.concat([message('R', Buffer.alloc(4)), message('K', Buffer.alloc(8)), message('Z', Buffer.from('I'))])

const connection = (pg: PGlite, dropping: Dropping): Duplex => {
  let open = false
  const stream: Duplex = new Duplex({
    // The end of what the server writes closes the stream, as it closes a socket.
    allowHalfOpen: false,
    read: () => {},
    write: (chunk: Buffer, _encoding, written) => {
      const text = open ? chunk.toString('latin1') : 'startup'
      const drop = dropping(text)
      const answer = async () => {
        if (typeof drop === 'object') {
          if (drop.answered === true) {
            stream.push(await pg.execProtocolRaw(chunk))
            // The driver reads the answer whole before the end, and not in one chunk with it.
            await new Promise((resolve) => setImmediate(resolve))
          }
          stream.push(refused(drop.code))
          stream.push(null)
          return
        }
        const answered = drop === 'Unsent' ? null : open ? await pg.execProtocolRaw(chunk) : started
        open = true
        if (drop === undefined) stream.push(answered)
        else stream.destroy()
      }
      answer().then(() => written(), written)
    },
    // A server rolls back the transaction of a session that ended.
    destroy: (error, destroyed) => void pg.exec('ROLLBACK').then(() => destroyed(error), destroyed),
  })
  return stream
}

/** A client of a new database behind `dropping`, on one connection, which it opens again once the one before dropped. */
export const droppedBy = (dropping: Dropping): Layer.Layer<SqlClient.SqlClient> =>
  Layer.unwrap(Effect.map(
    Effect.acquireRelease(Effect.promise(async () => PGlite.create({ loadDataDir: await copied() })), (pg) => Effect.promise(() => pg.close())),
    // No statement is prepared, so that each one is written with its text.
    (pg) => PgClient.layer({ stream: () => connection(pg, dropping), maxConnections: 1, prepare: false }),
  )).pipe(Layer.orDie)
