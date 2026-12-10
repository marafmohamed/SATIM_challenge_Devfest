# Project skills

Claude Code loads these automatically when working in this repo.

All four are copied unmodified from Anthropic's official skills repo,
[anthropics/skills](https://github.com/anthropics/skills) at commit
`c82f95bc9d46711013adb11f692bcd915f559ce0` (2026-12-04). Licensing follows each
skill's own `LICENSE.txt` (Apache 2.0).

| Skill | Use it for | Criterion it supports |
|---|---|---|
| `frontend-design` | Dashboard, bank space, admin console, wall-display view | Dashboard usefulness (15%) |
| `webapp-testing` | Playwright tests for the full journey (declare event, validate, forecast, alert) and for bank isolation | Demo robustness (15%), Security (10%) |
| `doc-coauthoring` | README, architecture notes, model card, evaluation protocol, known limits | Documentation (Feature 7), Explainability (15%) |
| `pptx` | Final pitch deck | Pitch (15%) |

To update one, re-copy its folder from upstream and change the commit hash above.
