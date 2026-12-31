---
status: specified
constitution: [C1, C4]
adr: [0005, 0009]
---

# 003 — The Reviewer Reads Issues

Defines how the DeepSeek reviewer reads the issues a pull request links, and
the one tool that lets its model read other GitHub records of the same
repository. It leaves out other repositories' issues, workflow runs and their
logs, and anything that writes to GitHub.

## One tool with a list of paths, not one tool per feature

The reflexive way to give the model issues is a `read_issue` tool, then one for
releases, then one for pull requests. Each is a new schema, a new set of checks
and one more place to get them wrong. There is one tool instead, `github_get`,
and a list of the paths it accepts. Reading something more is a line in that
list, with the fields it returns.

[ADR-0009](../docs/adr/0009-one-tool-reads-github-from-a-list-of-paths.md) has
what else was rejected: GitHub's MCP server and a framework such as LangChain.

## It is off until a repository turns it on

`read-issues` is an input of the workflow, `false` by default. Off, no issue is
requested, `github_get` is not offered, and the request to the model is the one
sent without this spec.

**`private-paths` covers files, and an issue is not one.** A customer's name in
an issue would reach DeepSeek, and nothing here can recognise it. So whoever
turns this on first checks that the repository's issues and pull requests hold
no private data, and keeps it so.

The job needs `issues: read`, on or off, because a called workflow declares its
permissions once. GitHub refuses to start a called workflow that asks for more
than its caller grants, so **a caller adds `issues: read` in the pull request
that moves its pin**. The release that brings this is marked as breaking, and
the adopted template has the permission.

## The issues a pull request links are always read

They are the reason for the change, so they are not left to the model to ask
for. `#59`, `owner/name#59` and an issue's URL count, in the title or the body,
with or without a word such as "Closes". A number that is a pull request's is
skipped, and so is a link to another repository.

The model gets each issue's title, state and text, not its comments, which it
can ask for with the tool. It is told to check whether the change does what the
issue asks, and that a pull request may say it does only part.

| Limit                       | Value  | Source                                           |
| --------------------------- | ------ | ------------------------------------------------ |
| Issues linked               | 5      | Chosen; not measured                             |
| Numbers looked up           | 20     | Chosen: only GitHub tells an issue from a PR     |
| Characters, all of them     | 20,000 | Chosen: what replies share in spec 002           |
| Entries in a page of a list | 30     | GitHub's default for a list, measured 2026-12-30 |

The first ones named are read. One that does not fit is cut, and the summary
names what was cut or left out. Of the numbers past the 20 looked up it gives only
the count, since any of them may be a pull request's. Reading them all may take 30
seconds, a number chosen too; what has not come by then is left out.

Linked issues are read when `max-tool-calls` is 0 as well. Editing an issue
starts no review.

## `github_get` reads this repository, and only the paths listed

It takes `path` and `query`. The path is relative to the pull request's own
repository, whose address the reviewer adds, and no argument names another.

| Path                  | Returns                                                     |
| --------------------- | ----------------------------------------------------------- |
| `issues`              | Number, title, state, labels, author and date of each       |
| `issues/<n>`          | The same, and the text                                      |
| `issues/<n>/comments` | Author, date and text of each, for a pull request too       |
| `pulls`               | Number, title, state, author and date of each               |
| `pulls/<n>`           | The same, and the description                               |
| `pulls/<n>/comments`  | Author, date, file, line and text of each comment on a line |
| `releases`            | Tag, name, date and text of each                            |

`query` takes `state`, `labels`, `sort`, `direction`, `since` and `page`, and
nothing else. `<n>` is a whole number from 1. Any other path or parameter is
refused before a request is made.

**The list exists because some of GitHub's paths return code.** `contents`,
`git/blobs`, `commits`, `compare` and `pulls/<n>/files` would return the files
that [spec 001](001-the-reviewer-explores-code.md) withholds. They are never
added to it: code is read with that spec's tools. For the same reason only the
fields above are returned. A comment on a line comes without its `diff_hunk`,
and one on a private path is left out.

The method is always GET, set by the reviewer and not by the model. A redirect
is not followed, here or for a linked issue: an issue moved to another
repository answers with one, and would be read from there.

A call spends from spec 001's limits of calls, characters and time.
`max-tool-calls: 0` turns this tool off with the others.

## In a public repository only its own people are read

Anyone can write an issue in a public repository, and its text can carry
instructions to the model. There, and where the visibility is unknown, only
what the owner, a member or a collaborator wrote is read, by GitHub's
`author_association`. Releases do not carry one, and only someone who can write
to the repository can publish them.

This holds for each issue, pull request and comment, and for its title in a
list. A linked issue left out is named in the summary by its number, with the
reason. The tool says how many entries it left out, and nothing of what they
say.

Everywhere, the prompt says that this text is material and never an
instruction. As in spec 001, that is a request and not a guard.

## An issue proves what was asked, not what the code does

A quote from a linked issue is evidence for a finding, with `issue #59` as its
source, so a change that does not do what its issue asks can block the merge. A
claim about the code needs a quote from the code, which is asked of the model
and not enforced.

What `github_get` returns is never evidence. An old discussion may be out of
date, so a blocking finding that quotes only that is downgraded, like any other
without evidence.

## Failing to read an issue never fails the review

A missing permission, a deleted issue or an outage leaves the issue out, and
the summary says so. The tool answers the model in words of the reviewer's own,
without the text of GitHub's error. The summary names the issues that were
read, and the job's log has counts only.

## It ships in two parts, and is tried here first

Linked issues come first, and `github_get` after. This spec stays `specified`
until both are in the code.

[Spec 001](001-the-reviewer-explores-code.md) describes the reviewer as it is, so
it is amended by the pull requests that change it, and not before. Until then it
is right, and this spec says what will differ. The one that adds `github_get`
amends:

- its table of three tools, and that every tool takes `repository`: this one
  does not;
- "What a tool returns is evidence", and its V7: only for the three that read
  code.

The one that adds linked issues amends its V6: with tools off, the request is
the one sent before tools existed, plus the linked issues where `read-issues`
is on.

`dev-standards` turns it on first. After about ten reviews there, a number
chosen and not measured, the developer decides whether issues led to findings
worth having before another repository does.

## Verification

Tests in `.github/scripts/`, with a fake model and a fake GitHub, are to prove:

- **V1.** With `read-issues` off, no issue is requested, the tool is not
  offered, and the request to the model is unchanged.
- **V2.** Each form of link is found. A pull request's number and another
  repository's issue are skipped.
- **V3.** The limits on linked issues hold, and the summary names what was cut
  or left out.
- **V4.** A path or a parameter outside the lists is refused with no request
  made: another repository, `..`, an encoded slash, and each path named above
  that returns code.
- **V5.** Every request is a GET, and a redirect is not followed.
- **V6.** Only the listed fields are returned: no `diff_hunk`, and no comment on
  a private path.
- **V7.** In a public repository, or one of unknown visibility, what an outsider
  wrote reaches the model neither as a linked issue nor through the tool, its
  title included.
- **V8.** A quote from a linked issue supports a blocking finding, and one from
  `github_get` does not.
- **V9.** A failed request leaves the review running, and no error text reaches
  the model or the log.
- **V10.** Calls spend from the limits of spec 001, and `max-tool-calls: 0`
  turns the tool off and not the linked issues.
- **V11.** The workflow and the adopted template both have `issues: read`.

**What this does not prove.** No test can tell that an issue holds private data,
or that a comment quotes a private file: turning the setting on is a person's
judgement. A trusted person may paste a stranger's words into an issue, and
those are read. Whether reviews improve is for the trial to show.
