---
name: open-pr
description: Open a pull request whose body follows the repository's pull request template - `## Why` first, a Verification table with real numbers and spec citations, the human checkboxes answered honestly - after a leak check, and only once the user has seen the body, unless /sdlc:fix-issue calls it. Use when the user says "open a PR", "create the PR", "raise a pull request", "write the PR description", "ship this branch", or when /sdlc:implement-spec reaches its last step.
---

# Opening a pull request

Read the `## Conventions` table in the repository's `CLAUDE.md` first. If it is
missing, stop and offer `/sdlc:adopt`.

## When it applies

The branch has commits not on `origin/main` that should go up for review. To
update an existing PR's body, follow the same steps and finish with
`gh pr edit N --body-file` instead of `gh pr create`.

Not for: a branch with nothing committed (commit first), or `main` (branch
first, ideally in a worktree).

## Steps

1. **See what is actually on the branch:**

   ```sh
   git fetch origin
   git log --oneline --no-merges origin/main..HEAD
   git diff --stat origin/main...HEAD
   gh pr list --head "$(git branch --show-current)"
   ```

   If a PR already exists for the branch, edit it instead of opening another.

2. **Run the leak check** before writing a word of the body.
   - **Leak words**: get them as the conventions table says, or ask the user
     (called from `/sdlc:fix-issue`, follow its step 8 instead of asking).
     Then `git log -p origin/main..HEAD | grep -niE 'word1|word2'` — every
     commit, not only the final diff, reaches `main` with merge commits.
   - **Language**: if the table says English only, run
     `git diff origin/main...HEAD | grep -nP '^\+.*[\x{A1}\x{BF}\x{C0}-\x{FF}]'`
     and check each hit is in a path the table allows.
   - **Secrets**: no `.env` values, tokens or keys in the diff.

   On a hit, stop and tell the user. Fixing it may need a history rewrite, and
   that is their call.

3. **Get the Verification numbers.** Reuse this session's numbers if no commit
   landed since they were taken. Otherwise run `<Checks>` (with `<Checks env>`
   copied from the CI workflow) and `<Build>`, and the spec check:
   `node <plugin>/scripts/spec-index.mjs --check --specs <Specs> --tests <Tests>`
   (`<plugin>` is two directories above this skill's base directory).

   Record counts ("212 passed, 3 skipped; 91.4% statements"), not "green". A
   check you did not run goes in the table as **not run**, with the reason.
   Never leave a cell blank, and never fill one in from memory.

4. **Take the screenshots** when the branch changes what a page looks like and
   the **Screenshots** row is not `none`: follow `/sdlc:screenshots`. Take and
   read them now; publish them with the PR, in step 7, since publishing puts
   them in the repository. When they could not be taken, the body says **not
   taken** and why.

5. **Draft the body** from `.github/pull_request_template.md`, read fresh each
   time. Write it to the scratchpad, not the repository.
   - Delete every `<!-- -->` prompt; they are instructions to the author.
   - `## Why` first: the problem, the constraint or the decision, and what was
     rejected. Someone who thinks the change is wrong must be able to point at
     the sentence they disagree with. Restating the diff fails that test.
   - `## What changed`: short bullets that orient a reader in the diff.
   - `## Screenshots`: from step 4. Delete it when no page changed.
   - `## Verification`: the template's table with real results. For a
     behavioural change, list the spec's `§ Verification` items and the test
     that proves each one.
   - `## Risk`: what breaks, and what happens if it does. Delete it when no
     behaviour changed — `n/a` is noise.
   - `## Follow-ups`: deferred work. Delete it if there is none.
   - Checkboxes: tick one only when true, with the reason on the same line. An
     unticked box with an explanation beats a false tick.
   - End with the attribution line from the session's instructions, if any.

6. **Title** = the commit subject carrying the change: a conventional prefix
   (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`, `ci:`; `!` for a
   breaking change) and an imperative sentence.

7. **Show the title and body to the user and wait,** since a PR is visible to
   everyone with access the moment it exists. Do not wait when
   `/sdlc:fix-issue` called this skill, or when the user already asked for the
   PR to be opened without a review of its body. A leak check hit (step 2)
   stops either way. Then publish the screenshots, if any, put their Markdown
   in the body, and open it:

   ```sh
   git push -u origin HEAD
   gh pr create --base main --title "<title>" --body-file <scratchpad>/pr-body.md
   ```

8. **If the branch implements a spec**, add `pr: N` to its frontmatter,
   regenerate the index with spec-index, commit
   `docs: record PR N in spec NNN`, and push.

## House rules

- No real customer data, `.env` values or credentials in the body or in its
  screenshots. It is the one surface `.gitignore` cannot protect. If a bug needs an
  example, invent one.
- No checklist of things CI already runs, and no "Test plan" list of boxes.

## Worked example

Read the repository's **Example PR** if the conventions table sets one.
Otherwise, this is the standard to meet:

```md
## Why

Exports were built on request by hand, about twice a week. A CSV endpoint
removes that work. JSON was rejected: everyone asking opens the file in a
spreadsheet.

## Verification

| Check                  | Result                                  |
| ---------------------- | --------------------------------------- |
| `pnpm test:coverage`   | 212 passed, 3 skipped; 91.4% statements |
| spec-index `--check`   | 14 specs consistent                     |
| Load test on 100k rows | **not run**: no staging data yet        |

- [x] **No private data.** Every row in the fixtures is invented.
```

Its Why names the rejected alternative, its table holds counts and marks an
unrun check **not run** with the reason, and the checkbox says why it is ticked.
