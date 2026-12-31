# Architecture decision records

Each record states a decision, the alternative it rejected, and what it costs.
A record is never edited after it is accepted; a changed decision is a new
record that supersedes it.

| ADR                                                                     | Decision                                                                         | Status   |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------- |
| [0001](0001-skills-read-conventions-instead-of-being-copied.md)         | Shared skills read each repository's conventions instead of being copied into it | accepted |
| [0002](0002-deploys-wait-for-ci-and-take-releases-only.md)              | Deploys wait for CI and take releases only                                       | accepted |
| [0003](0003-main-takes-reviewed-pull-requests-and-admins-can-bypass.md) | `main` takes reviewed pull requests, and admins can bypass                       | accepted |
| [0004](0004-production-takes-releases-only.md)                          | Production takes releases only                                                   | accepted |
| [0005](0005-the-reviewer-explores-code-with-read-only-tools.md)         | The reviewer explores code with read-only tools                                  | accepted |
| [0006](0006-a-github-app-opens-the-release-pull-request.md)             | A GitHub App opens the release pull request                                      | accepted |
| [0007](0007-a-reply-starts-a-review.md)                                 | A reply starts a review                                                          | accepted |
| [0008](0008-the-reviewer-runs-from-its-own-commit.md)                   | The reviewer runs from its own commit, not from the workflow's text              | accepted |
| [0009](0009-one-tool-reads-github-from-a-list-of-paths.md)              | One tool reads GitHub, from a list of paths                                      | accepted |
