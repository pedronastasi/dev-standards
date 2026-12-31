# ADR-0009 — One tool reads GitHub, from a list of paths

**Status:** accepted · **Date:** 2026-12-30

Adds to [ADR-0005](0005-the-reviewer-explores-code-with-read-only-tools.md),
whose tools and rules for reading code stay as they are.

## Context

The reviewer cannot read the issue a pull request says it closes, so it cannot
tell whether the change does what was asked. Releases and earlier pull requests
are out of its reach too, and each would need a tool, a schema and checks of
its own.

ADR-0005 made its tools safe by having them read an archive from which private
files were already dropped. Issues are not in an archive: they have to be asked
of GitHub, with a token that can also write to pull requests. Some of GitHub's
paths return code, private files included.

## Decision

**One tool, `github_get`, sends GET requests for the pull request's own
repository, and only to the paths on a list.** The reviewer picks the fields
that are returned. The issues a pull request links are read without the model
asking, since they are the reason for the change.

**All of it is off until a repository turns it on**, because nothing can tell
whether the text of an issue holds private data.

Rejected:

- **A tool for each kind of record.** The checks would be written again each
  time, and one of them would be wrong.
- **Any path of the API, with some refused.** A path nobody thought of, or one
  GitHub adds later, would return private files.
- **GitHub's MCP server.** It has a read-only mode, but it does not know a
  repository's private paths, and the reviewer would need an MCP client.
- **LangChain or LangGraph.** What they offer here is the loop that answers the
  model's calls, which is some 50 lines today. Every package installed would run
  beside the model's key and the job's token.

## Consequences

- Reading one more kind of record is a line in a list, with its fields.
- Cost: here the list is the guard, not the absence of the data as in ADR-0005.
  A path that returns code, added by mistake, would leak. Spec 003's tests name
  the ones known.
- Cost: every caller has to grant `issues: read` when it moves its pin, whether
  or not it turns this on.
- Revisit if the model needs records of other repositories: the App would need
  more permissions, and the rules on visibility would have to cover them.
