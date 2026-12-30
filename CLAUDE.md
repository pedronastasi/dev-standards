# CLAUDE.md

## Project overview

The development standard shared by Pedro Nastasi's repositories, installed
rather than copied (ADR-0001): the `sdlc` Claude Code plugin in
`plugins/sdlc/`, reusable GitHub workflows in `.github/workflows/`
(`node-ci.yml`, `python-ci.yml`, `release-please.yml`, `release-commit.yml`,
`deepseek-review.yml`), and the Renovate
preset in `default.json`. Other repositories consume it by pinned commit or
through the plugin marketplace in `.claude-plugin/marketplace.json`. It has no
build, and no script needs a dependency to run: `package.json` is only for the
type check of the reviewer, which is TypeScript that Node runs as it is.

## Commands

| Command                                                                         | Purpose                                                       |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `node --test 'plugins/sdlc/scripts/*.test.mjs' '.github/scripts/**/*.test.mjs'` | Script tests                                                  |
| `npm run typecheck`                                                             | Type check of the reviewer, after `npm ci`                    |
| `npx --yes prettier@3.10.3 --check .`                                           | Format check                                                  |
| `npx --yes --package renovate@45.55.0 renovate-config-validator default.json`   | Validate the Renovate preset (and, with no file, this repo's) |
| `node plugins/sdlc/scripts/spec-index.mjs --specs specs --tests .`              | Regenerate `specs/README.md`                                  |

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
- `.github/scripts/deepseek-review/` is the reviewer. `deepseek-review.yml` checks
  it out at its own commit, so a caller's pin covers the code it runs (ADR-0008),
  and runs `main.ts`; `review.ts` makes one review. `material/` gathers what the
  model reads and withholds what is private, `model/` holds the prompts, the
  tools and the requests, `report/` checks the answer and writes it on the pull
  request, `github/` talks to GitHub, and `shared/` holds the types and what
  several folders use. `github/archive.ts`, `github/repositories.ts` and
  `model/tools.ts` know nothing of a pull request, so another agent can use them.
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
| Tests             | Co-located `*.test.mjs` in `plugins/sdlc/scripts/` and under `.github/scripts/` (`node --test`); spec-index runs with `--tests .`                                                       |
| Spec citation     | header comment `specs/NNN-slug.md § Verification`; `(specs/NNN Vn)` in the test name                                                                                                    |
| Bootstrap         | `npm ci --ignore-scripts`                                                                                                                                                               |
| Checks (CI order) | `node --test 'plugins/sdlc/scripts/*.test.mjs' '.github/scripts/**/*.test.mjs' && npm run typecheck && npx --yes prettier@3.10.3 --check .`                                             |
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
