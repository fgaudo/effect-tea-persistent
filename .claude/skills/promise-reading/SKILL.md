---
name: promise-reading
description: Read what @fgaudo/effect-tea-persistent promises against its tests — readers that change no file list each sentence that says what the library does, in docs/design.md before "How the runtime keeps it", in README.md, in docs/guide/ and in the doc comments of the three entries, and name the test that fails if the sentence is false. The session writes what they find in a report, and a later step decides what becomes of a sentence with no test, and of one false of the code. Use before a release, over what changed since the last reading, or when the owner asks whether the tests hold what the documents promise.
---

# A reading of the promises against the tests

A promise is a sentence, and what holds it is the body of a test, so no tool can match the two. A change may add a
sentence with no test, or take away the test of one, and every check passes. This reading finds both. It comes from
effect-tea's skill of the same name, whose first reading found 65 of 488 sentences with no test, and one false.

A reading is an audit, as [`AGENTS.md`](../../../AGENTS.md) calls it: the session that runs it collects, and decides
nothing.

**The last reading read `bc8392d`**, "scripts: pack the library, and try the archive outside". A reading names the commit
it read here, in the commit of its report.

## What is read

The promises stand in four places:

- `docs/design.md`, every section before "How the runtime keeps it", which is the contract. "What is left to you" is
  a list of rules a program keeps, and adds no promise.
- `README.md` and `docs/concepts.md`.
- the pages of `docs/guide/`.
- the doc comments of what `src/index.ts`, `src/index.program.ts` and `src/index.testing.ts` export.

The tests are the files `*.test.ts` of `src/` and `examples/`, with their helpers `*.test_*.ts`. A spike of `spikes/`
checks a dependency, never the library, so it holds no promise.

**A reading of changes reads what changed since the last reading, each side against the whole of the other.** A
sentence that changed is matched against every test, and a test that changed against every sentence.

```sh
last=<the commit of the last reading>
git diff $last..main -- docs/design.md README.md docs/concepts.md docs/guide
git diff $last..main -- src ':!*.test.ts' ':!*.test_*.ts'        # the doc comments, among the code
git diff $last..main -- '*.test.ts' '*.test_*.ts'
```

A sentence the diff removes is looked for where it went. A test that was removed, or that lost an assertion, has its
sentence looked for among the promises, and then another test of it. A diff that holds most of the documents is a
reading of everything, and so is a reading where no last one is named.

## The origin of a sentence

The step that analyses the report weighs a sentence before it asks for a test, since a test holds a sentence that
only says what the code did as well as one that was chosen. A sentence has one of three origins:

- The owner chose it, in `docs/review-2026-11.md`, in `AGENTS.md`, or in an answer that `docs/open-questions.md` or a
  commit records.
- It follows from such a choice or from a value of `AGENTS.md`, and its reason stands beside it in `docs/design.md`.
- It says what the code does.

A sentence of the third origin stays where it serves a use that makes sense for a user. The owner said on 2026-12-22
that a feature is not removed because no example uses it: where no page names the use, the page is mended. A
sentence that serves no such use goes one of three ways. A detail of how the runtime works leaves the contract, and
its code stays. A corner that no user builds on is refused where it enters, or becomes a rule of What is left to
you. A feature that makes no sense for a user is removed by a step of `docs/roadmap.md`. The first reading by origin
was step 32 of the roadmap, which read `2217766`.

## Before it starts

1. Run the diffs, and choose the changes or everything.
2. Split the places among readers, a few hundred lines of prose each: `design.md` in two halves at "Persistence", the
   README with the guide's first page, the other pages of the guide, and the doc comments of `src/program.ts` apart
   from those of the other modules the entries export from. The readers are subagents that change no file, on
   Opus · medium, since the session checks each gap afterwards.
3. Fill each brief's places, and list in it what is already known: the open bugs of `docs/bugs.md` and the gaps the
   roadmap names, one line each.

## The brief of a reader

```text
You read what a library promises against its tests, and you change no file. The repository is <its path>. Read
AGENTS.md first, then docs/glossary.md as you need it.

WHAT TO READ: <the sections, pages or modules; in a reading of changes, the diff of each, with each paragraph or doc
comment that a changed line is in read whole>.

A SENTENCE OF PROMISE says what the library, its runtime, its storage, `rehearse` or a check of ./testing does, or
what the compiler refuses or infers for a program. List none of: a definition, a reason, the code of an example, a
sentence that says again one listed already, a consequence of a sentence listed, what Effect or a database does, what
a program must do (a rule of "What is left to you"), and what a sentence says is unspecified.

ALREADY KNOWN, not to report again: <the open bugs and the gaps of the roadmap, one line each>.

HOW:
1. List the sentences before you look for any test: a row each, with its place (file and section, or file and
   export) and the sentence, cut short. A sentence that promises two things is two rows.
2. For each row, find the test that fails if the sentence is false, in the files *.test.ts of src/ and examples/ and
   their helpers *.test_*.ts. Decide from the body of the test, what it runs and what it asserts, never from its
   name. A test that runs the code and asserts nothing the sentence rules does not count, and a test that asserts
   through a helper is read with its helper. Search every test file by the words the sentence uses, not only the
   tests of its module. Give the file, the test's name and the assertion.
3. A promise of what does not compile needs a `@ts-expect-error` in a test file, and one of what is inferred a check
   of the type. A test marked `test.failing` holds a bug, not a promise.
4. A sentence with no such test is a gap, of one of two kinds. NO TEST. PART: a test checks a part of it, and you
   name the part that none checks, often one case of several the sentence names. A test that runs only where
   POSTGRES_URL names a server counts, since the CI runs it on every push. Where a case of its sentence needs no
   server, that case is a PART. Mark a gap NEGATIVE where the sentence says what the library never does: a test holds
   it for the cases it tries, and you name those a user would try and no test does.
5. Mark each row by its use, from the pages alone. TAUGHT: a page shows a form a user writes that relies on it, and
   you name the form. WARNS: it keeps a user from a likely mistake. CORNER: it says what happens at an input or a
   moment that no page shows a user reaching. In doubt, CORNER.
6. Note as you read: a sentence that the code or a test shows to be false; a sentence that two places say with a
   difference, with both quoted; and a doc comment that says what the library does where no page says it.

MEMORY: a file of the runtime's tests takes 800 MB, and other readers work beside you. Run one `bun test` at a time, on
the few files a doubt names, never with `--parallel` and never on whole groups.

YOUR REPORT, in this order: the table of step 1, each row with its test or its gap; the gaps, each with its kind,
the tests you read for it, and the test that would hold it; the notes of step 6, each with its file and line; the
sentences you could not sort, each with why; and what you did not read.
```

## What the session does with the reports

It cuts no sentence, writes none again, and adds no test.

1. Check each gap before it counts: search the tests for it yourself, in the files the reader did not name. A gap that
   the search closes stays in the report, with the test that closes it.
2. Settle a match you doubt by the code, in a copy of the repository: change the code so that the sentence is false, and
   run the test named, which must fail. A test that passes makes the sentence a gap.
3. Write `docs/reports/<date>-promises.md`. It copies the report of each reader whole, but the rows of the sentences
   that have a test, and beside each finding stands what your check showed. It holds:
   - the commit and the places read, how many sentences, and how many gaps of each kind;
   - each gap, with its sentence and place, its kind, its use, and the test that the reader proposes;
   - each match you doubted, with what the run showed;
   - each sentence false of the code, with what shows it, and never which of the two is wrong;
   - each two places that differ, with both quoted, and the other notes of step 6 of the brief;
   - the sentences that no reader could sort, and what was not read.
4. Name above the commit that the reading read, and put first in the roadmap the step that analyses the report. Commit.

## What the step that analyses the report does

- **A sentence with no test** is weighed first as a sentence, by its origin: in doubt, a behaviour is no promise.
  One that stays gets its test, beside its module, seen to fail once as above. A part that none checks is a case
  added to the test that has the others. A negative gets the test of a case only where a user would try that case. A
  sentence that goes is cut, with what served it alone.
- **A sentence false of the code** is a bug of one of the two. Where it is the code's, it is a bug of `docs/bugs.md`,
  with its `test.failing`. Where it is the sentence's, the sentence is written again.
- **Two places that differ**: `docs/design.md` rules, and the other is set to it or cut for a link.
- What the step does not do itself is a step of `docs/roadmap.md`, which lists each gap left. The commit that ends the
  analysis deletes the report, and says in its body what became of the gaps of each kind.
