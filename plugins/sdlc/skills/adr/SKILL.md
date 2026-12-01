---
name: adr
description: Write an architecture decision record in the repository's ADR folder, starting with an interview that pressure-tests the decision before recording it. Use when a non-obvious technical choice is being made or has just been made, when the user says "record this decision", asks for an ADR, supersedes an existing one, or changes a constitution clause.
---

# Writing an ADR

Read the `## Conventions` table in the repository's `CLAUDE.md` first: `<ADRs>`,
`<ADR index>` and `<Constitution>` below come from it. If it is missing, stop
and offer `/sdlc:adopt`.

## First decide whether it is an ADR at all

| What is being written down                     | Where it belongs             |
| ---------------------------------------------- | ---------------------------- |
| Behaviour a test can assert                    | `<Specs>` — use `/sdlc:spec` |
| A non-negotiable rule for the whole repo       | `<Constitution>`             |
| Why this shape was chosen over the obvious one | `<ADRs>` — here              |
| How to run something                           | `CONTRIBUTING.md` or README  |

An ADR earns its place when the rationale **cannot be recovered from the code**,
often because the code is the _absence_ of something: nobody reading the repo
can see the Redis that is not there.

Do not write one for a decision with no rejected alternative. "We used
TypeScript" is a fact about the repo, not an ADR.

## Step 0 — Interview before writing anything

**Write no ADR until the developer has answered.** These questions exist to
**make** the decision, not to transcribe it. Expect some of them to change the
answer; a question that could not have changed anything was not worth asking.

### First, read

List `<ADRs>` for the next number and the house voice, read `<Constitution>` if
a clause is in play, and read any ADR on the same subject — this may supersede
rather than add.

### Then ask

At most two rounds of `AskUserQuestion`, load-bearing questions first.

1. **What forced this?** The constraint, limit or failure that made doing
   nothing impossible. A decision nothing forced is usually a preference.
2. **What is the reflexive alternative, and what is the strongest case _for_
   it?** Ask them to argue the side they are rejecting. This is the question
   that most often changes the answer.
3. **Which reasons are measured, and which are assumed?** One at a time.
4. **If the main assumption were wrong, would the decision flip?** If yes,
   stop and go measure.
5. **What does this cost?** An answer with no cost is a pitch.
6. **What would make this the wrong call later?** The revisit trigger.
7. **Is this one decision, and does it supersede anything?**

### When the code already exists

Everything reads as inevitable once it is running. Ask instead what would have
had to be true for the **other** option to win, and whether that was checked.
If nobody looked, the ADR says the decision was made by default — a real
finding that belongs in Context.

### Stop rather than write

| If                                              | Then                                     |
| ----------------------------------------------- | ---------------------------------------- |
| No rejected alternative can be named            | Not an ADR. Say so and stop              |
| The decision flips on an unmeasured assumption  | Stop. Measure first                      |
| No cost can be named                            | Not ready. Argue the other side properly |
| Stating the decision takes more than a sentence | Two decisions. One ADR each              |

### Then confirm

Play back the decision in one sentence, the rejected alternative, the cost and
the revisit trigger. Get an explicit go-ahead, then write without stopping.

## Steps — after the decision is confirmed

1. **Number it**: list `<ADRs>`, take the highest and add one, four digits.
2. **Name the file** `<ADRs>NNNN-kebab-case-title.md`. The slug is the decision,
   not the topic: `0004-postgres-outbox-over-redis.md`, not `0004-queueing.md`.
3. **Get the date** with `date +%F`. Never guess it or copy a neighbour's.
4. **Write it** in the format below.
5. **Add a row to `<ADR index>`**: number, linked title, status. An unlisted ADR
   is an unread one.
6. **Format** both files with the repository's formatter.

## Format — copy this exactly

```md
# ADR-0008 — Title as a decision, in sentence case

**Status:** accepted · **Date:** 2026-09-15

## Context

## Decision

## Consequences
```

An em dash in the title line, a `·` between Status and Date. Exactly three
sections, in that order. There is deliberately **no "Alternatives considered"**
heading: the rejected alternative belongs in Context, as part of the problem.

## What each section must contain

**Context** — the forcing constraint, and the choice a reader would expect.
Name the reflexive option outright: _"The reflexive choice is Redis with
BullMQ."_ One or two short paragraphs. No solution here.

**Decision** — present tense, no hedging, often a single sentence.

**Consequences** — the bill, not the pitch: what this buys, **what it costs**,
and **the revisit trigger**: _"If throughput reaches thousands of messages per
minute, revisit."_

## House rules

- Follow the **Language** and **Private data** rows of the conventions table.
  Wrap at 80 columns by hand.
- **Status** is `accepted`, or `superseded by ADR-NNNN`. The spec-index check
  reads it, and a spec citing a superseded ADR fails CI.
- **Superseding**: never edit the old ADR's body — it is the record of what was
  believed then. Change only its Status line, and write a new ADR whose
  Context explains what changed.
- A change to `<Constitution>` **requires** an ADR that supersedes the clause.

## Worked example

Read the repository's **Example ADR** if the conventions table sets one.
Otherwise read
[`ADR-0001`](https://github.com/pedronastasi/dev-standards/blob/main/docs/adr/0001-skills-read-conventions-instead-of-being-copied.md)
in dev-standards: the reflexive alternative named in Context and argued for, a
one-line Decision, and Consequences that admit a cost and state the revisit
trigger.
