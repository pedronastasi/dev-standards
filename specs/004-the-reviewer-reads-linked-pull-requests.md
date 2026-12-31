---
status: implemented
implemented: 2026-12-31
pr: 74
constitution: [C1, C4]
adr: [0005, 0009]
---

# 004 — The Reviewer Reads Linked Pull Requests

Defines how the DeepSeek reviewer reads the pull requests that a pull request's
title, description and conversation link, and which repositories those may be
in. It leaves out the `github_get` tool of
[spec 003](003-the-reviewer-reads-issues.md), other repositories' issues, and
what a linked pull request changed.

## Where a reference is looked for

A pull request is often decided beside another one: a change here that
completes a change there, a reverted attempt, a release that shipped it. A text
names one the way it names an issue: `#12`, `owner/name#12`, or a URL to
`.../pull/12` or `.../issues/12`. [Spec 003](003-the-reviewer-reads-issues.md)
already finds these forms, and only GitHub can tell whether a number is an issue
or a pull request.

The references are searched in the title and description, and in the comments
and reviews people wrote on the pull request, oldest first. A bot's comment is
skipped, and so is the reviewer's own, since it is sent as the earlier review.
A reference in a linked issue's text is not followed.

## It is off until a repository turns it on

`read-pull-requests` is an input of the workflow, `false` by default. Off, no
pull request is requested and the request to the model is the one sent without
this spec. As with `read-issues`, `private-paths` covers files and not a pull
request's text, so whoever turns it on first checks that the repository's pull
requests and comments hold no private data, and keeps it so.

Unlike linked issues, it needs no new permission: the job already asks for
`pull-requests: write`, which reads them too.

## Another repository's pull request is read only when its owner agrees

`#12` names a record of the pull request's own repository; `owner/name#12` or a
URL names one of that repository. A reference in a repository of another owner
is never followed, whatever it says: owners are compared without regard to case.

The repository is opened when a reference first names it, with the rules
[spec 001](001-the-reviewer-explores-code.md) sets for the code tools:

- it is of the same owner as the pull request's repository;
- `read-repositories` does not refuse it as it does for the code tools: `none`
  reads no other repository's pull requests, and a list reads only the ones it
  names;
- it is at least as visible as the caller: a public caller reads only public
  ones, an internal one never a private one, and an unknown visibility counts
  as public for the caller and private for the other;
- it declares its private paths in `.github/deepseek-private-paths` on its
  default branch. Without that file, or with a pattern the reviewer cannot
  match, its pull requests are not read — the consent C4 asks for, the same file
  that lets the code tools read it;
- a private one needs the GitHub App on the owner's account, now with **Pull
  requests: read-only** beside **Contents: read-only**. A token is minted for
  that one repository, and reads its record, its declaration and the pull
  request. Without the App, or when the mint fails, the repository is not
  readable.

A repository refused for one of these is named in the summary with the reason. A
reference to another repository's issue is left out quietly: only pull requests
are read there.

## What a linked pull request is

GitHub's `/pulls/<n>` record says what the number is. One that is not a pull
request is skipped quietly, since the number is an issue that
[spec 003](003-the-reviewer-reads-issues.md) may read instead.

The model gets each pull request's title, state, whether it was merged, and its
text — not its comments or its code, which the code tools read in spec 001.

In a public repository, or one whose visibility is unknown, only a pull request
its owner, a member or a collaborator wrote is read, by GitHub's
`author_association`; this holds for another repository's record too, whose
visibility decides. A pull request left out is named in the summary with the
reason, and nothing it says reaches the model.

| Limit                              | Value      | Source                                       |
| ---------------------------------- | ---------- | -------------------------------------------- |
| Pull requests read                 | 5          | Chosen; not measured                         |
| Numbers looked up                  | 20         | Chosen: only GitHub tells an issue from a PR |
| Characters, all of them            | 20,000     | Chosen: what linked issues share in spec 003 |
| Characters searched for references | 200,000    | Chosen: a long thread costs no more          |
| Time reading them                  | 30 seconds | Chosen: as for linked issues                 |

The first ones named are read. One that does not fit is cut, and the summary
names what was cut or left out. Linked pull requests are read when
`max-tool-calls` is 0 as well.

## A linked pull request is evidence of what was proposed

A quote from a linked pull request is evidence for a finding, with
`pull request #12` as its source, or `pull request owner/name#12` for another
repository's, so a change that contradicts a related pull request can block the
merge. It shows what was proposed or done there, not what this code does: a
claim about the code needs a quote from the code, which is asked of the model
and not enforced.

## Failing to read one never fails the review

A missing permission, a deleted pull request or an outage leaves it out, and the
summary says so. No text of GitHub's error reaches the model or the log.

## Verification

Tests in `.github/scripts/`, with a fake model and a fake GitHub, are to prove:

- **V1.** With `read-pull-requests` off, no pull request is requested and the
  request to the model is unchanged.
- **V2.** A reference in the title, description, comment or review is found, and
  a bot's comment is not searched; `#12`, `owner/name#12`, a pull URL and an
  issue URL all count.
- **V3.** A reference of another owner's repository is not followed; one of the
  same owner's is.
- **V4.** A number that is not a pull request is skipped quietly, and a linked
  one is read with its title, state, merged and text.
- **V5.** Another repository's pull request is left out when it is less visible
  than the caller, of another owner, or does not declare its private paths; with
  the declaration it is read.
- **V6.** In a public repository, or one of unknown visibility, a pull request
  an outsider wrote reaches the model neither as a linked pull request nor as
  its title.
- **V7.** The limits hold, and the summary names what was cut, left out or not
  looked up.
- **V8.** A quote from a linked pull request supports a blocking finding, and
  the summary names the pull requests read.
- **V9.** A failed request leaves the review running, and no error text reaches
  the model or the log.
- **V10.** Every request is a GET, and a redirect is not followed.
