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
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/events` | List events visible to caller (`global` + own bank's events; never another bank's private/pending events). Filters: `from`, `to`, `status`, `category`, `channel`. |
| `POST` | `/api/events` | Declare a new event (`BANK_ADMIN` or `OPERATOR`; `BANK_USER` cannot). Banks create with `status: "pending_approval"` or `"org_private"`; Operator can create directly as `"approved"`. |
| `PATCH` | `/api/events/:id/status` | **Operator only:** Approve or reject a bank-declared event (`{ status: "approved" \| "rejected", comment? }`). Logs audit entry and triggers forecast refresh. |
| `GET` | `/api/events/:id/history` | Audit trail of creation, edits, and approval status changes. |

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
Controlled by `AI_ASSISTANT_ENABLED=true|false`. Returns `503` or clean fallback when disabled without affecting any other route. **Read-only—never writes events directly.**

| Method | Endpoint | Body | Response |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/ai/draft-event` | `{ text: string, locale: "en" \| "fr" }` | `{ draft: Partial<EventDto>, requiresHumanApproval: true, provider: string, model?: string, note?: string }` |
| `POST` | `/api/ai/summarize-alert` | `{ alertId: string, locale: "en" \| "fr" }` | `{ summary: string, keyFactors: string[] }` |
| `POST` | `/api/ai/ask` | `{ question: string, locale: "en" \| "fr" }` | `{ answer: string, groundedIn: string[] }` |

Event drafts can include a title, description, category, channels, expected impact, confidence, and complete ISO 8601 timestamps with offsets. The caller reviews the suggested fields and chooses event visibility before submitting separately. With the assistant enabled and the model unconfigured, the draft copies the prompt to the description and returns a localized note.

## 6. ML Service Boundary (`services/ml` — Flexible for AI Grid)
Keep the NestJS ↔ ML boundary minimal so `services/ml` can run locally in Docker or remotely on AI Grid via `ML_SERVICE_URL`:
- `POST /predict` — Accepts `{ horizon, bankId?, channel?, events: EventDto[] }` → returns forecast series + uncertainty bounds + peak flags.
- `GET /metrics` — Returns baseline vs. model evaluation metrics on the test set.
