# A transfer

An account that pays money into other accounts. It shows a program that **sends to its own kind**, and two entities
that send to each other at once: a step never waits for another entity, so neither account blocks the other. Money
leaves the balance in the step that stores the payment. A crash while the receiver takes it moves nothing twice, and
a payment to an account that does not exist comes back. The return type of the runner is written, which TypeScript
asks of a program that sends to itself, or to one that sends back.

- [`account.ts`](account.ts): the account.
- [`scenarios.test.ts`](scenarios.test.ts): the scenarios, rehearsed in one world.
