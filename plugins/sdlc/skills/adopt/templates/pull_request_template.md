## Why

<!--
The problem, the constraint, or the decision - not a summary of the diff.

A reader who thinks this change is wrong should be able to point at the sentence
they disagree with. If no such sentence exists, this is a summary wearing the
heading. Say what was rejected and why, if anything was.
-->

## What changed

<!-- Short. The diff has the detail; this orients the reader inside it. -->

## Screenshots

<!--
For a change a person can see: before and after, on invented data only.
`/sdlc:screenshots` takes them and writes this section. If they could not be
taken, say "not taken" and why. Delete this section when no page changed.
-->

## Verification

<!--
What you actually ran and what it returned. Numbers, not adjectives.
Cite the spec clause a behavioural change satisfies.
-->

| Check                                              | Result |
| -------------------------------------------------- | ------ |
| `pnpm test:coverage`                               |        |
| `pnpm typecheck && pnpm lint && pnpm format:check` |        |
| spec-index `--check`                               |        |

## Risk

<!--
What could break, and what happens if it does. "Nothing" is an answer if it is
true. Delete this section when no behaviour changed.
-->

## Follow-ups

<!--
Deliberately deferred work, so it reads as a decision rather than an oversight.
Delete this section if there is none.
-->

---

<!--
Two checks a job cannot do for you. Everything CI can verify - types, lint,
format, tests, coverage, secrets, CodeQL - is verified by CI and is
deliberately not a checkbox here.
-->

- [ ] **No private data.** No real customer data or `.env` values in this
      description, its screenshots or the diff (C1). A secret scanner catches
      credentials; it does not catch a customer's details pasted as an example.
- [ ] **Specs updated**, if behaviour changed - or this PR says why they were
      not.
