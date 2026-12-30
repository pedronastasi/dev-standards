---
status: standing
---

# 000 — Constitution

Non-negotiable principles for this repository. Every spec, ADR and pull request
is checked against this document. Changing a principle requires an ADR that
supersedes the relevant clause.

## C1. No private data in version control

Nothing from the repositories that adopt the standard — their customers' and
users' names, ID and phone numbers, email addresses, orders, `.env` values or
private `CLAUDE.md` content — enters git history, including as test fixtures,
examples, skill text or commit messages. Every example here is invented.

_Enforced by:_ `.gitignore` + CI secret scanning (gitleaks). Review for
anything a scanner cannot recognise as a secret.
_Rationale:_ this repository is public and every adopting repository reads it;
scrubbing history later is unreliable, never committing is the only guarantee
that holds.

## C2. English in the repository

Code, comments, skills, templates, tests, commit messages, specs and ADRs are
in English. There is no user-facing copy in another language here; a template
that a repository fills with its own language keeps a placeholder instead.

_Enforced by:_ review, and the non-English check in `/sdlc:open-pr`.

## C3. Pin, never copy

Repositories consume this one through the `sdlc` plugin or by calling its
reusable workflows pinned to a full commit. Nothing here asks a repository to
copy a skill or a workflow body; a template is either filled-in values or a
file that points back here. Code a reusable workflow runs comes from the
workflow's own commit, so the caller's pin covers it.

_Enforced by:_ review; for the DeepSeek reviewer, a test that the workflow
checks its script out at its own commit, and stops without one.
_Rationale:_ ADR-0001 — copies drifted by a hundred lines within weeks. Reworded
by ADR-0008, which took the reviewer's code out of the workflow's text.

## C4. The reviewer never leaks what a repository keeps private

The DeepSeek review sends nothing from a caller's `private-paths` to the
model: a changed file there is named, never diffed, read or cited, and no tool
the model uses can read, search or list it. The same holds for the private
paths of any other repository it reads, and one that does not declare them, or
that has another owner, is not read. What it reads in a repository never reaches a more visible one. It
never runs on `pull_request_target`, never runs code of a pull request, and
never reviews one from a fork, so a fork never sees or spends the caller's
`DEEPSEEK_API_KEY`.

_Enforced by:_ the tests in `.github/scripts/deepseek-review/`; review of any change
to the workflow's triggers. Detailed in specs 001 and 002.
_Rationale:_ every adopting repository sends its code to a third-party model
through this workflow; one leak here leaks in all of them. Reworded by ADR-0005
when the model got tools, and by ADR-0007 when a reply came to start a review.
