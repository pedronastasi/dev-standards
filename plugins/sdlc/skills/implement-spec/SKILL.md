---
name: implement-spec
description: Implement a `specified` spec in its own git worktree, with tests citing each Verification item, the repository's CI checks run, and the spec's frontmatter flipped to `implemented`. Use when the user says "implement spec 024", "build 025", "pick up the next spec", "start a worktree for spec NNN", or hands over a spec number to turn into code.
---

# Implementing a spec in its own worktree

Read the `## Conventions` table in the repository's `CLAUDE.md` first. `<Specs>`,
`<Tests>`, `<Worktrees>`, `<Bootstrap>`, `<Checks>`, `<Checks env>` and
`<Build>` below come from it. If it is missing, stop and offer `/sdlc:adopt`.

## When it applies

The spec exists with `status: specified`, describing behaviour the code does not
have yet.

- No spec, or a vague brief: write one first with `/sdlc:spec`.
- Already `implemented`: say so and stop. A change to it is an ordinary branch.
- A decision the spec does not make comes up: ask the user, and record it with
  `/sdlc:adr` if it is non-obvious. Do not settle it silently in code.
- It needs another spec that is not `implemented` on `origin/main`: say so and
  offer to build that one first. Do not branch from its open pull request.

Several agents may work on the repository at once, each in its own worktree.
Never implement in the shared checkout.

## Steps

1. **Find the spec, and anything already working on it.**

   ```sh
   git fetch origin
   git ls-tree --name-only origin/main <Specs> | grep '/NNN-'
   git branch -a --list '*spec-NNN*'; git worktree list | grep 'spec-NNN'
   ```

   - Not on `origin/main`: the spec is on another branch
     (`git log --all --oneline -- '<Specs>NNN-*'`). Ask whether to wait for its
     merge or branch from it. Do not guess.
   - A branch or worktree already exists: ask whether to resume it. Never start
     a second one.

2. **Create the worktree**, named after the spec file's slug:

   ```sh
   git worktree add --no-track <Worktrees>feat-spec-NNN-slug \
     -b feat/spec-NNN-slug origin/main
   ```

   `--no-track` matters: tracking `origin/main` turns a bare `git push` into a
   push to `main`. Run every later command inside the worktree. If the session
   names a branch to develop on, use that name instead.

3. **Prove the base is green** before touching anything: run `<Bootstrap>`,
   then `<Checks>`. A failure here belongs to `main`. Report it, and do not fold
   a fix into this branch unless the user agrees.

4. **Read before planning**: the spec in full, every clause in its
   `constitution:` list, every ADR in its `adr:` list, and any spec it amends.
   Then give the user a short plan: one line per `§ Verification` item naming
   the test that will prove it, plus the files you expect to touch. Wait for a
   go-ahead if the plan contradicts what the code does now.

   **Count those files** as "One spec is one small pull request" in
   `../spec/SKILL.md` says; read that section now, since it sets the ceiling.
   Over it, do not start: propose how to split the spec, following that
   section, and wait for the user to agree to the split or accept the
   larger pull request. After a split, this branch narrows the spec, adds the
   later pieces as new `specified` specs, and builds only the first.

5. **Implement, tests first where you can.** Each `§ Verification` item gets a
   test cited the way the **Spec citation** row says. Fake only the external
   boundaries (network, third-party APIs, the clock), not your own modules.
   If the branch grows past step 4's ceiling all the same, stop and propose the
   split then, unless the user already accepted the size.

6. **Amend specs in the same branch** wherever the implementation and a spec
   disagree, or this spec says another one changes.

7. **Flip the frontmatter**:

   ```yaml
   status: implemented
   implemented: YYYY-MM-DD # `date +%F`; correct it to the merge date if it differs
   ```

   Then regenerate the index:
   `node <plugin>/scripts/spec-index.mjs --specs <Specs> --tests <Tests>`
   (`<plugin>` is two directories above this skill's base directory), and run
   it again with `--check`. `implemented` needs at least one citing test.

8. **Run CI's checks, in CI's order, and keep the numbers** — the PR quotes
   them. Set `<Checks env>` in the shell first if it is not `none`, copying the
   values from the CI workflow rather than from memory. Then `<Checks>`, then
   `<Build>`. Fix what fails; never weaken a test or a threshold to pass.

9. **Run the leak check, then commit.** See House rules. The subject is a
   conventional commit naming the spec:

   ```
   feat: let users export their data as CSV (spec 003)
   ```

10. **Open the PR with `/sdlc:open-pr`.** It opens the PR without asking,
    records its number in the spec, shares the link, and loops until the
    reviewer is happy.

## House rules

- **Private data and leak words.** Fixtures, test data, comments and commit
  messages are invented. Before every commit, get the distinctive words named
  in the **Leak words** row (or ask the user for them), and grep the branch:

  ```sh
  git log -p origin/main..HEAD | grep -niE 'word1|word2|word3'
  ```

  With merge commits, a word in any branch commit reaches `main` for good.
  Never write those words into a skill, a test or a commit message to explain
  the check — that would be the leak.

- Follow the **Language** row, including test names and log lines.
- Follow any rule in the constitution that names a file or boundary (for
  example, "only one module imports the provider SDK").

## Worked example

A finished branch has this shape (`git log --oneline origin/main..HEAD`):

```
a1b2c3d docs: record PR 41 in spec 003
d4e5f6a feat: let users export their data as CSV (spec 003)
```

One `feat:` commit implements the spec, amends the specs it touches and flips
it to `implemented`, with the tests citing `specs/003` V1…Vn. The second adds
`pr: 41` once the number exists.
