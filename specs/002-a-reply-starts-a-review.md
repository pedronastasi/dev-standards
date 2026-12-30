---
status: implemented
implemented: 2026-12-30
pr: 59
constitution: [C3, C4]
adr: [0007]
---

# 002 — A Reply Starts a Review

Defines when a comment on a pull request makes the DeepSeek reviewer run again,
and which replies it reads. It leaves out how the model judges a reply, and what it
reads besides ([spec 001](001-the-reviewer-explores-code.md)).

## An answer is read without a push

A comment below the pull request or on a line of it starts a review. The review
drops the findings the replies settle, posts a new summary and sets the
`DeepSeek Review` check of the head commit, so an answered blocking finding stops
blocking the merge.

The caller's workflow has to list `issue_comment` and
`pull_request_review_comment`, and to take its `concurrency` block from the adopted
template, which counts a comment under its own pull request. A review submitted with a text and no comment on a
line starts nothing; the next review reads it.

## Who can start one

A person, never a bot, on an open pull request that is not a draft, was not opened
by a bot and does not come from a fork. In a public repository the person has to
be its owner, a member or a collaborator.

The workflow checks what the event says. The script checks the pull request again,
because the event of a comment does not say whether it is a draft or from a fork,
and stops before it sends anything to the model.

## A reply that changes nothing costs nothing

When the head commit already has a review, no other starts if that one had no
findings, or had already read every reply. When the head commit has none, the
comment starts a full review.

A comment waits for a running review instead of cancelling it. A push cancels it,
because it is of old code.

## A comment being read has 👀

A review takes minutes, and one that a comment starts is not among the pull
request's checks. So before it asks the model, the review reacts with 👀 to the
comments it is about to read, whether a comment or a push started it. The reaction
stays; the new summary says that the review ended.

- A comment that waits for a running review gets it when its own review starts.
- A comment that starts no review gets none, nor does an older one left out for
  size.
- The text of a submitted review gets none: GitHub's REST API has no reaction
  for it.
- The 20 newest get it, a number chosen and not measured. On a public repository
  anyone can write hundreds, and each reaction spends from the request limit the
  review needs to post its answer.
- The first reaction that fails is logged and ends the others. The review goes on.

👀 with no summary after 50 minutes, the job's limit, means the review failed. Its
run, in the Actions tab, says why.

## No reply is lost while the model thinks

Each summary records, in a hidden line, when its review read the replies. The next
one reads what was written since then, not since the summary was posted. A summary
from before 2026-12-30 has no such line, so what counts is when it was posted.

The time recorded is five seconds early, because the runner's clock and GitHub's
may differ. A reply may be read twice for that, and none is missed.

Replies share 20,000 characters, the newest first. One longer than that is cut, not
dropped, and older ones that do not fit are left out.

## On the same commit no new finding is added

When a reply starts the review of a commit already reviewed, the model is told to
judge only the earlier findings. This is asked of the model, not enforced.

## Verification

The tests in `.github/scripts/deepseek-review/` prove:

- **V1.** A comment starts no review on a pull request that is closed, a draft, a
  bot's or a fork's, and a push is not stopped by these checks.
- **V2.** On a commit already reviewed, a comment starts none when that review had
  no findings or read every reply, and starts one otherwise.
- **V3.** The time and the number of findings survive from one summary to the next,
  and a summary without them counts from when it was posted.
- **V4.** A reply written while a review was running is read by the next, and one over
  the size limit is cut, not dropped.
- **V5.** The model is told when the commit is the same.
- **V6.** This repository's workflow and the adopted template list both events, and
  only a push cancels a running review.
- **V7.** Each comment read, below the pull request or on a line, gets one 👀 at its
  own address, the newest first and 20 at most. A review's text and a comment left
  out for size get none, and a reaction that fails ends the others and not the
  review.

**What this does not prove.** The workflow's own condition, on who comments and
where, is an expression only GitHub evaluates. That the workflow's token may react
was tried on pull request 63 of this repository, on 2026-12-30.
