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
- A bug found is added at the end, under the next number. The next number is 130.

## The list

- **127. A run of `src/runtime.test.ts` hung past five minutes once, under the load of eleven other runs.** On
  2026-12-13 `bun run mutations --discover` ran each file of the tests in twelve copies at once, and the file hung
  under a mutation that changes nothing it sees. The same file under the same mutation passes alone in a minute.
  Which test hung is not known, since the discovery dropped what a hung file printed. The discovery keeps that
  output since 2026-12-14, and Bun prints there a test that waits past its time. A test that outlives its time does not keep the process alive,
  as a run with `--timeout` of 5 to 1,500 milliseconds shows. On 2026-12-14, 92 runs of the file, up to twelve at
  once, and three discoveries with twelve jobs did not hang. The host decides whether the hang comes, so no
  `test.failing` holds it. The fix waits for the discovery to name the test, and makes it end whatever the host's
  speed.
