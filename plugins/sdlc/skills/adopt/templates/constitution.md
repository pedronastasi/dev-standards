---
status: standing
---

# 000 — Constitution

Non-negotiable principles for this repository. Every spec, ADR and pull request
is checked against this document. Changing a principle requires an ADR that
supersedes the relevant clause.

<!--
Candidate clauses. Keep the ones the developer chose, renumber C1…Cn without
gaps, add repository-specific ones, and delete this comment.
-->

## C1. No private data in version control

{{PRIVATE_DATA}} never enter git history, including as test fixtures, examples
or commit messages. Configuration with real values lives in `.env` and other
gitignored files; only `*.example` scaffolds are tracked.

_Enforced by:_ `.gitignore` + CI secret scanning (gitleaks). Review for
anything a scanner cannot recognise as a secret.
_Rationale:_ scrubbing history later is unreliable; never committing is the
only guarantee that holds.

## C2. No personal data in logs

Logs carry identifiers the system generates, never names, ID numbers, phone
numbers, email addresses or message text.

_Enforced by:_ review.
_Rationale:_ logs are copied to places with weaker access control than the
database they describe.

## C3. Every external input is validated at the boundary

Webhooks, API requests and third-party responses are parsed against a schema
before any other code touches them. Types are inferred from the schema, not
written twice.

_Enforced by:_ review; each boundary has a test with a malformed payload.

## C4. Fail closed

When a check cannot be completed — a signature that cannot be verified, a
dependency that does not answer — the request is refused, never waved through.

_Enforced by:_ a test per failure path.

## C5. Tests assert against specs, not implementation

A behavioural test cites the spec clause it enforces. A test that breaks
because a spec changed is a finding, not a test to update mechanically.

_Enforced by:_ the spec-index check in CI: an `implemented` spec with no citing
test fails the build.

## C6. English in the repository

Code, comments, tests, commit messages, specs and ADRs are in English.
User-facing copy in other languages lives only in {{COPY_LOCATION}}.

_Enforced by:_ review, and the non-English check in `/sdlc:open-pr`.
