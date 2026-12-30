---
name: adopt
description: Bring a repository up to the shared development standard - CLAUDE.md with a Conventions table, a constitution, specs and ADR folders, the pull request template, CI and release workflows calling the shared reusable ones, Renovate extending the shared preset, release-please, the sdlc plugin enabled for everyone who opens the repo, and a protected main branch. In a repository that already adopted, audits it against the current standard and lists the gaps. Use when the user says "adopt the standard", "set up SDLC here", "bring this repo up to standard", "add specs and ADRs to this repo", "audit this repo against the standard", "what is missing from the standard here", or starts reviving an older repository.
---

# Adopting the standard in a repository

Templates live in `templates/` next to this file. Every file this skill writes
is either a template with values filled in, or a short file that **points at**
the shared repository rather than copying it. If you find yourself pasting a
shared skill or workflow body into the repository, stop: that is the drift this
plugin exists to prevent.

## When it applies

A repository with no `## Conventions` table in its `CLAUDE.md`. If the table
exists, the repository has adopted already: do not scaffold it again, follow
[Auditing a repository that adopted](#auditing-a-repository-that-adopted).

Adopting is **scaffolding only**. Migrating the code (a TypeScript port, new
tooling, removing a leaked secret) is separate work, done afterwards in its own
branches — and specified with `/sdlc:spec` where it changes behaviour.

## Step 0 — Read, then interview

Read first, so the questions are informed: `README*`, `package.json` or
`pyproject.toml`, the lockfile (which package manager?), `.github/workflows/`, existing `CLAUDE.md`,
`CONTRIBUTING.md`, and `git log --oneline | head -30`. Run
`git ls-files | grep -iE 'credential|secret|\.env$|\.pem$|key'`: a committed
secret is reported to the user before anything else, because it must be
**rotated** whatever else happens.

Then ask, in one `AskUserQuestion` round, skipping what the reading answers:

1. **What counts as private data here?** Customers, users, orders, ID
   numbers, phone numbers, prompts, prices… This fills the **Private data** row
   and the constitution's first clause.
2. **Where do the leak words come from?** A config file on this machine, a
   database, or "ask me each time". With the last, `/sdlc:fix-issue` asks only
   in a public repository; in a private one it searches for patterns instead.
3. **Language.** English in code, docs, tests and commits is the default; where
   does user-facing copy in another language live?
4. **Does it deploy, publish a package, or neither, on release?** A deploy
   gets `deploy.yml`; a package gets a publish job in `release.yml`. Both
   decide the release-please `release-type`. If it deploys, ask too whether a
   person promotes to production after a test environment: that gets
   `promote.yml`.
5. **Is the repository public, or private in an organisation?** Private
   organisation repositories without GitHub Advanced Security cannot run
   CodeQL (`codeql: false`), and need "Allow GitHub Actions to create and
   approve pull requests" switched on for release-please.
6. **Constitution clauses.** Propose the candidates in
   `templates/constitution.md` plus any the reading suggests (a single module
   for an external SDK, a hard latency budget…); have them pick.

Play the plan back as a list of files, then write them all without stopping.

## A Python repository

The templates are written for Node and pnpm. For Python, managed with uv, the
steps are the same with these values:

| Where                            | Value                                                                                                                                                                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conventions: Tests               | `tests/`                                                                                                                                                                                                                            |
| Conventions: Bootstrap           | `uv sync --locked`                                                                                                                                                                                                                  |
| Conventions: Checks (CI order)   | `uv run mypy && uv run ruff check && uv run ruff format --check && uv run pytest`, each one the repository has                                                                                                                      |
| Conventions: Build               | `uv build`, or `none` without a build system                                                                                                                                                                                        |
| CI (step 7)                      | `templates/workflows/ci-python.yml`, saved as `ci.yml`, with `python-versions` set to every version `requires-python` admits                                                                                                        |
| Releases (step 8)                | `"release-type": "python"`; the manifest takes the version in `pyproject.toml`                                                                                                                                                      |
| Releases (step 8), `extra-files` | In the `"."` package: `{ "type": "toml", "path": "uv.lock", "jsonpath": "$.package[?(@.name.value=='<name>')].version" }`, with the project's name. Without it a release leaves `uv.lock` behind and `uv sync --locked` fails on it |

A repository that uses another manager has no shared CI: say so, and offer to
move it to uv as separate work.

## Steps — after the plan is approved

1. **Branch**: `git switch -c chore/adopt-dev-standards` from an up-to-date
   `main`. Never adopt on `main`.
2. **`CLAUDE.md`**: keep anything useful already there. Add a short project
   overview and a commands table if missing, then append
   `templates/claude-conventions.md` with every `{{…}}` filled in and every row
   checked against the repository (real commands, real paths). A row that
   names a command the repository does not have is a lie the skills will act on.
   `{{SCREENSHOTS}}` is, for a frontend, the command that serves it on invented
   data with `{port}` for its port, then how the address picks a state; `none`
   for a repository without pages, or without invented data to serve.
3. **Constitution**: `specs/000-constitution.md` from
   `templates/constitution.md`, keeping only the chosen clauses, renumbered
   C1…Cn without gaps, with `{{PRIVATE_DATA}}` and `{{COPY_LOCATION}}` filled
   from the interview and the template comment deleted.
4. **ADRs**: `docs/adr/README.md` from `templates/adr-index.md`. If a decision
   was settled in this session (a framework port, a database), offer
   `/sdlc:adr` for it after adopting — do not write ADRs inside this skill.
5. **Spec index**: `node <plugin>/scripts/spec-index.mjs`, then the same with
   `--check` (`<plugin>` is two directories above this skill's base directory).
6. **Pull request template**: `.github/pull_request_template.md` from
   `templates/pull_request_template.md`, with the Verification rows set to the
   repository's real check commands.
7. **CI**: `.github/workflows/ci.yml` from `templates/workflows/ci.yml`. Set
   `node-versions` to every Node line `engines` admits (Python: the table above)
   and `codeql` per question 5. Move repository-specific checks from the old
   workflow into extra jobs there; delete the old workflow files it replaces.
   Copy `templates/workflows/deepseek.yml` too, unchanged. It runs only once
   a `DEEPSEEK_API_KEY` secret exists; tell the user, since it cannot be done
   from a branch.
8. **Releases**: `.github/workflows/release.yml` from
   `templates/workflows/release.yml`, plus `release-please-config.json` and
   `.release-please-manifest.json` from `templates/`, with the current
   `package.json` version in the manifest. The release PR's checks wait for
   a person's approval until a GitHub App opens it (dev-standards README, "The
   release pull request's checks"); tell the user, since the App and its
   secrets cannot be added from a branch. A repository that deploys gets
   `.github/workflows/deploy.yml` from `templates/workflows/deploy.yml`: it
   runs once CI passes on `main` and deploys only a release (ADR-0002). Move
   any existing deploy steps into its `deploy` job, and any step every green
   commit needs, such as building an image, into a job beside `release`.
   Never gate a deploy on `release_created`; that does not wait for CI. A
   repository that publishes a package keeps its publish job in `release.yml`,
   gated on `release_created`, as the template shows (ADR-0002).
   A repository that promotes to production by hand gets
   `.github/workflows/promote.yml` from `templates/workflows/promote.yml`,
   which refuses a commit that is not a release (ADR-0004). Fill
   `{{READ_TEST_SHA}}` with the command that prints the commit the test
   environment recorded after its last healthy deploy, and
   `{{PRE_RELEASE_SHA}}` with the commit production runs now if no release
   names it, or with nothing.
9. **Renovate**: `renovate.json` from `templates/renovate.json`, adding only
   rules this repository needs beyond the shared preset.
10. **Plugin for everyone**: merge `templates/claude-settings.json` into
    `.claude/settings.json`, so anyone opening the repository is offered the
    marketplace and the `sdlc` plugin. Delete any local copies of the shared
    skills from `.claude/skills/`; keep genuinely repository-specific ones.
    No `spec:index` script goes in `package.json`: the skills run spec-index
    from the plugin and CI from the shared repository, so there is no copy to
    drift.
11. **Format** with the repository's formatter, if it has one.
12. **Commit** as `chore: adopt the shared development standard`, then offer
    `/sdlc:open-pr`.
13. **Protect `main`**, once the repository is on GitHub (ADR-0003). List what is
    there first: `gh api repos/<owner>/<repo>/rulesets` and
    `gh api repos/<owner>/<repo>/branches/<default>/protection`, where
    `<default>` is what `gh api repos/<owner>/<repo> --jq .default_branch`
    prints. With neither, and
    the user's OK, create the ruleset:
    `gh api -X POST repos/<owner>/<repo>/rulesets --input <templates>/ruleset.json`.
    Where rules exist, change them to match instead of adding a second set, and
    never drop a stricter one without asking. Offer to require the repository's
    CI checks and `DeepSeek Review`, by the names a finished pull request
    shows; DeepSeek skips bots, so an admin has to bypass for Renovate's. Check
    the result with `gh api repos/<owner>/<repo>/rules/branches/<default>`.
14. **Delete branches on merge**, with the user's OK, as in step 13:
    `gh api -X PATCH repos/<owner>/<repo> -F delete_branch_on_merge=true`. The
    answer must show `"delete_branch_on_merge": true`. Branches merged before
    stay; list them and ask before deleting any.

## Auditing a repository that adopted

The standard grows after a repository adopts it, and nothing tells the
repository. The audit finds what it is missing. It changes nothing, in files or
in settings, until the user approves the gaps to close.

1. **Read `origin/main`**, after a `git fetch`, not the working tree, and this
   skill's templates and ADRs from the newest plugin version:
   `claude plugin marketplace update dev-standards` if the installed one is
   behind. Settings come from `gh api`.
2. **Check each row**, and give the evidence: a file and line, or what the
   API answered.

   | Area          | What the standard asks                                                                                                                                                                                                                                          |
   | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | Conventions   | Every key of `templates/claude-conventions.md`, each value true: its paths exist and its commands run                                                                                                                                                           |
   | Constitution  | Present, with the clauses numbered without gaps                                                                                                                                                                                                                 |
   | Indexes       | spec-index `--check` passes; every ADR has a row in the ADR index                                                                                                                                                                                               |
   | CI            | `ci.yml` calls `node-ci.yml` or `python-ci.yml`; `deepseek.yml` is there with the template's `on` and `concurrency` blocks, and its `DEEPSEEK_API_KEY` secret exists, in the repository or the organisation                                                     |
   | Releases      | `release.yml`, `release-please-config.json` and the manifest exist, Actions may open pull requests, releases have in fact been published, and the release PR's checks run without approval (`release.yml` passes the release App's secrets, to a pinned commit) |
   | Deploys       | `deploy.yml` waits for CI and gates on `is-newest-release` (ADR-0002); nothing deploys on a plain push to `main`                                                                                                                                                |
   | Promotions    | The production workflow gates on `is-release` and fails on any other commit but one named pre-release exception, gone once production has a release to roll back to (ADR-0004)                                                                                  |
   | Pins          | Every `uses:` names a full commit; those calling dev-standards are not behind a change this repository needs                                                                                                                                                    |
   | Renovate      | `renovate.json` extends the shared preset                                                                                                                                                                                                                       |
   | Plugin        | `.claude/settings.json` offers the marketplace and enables `sdlc`; no local copy of a shared skill                                                                                                                                                              |
   | Pull requests | The template has `## Why` and a Verification table naming the repository's real checks                                                                                                                                                                          |
   | `main`        | A ruleset or protection that matches `templates/ruleset.json` or is stricter (ADR-0003); `delete_branch_on_merge` is on                                                                                                                                         |

3. **Tell a gap from a decision.** A difference the repository explains, in an
   ADR, a spec, its conventions table or a comment, is a decision: list it
   apart, with where it is explained. A row that does not apply, such as
   Deploys in a library, is reported as that, not as a gap. A row you could
   not check, for lack of access, is reported as not checked, never as met.
4. **Report**: the gaps first, worst first, each with its evidence, what it
   lets go wrong and the step above that closes it; then the decisions, then
   what already matches, in one line.
5. **Close what the user picks**, following that step. A gap that changes
   behaviour, such as what a deploy ships, goes through `/sdlc:spec` first,
   since a spec may require today's behaviour. Settings need the user's OK one
   by one, as in steps 13 and 14.

## House rules

- Never commit secrets or real customer data while scaffolding, including as
  examples in the constitution or the conventions table.
- Report what you could not fill in. A `{{…}}` left in a committed file is a
  bug; ask instead.
- CI goes green only if the repository's scripts pass. If the old code fails
  lint or tests, say so in the PR and leave fixing it to its own branch rather
  than weakening the check.

## Worked example

[`pedronastasi/manychat-sdk`](https://github.com/pedronastasi/manychat-sdk) is
the smallest repository that meets the standard: `CLAUDE.md`, ADRs, CI with
secrets scanning and CodeQL, release-please and Renovate.
