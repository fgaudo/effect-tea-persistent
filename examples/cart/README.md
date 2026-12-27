# A cart

A cart whose lines reserve their stock. It shows **a list of items inside an entity**, each with work of its own. A
line is a value of the cart's state, since the checkout sells every reserved line in the step that takes it. The
work of each line is under a key with a parameter, the line's article. A reserved line that is removed releases its
stock first, and leaves the cart with the release's answer. When an article is recalled, a query of the application finds
the carts that hold it.

- [`cart.ts`](cart.ts): the cart, with its lines, its keys with a parameter and its runners.
- [`recall.ts`](recall.ts): the carts that hold an article, found by the application's own SQL.
- [`scenarios.test.ts`](scenarios.test.ts): the cart's scenarios, rehearsed, each line's work named by its article.
- [`recall.test.ts`](recall.test.ts): the search of the carts by an article, on SQLite and on PostgreSQL.

The guide's page on [items](../../docs/guide/items.md) is written on this example.
