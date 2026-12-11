# SATIM forecasting handoff for backend and dashboard

The forecasting engine returns an estimated number of **transaction authorization requests per hour** for one bank and payment channel. It learns this count by summing `tx_count` across `tx_type` in `transactions_hourly_train.csv`. **The backend decides which hours trigger alerts. The dashboard shows those hours and explains what changed.**

## Where this fits in the repository

Use the routes and public field names in the [shared API contract](API_CONTRACT.md). The examples below describe the forecasting data in student-pack terms. Keep the mapping from dataset IDs such as `BNK_01` to the app’s configured bank IDs explicit. For example, the dataset channel `ECOMMERCE` appears as `internet` in the app.

| App operation | Existing route |
| --- | --- |
| Declare an event | `POST /api/events` |
| Approve or reject an event | `PATCH /api/events/:id/status` |
| Recalculate forecasts | `POST /api/forecasts/recalculate` calls the ML service at `POST /predict`. |
| Show the forecast curve | `GET /api/forecasts` serves `timestamp`, `actual`, `forecast`, `lowerBound`, `upperBound`, and `isPeak`. |
| Show alerts and forecast quality | `GET /api/alerts` and `GET /api/forecasts/metrics` |

The backend applies the configured thresholds to decide which hours become alerts. The event comparison fields and time-cutoff fields below are proposed integration details. Coordinate any payload additions in the shared API contract. See [PROJECT.md](PROJECT.md) for the accelerated demo and [DESIGN.md](../DESIGN.md) for the dashboard layout.

## Responsibilities

| Component | Responsibilities |
| --- | --- |
| Backend | Manage event declarations, approval, bank access, and audit history. Ask the engine for a fresh forecast when an event becomes eligible. Store forecast runs, apply alert thresholds, and serve the results to the dashboard. |
| Forecasting engine | Return an hourly forecast, an uncertainty range, and the usual volume for that hour. For an event comparison, estimate the same hours with and without the selected event. |
| Dashboard | Show event status, historical counts, the forecast curve and its uncertainty band, the estimated event effect, and any alerts. Summarize flagged hours across days. |

## Event declaration to alert

1. **Declare the event.** Store its title, category or type, start and end times, affected channels, bank or regional scope, expected impact, visibility, and validation status. Save the timestamp and actor in the audit log.
2. **Determine eligibility.** An event that requires validation becomes eligible after approval. An immediately published event can enter forecasts when published under the configured policy. An organization-only event stays within the declaring bank’s authorized scope. Rejected events are excluded. The proposed demo policy uses confirmed and estimated calendar events in forecasts and displays proposed events in the calendar.
3. **Regenerate affected forecasts.** When an event is published, approved, edited, or withdrawn in a way that changes its forecast inputs, ask the engine to run again for the affected bank and channels. This uses the trained model. Keep the previous run available for comparison and record which event version was used.
4. **Compare the same hour with and without the selected event.** Keep the model, issue time, available transaction history, and other events fixed. The difference between the two forecasts is the estimated effect of including that event.
5. **Apply the alert rule and expose the result.** The dashboard can show the updated forecast even when no threshold is crossed. When the backend flags an hour, show the alert together with its forecast and threshold.

The backend enforces access for central administrators, bank administrators, and bank users. Bank users see forecasts, events, alerts, and comparisons within their authorized bank scope. A private event from one bank must stay out of another bank’s results. During a historical demo or backtest, replay event versions using the creation, update, and validation times in `event_audit_log.csv`. A change becomes usable when it was known and eligible at the forecast issue time. The student pack’s `data_dictionary.md` defines the file fields.

## Proposed backend-to-engine contract

One run covers a single `bank_id` and `channel`. Use `Africa/Algiers` time (`UTC+01:00`). `issued_at` is the cutoff for what the model can know. `forecast_start` is the start of the first forecast bucket. In the example, both are 10:00. For a refresh issued between hourly boundaries, the proposed convention is to start at the next full hour and use the completed observations available at `issued_at`. Each `timestamp_hour` is the start of a one-hour bucket, and `lead_hour = 1` identifies the first bucket. The next-hour view uses the first bucket, the 24-hour view uses the first 24, and the seven-day view uses all 168.

### What the backend gives the engine

| Field | Example or meaning |
| --- | --- |
| `bank_id`, `channel` | `BNK_01`, `ECOMMERCE` |
| `issued_at` | `2026-10-14T10:00:00+01:00` |
| `forecast_start` | `2026-10-14T10:00:00+01:00` |
| `horizon_hours` | `168` for a full seven-day run |
| `eligible_events` | The applicable calendar and declared events as of issuance, including the event ID, version, window, scope, channels, type, impact, and eligibility time. This includes newly approved app events. |
| `comparison_event_id` | Optional. The eligible event to switch off for the comparison, such as `demo-aadl-001`. |

The engine also needs access to observed hourly totals through the last complete hour available at issuance. For the synthetic demo, these totals come from `transactions_hourly_train.csv`. These fields describe the proposed data contract for whichever connection the backend and engine use.

### What the engine returns

The example contains just the first row of a 168-hour run. The figures are illustrative. The event comparison fields are optional when the request has no `comparison_event_id`.

```json
{
  "bank_id": "BNK_01",
  "channel": "ECOMMERCE",
  "issued_at": "2026-10-14T10:00:00+01:00",
  "forecast_start": "2026-10-14T10:00:00+01:00",
  "horizon_hours": 168,
  "model_version": "demo-v1",
  "comparison_event_id": "demo-aadl-001",
  "forecasts": [
    {
      "timestamp_hour": "2026-10-14T10:00:00+01:00",
      "lead_hour": 1,
      "forecast_tx_count": 620,
      "lower_tx_count": 500,
      "upper_tx_count": 750,
      "interval_level": 0.80,
      "usual_tx_count": 500,
      "forecast_without_selected_event_tx_count": 540,
      "estimated_event_effect_tx_count": 80
    }
  ]
}
```

- The engine estimates **620 requests** between 10:00 and 11:00, with an **80% prediction interval of 500–750 requests**.
- The **usual volume of 500** is the reference for percentage-based alerts. It comes from comparable completed hours, such as recent occurrences of the same weekday and hour for that bank and channel.
- The **estimated event effect is 80 requests**, about 15% relative to the forecast of 540 without the event. A comparison between two saved runs can also show how the forecast changed over time. The model’s event-effect estimate comes from changing just the selected event within one run.

## How the backend decides what to flag

Apply the configured rule to each hourly point forecast. Evaluate it for the matching bank and channel.

| Rule | Threshold | Example |
| --- | --- | --- |
| Absolute volume | The configured count per hour | A cutoff of 600 flags a forecast of 620. |
| Percentage above usual | `usual_tx_count × (1 + percent / 100)` | A setting of 20% and usual volume of 500 gives a cutoff of 600. A forecast of 620 crosses it. |

When the forecast exceeds the cutoff, create an **expected volume peak** alert. Include the bank, channel, hour, lead time, forecast count, cutoff, priority, reason, and suggested verification action. If usual volume is missing or zero, show that a percentage comparison is unavailable and use an absolute cutoff if one is configured.

> Expected volume peak for BNK_01 e-commerce, 10:00–11:00. Forecast 620 requests, threshold 600. The approved AADL campaign is associated with an estimated increase of 80 requests for this hour. Check e-commerce activity during this window.

If the team displays a comparison to `capacity_tx_per_hour`, that capacity is indicative and covers the bank across all channels. The student pack describes volume and includes no real-time technical saturation metrics. See the business rules in the student pack’s `data_dictionary.md`.

## How the dashboard displays and groups peaks

- On the **timeline**, show historical actuals, the hourly forecast, and the uncertainty band on the same time axis. Mark relevant events and flagged forecast hours. Support the next-hour, next-24-hour, and next-seven-day views, with filters for dates, channel, event category, and authorized bank scope.
- In the **event view**, show the status and affected hours. The comparison for the same hour can show **540 without event → 620 with event**, with the **estimated +80** beside it.
- For the **multi-day summary**, if the same bank and channel has at least one flagged hour on each of three consecutive local dates, show **“Expected peaks on three consecutive days”** and highlight the specific hours. For example, Monday 10:00, Tuesday 14:00, and Wednesday 11:00 can appear as three separate flagged hours. Use **“continuous three-day peak”** only for a single uninterrupted three-day stretch of hours above their applicable cutoffs. A flagged hour can appear in more than one horizon view and still represents the same alert.
- For **historical context**, `peak_labels_train.csv` marks known periods such as a multi-day payroll or payment campaign. An annotation tells us where to inspect the hourly counts. Use actual `tx_count` and the same hourly cutoff to check which hours crossed it.
- To compare **observed and forecast volumes**, join available actuals by bank, channel, and `timestamp_hour` against the relevant saved run. Show missing observations as unavailable. An actual count outside the interval can be shown as an unusual deviation.
- For **model quality**, show held-out volume error, peak recall, and false-alarm rate for the three required lead times, with the **same-hour-last-week** baseline as a reference. Volume error measures how far the forecast counts were from the observed counts. Apply the same hourly cutoff to forecasts and actuals when scoring alerts. Peak recall is the share of actual peak hours flagged. False-alarm rate is the share of actual non-peak hours incorrectly flagged.

## Demo expected result

1. A bank user declares an AADL campaign requiring approval. The dashboard shows it as pending.
2. An authorized admin approves it. The backend logs the decision and requests a forecast refresh for the affected scope.
3. The selected hour moves from **540** without the campaign to **620** with it. The dashboard updates the curve and displays the estimated **+80 requests**.
4. The backend compares **620** to the demo cutoff of **600** and returns an **expected volume peak** alert. The dashboard highlights that hour and shows the alert details.
5. Once observed data is available in the replay, the dashboard compares the actual count with the saved forecast for the same hour.
