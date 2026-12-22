# ADR-0003 — `main` takes reviewed pull requests, and admins can bypass

**Status:** accepted · **Date:** 2026-12-22

## Context

The standard said nothing about protecting `main` beyond marking the DeepSeek
check as required, so each repository was set up by hand, or not at all. In
December 2026, of seven repositories that had adopted it, two had no protection,
one had rules that were switched off, two asked for a pull request without an
approval, and two asked for one approval.

The reflexive choice for repositories with one maintainer is a pull request
with no approval: GitHub does not let anyone approve their own, so a required
approval can only be met by a second person. That gives the maintainer nothing
to bypass, but it also lets anyone else with write access, or a bot, merge
without a person having looked.

## Decision

The default branch of every repository that adopts the standard changes only
through a pull request with one approval, and cannot be deleted or
force-pushed. Repository admins can bypass the approval, from a pull request
only. `/sdlc:adopt` creates the ruleset from `templates/ruleset.json`.

## Consequences

- One rule in every repository, and a new one starts with it.
- Whoever is not an admin, and every bot, needs a person's approval.
- Cost: a lone maintainer bypasses the rule to merge each of their own pull
  requests. The bypass covers the whole ruleset, required checks included, so
  GitHub no longer stops them from merging over a failed check: they have to
  look.
- Cost: the Renovate preset's automatic merge of patch updates waits for an
  approval.
- It is a setting, not a file: nothing in CI notices when it is changed or
  switched off by hand.
- Which checks are required stays each repository's own choice.

If a second maintainer joins, revisit the bypass. If waiting patch updates pile
up, revisit letting Renovate through.
