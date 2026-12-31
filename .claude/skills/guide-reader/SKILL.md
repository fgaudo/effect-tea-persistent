---
name: guide-reader
description: Check the guide, or pages of it, by a reader who has never seen the code — a subagent that builds a program for a requirement no example holds, from the README and docs/ alone, and reports every gap, which the session writes in a report and never mends itself. Use when the owner asks for a reader's check of the documentation, or when a step of the roadmap names one.
---

# A reader's check of the guide

A reader who has not seen the code builds a program from the documents alone, and what the reader gets wrong is
what the documents lack. The reader is a subagent of the session. The check is an audit, as
[`AGENTS.md`](../../../AGENTS.md) calls it: the session that runs it collects, and decides nothing.

A step that writes a page may check that page so before it ends. The check is then a review of the step's own work, and
no audit, and it writes no report. The step runs the reader's program and checks each gap, does at once what "What the
step that analyses the report does" says, names the requirement in the list below, and deletes `scratch/`. A finding on
what the step did not write goes where `AGENTS.md` says a finding goes.

## Before it starts

1. Choose a requirement that no example of `examples/` holds, and that needs every page the check is for. A
   requirement used by an earlier check is not used again: the rental of bikes, the gym membership, the loan of
   books, the bank of parcel lockers, the appointments of a clinic, the print shop,
   the parcel from its quote to its delivery, the tab of a restaurant's table, the waiting list of a restaurant, the
   records and the workshop of piano technicians, the plots, leases and burials of a cemeteries' board, the
   adoptions of an animal shelter, the loans of a museum's artworks, the planned interruptions of an electricity
   distributor, the crew booking and timesheets of an events agency, the events of a caterer, and the stays of a boarding kennel are
   taken.
2. Make sure `scratch/` does not exist, since the reader writes there.

## The reader's brief

Start a `general-purpose` subagent with this brief, with the requirement and the pages filled in:

```text
You are a reader checking a library's documentation by building a program from it alone. The repository is
<the repository's path>.

RULES, strict:
- You may read README.md, CONTRIBUTING.md and anything under docs/. Start with docs/guide/README.md, then
  <the pages checked>. docs/design.md and docs/glossary.md are allowed as reference.
- You may not open, grep or list anything under src/ or examples/, nor any file of this library's code. You may
  read node_modules/effect, Effect's own sources and JSDoc, node_modules/@fgaudo/effect-tea for a page on the screen,
  and the compiler's messages, as a user would.
- Write only inside a new directory scratch/<name>/. Modify no other file, commit nothing, and run no git command
  that changes anything.
- Import the library only as a user does: @fgaudo/effect-tea-persistent, its /program and its /testing.
  Run `bun test scratch/<name>`. Typecheck with `bunx tsc --noEmit -p scratch/<name>`, with a tsconfig.json there
  that extends ../../tsconfig.json.

THE REQUIREMENT: <the requirement, as numbered points a business would write>

WHAT TO WRITE: the program, rehearsals of its main scenarios, and a test on the runtime for each page checked
<say which: a migration with its cases, a suspension resumed by a fix, a query by an index>.
Make it compile and pass. Where the documentation does not say enough, guess as a user would, then let the
compiler and the tests tell you.

YOUR REPORT, the deliverable: every gap, each with the page and section you were reading, what you needed to know,
what the documentation said or failed to say, what you guessed, and what the compiler or a test told you.
Separate (a) what was wrong in the docs, (b) what was missing, (c) what was unclear and you resolved. Say whether
the program compiles and how many tests pass, list the files you wrote, and list any behaviour of the library that
surprised you, as possible bugs. Say too if you read anything the rules forbid.
```

## What the session does with the report

It fixes no defect, adds nothing to a page, and decides nothing on the API.

1. Run `bun test scratch/<name>` and the typecheck of the brief, to see that the program does what the reader says.
2. Check each gap against the page, and each possible bug against `src/` and `docs/design.md`. Note what the check
   showed. A gap that the page does fill stays in the report, with the sentence that fills it.
3. Write `docs/reports/<date>-guide.md`: the requirement, the pages checked, and the reader's report whole, with what
   each check showed beside its finding. Keep the reader's program beside it, as a patch: `git add -N scratch`, then
   `git diff --binary -- scratch > docs/reports/<date>-guide.patch`, then `git reset -q -- scratch`.
4. Name the requirement in the list of requirements taken above, and put first in the roadmap the step that analyses the
   report. Run `bun run links`, and commit the documents and the patch, never `scratch/`.
5. Delete `scratch/`, once the patch is committed.

## What the step that analyses the report does

- Decide each possible bug. A defect of the code becomes a bug of [`docs/bugs.md`](../../../docs/bugs.md), with its
  `test.failing`. A choice of the API that the reader found awkward is decided by the values of `AGENTS.md`, or goes in
  [`docs/open-questions.md`](../../../docs/open-questions.md), with what would decide it.
- Put each gap of (a) and (b) that holds into the page where the reader looked for it. Check each sentence added against
  `src/` or with the compiler before it is committed, since a reader's guess may have passed by luck.
- Write a step of the roadmap for what the step does not do itself, and delete the report with its patch.
- Run `bun run typecheck`, `bun test` and `bun run links`.
