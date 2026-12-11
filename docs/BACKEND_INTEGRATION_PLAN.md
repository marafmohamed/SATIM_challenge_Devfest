# Backend Integration Plan — SATIM Transaction Forecast

> **Status:** Living implementation blueprint (3 phases)  
> **Scope:** Turning the existing `apps/api` scaffold + `student_pack_devFest` dataset into a working, PostgreSQL-backed product that powers every screen of `apps/web` without changing the UI.

Related references:
- [BACKEND_SCAFFOLD.md](BACKEND_SCAFFOLD.md) — Current NestJS & Drizzle baseline (`0000`–`0003`)
- [BACKEND_DASHBOARD_HANDOFF.md](BACKEND_DASHBOARD_HANDOFF.md) — ML team (`nounou-model` `count-v2` / `peak-v2`) integration contract
- [API_CONTRACT.md](API_CONTRACT.md) — Shared REST contract
- [student_pack_devFest/data_dictionary.md](../student_pack_devFest/data_dictionary.md) — Real synthetic dataset specification

---

## 1. Ground Rules & Team Boundaries

1. **The UI is the product rubric:** `apps/web` layouts, charts, filters, interactions, and view-model contracts (`apps/web/src/lib/data/types.ts`) are locked. We adapt the backend (and later the ML adapter) to produce the exact outputs the UI expects—never the reverse.
2. **Pragmatic hackathon engineering:** Clean modular NestJS services, Drizzle migrations, and strict tenant isolation where it matters; pragmatic deterministic fallbacks where the ML model is not ready yet (or where the UI needs derived views like 58-wilaya geo load or aggregate confidence bands).
3. **Team ownership boundaries (do not step on teammates):**
   - **Auth / Login integration:** Owned by teammate (`apps/api/src/modules/auth`, `apps/web/src/components/login`). We reuse the existing Bearer token, `AuthGuard`, `RolesGuard`, `TenantIsolationGuard`, and the 5 seeded demo login accounts (`operator@satim.demo`, Bank A Admin/User, Bank B Admin/User).
   - **AI Assistant & Agent:** Owned by teammate (`apps/api/src/modules/ai-assistant`, `apps/api/src/modules/agent`). Keep strictly decoupled; all core endpoints must pass with `AI_ASSISTANT_ENABLED=false` and `AI_AGENT_ENABLED=false`.
   - **ML Engine (`nounou-model`):** In progress by ML team. We build a clean `ForecastEnginePort` adapter behind `apps/api/src/modules/forecasts/engine/` with a realistic DB-backed `DeterministicFallbackEngine` today and a drop-in `HttpMlForecastEngine` for `nounou-model` when ready.
4. **Domain guardrails (`AGENTS.md`):**
   - Always label breaches as **Expected volume peak** (never *infrastructure overload*).
   - Present event lift as an **estimate with uncertainty**, never proven causation.
   - Strictly aggregated synthetic volumes—zero PII or cardholder data.
   - Strict `bank_id` tenant isolation (`BANK_ADMIN` / `BANK_USER` never read peer private events, peer bank forecasts, or peer alerts).

---

## 2. Core Architectural Decisions

### 2.1 Reference Clock (`APP_REFERENCE_TIME`) & Modes
- **Why this matters:** `student_pack_devFest/transactions_hourly_train.csv` contains **22 months of real hourly actuals from `2025-01-01T00:00:00+01:00` through `2026-10-31T23:00:00+01:00`**, and `nounou-model` is trained through `2026-10-31` specifically to forecast **November 2026** (where `calendar_events.csv` and `declared_events.csv` already contain rich upcoming events).
- **Decision:** Add a configurable `APP_REFERENCE_TIME` environment variable in `apps/api` defaulting to **`2026-11-01T00:00:00+01:00`** (`2026-10-31T23:00:00Z`) for **Live Mutable Mode**:
  - **Zero gap** between the last real observed hour (`2026-10-31 23:00+01:00`) and the first forecast hour (`2026-11-01 00:00+01:00`).
  - **22 full months of real history** power the History tab, dynamic Year/Month scrubber, and same-hour-last-week baselines immediately.
  - **Immediate +7d forecast (`Nov 1 – Nov 7`)** includes real dataset events (**1er Novembre** `CAL_0010`, **SILA 2026 Algiers** `CAL_0086` for regional geo impact, and pending declaration `DEC_0043`), plus a seeded **Bank A** pending declaration inside `Nov 3–5` so the live *Declare → Approve → Forecast Recalculates → Peak Alert Fires* loop happens immediately inside the default +7d chart.
  - **100% plug-and-play for `nounou-model`:** No date-shifting or rescaling needed when the ML service comes online.
- **Two clean operating modes:**
  1. **Live Mutable Mode (default, no `demoStep` param):** All mutations (declare event, approve/reject, acknowledge alert, update threshold) persist in PostgreSQL and trigger live forecast/alert recalculation. Sidebar **Reset demo** calls `POST /api/demo/reset`.
  2. **5-Step Demo Replay Mode (optional `?demoStep=day_m7|day_m6|day_m5|day_m1|event_day`):** Read-only presenter snapshots isolated via `is_replay = true`, preserved so the sidebar replay switcher continues to work smoothly for jury rehearsals.

### 2.2 Canonical Mapping: `student_pack_devFest` ↔ Application Domain

#### Banks (All 5 in DB; 2 Bank Demo Logins on Login UI)
| App `bank.id` | Dataset `bank_id` (`external_code`) | Name (`banks.csv`) | Network | Avg Daily Volume | Primary Regions | Demo Login UI? |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `bank_a` | `BNK_01` | Banque Publique Nationale A | CIB | ~117,900 | `Centre, Est, Ouest` | **Yes** (`ops@bank-a.demo`, `viewer@bank-a.demo`) |
| `bank_b` | `BNK_02` | Banque Privée Commerciale B | CIB | ~57,200 | `Centre, Ouest` | **Yes** (`ops@bank-b.demo`, `viewer@bank-b.demo`) |
| `bank_c` | `BNK_03` | Réseau Postal & Paiement C | EDAHABIA | ~283,200 | `Centre, Est, Ouest, Sud` | DB only (included in "All banks") |
| `bank_d` | `BNK_04` | Banque Publique Régionale D | CIB | ~69,300 | `Est, Centre, Ouest` | DB only (included in "All banks") |
| `bank_e` | `BNK_05` | Banque Privée de Développement E | CIB | ~26,900 | `Centre, Ouest` | DB only (included in "All banks") |

*Why this works cleanly:*
- Existing UI bank filters (`bank_a`, `bank_b`) and login quick-fill accounts require **zero changes**.
- `BNK_01` (`bank_a`) naturally owns the real **AADL 3** event (`DEC_0014`), and `BNK_02` (`bank_b`) naturally owns the real **private Omra/Flights** event (`DEC_0026`) and **Supercoupe ticketing** (`DEC_0027`).
- Operator **"All banks"** reflects the real ~555K tx/day 5-bank Algerian switch, and `GET /api/banks` exposes all 5 banks if the UI combobox is later expanded.

#### Payment Channels (Exact 1-to-1 Match)
| App `channel` | Dataset `channel` | Share in Dataset | Notes |
| :--- | :--- | :--- | :--- |
| `atm` | `GAB` | 54.5% | ATM cash withdrawals |
| `mobile` | `MOBILE` | 25.3% | Bank/postal apps, P2P, bill pay, QR |
| `internet` | `ECOMMERCE` | 14.9% | Online merchants & portals (CIB/Edahabia) |
| `pos` | `TPE` | 4.2% | Merchant POS terminals |
| `cards` | `GUICHET` | 1.1% | Card-assisted branch/post TPE-PinPad operations |

#### Event Categories & ML Event Types
Preserve the exact French model string in `events.ml_event_type` (for `nounou-model`) while mapping `events.category` to the UI's existing `EventCategory` enum:

| Dataset `category` / `event_type` (`ml_event_type`) | Source | App `category` (`EventCategory`) |
| :--- | :--- | :--- |
| `salaires/pensions/prestations` | Calendar | `payday` |
| `Ramadan` | Calendar | `ramadan` |
| `fête religieuse` | Calendar | `eid` |
| `rentrée scolaire` | Calendar | `school_start` |
| `sport` | Calendar | `football_match` |
| `jour férié national` | Calendar | `national_holiday` |
| `tranche AADL`, `échéance administrative ou financière` | Declared / Calendar | `housing_deadline` |
| `billetterie en ligne` | Declared | `ticket_drop` |
| `activité touristique`, `soldes et campagnes commerciales`, `promotion commerçant`, `campagne de souscription`, `campagne de factures`, `mise en service d'un service numérique`, `maintenance ou incident planifié` | Calendar / Declared | `other` |

#### Event Visibility, Status & Eligibility Rules (per ML Handoff)
- **Calendar events (`source_type = 'calendar'`):** `visibility = 'global'`, `status = 'approved'`, `confidence` mapped from `confirmé → confirmed`, `estimé → estimated`, `proposé → proposed`. Counted by engine when `confidence IN ('confirmed', 'estimated')`; `proposed` is excluded.
- **Declared events (`source_type = 'declared'`):**
  - `organisation_uniquement` → `visibility = 'org_private'`, `status = 'org_private'` (counted for declaring bank only; strictly hidden from peers).
  - `publié_immédiatement` / `soumis_validation` → `visibility = 'global'`, `status` mapped from `approuvé → approved`, `rejeté → rejected`, `en_attente → pending_approval`.
  - Counted by engine when `status = 'approved'` OR `visibility = 'org_private'` (for the declaring bank only, never peer banks).

#### Regional Scope → 58 Wilayas Mapping (for Geographic Forecast)
| `calendar_events.csv` `scope` | Target Wilaya Codes (`algeria-58-wilayas.json`) |
| :--- | :--- |
| `national` | All 58 wilayas (weighted by base e-payment density) |
| `Centre (Alger)` | `16` (Algiers, primary) + Mitidja belt (`09`, `35`, `42`) |
| `Ouest (Oran)` | `31` (Oran) + western corridor (`13`, `22`, `27`, `46`) |
| `Est (Constantine, Sétif)` | `25` (Constantine), `19` (Sétif) + eastern hubs (`23`, `05`, `06`, `21`) |
| `Littoral (Alger, Oran, Béjaïa, Annaba, Jijel)` | `16`, `31`, `06`, `23`, `18` (+ coastal neighbors `15`, `35`, `42`, `21`) |
| `Grand Sud (Taghit, Timimoun, Djanet, Tamanrasset)` | `08`, `49`, `56`, `11` (+ Saharan hubs `30`, `47`, `01`, `33`) |

### 2.3 Pragmatic Backend Adaptations to Satisfy the UI Rubric
- **Aggregate uncertainty band & chart threshold:** When multiple banks/channels are selected (`expectedSeries > 1`), compute an aggregate 80% range via root-sum-of-squares scaling of single-series half-widths (`± sqrt(sum(w_i^2))` bounded gracefully) and sum/derive the effective threshold so "All channels" charts retain their blue confidence band and red dotted threshold line.
- **Hypothetical what-if for pending events:** `GET /api/forecasts/event-impact?eventId=...` supports `pending_approval` events by running an on-the-fly, non-persisted *with vs. without* simulation (never raises official alerts or alters saved runs), matching both the UI Event Impact tab and `BACKEND_DASHBOARD_HANDOFF.md`.
- **Server-side Geographic Forecast:** `GET /api/forecasts/geo` computes all 58 wilayas' volumes, baselines, deltas, peak flags, top events, channel breakdowns, and sparklines directly from real DB-backed forecasts/observations × regional weights × event `scope_region`.

---

## 3. Three-Phase Execution Plan

---

### Phase 1 — Database Schema Alignment, Real Dataset Seeding & Reset Infrastructure

**Goal:** Get Docker PostgreSQL migrated and populated with the real `student_pack_devFest` dataset (~350K deduplicated hourly observations, 5 banks, 160 events, 253 audit entries, 152 peak labels, calibrated thresholds, held-out Oct 2026 evaluations, and initial Nov 2026 forecast runs + active alerts) plus a fast reset endpoint.

#### 1.1 Versioned Drizzle Migration (`0004_dataset_alignment`)
Extend existing schema files in [`apps/api/src/db/schema/`](file:///c:/Users/aimen/Documents/ESI/3%20CS/devfest/SATIM_challenge_Devfest/apps/api/src/db/schema) and generate `apps/api/drizzle/0004_dataset_alignment.sql`:
- **`banks` (`identity.ts`):**
  - `externalCode: varchar('external_code', { length: 32 }).unique()` (`BNK_01`–`BNK_05`)
  - `bankType: varchar('bank_type', { length: 48 })`
  - `cardNetwork: varchar('card_network', { length: 24 })`
  - `capacityTxPerHour: integer('capacity_tx_per_hour')`
  - `primaryRegions: jsonb('primary_regions').$type<string[]>()`
- **`events` (`events.ts`):**
  - `externalId: varchar('external_id', { length: 32 })` (`CAL_0001`, `DEC_0001`, etc., unique where not null & `is_replay = false`)
  - `sourceType: varchar('source_type', { length: 16 }).default('declared').notNull()` (`'calendar' | 'declared'`)
  - `mlEventType: varchar('ml_event_type', { length: 80 })` (exact French ML input label)
  - `scopeRegion: varchar('scope_region', { length: 120 }).default('national').notNull()`
  - `estimatedLiftPct: doublePrecision('estimated_lift_pct')` (cached summary lift for fast list/card reads)
- **`forecast_points` (`forecasts.ts`):**
  - `peakScore: doublePrecision('peak_score')` (`0..1` probability from `peak-v2` or fallback)
  - `isPeak: boolean('is_peak').default(false).notNull()`
  - `peakDrivers: jsonb('peak_drivers').$type<Array<{ name: string; points: number }>>()`
- **New table `historical_peak_labels` (`forecasts.ts`):**
  - `id: varchar('id', { length: 32 }).primaryKey()` (`LBL_TR_0001`, ...)
  - `startAt: timestamp('start_at', { withTimezone: true }).notNull()`
  - `endAt: timestamp('end_at', { withTimezone: true }).notNull()`
  - `bankId: varchar('bank_id', { length: 64 }).references(() => banks.id)` (`null` = national)
  - `channel: varchar('channel', { length: 32 }).notNull().references(() => paymentChannels.code)`
  - `labelType: varchar('label_type', { length: 32 }).notNull()` (`pic_événement`, `baisse_événement`, `pic_inexpliqué`, `incident_baisse`, `maintenance`)
  - `linkedEventId: uuid('linked_event_id').references(() => events.id, { onDelete: 'set null' })`
  - Index on `(startAt, endAt, bankId, channel)`.

#### 1.2 Real Dataset Seeder (`apps/api/src/db/seed-dataset.ts` + `seed.ts`)
Build a clean, idempotent, fast seeder reading from `student_pack_devFest/` (with clean fallback if the directory is absent in minimal CI):
1. **Catalogs & Identity:**
   - Insert all 5 payment channels (`atm`, `mobile`, `internet`, `pos`, `cards`) + `all`.
   - Insert all 5 banks from `banks.csv` (`bank_a`..`bank_e` with `externalCode = BNK_01..BNK_05`).
   - Insert the **5 demo login accounts** (`operator@satim.demo`, `ops/viewer@bank-a.demo`, `ops/viewer@bank-b.demo`) **plus** the 16 `users.csv` accounts (mapped to `OPERATOR`/`BANK_ADMIN`/`BANK_USER` and `bank_a..bank_e`) so historical audit entries resolve real actors while the login page stays clean with just the 2 bank demo accounts.
2. **Hourly Observations (`transactions_hourly_train.csv` → `hourly_volumes`):**
   - Stream-parse the 54 MB CSV in Node.js (`readline` / streaming parser, zero high-RAM blowup).
   - **Deduplicate** on `(timestamp_hour, bank_id, channel, tx_type)` (removes the 386 export duplicates).
   - **Skip empty `tx_count`** (preserves the 2,501 missing measurements as absent rows, never `0`).
   - **Aggregate** by summing `tx_count` across `tx_type` per `(bank_id, channel, timestamp_hour)` → ~350K clean rows.
   - Bulk-insert in chunks (e.g. 5,000 rows per batch or `pg-copy-streams`) only if live `hourly_volumes` is empty (idempotent; completes in ~5–10s).
3. **Events, Versions, History & Audit (`calendar_events.csv`, `declared_events.csv`, `event_audit_log.csv`):**
   - Import all 110 calendar events and 50 declared events with mapped `category`, `mlEventType`, `scopeRegion`, `channels`, `visibility`, `status`, and `bankId`.
   - Also seed 1 Bank A (`bank_a`) pending demo declaration inside the initial +7d forecast window (`2026-11-04 09:00 → 21:00`, e.g. *"AADL 3 Pre-Registration Installment Window — Bank A"*) so on initial load at `2026-11-01`, Bank A has an actionable pending event right inside the Overview & Forecasts +7d window (in addition to `DEC_0014` AADL 3 on Nov 10–12 and `DEC_0043` on Nov 5–7).
   - Populate `event_versions`, `event_history`, and `audit_entries` from `event_audit_log.csv` (253 real rows).
4. **Historical Peak Labels (`peak_labels_train.csv` → `historical_peak_labels`):**
   - Import all 152 labeled peak/anomaly windows linked to their imported `events.id`.
5. **Calibrated Thresholds (`alert_thresholds`):**
   - Compute realistic hourly (`window_hours = 1`) and daily (`window_hours = 24`) thresholds per channel from the real dataset's ~95th percentile (e.g., network-level daily thresholds matching the ~555K/day scale: `atm ~380K`, `mobile ~185K`, `internet ~115K`, `pos ~35K`, `cards ~10K`, `all ~720K`, plus matching 1h rules) so threshold lines and peak alerts sit meaningfully on the charts.
6. **Held-out Evaluations & Initial Live Forecast Runs (`2026-11-01` → `2026-11-08`):**
   - Seed `forecast_evaluations` with the honest held-out October 2026 metrics from `BACKEND_DASHBOARD_HANDOFF.md` (`+1h`: 8.83% WAPE / 16.58% baseline / 98.6% recall / 0.9% FAR; `+24h`: 9.16%; `+7d`: 9.53%).
   - Run the initial forecast generation (using the Phase 2 fallback engine, or seeded deterministically in Phase 1 and refreshed by Phase 2) across all 5 banks × 5 channels for the 168h forecast window starting `2026-11-01T00:00:00+01:00`, plus 30 days of historical backtest runs (October 2026) so the History tab immediately renders real *Actual vs. Our Model vs. Same-Hour-Last-Week Baseline*!
   - Keep `seedReplay` (`is_replay = true`) working cleanly alongside live data.

#### 1.3 Fast Demo Reset (`POST /api/demo/reset`)
- Create a small `DemoModule` (`POST /api/demo/reset`, operator/demo-accessible) that truncates **only mutable tables** (`alerts`, `forecast_event_comparisons`, `forecast_run_events`, `forecast_points`, `forecast_runs`, `event_forecast_refreshes`, `event_declaration_requests`, `event_history`, `event_versions`, `events` where `is_replay = false`, `alert_thresholds`, `audit_entries`) and re-runs the lightweight mutable seed—**leaving the ~350K immutable `hourly_volumes` rows untouched** so a full demo reset completes in **< 1 second**.

#### Phase 1 Acceptance Criteria
- `docker compose up -d postgres` running cleanly.
- `npm run db:migrate` applies `0000`–`0004` with zero errors.
- `npm run db:seed` imports all CSVs idempotently; running `npm run db:seed` twice produces identical row counts with no duplicates.
- Verified row counts: 5 banks, 21 users, ~350K `hourly_volumes` rows (no nulls coerced to 0), 160+ events, 152 `historical_peak_labels`, 253+ `audit_entries`, calibrated thresholds, and held-out evaluations.

---

### Phase 2 — Complete Domain APIs, Pluggable Forecast Engine & Governance Loop

**Goal:** Build every missing backend endpoint and the pluggable forecast engine so the entire product works end-to-end via REST APIs (independently verifiable via HTTP before touching `apps/web`).

#### 2.1 Pluggable Forecast Engine (`apps/api/src/modules/forecasts/engine/`)
Create a clean port + two implementations:
- **`forecast-engine.port.ts`:**
  - `predictSeries(input: EnginePredictRequest): Promise<EnginePredictResponse>` — exact single-bank, single-channel contract from `BACKEND_DASHBOARD_HANDOFF.md` (`bank_id`, `channel`, `issued_at`, `forecast_start`, `horizon_hours`, `eligible_events`, `history_points` → hourly `forecast_tx_count`, `lower_tx_count`, `upper_tx_count`, `usual_tx_count`, `peak_score`, `is_peak`, `peak_drivers`).
- **`dataset-mapper.ts`:**
  - Bidirectional mapping: `bank_a..bank_e ↔ BNK_01..BNK_05`, `atm/mobile/internet/pos/cards ↔ GAB/MOBILE/ECOMMERCE/TPE/GUICHET`, `low/medium/high ↔ 1/2/3`, event eligibility filter (enforcing handoff rules: `approved` or `org_private` for declaring bank only; calendar `confirmed`/`estimated` with regional overlap; `eligibleAt <= issuedAt`).
- **`deterministic-fallback.engine.ts`** *(default when `ML_ENGINE_MODE=fallback` or `ML_SERVICE_URL` unavailable)*:
  - Uses the series' real `hourly_volumes` from Postgres to compute `usual_tx_count` (4-week median for same weekday & hour, falling back to 12-week median).
  - Applies realistic event uplift based on `mlEventType`, `impact` (`low: +8%`, `medium: +18%`, `high: +32%`), partial-hour overlap, and smooth shoulder ramp-up/down (±2h).
  - Computes calibrated 80% uncertainty intervals (`±10%` to `±16%` growing slightly with `lead_hour`).
  - Computes `peak_score` (`0..1`), `is_peak` (`score >= 0.3`), and human-readable `peak_drivers` matching the handoff's structure.
- **`http-ml.engine.ts`** *(activated via `ML_ENGINE_MODE=http` + `ML_SERVICE_URL`)*:
  - Calls the ML team's FastAPI endpoint with timeout + automatic graceful fallback to `DeterministicFallbackEngine` if unreachable during a demo.
- **`forecast-refresh.service.ts`:**
  - Executes the **2-pass with/without-event procedure** from `BACKEND_DASHBOARD_HANDOFF.md`:
    1. Pass 1 (`with`): Run engine for affected `(bankId, channel)` with all eligible events `E`.
    2. Persist `forecast_runs`, `forecast_points`, and `forecast_run_events` atomically.
    3. Pass 2 (`without`): For each eligible event intersecting the 168h window, run engine with `E \ {event}` using the exact same `issuedAt` and history, and store `forecast_event_comparisons`.
    4. Run **`AlertEvaluatorService`** on the newly saved run to create/update `expected_volume_peak` alerts (evaluating `is_peak` + configured `alert_thresholds` absolute/surge rules, preserving first-detection timestamps and avoiding duplicates across horizons).
  - Exposed via `POST /api/forecasts/recalculate` (Operator) AND triggered automatically after `EventWriteService.declare` (when immediately eligible) and `EventWriteService.review` (when approved/rejected).

#### 2.2 Complete Forecasts API (`apps/api/src/modules/forecasts/`)
| Endpoint | Query Parameters | Purpose & Response Shape |
| :--- | :--- | :--- |
| `GET /api/forecasts` | `horizon=1h\|24h\|7d`, `channels=internet,mobile` (multi-select), `bankIds=bank_a,bank_b` (multi-select, tenant-enforced), `runId`, `focus`, `demoStep` | Powers Overview & Forecast tab & Breakdown. Returns `horizon`, `nowIso`, `thresholdValue` (incl. pragmatic aggregate threshold), `series[]` (with `actual`, `forecast`, `lowerBound`, `upperBound`, `baseline`, `threshold`, `thresholdRules`, `isPeak`, `eventId`), `summary` (`totalForecast`, `deltaPct`, `peakTimestamp`, `peakVolume`, `peakCount`, `highPeakCount`, `avgUncertaintyPct`, `nextPeakAt`, `nextPeakChannel`, `nextPeakDeltaPct`), and **`channelMix[]`** (5 channels with `volume`, `sharePct`, `deltaPct`, `hasPeak`). |
| `GET /api/forecasts/timeline` | `from`, `to` (ISO dates, default last 90d → +7d), `channels`, `bankIds`, `demoStep` | Powers **History tab** (dynamic Year/Month + scrubber) and **Events Calendar** daily peak tinting. Aggregates `hourly_volumes` + saved `forecast_points` + same-hour-last-week `baseline` + `historical_peak_labels` into `DailyTimelinePoint[]` (`date`, `actual`, `forecast`, `lowerBound`, `upperBound`, `baseline`, `threshold`, `isPeak`, `peakDetected`: `caught \| missed \| false_alarm`, `eventId`). |
| `GET /api/forecasts/metrics` | `startDate`, `endDate`, `channels`, `bankIds`, `demoStep` | Powers **History tab Model Quality rail**. Dynamically computes WAPE/MAPE, baseline error, improvement factor, `peaksCaught`, `peaksTotal`, `peakDetectionRate`, `falseAlarms`, `falseAlarmRate` over the selected window & filters, plus `byHorizon` from `forecast_evaluations` (Oct 2026 held-out scores) and `testSeries`. |
| `GET /api/forecasts/event-impact` | `eventId`, `channel`, `bankIds`, `demoStep` | Powers **Event Impact tab** & **Event Details dialog**. Returns full `EventImpactDetail`: `event`, `primaryChannel`, `selectedChannel`, paired hourly `series[]` (`forecast`, `withoutEvent`, `lowerBound`, `upperBound`, `threshold`, `isPeak`, `actual`), `channelSummaries[]`, `peakComposition`, `factors[]` (`DriverFactor[]` for "What drives this forecast"), and `isHypothetical: boolean` (true for `pending_approval` events computed on demand). |
| `GET /api/forecasts/geo` | `mode=forecast\|historical`, `horizon=1h\|24h\|7d\|custom`, `from`, `to`, `channels`, `bankIds`, `demoStep` | Powers **Geographic tab (`?tab=geo`)**. Computes `GeoForecastSnapshot` server-side across all 58 Algerian wilayas using DB-scoped volumes × Algeria wilaya weights × active event `scopeRegion` boosts, returning `wilayas[58]`, `topSurging[5]`, `totalVolume`, `peakWilayaCount`, `northPeakCount`, `minVolume`, `maxVolume`. |
| `POST /api/forecasts/recalculate` | `{ bankIds?, channels?, reason? }` | Operator-only manual recalculation trigger; runs `ForecastRefreshService` and logs an audit entry. |

#### 2.3 Complete Alerts, Thresholds, Audit & Catalog APIs
- **`AlertsModule` (`apps/api/src/modules/alerts/`):**
  - Extend `GET /api/alerts` to support multi-`channels`, multi-`bankIds`, `horizon`, `status`, `severity`, `eventId`, returning full fields needed by `AlertItem` (`absoluteThresholdValue`, `surgeThresholdPct`, `surgePct`, `lowerBound`, `upperBound`, `trigger`, `eventTitle`, `reason`, `suggestedAction`, `acknowledgedBy`, `acknowledgedAt`).
  - `PATCH /api/alerts/:id/ack` — **Operator only** (`RolesGuard`). Sets `status = 'acknowledged'`, `acknowledgedBy`, `acknowledgedAt` and writes `alert_acknowledged` to `audit_entries` in the same DB transaction (idempotent on retry).
  - `GET /api/alerts/thresholds` — Lists all 5 channel thresholds (`cards`, `internet`, `mobile`, `pos`, `atm`).
  - `PUT /api/alerts/thresholds/:channel` — **Operator only**. Updates `absoluteVolume` & `surgePct`, writes `threshold_updated` with `before`/`after` snapshot to `audit_entries`, and re-evaluates active forecast alerts.
  - `POST /api/alerts/thresholds/preview` — **Operator only, read-only**. Body `{ channel, absoluteVolume, surgePct }` → evaluates against current saved forecast runs and returns `{ estimatedAlerts: number }` without mutating anything.
  - `GET /api/alerts/history` — Returns historical alerts grouped by first detection (`period=24h|7d|30d`, `channels`, `bankIds`) for the Alerts History chart.
- **`AuditModule` (`apps/api/src/modules/audit/`, registered in `AppModule`):**
  - `GET /api/audit` — **Operator only** (or tenant-filtered if needed). Query params: `action`, `bankId`, `search`, `limit` (default 100). Maps `audit_entries` rows to the UI's `AuditLogEntry` shape (`id`, `timestamp`, `actorEmail`, `actorRole`, `action`, `targetLabel`, `targetEventId`, `targetChannel`, `bankId`, `comment`, `beforeValue`, `afterValue`).
- **`EventsModule` & `DashboardModule` refinements:**
  - Enrich `EventReadService` list/detail responses with `estimatedLiftPct`, `liftRangeLowPct`, `liftRangeHighPct`, `linkedToPeak`, `sourceType`, and `scopeRegion`.
  - Wire `EventWriteService.declare` and `EventWriteService.review` to invoke `ForecastRefreshService.refreshForEvent(event)` right after commit so forecasts and alerts update live.
  - Enhance `GET /api/dashboard/overview` to include pragmatic aggregate uncertainty bounds & chart threshold on the 48h Overview timeline, plus `horizons` (`1h`, `24h`, `7d`) and live badge counts matching `Events` and `Alerts`.
  - Expose `GET /api/banks` (returns the 5 seeded banks scoped to caller role).

#### Phase 2 Acceptance Criteria
- `npm --prefix apps/api run build` and `npm run typecheck:api` pass with 0 errors.
- Automated verification script against live Docker Postgres + NestJS confirms:
  1. **Tenant isolation:** Bank A (`ops@bank-a.demo`) gets 403/404 on Bank B's private event (`DEC_0026`), Bank B forecasts, and Bank B alerts; `viewer@bank-a.demo` gets 403 on `POST /api/events`; Bank Admins get 403 on `PATCH /api/events/:id/status`, `PATCH /api/alerts/:id/ack`, `PUT /api/alerts/thresholds/:channel`, `GET /api/audit`.
  2. **End-to-end live loop:** Bank A declares event → Operator approves → `forecast_runs` + `forecast_event_comparisons` + `alerts` update automatically → Operator acknowledges alert → Operator edits threshold → all actions appear in `GET /api/audit`.
  3. **AI-off resilience:** Every check passes with `AI_ASSISTANT_ENABLED=false` and `AI_AGENT_ENABLED=false`.

---

### Phase 3 — Frontend API Binding (`NEXT_PUBLIC_DATA_SOURCE=api`), Contract Sync & Demo Verification

**Goal:** Connect every screen in `apps/web` to `apps/api` with **zero visual, layout, or UX changes**, keeping `NEXT_PUBLIC_DATA_SOURCE=mock` intact as a safety fallback.

#### 3.1 API Client & View-Model Adapter Layer (`apps/web/src/lib/api/`)
Create a clean, isolated client layer without altering page visuals:
- `apps/web/src/lib/api/client.ts`:
  - Typed `apiFetch<T>(path, options)` reading `NEXT_PUBLIC_API_URL`, injecting `Authorization: Bearer <token>` from `DemoSessionProvider`, handling 401/403/409 errors cleanly.
- `apps/web/src/lib/api/mappers.ts`:
  - Pure translation functions mapping backend JSON DTOs directly onto existing `apps/web/src/lib/data/types.ts` interfaces:
    - `mapEventDtoToItem()` → sets `customTitle: dto.title`, `customDescription: dto.description` (already handled natively by `resolveEventTitle` / `resolveEventDescription`!).
    - `mapAlertDtoToItem()` → populates `AlertItem` including raw `reason` / `suggestedAction` fallback support so both seeded i18n keys and live backend strings render seamlessly.
    - `mapForecastResponse()`, `mapTimelineSeries()`, `mapModelMetrics()`, `mapEventImpact()`, `mapGeoSnapshot()`, `mapThreshold()`, `mapAuditEntry()`.
- `apps/web/src/lib/api/queries.ts`:
  - Typed endpoint wrappers for `dashboard`, `forecasts`, `timeline`, `metrics`, `eventImpact`, `geo`, `events`, `alerts`, `thresholds`, `audit`, and `demoReset`.

#### 3.2 Provider & Page-by-Page Binding Order (Zero UI Changes)
Keep a clean feature flag `NEXT_PUBLIC_DATA_SOURCE=api` (with `mock` still working if toggled):
1. **Shared State (`DemoReplayProvider` & App Shell badges):**
   - When `NEXT_PUBLIC_DATA_SOURCE=api`:
     - Store a lightweight `revision` counter bumped after every mutation so subscribed views refetch automatically.
     - Route `createEvent`, `approveEvent`, `rejectEvent`, `acknowledgeAlert`, `updateThreshold`, and `resetDemo` to real NestJS endpoints (with optimistic/clean reload and toast/error safety).
     - Fetch sidebar `pendingApprovalsCount`, `activeAlertsCount`, and `hasHighAlert` from `GET /api/dashboard/overview`.
     - Default to **Live Mutable Mode** (no `demoStep`), with an optional replay toggle when the user clicks a step in the sidebar presenter stepper.
2. **Overview (`overview-view.tsx` — Operator `/` & Bank `/bank-space`):**
   - Bind KPIs, 48h Observed vs. Forecast chart, expanded Horizon Glance modal (`1h | 24h | 7d`), Recommended Check, and Mini Events Calendar to `GET /api/dashboard/overview` + `GET /api/events?from=&to=`.
3. **Events (`events-view.tsx`, `event-sheet.tsx`, `new-event-sheet.tsx`):**
   - Bind Calendar, List, Approvals queue, and Event Details dialog (including full `GET /api/events/:id/history`) to `GET /api/events`, `POST /api/events`, `PATCH /api/events/:id/status`.
   - Keep `NewEventSheet`'s existing AI Agent propose-then-submit flow intact—now submitting straight into live Postgres and triggering a real forecast refresh!
4. **Forecasts (`forecasts-view.tsx`, `forecast-breakdown-view.tsx`, `geo-forecast-view.tsx`):**
   - **Forecast tab + Breakdown:** Bind to `GET /api/forecasts` (passing multi-select `channels` & `bankIds`).
   - **History tab:** Bind scrubber & chart to `GET /api/forecasts/timeline` and right-rail Model Quality KPIs to `GET /api/forecasts/metrics` (dynamically refetching on date/channel/bank changes).
   - **Event Impact tab:** Bind to `GET /api/forecasts/event-impact` (including pending what-if preview + inline Approve action triggering live refresh).
   - **Geographic tab (`?tab=geo`):** Bind to `GET /api/forecasts/geo` (Forecast `1h|24h|7d` & Historical `1h|24h|7d|custom`).
5. **Alerts (`alerts-view.tsx`, `alerts-history.tsx`, `alert-detail-dialog.tsx`):**
   - Bind Active & Acknowledged lists to `GET /api/alerts`, Acknowledge action to `PATCH /api/alerts/:id/ack`, History chart to `GET /api/alerts/history`, and Thresholds tab to `GET/PUT /api/alerts/thresholds` + `POST /api/alerts/thresholds/preview`.
6. **Audit Log (`audit-view.tsx`):**
   - Bind table & filters (`action`, `bankId`, `search`) to `GET /api/audit`.

#### 3.3 Contract Sync, Teammate Handoffs & End-to-End Verification
- **Update [`docs/API_CONTRACT.md`](file:///c:/Users/aimen/Documents/ESI/3%20CS/devfest/SATIM_challenge_Devfest/docs/API_CONTRACT.md):** Document all finalized Phase 2 routes, query params, and DTOs.
- **Teammate plug-in points (verified clean):**
  - **ML team:** Flip `ML_ENGINE_MODE=http` and set `ML_SERVICE_URL` → `HttpMlForecastEngine` immediately feeds real `hourly_volumes` (`2025-01-01..2026-10-31`) and eligible `events` to `nounou-model`.
  - **Login team:** `DemoSessionProvider` already speaks `/api/auth/login` + Bearer tokens; swapping in full login/logout flow drops straight in.
  - **AI team:** `ai-assistant` alert endpoints can resolve live alert evidence by UUID directly from `AlertReadService`.
- **Final Verification Matrix:**
  - `npm run typecheck:api`, `npm run typecheck:web`, `npm --prefix apps/web run lint`, `npm --prefix apps/api run build`.
  - Full live walkthrough on `http://localhost:3000` (with `NEXT_PUBLIC_DATA_SOURCE=api` against Docker Postgres + `apps/api`) across `OPERATOR`, `BANK_ADMIN` (Bank A & Bank B), and `BANK_USER`:
    1. Bank A declares event → appears in Operator Approvals queue & Audit Log.
    2. Operator inspects hypothetical Event Impact → Approves event → Forecast updates & Peak Alert fires on Overview, Forecasts, Geo Map, and Alerts.
    3. Operator acknowledges alert & previews/edits a channel threshold → reflected in Audit Log.
    4. Bank B logs in → sees Bank B's private event (`DEC_0026`), never sees Bank A's private data.
    5. Click **Reset demo** → clean initial state restored in < 1s.
