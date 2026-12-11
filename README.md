# SATIM Transaction Forecast

Electronic payment volume forecasting, event governance, and early peak alerting platform — built for **DevFest Algiers 2026** (Challenge 04, SATIM FinTech track).

## Monorepo Structure

```text
.
├── apps/
│   ├── web/                # Next.js (App Router, TS), Tailwind CSS, shadcn/ui, Heroicons, next-intl (FR/EN), ECharts, TanStack Table
│   └── api/                # NestJS (TS), Drizzle ORM, PostgreSQL, lightweight auth + bank_id tenant isolation, decoupled AI assistant stub
├── services/
│   └── ml/                 # Flexible Python FastAPI forecasting stub (local Docker or remote AI Grid via ML_SERVICE_URL)
├── scripts/
│   └── sync-skills.mjs     # Mirrors .agents/skills -> .claude/skills
├── docker-compose.yml      # Postgres + API + Web (+ optional ml profile)
└── .env.example            # Shared environment variables template
```

## Quick Start (Docker Compose)

1. Create your local `.env` from the template:
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL, the NestJS API, and the Next.js frontend. The API applies versioned migrations and seeds demo data. If you have a volume initialized by an earlier `db:push`, follow the one-time [legacy upgrade steps](docs/BACKEND_SCAFFOLD.md#database-migrations) first.
   ```bash
   docker compose up --build
   ```
   To also start the local Python ML stub alongside the stack (instead of pointing `ML_SERVICE_URL` to AI Grid):
   ```bash
   docker compose --profile ml up --build
   ```
3. Open the services:
   - **Frontend (FR / EN):** `http://localhost:3000` (`/en` or `/fr`)
   - **API Health:** `http://localhost:4000/api/health`
   - **ML Stub (if enabled):** `http://localhost:8000/health`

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

Shared instructions live in [AGENTS.md](AGENTS.md) and team skills in [.agents/skills/README.md](.agents/skills/README.md).
