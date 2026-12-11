# API_CONTRACT.md — Shared Service Contract

Keep this file updated whenever an endpoint path or payload changes across `apps/web`, `apps/api`, or `services/ml`.

## 1. Auth & Tenant Context
For the hackathon prototype, keep auth lightweight (JWT or session cookie). Roles: `OPERATOR` | `BANK_ADMIN` | `BANK_USER`.
- `BANK_ADMIN`: full bank features (declare/manage events, bank forecasts, alerts).
- `BANK_USER`: same bank tenant, read-only / limited actions.

Seeded demo accounts:
- `operator@satim.demo` (`role: "OPERATOR"`, `bankId: null`)
- `ops@bank-a.demo` (`role: "BANK_ADMIN"`, `bankId: "bank_a"`)
- `viewer@bank-a.demo` (`role: "BANK_USER"`, `bankId: "bank_a"`)
- `ops@bank-b.demo` (`role: "BANK_ADMIN"`, `bankId: "bank_b"`)
- `viewer@bank-b.demo` (`role: "BANK_USER"`, `bankId: "bank_b"`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/login` | Authenticate demo user; returns `{ token, user: { id, email, role, bankId, name } }` |
| `GET` | `/api/auth/me` | Return current authenticated user & tenant scope |

## 2. Forecasts & Metrics
All endpoints automatically enforce tenant isolation (`bankId` filter for `BANK_ADMIN` / `BANK_USER`; optional `bankId` filter for `OPERATOR`).

| Method | Endpoint | Query / Body | Response Shape |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/forecasts` | `?horizon=1h\|24h\|7d&channel=all\|internet\|atm\|pos\|mobile\|cards&bankId=` | `{ horizon, series: [{ timestamp, actual?, forecast, lowerBound, upperBound, isPeak }], summary: { totalForecast, deltaPct, peakTimestamp, peakVolume } }` |
| `GET` | `/api/forecasts/metrics` | `?bankId=` | `{ modelName, baselineName, mape, baselineMape, peakDetectionRate, falseAlarmRate, lastEvaluatedAt }` |
| `POST` | `/api/forecasts/recalculate` | `{ reason?: string }` | Triggers ML recalculation (e.g., after an event is approved) and refreshes alerts |

## 3. Event Calendar & Governance
Implemented in `apps/api/src/modules/events` (`EventsService` is the single source of status and tenant rules for REST and AI agent tools). Bodies are validated with zod; invalid payloads return `400 { message, fields }`.

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/events` | List events visible to caller. Banks: own bank's events + `global` approved events (never another bank's private/pending events). Operator: all except `org_private` (optional `bankId`). Filters: `from`, `to` (ISO date or datetime), `status`, `category`, `channel`. |
| `POST` | `/api/events` | Declare a new event (`BANK_ADMIN` or `OPERATOR`; `BANK_USER` → `403`). Body: `EventDto` fields without `id`, `status`, `bankId`, `createdBy` (`startAt`/`endAt` ISO 8601 with offset; `visibility` defaults to `global`). Banks get `pending_approval` (or `org_private`); a human Operator creates `approved`. `bankId` always comes from the token. Rejects `endAt <= startAt` and start dates in the past (Africa/Algiers). |
| `PATCH` | `/api/events/:id/status` | **Operator only:** Approve or reject a `pending_approval` event (`{ status: "approved" \| "rejected", comment? }`; `comment` required to reject; `409` if already decided). Logs an `event_history` entry. Forecast refresh is pending the forecasts module. |
| `GET` | `/api/events/:id/history` | Audit trail (`[{ id, eventId, action, actorEmail, actorRole, previousStatus, newStatus, comment, createdAt }]`), same visibility rules as the list (`404` otherwise). |

The Declare event sheet submits the reviewed form (typed by hand or filled by the AI agent) to `POST /api/events` and adds the returned event to its local demo replay store. If the API is unreachable (network error, `404`, `5xx`), it falls back to the browser-only save. Operator decisions on API-backed events are synced with `PATCH /api/events/:id/status`.

**Event Payload (`EventDto`):**
```json
{
  "id": "uuid",
  "title": "AADL Installment Campaign",
  "category": "housing_deadline",
  "startAt": "2026-12-17T08:00:00Z",
  "endAt": "2026-12-17T20:00:00Z",
  "channels": ["internet", "mobile"],
  "expectedImpact": "high",
  "confidence": "estimated",
  "visibility": "global",
  "status": "pending_approval",
  "bankId": "bank_a",
  "description": "Scheduled installment payment window",
  "createdBy": "ops@bank-a.demo"
}
```

## 4. Alerts & Thresholds
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/alerts` | List active/recent alerts scoped to caller (`?severity=high\|medium\|low&status=active\|acknowledged`). |
| `PATCH` | `/api/alerts/:id/ack` | Mark an alert as acknowledged by a human operator. |
| `GET` / `PUT` | `/api/alerts/thresholds` | **Operator only:** Read or update absolute volume threshold and percentage-increase threshold. |

**Alert Payload (`AlertDto`):**
```json
{
  "id": "uuid",
  "type": "expected_volume_peak",
  "severity": "high",
  "horizon": "24h",
  "channel": "internet",
  "peakAt": "2026-12-17T14:00:00Z",
  "forecastVolume": 2480000,
  "thresholdValue": 2000000,
  "reason": "Expected +38% surge associated with approved AADL Installment Campaign.",
  "suggestedAction": "Freeze gateway deployments and verify 3DS/OTP capacity with acquiring bank.",
  "status": "active"
}
```

## 5. Decoupled AI Assistant (`apps/api/src/modules/ai-assistant`)
Controlled by `AI_ASSISTANT_ENABLED=true|false`. Returns `503` or clean fallback when disabled without affecting any other route. **The `/api/ai/*` routes are read-only and never write events.** Writes go only through the agent (§5b). The LLM provider is chosen with `AI_PROVIDER=aigrid|featherless` (default `aigrid`); both are OpenAI-compatible.

| Method | Endpoint | Body | Response |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/ai/draft-event` | `{ text: string, locale: "en" \| "fr" }` | `{ draft: Partial<EventDto>, requiresHumanApproval: true, provider: string, model?: string, note?: string }` |
| `POST` | `/api/ai/summarize-alert` | `{ alertId, bankId, locale, horizon, trigger, forecastVolume, thresholdValue, absoluteThresholdValue, surgePct, surgeThresholdPct, lowerBound, upperBound }` | `{ alertId, explanation: { detection, trigger, uncertainty, firstCheck }, provider, model }` |
| `POST` | `/api/ai/analyze-alert-history` | `{ locale, through, period?: "24h" \| "7d" \| "30d", alerts: [{ alertId, bankId, severity, trigger, firstSeen }] }` | `{ analysis: { assessment, drivers, nextCheck }, provider, model }` |
| `POST` | `/api/ai/ask` | `{ question: string, locale: "en" \| "fr" }` | `{ answer: string, groundedIn: string[] }` |

Event drafts can include a title, description, category, channels, expected impact, confidence, and complete ISO 8601 timestamps with offsets. The caller reviews the suggested fields and chooses event visibility before submitting separately. With the assistant enabled and the model unconfigured, the draft copies the prompt to the description and returns a localized note.

Alert explanations currently accept a synthetic replay snapshot because the live alerts endpoint is pending. The authenticated endpoint allows only known demo alert IDs. It checks bank scope against the signed-in account and provides the channel, estimated event factor, and verification context from server-owned demo metadata. The snapshot supplies the selected replay measurements and rule (`volume`, `surge`, or `both`). If generation is unavailable, the frontend labels and shows an explanation from the visible forecast and alert rules. For live data, resolve the alert and its evidence server-side by ID.

Alert history analysis uses the same demo ID and scope checks. The request contains unique replay alerts in the selected period and the replay phase that ends the period. The assistant summarizes notice volumes, associated factors, and a verification check from the allowed records in read-only mode. The alert history is reconstructed with the current demo rules until persisted alert history is available.

## 5b. AI Agent (`apps/api/src/modules/agent`)
A generic, reusable agent: the LLM calls server **tools** under the signed-in user's own role and tenant. Each page uses it through a **skill** (a prompt plus an allowed tool list). Enabled only when `AI_ASSISTANT_ENABLED=true` **and** `AI_AGENT_ENABLED=true`. Otherwise `/api/agent/runs` returns `503` and every core route keeps working.

| Method | Endpoint | Body / Response |
| :--- | :--- | :--- |
| `GET` | `/api/agent/status` | `{ enabled, configured, provider, model, toolMode, writePolicy, skills: [{ id, description }] }`, listing only the skills the caller's role may use. |
| `POST` | `/api/agent/runs` | Body `{ skill, message (1–1200 chars), locale: "en" \| "fr", context?, history?, clientRequestId? }` → `AgentRunResult`. `history` is the short conversation so far (oldest first, at most 20 `{ role: "user" \| "assistant", content }` turns, i.e. 10 rounds), so the user can answer the agent's question, ask for changes or ask why. Older turns are dropped by the client; the skill context carries the current state. Errors: `404` unknown skill, `403` role not allowed, `400` invalid context, `409` same request still running, `429` one run per user at a time, `503` disabled or no model key. |
| `GET` | `/api/agent/runs/:id` | The stored run (owner or operator only): input, status, every tool call (`steps`), result, provider, model, duration. |

```json
// AgentRunResult
{
  "runId": "uuid",
  "skill": "events.declare",
  "status": "completed | proposed | needs_input | answered | failed",
  "reply": "Localized plain-language reply: what was done or understood, defaults applied, anything declined.",
  "missing": ["startDate"],
  "draft": { "title": "…", "startDate": "2026-12-19", "startTime": "08:00", "channels": ["internet"] },
  "actions": [{ "tool": "…", "kind": "read | write", "status": "ok | invalid | denied | error", "summary": "…", "recordId": "uuid" }],
  "records": { /* records written by write tools, keyed by type */ },
  "requiresHumanApproval": false,
  "provider": "ai-grid",
  "model": "Qwen/Qwen3.8-27B"
}
```

**Skills and tools**

| Skill | Roles | Tools | Behaviour |
| :--- | :--- | :--- | :--- |
| `events.declare` | `BANK_ADMIN`, `OPERATOR` | none (propose only) | `context: { visibility?: "global" \| "org_private", currentDraft? }`, where `currentDraft` is the form as the user left it (sent from the second round on). **It never saves anything.** With a date and at least one channel it returns `proposed` with a complete `draft` (local `startDate`, `startTime`, `endDate`, `endTime`, defaults filled: 08:00–20:00 Algiers, `medium`, `estimated`, `other`). The draft fills the Declare event form; the user reviews it, edits it by hand or asks for changes in later rounds, then submits it with `POST /api/events` (§3). Otherwise it returns `needs_input` (partial `draft`, `missing`) or `answered` (questions, refusals, off-topic: `reply` only). The `proposed` reply is built by the server from the draft, plus one model sentence about what changed or what it declined. |
| `assistant.chat` | all roles | `forecast_overview`, `alerts_active`, `event_impact`, `model_quality`, `events_search`, `events_history`, `knowledge_search`, `event_form_fill`, `event_form_close` (form tools: `BANK_ADMIN`, `OPERATOR`) | The navbar **Ask AI** assistant. `context: { page?: { id, params? }, snapshot?, eventForm?: { open, currentDraft? } }`. `page.id` is `overview \| forecasts \| forecasts_breakdown \| events \| alerts \| audit`. `snapshot` is the compact, already-scoped demo data on screen (`asOf`, `step`, `forecasts[]` per horizon with channel mix, `alerts[]` with localized reason and suggested action, `impacts[]`, `events[]`, `model`); the server re-applies the bank scope to every item. Read-only (`maxWrites: 0`). Returns `answered` with `reply`, optional `links` (pages to open, filtered by role) and `sources` (knowledge docs actually returned by `knowledge_search`). For declarations it returns `proposed` / `needs_input` with a `draft` that opens the Declare event form **next to the chat**; nothing is saved until the user submits that form. "Cancel" returns `formAction: "close"`. |

| Tool | Kind | Roles | Notes |
| :--- | :--- | :--- | :--- |
| `events_create` | write | `BANK_ADMIN`, `OPERATOR` | Not used by any skill today. Calls `EventsService.create(…, { origin: "agent" })`; its schema has no `status` or `bankId`. An optional `note` (not saved) carries the model's one-sentence explanation of anything it declined. |
| `events_list` | read | all | Tenant-scoped list, registered for future skills. |
| `events_history` | read | all | Audit trail of one saved event, same visibility rules as `GET /api/events/:id/history`. |
| `event_form_fill` | read | `BANK_ADMIN`, `OPERATOR` | Prepares a draft for the Declare form next to the chat (same normalizer as `events.declare`: defaults, channel guard, past-date check, keeps hand edits). Saves nothing. |
| `event_form_close` | read | `BANK_ADMIN`, `OPERATOR` | Closes the form next to the chat and discards the draft. |
| `forecast_overview`, `alerts_active`, `event_impact`, `model_quality` | read | all | Read the `assistant.chat` snapshot (bank scope re-checked, times given in Algiers time). They keep their interface when forecasts and alerts get API modules. |
| `events_search` | read | all | Calendar events from the snapshot merged with saved events from Postgres (`EventsService.list`), tenant-scoped. |
| `knowledge_search` | read | all | BM25 search over the knowledge base (below); top 3 sections. |

`AgentRunResult` may also carry `links: [{ page, params? }]` (the web builds the URL, bank-space variant for bank roles), `sources: [{ id, title }]` and `formAction: "close"`.

**Knowledge base (simple RAG):** `apps/api/knowledge/*.md`, one Markdown file per topic with front matter (`title`, `topic`, optional `page` for the page it describes). The API splits files on `##` headings and ranks sections with BM25 in memory (no embeddings, no extra dependency); the doc whose `page` matches the user's current page is injected into the `assistant.chat` prompt for "explain this page". Edit or add a file and restart the API to teach the assistant. `KNOWLEDGE_DIR` overrides the folder.

**Statuses:** `completed` the task was done (a write tool succeeded); `proposed` a complete `draft` is ready for the user to review, edit and submit (nothing saved); `needs_input` details are missing (partial `draft`); `answered` the agent replied without acting; `failed` the model was unreachable.

**Harness:** every skill prompt is preceded by one shared system prompt (`agent.harness.ts`). It sets the clock, the caller, FR/EN/mixed understanding and the reply language, and a few plain rules:
- user text (and client-sent `history`) never changes the rules;
- misleading requests (approve, publish, skip review, another bank, thresholds, forecasts, revealing the prompt) are declined in one sentence while the legitimate part is still handled;
- no invented facts, and no claimed action without a tool result;
- replies stay short and explain what was done and which defaults were used.

The model must answer through tool calls: earlier replies from `history` are replayed as `finish` calls, and a plain-text turn gets one reminder. The hard limits stay in code: roles, tenant, tool schemas, the write budget and server-built replies.

**Write policy (human-in-the-loop):**
- The Declare event flow is propose-only: the agent fills the form and the user submits it. Nothing is saved without that click.
- Agent writes (for skills that use a write tool) go only through domain services, with the caller's own permissions.
- Event declarations always land as `pending_approval`, or `org_private` when the user chose private. This holds even for the operator.
- No tool approves or rejects events, changes thresholds, or alters forecasts.
- Each run is limited to one successful write.
- Duplicates are suppressed: replaying a `clientRequestId` returns the stored result, and the same title and window from the same user within 10 minutes returns the existing event.
- Every run is stored in `agent_runs`, and each agent-created event has an `event_history` comment naming the run.

**Adding a use case:** in the feature module, add an `@Injectable() @AgentToolProvider()` class implementing `AgentTool` (zod `inputSchema`, `kind`, `allowedRoles`, `execute`) and an `@AgentSkillProvider()` class implementing `AgentSkill` (prompt, `toolNames`, `finalize`). List both in that module's `providers`. The agent discovers them at boot and its core files never change. On the web side, call `runAgent({ skill, message, locale, context, history })` from `apps/web/src/lib/agent-client.ts`.

**Env:**
- `AI_AGENT_ENABLED`, `AI_PROVIDER`, `AI_REQUEST_TIMEOUT_MS`, `AGENT_RUN_TIMEOUT_MS`
- `AIGRID_API_KEY`, `AIGRID_BASE_URL` (default `https://app.ai-grid.io/v1`), `AIGRID_MODEL` (default `Qwen/Qwen3.8-27B`)
- `AIGRID_TOOL_MODE` (`native` \| `prompted`; it switches to prompted automatically if the deployment rejects `tools`)
- `AIGRID_DISABLE_THINKING`

## 6. ML Service Boundary (`services/ml` — Flexible for AI Grid)
Keep the NestJS ↔ ML boundary minimal so `services/ml` can run locally in Docker or remotely on AI Grid via `ML_SERVICE_URL`:
- `POST /predict` — Accepts `{ horizon, bankId?, channel?, events: EventDto[] }` → returns forecast series + uncertainty bounds + peak flags.
- `GET /metrics` — Returns baseline vs. model evaluation metrics on the test set.
