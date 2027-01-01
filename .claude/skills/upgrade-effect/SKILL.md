---
name: upgrade-effect
description: Move the version of Effect that @fgaudo/effect-tea-persistent is pinned at, with every @effect/ package and the drivers of the databases — what is pinned together, how the promises and the sources of two versions are compared, which spikes and tests run, and which documents name the version. Use when a step of the roadmap moves Effect, or when a bug or an API needs a newer Effect.
---

# A move of Effect's version

The rules of the library rest on facts about Effect. A move finds each fact that the new version changed, before the
version is pinned. [`AGENTS.md`](../../../AGENTS.md) says what counts as a premise and what a spike checks.

## The packages

`effect` and every `@effect/` package of `package.json` are pinned at one version, the drivers `@effect/sql-pg` and
`@effect/sql-pglite` among them, in `devDependencies`. A peer takes a tilde of the version pinned. A user then
gets the patches of that version, and a new minor, where Effect may change an unstable module, by a release of the
library. A test of [`src/form.test.ts`](../../../src/form.test.ts) checks both. `@electric-sql/pglite` is pinned at the
version that `@effect/sql-pglite` takes, so that the tests and the driver share one copy.

## The steps

1. **Compare the promises.** `bun scripts/compare-docs.ts <old> <new>` compares the JSDoc of the declarations that the
   rules rest on, and the sources of a few modules whole.
   - A promise taken away, or a source that changed under a rule, is read against the rule before anything is pinned.
   - A promise added may take a spike out. The declaration then becomes `stable` in the ledger of the script.
2. **Read Effect's release policy again**, `.agents/skills/changesets/authoring.md` of
   [`Effect-TS/effect`](https://github.com/Effect-TS/effect), and note a change in the comment that opens
   `scripts/compare-docs.ts`.
3. **Pin the packages**, and run `bun install`.
4. **Run the checks**: `bun run typecheck`, `bun run test:spikes`, `bun test`, `bun run test:release`,
   `bun run test:postgres` and `bun run test:package`. A spike that fails says which rule lost its ground. A spike
   that asserted a detail of the old version is written again to assert the premise alone.
5. **Read the bugs and the questions that wait for a release of Effect**, in
   [`docs/bugs.md`](../../../docs/bugs.md) and [`docs/open-questions.md`](../../../docs/open-questions.md). A
   workaround whose comment names a fix that the new version holds is taken out.
6. **Name the new version** where a text names the old one: the Status of the [`README.md`](../../../README.md), as the
   lowest that the package takes, its commands under Installing it, `docs/open-questions.md`, and the spikes whose first
   comment names it, once they pass. The roadmap names the version that mends bug 200, which does not follow the pin.

[`docs/cluster.md`](../../../docs/cluster.md) is not read again at a move while no code uses Cluster. The study names
the last version it was read at, and the step that brings Cluster back reads what changed since.

A move to a new major also reads every rule that rests on Effect again, since a stable API keeps its promises within a
major alone.

## What a move asks of the users

A user holds a release of the library, whose peers are a tilde of the version it was made on.

- **A patch of Effect reaches a user with no release**, so no move is needed for it alone. The workflow
  `nightly.yml` runs the tests at the newest patch, and a failure there is a lead for a move. A move to a patch raises
  the lowest that the next release takes. A patch of the library may do that, and its section of the changelog says so.
- **A minor of Effect reaches a user by a minor of the library alone.** The user moves `effect`, the drivers and the
  library together. So the change is the first entry of **Before you update** in its section of
  [`CHANGELOG.md`](../../../CHANGELOG.md), with the versions to install.
- **The tables follow no version of Effect.** A move that changes what is stored is a migration of the tables, as
  [the design](../../../docs/design.md#what-the-storage-writes) says. `bun run test:package` has the last release published
  open the new file of `stored/`, on the Effect of its own `bun.lock`.

## The commit

The commit holds the pins, `bun.lock` and what the move changed. Its body says what the comparison found, whether the
release policy changed, and which bug or question the move closed.
