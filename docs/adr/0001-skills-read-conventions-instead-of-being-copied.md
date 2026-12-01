# ADR-0001 — Shared skills read each repository's conventions instead of being copied into it

**Status:** accepted · **Date:** 2026-12-01

## Context

The spec, ADR, implementation and pull-request skills started life as copies in
each repository's `.claude/skills/`. The reflexive choice is to keep copying,
and its case is strong: a local copy can hardcode exact paths and commands,
needs no indirection, works without installing anything, and can never be
broken by a change made for some other repository.

What forced the question is that the copies did not stay copies. Within weeks,
the same five skills in two repositories differed by 100 to 200 lines each, and
an improvement made in one never reached the other. Each new repository would
have added another fork to keep in step by hand.

## Decision

Shared skills live once, in the `sdlc` plugin, and read every
repository-specific value from the `## Conventions` table in that repository's
`CLAUDE.md`.

## Consequences

One fix reaches every repository, and adopting the standard in a new
repository is a table and a few pointer files rather than a set of copies.

The cost is that a change here reaches every repository at once, including
ones it breaks; a repository that needs stability pins the marketplace to a
tag. The skills are also more abstract to read, written against `<Specs>` and
`<Checks>` instead of real paths, and a repository cannot use them at all
until it has the table. Contributors need the plugin installed, which the
repository's `.claude/settings.json` offers but cannot force.

Revisit if repositories start needing different **steps** rather than
different **values**: when a skill's behaviour has to branch on more than a
couple of conventions rows, that skill should be split, or kept local in the
repository that needs it.
