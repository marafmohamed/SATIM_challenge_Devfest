# SATIM_challenge_Devfest

Transaction Forecast: a platform for forecasting electronic payment volumes.
DevFest Algiers 2026, Challenge 04 (SATIM, FinTech track).

## Tech stack

- **Frontend:** Next.js with shadcn/ui
- **Backend:** NestJS
- **Database:** PostgreSQL

The setup instructions, architecture overview, data description, modelling
choices and evaluation protocol will go here as the project takes shape.

## Explore peak labels and data quality

With Python 3.10+ and the extracted synthetic pack in `student_pack_devFest/`:

```powershell
python -m pip install -r scripts/requirements-exploration.txt
python scripts/explore_peak_labels.py
```

Open `output/peak-exploration/report.html` in a browser. It works offline and
lets you select a historical label, inspect hourly volumes around it, compare
with the same hours last week, and review cleaning findings and training-feature
suggestions. The first chart is `LBL_TR_0003`, the BNK_01 ECOMMERCE AADL window.

To focus on an event peak, maintenance, and a national window:

```powershell
python scripts/explore_peak_labels.py --labels LBL_TR_0003 LBL_TR_0025 LBL_TR_0001 --context-hours 72
```

Use `--data-dir` and `--output-dir` for other locations, or `--help` for options.
Every run audits all seven source tables even when charts are restricted to
selected labels. It also writes `quality_summary.json` and `label_summary.csv`.
Keep generated reports outside the raw data directory. Source CSVs are never
modified, and the dataset and default generated outputs are gitignored.

Charts sum transaction types per bank/channel/hour (all active banks for national
labels). Exact duplicate exports are removed only in the derived view; missing,
invalid, conflicting, or absent counts leave gaps instead of incomplete totals.
Prelaunch periods are unavailable, not imputed zero activity. Coverage is checked
over the observed global history extent; a truncated beginning/end requires an
external expected date range to detect.

Labels use the explicit analysis convention `[start, end)` with hourly overlap.
Partial boundary buckets keep their full hourly counts. The previous-week
comparison requires the same active-bank roster and complete data on both sides;
it is descriptive, not evidence of event causality. Labels are partial historical
annotations for evaluation, not future forecasting inputs. This report contains
bank-confidential synthetic information for authorized local central exploration;
do not expose it as a bank-facing view.

## Build the hourly training tables

The [hourly training guide](docs/hourly-training.md) covers the target, column
treatment, feature versions, reproducible commands and validation protocol.
See the [selected forecast results](docs/selected-forecast-models.md) and the
[frozen release and API handoff](docs/frozen-forecast-api.md) for inference and
integration tests.

## AI tools used during development

- Claude Code (Anthropic) and OpenAI Codex assisted with forecasting experiments,
  implementation, testing, and documentation.
- Repository instructions are shared across Claude Code, Codex, GitHub Copilot,
  and OpenCode. [Agent instructions](AGENTS.md) · [Project skills](.agents/skills/README.md)
