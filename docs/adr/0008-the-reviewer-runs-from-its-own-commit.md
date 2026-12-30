# ADR-0008 — The reviewer runs from its own commit, not from the workflow's text

**Status:** accepted · **Date:** 2026-12-30

Supersedes the wording of clause C3 of the
[constitution](../../specs/000-constitution.md) on the code a reusable workflow
runs.

## Context

A repository that calls a reusable workflow gets its YAML and none of the files
beside it. On 2026-12-06 the DeepSeek workflow checked its script out at
`github.job_workflow_sha`. That value was empty in a called workflow, so the
checkout took `main`, and a caller's pin fixed the YAML but not the reviewer. The
script has been embedded in the YAML since, by a tool that copies it and a test
that fails when the two differ.

By 2026-12-30 that had 1,864 lines copied into a workflow. It also kept them in
one file, since an embedded script has nothing beside it to import.

GitHub now documents `job.workflow_repository` and `job.workflow_sha`: the
repository and the commit of the workflow file that defines the job, given for
this use.

## Decision

**The workflow checks out `.github/scripts` from its own repository, at its own
commit, and runs the script from there.** A caller's pin on the workflow is then
the pin of everything it runs.

**A value that is not a repository and a full commit stops the job before the
checkout.** With an empty one `actions/checkout` succeeds with other code: the
newest reviewer, or the caller's own repository, whose code must never run (C4).

Rejected:

- **Keeping the copy.** It is safe, but the file can only grow, and each change is
  in the diff twice.
- **A bundle built from several files**, committed and embedded. It lets the
  source be split and keeps the copy, with a build step more.
- **An action of its own, in this repository.** The workflow would have to pin its
  commit, which does not exist until the workflow that names it is committed.

## Consequences

- The reviewer can be split into files, and written in TypeScript, which Node runs
  as it is.
- A review makes one more download, and fails when GitHub does not answer it.
- GitHub Enterprise Server does not have these values, so the workflow does not
  run there.
- A caller changes nothing but its pin.
- Revisit if GitHub withdraws the values. The first step then fails and says why.
