# What lies behind step 76

The step is under Next of the [roadmap](../docs/roadmap.md), and fixes the bugs of 189 to 202 that are still open. This
file holds what the step does not say: the designs dropped, what was chosen, the measures, and what nobody checked.

Five rounds of review read the plan and its prototype on 2026-12-23. The last found no grave fault, and the owner then
let the steps begin. Git keeps the table of the rounds and the brief of the reviewer, in this file at `ccde438`, and
what stood here for the steps done: for step 73 at `96ec5bc`, and for step 75 at `80d334b`.

## The patch

The patch is in [`fourth-hunt/`](fourth-hunt), and applies on the commit of step 75:

```bash
git apply spikes/fourth-hunt/76.patch
```

The fifth round ran `bun run typecheck` and the suite on it, on SQLite and PGlite and on a server, before step 75 was
built.

**What the patch lacks**, and the step adds:

- the sentences of `docs/design.md`, of the guide and of `AGENTS.md`;
- the mutations of its new rules. The patch holds those whose text it moves;
- the tests that the step names and the table below does not;
- a home for its tests, which move to the file of what they hold.

**What fails with the patch applied**, and nothing else does:

- The `test.failing` of each bug that the step fixes, since it passes. The fix makes it a `test`.
- `bun run typecheck` at four places. Two are the test of bug 198 and one is that of bug 197, which must no
  longer compile. The fourth is the case `dropped` of `src/testing.test.ts`, which the step takes out.

`src/runtime.interruption.test.ts` takes 80 s and `src/runtime.worlds.test.ts` 45 s, on `main` too. On a loaded host tests
pass their time and fail. A search of worlds on such a host says that a process hangs. So look at the load before the failure.

The new files of tests:

| File of the patch | What it holds | Step |
| ----------------- | ------------- | ---- |
| `src/runtime.regressions.projection.test.ts` | Two projections that a type cannot refuse, and a class that it does. It fails on `main` | 76 |
| `src/runtime.regressions.checks.test.ts` | What `keyOf` throws. It fails on `main` | 76 |

## What was tried and dropped

A design of this list is not tried again without a new fact. A step reads the lines of its number before it builds. The
last column names the round by whose end the design was dropped. Where it says `1 or 2`, git does not tell them apart.

| Step | What was tried | Why it fell | How it is known | Round |
| ---- | -------------- | ----------- | --------------- | ----- |
| 76 | The check of a message inside the machine's step, for 195 | A message that does not encode was answered `NotFound` or `Suspended`, by what the entity held | The test `flags that do not encode are the caller's defect, at an entity that exists too` | 1 or 2 |
| 76 | `shownOf` that gives out the program's defect, as the other three, for 196 | `reindex` and `check` tell a program's death by the private error. Seven of their tests fail | Run | 1 or 2 |
| 76 | `Projection extends Shown` alone, for 198 | A `Schema.Class` compiled, which `main` refuses. `read` gave an instance with its getters, and the outbox its JSON | `src/runtime.regressions.projection.test.ts` | 3 |

## Chosen so, and no fault

- A send that a runner's fiber left, and that has no reply, fails no act of the test, since its run has ended.
- The address of a `sendFrom` is checked by nothing. A program sees it in `meta.from`, and no behaviour is left undefined.
- The drain of a stopped process waits for the steps under way. The option `drain` bounds the wait.
- An `answer` given up may still be delivered. Its end is a fact of the process once it is recorded, and the next step of
  the entity steps it, on `main` too, as in the runtime.

## Attacked, and held

- **Rounds 1 and 2.** `migrate` by three clients of one SQLite file at once, and by a role that only reads and writes rows.
  The sweep of 600 waits on both dialects, and beside 100 senders. A run on its own fiber within an uninterruptible region,
  with a restart, with no reply, and with a child that never ends. The types of a projection with brands, optional keys,
  defaults, records, recursive and generic schemas. A query by `NaN` or `Infinity`. The joins that step 79 lists, by
  reading.
- **Round 3, run.** The wait for every owner at once, beside 100,000 readings that wait. A launch by a role that only reads
  and writes rows. The forms of a projection again, under the bound `Shown & Json`. Each of 20 new lines taken out. The 208
  mutations. The suite on Effect 4.2.2.
- **Round 3, read.** A chain of at-most-once runs across entities always has one held. No path of `halt` needs a phase that
  it refuses. The order of a restart beside a late step, a send of a run and a restart from a runner. The half of the
  rule on timers: no correct program was found that it refuses and `main` passes.
- **Round 4, run.** On a server of PostgreSQL 18.7: the suite on Effect 4.2.1 and 4.2.2, ten launches at once on pools of
  one connection and of four, launches in two schemas, under `SERIALIZABLE`, and by a role that only reads and writes
  rows. A step that outlasts the drain. 15 closings beside steps that store at-most-once operations. 20,000 readings that
  wait beside a drain. `expire` beside 200 senders that never pause. A run in a region that no interruption reaches, with
  a reply, with none, and with a restart. Each line of the new rule on timers, taken out.
- **Round 4, read.** The classes of the table, and the joins of step 79.
- **Round 5, run.** The three files of step 82 alone on `main`, and each rule they hold, taken out. Runs that a timeout, a
  restart, a crash or a region with no interruption cuts, and a runner that restarts the world. A sweep of 3,000 waits
  behind 20,000 live ones. Fifteen forms of a projection's schema. 963 worlds and 5,014 orders.
- **Round 5, read.** A drain beside steps that store an at-most-once operation as it ends. The joins of step 79.

## A server of PostgreSQL

PGlite has one session, so what two sessions do to each other shows on a server alone. A server needs no rights on the
machine: the packages of PostgreSQL unpacked in a folder, `initdb`, and `pg_ctl` with a port of `127.0.0.1` and
`fsync=off`. `POSTGRES_URL` then names it, as `CONTRIBUTING.md` says. The files run in groups at once, each group on a
cluster of its own, since a test reads the locks of the whole server. Four groups take about 70 s.

## Step 76: the checks of a program

- `offered` encodes each time, and does not keep what it encoded. A message changed after a send is then still refused,
  as on `main`, though the design says that no message is mutated.
- **198.** The type refuses `Schema.NumberFromString`. It lets through a union of it with a number, and
  `Schema.StringFromBase64`. The check in `shownOf` costs 34 ms against 29 ms on a projection of 5,000 rows. Brands,
  optional keys, defaults, records, recursive and generic schemas compile and run as on `main`.

## What was checked, and what was not

- On the last form of the prototype: the suite, the examples, 963 drawn worlds, 5,014 orders of the fibers and the 208
  mutations, with no fault but those above. The fourth round took out 13 lines of the rule on timers and of the wait of a
  world, in turn, and the fifth the six it wrote or moved. A test failed for each.
- One search of orders said that a process hangs, while the mutations and the spikes ran beside it. From the same seed, in
  as many processes, 5,172 worlds showed nothing, and neither did the world it printed, in 40 orders.
- On a server of PostgreSQL: the same suite, on Effect 4.2.1, at each patch. The form before the fifth round ran on 4.2.2
  too. On `main`, with the tests of step 82 mended, every test passes but one on a log, which step 74 mended.
- Never run: SQLite 3.46.1 beside the whole library, PostgreSQL 17, which the CI has, and `@effect/platform-bun`,
  `@effect/platform-node-shared` and `@effect/sql-sqlite-node` at 4.2.2.
- Read, and not tested: no path needs a phase that `halt` now refuses, a drain needs no count, and a state gives the order
  of its timers, so that the rule on timers needs no key beside it.
- Not built: the joins of step 79, and what a patch lacks, as The patches says.
