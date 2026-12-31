---
status: implemented
implemented: 2026-12-31
pr: 76
---

# 005 — The Reviewer Holds Code to Design Principles

Defines which design problems the DeepSeek reviewer reports, and which of them
block the merge. It leaves out formatting and style, which linters settle, and
the limits on what the reviewer may read
([spec 001](001-the-reviewer-explores-code.md)).

## Code that works can still be turned away

The reviewer used to report bugs and breaches of written rules, and was told to
report no "suggestions or alternatives". So a change that copied a function, or
added an option nobody uses, passed. Each one is small, and together they make a
code base grow without control.

Design findings that only advise were rejected: that growth is what advice did
not stop.

## The principles

DRY, YAGNI, KISS, clean code, SOLID, object-oriented first, separation of concerns with high cohesion
and low coupling, least surprise, scalability, and consistency with the patterns
the repository already has. The prompt says what each means in practice, in
`.github/scripts/deepseek-review/model/prompts.ts`.

They apply in every repository that calls the reviewer. There is no input to turn
them off. A repository's own rules, specs and ADRs win over them.

## Classes before functional style

New modules favour object-oriented programming over functional programming. A
class holds state or dependencies with the behaviour that uses them, and takes
its dependencies in its constructor. Closures, factories that return functions,
and functions that pass the same data around are what it replaces.

A pure transformation stays a function, and so does what a framework wants as
one. A class with only static methods, or made for its own sake, is a breach of
KISS. A module already written as functions is followed, not converted: a change
would otherwise pay for a rewrite.

Functional code where a class would fit is `medium` at most, so it does not
block: it is a preference between two designs that both work. A repository that
wants it to block says so in its own rules.

## What blocks

A design breach is `high`, and so blocks, when it is in code the change adds, or in
a function, class or block it edits, and is one of these:

- logic that repeats logic elsewhere in the change or the repository;
- code, an option or an abstraction with no use today, or code whose last use the
  change removed;
- a second, unrelated responsibility, or logic in the wrong layer;
- complexity that a clearly simpler version would avoid;
- work that grows with the data until real use makes it fail or crawl.

Any other design breach is `medium` or `low`. As with every blocking finding, its
quote must be found in the material reviewed, or it is downgraded. The finding
names the principle, what the breach costs and the concrete change that fixes it.

A reply settles a design finding as it does any other
([spec 002](002-a-reply-starts-a-review.md)): a good reason to keep the design is
enough.

## Each pull request improves the files it touches

Old code is judged too, in every file the change touches. An old breach in a
function, class or block the change edits blocks like a new one. One elsewhere in
the file is reported as `medium` or `low`, to be fixed while the file is open or
answered.

Leaving old code alone was rejected: nobody opens a pull request only to clean, so
what is wrong would stay. Blocking on the whole file was rejected too: a one-line
fix in a long file would wait for its rewrite.

## What is not reported

- **Old code in a file the change does not touch**, except as the other copy of
  repeated code.
- **Lines that only look alike**, but would change for different reasons, and
  tests that repeat their setup to stay readable.
- **A missing abstraction** for a need that does not exist yet. When principles
  pull apart, the one that leaves less code to understand wins. Without this
  rule, a reviewer asking for SOLID makes code grow.
- **A length or a count alone.** A limit on lines or complexity belongs in a
  linter, which counts exactly.

## Verification

The tests in `.github/scripts/deepseek-review/` prove:

- **V1.** The prompt names every principle.
- **V2.** The prompt makes a breach that makes the code grow `high`, which blocks.
- **V3.** The prompt judges old code in changed files, blocks on it only where the
  change edits, leaves other files alone, and lets the repository's rules win.
- **V4.** With tools, the model is told to search for an existing copy of what the
  change adds, and for the uses of code before it calls it unused.
- **V5.** The prompt prefers classes in new modules, does not let that block, and
  leaves functional modules as they are.

**What this does not prove.** The tests read the prompt, not the model's
judgement. Whether it finds the real breaches, and blocks on few false ones, shows
only in reviews.
