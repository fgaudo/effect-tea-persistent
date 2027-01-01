# effect-tea-persistent — guide for coding agents

This repository is a library, with its design, its pure core and its runtime on SQLite or PostgreSQL. Read
[`README.md`](README.md), then [`docs/design.md`](docs/design.md), with
[`docs/glossary.md`](docs/glossary.md) at hand. What to do next is the first step of
[`docs/roadmap.md`](docs/roadmap.md). [`docs/review-2026-11.md`](docs/review-2026-11.md) says why the work started
again from the pure core, and what the owner chose then. The review calls the owner the maintainer.

## Deciding

The owner leaves the decisions of the project to the agent that does the work, and keeps the kinds listed below.
A decision is not put to the owner because it is hard, or because it breaks something. The agent takes it by the
values of this section, says it in one line in the report of its step and in the commit, and the owner may undo it.

### The values, in order

When two of them pull apart, the higher one wins. When the lower one would lose much, look first for a third design,
changing a rule of the design or the API if that is what it takes.

1. **Correct.** Every behaviour is defined, and nothing fails in silence.
2. **Misuse is impossible by construction.** Only a misuse that leaves the library's behaviour undefined needs a
   refusal: one that only exposes users to their own bugs is allowed. A refusal comes from the types or the shape of
   the API first; where they cannot give one, from a defect as the program enters (`deploy`, `rehearse`); last, from
   a rule that nothing checks, listed in `docs/design.md`, under "What is left to you". Two things are axioms, never
   checked: the functions of a program are pure, a state is never mutated.
3. **The public API is small, clear and symmetric.** Few concepts. One word for each concept, and one concept for each
   word: `docs/glossary.md` is the dictionary. A name says what the thing is to a user, the same role has the same
   form, and a thing is done one way. Users judge the library by its API first.
4. **The design is coherent and pure.** A concept is treated alike wherever it appears, and has a module of its own.
5. **The implementation is simple.** Fewer mechanisms, less code, fewer premises. A premise is a fact about a
   dependency that a rule rests on, held by a spike.
6. **It is fast enough.** A cost in memory or in time that grows with no need is a bug, and counts as 1. Anything else
   is optimized only once it is measured, and never at the cost of 3.
7. **It is cheap to keep.** Documents, tests, tools and procedures serve the values above. One that costs more than it
   protects is cut, and a rule added removes or merges another, or says why it cannot.

### What may change

Everything but this section may change when the change ranks higher by its values: a rule of `docs/design.md`, a rule of
this file but Budgets and the rule on audits, a rule of a skill, a name or a shape of the API. Before 1.0 a breaking
change is welcome where it makes the API right.

### What the owner decides

- Whatever leaves this machine: a push of commits or tags, an issue, a pull request, a release or a comment, on
  GitHub or anywhere else, a message to anyone, and publishing to npm. Commits and tags stay local, and the owner
  pushes them.
- What the project is: its purpose and its users, a dependency or a peer added or removed, a new bridge to a system
  outside the library, as a database, its licence, and 1.0.
- The model and the effort of a step that analyses the report of an audit.

### How a decision is taken and kept

- A decision is written where the next agent looks: a line of the step's report, a line of its commit's body, and the
  sentence of `docs/design.md` it changes, with its reason beside it.
- A decision is not reopened without a new fact: a bug, a user's report, a change of Effect, or an argument the
  decision did not weigh. The commit that reopens it names the fact.
- A decision the owner undoes is written beside its rule in `docs/design.md`, with the owner's reason.
- What is the owner's is asked as one question, under "For the owner" of `docs/open-questions.md`, in the form
  that section gives. The step that waits for the answer says so in the roadmap, and the work goes on with the next
  step that does not wait. A step that analyses a report asks for its level in the roadmap alone, and no other step
  begins before it is done.

## A run with no one to ask

The workflow [`.claude/workflows/roadmap.js`](.claude/workflows/roadmap.js) does the open steps of the roadmap in
their order, and asks no one. An agent does a step on the model and effort the step names. An agent that did not
write the step then reviews its commits against the step's "It is done when", the checks and the values, before the
next step begins. Opus reviews at `high`, and at `xhigh` a step that the roadmap marks a hard design, before the steps
that build it. A finding is mended by a new commit and reviewed again. The run stops when a step is not done by its
third agent or fails its third review, or when no open step can be done without the owner.

## The rules of work

- **One specification, kept true.** `docs/design.md` says what holds. A commit that changes a behaviour changes its
  sentence in the same commit. Why a rule holds is a sentence beside the rule. There are no notes beside it.
- **A promise is chosen, never read off the code.** A sentence of the contract, which is `docs/design.md` before How the
  runtime keeps it, the README and the guide, promises what the owner chose, what follows from a choice or a value, or
  what serves a use that makes sense for a user, with its reason beside it. A feature that makes sense is taught where
  no page names it, never removed for that. A corner no user builds on gets no sentence and no bug, and a fix that meets
  one says it in a comment of the code, beside the test that holds it.
- **A rule the code keeps has a test that fails without it.** A fact about a dependency that a rule rests on has a
  spike. Each check of `src/machine.ts`, and each region, lock and fork of `src/process.ts` and `src/runtime.ts` that a
  rule rests on, has a mutation in `scripts/mutations.ts` with the tests that fail under it. A commit that changes one
  of the three passes `bun run mutations`, with a server in `POSTGRES_URL` for those it names as unchecked, and mends in the list a text it moved, as a test of `src/form.test.ts` checks.
- **Removing comes first.** A change asks what it can take out before it asks what to add. An edge case is refused
  where it enters, before it is given a mechanism. One job has one mechanism.
- **An export earns its place, and one in doubt stays out.** A name added after the release costs a user nothing, and one
  renamed or taken out costs each user an edit. A value says what its user could not write as plainly without it, or is
  the one place of a rule of the library. A type is exported where a user writes it, or needs its name to understand
  what an export takes or gives. A helper that only computes a type stays inside. `surface` of `src/form.test.ts` lists
  the names, and a commit that changes the list says why.
- **Budgets.** The process with the runtime and the storage, this file, the design and the roadmap each stay under a
  number of lines, which `budgets` of `src/form.test.ts` holds. A change that does not fit first takes out what serves
  no more. It then raises the number, and never cuts an explanation that a reader needs only to fit. Its commit says in
  a line what the lines buy.
- **What a release gave its users changes only as the README's [Status](README.md#status) says.** A change that a user
  notices has its line of [`CHANGELOG.md`](CHANGELOG.md) in the same commit. The first one after a release raises
  `version` of `package.json`, by a minor where it breaks a program or migrates the tables, and else by a patch. A
  migration that was published stays as it is, with its file of `stored/`. A section of the changelog has the form that
  [`CONTRIBUTING.md`](CONTRIBUTING.md#making-a-release) gives, and a release is made as it says.
- **No feature while more than ten bugs are open.**
- **What a session finds is a failing test, a bug of `docs/bugs.md`, a question of `docs/open-questions.md` or a
  step of the roadmap.** A finding is never left in the chat alone, nor in a report other than an audit's.
- **An audit collects, and decides nothing.** An audit looks for what is wrong or missing in the library. The skills
  [`bug-hunt`](.claude/skills/bug-hunt/SKILL.md), [`promise-reading`](.claude/skills/promise-reading/SKILL.md) and
  [`guide-reader`](.claude/skills/guide-reader/SKILL.md) are audits, and so is a trial of the library. A review of what
  a step itself wrote is no audit, as a reader's check of its new page: whoever wrote it mends it.
  - The session that runs an audit fixes no bug, adds no test, changes no promise and plans no fix, whatever Deciding
    says. It checks each finding, and writes all of them in a report in `docs/reports/`. A finding it holds false stays
    in the report, with the reason, since to discard is to decide.
  - It mends by itself only a typo, a broken link, or a wrong name or path in a document. It never touches the code, a
    test or the meaning of a promise. In doubt, it writes the finding in the report.
  - An audit is done once its report is committed, whatever the report holds. The same commit puts first in the
    roadmap a step that analyses the report, and that waits for the owner to name its model and effort.
  - The step that analyses the report decides each finding, plans the steps that it needs, and deletes the report.
- **A step under way can be continued by a session that knows nothing of the one before it.** Before a session stops
  inside a step, the step in the roadmap names the parts done and the part next, and what only the conversation held
  is written there: a premise found, a test still red, a choice the owner made in chat.

## Prose and commits

- All code, comments, identifiers, commit messages and `.md` files are in **English**.
- A commit made with an AI agent ends with an `Assisted-by: <model>` trailer, never `Co-Authored-By`.
- Work is committed on `main`, with no branch first, and stays local until the owner pushes it. A branch is only for
  a session that works beside another one.
- A commit message stays short: a subject line of at most 72 characters in the imperative, and a body only for what
  the diff cannot say and for the decisions of the step, a line each.
- A commit's subject starts with the module or area it changes, then a concrete action:
  `runtime: interrupt children when a run ends, without yielding`. The area is a module's path under `src/` without
  its extension, as `runtime/loop` for a module in a folder, or `docs`, `examples`, `spikes` or `scripts`. A commit
  across several modules of a group names the group, and a commit across several areas names the one it is about.
- Prose states its conclusion first, one sentence per idea, without chains of subordinate clauses. This holds for
  `.md` files, comments and commit bodies.
- Every document and comment is written for a person who reads it for the first time, and is understood on one
  reading. A pronoun, `one` or `its` names something in the same sentence. A sentence held together by a colon and a
  dash is two sentences. A noun left out for the reader to supply is written.
- A page of the guide is checked by a reader who has not seen the code, as the skill `guide-reader` says.
- A comment stands where the code alone does not say why: a wait, a lock, a fork, an order of statements that
  matters, a guard against a case a reader would not think of. It says what the code keeps and why, in a sentence.
  A line a reader understands from its names gets none.

## Code and tests

- The examples import the library as a user does, by the package's name and its entries:
  `@fgaudo/effect-tea-persistent`, `@fgaudo/effect-tea-persistent/program` and
  `@fgaudo/effect-tea-persistent/testing`. The `paths` of `tsconfig.json` resolve each to its file of `src/`, so
  the examples run on the sources with no build. The `exports` of `package.json` resolve each to what `tsc` builds of
  that file in `dist/`, which a user installs. A module that declares a program imports from
  `@fgaudo/effect-tea-persistent/program`, which reaches no module of Node. When the design changes, the code, its
  tests and the examples change with it, and `bun run typecheck`, `bun test` and `bun run links` pass.
- `bun run test:package` packs the library, and installs and runs the archive outside this repository, on Node and on
  Bun. It has the last release published open a newer file of `stored/`. A commit that changes `package.json`, a
  `tsconfig`, what an entry imports or a file of `stored/` runs it.
- The library's tests run on programs of [`src/fixtures/`](src/fixtures), copied from the examples once. They import
  no example, so that a change of an example breaks no test of the library, as a test of `src/form.test.ts` checks.
- A file that only tests import is named `<module>.test_<role>.ts`, beside the module whose tests it serves, as
  `src/runtime.test_shared.ts`. `bun test` runs no such file, and no module of the library imports one.
- Before code adds a helper, a data structure or a coordination of fibers, it looks in `node_modules/effect/src` for
  a module that does the same, `@stability unstable` ones too, and uses it. Code written by hand beside such a module
  says in a comment what the module does not do. An unstable module that `src/` does not import yet is a premise:
  the commit that first imports it adds the spike of what the code rests on in it.
- [`src/machine.ts`](src/machine.ts) is the runtime's semantics. A rule it adds or changes changes its sentence of
  `docs/design.md`, and [`src/machine.test.ts`](src/machine.test.ts) has a test that fails without it.
- A history of [`src/machine.test_histories.ts`](src/machine.test_histories.ts) that fails is played again by the
  `HISTORY_SEED` and `HISTORY_PATH` it prints. One that showed a bug joins `fixed` there. A world that `bun test` or
  `bun run test:worlds` prints joins [`src/runtime.worlds.test.ts`](src/runtime.worlds.test.ts). An order
  that `bun run test:orders` prints becomes a test that a gate decides, and never one by its seed.
- A spike is a test in `spikes/`, run by `bun run test:spikes` and by a job of the CI, never by `bun test`. It
  checks what a rule rests on, never a detail of a version, so a move of Bun or Effect fails it only where that fell.
- A fact about Effect is looked up first in the JSDoc of the pinned version, and a promise of a stable API there is
  trusted within the major. Effect 4's repository is [`Effect-TS/effect`](https://github.com/Effect-TS/effect), not
  `effect-smol`. A dependency is never changed by hand, in `node_modules`, in bun's cache or by a patch.

## Pins and the CI

- Bun is pinned by `packageManager` in `package.json`, and the workflow installs that version but in the job of the
  package. A move of Bun runs the spikes.
- The lowest Node is 22.19, the lowest that Effect's own package for Node takes. The lowest Bun is 1.4, the first that
  has `node:sqlite`, which a rehearsal runs on. The tests of `src/` run on Bun alone, since of the platform `src/`
  imports `node:crypto` and a client of Effect alone, and the package is tried on Node too. A bug that Node alone shows
  would reopen this.
- A move of Effect's version follows [`.claude/skills/upgrade-effect/SKILL.md`](.claude/skills/upgrade-effect/SKILL.md).
- The workflow [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs the checks on Linux on every push and pull
  request: `bun audit`, `bun run typecheck`, `bun run links`, and the audit and the build of the site. It runs
  `bun test` in four jobs, each with `--shard`, and jobs of their own run `bun run test:package` on the lowest Node
  and Bun, `bun run test:spikes`, `bun run test:orders` and `bun run test:postgres` on a container of PostgreSQL, since
  PGlite hides what a pool does.
- The workflow [`.github/workflows/nightly.yml`](.github/workflows/nightly.yml) runs each night, and by hand before a
  release. At the pinned versions it runs `bun audit`, `bun run test:release`, and every case on the server. At the
  newest patch of Effect that the peers take, which `scripts/newest-effect.ts` installs, it runs the typecheck,
  `bun test`, the spikes and `bun run test:postgres`. `src/form.test.ts` checks the commands of both.
- A change of the storage or of the runtime runs `bun run test:postgres`, or its report says that the job is owed at
  the push. The session after a push reads the jobs of `main` by `gh run list`, and first mends any that did not pass.
  A session that begins a step reads the last run of `nightly.yml` too, and first writes down a failure as a finding.
  Where it is over two days old, `gh workflow list --all` says if GitHub disabled it, for the owner to enable again.

## The documents

- A word the design gives a meaning of its own is defined once, in [`docs/glossary.md`](docs/glossary.md). A change
  that adds, renames or drops such a word changes the glossary in the same commit.
- Four diagrams show the design: an entity's loop in [`README.md`](README.md), the same loop whole under A program in
  [`docs/design.md`](docs/design.md), the life of an entity in [`docs/concepts.md`](docs/concepts.md), and the
  modules of `src/` with the storage's tables in [`CONTRIBUTING.md`](CONTRIBUTING.md). A change that adds, removes or
  renames a piece a diagram shows changes that diagram in the same commit.
- The design follows effect-tea's Guide (`README.md` of `github.com/fgaudo/effect-tea`) wherever the Guide applies.
  `docs/design.md` says where a server departs from it, and why.
- The site is built by [`site/build.ts`](site/build.ts) with TypeDoc, pinned in `site/package.json`. A warning of
  TypeDoc fails the build, so every export of the three entries has a doc comment that says what it takes and gives.
  An inferred name no declaration holds is excused in `site/typedoc.json`, and an export never is. A change of
  `src/`, of the guide or of an example builds the site before it is committed. The workflow
  [`.github/workflows/docs.yml`](.github/workflows/docs.yml) deploys the site from `main` once `ci.yml` passes.
- Each example has a `README.md`: its title, a paragraph on what it shows, and a line for each of its files. The
  site's page of an example is that README, followed by its files.
- A block of TypeScript of the guide or of the README is code of an example, cut at elisions. The test
  `the guide's code is found in the examples, part by part` in `src/form.test.ts` checks it.
