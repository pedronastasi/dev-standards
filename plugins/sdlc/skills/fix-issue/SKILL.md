---
name: fix-issue
description: Take a GitHub issue from open to a reviewed pull request - pick one (or take the number given), fix it in its own worktree from origin/main with the specs and tests that cover it amended, run CI's checks, open the PR with /sdlc:open-pr without asking first, then answer the review bot and watch CI until both are clean. Use when the user says "fix issue 59", "pick an issue and fix it", "work through the issues", "handle the review comments", "make the reviewer happy", "watch the PR", or pastes an issues URL.
---

# Fixing an issue, through review

Read the `## Conventions` table in the repository's `CLAUDE.md` first.
`<Specs>`, `<Tests>`, `<Worktrees>`, `<Bootstrap>`, `<Checks>`, `<Checks env>`
and `<Build>` below come from it. If it is missing, stop and offer
`/sdlc:adopt`. The issue may live in another repository than the session's
working directory: read that repository's table, and work in its clone.

## When it applies

An issue describes a defect or a small change whose expected behaviour is
already clear. Use something else when:

- the issue asks for new behaviour no spec covers, or leaves a decision open:
  write the spec with `/sdlc:spec` (or record the decision with `/sdlc:adr`)
  and implement it with `/sdlc:implement-spec`;
- only the review of an open PR is left: start at step 9.

## Steps

1. **Pick the issue.** Given a number, take it. Otherwise list them and skip
   any that another PR or branch already covers:

   ```sh
   gh issue list -R <owner/repo> --state open --limit 50
   gh pr list -R <owner/repo> --state open --search "<number> in:body"
   ```

   Prefer a `bug` with a reproduction, an expected result and the files to
   look at. Skip bot issues (Renovate's Dependency Dashboard) and anything that
   needs a product decision. Tell the user which one you took and why, in one
   line, and go on unless they asked to choose. In a public repository whose
   **Leak words** row says to ask the user, ask for them now (step 8).

2. **Read the issue in full** (`gh issue view N`): the problem, the
   reproduction, the **expected** result, and the files it names. The
   expected list is the acceptance test. Then read the specs that cover the
   behaviour (`grep -rln '<a phrase from the issue>' <Specs>`) and the tests
   that assert it. A test asserting the old behaviour is not wrong. It
   records a rule the fix changes, and the spec changes with it.

3. **Make a worktree from a fresh `origin/main`.** Never fix in the shared
   checkout. It may sit on someone's unmerged branch, and leaving it there
   is part of the job.

   ```sh
   git fetch origin
   git worktree add --no-track <Worktrees>fix-<slug> -b fix/<slug> origin/main
   ```

   Run `<Bootstrap>`. If the toolchain is not on `PATH` (a version manager
   such as nvm only loads in interactive shells), find the binary and
   prepend its directory. Do not install a different version.

4. **Fix the class of problem, not just the instance.** If the issue reports
   one heading out of order, check every heading on that page. If it reports
   one duplicated message, check the other states that render it. The
   reviewer will find the sibling you skipped, and so will the next user.

5. **Amend the specs in the same branch** where the fix changes what they
   say, in the prose and in `§ Verification`. A behaviour with no
   Verification item gets one. A test cites the clause it proves, not the
   nearest describe block (see the **Spec citation** row).

6. **Run CI's checks, in CI's order, and keep the numbers:** `<Checks>` with
   `<Checks env>` copied from the workflow, then `<Build>`, then
   `node <plugin>/scripts/spec-index.mjs --check --specs <Specs> --tests <Tests>`
   (`<plugin>` is two directories above this skill's base directory). Use the
   `--tests` value CI uses. Another value rewrites the index header for
   nothing.

7. **Go on to the PR without asking.** Running this skill is the user's
   go-ahead to commit, push this branch, open its PR and reply to its review.
   It covers nothing else: never a merge, nor a force-push to another branch.
   Stop and ask only when:
   - the user asked to see the change before it goes up;
   - a check fails and the fix for it is outside the issue;
   - the fix turned out to need a decision the issue does not make;
   - the repository is public and the leak words are still missing (step 8);
   - the leak check finds something.

8. **Commit, rebase, and open the PR.**
   - Run the leak check (the **Leak words** row) over every branch commit.
     When the row says to ask the user, it depends on who can read the PR
     (`gh repo view <owner/repo> --json visibility`). In a public repository,
     ask for the words in step 1, so the run is not held up later, and do not
     open the PR without an answer. In a private one, do not ask: search for
     email addresses, long numbers, phone numbers and tokens, read the diff
     for anything copied from a real record, and say in the PR that no list
     of words was searched.
   - Commits: one `docs:` commit for the spec amendments if they stand
     alone, then `fix: <imperative> (#N)`.
   - If `origin/main` moved, run `git rebase origin/main`, then run step 6
     again. The numbers in the PR come from the rebased branch.
   - Open the PR with `/sdlc:open-pr`, with `Closes #N` in the body. It opens
     the PR without asking, and leaves the review to this skill's step 9 rather
     than starting a loop of its own. In `## Why`, say what
     was kept and what was rejected. Under Verification, list what you did not
     check (a browser, an accessibility scan) as **not run**, with the reason.
     From here on `<PR>` is the pull request's number, from `gh pr create`'s
     output; `N` stays the issue's.

9. **Wait for CI and the review.** Opening the PR is not the end of the run:
   go straight on to this step, and repeat steps 9 to 11 until step 12 says to
   stop. Run this as a background command where the harness can (it notifies
   you when the command exits); otherwise run it in the foreground, and expect
   it to block for minutes:

   ```sh
   until [ "$(gh pr checks <PR> --json bucket -q '[.[]|select(.bucket=="pending")]|length')" = 0 ]; do sleep 20; done
   gh pr checks <PR>
   gh pr view <PR> --json comments,reviews
   gh api repos/<owner/repo>/pulls/<PR>/comments
   ```

   The review bot posts a new summary comment on every review and names the
   commit it read (the standard's DeepSeek Review starts it with
   `<!-- deepseek-review -->` and writes "review of `<sha>`"). Read the one
   naming the head commit. Earlier ones are history. Blocking findings also
   come as inline comments on the changed lines.

10. **Answer every finding, blocking or not.** Check each one against the
    code first, because the bot can be wrong. Then either fix it and say so
    in the commit, or reply on the PR with the evidence for why it stays. The
    bot drops a finding that the reply settles. A finding about a missing
    test or the wrong spec citation is a real defect. Never weaken a test, a
    threshold or a spec to silence a finding. Run step 6 again, push, and go
    back to step 9. When the repository's review workflow lists
    `issue_comment`, a reply alone starts a review: wait for its new summary
    comment, since that run is not among the PR's checks. Post one comment
    that answers every finding, after the push if there is one, not one for
    each. In a repository without that event, a non-blocking finding is
    settled once answered; a blocking one fails the bot's check, so rerun that
    workflow after replying (`gh run rerun <run id>`).

11. **Keep the PR body true.** After each fix, update the test counts, the
    citations, the screenshots the fix made out of date
    (`/sdlc:screenshots`) and `## What changed` with `gh pr edit <PR> --body-file`.

12. **Stop** when every check passes and the review of the head commit has
    no findings, or only non-blocking ones settled by a reply. Stop too when
    the bot repeats a finding you have answered twice, and show the user both
    sides. Never merge: that is the user's call. Report the PR link, what the
    review raised and how each finding was settled, and anything you left as
    **not run**.

## House rules

- Work only in the worktree. `cd` does not persist between shell calls in
  some harnesses, so begin each command with `cd <worktree> &&`.
- Fixtures, examples and replies to the bot are invented. A real user's or
  customer's details never go in the diff, the PR or a comment.
- Follow the **Language** row in code, tests and commit messages, even when
  the issue is written in another language.
- One issue per branch. A second problem you find becomes a new issue or a
  suggested follow-up, not a bigger diff.

## Worked example

An issue reports that the settings page shows "Your trial ended" twice, once
as a heading before the page's `h1`. A finished branch
(`git log --oneline origin/main..HEAD`):

```
c3d4e5f fix: make the plan card's title an h2 and cite the rule in 012 V4 (#41)
b2c3d4e fix: say the trial ended once, below the page title (#41)
a1b2c3d docs: say the ended notice shows once in spec 012
```

The spec commit and the fix went up together. The last commit answers two
findings from the bot's first review. One was a second heading out of order
that the issue had not named (step 4). The other was a test citing the wrong
spec clause (step 5). The bot's review of `c3d4e5f` found nothing, and the run
stopped there, unmerged.
