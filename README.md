# dev-standards

The development standard shared by my repositories, in one place so it is
installed rather than copied. Copies drift: the same skills copied into two
repositories had diverged by over a hundred lines within weeks.

| Part                                                     | What it gives a repository                                             |
| -------------------------------------------------------- | ---------------------------------------------------------------------- |
| [`sdlc` plugin](plugins/sdlc/)                           | Claude Code skills for specs, ADRs, implementing specs and opening PRs |
| [Node CI](.github/workflows/node-ci.yml)                 | A reusable workflow: checks, spec metadata, secrets, Semgrep, CodeQL   |
| [Release](.github/workflows/release-please.yml)          | A reusable release-please workflow                                     |
| [Claude](.github/workflows/claude.yml)                   | A reusable workflow: a review of each PR, and answers to `@claude`     |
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

| Skill                  | Use it to                                                                         |
| ---------------------- | --------------------------------------------------------------------------------- |
| `/sdlc:adopt`          | Bring a repository up to the standard: conventions, constitution, CI, release     |
| `/sdlc:spec`           | Settle what a spec must say through an interview, then write it                   |
| `/sdlc:adr`            | Pressure-test a decision, then record it                                          |
| `/sdlc:implement-spec` | Build a `specified` spec in its own worktree, tests citing each Verification item |
| `/sdlc:open-pr`        | Open a PR whose body follows the template, after a leak check                     |
| `/sdlc:new-skill`      | Add a skill, in the plugin, in one repository, or personally                      |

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
moves, not on the next run. A caller that passes `standards-ref` moves it
in the same pull request, by hand if Renovate did not.

Private repositories in an organisation without GitHub Advanced Security pass
`codeql: false`. Semgrep still runs there: its open rules for JavaScript,
TypeScript, React and Node.js need no account, and any finding fails the
build. A line reviewed as safe is marked `// nosemgrep: <rule id>` with the
reason beside it, rather than switching the rule off; `semgrep-rules` changes
the packs and `semgrep: false` skips the scan. For release-please to open release PRs there, switch on
Settings → Actions → General → "Allow GitHub Actions to create and approve
pull requests".

### Claude in pull requests and issues

The Claude workflow reviews a pull request once, when it opens or leaves
draft, against the repository's own `CLAUDE.md`, constitution and specs. It
leaves comments and never approves or blocks: its findings are advice, so it
is not a required check. It skips drafts and pull requests from bots and
forks. `@claude` in an issue, a pull request comment or a review asks it to
answer or to push a fix to a branch. Only people with write access can
trigger it.

It needs the [Claude GitHub App](https://github.com/apps/claude) on the
repository and a `CLAUDE_CODE_OAUTH_TOKEN` secret, made with
`claude setup-token`, so runs count against that Claude subscription's usage
limits rather than an API bill. `review: false` keeps the `@claude` answers
and drops the automatic review.

### DeepSeek review in pull requests

The DeepSeek Review workflow posts a code review on every pull request, driven
by DeepSeek's `deepseek-v4-flash` model. It never approves or blocks: like the
Claude review, its findings are advice, so it is not a required check. It
skips drafts and pull requests from bots and forks. It needs a
`DEEPSEEK_API_KEY` secret, made at
[platform.deepseek.com](https://platform.deepseek.com), and bills DeepSeek's
API directly rather than a subscription.

```yaml
# .github/workflows/deepseek.yml
jobs:
  review:
    uses: pedronastasi/dev-standards/.github/workflows/deepseek-review.yml@main
    permissions: { contents: read, pull-requests: write }
    secrets:
      deepseek-api-key: ${{ secrets.DEEPSEEK_API_KEY }}
```

It runs on the ordinary `pull_request` event, never `pull_request_target`, so
the API key is never exposed to a fork. `model` and `base-url` let a
repository review with another DeepSeek model or a compatible endpoint.

## Changing the standard

A change here reaches every repository on its next run, which is the point,
and the risk. Run `node --test 'plugins/sdlc/scripts/*.test.mjs'` and
`npx prettier --check .` before pushing, bump `version` in
[`plugin.json`](plugins/sdlc/.claude-plugin/plugin.json) when a skill changes,
and say in the commit which repositories a breaking change affects.

## License

[MIT](LICENSE)
