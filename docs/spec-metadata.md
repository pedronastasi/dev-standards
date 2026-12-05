# Spec metadata

Defines the frontmatter every spec carries, so a reader can tell whether the
behaviour a spec describes actually exists in the code. It fixes the status
vocabulary and the evidence each value requires. It does not track effort,
ownership, estimates or delivery dates.

Every repository following the standard uses these rules.
[`spec-index.mjs`](../plugins/sdlc/scripts/spec-index.mjs) generates the index
and, with `--check`, enforces them in CI through the
[reusable workflow](../.github/workflows/node-ci.yml).

## The problem is a spec that reads as finished when nothing was built

A spec describing a service nobody has written yet reads, in the same confident
voice, exactly like a spec for code that has served traffic for a year. The cost
is misplaced trust: someone who believes the first is live debugs the wrong
layer for an hour before checking the code.

## A hand-maintained status field is not the fix

The reflexive answer is a `status: implemented` line, edited by whoever
remembers. That is worse than no metadata. An absent field makes a reader check
the code; a stale one makes them skip the check. And status fields rot quietly:
an implementation is reverted and the field still says `implemented`, because
correcting it was nobody's job.

> **A status must be a claim the repository can falsify.** `implemented` is
> permitted only where a test cites the spec, and CI asserts that link on
> every push. A status nothing can check is decoration.

## Four statuses are enough, and "partial" is deliberately absent

| Status        | The claim it makes                                      | Evidence required                        |
| ------------- | ------------------------------------------------------- | ---------------------------------------- |
| `standing`    | Principles in force repo-wide, not a unit of work       | None. Reserved for `000-constitution.md` |
| `specified`   | Written down, not built. Assume the code does not do it | None                                     |
| `implemented` | The described behaviour exists in the code              | At least one test file cites it          |
| `superseded`  | No longer in force                                      | `superseded_by` names a spec that exists |

Every spec is partial at some zoom level, so `partial` would attach to
everything and distinguish nothing. A spec whose implementation stopped half
way is two specs: the part that shipped, and the part that did not.

## Every field is specified; unrecognised keys are failures

```yaml
---
status: implemented # required; one of the four above
implemented: 2026-09-14 # required if and only if status is `implemented`
pr: 1 # optional; the pull request that landed it
superseded_by: 012 # required if and only if status is `superseded`
constitution: [C4, C6] # optional; clauses this spec is the detailed form of
adr: [0007] # optional; decisions that produced this shape
---
```

`implemented` is the date the behaviour reached `main` — the merge date of the
pull request in `pr`, not the date the spec was written.

Every clause in `constitution` must have a `## Cn.` heading in
`000-constitution.md`, and every ADR in `adr` must exist and not be superseded.

Frontmatter goes above the `#` title, and no other keys are permitted. The
moment this becomes a place for arbitrary notes, the guarantees above stop
meaning anything.

## What is derived, and therefore never written down

Which tests enforce a spec is **computed** from their citations on every run. It
is not a field: a typed list of tests is wrong the first time a test is
renamed, and wrong silently. A citation is any match of the citation pattern
(default `specs/NNN`) in a source file under the tests directory. Files under
`fixtures/` do not count, because a fixture can mention a spec without testing
it.

**If git or the test suite can answer it, it is not frontmatter.** That rule
also excludes `revised:`, which `git log` knows better.

## Fields deliberately refused

| Field                   | Why not                                                                         |
| ----------------------- | ------------------------------------------------------------------------------- |
| `owner`                 | Unfalsifiable, and stale the first time someone changes role. Use `git log`     |
| `effort`, `target_date` | Estimates, not properties of the repository. They belong in an issue tracker    |
| `reviewed: <date>`      | Decays into a rubber stamp, and reads as assurance while it rots                |
| `stability`             | Subjective; `specified` versus `implemented` already carries the checkable part |

## The index is generated, never edited

`<specs>/README.md` is produced by `spec-index.mjs` from the frontmatter and
committed, so it is readable on the repository's front page. `--check` fails
when the committed copy differs from what the generator produces.

## Verification

`spec-index.mjs --check` fails, and `spec-index.test.mjs` proves it does, when:

1. a spec has no frontmatter, an unknown status, or an unrecognised key;
2. `implemented` is present without the status, or the reverse, or is not a date;
3. an `implemented` spec is cited by no test file (fixtures excluded);
4. `standing` is used outside the constitution;
5. `superseded_by` is missing, or names no spec;
6. a cited clause has no heading, or a cited ADR is missing or superseded;
7. the committed index differs from the generated one;
8. a markdown file in the specs folder is not named `NNN-kebab-case.md`;
9. two spec files share a number.

**What this does not prove.** A citing test shows that _something_ in the spec
is enforced, not that _all_ of it is. A spec could gain three unbuilt sections
and stay `implemented` on the strength of one test. That limit is accepted: the
failure this exists to stop is a wholly unbuilt spec read as finished. Review
remains the real enforcement.
