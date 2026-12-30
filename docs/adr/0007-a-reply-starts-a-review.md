# ADR-0007 — A reply starts a review

**Status:** accepted · **Date:** 2026-12-30

Supersedes the wording of clause C4 of the
[constitution](../../specs/000-constitution.md) on the event the review runs on.

## Context

The DeepSeek review read the replies people wrote, but only a push made it run.
An answered finding stayed as it was until somebody pushed something else or ran
the workflow again by hand, so it looked as if the reviewer could not read
comments. It also missed some: it read what was written after its last summary
was posted, so a reply written while it was thinking was never read.

C4 said that the review runs on `pull_request`, so that a fork never sees the
key. GitHub gives an `issue_comment` run the repository's secrets, whoever opened
the pull request, so the clause has to say what protects the key now.

## Decision

**A comment by a person starts the review again**, from `issue_comment` and
`pull_request_review_comment`.

- **The fork is refused by the script, before the model is asked.** A comment's
  event does not say where the pull request comes from. No code of the pull
  request ever runs, so the key is not within its reach.
- **In a public repository only its owner, members and collaborators start one**,
  since each review costs money.
- **On the same commit it judges only the earlier findings.** The model can find
  something else each time it is asked, and a reply that brings new findings
  would never end the conversation.

Rejected:

- **Asking for a command, such as `/review`.** It is one more thing to know, and
  a reply without it would look ignored, which is the problem being solved.
- **Checking for new replies on a schedule.** It spends runs on nothing and
  answers late.
- **Leaving the rerun by hand.** It worked, but only for who knew of it.

## Consequences

- Every caller has to change three things together in its own `deepseek.yml`: list
  the two events, replace its `concurrency` block with the template's, and bump its
  pin. The old block gives every `issue_comment` the same group, so comments on
  different pull requests would cancel each other. Until it changes, a reply waits for the next push, as before.
- A comment that answers nothing also starts a review while findings are open.
- A comment's run uses the default branch's workflow and is not among the pull
  request's checks. Its result is: a new summary, and the `DeepSeek Review` check
  on the head commit.
