# ADR-0005 — The reviewer explores code with read-only tools

**Status:** accepted · **Date:** 2026-12-25

Supersedes the wording of clause C4 of the
[constitution](../../specs/000-constitution.md), which covered only what the
reviewer's script chose to send.

## Context

The DeepSeek review sent one request, with material the script chose: the
diff, the changed files, and the specs and ADRs they cite. The model could not
ask for the callers of a changed function, or for a contract that lives in
another repository, so it guessed or stayed silent. No spec or ADR recorded a
reason for that design.

The reflexive fix is to send more: every file that imports a changed one, say.
It costs the most on the pull requests that need it least, and it still guesses
at what matters.

Letting the model choose what to read raises three questions. This repository
is public and most of its callers are private, so what the model reads must not
surface where fewer people should see it. A pull request's text can carry
instructions to the model. And C4 speaks of a caller's private paths, but says
nothing of another repository's.

## Decision

The model gets three read-only tools: search text, list a folder, read a file.

- **They read an archive held in memory, not a checkout.** The archive of one
  commit is downloaded when a tool first needs it, and private paths, symlinks
  and submodules are dropped as it is unpacked. No tool can reach what is not
  there, so the rule is enforced in one place instead of once per tool. A
  checkout with `grep` was rejected: it puts a shell, a file system and
  symlinks behind every argument the model writes.
- **It may read every repository with the same owner, and none of another.** The
  first draft had each caller list what to read, off by default. That was
  rejected: a relation nobody thought of is the one a review should find. The
  owner is that of the repository the pull request is in, and no input widens
  it.
- **Another repository says what is private in it**, in a file on its default
  branch, `.github/deepseek-private-paths`. Without that file it is not read,
  so adding it is how a repository opts in.
  Having the caller declare the target's private paths was rejected: the caller
  cannot know them, and a new private folder would leak until every caller
  heard of it.
- **A GitHub App with read-only contents reads other private repositories**,
  not a personal token, which carries its owner's access and dies with it. Each
  token is cut down to one repository. When the caller is public the App is
  never used at all.
- **When exploring ends without a review, the model is asked once more in the
  request used before tools existed**, with what the tools returned added to
  it. DeepSeek documents tools with reasoning, and JSON mode, but not tools and
  JSON mode together, so no request combines them (read 2026-12-25).

C4 now covers every repository the reviewer reads, and who may see what it
writes. Its rule for a caller's `private-paths` is unchanged.

## Consequences

- The reviewer can check a caller or a contract instead of guessing, and quote
  it as evidence.
- **Any file in the caller's repository outside `private-paths` can now reach
  DeepSeek**, not only changed and cited ones. A caller must check that list
  before moving its pin, or set `max-tool-calls: 0`.
- A review costs more and takes longer, within the limits in spec 001.
- Cost: a file that `.gitattributes` marks `export-ignore` is missing from the
  archive, so the tools cannot see it.
- Cost: people who can read one private repository may learn the name of another
  with the same owner, and what a finding says about it. Two things limit it: the
  App must be given that repository, and that repository must opt in.

If a repository outgrows the archive's size limit, revisit with a partial clone.
