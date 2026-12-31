---
name: spec
description: Write a specification in the repository's specs folder, starting with an interview so the developer makes the decisions the spec records, and splitting work too big for one small pull request into several specs. Use when the user asks for a spec, says "let's specify" or "spec this out", wants behaviour defined before it is implemented, or is about to implement something non-trivial that no spec covers yet.
---

# Writing a spec

## Before anything: read the repository's conventions

Read the `## Conventions` table in the repository's `CLAUDE.md`. Every path
below (`<Specs>`, `<Constitution>`, `<ADRs>`) comes from it. If the table is
missing, stop and offer `/sdlc:adopt`; do not guess the layout.

## Spec, ADR, or neither

| What is being written down                     | Where it belongs            |
| ---------------------------------------------- | --------------------------- |
| Behaviour a test can cite and assert           | `<Specs>` — here            |
| Why this shape was chosen over the obvious one | `<ADRs>` — use `/sdlc:adr`  |
| A non-negotiable rule for the whole repo       | `<Constitution>`            |
| How to run or contribute                       | `CONTRIBUTING.md` or README |

An ADR records a decision **once** and is then frozen. A spec is the standing
description of how something behaves, and is edited as the behaviour changes.
If you are tempted to write "we decided", it is an ADR.

## Know which of the two kinds you are writing

**Contract specs** are reference material: wire shapes, exact values, tables,
budgets. They are read _while_ writing code, so they are dense and skimmable.

**Position specs** argue a rule that a competent engineer would otherwise get
wrong by default. They are read once and then cited.

A position spec whose default nobody would have chosen anyway is a summary. If
you cannot name the reflexive approach you are rejecting, you are writing a
contract spec — or nothing.

## One spec is one small pull request

The reflexive spec covers the whole feature, and its pull request then changes
40 files that nobody can review well. Size the work before writing it: **a spec
describes work that one pull request can deliver in fewer than 12 changed
files**. Bigger work becomes several specs, never one spec built in parts: a
spec has one status and one `pr`, so it cannot say that half of it exists.

**What counts.** Every file the pull request adds, edits or deletes, tests and
docs included. Leave out what a tool generates (lockfiles, migration snapshots,
the spec index) and the spec itself. A mechanical change of a line or two per
file, such as a rename, may touch more, but goes in a spec or pull request of
its own, with no behaviour change beside it. The count is a ceiling, not a
target: split a piece with fewer files too, when it holds two behaviours that
can be reviewed apart.

**Where to cut.** By behaviour, not by layer: "record the payment", then "show
it to staff", then "email the receipt", not "the tables", "the services", "the
routes". Each piece must:

- leave `main` working and safe to release once merged, even if the next piece
  is never built;
- have its own Verification, provable without the later pieces;
- depend only on pieces before it, so that each branches from `main` after the
  one it needs has merged.

If the first piece is still too big, cut its scope: one case, one kind of user
or one provider first. Work that needs a migration of existing data, or a
refactor to make room for it, gets that as a piece of its own, first.

Never shrink the count by leaving out tests, or by putting unrelated code in
one file. If no cut leaves `main` working, say so in the outline and let the
developer accept the larger piece.

## Step 0 — Interview before writing anything

**Write no spec file until the developer has answered.** A spec records
decisions that are theirs to make; guessing produces a document that reads like
a spec and commits the repository to choices nobody chose.

### First, read — so the questions are informed

Read `<Constitution>`, list `<Specs>`, and skim any spec that overlaps. The most
useful question — "this contradicts `004`, which wins?" — can only be asked
after reading. If the work is already specified, say so and stop: editing an
existing spec beats adding a near-duplicate.

Then list the files the work would add or change, from the code as it is now,
to know whether it is one piece or several.

### Then ask

Put these to the developer with `AskUserQuestion`, batched into one round. Skip
any the prompt already answers, and say which you skipped and what you assumed.

1. **What behaviour are we specifying?** If the brief is vague, propose a
   concrete scope and have them confirm it.
2. **Contract or position?** If unsure, ask what obvious approach this rejects —
   an answer means position, no answer means contract.
3. **What does this deliberately leave out?** This stops the draft sprawling.
4. **Position specs only: what default are we rejecting, and why is it wrong?**
   If they cannot name it, the spec is not ready — say so.
5. **Which numbers are load-bearing, and where did they come from?** Every
   timeout, limit and threshold needs a source, and a date if measured.
6. **Which constitution clauses does this touch?** Name the candidates from
   your reading and have them confirm.

### Then confirm the outline

Play the answers back as a short outline — title, kind, opening paragraph, and
the headings as claims — and get an explicit go-ahead. When the work is several
pieces, play back all of them in the order they will be built, each with its
title, what it delivers alone, the pieces it needs and its expected number of
files, with the full outline of each. The file lists stay in the conversation:
in a spec they would be wrong after the first refactor.

Then write every approved spec without stopping again. A decision nobody has
made yet is an ADR: run `/sdlc:adr` first rather than improvising it here.

## Steps — after the outline is approved

For several pieces, follow steps 1 to 6 for each, numbered in the order they
will be built, then 7 to 9 once.

1. **Number it**: list `<Specs>`, take the next integer, **three digits**. (ADRs
   are four. Do not mix them.)
2. **Name the file** `<Specs>NNN-kebab-case.md`.
3. **Add the frontmatter** defined by the
   [spec metadata rules](https://github.com/pedronastasi/dev-standards/blob/main/docs/spec-metadata.md).
   A new spec is `status: specified`. `implemented` is only allowed once a test
   cites the spec, and CI checks that. Never claim it in advance.

   ```yaml
   ---
   status: specified
   constitution: [C1] # clauses this is the detailed form of, if any
   adr: [0001] # decisions that produced this shape, if any
   ---
   ```

4. **Open** with the title line and two or three lines on what this defines and
   what it leaves out. No `## Overview` — that paragraph is the overview. A
   piece of larger work also names the specs it needs and the ones that carry
   on from it. A rule that several pieces share is written once, in the first
   that needs it, and cited by the others.
5. **Write it** in the house style below.
6. **End with `## Verification`** for a position spec: numbered items (V1, V2…)
   a test can cite. A pure-reference contract spec may omit it.
7. **Regenerate the index**:
   `node <plugin>/scripts/spec-index.mjs --specs <Specs>`, where `<plugin>` is
   two directories above this skill's base directory. Commit `<Specs>README.md`
   with the spec; a stale index fails CI.
8. **Format** with the repository's formatter. Wrap prose at 80 columns by hand.
9. **Commit the specs on their own**, before any implementation, and offer
   `/sdlc:implement-spec` as the next step, for the first piece only.

## Format

```md
# 007 — Title in Title Case

Defines <what this fixes>, and <what it deliberately does not cover>.

## A heading that states a claim
```

## House style — the parts that are not obvious

- **Headings are claims, not labels.** A reader who scans only the headings
  should come away with the argument. Never `## Overview`, `## Details`.
- **Name the default you are rejecting, then say why it is wrong.**
- **Clauses must be citable.** Tests cite `<Specs>NNN-slug.md § Heading`, so
  headings must be specific and stable.
- **Every measured number carries the date it was measured.**
- **Verification says what would actually catch a violation, and admits what
  it misses.** Do not overclaim a heuristic; say when review is the real
  enforcement.
- Follow the **Language** and **Private data** rows of the conventions table —
  including in examples. Invent data; never use a real customer's.

## Changing a spec later

A spec change that breaks a test is a **real finding**, not a test to update
mechanically. Change the spec in the same PR as the behaviour it describes. A
change to `<Constitution>` requires an ADR that supersedes the clause.

## Worked example

Read the repository's **Example spec** from the conventions table if one is
set. Otherwise read
[`docs/spec-metadata.md`](https://github.com/pedronastasi/dev-standards/blob/main/docs/spec-metadata.md)
in dev-standards, a position spec: it names the reflexive fix it rejects (a
hand-maintained status field), its headings are claims, and its Verification
admits what its own check cannot prove.
