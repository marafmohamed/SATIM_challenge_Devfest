# SATIM Transaction Forecast

Electronic payment volume forecasting, event governance and early peak alerting platform, built for **DevFest Algiers 2026** (Challenge 04, SATIM FinTech track, organised by GDG Algiers).

## Team

**Team name:** _to be added_

| Member | Main contribution |
|---|---|
| **Maache Nourelhak** | Forecasting models: data cleaning and quality checks, count model, peak classifier, evaluation protocol |
| **Maref Mohamed Islam** | First-hour (+1h) model, technical load simulator, load-risk view, operations suggestions, wilaya split, AI forecast summaries and daily brief |
| **Azzouz Aymen** | ML service integration, AI assistant chat (streaming, guardrails, voice input), geographic comparison view, admin role and user management, bank-scoped audit |
| **Arbi Diaaeddine** | Operations console and overview, event declaration and validation workflows, member bank portal, demo login and sessions, demo replay |

## What the platform does

| Cahier des charges | Where it lives |
|---|---|
| Forecasts at **+1h, +24h and +7 days** with an 80% range | `services/ml` (models) → `apps/api` (stored runs) → Forecasts page |
| Baseline vs machine-learning model on a held-out test | [Evaluation protocol](#evaluation-protocol) below, model quality panel in the dashboard |
| Expected peaks and deviations from the usual level | Peak classifier + "usual volume" on every forecast point |
| Event calendar (confirmed / estimated / proposed) | Events page, preloaded from `calendar_events.csv` and `declared_events.csv` |
| User-declared events, published immediately, sent for validation, or private to the bank | Events page, operator validation queue, full history |
| Dashboard: history and forecast on one time scale, calendar, filters, quality indicators | Overview and Forecasts pages |
| Configurable alerts (absolute threshold or % increase) with priority, horizon, reason and suggested check | Alerts page and thresholds tab |
| Roles (central admin, operator, bank admin, bank user) and bank isolation | `apps/api` auth and tenant scope, bank space |
| Optional: AI assistant with human validation | "Demander à l'IA" assistant and event-declaration agent |
| Optional: synthetic technical metrics | "Risque de charge" tab (load against `capacity_tx_per_hour`, simulated latency and errors) |
| Optional: wall display | `/tv` |

## Architecture

```text
                      ┌───────────────────────────────────────────────┐
  Browser (FR / EN)   │ apps/web — Next.js dashboard                  │
  operator, banks ───▶│ Overview · Forecasts · Events · Alerts · Audit │
                      │ Bank space · TV wall · AI assistant            │
                      └───────────────────────┬───────────────────────┘
                                              │ REST + SSE (JSON, ISO 8601 +01:00)
                      ┌───────────────────────▼───────────────────────┐
                      │ apps/api — NestJS business logic               │
                      │ auth & roles · bank isolation · events &      │
                      │ validation workflow · audit log · alert rules │
                      │ forecast refresh · AI assistant & agent       │
                      └───────┬───────────────────────────┬───────────┘
                              │ SQL (Drizzle)             │ HTTP POST /predict, /tech/*
                ┌─────────────▼────────────┐   ┌──────────▼──────────────────────┐
                │ PostgreSQL               │   │ services/ml — FastAPI           │
                │ hourly history · events  │   │ frozen LightGBM count model     │
                │ & versions · forecasts   │   │ + peak classifier (+ SHAP)      │
                │ · alerts · users · audit │   │ first-hour model · load sim     │
                └──────────────────────────┘   └─────────────────────────────────┘
                              ▲
                student_pack_devFest/*.csv (seed: real hourly history, events, labels, banks)
```

- **Data layer (PostgreSQL):** the aggregated hourly history imported from `transactions_hourly_train.csv`, the central calendar, bank-declared events with every version, user accounts, forecast runs and points, alerts and the audit log.
- **Forecasting engine (`services/ml`):** serves the frozen models. The API sends the series, the issue time and the events that are approved at that time; the service answers 168 hourly points with a forecast, an 80% range, the usual level, a peak score and its main drivers.
- **API and business logic (`apps/api`):** event declaration and validation, role-based access with a bank scope on every query, alert rules, forecast refresh when an event is approved or changed, and the audit log. The AI assistant and agent live behind `AI_ASSISTANT_ENABLED` / `AI_AGENT_ENABLED`; the core platform works with both off.
- **Dashboard (`apps/web`):** history and forecast on the same time scale, the event calendar, alerts, filters (period, event category, channel, bank scope) and model quality indicators. Banks get a separate bank space.

**Timestamps.** As the cahier des charges requires, every timestamp the API returns is ISO 8601 in Africa/Algiers with the fixed `+01:00` offset (for example `2026-11-01T09:00:00.000+01:00`), never UTC `Z`. This covers JSON responses and the live (SSE) streams. The screens show Algiers time too.

## Data and quality checks

The pack is 100% synthetic. Before training we cleaned it and checked it with `nounou-model/code/prepare_forecast_data.py` (branch `nounou-model2`):

| Check | Result |
|---|---|
| Raw rows in `transactions_hourly_train.csv` | 772,826 |
| Exact duplicate export rows removed | 386 (162,424 transactions that would have been counted twice) |
| Rows with a missing `tx_count` | 2,501, kept as *missing*, never turned into zero |
| Genuine zero hours | 62,947, kept as zero |
| Bank × channel × hour cells after cleaning | 392,352 (391,166 complete, 1,186 incomplete) |
| Total transactions after cleaning | 370,965,879 |
| Missing or partial source hours | 0 |
| Channel launch dates | No volume before each launch date in `banks.csv`; forecasts respect them |

The same cleaned history is what the API seeds into PostgreSQL (we checked it cell by cell: 0 differences).

**No information from the future.** Every model input is computed from what was known at the issue time:
- recent counts only use hours that had already ended;
- events are replayed from `event_audit_log.csv` as they stood at that moment, so an event approved later is invisible earlier (253 audit entries replayed);
- the "usual volume" is the median of the same hour over the previous 4 weeks.

**Exploration that shaped the model.** Volumes follow strong weekly and daily cycles, paydays, pensions, Ramadan and the Aïds; peaks are mostly event-driven; regional events leave no visible trace in national totals (summer ×1.00, Oran fair ×0.93), which is why the geographic view *allocates* the national forecast instead of learning it.

## Forecasting approach

The engine combines two models trained by the team, served together by `services/ml`. The model files in `services/ml/nounou_model/` are frozen (byte-identical to tag `nounou-model-v2`, listed in `FROZEN_SHA256.txt`), and the first-hour model is checked against its manifest and golden cases at startup. The training code is on branch `nounou-model2`.

1. **Count model:** LightGBM, Tweedie objective (power 1.2), **106 inputs**, one model for every bank, channel and lead from 1 to 168 hours.
   - Inputs: lead time, calendar, bank, channel; recent counts (last hour, last 24 h and 168 h, same hour 1–4 weeks ago); same-hour statistics over 4, 8 and 12 weeks; last-year values; channel age; 31 event inputs (confirmed and estimated calendar events, bank-declared events, by type and impact, timing inside the event window).
   - Hours above 1.35 × the usual level weigh 3 times more in training, so peaks matter more.
   - **80% range:** two quantile models (q10, q90) plus a conformal correction per lead calibrated on September. October coverage is about 80%.
2. **First hour (+1h):** a seasonal log-autoregressive model with an event adjustment and a calibrated 80% range, which is slightly better at the first hour (8.50% vs 8.83% WAPE in October). It can be switched off with `ML_HYBRID_LEAD1_ENABLED=false`.
3. **Peak classifier:** LightGBM, **64 inputs**, trained on the official labels in `peak_labels_train.csv` (an hour is a peak when it falls inside a `pic_événement` or `pic_inexpliqué` window). Cutoff 0.3 at every lead, chosen on out-of-time predictions (May–September). Each score comes with its main **drivers** from grouped TreeSHAP.
4. **Event effects** are shown as estimates: the API asks the model for the forecast with and without each event and shows the difference with a range, never as a proven cause.

The final model was retrained on all data through **2026-10-31** to forecast **November 2026**.

## Evaluation protocol

| | |
|---|---|
| **Split (by time)** | train 2025-01-01 → 2026-08-31 · validation 2026-09 (choose settings, early stopping) · **test 2026-10** (read once at the end) |
| **Rows** | every hourly issue time; test = 18,481 (+1h), 17,916 (+24h), 14,316 (+168h) forecasts with a known answer |
| **Baseline** | same hour last week (seasonal naive) |
| **Count metric** | **WAPE** = Σ\|actual − forecast\| / Σ actual (robust to the many low-volume night hours, unlike MAPE) |
| **Peak metrics** | precision, recall, F1, false alerts, missed peak hours, against the official labels |
| **Uncertainty** | coverage of the 80% range |

**Results on October 2026, a month the evaluated models never saw:**

| Lead | Model WAPE | Baseline WAPE | Peak F1 | Precision | Recall | False alert hours | Missed peak hours |
|---|---|---|---|---|---|---|---|
| +1 h | **8.83%** | 16.6% | **0.963** | 0.941 | 0.986 | 148 | 33 |
| +24 h | **9.16%** | 16.6% | **0.962** | 0.939 | 0.986 | 153 | 33 |
| +7 days | **9.53%** | 16.9% | **0.988** | 0.990 | 0.986 | 23 | 33 |

The model roughly **halves the baseline error** at every horizon. The +1h first-hour model reaches 8.50%.

**Walk-forward check** (the peak classifier is retrained before each month): F1 0.96 in May, 0.97 in July, 1.00 in August, 0.99 in September, 0.96 in October. June drops to 0.13 because the June payday (`CAL_0062`) is not labelled in the official file although volume rose exactly like on labelled paydays; the "false alerts" that month are real paydays without a label.

**What we tried and rejected:** training on extra synthetic rows (October WAPE +0.5 to +1.2 points, significant by bootstrap), thresholds learned per lead (overfitted), a simple "forecast > 20% above usual" alert rule (F1 0.13–0.15).

## Known limits

- **Events bigger than anything in the history are underestimated.** In a synthetic December ticketing test the forecast averaged 888 transactions per hour against 1,405 actual; the peak alert still fired on 60 of 61 hours.
- **Surprise spikes with no declared event are mostly missed**; the model reacts one or two hours later through the recent-hour inputs.
- **Events must be entered.** The calendar ends on 2026-12-31; 2027 needs Ramadan, the Aïds and the paydays.
- **Retrain monthly** with new history and labels.
- **The pack has no geography and no technical metrics.** The wilaya split is an *estimated allocation* of the national forecast, and latency, errors and CPU in the load-risk view are *simulated* (the error curve is fitted on the pack's real declines). Both are labelled as estimates in the app.
- **Volume peak, not saturation.** Alerts say "expected volume peak". Load is only compared with `capacity_tx_per_hour` in the load-risk view.

## Monorepo Structure

```text
.
├── apps/
│   ├── web/                # Next.js (App Router, TS), Tailwind CSS, shadcn/ui, Heroicons, next-intl (FR/EN), ECharts, TanStack Table
│   └── api/                # NestJS (TS), Drizzle ORM, PostgreSQL, auth + bank_id tenant isolation, AI assistant & agent
├── services/
│   └── ml/                 # Python FastAPI forecasting engine (frozen models, first-hour model, load simulator)
├── scripts/
│   └── sync-skills.mjs     # Mirrors .agents/skills -> .claude/skills
├── docker-compose.yml      # Postgres + API + Web (+ ml profile)
└── .env.example            # Shared environment variables template
```

## Quick Start (Docker Compose)

1. Create your local `.env` from the template, and set `ML_ENGINE_MODE=http` so the API uses the forecasting models:
   ```bash
   cp .env.example .env
   ```
2. Put the challenge pack CSV files in `student_pack_devFest/` at the repository root (the folder is gitignored; the pack is not redistributed). The API seed imports the real hourly history from it, and the ML service reads its history from it.
3. Start PostgreSQL, the API, the web app and the ML service. The API applies versioned migrations and seeds the data. If you have a volume initialized by an earlier `db:push`, follow the one-time [legacy upgrade steps](docs/BACKEND_SCAFFOLD.md#database-migrations) first.
   ```bash
   docker compose up --build
   ```

The API warms missing forecasts after the model becomes healthy. Check for **Model forecast** and the issue time in the chart legend before presenting. The default application clock is anchored to the first hour after the challenge history. The five-step replay has its own explicitly simulated observations. A model outage uses a compatible saved run or a labeled baseline estimate.

4. Open the services:
   - **Frontend (FR / EN):** `http://localhost:3000` (`/en` or `/fr`)
   - **API Health:** `http://localhost:4000/api/health`
   - **ML service:** `http://localhost:8000/health`

## Local Development (Without Full Docker)

### 1. Start PostgreSQL
Run PostgreSQL locally (or start only Postgres from Docker):
```bash
docker compose up -d postgres
```

### 2. Configure Environment
```bash
cp .env.example .env
```

### 3. Install Dependencies
```bash
npm run install:all
```

### 4. Migrate Schema & Seed Demo Accounts
```bash
npm run db:migrate
npm run db:seed
```

### 5. Run API & Web in Parallel (2 terminals)
```bash
# Terminal 1 — NestJS API on http://localhost:4000/api
npm run dev:api

# Terminal 2 — Next.js App on http://localhost:3000
npm run dev:web
```

### 6. Optional: Run Python ML Stub Locally
```bash
cd services/ml
python -m venv .venv
# PowerShell: .venv\Scripts\Activate.ps1
# bash/zsh:   source .venv/bin/activate
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8000 --reload
```

## Seeded Demo Accounts

Default password for all demo accounts: `demo1234` (configurable via `DEMO_ACCOUNT_PASSWORD`).

| Email | Role | Tenant (`bank_id`) | Permissions |
| :--- | :--- | :--- | :--- |
| `operator@satim.demo` | `OPERATOR` | `null` (Global) | Consolidated views, approve/reject events, configure thresholds |
| `ops@bank-a.demo` | `BANK_ADMIN` | `bank_a` | Declare/manage Bank A events, view Bank A forecasts & alerts |
| `viewer@bank-a.demo` | `BANK_USER` | `bank_a` | Read-only Bank A forecasts, calendar, and alerts |
| `ops@bank-b.demo` | `BANK_ADMIN` | `bank_b` | Isolated peer bank admin (cannot view Bank A data) |
| `viewer@bank-b.demo` | `BANK_USER` | `bank_b` | Isolated peer bank read-only user |

## Useful Verification Commands

```bash
npm run typecheck          # Typecheck apps/api and apps/web
npm run build              # Production build for apps/api and apps/web
npm run db:migrate         # Apply checked-in Drizzle migrations to PostgreSQL
npm run db:seed            # Seed demo accounts, thresholds, events, and alerts
npm run skills:sync        # Sync .agents/skills -> .claude/skills
```

## Decoupled AI Assistant & Agent

LLM providers live in `apps/api/src/modules/ai-assistant`, behind an `LlmProvider` interface and `AI_ASSISTANT_ENABLED`. AI Grid is the default provider, and Featherless is available with `AI_PROVIDER=featherless`.

The reusable AI agent (`apps/api/src/modules/agent`, `AI_AGENT_ENABLED`) calls server tools under the signed-in user's permissions. On the Declare event sheet, it turns a description (French, English or mixed) into a proposed declaration that fills the form. Over several rounds the user can ask for changes, answer its questions or ask why; it explains each proposal and declines misleading requests such as "approve it directly". Nothing is saved until the user submits the form, which goes to operator approval. To enable it, set `AI_ASSISTANT_ENABLED=true`, `AI_AGENT_ENABLED=true` and `AIGRID_API_KEY` in `.env`. See `docs/API_CONTRACT.md` §5b.

Core platform routes work 100% when either flag is `false`.

## AI Tools Used During Development

All development was AI-assisted, as allowed by the challenge. We disclose every tool and model:

| Tool / model | Used for |
|---|---|
| **Claude Code** with **Claude Opus 5.5** and **Claude Sonnet 5.5** (Anthropic) | Coding assistant for the whole repository: model training and evaluation scripts, API, dashboard, tests, documentation. Commits it helped write carry a `Co-Authored-By: Claude` line. |
| Shared agent instructions | [AGENTS.md](AGENTS.md), `CLAUDE.md` and team skills in [.agents/skills/README.md](.agents/skills/README.md) (mirrored to `.claude/skills`) |

AI models used **inside the platform** at run time:

| Model | Provider | Used for |
|---|---|---|
| **Qwen/Qwen3.8-27B** | AI Grid (OpenAI-compatible API) | AI assistant ("Demander à l'IA"), alert and forecast summaries, event-declaration agent |
| Meta-Llama-3.1-8B-Instruct (optional) | Featherless AI | Alternative LLM provider (`AI_PROVIDER=featherless`) |
| **whisper-large-v3-turbo** | Groq | Speech-to-text for the assistant's microphone |

The forecasting models themselves (LightGBM count model, peak classifier, first-hour model) are trained by the team on the challenge data only; no external AI model produces forecasts. The assistant only receives synthetic platform data, answers from platform data, and never publishes an event or changes a forecast without a human decision.
