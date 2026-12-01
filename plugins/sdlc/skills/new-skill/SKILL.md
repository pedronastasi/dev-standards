---
name: new-skill
description: Create a new Claude Code skill, deciding first whether it belongs in the shared sdlc plugin (pedronastasi/dev-standards), in one repository's .claude/skills/, or in the user's personal skills. Use when the user asks to add a skill or a slash command, or wants a workflow that has now been explained more than once captured as reusable instructions.
---

# Creating a skill

## First decide where it belongs

| The skill encodes…                                                              | It goes in                                             |
| ------------------------------------------------------------------------------- | ------------------------------------------------------ |
| A workflow every repository following the standard shares                       | `plugins/sdlc/skills/` in `pedronastasi/dev-standards` |
| Something only this repository has (a path, a format, a command, a domain rule) | `.claude/skills/` in this repository, committed        |
| A personal habit with nothing repository-specific                               | `~/.claude/skills/`                                    |

The shared plugin exists because copies drift: the same skill copied into two
repositories had diverged by over a hundred lines within weeks. So:

- **Never copy a shared skill into a repository to tweak it.** If a repository
  needs a different value, add a row to the `## Conventions` table in its
  `CLAUDE.md` and make the shared skill read it.
- **A repository-local skill must name something only that repository has.**
  If it could be pasted into another repository unchanged, it is shared or
  personal.

Do not create one for something done once. A skill is the third time.

## Steps

1. **Name it**: kebab-case, a verb or noun the user would type (`adr`,
   `release-notes`). The directory name and the `name:` field must match.
2. **Create** `<location>/<name>/SKILL.md`.
3. **Write the frontmatter** — the part that matters most (below).
4. **Write the body** in the structure below.
5. **Register it**:
   - shared: add a row to the skills table in the dev-standards `README.md`,
     and bump `version` in `plugins/sdlc/.claude-plugin/plugin.json`;
   - repository-local: add a row to the skills table in `CONTRIBUTING.md`.
6. **Format** with the repository's formatter.
7. **Verify** by invoking it (`/name`, or `/sdlc:name` for the shared plugin;
   run `/plugin` to reload a plugin you are editing locally).

## Frontmatter

```yaml
---
name: kebab-case-matching-the-directory
description: What it does, then when to use it - including the phrases a user would say.
---
```

`description` is the **only part loaded until the skill is invoked**, so it is
the entire routing signal and must carry the triggers: _"Use when the user says
'record this decision', asks for an ADR…"_. Third person, one or two sentences.

## Body structure

| Section         | Purpose                                                                      |
| --------------- | ---------------------------------------------------------------------------- |
| When it applies | The boundary, and when to use something else instead. Put this first.        |
| Steps           | Numbered, imperative, in order. Deterministic ones (numbering, dates) first. |
| Format          | The literal template to copy, in a fenced block.                             |
| House rules     | The constraints that apply, citing the constitution or a spec.               |
| Worked example  | A link to a **real file**, with a sentence on why that one.                  |

A shared skill starts by reading the repository's `## Conventions` table and
stops with an offer of `/sdlc:adopt` if the table is missing.

## Rules that keep a skill useful

- **Point at real files instead of restating them**; a link cannot drift.
- **Prefer a command to a description of one**: `date +%F` beats "use today's
  date".
- **Say what not to do where it is a real trap.**
- **Keep it under 150 lines.** A skill read fully beats a thorough one skimmed.
- **No private data**, including in examples.

## Additional files

Helpers live in the skill's directory, referenced by relative path:

```
<name>/
  SKILL.md
  reference.md         detail too long for the body, read only when needed
  scripts/check.mjs    something better executed than described
```

## Worked example

Read [`../adr/SKILL.md`](../adr/SKILL.md). It reads its paths from the
conventions table instead of hardcoding them, links to a real ADR rather than
reproducing one, and its description lists the phrases that trigger it.
