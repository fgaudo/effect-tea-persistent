# A lease

Rooms let by contract. A contract is a row of the application, which its own queries read, and the room and the lease are
entities. The office signs a contract in one `runtime.transaction`, so a room that is let already leaves no row. It signs
two contracts, or adds the rooms of a floor, all together or not at all. A query of the application joins the contracts
with what the leases show, and finds those that still run. The contracts the company had before its entities are loaded
a page at a time. One whose end has passed ends at once, and one that cannot be loaded is written in a table of problems.
The tenant changes the code of the door at any time, so the lease shows **a value that changes while another entity is
being told it**: the state holds the code the lock is being told, and tells the last one afterwards.

- [`room.ts`](room.ts): the room, vacant or let.
- [`lease.ts`](lease.ts): the lease, until its end.
- [`office.ts`](office.ts): the office's boundary, which signs contracts, lists those that run, adds rooms and loads the
  contracts of before.
- [`scenarios.test.ts`](scenarios.test.ts): the lease and the room rehearsed, alone and together.
- [`office.test.ts`](office.test.ts): the boundary and the lease it created, rehearsed in a world, and the loading on the
  runtime. The list of the contracts that run is tested on SQLite and on PostgreSQL.

The guide's page on [rows and entities together](../../docs/guide/rows.md) is written on the boundary, and its
[first page](../../docs/guide/README.md#a-value-that-changes-while-it-is-told) shows the lease.
