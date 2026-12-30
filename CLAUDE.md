# CLAUDE.md

## Project overview

The development standard shared by Pedro Nastasi's repositories, installed
rather than copied (ADR-0001): the `sdlc` Claude Code plugin in
`plugins/sdlc/`, reusable GitHub workflows in `.github/workflows/`
(`node-ci.yml`, `python-ci.yml`, `release-please.yml`, `release-commit.yml`,
`deepseek-review.yml`), and the Renovate
preset in `default.json`. Other repositories consume it by pinned commit or
through the plugin marketplace in `.claude-plugin/marketplace.json`. It has no
`package.json` and no build: every script is plain Node with no dependencies.

## Commands

| Command                                                                       | Purpose                                                       |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `node --test 'plugins/sdlc/scripts/*.test.mjs' '.github/scripts/*.test.mjs'`  | Script tests                                                  |
| `npx --yes prettier@3.10.3 --check .`                                         | Format check                                                  |
| `npx --yes --package renovate@45.55.0 renovate-config-validator default.json` | Validate the Renovate preset (and, with no file, this repo's) |
| `node .github/scripts/embed-review.mjs`                                       | Copy `deepseek-review.mjs` into `deepseek-review.yml`         |
| `node plugins/sdlc/scripts/spec-index.mjs --specs specs --tests .`            | Regenerate `specs/README.md`                                  |

## Architecture

- `plugins/sdlc/skills/` holds the shared skills; each reads the repository's
  `## Conventions` table instead of hardcoding paths. `adopt/templates/` holds
  the files `/sdlc:adopt` fills in.
- `plugins/sdlc/scripts/spec-index.mjs` generates and checks a repository's
  spec index, per `docs/spec-metadata.md`; it runs from the plugin cache and
  from `node-ci.yml` and `python-ci.yml`.
- Those two workflows share every job but `verify`: change one, change the
  other. `.github/scripts/workflows.test.mjs` fails when they differ, or when a
  workflow runs an action, container, npx package or download that is not
  pinned.
- `plugins/sdlc/scripts/screenshots.mjs` takes a pull request's before-and-after
  screenshots and publishes them on the repository's `pr-screenshots` branch,
  per `skills/screenshots/SKILL.md`. It runs from the plugin cache and gets
  Playwright through `npx`.
- `.github/scripts/deepseek-review.mjs` is the reviewer's source. It is
  embedded into `deepseek-review.yml` by `embed-review.mjs`, so a caller's pin
  covers the code it runs; edit the `.mjs`, then re-embed.
- `.github/workflows/ci.yml`, `deepseek.yml` and `release.yml` are this
  repository's own workflows; the others are reusable ones for callers.

## Conventions

Read by the `sdlc` plugin's skills
([pedronastasi/dev-standards](https://github.com/pedronastasi/dev-standards)).
Keep the keys exactly as written; change only the values. A value of `none`
means the repository does not have that thing.

| Key               | Value                                                                                                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Specs             | `specs/`                                                                                                                                                                                |
| Constitution      | `specs/000-constitution.md`                                                                                                                                                             |
| ADRs              | `docs/adr/`                                                                                                                                                                             |
| ADR index         | `docs/adr/README.md`                                                                                                                                                                    |
| Tests             | Co-located `*.test.mjs` in `plugins/sdlc/scripts/` and `.github/scripts/` (`node --test`); spec-index runs with `--tests .`                                                             |
| Spec citation     | header comment `specs/NNN-slug.md § Verification`; `(specs/NNN Vn)` in the test name                                                                                                    |
| Bootstrap         | none                                                                                                                                                                                    |
| Checks (CI order) | `node --test 'plugins/sdlc/scripts/*.test.mjs' '.github/scripts/*.test.mjs' && npx --yes prettier@3.10.3 --check .`                                                                     |
| Checks env        | none                                                                                                                                                                                    |
| Build             | none                                                                                                                                                                                    |
| Screenshots       | none                                                                                                                                                                                    |
| Private data      | Anything from the repositories that adopt the standard: their customers' and users' names, ID and phone numbers, email addresses, orders, `.env` values and private `CLAUDE.md` content |
| Leak words        | Ask the user for the names, ID numbers and phone numbers to search for; none are stored on disk                                                                                         |
| Language          | English for everything in the repository (C2); there is no user-facing copy in another language                                                                                         |
| Worktrees         | `.claude/worktrees/`                                                                                                                                                                    |
| Merge style       | merge commits                                                                                                                                                                           |
| Example spec      | none yet                                                                                                                                                                                |
| Example ADR       | `docs/adr/0001-skills-read-conventions-instead-of-being-copied.md`                                                                                                                      |
| Example PR        | none yet                                                                                                                                                                                |
