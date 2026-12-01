---
name: spec
description: Write a specification in the repository's specs folder, starting with an interview so the developer makes the decisions the spec records. Use when the user asks for a spec, says "let's specify" or "spec this out", wants behaviour defined before it is implemented, or is about to implement something non-trivial that no spec covers yet.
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

## Step 0 — Interview before writing anything

**Write no spec file until the developer has answered.** A spec records
decisions that are theirs to make; guessing produces a document that reads like
a spec and commits the repository to choices nobody chose.

### First, read — so the questions are informed

Read `<Constitution>`, list `<Specs>`, and skim any spec that overlaps. The most
useful question — "this contradicts `004`, which wins?" — can only be asked
after reading. If the work is already specified, say so and stop: editing an
existing spec beats adding a near-duplicate.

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
the headings as claims — and get an explicit go-ahead. Then write the whole
spec without stopping again. A decision nobody has made yet is an ADR: run
`/sdlc:adr` first rather than improvising it here.

## Steps — after the outline is approved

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
   what it leaves out. No `## Overview` — that paragraph is the overview.
5. **Write it** in the house style below.
6. **End with `## Verification`** for a position spec: numbered items (V1, V2…)
   a test can cite. A pure-reference contract spec may omit it.
7. **Regenerate the index**:
   `node <plugin>/scripts/spec-index.mjs --specs <Specs>`, where `<plugin>` is
   two directories above this skill's base directory. Commit `<Specs>README.md`
   with the spec; a stale index fails CI.
8. **Format** with the repository's formatter. Wrap prose at 80 columns by hand.
9. **Commit the spec on its own**, before the implementation, and offer
   `/sdlc:implement-spec` as the next step.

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
