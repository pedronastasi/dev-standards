# ADR-0002 — Deploys wait for CI and take releases only

**Status:** accepted · **Date:** 2026-12-09

## Context

The standard's `release.yml` template put deploy jobs beside release-please,
gated on its `release_created` output. That job runs when the release PR
merges, on the push, without waiting for CI on the release commit: a release
whose CI fails deploys all the same.

Repositories that deploy found the gap and each built its own answer. One
deployed from a `workflow_run` of CI, which waits for it, but took every green
commit, so a feature merged before its release PR reached the test
environment, and a promotion that ships "what the test environment runs"
shipped unreleased code. Another added a check of its own that the commit was
a release. By December 2026 three repositories ran two different rules, with
the same check copied into one of them, the drift ADR-0001 was written
against.

## Decision

A deploy runs from the repository's `deploy.yml`, on a `workflow_run` of CI
on `main`, so it waits for CI and runs only when it passed. It deploys only a
release: the commit a release-please PR merges, the only one on `main` that
modifies `.release-please-manifest.json` against its first parent; the commit
that first adds it, when a repository adopts release-please, is not a release. The
reusable `release-commit.yml` answers that, and also whether a newer release
follows the commit on the branch; the caller's deploy job needs its
`is-newest-release` output, so a release whose CI completes after a newer
one's never deploys over it. A job every green commit needs, such as building an
image a promotion by SHA can take, runs beside the check without depending on
it. `/sdlc:adopt` writes `deploy.yml` from its template.

Rejected:

- **Gate on `release_created` in `release.yml`.** Simplest, and gives the tag
  name for free, but it does not wait for CI, which is the reason for this
  decision.
- **Deploy every green commit.** Quickest to try a change in the test
  environment, but it then runs code no release names, and so does any
  promotion that takes what it runs.
- **Wait for CI inside `release.yml`,** polling the release commit's checks.
  Waits on a timer instead of an event, and a slow CI run fails the deploy
  rather than delaying it.

## Consequences

- One rule for every repository that deploys: the test environment runs a
  release, and a promotion that takes what it runs ships one.
- The check lives once, here; a caller pins it like the other reusable
  workflows (C3).
- Cost: a change reaches the test environment only once its release PR
  merges, one more merge before trying it there.
- Cost: a `workflow_run` deploy runs the workflow file from the default
  branch, not from the commit it deploys, so a change to `deploy.yml` takes
  effect for the next CI completion on `main`, not on its own pull request.
- Publishing a package is not covered: it still runs from `release.yml` on
  `release_created`, as the template shows. Revisit if a repository publishes a package whose CI can
  fail after its release PR merged.
