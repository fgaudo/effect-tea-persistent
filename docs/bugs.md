# Bugs

The bugs open on `main`, by number. A document cites a bug by its number, as `bug 96`. A number is never given
again, so a bug that leaves this file leaves a gap in the list. Git keeps the bugs that left, and the tag
`pre-restart` keeps the list as it was before the restart.

## How a bug is kept

- Each bug has a `test.failing` on `main`, named in its entry, so that `bun test` passes while the bug holds and fails
  once a change fixes it. The fix makes that test a `test`.
- The agent that fixes a bug chooses its fix by the values of [`AGENTS.md`](../AGENTS.md), and says the choice in a
  line of the commit.
- A bug fixed leaves this file in the commit of its fix. A bug whose piece of the library goes leaves with it.
- A bug found is added at the end, under the next number. The next number is 135.

## The list

- **134. A role that may only read and write rows deploys no program with an index, on PostgreSQL.** A deploy runs
  `CREATE INDEX IF NOT EXISTS` for each index of its program, in `indexed` of `src/storage/projections.ts`.
  PostgreSQL refuses the statement to a role that does not own the table, even where the index exists, so the deploy
  dies with `must be owner of table effecttea_projections`. The test is `on PostgreSQL a role that may only read and
  write rows deploys a program with an index its owner made` of `src/runtime.postgres.test.ts`.
