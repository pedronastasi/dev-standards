# ADR-0006 — A GitHub App opens the release pull request

**Status:** accepted · **Date:** 2026-12-25

## Context

release-please opened its pull request with `GITHUB_TOKEN`. When that token
creates or updates a pull request, GitHub creates the workflow runs in an
"approval-required" state, until "a user with write access to the repository"
selects "Approve workflows to run"
([GitHub docs](https://docs.github.com/en/actions/concepts/security/github_token),
read 2026-12-25). Nobody did, so every release PR merged with its checks unrun.
The runs then ended as failures with no jobs, their page saying "This workflow
run required approval but was not approved before it expired", and `gh`
guessing at a broken workflow file.

The case for doing nothing is that a release PR changes only a version and a
changelog, and CI runs again on `main` before anything deploys. But red checks
that mean nothing teach people to merge past red checks.

## Decision

`release-please.yml` takes the client ID and private key of a GitHub App and
opens the pull request with a token from it, limited to the calling repository
and to contents and pull requests. GitHub's docs name an App or a personal
access token as the way to have the checks run without approval. The App is
chosen because a personal token belongs to one person and carries their access.

Both secrets are optional: without them `GITHUB_TOKEN` opens the pull request
as before. With only one of them the job fails, so a half-finished setup is
seen.

## Consequences

- Costs an App per account, and a private key to keep. That key can write to
  every repository the App is installed on, so it is a separate App from the
  reviewer's, which only reads.
- The reviewer still skips the release PR: its author is a bot either way.
- Tags and releases made with the App's token start workflows that listen for
  them. No repository on the standard had one when this was accepted.

Revisit if GitHub lets a repository trust its own `GITHUB_TOKEN` pull requests.
