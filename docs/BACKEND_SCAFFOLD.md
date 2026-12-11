# Backend scaffold for the existing SATIM console

This is a living guide. Revise the module boundaries, schema decisions, and implementation order as the team learns from the existing workflows, forecasting integration, and API feedback. Record agreed changes in the shared API contract and evolve the database through versioned migrations.

## Scope

The backend team works in `apps/api`, its database migrations, and the shared backend documentation. **Backend work may not change the UI.** Keep `apps/web` out of backend changes, including components, routes, styles, copy, and the data adapter. Fit API responses to the workflows already on screen. If a response needs translation to a view model or a switch to real data, the frontend team owns that integration when the contracts are ready.

The scaffold and database phase established shared persistence, versioned migrations, and demo seed support. The first business route now serves the Overview snapshot. The browser still uses its synthetic replay and mock data. Agentic AI integration remains with the AI team.

## Current baseline

- NestJS serves auth, health, Overview, and the optional AI endpoints. Drizzle defines persistence for the business workflows. The Overview slice includes Events governance and the Forecasts and Alerts reads used by its shortcuts.
- The web data source is synchronous and bound to `mockDataSource`. The replay provider stores demo decisions, declarations, threshold overrides, and acknowledgements in browser storage. Keep both Overview routes and their shared shell on mocks until the project owner confirms that live data is available and explicitly requests integration. Backend routes can be implemented and verified independently with saved synthetic fixtures.
- The ML service is a separate Python stub. Its current HTTP interface differs from the proposed single-bank, single-channel hourly interface in the handoff. Treat the handoff as the target semantics and isolate the wire mapping in a backend adapter once agreed. Keep the LLM separate from forecasting. [Mock data source](../apps/web/src/lib/data/index.ts) · [View models](../apps/web/src/lib/data/types.ts) · [API contract](API_CONTRACT.md) · [Forecasting handoff](BACKEND_DASHBOARD_HANDOFF.md)

## Page-by-page requirements

Routes below omit the `/en` or `/fr` prefix. Operator and bank routes share domain modules. The authenticated role and bank determine what the backend returns.

| Page or entry point | What the current UI needs | Backend responsibility |
| --- | --- | --- |
| Sign-in and app shell, `/login` and shared navigation | Named demo accounts, role and bank identity, active alert and pending-review counts, replay time | Reuse `auth` for sign-in and scope. Provide counts through `dashboard` using the same status definitions as the lists. Keep replay controls and sign-in mode as they are during scaffolding. |
| Overview, `/` and `/bank-space` | Forecasts for 1h, 24h, and 7d, upcoming events, peak and verification context, pending declarations and alerts | Compose scoped read results from `forecasts`, `events`, and `alerts`. Keep forecast totals, counts, and peak links consistent with the detailed pages. Use the bank’s own pending declarations for bank counts and the review queue for the operator. |
| Forecasts, `/forecasts` and `/bank-space/forecasts` | Forecast timeline and channel mix, history and model-quality data, event-impact comparison, channel and date selection, operator bank selection | Serve forecast and history from saved runs and hourly observations. Return thresholds, interval bounds, and linked peak/event references. Support multiple selected channels and authorized bank selections. Serve event-impact data for the selected event and channel, including the paired series, channel summaries, peak composition, and supported factors. Keep the operator approval entry point on the shared `events` workflow. |
| Forecast Breakdown, `/forecasts/breakdown` and `/bank-space/forecasts/breakdown` | Rows from the same forecast window, sort and pagination, peak-only and event-category filters, return link to the exact chart timestamp | Reuse the Forecasts read path and snapshot. Preserve timestamps and filter scope. A bounded series can support the UI’s current local pagination. Add server pagination only if the data volume or approved contract requires it. |
| Events, `/events` and `/bank-space/events` | Calendar and day/event details, own declarations, pending review, proposal status and review notes, channel and category filters, linked alert and forecast context | Support window-overlap queries, event details and history, and create/approve/reject actions. Capture the submitting tenant and actor from the session. Return published peer calendar entries with the shared fields only. Store review feedback and audit records with the transition. |
| Alerts, `/alerts` and `/bank-space/alerts` | Active and acknowledged/recent records, forecast and limit comparison, rule and interval, related event, deep links, history by first detection, operator threshold preview and edit | Calculate alerts from scoped forecasts and versioned threshold settings. Persist first detection, the peak hour, the evaluated rule, uncertainty, and acknowledgement metadata. Supply period/priority/driver history for the chart. Allow operators to acknowledge and edit thresholds. Provide a read-only preview of the impact of proposed thresholds. |
| Audit log, `/audit` | Operator activity feed with action filters and expandable actor, timestamp, target, comment, and before/after values | Serve a paginated or bounded append-only feed from `audit`. Attach entries to the underlying mutations and retain their bank scope. Keep per-event history available only to authorized event readers. |
| Shared AI entry points | Chat, event drafts, explanations for one alert, and alert-history analysis | The AI team owns `ai-assistant`. Core domains can later expose scoped evidence through their read services. Human workflow services own publishing, approvals, acknowledgement, and thresholds. The core API works with AI disabled. |

The Ops TV wall and central account administration have no current page routes. The brief also mentions bank notifications. Expose declaration status through the Events workflow first, then coordinate any new UI workflow with the frontend team. [Operator guide](OPERATOR_UI.md) · [Bank guide](BANKS8UI.md) · [Challenge brief, sections 5.3–5.6](Transaction_Forecast_DevFest_Alger_2026.pdf)

## Overview as the first backend slice

`/` and `/bank-space` render the same Overview component. The operator sees the authorized network and the review queue. Bank admins and bank users see their own bank's forecasts, alerts, and declaration status, plus permitted shared calendar entries. The Overview currently reads from deterministic frontend mocks. [Shared Overview](../apps/web/src/components/overview/overview-view.tsx) · [Bank route](../apps/web/src/app/%5Blocale%5D/bank-space/page.tsx) · [Challenge brief, sections 4, 5.1–5.6, 6 and 9, and pages 7–8](Transaction_Forecast_DevFest_Alger_2026.pdf)

| Existing functionality | Backend module and operation | Brief |
| --- | --- | --- |
| Next 24h volume and change versus usual, plus 1h, 24h, and 7d summaries in the expanded chart | `forecasts` exposes scoped horizon totals and baseline deltas from saved runs and points. Compute the delta from matching usual-volume totals. Return it as unavailable when the baseline is incomplete or zero. | Sections 4 and 5.4, page 7 short-term forecasts |
| Hourly actuals and forecast chart, uncertainty, marked peaks, event overlays, and Event Day comparison | `forecasts` joins `hourly_volumes` to saved points by bank, channel, and hour. It returns stable timestamps and source runs. `alerts` supplies flagged buckets and `events` supplies authorized overlays. Day-of comparison uses completed hours and a forecast issued before each hour. | Sections 5.4–5.5 and 6, page 7 volume chart |
| Featured expected peak, active and high-priority counts, and links to the affected forecast hour and Alerts | `alerts` exposes the active counts and top scoped alert from one query definition shared with Alerts and shell badges. Rank by severity, then peak time, then stable ID. Include bank, channel, horizon, target hour, reason, suggested check, and available rule and interval evidence. | Section 5.5, pages 7–8 |
| Pending review count, banks in the operator queue, recent own declaration fallback, and recommended check | `events` returns the pending count and first visible item. The operator uses the review queue. Bank sessions use their own pending declarations and can fall back to their own latest recorded update. `dashboard` selects the recommended check from a featured alert, then pending review or declaration, then the empty state. The current explain toggle opens evidence already in the view. Optional generated explanations belong to `ai-assistant`. | Sections 5.2–5.3 and 5.5–5.6 |
| Mini-calendar with month navigation, associated or upcoming event, expandable event details and history, and Add Event | `events` serves month overlap reads, a seven-day upcoming preview, authorized event details and history, and the existing declaration and review commands. Operator approval or rejection from the event sheet uses the same Events workflow and audit transaction. Bank admins can declare. Bank users can read. | Sections 5.1–5.3 and 9, page 7 calendar and event entry |
| Five-step demo replay and shortcuts to Forecasts, Events, and Alerts | `dashboard` composes a consistent snapshot at one reference time. Return stable IDs, channel, horizon, and timestamp for links. Replay uses named synthetic fixtures and their reference times. Browser chart controls and demo role switching stay with the web app. | Section 6 |

The annex shows a standalone observed-volume KPI, channel and transaction-type breakdowns, recent alerts, and an optional wall display. The current Overview already shows actuals in its timeline and links to Forecasts and Alerts for drill-down. Plan period, event category, channel, and authorized bank filters in those domain reads. Full held-out metrics belong in Forecasts. Transaction-type summaries, notifications, and a wall view are outside this first slice. [Challenge brief, section 5.5 and pages 7–8](Transaction_Forecast_DevFest_Alger_2026.pdf)

### Overview API

The implemented read is `GET /api/dashboard/overview` in `dashboard`. An optional `bankId` narrows the operator's scope. Bank sessions use their authenticated bank and receive 403 on a peer-bank request. The read uses the Overview's current all-channel scope. Forecast-period and channel filters belong to the Forecasts contract. [Overview API contract](API_CONTRACT.md#overview)

| Response group | Minimum data |
| --- | --- |
| `scope`, `asOf` | Scope type, effective bank ID and name when applicable, and an ISO reference time shared by the read modules. |
| `forecast` | `availability` (`available`, `partial`, `unavailable`), source run IDs, the hourly timeline, and `horizons` entries with `horizon`, `totalForecast`, and `deltaPct`. Timeline rows carry `timestamp`, `actual`, `forecast`, `lowerBound`, `upperBound`, `isPeak`, and `eventIds`. A chart-level `thresholdValue` is optional and requires one applicable hourly rule for the plotted series. |
| `alerts` | `activeCount`, `highCount`, and `featured` alert or null. The alert carries `id`, `channel`, `horizon`, `peakAt`, `severity`, `forecastVolume`, `thresholdValue`, `trigger`, `reason`, `suggestedAction`, and permitted event and interval evidence. |
| `events` | `pendingCount`, distinct authorized `pendingBankIds`, `topPending`, `latestOwnUpdate`, and `nextUpcoming`. Return small preview records with IDs, labels, windows, channels, and permitted status. Reuse `GET /api/events?from=&to=` for month navigation and propose `GET /api/events/:id` for scoped detail. |
| `recommendedCheck`, `eventDayComparison` | Check kind (`alert`, `pending_review`, `none`) and the relevant alert or event ID. Event Day comparison is optional and carries the forecast/actual error metric, matched-bucket coverage, and local date. If keeping the existing accuracy label, agree its mapping from the measured error before live binding. |

- **Forecast rules.** Use 1, 24, and 168 target hours starting from the forecast window. Build the compact chart with the next 24 target hours and the latest 24 completed observation hours on the same time axis. Keep measured zero and unavailable values distinct. Report partial coverage explicitly. Sum point estimates only across matching, authorized bank/channel series. Expose an aggregate uncertainty band only when it was calculated for that scope. Return a single chart cutoff only when its units and scope match the series. The handoff defines these as authorization counts per hour. [Forecasting handoff](BACKEND_DASHBOARD_HANDOFF.md)
- **Alert rules.** Overview uses forecast-linked peaks whose detection is available at the snapshot time. The operator's alerts remain active until acknowledged. The bank active view includes unacknowledged alerts until the peak's hourly bucket ends. Reuse these rules for future Alerts and badge integration. Stored hourly-rule evidence drives the explanation, and the featured alert includes its saved run, exact target hour, and destination link.
- **Event and tenant rules.** Use Algiers calendar boundaries for month and event-day windows. Include an event in a month or chart window when `startAt < to` and `endAt > from`. Apply visibility before counting or joining records, including forecast overlays and linked alert evidence. Return only the permitted calendar projection for a published peer event. Pending peer records, private peer records, and their review comments stay with their authorized scope. The mini-calendar defaults to the featured alert's visible event, then a pending item, then the bank's latest declaration update, then the next event.
- **Mutation rules.** Reuse `POST /api/events`, `PATCH /api/events/:id/status`, and `GET /api/events/:id/history` for declaration, operator decisions, and history. Alert acknowledgment stays on the Alerts route. Keep the Overview read independent of AI, and derive the suggested check from persisted evidence. [Shared API contract](API_CONTRACT.md)

### Completed Overview backend

Both Overview routes still use browser mocks. The API can be exercised independently against the ordinary synthetic seed or the isolated five-phase replay. The challenge brief's volume chart, calendar, threshold evidence, and observed-results workflow are represented by the following routes. [Challenge brief, sections 5-6 and pages 7-8](Transaction_Forecast_DevFest_Alger_2026.pdf) · [API contract](API_CONTRACT.md#overview)

| Entry point | Implemented API |
| --- | --- |
| Overview KPIs, sidebar counts, forecast chart and event markers, current calendar month, recommended check | `GET /api/dashboard/overview`. The snapshot includes the featured peak's exact run and hour, and `events.chartItems` resolves the chart markers across a calendar boundary. |
| Mini-calendar month navigation and pending queue | `GET /api/events?from=<ISO>&to=<ISO>` and `GET /api/events?status=pending_approval`. Month reads overlap Algiers calendar windows. Queue order and scope match Overview. |
| Event sheet and collapsed history | `GET /api/events/:id` and `GET /api/events/:id/history`. A peer bank receives the public calendar projection. Its actor, comments, and impact are restricted. |
| Event declaration and review | `POST /api/events` and `PATCH /api/events/:id/status`. Bank admins may submit or save privately, and the operator may publish or review. Retry keys and version checks protect concurrent writes. Event state, version, history, and audit records commit together. An eligible publication queues one forecast refresh request per event version. |
| Forecast KPI, the expanded chart's horizon links, and Inspect Peak | `GET /api/forecasts` returns the selected horizon using the Overview's saved data. Supplying `runId` and `focus` pins the result to a specific authorized run and hour. |
| Estimated event effect | `GET /api/forecasts/event-impact?eventId=<uuid>`. It returns paired stored forecasts and the largest associated increase when evidence is available. |
| Active Alerts and event-linked peaks | `GET /api/alerts?status=active`, optional `eventId`, and `GET /api/alerts/:id`. The active list shares the Overview predicate, while the detail read can resolve a past peak. |
| Replay picker and Event Day chart footer | `GET /api/dashboard/overview?demoStep=<step>`. The five fixed phases use isolated synthetic events, runs, and observations. Calendar, forecast, and alert reads accept the same phase. Event Day returns WAPE and matched-hour coverage. |

Migration `0003_overview_workflows` preserves existing rows and adds the workflow tables and replay discriminator. Replay reconstructs event status from the history available at its cutoff, and ordinary writes use the current-clock data. An ordinary approval queues a refresh in the same commit as the decision. Replay uses independently seeded forecast runs, including a Bank A peak in Day -1. The Event Day comparison selects a saved forecast issued before each completed hour and compares it with observed hourly totals. Error is null when the observed denominator is zero.

Playwright MCP verified both mock-backed pages, workspace sign-in, visibility of event actions, and the recommended-check expansion. Direct API checks against isolated PostgreSQL covered tenant access, concurrent submissions and reviews, saved peak references, replay cutoffs, and Event Day coverage with AI disabled. API build and API/web typechecks passed.

### Remaining Overview work

- **Web binding after approval.** Connect the two pages, sidebar badges, event sheets, calendar navigation, and shortcut destinations to the API. Pass the replay phase and the pinned run through navigation. Use the event ID from the existing Impact link to select the destination event. Handle loading, empty, partial, errors, mutation refreshes, and workspace changes. Chart controls and the expandable verification evidence stay in the browser.
- **Forecast refresh execution.** The durable request is available to the forecasting team. Connect the consumer to the model adapter once the integration contract is ready. Automatic peak detection for newly generated runs, threshold management, acknowledgement, alert analytics, and held-out quality metrics are follow-on domain work.
- **Model-provided aggregate evidence.** The API exposes saved single-series intervals. A network or multi-channel interval and event-lift confidence bounds require matching model evidence. A chart cutoff is shown only when the scoped series has one applicable constant hourly rule. Optional generated explanations continue through the existing AI module.

## Folder boundaries

```text
apps/api/
  drizzle/                Database migrations
  src/
    db/                   Shared Drizzle connection, domain schema files, and seed data
    modules/
      auth/               Existing identity, roles, and tenant context
      health/             Existing readiness endpoint
      ai-assistant/       Existing optional module owned by the AI team
      dashboard/          Overview and navigation counts, composed from scoped reads
      events/             Calendar, declarations, approvals, and event history
      forecasts/          Runs, observations, metrics, event impact, and ML adapter
      alerts/             Detection, acknowledgement, thresholds, and history
      audit/              Append-only operational audit queries and recording
services/ml/              Existing forecasting engine and its HTTP boundary
```

Keep a modular NestJS monolith. Add each feature’s module, controller, service, and transport DTOs when the first route ships. Keep Drizzle queries in the owning module. Extract repository files only when the queries merit their own boundary. Share read services through explicit Nest exports and keep dashboard composition read-only. Add the ML client under `forecasts` when connecting the engine. Delay workers or additional infrastructure until the recalculation workload needs them.

## Contract and persistence decisions to settle first

| Boundary | What integration needs |
| --- | --- |
| API versus view models | Use the documented routes as the starting point. Compare responses with the UI types before implementing them. Close the gaps for historical timeline, uncertainty, channel mix, event impact, alert history, threshold preview, and audit queries. Mark new routes and fields as proposed here until they are agreed and added to `API_CONTRACT.md`. |
| Tenant scope | Apply auth and role checks at the transport boundary and tenant predicates in service queries, including detail lookups by ID, nested history, aggregate counts, and ML input selection. Bank users get bank-only reads. Bank admins can additionally declare for their bank. Operators review and manage thresholds, with access to authorized network and bank data. Use a dedicated projection for shared peer calendar entries and omit their internal comments, forecast estimates, and private links. |
| Time and identity | Store timestamps as timezone-aware values and use Algiers time for local day/window boundaries. Carry a stable alert ID across overlapping horizon views. Persist forecast issue time, target bucket, model version, and superseding run references. Use the same bank/channel/bucket keys for observations and forecast comparisons. Treat a missing actual separately from a measured zero. |
| Event governance | Map global publication to the existing `approved` status. Read pending, rejected, and private events according to role and visibility. Persist actor, timestamp, and review comments with the state change. Keep version and eligibility time so replay/backtests use the event version available at forecast issuance. Confirm the forecast policy for private or proposed events with the model team. |
| Forecasts and ML | Preserve the handoff’s hourly authorization-count unit, usual volume, and issue-time cutoff. Compare with/without-event scenarios against the same input snapshot. Coordinate model interval aggregation before showing multi-bank or multi-channel ranges. Map dataset IDs such as `BNK_01` and `ECOMMERCE` explicitly to app IDs such as `bank_a` and `internet`. |
| Thresholds and alert lifecycle | Resolve the current UI’s 24h volume-threshold wording against the handoff’s hourly detection rule before using persisted limits. Keep units explicit. Support absolute and percentage-above-usual rules and record which rule matched. When usual volume is missing or zero, evaluate the absolute rule if configured. Acknowledge once and retain the record for history. Scope threshold preview separately from saving. |
| Consistency | Commit governance and audit writes together. Trigger recalculation after a successful commit and deduplicate retries by the relevant version and scope. Keep old runs for comparison. A failed refresh must leave a usable prior forecast and a retryable refresh state. Compute history from persisted first detection rather than recomputing it using today’s thresholds. |
| Response and error handling | Preserve the currently supported role, channel, and status enums and existing deep-link identifiers. Return stable codes for validation, authorization, missing records, and conflicting writes. Agree empty-data behavior, timestamp semantics, and display-string mapping with the frontend team before integration. |

Volumes are synthetic aggregates. Alert history supports assessment of expected payment volume, while system health requires technical measurements. Event impact remains an estimate. [Project brief](PROJECT.md) · [Shared API contract](API_CONTRACT.md) · [Forecasting handoff](BACKEND_DASHBOARD_HANDOFF.md)

## Database schema

The Drizzle schema is split by domain and exported through the existing `db/schema.ts` entry point. PostgreSQL runs checks and foreign keys at write time and uses indexes for calendar windows, the review queue, recent runs, alert history, and audit pagination.

| Domain | Tables | How the existing views use them |
| --- | --- | --- |
| Identity and catalogs | `banks`, `users`, `payment_channels` | Reuse stable tenant and channel keys for role checks, filters, and joins. |
| Events | `events`, `event_history`, `event_versions` | Serve the current calendar and declaration queue, expand review history, and retain the exact input version used at forecast issuance. |
| Forecasts | `hourly_volumes`, `forecast_runs`, `forecast_points`, `forecast_run_events`, `forecast_event_comparisons`, `forecast_evaluations` | Use the same saved buckets for Overview, Forecasts, and Breakdown. Save paired event scenarios and held-out metrics by horizon for Impact and model-quality views. |
| Alerts | `alerts`, `alert_thresholds` | Link new peaks to their scoped forecast bucket, store the rule and settings used, preserve acknowledgment and first-detection history, and supply thresholds for read-only previews. |
| Audit | `audit_entries` | Read a shared operator feed with timestamp, actor, target, tenant, and before/after values. New modules can add actions without a change to the table. |

- **Time and scope.** Hourly actuals use one row per bank, payment channel, and UTC hour. Zero is a measured value. A missing row means unavailable. Forecast runs use the same grain. Convert to Africa/Algiers for calendar boundaries and presentation. Overview and breakdown should use the same selected run. Aggregate point estimates where appropriate and agree an uncertainty method with the model team before publishing aggregate ranges.
- **Retained evidence.** A run has a unique request key, issue cutoff, model version, interval level, and fixed event-version links. Store the run, complete point set, and linked evidence together. A run writer validates bucket coverage and checks event visibility and eligibility against the issuance cutoff before saving links. Event comparisons store the forecast without the selected event for the same run and hour. The forecast effect is the signed difference. Evaluation rows retain peak and non-peak totals so rates can be computed with an explicit denominator. MAPE uses percentage points.
- **Alert units.** Existing thresholds carry a 24-hour window, matching the current UI. Forecast-linked peak alerts use a configured one-hour rule with an absolute threshold, surge threshold, or both. The schema preserves legacy alerts with their original values and leaves unavailable model evidence null. Keep the first detection timestamp and stable alert ID when the same peak is seen in multiple horizons.
- **Tenant reads and writes.** Foreign keys protect stored references and match a linked alert to the bank and channel of its forecast run. Services enforce role, tenant, private event visibility, and the allowed shared-calendar projection for each query. Workflow code commits state and audit writes together. Append audit entries through the owning service. Audit snapshots contain workflow fields rather than account secrets or individual transaction data.
- **Extension.** Add domain tables through migrations and link them to stable IDs where a relationship exists. Store valid app channel codes in the catalog. The `all` key serves threshold settings and separately evaluated aggregate metrics. Keep forecasting and optional AI integrations behind their owning modules.

## Database migrations

Use `npm run db:migrate` to apply the checked-in PostgreSQL migrations and `npm run db:seed` to populate the current demo fixtures. The API container runs both. Migration `0002_forecast_persistence` keeps legacy IDs, adds missing catalog keys before foreign keys, and backfills one snapshot per existing event and audit entries where history exists. The event snapshot is as of the stored update time. Its eligibility is set conservatively when there is an approved state and recorded approval evidence. Earlier event snapshots and threshold edits require their original source data.

Databases originally created with `db:push` have no Drizzle migration journal. For those databases, take a backup and confirm their schema matches [migration 0000](../apps/api/drizzle/0000_bouncy_titanium_man.sql). On that verified database, record the existing initial migration once. Use the SHA-256 of the checked-in initial SQL file for `<initial-sql-sha256>` and the timestamp from [the migration journal](../apps/api/drizzle/meta/_journal.json).

```powershell
(Get-FileHash apps/api/drizzle/0000_bouncy_titanium_man.sql -Algorithm SHA256).Hash.ToLowerInvariant()
```

```sql
BEGIN;
CREATE SCHEMA IF NOT EXISTS drizzle;
CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
  id serial PRIMARY KEY,
  hash text NOT NULL,
  created_at bigint
);
INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
SELECT '<initial-sql-sha256>', 1796947809701
WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations);
COMMIT;
```

Then run `npm run db:migrate` against the same database, or start the API container against the existing volume. Schema drift and invalid legacy values require review before attempting the upgrade. Use versioned migrations for future changes.

## Implementation order after the Overview backend

1. **Finish the Overview dependencies listed above with synthetic fixtures.** Use the working routes and UI-shaped examples from `apps/web/src/lib/data/types.ts`. Record each endpoint or schema change in the shared contract.
2. **Implement Events and Audit.** Start with bank-scoped reads and a declaration-to-operator-review round trip. Add review comments, event history, and atomic audit records. Exercise both bank accounts and a bank read-only account.
3. **Extend Forecasts.** Reuse the scoped run and observation reads for Forecasts, Breakdown, and Impact, then connect the ML adapter once its contract is agreed. Verify that forecast windows and peak links line up across pages.
4. **Extend Alerts.** Apply thresholds to saved runs, expose history, and wire operator acknowledgement and preview. Keep Overview totals on the same read service. Run the declared → approved → forecasted → flagged → observed demo against the backend independently of the UI.
5. **Hand validated endpoints to their owning teams.** The frontend team can integrate the data adapter when approved. The AI team can connect its read-only evidence once scoped data is available. Validate the mock-backed demo both with and without AI available before any change of default mode.

## Acceptance checks for integration

- Bank A cannot read Bank B’s private events, forecast series, alerts, or restricted history through direct IDs, filters, or aggregates. A published shared event exposes only its allowed calendar projection.
- A read-only bank user cannot declare. A bank admin cannot approve, acknowledge operator alerts, or edit thresholds. An operator’s review and acknowledgement record one actor and timestamp even when a request is retried.
- The same alert links to the same forecast bucket and never counts twice across horizons. Threshold preview leaves the active configuration intact. Date ranges and missing observations agree across the existing views.
- The mock demo stays functional during backend development. The API’s core workflows pass with the LLM disabled and with synthetic fixtures only. [Current API contract](API_CONTRACT.md)
