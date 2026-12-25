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
request's own repository, a file with such a pattern fails the review.

## Another repository is read only when the caller lists it

`read-repositories` lists them as `owner/name`, one per line, at most 10. It is
empty by default. For each one the review checks, in this order:

1. **The credential can read it.** `app-id` and `app-private-key` are optional
   secrets of a GitHub App installed on it with read-only contents. The token
   requested covers that repository and that permission only. Without the App,
   only public repositories can be read.
2. **It is at least as visible as the caller.** A public caller reads only
   public repositories, and an internal one never reads a private one. An unknown
   visibility counts as public for the caller and private for the other. For a
   public caller the App is never used, so a private repository is not even
   distinguishable from one that does not exist.
3. **It declares its private paths**, as above.

One that fails a check is left out, the summary says which and why, and the
review goes on.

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

`deepseek-review.test.mjs` proves, with a fake model and a fake GitHub:

- **V1.** The model's calls are answered, its reasoning is sent back with them,
  and its review is used.
- **V2.** Each limit ends in a review: calls, characters per call, characters in
  total, and time.
- **V3.** A private path is absent from all three tools, in either repository.
- **V4.** Another repository is refused when it is off the list, unreadable,
  less visible than the caller, or without a valid declaration of private paths.
- **V5.** A public caller never uses the App.
- **V6.** With tools off, or refused by the endpoint, the request sent is the
  one sent before tools existed.
- **V7.** A quote from a tool's result is evidence, and the summary names it.
- **V8.** Bad arguments, symlinks and `.git` are refused.
- **V9.** A failing tool is reported to the model, without the error's text,
  and nothing a tool returned reaches the log.
- **V10.** A copy of another repository's code is removed from a finding.
- **V11.** The App's token is asked for one repository, with read-only contents.

**What this does not prove.** The fake model shows the protocol as DeepSeek
documents it, not that DeepSeek follows it; only a live review does. Neither do
the tests show that reviews improve. V10 catches a verbatim copy, not a
paraphrase or a reformatted one: the visibility check is what keeps private code
out of public places. A caller's workflow can be edited in a branch by anyone who
can push to it, so the App's installation is the real limit on what is read.
