---
name: screenshots
description: Take before-and-after screenshots of a frontend change, with the base commit and the branch served side by side on invented data, and put them in the pull request as a table. Use when a branch changes what a page looks like, when the user says "add screenshots", "show the before and after", "what does it look like now", or when /sdlc:open-pr reaches its Screenshots step.
---

# Before-and-after screenshots

Read the `## Conventions` table in the repository's `CLAUDE.md` first. The
**Screenshots** row gives `<Serve>`, the command that serves the app on
invented data, with `{port}` where the port goes, and how a page's state is
chosen in its address. `none` means the repository has no pages: stop, there is
nothing to take.

If the row is missing and the repository has a frontend, look for a dev command
with mock data in `package.json`, use it, and tell the user which row to add.

## When it applies

The branch changes something a person sees: layout, text, colour, an element
added or removed, a new state. Not for a change with the same pixels, such as a
refactor, tests, specs or dependencies that leave pages alone. If unsure, take
them: the script leaves out a shot that is the same on both sides.

## Steps

1. **Choose the shots from the diff.** Read `git diff origin/main...HEAD` and
   list each page and state it changes. Take each at the width where the change
   matters: a phone (`375x667`) always, and a laptop (`1440x900`) or tablet
   (`768x1024`) when the layout differs there. Three to six shots are enough
   for most changes. A state reached by a click or a key needs `steps`.

   Write them to the scratchpad, not the repository:

   ```json
   [
     {
       "name": "home-375",
       "title": "Home on a first visit",
       "path": "/?scenario=first-visit",
       "viewport": "375x667"
     },
     {
       "name": "menu-375",
       "title": "The new menu, open",
       "path": "/",
       "viewport": "375x667",
       "only": "after",
       "fullPage": false,
       "steps": [{ "click": "role=button[name=\"Menu\"]" }, { "waitFor": "role=dialog" }]
     }
   ]
   ```

   - `steps`: `click`, `waitFor` (a Playwright selector), `fill`
     (`[selector, text]`), `press` (a key).
   - `only: "after"`: a state that does not exist on the base.
   - `fullPage`: `true` by default. Use `false` for a dialog, or to show what
     is in view without scrolling.

2. **Take them.** The script checks out the commit where the branch left
   `origin/main` in a temporary worktree, runs `<Bootstrap>` there, serves both
   sides on free ports, and stops and removes all it started. It uses the
   working tree for "after", so commit or finish the change first.

   ```sh
   node <plugin>/scripts/screenshots.mjs capture --shots <scratchpad>/shots.json \
     --out <scratchpad>/shots --bootstrap "<Bootstrap>" --serve "<Serve>"
   ```

   `<plugin>` is two directories above this skill's base directory. A `✗` line
   is a shot that failed: a page that answered an error, or, often, a step's
   selector that the base lacks: use
   `only: "after"` if the state is new, or fix the selector. `=` is a shot that
   did not change: if it should have, the change does not work there.

3. **Look at every image** with the tool that reads images. This is the step
   that finds bugs: text cut or wrapped badly, one element over another, a
   spinner or an error in place of the page. Fix what is wrong in the branch
   and take them again. Check too that the data is invented (House rules).

4. **Publish them**, once the user has approved opening or updating the PR, or
   the skill that called this one needs no approval:

   ```sh
   node <plugin>/scripts/screenshots.mjs publish --out <scratchpad>/shots \
     --repo <owner/repo> --branch "$(git branch --show-current)"
   ```

   It commits the images to the repository's `pr-screenshots` branch, which has
   no code and is never merged, and writes `<scratchpad>/shots/screenshots.md`.
   In a private repository only people who can read it see the images.

5. **Put that Markdown in the PR body** under `## Screenshots`. Add a sentence
   above a pair only when the difference is hard to spot.

6. **Take them again** when a later commit, such as an answer to a review,
   changes what they show. Publish and replace the section. A screenshot of an
   earlier version misleads the reviewer.

## House rules

- **Invented data only.** Never point the script at production, at a shared
  test environment or at an API with real records. A published image stays in
  the repository's history, and no scanner reads the names inside it. Without a
  way to serve invented data, do not take screenshots: write **not taken** and
  the reason in the PR.
- Never commit the images to the branch under review.
- Screenshots show what changed. They do not replace a test, and nothing under
  Verification may rest on them alone.

## Worked example

A branch moves the "Start" button of a welcome card below its instructions.
The shots are the card at 375 and at 1440 px, plus the settings page as a
check that it did not move:

```
✓ welcome-375
✓ welcome-1440
= settings-375: the same before and after, left out
2 of 3 shots in /tmp/scratchpad/shots
```

Reading `welcome-375-after.png` shows the help button covering "Start". The
branch gets a fix, the shots are taken again, and the PR carries two pairs.
