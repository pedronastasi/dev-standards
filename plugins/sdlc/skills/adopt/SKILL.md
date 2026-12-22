---
name: adopt
description: Bring a repository up to the shared development standard - CLAUDE.md with a Conventions table, a constitution, specs and ADR folders, the pull request template, CI and release workflows calling the shared reusable ones, Renovate extending the shared preset, release-please, the sdlc plugin enabled for everyone who opens the repo, and a protected main branch. Use when the user says "adopt the standard", "set up SDLC here", "bring this repo up to standard", "add specs and ADRs to this repo", or starts reviving an older repository.
---

# Adopting the standard in a repository

Templates live in `templates/` next to this file. Every file this skill writes
is either a template with values filled in, or a short file that **points at**
the shared repository rather than copying it. If you find yourself pasting a
shared skill or workflow body into the repository, stop: that is the drift this
plugin exists to prevent.

## When it applies

A repository with no `## Conventions` table in its `CLAUDE.md`. If the table
exists, the repository has adopted already; fix individual gaps instead.

Adopting is **scaffolding only**. Migrating the code (a TypeScript port, new
tooling, removing a leaked secret) is separate work, done afterwards in its own
branches — and specified with `/sdlc:spec` where it changes behaviour.

## Step 0 — Read, then interview

Read first, so the questions are informed: `README*`, `package.json`, the
lockfile (which package manager?), `.github/workflows/`, existing `CLAUDE.md`,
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
   decide the release-please `release-type`.
5. **Is the repository public, or private in an organisation?** Private
   organisation repositories without GitHub Advanced Security cannot run
   CodeQL (`codeql: false`), and need "Allow GitHub Actions to create and
   approve pull requests" switched on for release-please.
6. **Constitution clauses.** Propose the candidates in
   `templates/constitution.md` plus any the reading suggests (a single module
   for an external SDK, a hard latency budget…); have them pick.

Play the plan back as a list of files, then write them all without stopping.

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
   `node-versions` to every Node line `engines` admits and `codeql` per
   question 5. Move repository-specific checks from the old workflow into
   extra jobs there; delete the old workflow files it replaces.
   Copy `templates/workflows/deepseek.yml` too, unchanged. It runs only once
   a `DEEPSEEK_API_KEY` secret exists; tell the user, since it cannot be done
   from a branch.
8. **Releases**: `.github/workflows/release.yml` from
   `templates/workflows/release.yml`, plus `release-please-config.json` and
   `.release-please-manifest.json` from `templates/`, with the current
   `package.json` version in the manifest. A repository that deploys gets
   `.github/workflows/deploy.yml` from `templates/workflows/deploy.yml`: it
   runs once CI passes on `main` and deploys only a release (ADR-0002). Move
   any existing deploy steps into its `deploy` job, and any step every green
   commit needs, such as building an image, into a job beside `release`.
   Never gate a deploy on `release_created`; that does not wait for CI. A
   repository that publishes a package keeps its publish job in `release.yml`,
   gated on `release_created`, as the template shows (ADR-0002).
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
