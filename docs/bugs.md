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
- A bug found is added at the end, under the next number. The next number is 129.

## The list

- **125. The test of two runtimes on one file fails where the two processes step by fewer turns.** `two runtimes on
  one file lose no step` of `src/runtime.processes.test.ts` expects the steps to pass from one process to the other
  more than twice. The count depends on how the host schedules the two processes. On 2026-12-06 it was 2 in two runs
  of four on a clean checkout, under Bun 1.4.5, and the test failed, though no step was lost. The test passes or
  fails by the host, so no `test.failing` holds it. The fix makes the two processes overlap by construction, as a
  first process that waits for the second one's first reply before each of its sends, or asserts the count of the
  desk alone and leaves the turns to a spike.
- **126. The waker dies on a due timer of a row no migration reads, and no timer of its program fires again.** A
  process that runs a version before, or one that dropped a migration, fires the due timers of its program by id. The
  fire of an entity whose row a version the program does not have wrote dies in `load`, and `waking` catches only the
  failures of the database. So the defect ends the deployment's waker, nothing is logged, and no timer of the program
  fires again in the process, though `docs/design.md` says the process serves the rest. The `test.failing` `a due
  timer of a row of a version the program does not have stops no other timer of the program` of
  `src/runtime.versions.test.ts` holds it. A fix that catches the defect in `waking` would read the row again every
  `retry` for ever, so the fix decides first how the waker passes over such a row.
- **127. A run of `src/runtime.test.ts` hung past five minutes once, under the load of eleven other runs.** On
  2026-12-13 `bun run mutations --discover` ran each file of the tests in twelve copies at once, and the file hung
  under a mutation that changes nothing it sees, though the same file under the same mutation passes alone in a
  minute. Which test hung is not known, since a process killed loses what it printed into a pipe. The host decides
  whether the hang comes, so no `test.failing` holds it. The fix finds the test, as by running the file under load
  with `--timeout` and its output on a file, and makes it end whatever the host's speed, as the test of `inspect`
  that waited on the real clock was made to by step 20.
- **128. A run of `bun run test:postgres` on PGlite failed one test once, the first run after Effect moved to 4.2.1.**
  On 2026-12-14 the run reported 1 fail of 216, right after `bun install` moved `@electric-sql/pglite` to 0.5.17.
  Which test failed is not known, since only the tail of the output was kept. Three more runs of the script, and six
  runs of `src/runtime.processes.test.ts` alone, where bug 125 fails, all passed. The host decides whether the failure
  comes, so no `test.failing` holds it. The fix finds the test, as by running the script in a loop with its output on
  a file, and then either joins it to bug 125 or makes it end the same way on any host.
