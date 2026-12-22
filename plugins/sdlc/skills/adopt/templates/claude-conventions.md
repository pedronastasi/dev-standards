## Conventions

Read by the `sdlc` plugin's skills
([pedronastasi/dev-standards](https://github.com/pedronastasi/dev-standards)).
Keep the keys exactly as written; change only the values. A value of `none`
means the repository does not have that thing.

| Key                | Value                                                                       |
| ------------------ | --------------------------------------------------------------------------- |
| Specs              | `specs/`                                                                    |
| Constitution       | `specs/000-constitution.md`                                                 |
| ADRs               | `docs/adr/`                                                                 |
| ADR index          | `docs/adr/README.md`                                                        |
| Tests              | `test/`                                                                     |
| Spec citation      | header comment `specs/NNN-slug.md § Verification`; `(specs/NNN Vn)` in name |
| Bootstrap          | `pnpm install --frozen-lockfile`                                            |
| Checks (CI order)  | `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test:coverage`    |
| Checks env         | none                                                                        |
| Build              | `pnpm build`                                                                |
| Screenshots        | {{SCREENSHOTS}}                                                             |
| Private data       | {{PRIVATE_DATA}}                                                            |
| Leak words         | {{LEAK_WORDS}}                                                              |
| Language           | {{LANGUAGE}}                                                                |
| Worktrees          | `.claude/worktrees/`                                                        |
| Merge style        | merge commits                                                               |
| Example spec       | none yet                                                                    |
| Example ADR        | none yet                                                                    |
| Example PR         | none yet                                                                    |
