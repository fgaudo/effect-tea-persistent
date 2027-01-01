# Contributing

This repository holds a design, its pure core, and a runtime on SQLite or PostgreSQL. The rules of work, for a person
and for a coding agent alike, are in [`AGENTS.md`](AGENTS.md). This file says where each thing is, and how the
repository is checked.

## Checking a change

```sh
bun install
bun run typecheck
bun test
bun run links
```

`bun test` runs fewer worlds, fewer histories and fewer cases of the property tests than a release, and no spike.
`bun run test:spikes` runs the spikes. `bun run mutations` takes out, one at a time, each check that
[`scripts/mutations.ts`](scripts/mutations.ts) lists, and fails where a test that the mutation names passes without
the check. Some are killed on a server of PostgreSQL alone, which `POSTGRES_URL` names. Without it the run ends by naming
them, unchecked. `bun run test:parallel` runs the same tests in eight processes at once, for a
quicker run while a change is under way. A commit passes `bun test`. `bun run test:release` runs every history and
case, and a step of the roadmap that changes the runtime passes it. [`AGENTS.md`](AGENTS.md) says when each one is
run.

`bun run test:worlds` draws worlds for 50 seconds: histories of three entities of two programs that send to each
other, each played on the runtime and on a rehearsal. It prints the smallest world it finds for each kind of fault,
and fails where it finds one. `bun test` draws some 260 worlds of its own at each run.
[`scripts/worlds.ts`](scripts/worlds.ts) says how to leave out the forms that show an open bug, which `bun test` does,
and how to play one world again.

`bun run test:orders` plays each world on the runtime over SQLite or on a rehearsal, in an order of its fibers that a
seed decides. It prints the seed with the world. The CI runs it with `--without=open`, which leaves out every form that
shows an open bug, so a kind of fault it finds there is a new bug, though maybe not of the commit pushed.

`bun test` runs PostgreSQL on PGlite, which runs one statement at a time on one session. `bun run test:postgres`
runs the storage's tests and the runtime's on a server of PostgreSQL instead, with the tests of
[`src/postgres.test.ts`](src/postgres.test.ts) that only a server with many connections runs. Its role makes and
drops a database for each test, and is a superuser. The CI runs it on Linux, and so can a container. Under
`SCHEDULES=all` it runs every case, as [`nightly.yml`](.github/workflows/nightly.yml) does:

```sh
docker run --rm -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:17
POSTGRES_URL=postgres://postgres:postgres@localhost:5432/postgres bun run test:postgres
```

A host with no container needs no rights to run a server: PostgreSQL's packages unpacked in a folder, `initdb`, and
`pg_ctl` with a port of `127.0.0.1` and `fsync=off`. A test reads the locks of the whole server, so files of tests that
run at once each take a server of their own. On a loaded host a test may pass its time and fail, so look at the load
before the failure.

`bun scripts/newest-effect.ts` installs the newest patch of Effect that the peers take, in place of the pinned one. A user
gets that patch. The tests then run on that patch, as `nightly.yml` has them do, until `bun install --frozen-lockfile` brings the
pinned versions back.

`bun run test:package` packs the library as npm publishes it, with what [`tsconfig.build.json`](tsconfig.build.json)
builds in `dist/`. It installs the archive in two projects outside the repository, one without the optional peer,
typechecks them, and runs a rehearsal and a launch on the Node and the Bun of the host. It needs npm and the network.
It then reads the last release published, by the highest tag of `origin`. Where `stored/` has a file that is newer, and no
migration stands between, that release must open the file, since a server must be able to go back to it.

The site, with the guide, the examples and the API reference, is built into `site/dist/` by a package of its own:

```sh
cd site
bun install
bun run build
```

## Making a release

`version` of [`package.json`](package.json) is that of the release to come, and [`CHANGELOG.md`](CHANGELOG.md) has a
section for it. The section is read by whoever moves from the release before, and has one form:

- Its heading is the version, with `(not published yet)` until the release is made, and then the day.
- A sentence says what the release is about, and the line `**Tables:**` whether it migrates the tables. For a migration
  it gives the time that `createTables` takes on 100,000 entities, on SQLite and on PostgreSQL.
- **Before you update** holds each change that may break an application, a test or an alarm, or that asks for an act.
  **New** and **Fixed** hold the others. A part with no entry is left out.
- An entry says first whom it concerns, then what to do or what changes, and what happened before. An entry links the
  page that tells the rest.
- A section is made of paragraphs, of lists by `-` and of links within the text, and of nothing else of Markdown.
  [`scripts/release-notes.ts`](scripts/release-notes.ts) refuses what it could not turn into the notes of a release on
  GitHub, as a table or a block of code between fences. A test of `src/form.test.ts` runs the same check on every section.

The checks of a release are all those above, with `bun run test:release`, `bun run test:orders`, `bun run mutations`
and, under `SCHEDULES=all`, `bun run test:postgres`.

The owner makes the release, from a clean `main`. First come the push, which starts `ci.yml`, and the nightly
workflow, which the last command starts by hand:

```sh
git push origin main
gh workflow run nightly.yml --ref main
```

GitHub disables the nightly workflow after 60 days with no activity in the repository, and may then refuse to start it.
`gh workflow enable nightly.yml` comes first in that case.

Once every job of both has passed, a commit puts the day in the heading of the changelog, in place of
`not published yet`, and changes nothing else. Its push runs `ci.yml` again. From then on GitHub and the site show the
release as published, so the publication follows as soon as the jobs pass. Where the publication has to wait, another
commit puts `not published yet` back.

npm packs the files as they lie, so the publication is made on the commit that the jobs ran on. `git status -sb` then
names no change, and no commit ahead of `origin`. The tag is the `version` of `package.json`, here 0.2.0. The last command makes
the release on GitHub, whose notes are the section of the changelog:

```sh
npm whoami || npm login
npm publish --ignore-scripts=false
git tag v0.2.0
git push origin v0.2.0
bun scripts/release-notes.ts 0.2.0 > /tmp/notes.md && gh release create v0.2.0 --verify-tag --title 0.2.0 --notes-file /tmp/notes.md
```

Without `--ignore-scripts=false`, an npm set to `ignore-scripts` skips the build, and publishes the `dist/` of an
earlier commit in silence. Such an npm also skips the check that stops the publication where the section still says
`not published yet`. npm validates a version for some minutes before it shows it. Until then
`npm view @fgaudo/effect-tea-persistent version` gives the version before.

The tag says that the release is published. `bun run stored` then refuses to write its file again, and
`bun run test:package` refuses a change of it. The second reads the tags of `origin`, so the tag is pushed at once. The next
change that a user notices raises `version` and opens a section of the changelog.

## The documents

- [`CHANGELOG.md`](CHANGELOG.md): what a user notices from one release to the next, and which release migrates the tables.
  The package holds this file, the site shows it, and the releases on GitHub copy its sections.
- [`docs/guide/README.md`](docs/guide/README.md): the guide for whoever writes a program, on the rental of bikes.
- [`docs/concepts.md`](docs/concepts.md): the pieces of a program, what each call answers, and the life of an
  entity, on one page, with a link to the rule of each in the design.
- [`docs/design.md`](docs/design.md): what the library is for, its model of execution, and what it guarantees at
  each point where the process may die. Its last section, How the runtime keeps it, is for whoever changes the
  runtime.
- [`docs/glossary.md`](docs/glossary.md): the words of the design, each defined once.
- [`docs/open-questions.md`](docs/open-questions.md): what is not decided yet, and what would decide it.
- [`docs/bugs.md`](docs/bugs.md): the bugs open on `main`, numbered, each with the test that fails while it holds.
- `docs/reports/`: the reports of the audits that no step has analysed yet. It is there only while one waits.
- [`docs/roadmap.md`](docs/roadmap.md): the steps from this design to a library, in order.
- [`docs/cluster.md`](docs/cluster.md): a study of Effect Cluster as the runtime meets it, at the last version of
  Effect it names.
- [`spikes/`](spikes): tests of what a dependency does when it runs, at the version pinned and by night at the newest patch of Effect.
- [`stored/`](stored): a database of each release that changed what is stored, as text, for the tests of the next one.
  `bun run stored 0.2.0` writes the file of that release, and refuses one that has its tag.
  [The design](docs/design.md#what-the-storage-writes) says when a change asks for another file.
- [`scripts/`](scripts): the link checker, the runner of the mutations, the trial of the package, and the tools of a move
  of Effect's version, with the one that installs its newest patch, and the notes of a release on GitHub.
- [`site/`](site): the build of the site. The README is its home page, the guide, the concepts, the design, the glossary
  and the changelog are its pages, each example is a page of its README and its files, and the reference is made of the
  doc comments of the three entries of `src/`.

## The modules of `src/`

[`src/program.ts`](src/program.ts) is the one place a program is declared, with its types and the migrations of
its schemas. [`src/machine.ts`](src/machine.ts) is the runtime's semantics as a pure state machine, which property tests
check. The process, in [`src/process.ts`](src/process.ts), runs each event as one transaction that locks the entity,
reads it, steps the machine and writes, through Effect's `SqlClient` and the storage of
[`src/storage.ts`](src/storage.ts). It has two hosts, which decide only when. The runtime, in
[`src/runtime.ts`](src/runtime.ts), runs it with fibers, and `rehearse`, in [`src/rehearse.ts`](src/rehearse.ts), by
hand on a database of SQLite in memory. The process also opens a caller's transaction of rows and entities, and
[`src/door.ts`](src/door.ts) orders the calls and the readings within it. [`src/check.ts`](src/check.ts) steps the activation of every stored
entity with the machine, before a deploy, and writes nothing.
[`src/runtime.worlds.test.ts`](src/runtime.worlds.test.ts) plays drawn worlds of three entities on the runtime and on a
rehearsal, which must show the same, and [`src/runtime.crash.test.ts`](src/runtime.crash.test.ts) kills a
process at each point of the design's crash table. A file that only tests import is named
`<module>.test_<role>.ts`, beside the module whose tests it serves, and no module of the library imports one. A
folder of `src/` beside a module of its name is a group, which a module outside the group imports through that
module alone. Each module is built on the one above it:

```mermaid
flowchart TB
  program["program.ts: program(schemas)(…), with init, update, work,<br/>operations, project, indexes and migrations"]
  machine["machine.ts: the pure machine, from an event<br/>to the next machine and the rows it writes"]
  rehearse["rehearse.ts: a scenario on the process, driven by the test,<br/>over SQLite in memory, of one entity or of a world"]
  testing["testing.ts: the checks of a program's migrations and projections"]
  door["door.ts: the calls and the readings within a transaction of a caller's,<br/>one at a time, and none past its end"]
  process["process.ts: the transaction of each event and what follows its commit,<br/>the transaction of a caller's, a deployment and its handle,<br/>the life of a run, a round of the timers"]
  runtime["runtime.ts: launch and deploy, the fibers of the operations,<br/>the waker of the stored timers and the sweep"]
  telemetry["telemetry.ts: what the runtime records for an operator,<br/>its spans, their links, its metrics and the log of a suspension"]
  check["check.ts: the check of a program against the stored entities,<br/>before its deploy, stepped by the machine, which writes nothing"]
  subgraph storage["the storage"]
    store["storage.ts: the storage of one program, made of its parts"]
    tables["storage/tables.ts: the dialects, the gate every write passes,<br/>the migrations that make every table, each named with effecttea_,<br/>and launch, the number of the newest launch<br/>and the id of the database"]
    entities["storage/entities.ts: entities, entity_keys, mailbox, replies,<br/>answers and waiting, the write of a step, and the outbox,<br/>one row for each step that changes what callers read"]
    projections["storage/projections.ts: projections, their indexes, and the queries"]
    held["storage/held.ts: what the storage of one program holds,<br/>which its modules share"]
    rows["storage/rows.ts: the rows as the runtime writes them,<br/>and the schema of each"]
  end
  db[(SQLite or PostgreSQL)]
  entries["the package's three entries: index.ts, the main one;<br/>index.program.ts, what declares a program;<br/>index.testing.ts, rehearse and the checks"]

  program --> machine
  program --> testing
  machine --> process
  door --> process
  door --> storage
  machine --> telemetry
  telemetry --> process
  telemetry --> runtime
  machine --> check
  check --> storage
  process --> storage
  process --> runtime
  process --> rehearse
  storage --> db
  rehearse --> entries
  testing --> entries
  runtime --> entries
  check --> entries
```

## The examples

Each example in [`examples/`](examples) imports the library by the package's name, as a user does, and runs on the
sources with no build. Its `README.md` says in a paragraph what it shows, and lists its files. The library's own tests run on copies of the examples' programs in
[`src/fixtures/`](src/fixtures), so that a change of an example breaks no test of the library.
