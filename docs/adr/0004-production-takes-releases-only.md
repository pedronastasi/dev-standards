# ADR-0004 — Production takes releases only

**Status:** accepted · **Date:** 2026-12-22

## Context

ADR-0002 made the test environment run releases only, and left the step after
it open: a promotion to production that takes what the test environment runs
ships a release, but the same workflow also accepts a commit typed by hand.
In December 2026 the four repositories with a test environment and a promotion
after it accepted any commit there, so production could run code that no
release names, no changelog lists and the test environment never ran.

The reflexive choice is to keep the typed commit unrestricted. It is the way
back when production breaks, and an emergency is the worst moment for a
workflow to refuse. But what a rollback needs is an older release, not any
commit, and a fix that cannot wait still reaches a release by merging one more
pull request.

## Decision

A promotion to production accepts only a release on `main`, as ADR-0002 defines
one, and refuses any other commit before anything reaches the server. It asks
`release-commit.yml` for `is-release`, not `is-newest-release`, so an older
release stays available to roll back to. A repository whose production runs a
commit from before its first release names that one commit as an exception in
its promotion workflow, and removes it once production has a release to roll
back to.

## Consequences

- What production runs always has a version and a changelog entry.
- Rolling back still works, by typing the commit of an older release.
- `release-commit.yml` now also requires the commit to be on the branch. A
  promotion can be handed any commit, and an open release pull request's own
  commit modifies the manifest too.
- Cost: an urgent fix waits for its release pull request and that commit's CI.
  Nobody can skip that from the promotion workflow.
- Cost: a release is not proof of a green CI run. A release typed by hand whose
  CI failed is accepted; leaving the input empty avoids it, since the test
  environment only runs releases whose CI passed.
- Repositories that already promote have to change their workflow; until each
  does, the old behaviour stays there.

If an outage lasts longer because a fix had to wait for its release, revisit
with an explicit, logged override rather than by accepting any commit again.
