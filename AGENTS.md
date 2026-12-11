# AGENTS.md — Transaction Forecast (DevFest Algiers 2026)

Read `docs/PROJECT.md`, `DESIGN.md`, and `docs/API_CONTRACT.md` before making changes.

## 1. Hackathon Mindset & Working Rules
- **Working features first:** This is a 3-day hackathon prototype, not a production banking system. Prioritize working end-to-end flows and live demo reliability over heavy abstractions, premature scalability, or boilerplate.
- **No invented features:** Do not add unrequested features, extra pages, or speculative settings. Focus on a clear, polished UX for the requested scope.
- **Pragmatic verification:** Run quick builds, typechecks, or targeted tests to verify your own work, but do not spend heavy time writing exhaustive test suites—especially for non-crucial code.
- **Use existing libraries:** Never reinvent UI primitives, tables, icons, i18n, or charts from scratch. Build clean, reusable components on top of established libraries to move fast.
- **Iterative UI:** `DESIGN.md` is a living guide that will evolve across the hackathon. Follow it for consistency, and update it if the team intentionally shifts a visual pattern.
- **Demo polish vs. understatement:** When implementing a feature and deciding between underselling or slightly overselling the presentation, lean slightly toward a flashier, higher-impact demo presentation without going overboard or violating domain accuracy guardrails.

## 2. Team & Git Workflow (4 Devs + AI Agents on `main`)
- **All development is AI-assisted** across 4 developers working simultaneously and pushing directly to `main`.
- **Conflict resolution:** Expect occasional merge conflicts on `main`. When pulling or rebasing, resolve conflicts cleanly without silently dropping teammates' work, then verify the app still compiles.
- **Keep edits scoped:** Touch only the files needed for your task. If you change a shared API payload or database table, update `docs/API_CONTRACT.md` in the same commit.

## 3. Repository Structure & Tech Stack
- `apps/web` — **Next.js** (App Router, TypeScript), Tailwind CSS, **shadcn/ui**, **Heroicons** (`@heroicons/react` — do not use Lucide), **ReactBits** (for lively KPI/status polish), **next-intl** (`en` and `fr` from Day 1), `@tanstack/react-table`, and a rich charting library (Apache ECharts or ApexCharts).
- `apps/api` — **NestJS** (TypeScript), **Drizzle ORM**, **PostgreSQL**.
- `apps/api/src/modules/ai-assistant` — LLM providers (**AI Grid** by default, **Featherless AI** optional; both OpenAI-compatible) and the read-only `/api/ai/*` assistant, strictly decoupled (see Section 4).
- `apps/api/src/modules/agent` — generic, reusable **AI agent** (tool-calling loop, skill/tool registry, run audit log). Feature modules declare their own tools and skills (`src/common/agent`); see `docs/API_CONTRACT.md` §5b.
- `apps/api/src/modules/assistant` + `apps/api/knowledge/*.md` — the navbar **Ask AI** assistant (`assistant.chat` agent skill, read-only tools, BM25 knowledge base). Edit the Markdown files to teach it about pages and features.
- `services/ml` — Python synthetic data generator + forecasting engine (compute via **AI Grid**; keep integration flexible behind a simple HTTP or file/DB boundary).
- `docs/` — `PROJECT.md`, `API_CONTRACT.md`, and `design-references/` (visual reference screenshots).
- **Docker & Docker Compose** — Containerize Postgres, API, and Web for fast local onboarding and jury deployment.

## 4. Critical Architecture & Domain Guardrails
- **Decoupled AI Assistant & Agent (AI Grid / Featherless AI):**
  - Keep all LLM provider logic inside `apps/api/src/modules/ai-assistant` behind the `LlmProvider` interface and the `AI_ASSISTANT_ENABLED` env flag. The agent runtime lives in `apps/api/src/modules/agent` behind `AI_AGENT_ENABLED`.
  - Core features (dashboard, forecasts, calendar, alerts, approvals) must work 100% if these modules are disabled or removed.
  - **Human-in-the-loop:**
    - The `/api/ai/*` assistant is read-only and returns only structured drafts or plain-language summaries.
    - The agent may write **only through domain services, with the signed-in user's own permissions**. Agent-written event declarations always land as `pending_approval` (or `org_private` when the user chose private), even for the operator. The Declare event sheet goes further: the agent only proposes and fills the form, and the user reviews, edits and submits it.
    - The agent must **never** approve, reject or publish events, change thresholds, or alter forecasts. Operator approval stays the human gate.
    - Never expose such actions as agent tools.
- **Strict Tenant Isolation & Simple Access Levels:**
  - Support **1 Payment Operator (Central Admin / Ops)** and **2 simulated Member Banks (Bank A, Bank B)** with strict `bank_id` isolation—Bank A must never see Bank B's private events or bank-specific forecasts.
  - Within the **Bank** role, keep a lightweight two-level access model: **Bank Admin** (primary hackathon focus, full access to all bank features—declaring/managing events, viewing bank forecasts, and alerts) and **Bank User** (same bank tenant and UI shell, simply gated to a smaller subset of actions such as read-only viewing or limited submissions). Do not build a complex RBAC/ACL engine.
- **Accurate Operational Wording:**
  - Label threshold breaches as **"Expected volume peak"** (never claim *"infrastructure overload"* unless technical capacity metrics are explicitly modeled).
  - Present event impact on forecasts as an **estimate** with uncertainty, never as proven causation.
- **Synthetic Data Only:** Never store or simulate personal data, cardholder IDs, or individual transaction records—work strictly with aggregated volumes.
- **Bilingual (FR + EN):** Never hardcode visible UI strings in components. Add every label to both `messages/en.json` and `messages/fr.json` immediately.

## 5. UI Copy & UX Discipline
- **Direct sentences only:** Avoid redundant `heading + explanatory subtext` pairs when a single clear line conveys the idea.
- **Confident typography:** Use large, clear type for primary KPIs, page titles, and peak alerts so key numbers read at a glance.
- **Actionable alerts:** Every peak alert should connect **Channel + Event Type → Suggested Verification Action**.
- **No colored side strokes/borders:** Never use colored left/side accent borders, strokes, or accent bars (e.g., `border-l-2` / `border-l-4` in red/amber/blue or vertical edge strips) on any card, alert, label, chip, list row, or navigation item. Communicate status and emphasis through clean dots, badges, typography weight, or subtle uniform borders instead.

## 6. Demo Anchor
Keep all core work aligned with the 5-step accelerated demo replay in `docs/PROJECT.md`:
1. **Day -7:** Bank A declares an upcoming event (e.g., AADL installment campaign).
2. **Day -6:** Operator reviews and approves the event.
3. **Day -5:** Forecast updates to reflect the expected volume increase.
4. **Day -1:** Threshold alert fires with explanation and suggested verification action.
5. **Event Day:** Actual vs. forecast comparison displays model accuracy.
