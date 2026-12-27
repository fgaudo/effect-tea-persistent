/** An article is recalled: the carts that hold it are found by the application's own SQL, over what the carts show. */
import * as Effect from 'effect/Effect'
import { SqlClient } from 'effect/sql'
import { cart } from './cart.ts'

/** The ids of the carts that hold the article or were sold it. */
export const cartsWith = Effect.fnUntraced(function*(sku: string) {
  const sql = yield* SqlClient.SqlClient
  // Each line of a cart is a row of its own beside the cart's.
  const lines = sql.onDialectOrElse({
    pg: () => sql`jsonb_array_elements(CAST(shown.projection AS JSONB) -> 'lines') AS line(value)`,
    orElse: () => sql`json_each(shown.projection, '$.lines') AS line`,
  })
  const found = yield* sql<{ id: string }>`
    SELECT shown.id FROM effecttea_projections AS shown CROSS JOIN ${lines}
    WHERE shown.name = ${cart.name} AND line.value ->> 'sku' = ${sku}
      AND line.value ->> 'status' IN ('Reserved', 'Sold')
    ORDER BY shown.id`
  return found.map(({ id }) => id)
})
