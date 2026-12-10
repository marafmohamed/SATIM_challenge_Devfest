# AGENTS.md

Shared instructions for every coding agent on this repo (Claude Code, Codex,
GitHub Copilot, OpenCode, Cursor). `CLAUDE.md` and
`.github/copilot-instructions.md` only point here, so edit this file.

## Project

Transaction Forecast, DevFest Algiers 2026, Challenge 04 (SATIM). A platform
that forecasts electronic payment volumes at +1h, +24h and +168h, manages an
event calendar with bank-declared events, raises alerts, and isolates each
bank's data. The full brief is in the challenge PDFs; read them before
designing a feature.

## Stack

- `frontend`: Next.js (App Router, TypeScript) with shadcn/ui and Tailwind
- `backend`: NestJS (TypeScript)
- Database: PostgreSQL
- Folder layout and commands: to be filled in once the apps are scaffolded.

## Hard rules from the challenge (never break these)

1. **Wording:** never describe a forecast as an infrastructure overload or
   saturation unless it is compared against `capacity_tx_per_hour`.
   Otherwise say "expected volume peak".
2. **Bank isolation:** a bank never sees another bank's confidential data or
   its `organisation_uniquement` events. Enforce this in the backend
   (queries and guards), not only in the UI.
3. **Three roles:** central administrator, bank administrator, bank user.
4. **Event control:** a declared event never changes the global calendar
   without the validation or visibility rule. Statuses: calendar events
   `confirmé` / `estimé` / `proposé`; declared events `approuvé` / `rejeté`
   / `en_attente`.
5. **Traceability:** every event creation, modification and validation is
   written to the audit log.
6. **Estimates, not certainties:** forecasts and event effects are shown
   with uncertainty. No critical operational decision is automated.
7. **AI assistant:** it only receives synthetic platform data, answers only
   from platform data, and never publishes an event or changes a forecast
   without human validation.
8. **Time:** timestamps are ISO 8601 in Africa/Algiers, fixed UTC+01:00, no
   daylight saving (`YYYY-MM-DDTHH:MM:SS+01:00`).
9. **Channels:** no volume before a channel's launch date, in data or
   forecasts.
10. **Data:** synthetic data only. No personal data, PANs or individual
    transactions. The dataset (`student_pack_devFest*`) is gitignored and
    must never be committed.

## Skills

Skills live in `.agents/skills/` (Codex, Copilot, OpenCode and Cursor read
it). Claude Code reads a mirror in `.claude/skills/`. After editing any
skill, run `node scripts/sync-skills.mjs`.

| Skill | When to use it |
|---|---|
| `brainstorming` | Before building any new feature: agree on the design first |
| `frontend-design` | Building or restyling any UI screen |
| `shadcn` | Adding or composing shadcn/ui components |
| `systematic-debugging` | Any bug or failing test: find the root cause before fixing |
| `webapp-testing` | Playwright checks of the running app (full journey, bank isolation) |

If your tool doesn't load skills automatically, open the skill's `SKILL.md`
and follow it.

## Working rules

- Work directly. Do not dispatch subagents.
- Keep changes small and focused; do not reformat unrelated code.
- Never commit secrets (`.env*`), the dataset, or `node_modules`.
- Commit messages: imperative mood, short subject line. Disclose AI tools
  used (the submission requires it; list them in `README.md`).
- Before the submission deadline, the last commit is tagged `final`.
