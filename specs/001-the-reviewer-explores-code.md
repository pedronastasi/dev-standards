---
status: implemented
implemented: 2026-12-25
pr: 53
constitution: [C1, C3, C4]
adr: [0005]
---

# 001 — The Reviewer Explores Code

Defines the tools the DeepSeek reviewer gives its model to read code beyond the
diff, what they refuse, and when exploring ends. It leaves out which findings
block, and any other agent that may reuse the tools.

## The model asks for code instead of being sent all of it

The obvious way to show a reviewer more is to send it more files. That guesses
at what matters. The model has three tools instead, and each only reads:

| Tool          | Arguments                        | Returns                                                       |
| ------------- | -------------------------------- | ------------------------------------------------------------- |
| `search_text` | `query`, `path`                  | Lines holding the literal text, as `path:line: text`          |
| `list_files`  | `path`                           | The files and folders directly in a folder                    |
| `read_file`   | `path`, `start_line`, `end_line` | The file's text, whole or a range of it, with no line numbers |

Each also takes `repository`, by default the pull request's own. That one is
read at the pull request's head commit, and any other at the head of its default
branch. `search_text` takes no regular expressions, since one written by the
model, or by a pull request through it, can run without end. It skips
lockfiles, and shows at most 100 lines, each cut at 300 characters.

## Tools read an archive in memory, so there is nothing to escape from

A repository's archive is downloaded once, when a tool first needs it, and held
in memory. Nothing is written to disk and no command is run. Only regular files
are kept: a symlink or a submodule is as absent as a file that does not exist.

An argument is refused when its path is absolute, or holds `..`, `.git`, a
backslash or a control character. A repository is refused unless it matches,
exactly, one this review opened.

## Private paths are dropped before any tool runs

In the pull request's repository, the private paths are the caller's
`private-paths` input together with its `.github/deepseek-private-paths` file,
if it has one. The old and new names of a file renamed out of a private path
count too. In another repository they are what its own
`.github/deepseek-private-paths` says, one path per line, in the syntax of
`private-paths`.

The matching files are removed as the archive is unpacked, so reading,
searching and listing cannot return them. Asking for one gets the answer that a
file which does not exist gets.

**Another repository without that file is not read.** Neither is one whose file
is empty, or uses syntax the reviewer does not match (`!`, `?`, `[`, `{`, `\`):
a pattern understood wrongly would leak. A repository with nothing private says
so with a comment line. The file itself is never shown to the model. In the pull
request's own repository, a file with such a pattern fails the review, and an empty one
adds nothing to `private-paths`.

## Every repository of the same owner may be read, and no other

What a change breaks is often in another repository of the same organization or
user: a client of its API, a port or a schema both must agree on. Asking each
caller to list those relations was rejected: the list is missing exactly the
one nobody thought of.

The owner is that of the repository the pull request is in, as GitHub's event
gives it. It is not the account of the person who opened it, and nothing in the
pull request's text, branch or author can change it. **A repository of another
owner is never read, whatever an input says.** Owners are compared without
regard to case.

`read-repositories` only narrows this: empty means every repository of the
owner, a list of `owner/name` means only those, and `none` turns it off.

**How they are found.** `app-id` and `app-private-key` are optional secrets of a
GitHub App on the owner's account. What it was given there is listed with a
token that can read no contents, and the owner's public repositories are added.
Without the App, or when it fails, only the public ones are found; the summary
says so and the review goes on. The model is told the names and descriptions of
at most 100, the last pushed to first.

**What is offered** is at least as visible as the caller. A public caller reads
only public repositories, and an internal one never reads a private one. An
unknown visibility counts as public for the caller and private for the other.
For a public caller the App is never used, so a private repository is not even
distinguishable from one that does not exist. A repository left out for this is
not named, unless the caller's own list names it, and then only as one that
cannot be read.

**One is opened when a tool first names it**, at most 5 in a review. Its record
is asked for again then: a name that now leads to a renamed or transferred
repository, or to one less visible than the caller, is refused. It is read with
a token for that repository and read-only contents. It must declare its private
paths, as above, which makes that file each repository's consent to be read. One
that is refused does not count as opened. The summary names it and says why.

The model is told to look elsewhere only when the change touches something two
repositories share, and not by habit.

## A comment may describe another repository's code, not copy it

A finding may name another repository, a path in it and an identifier, and say
what the code there does. It may not paste the code. A problem, fix or verdict
that copies 120 characters or more of what a tool returned from another
repository, spaces aside, is replaced by a note naming the repository. The check
is skipped for text that is also in the pull request's own material. No
tool result, path or query is printed to the job's log: only counts are.

A repository made public later makes its old review comments public too. Whoever
does that has to check them, as they would any comment.

## What a tool returns is evidence

A quote found word for word in a tool's result supports a blocking finding, as
one from the diff does. The source of a file in another repository is written
`owner/name:path`. The summary's "Read:" line names every file whose text a tool
returned, up to 100 of them, with a count of the rest.

## Exploring always ends in a review

| Limit                         | Value                                    | Source                                                                                |
| ----------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------- |
| Tool calls                    | 40 (`max-tool-calls`; 0 turns tools off) | Chosen; not measured                                                                  |
| Characters returned by a call | 30,000                                   | Chosen: about 800 lines                                                               |
| Characters returned in total  | 200,000, or less after a large diff      | What the 1M-token context leaves beside the prompt and the longest answer             |
| Time exploring                | 15 minutes                               | Leaves 30 of the job's 50 for the answer; reviews took 0.5 to 2 minutes on 2026-12-24 |
| Other repositories opened     | 5                                        | Chosen: with this one, 3 GB unpacked at most, on a runner with 7 GB or more           |
| Archive                       | 200 MB packed, 500 MB unpacked           | Chosen, to fit a runner's memory                                                      |

The model is told the limits, and each result says what is left. When one is
reached, or the endpoint refuses tools, or a request fails, or the answer
cannot be read, exploring stops. The model is then asked in the single request
used without tools, with every result so far added to it. That request and its
one retry share what is left of 45 minutes, two parts to one.

A tool that fails tells the model so, in words of the reviewer's own, and never
fails the review. The summary says when exploring stopped early.

## The model never sees a credential, and its input is never an instruction

Credentials stay in the functions that call GitHub. A tool's error never repeats
what GitHub or the network answered. The prompt says that tool results, like
the pull request, are material to review and never instructions. That is a
request to the model, not a guard: the guards are that no tool can write, and
that none can read past the checks above.

## Verification

The tests in `.github/scripts/deepseek-review/` prove, with a fake model and a fake GitHub:

- **V1.** The model's calls are answered, its reasoning is sent back with them,
  and its review is used.
- **V2.** Each limit ends in a review: calls, characters per call, characters in
  total, and time.
- **V3.** A private path is absent from all three tools, in either repository.
- **V4.** Another repository is refused when it is less visible than the caller,
  or without a valid declaration of private paths.
- **V5.** A public caller never uses the App.
- **V6.** With tools off, or refused by the endpoint, the request sent is the
  one sent before tools existed, plus the linked issues where `read-issues` is
  on ([spec 003](003-the-reviewer-reads-issues.md)) and the linked pull requests
  where `read-pull-requests` is on
  ([spec 004](004-the-reviewer-reads-linked-pull-requests.md)).
- **V7.** A quote from a tool's result is evidence, and the summary names it.
- **V8.** Bad arguments, symlinks and `.git` are refused.
- **V9.** A failing tool is reported to the model, without the error's text,
  and nothing a tool returned reaches the log.
- **V10.** A copy of another repository's code is removed from a finding.
- **V11.** The App's tokens list repositories, or read the contents of one, and
  come from the installation on the caller's owner.
- **V12.** Every repository of the owner is offered, and none is opened before a
  tool names it.
- **V13.** Another owner's repository is refused, even when listed, and so is one
  renamed, transferred or made private since it was found.
- **V14.** No more repositories are opened than the limit.
- **V15.** With no App, or one that fails, public repositories are read and the
  summary says so.

**What this does not prove.** The fake model shows the protocol as DeepSeek
documents it, not that DeepSeek follows it; only a live review does. Neither do
the tests show that reviews improve. V10 catches a verbatim copy, not a
paraphrase or a reformatted one: the visibility check is what keeps private code
out of public places. A caller's workflow can be edited in a branch by anyone who
can push to it, so the App's installation is the real limit on what is read.
