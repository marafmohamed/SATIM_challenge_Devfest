# Project skills

Source of truth for skills. Codex, Copilot, OpenCode and Cursor read this
folder; Claude Code reads the mirror in `.claude/skills/`. After any edit,
run `node scripts/sync-skills.mjs`.

| Skill | Source | Use it for |
|---|---|---|
| `brainstorming` | [obra/superpowers](https://github.com/obra/superpowers) v7.0.2, MIT, **adapted** | Settle the design of each feature before writing code; design docs go in `docs/specs/` |
| `frontend-design` | [anthropics/skills](https://github.com/anthropics/skills) @ `c82f95b`, Apache 2.0 | Dashboard, bank space, admin console, wall-display view |
| `shadcn` | [shadcn-ui/ui](https://github.com/shadcn-ui/ui/tree/main/skills/shadcn) @ `c666d3c`, MIT | Adding and composing shadcn/ui components in the Next.js app |
| `systematic-debugging` | [obra/superpowers](https://github.com/obra/superpowers) v7.0.2, MIT, **adapted** | Root-cause bugs before fixing them |
| `webapp-testing` | [anthropics/skills](https://github.com/anthropics/skills) @ `c82f95b`, Apache 2.0 | Playwright tests for the full journey and for bank isolation |

## Local changes

The team works without subagents, so the two Superpowers skills were edited:

- `brainstorming`: the hand-off to `writing-plans` became an implementation
  checklist at the end of the design doc; the builder check is a self-review
  instead of a subagent; specs go in `docs/specs/` instead of
  `docs/superpowers/specs/`.
- `systematic-debugging`: references to the `test-driven-development` and
  `verification-before-completion` skills were replaced with the same rule
  written out inline.

The Superpowers plugin itself is disabled for this project in
`.claude/settings.json`, so only these copies load.

## Notes

- `shadcn` runs `npx shadcn@latest info --json` when it loads, to read the
  project's shadcn config. It is read-only.
- To update a skill, re-copy its folder into `.agents/skills/` from the source above, re-apply the
  local changes, and update the version or commit here.
