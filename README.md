# dev-standards

The development standard shared by my repositories, in one place so it is
installed rather than copied. Copies drift: the same skills copied into two
repositories had diverged by over a hundred lines within weeks.

| Part                                                     | What it gives a repository                                             |
| -------------------------------------------------------- | ---------------------------------------------------------------------- |
| [`sdlc` plugin](plugins/sdlc/)                           | Claude Code skills for specs, ADRs, implementing specs, issues and PRs |
| [Node CI](.github/workflows/node-ci.yml)                 | A reusable workflow: checks, spec metadata, secrets, Semgrep, CodeQL   |
| [Python CI](.github/workflows/python-ci.yml)             | The same for a Python repository managed with uv                       |
| [Release](.github/workflows/release-please.yml)          | A reusable release-please workflow                                     |
| [Release commit](.github/workflows/release-commit.yml)   | A reusable check: is this commit a release? Deploys gate on it         |
| [DeepSeek Review](.github/workflows/deepseek-review.yml) | A reusable workflow: a DeepSeek code review on every PR                |
| [Renovate preset](default.json)                          | Shared dependency-update policy                                        |
| [Spec metadata](docs/spec-metadata.md)                   | The rules every `specs/` folder follows, enforced in CI                |

## Install the plugin

In Claude Code:

```
/plugin marketplace add pedronastasi/dev-standards
/plugin install sdlc@dev-standards
```

A repository that has adopted the standard lists the marketplace and the
plugin in its `.claude/settings.json`, so Claude Code offers to install it to
anyone who opens that repository.

## Skills

| Skill                  | Use it to                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------- |
| `/sdlc:adopt`          | Bring a repository up to the standard, or audit one that adopted it for gaps       |
| `/sdlc:spec`           | Settle what a spec must say in an interview, then write it, sized for one small PR |
| `/sdlc:adr`            | Pressure-test a decision, then record it                                           |
| `/sdlc:implement-spec` | Build a `specified` spec in its own worktree, tests citing each Verification item  |
| `/sdlc:open-pr`        | Open a PR that follows the template, then loop until its review is clean           |
| `/sdlc:screenshots`    | Put before-and-after screenshots of a frontend change in its PR                    |
| `/sdlc:fix-issue`      | Fix a GitHub issue in a worktree, open the PR, and answer the review until clean   |
| `/sdlc:new-skill`      | Add a skill, in the plugin, in one repository, or personally                       |

The skills are generic. Each reads the `## Conventions` table in the
repository's `CLAUDE.md` for its paths, commands and private-data rules, so a
repository that needs a different value changes its table, not a copy of the
skill. Skills that only make sense in one repository (a data-migration checklist, say) stay
in that repository's `.claude/skills/`.

## Use the workflows and the preset

`/sdlc:adopt` writes these. By hand:

```yaml
# .github/workflows/ci.yml
jobs:
  standard:
    uses: pedronastasi/dev-standards/.github/workflows/node-ci.yml@main
    permissions: { contents: read, security-events: write }
    with: { node-versions: '[22, 24]' }
```

A Python repository calls `python-ci.yml` instead, with
`python-versions: '["3.13", "3.14"]'`. It installs with uv and runs mypy, ruff,
pytest and the build, each when the repository has it.

```yaml
# .github/workflows/deploy.yml: deploys a release once CI passes on it
on:
  workflow_run: { workflows: [CI], types: [completed], branches: [main] }
jobs:
  release:
    if: ${{ github.event.workflow_run.conclusion == 'success' }}
    uses: pedronastasi/dev-standards/.github/workflows/release-commit.yml@main
    with: { sha: '${{ github.event.workflow_run.head_sha }}' }
  deploy:
    needs: release
    if: needs.release.outputs.is-newest-release == 'true'
```

A deploy never gates on release-please's `release_created`: that runs when
the release PR merges, without waiting for CI on the release commit
([ADR-0002](docs/adr/0002-deploys-wait-for-ci-and-take-releases-only.md)).

A promotion to production takes releases only too, older ones included so it
can roll back: it asks the same workflow for `is-release` and refuses any other
commit ([ADR-0004](docs/adr/0004-production-takes-releases-only.md)).

```json
// renovate.json
{ "extends": ["github>pedronastasi/dev-standards"] }
```

The preset pins every GitHub Action and reusable workflow to a full commit,
with its version in a comment (`@<sha> # v4.2.0`). A tag such as `@v4` or a
branch such as `@main` can be moved to different code, which then runs with
the workflow's secrets; a pinned commit changes only through a Renovate pull
request someone merges. That includes the `uses:` lines calling this
repository's workflows, so a change here reaches a repository when its pin
moves, not on the next run. A caller that passes `standards-ref` gives
it the same commit and the same comment (`standards-ref: <sha> # v0.12.1`), and
Renovate moves both in one pull request. Without the comment it moves only the
`uses:` line, and `standards-ref` is moved by hand.

`main` changes only through a pull request with one approval; admins can bypass
that, from a pull request only
([ADR-0003](docs/adr/0003-main-takes-reviewed-pull-requests-and-admins-can-bypass.md)).
The rule is a repository setting, created from
[`ruleset.json`](plugins/sdlc/skills/adopt/templates/ruleset.json):

```sh
gh api -X POST repos/<owner>/<repo>/rulesets \
  --input plugins/sdlc/skills/adopt/templates/ruleset.json
```

GitHub deletes a pull request's branch when it merges, and points any open pull
request based on that branch at the one it merged into. This is a repository
setting too:

```sh
gh api -X PATCH repos/<owner>/<repo> -F delete_branch_on_merge=true
```

Private repositories in an organisation without GitHub Advanced Security pass
`codeql: false`. Semgrep still runs there: its open rules for JavaScript,
TypeScript, React, Node.js and Python need no account, and any finding fails the
build. A line reviewed as safe is marked `// nosemgrep: <rule id>` (`#` in Python) with the
reason beside it, rather than switching the rule off; `semgrep-rules` changes
the packs and `semgrep: false` skips the scan.

### The release pull request's checks

GitHub holds the checks of a pull request opened with `GITHUB_TOKEN` until
someone selects **Approve workflows to run** on it. A release PR merged before
that shows failed runs with no jobs, which `gh run view` puts down to a
"workflow file issue". To have them run on their own, let a GitHub App open the
release PR ([ADR-0006](docs/adr/0006-a-github-app-opens-the-release-pull-request.md)):

1. Create a GitHub App on the account that owns the repositories, with
   **Contents** and **Pull requests** both read and write, and no webhook.
   Install it on the repositories that release. An App that is not public
   installs only on the account that owns it, so another account needs its own.
2. Store its client ID and a private key as the secrets
   `RELEASE_APP_CLIENT_ID` and `RELEASE_APP_PRIVATE_KEY`.
3. Pass them in `release.yml`:

```yaml
jobs:
  release:
    uses: pedronastasi/dev-standards/.github/workflows/release-please.yml@<sha>
    permissions: { contents: write, pull-requests: write }
    secrets:
      app-client-id: ${{ secrets.RELEASE_APP_CLIENT_ID }}
      app-private-key: ${{ secrets.RELEASE_APP_PRIVATE_KEY }}
```

Tags and releases the App creates also start workflows that listen for them,
which `GITHUB_TOKEN`'s do not.

Without the App, an organisation repository also needs Settings → Actions →
General → "Allow GitHub Actions to create and approve pull requests" on for
release-please to open its PR.

### DeepSeek review in pull requests

The DeepSeek Review workflow reviews every pull request against the
repository's own rules — its `CLAUDE.md` conventions, its constitution, and the
specs and ADRs the change cites or touches — driven by DeepSeek's
`deepseek-flash` model (V4.1 Flash) at `high` reasoning effort, the way the Claude reviewer
did. It reports only what a maintainer must act on: bugs, breaches of the
constitution or a spec, code that breaks a design principle, private data, or a
`## Why` or Verification table that does not hold up.

**What it reads.** Besides the diff, the review reads three layers, each with
its own budget so one cannot crowd out another:

- **Rules:** `CLAUDE.md`, and the constitution its Conventions table names.
- **Specs and ADRs:** the ones the PR's title or body cites (a bare `specs/022`
  is resolved to its file), the ones it changes, the ones its changed files
  cite, and the ADRs those specs list in their `adr:` frontmatter. The folders
  come from the Conventions table's `Specs` and `ADRs` rows.
- **Code:** the current text of each changed file, lockfiles and binaries
  aside.

The summary comment ends with what it read, and what it cut, left out or could
not find. A finding blocks only if it quotes that material word for word; one
resting on what the model recalls of a library or a vendor's API is posted as
non-blocking. So a spec that relies on a third-party contract should quote it,
with its source and the date it was read.

**What it can look up.** The model may also search, list and read other files
of the repository, at the pull request's head commit, through three read-only
tools: the callers of a changed function, say. `max-tool-calls` limits it (40 by
default) and `0` turns it off. The summary names every file it read this way.
What the tools refuse, and every limit, is in
[spec 001](specs/001-the-reviewer-explores-code.md). It means that **any file
outside the private paths can reach the model**, so check that list first.

**Reading other repositories.** When a change touches something two repositories
share, such as an API and its client, the model may also read the other one. It
may read any repository with the same owner (organization or user) as the one the
pull request is in, and never another owner's. Each repository opts in with a
`.github/deepseek-private-paths` file on its default branch: its private paths in
the syntax below, or only a comment line such as `# nothing private` when it has
none. Without that file it is not read, and the summary says so.

Public repositories need nothing else. Private ones need a GitHub App on the
owner's account with **Contents: read-only** and, for the linked pull requests of
private repositories, **Pull requests: read-only** as well, given the repositories
that may be read; its ID and private key go in two secrets:

```yaml
jobs:
  review:
    uses: pedronastasi/dev-standards/.github/workflows/deepseek-review.yml@<sha>
    secrets:
      deepseek-api-key: ${{ secrets.DEEPSEEK_API_KEY }}
      app-id: ${{ secrets.REVIEWER_APP_ID }}
      app-private-key: ${{ secrets.REVIEWER_APP_PRIVATE_KEY }}
```

`read-repositories` narrows this to a list of `owner/name`, one per line, or
turns it off with `none`, for the code tools and for linked pull requests
alike. A public repository reads only public ones and never uses the App.

**Reading linked issues.** With `read-issues: true`, the model also gets the
issues of the same repository that the pull request's title or description
links, and checks the change against what they ask. It is off by default:
`private-paths` does not cover an issue, so turn it on only where no issue or
pull request holds private data. In a public repository only issues that its
owner, a member or a collaborator wrote are read. The summary names the ones
read, cut or left out. The limits are in
[spec 003](specs/003-the-reviewer-reads-issues.md).

On or off, the caller has to grant `issues: read`, as the example below does.
**A caller whose pin is from before `read-issues` adds it in the pull request
that moves the pin**: without it GitHub does not start the review.

**Reading linked pull requests.** With `read-pull-requests: true`, the model
also gets the pull requests that the pull request's title, description, comments
and reviews link — `#12`, `owner/name#12` or a URL — in this repository or in
another of the same owner. It is off by default, for the same reason as
`read-issues`: a pull request's text is outside `private-paths`.
`read-repositories` narrows which other repositories may be read. Another
repository's pull request is read only when its `.github/deepseek-private-paths`
declares its private paths, it is at least as visible as this one, and, if
private, the App above has **Pull requests: read-only** beside **Contents:
read-only**. No extra permission is needed: the job already has
`pull-requests: write`. In a public repository only pull requests that its
owner, a member or a collaborator wrote are read. The summary names the ones
read, cut or left out. The limits are in
[spec 004](specs/004-the-reviewer-reads-linked-pull-requests.md).

**Private paths.** Content that must never reach the model, such as a tenant's
config, is listed in the caller's `private-paths` input, one path per line:

```yaml
jobs:
  review:
    uses: pedronastasi/dev-standards/.github/workflows/deepseek-review.yml@<sha>
    with:
      private-paths: |
        config/
        evals/
```

The same list can live in the repository's own `.github/deepseek-private-paths`
file instead, which also covers it when another repository's review reads it;
the two are added together. No tool can read, find or list what is there.

A changed file under one of them is listed by name only: no diff, no full text.
It is never read as a cited spec, and the summary names it as withheld. A
folder ends in `/`, and a glob may use `*` (within a folder) and `**` (across
folders). The PR's title, description and comments are still sent, so do not
paste private content into them.

**Blocking findings close the loop.** A finding whose severity is `critical` or
`high` is posted as an inline comment on the changed line, and the `DeepSeek
Review` check run fails while any remains. Mark that check required in branch
protection, and the PR cannot merge until the blockers are fixed; a clean PR
converges to a green check. `medium` and `low` findings stay in the summary
comment. Each review posts a new summary comment, never editing an
earlier one, so a watcher is notified of every review; it reads the
replies written since the last one, so a point that was answered or fixed is not raised again. It lists at
most `max-findings` points (8 by default) and skips drafts and pull requests
from bots and forks.

**Design breaches block too.** The review holds the files a change touches to DRY,
YAGNI, KISS, clean code, SOLID, separation of concerns, least surprise,
scalability and consistency, and prefers classes to functional style in new modules
(advice, not a block). Repeated logic, code nothing uses, mixed
responsibilities, needless complexity and work that cannot scale are `high`; other
breaches are `medium` or `low`. Old code counts too: a breach in a
function, class or block the change edits blocks, and one elsewhere in a changed file
is reported, so each pull request improves what it touches. The repository's own rules, specs and ADRs win. The rules are in
[spec 005](specs/005-the-reviewer-holds-code-to-design-principles.md).

**When the model's answer cannot be read.** DeepSeek can answer with blank text
or an answer cut at its output limit, mostly on large pull requests. The
review then asks once more at `low` effort, and the summary says so. The job's
log gives the stop reason and the token counts of each failed answer, never
its text. If the second answer cannot be read either, the job fails.

**A reply starts a review.** To answer a finding, comment on the pull request or
on the line. A caller that listens to `issue_comment` and
`pull_request_review_comment`, as the
[template](plugins/sdlc/skills/adopt/templates/workflows/deepseek.yml) does, is
then reviewed again without a push, and the check follows. To update an older caller,
copy the template's `on` and `concurrency` blocks together with the new pin: with the
old `concurrency`, comments on different pull requests cancel each other. No review starts when
the last one had no findings or already read the reply. In a public repository
only its owner, members and collaborators can start one. In a caller without
those events, the next push reads the reply. A comment's run uses the caller's
workflow as it is on the default branch. The rules are in
[spec 002](specs/002-a-reply-starts-a-review.md).

The review needs a `DEEPSEEK_API_KEY` secret, made at
[platform.deepseek.com](https://platform.deepseek.com), and bills DeepSeek's
API directly rather than a subscription.

```yaml
# .github/workflows/deepseek.yml
jobs:
  review:
    uses: pedronastasi/dev-standards/.github/workflows/deepseek-review.yml@main
    permissions: { contents: read, issues: read, pull-requests: write, checks: write }
    secrets:
      deepseek-api-key: ${{ secrets.DEEPSEEK_API_KEY }}
```

It never runs on `pull_request_target` and never reviews a pull request from a
fork, so the API key is never exposed to one. `model` and `base-url` let a
repository review with another DeepSeek model or a compatible endpoint,
`reasoning-effort` chooses `low`, `high` (the default) or `max` thinking, and
`max-findings` changes the limit. The reviewer is
in [`.github/scripts/deepseek-review/`](.github/scripts/deepseek-review/),
which the workflow checks out at its own commit, so a caller's pin fixes both.

## Changing the standard

A change here reaches every repository on its next run, which is the point,
and the risk. Run the checks in [`CLAUDE.md`](CLAUDE.md) before
pushing, and say in the commit which
repositories a breaking change affects. Do not bump `version` in
[`plugin.json`](plugins/sdlc/.claude-plugin/plugin.json) by hand: a `feat:` or
`fix:` commit makes release-please bump it, with the manifest, in the next
release PR.

## License

[MIT](LICENSE)
