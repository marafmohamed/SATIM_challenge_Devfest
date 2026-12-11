# SATIM forecasting handoff for backend and dashboard

The forecasting engine returns an estimated number of **transaction authorization requests per hour** for one bank and payment channel, and says **which hours are peaks and why**. It learns the count by summing `tx_count` across `tx_type` in `transactions_hourly_train.csv`.

**The engine only answers the question it is asked, for the events it is given. The backend decides which events to send, asks the engine again when something changes (including the "without this event" run), stores the runs and serves them. The dashboard shows the forecast, the peaks and the reasons.**

> **Version.** This document describes `count-v2` and `peak-v2`, trained on data through 2026-10-31 (files on the `nounou-model` branch, folder `nounou-model/models/`). It replaces the first version, which described the demo model and a fixed-threshold alert.

## Where this fits in the repository

Use the routes and public field names in the [shared API contract](API_CONTRACT.md). The examples below describe the forecasting data in student-pack terms. Keep the mapping from dataset IDs such as `BNK_01` to the app's configured bank IDs explicit. For example, the dataset channel `ECOMMERCE` appears as `internet` in the app.

| App operation | Existing route |
| --- | --- |
| Declare an event | `POST /api/events` |
| Approve or reject an event | `PATCH /api/events/:id/status` |
| Recalculate forecasts | `POST /api/forecasts/recalculate` calls the ML service at `POST /predict`. |
| Show the forecast curve | `GET /api/forecasts` serves `timestamp`, `actual`, `forecast`, `lowerBound`, `upperBound`, and `isPeak`. |
| Show the effect of one event | `GET /api/forecasts/event-impact` serves the paired hourly forecasts. **Built from two engine runs, see [With and without an event](#with-and-without-an-event-the-backend-runs-the-engine-twice).** |
| Show alerts and forecast quality | `GET /api/alerts` and `GET /api/forecasts/metrics` |

The peak flag (`isPeak`) comes from the engine's peak model. The backend can add its own volume rule next to it (see [Alerts](#alerts-the-peak-model-decides-the-backend-adds-rules)). The event comparison fields and time-cutoff fields below are proposed integration details. Coordinate any payload additions in the shared API contract. See [PROJECT.md](PROJECT.md) for the accelerated demo and [DESIGN.md](../DESIGN.md) for the dashboard layout.

## Responsibilities

| Component | Responsibilities |
| --- | --- |
| Backend | Manage event declarations, approval, bank access, and audit history. Decide which events are eligible. Ask the engine for a fresh forecast when an event becomes eligible or changes, **and ask it a second time without the selected event** to measure that event's effect. Store forecast runs, apply any extra alert rules, and serve the results to the dashboard. |
| Forecasting engine | For one bank and channel, return an hourly forecast, an 80% range, the usual volume for each hour, a peak score and flag, and the main reasons for each peak. It uses exactly the events it receives and nothing else. It does not compare runs. |
| Dashboard | Show event status, historical counts, the forecast curve and its range, the estimated event effect, and any alerts. Summarize flagged hours across days. |

## Event declaration to alert

1. **Declare the event.** Store its title, type, start and end times, affected channels, bank or regional scope, expected impact, visibility, and validation status. Save the timestamp and actor in the audit log.
2. **Determine eligibility** with the rules in [Which events the engine counts](#which-events-the-engine-counts).
3. **Regenerate affected forecasts.** When an event is published, approved, edited, or withdrawn in a way that changes its forecast inputs, ask the engine to run again for the affected bank and channels. Keep the previous run available and record which event versions were used.
4. **Compare the same hours with and without the selected event** (two engine runs, below).
5. **Show the result.** The dashboard can show the updated forecast even when no peak is flagged. When an hour is flagged, show the alert with its forecast, its peak score and its reasons.

The backend enforces access for central administrators, bank administrators, and bank users. Bank users see forecasts, events, alerts, and comparisons within their authorized bank scope. A private event from one bank must stay out of another bank's results. During a historical demo or backtest, replay event versions using the creation, update, and validation times in `event_audit_log.csv`. A change becomes usable when it was known and eligible at the forecast issue time. The student pack's `data_dictionary.md` defines the file fields.

## Which events the engine counts

The backend builds the event list. The engine counts every event it receives as known and active, so **the backend must apply these rules before sending**. They are the rules the model was trained with.

| Event | Counted when | Not counted |
| --- | --- | --- |
| Calendar event | Status `confirmé` or `estimé` (counted in separate inputs). Scope `national`, or a region (the event applies to banks whose `primary_regions` overlap it). | `proposé` |
| Declared event | Status `approuvé`. Also `en_attente` when visibility is `publié_immédiatement` or `organisation_uniquement`. | `rejeté`, and `en_attente` with visibility `soumis_validation` |
| Scope of a declared event | Only the declaring bank, even when public. | Every other bank |

Details that change the numbers:

- The event counts only from the moment it became eligible (publication or approval time), never earlier.
- The window is `start` inclusive to `end` exclusive. An hour only partly covered counts in proportion.
- An event affects only its listed channels.
- Impact is turned into a number: `faible` = 1, `moyen` = 2, `élevé` = 3. Several events at the same hour add up.
- **Impact and type are model inputs**, so the size of the forecast depends on the rating the user picks. Use a required drop-down with three choices and a short hint for each.

### Event types the engine knows

The engine has one input per type. A type outside these lists is treated as `other`, where the model has almost no history and the effect is weak. **The declaration form must offer this fixed list** (the app's free-text `category` must be mapped to it).

| Source | Types |
| --- | --- |
| Calendar (9) | salaires/pensions/prestations, fête religieuse, jour férié national, activité touristique, sport, échéance administrative ou financière, soldes et campagnes commerciales, rentrée scolaire, Ramadan |
| Declared (7) | promotion commerçant, campagne de souscription, campagne de factures, tranche AADL, mise en service d'un service numérique, maintenance ou incident planifié, billetterie en ligne |

The history holds only 5 to 9 approved declared events per type. A type with few examples on a given bank gives a less reliable size, so the dashboard should be able to show a "low confidence" tag for them.

## Proposed backend-to-engine contract

One run covers a single `bank_id` and `channel`. Use `Africa/Algiers` time (`UTC+01:00`), and send timezone-aware timestamps. `issued_at` is the cutoff for what the model can know. `forecast_start` is the start of the first forecast bucket. For a refresh issued between hourly boundaries, start at the next full hour and use the completed observations available at `issued_at`. Each `timestamp_hour` is the start of a one-hour bucket, and `lead_hour = 1` identifies the first bucket. The next-hour view uses the first bucket, the 24-hour view uses the first 24, and the seven-day view uses all 168.

### What the backend gives the engine

| Field | Example or meaning |
| --- | --- |
| `bank_id`, `channel` | `BNK_01`, `ECOMMERCE` (dataset IDs, not the app's `bank_a` / `internet`) |
| `issued_at` | `2026-10-14T10:00:00+01:00` |
| `forecast_start` | `2026-10-14T10:00:00+01:00` |
| `horizon_hours` | `1`, `24` or `168` |
| `eligible_events` | The events to count, as of issuance: id, version, source (calendar or declared), type, start, end, channels, scope or bank, impact, status, and the time it became eligible. |

`comparison_event_id` is **not** an engine field. The backend uses it to build the second list (below).

The engine also needs the observed hourly totals for that series through the last complete hour. The model reads the same hour 1 to 4 weeks back, medians over 4, 8 and 12 weeks, and the same hour one year earlier, so **give it at least 12 weeks and preferably one year or more of history** (missing values are tolerated, but accuracy with short history has not been measured). Where the history comes from (the student pack for the demo, the app's database later) is a backend decision. **The scale must match the data the model was trained on**: the pack has about 600,000 transactions per day across all 5 banks. A history at a very different scale gives meaningless forecasts.

### What the engine returns

The example contains just the first row of a 168-hour run. The figures are illustrative.

```json
{
  "bank_id": "BNK_01",
  "channel": "ECOMMERCE",
  "issued_at": "2026-10-14T10:00:00+01:00",
  "forecast_start": "2026-10-14T10:00:00+01:00",
  "horizon_hours": 168,
  "model_version": "count-v2+peak-v2 (trained through 2026-10-31)",
  "forecasts": [
    {
      "timestamp_hour": "2026-10-14T10:00:00+01:00",
      "lead_hour": 1,
      "forecast_tx_count": 620,
      "lower_tx_count": 500,
      "upper_tx_count": 750,
      "interval_level": 0.80,
      "usual_tx_count": 500,
      "peak_score": 0.97,
      "peak_threshold": 0.3,
      "is_peak": true,
      "peak_drivers": [
        { "name": "Past label rate of the active event type", "points": 69.2 },
        { "name": "Active event type, impact and overlap", "points": 23.2 },
        { "name": "Position inside the event window", "points": 6.4 }
      ]
    }
  ]
}
```

- **`forecast_tx_count`**: 620 requests expected between 10:00 and 11:00. It is never negative and is not rounded.
- **`lower_tx_count` / `upper_tx_count`**: the 80% range. In the October test, about 80% of actual values fell inside it. It is per series: **ranges of several series cannot be added together.**
- **`usual_tx_count`**: the median of the same weekday and hour over the last 4 weeks. Use it for "percent above usual".
- **`peak_score`**: the model's probability, from 0 to 1, that the hour is a peak. `is_peak` is true when the score is **0.3 or more**.
- **`peak_drivers`**: the main reasons, in score points, largest first. They show what the score is **associated with**, not a proven cause. The dashboard can use them in the alert text.

For `channel = all` or a consolidated operator view, call the engine for each series and add the forecasts. Do not add the ranges.

## With and without an event: the backend runs the engine twice

The engine has no "without event" mode and no comparison output. It gives one forecast for the event list it receives. **The effect of an event is the difference between two runs that the backend makes.**

### Procedure

1. **Run 1, with.** Send the full eligible list `E`, including the selected event. Keep `issued_at`, history, bank and channel fixed.
2. **Run 2, without.** Send `E` minus the selected event. Everything else is identical: `issued_at`, the history and all the other events.
3. **Compute, per hour:**
   - `effect = forecast_with − forecast_without`
   - `lift % = effect / forecast_without × 100` (only when `forecast_without` is above zero)
4. **Store both runs** with the run id, the event version used and the time. They belong together. `GET /api/forecasts/event-impact` is meant to serve them as its "paired hourly forecasts".

```
 E (all eligible events) ───────────────► engine ──► run 1 (with)    620 ─┐
                                                                          ├─► +80  (+14.8%)
 E minus the selected event ────────────► engine ──► run 2 (without) 540 ─┘
```

### Rules the backend must follow

| Rule | Why |
| --- | --- |
| Use the **same issue time and history** for both runs. Never compare a run from today with one from last week. | Fresh history changes the forecast by itself and would be counted as an event effect. |
| Remove **only** the selected event. Keep the other events in both runs. | The effect then means "this event, given everything else we know". |
| With overlapping events, the effects **do not add up**: removing A and then B does not equal removing both. | The model combines events; it isn't a sum of parts. Show each effect as "given the others". |
| Show the effect on the hours of the event (plus a few hours around it). Hours far from the event can differ by small amounts. | The difference is the model's estimate. It is not exactly zero away from the event, for example one week later, when the previous week's event is itself a model input. |
| **Do not subtract the ranges.** Show the range of each run next to its forecast. | A difference of two ranges has no meaning. |
| Show the peak flag for both runs. An hour that is a peak **with** the event and not **without** it is the "peak caused by the event" case. | Both runs have their own peak score. |
| Label the effect an **estimate**, not a measured fact. | It is an association learned from past events. |

### What-if before approval

A pending event is not counted. To show what it **would** do, the backend can include it in the "with" run as if it were approved, and label the result **hypothetical**. The engine cannot tell the difference, so the backend must not store this as the official forecast, and must not raise a real alert from it.

### When to run it

- When an event becomes eligible, is edited (dates, channels, impact) or is withdrawn. Keep the previous pair for before/after views.
- On demand, when a user opens an event.
- Both calls are cheap. A 7-day run is 168 rows per series. Run both in the same recalculation job, for the affected bank and channels only.

### Example (synthetic December test)

BNK_02 e-commerce, an online ticketing event approved on Dec 4 at 15:00. Same target hour, two forecasts:

| Issued | Event known? | Forecast | Peak alert | Actual |
| --- | --- | --- | --- | --- |
| Dec 4, 11:00 | no | 760 | no | 1,339 |
| Dec 4, 16:00 | yes | **1,320** | **yes** | 1,339 |

This is a before-and-after comparison, not a controlled with/without. Do not use it for the effect, because the two runs were issued at different times.

## Alerts: the peak model decides, the backend adds rules

The engine's `is_peak` is the main alert. It is the model scored against the organisers' peak labels. A plain volume rule scores far lower on those labels. Measured on October with the same forecasts: "forecast more than 20% above usual" reaches F1 .13 to .15 (3,800 false alerts and 1,970 missed peak hours at +24h), where the peak model reaches .96. A volume rule should not replace it.

| Rule | Source | Use |
| --- | --- | --- |
| **Expected volume peak** | `is_peak` from the engine (score 0.3 or more) | The default alert. |
| Absolute volume | A configured count per hour | Optional extra, shown as a separate "volume threshold" alert. |
| Percentage above usual | `usual_tx_count × (1 + percent / 100)` | Optional extra. Useful for peaks that are already running (see limits). |

The cutoff 0.3 is a fixed model setting. It was chosen on past months because any value between 0.1 and 0.5 gave about the same result. The backend can expose it as a threshold, but lowering it adds false alerts.

When the engine flags an hour, create an **expected volume peak** alert. Include the bank, channel, hour, lead time, forecast count, peak score, priority, reason and a suggested verification action.

> Expected volume peak for BNK_01 e-commerce, 10:00–11:00. Forecast 620 requests (usual 500). The approved AADL campaign is the main reason (+80 requests with the event). Check e-commerce activity during this window.

If the team displays a comparison to `capacity_tx_per_hour`, that capacity is indicative and covers the bank across all channels. The student pack describes volume and includes no real-time technical saturation metrics.

## How the dashboard displays and groups peaks

- On the **timeline**, show historical actuals, the hourly forecast, and the range on the same time axis. Mark relevant events and flagged hours. Support the next-hour, next-24-hour, and next-seven-day views, with filters for dates, channel, event category, and authorized bank scope.
- In the **event view**, show the status and affected hours. The comparison for the same hour can show **540 without event → 620 with event**, with the **estimated +80** beside it.
- For the **multi-day summary**, if the same bank and channel has at least one flagged hour on each of three consecutive local dates, show **"Expected peaks on three consecutive days"** and highlight the specific hours. Use **"continuous three-day peak"** only for a single uninterrupted three-day stretch of flagged hours. A flagged hour can appear in more than one horizon view and still represents the same alert.
- For **historical context**, `peak_labels_train.csv` marks known periods such as a multi-day payroll or payment campaign.
- To compare **observed and forecast volumes**, join available actuals by bank, channel, and `timestamp_hour` against the relevant saved run. Show missing observations as unavailable. An actual count outside the range can be shown as an unusual deviation.
- For **model quality**, show the held-out numbers below, with the **same-hour-last-week** baseline as a reference.

## Model quality (held-out October 2026)

Models trained through August 2026 and scored on October, which they had never seen. Volume error is WAPE: total absolute error divided by total actual volume (not MAPE). Peaks are scored against the official labels, per target hour.

| Lead | Volume error | Same hour last week | Peak F1 | Peak recall | Peak precision | False alerts, share of normal hours |
| --- | --- | --- | --- | --- | --- | --- |
| +1 h | 8.83% | 16.58% | .963 | .986 | .941 | 0.9% |
| +24 h | 9.16% | 16.58% | .962 | .986 | .939 | 1.0% |
| +7 days | 9.53% | 16.85% | .988 | .986 | .990 | 0.2% |

The deployed models are trained through October 31 for the November forecasts and have no held-out score. The numbers above are the honest estimate for them.

## Known limits

- **A new event bigger than past ones is underestimated.** In the synthetic December test a ticketing event averaged 888 forecast against 1,405 actual, though the peak was flagged in 60 of 61 hours at +1h and +24h (32 of 61 at +7 days).
- **Unannounced spikes and outages are mostly missed.** The model reacts to what is already in the history only weakly. A backend rule on the latest hour (the optional "percentage above usual") catches spikes that are already running.
- **Pending and rejected events** were not tested beyond the eligibility rules above.
- **Event types with few examples** give weaker sizes (see above).
- **The December test is synthetic.** It checks the pipeline, not real accuracy.

## Demo expected result

1. A bank user declares an AADL campaign requiring approval. The dashboard shows it as pending. (Optional: a hypothetical what-if run.)
2. An authorized admin approves it. The backend logs the decision and requests a forecast refresh for the affected scope.
3. The backend makes the two runs. The selected hour moves from **540** without the campaign to **620** with it. The dashboard updates the curve and displays the estimated **+80 requests**. (These figures are illustrative.)
4. The engine flags the hour as a peak with a score above 0.3 and returns the reasons. The backend creates the **expected volume peak** alert and the dashboard highlights the hour.
5. Once observed data is available in the replay, the dashboard compares the actual count with the saved forecast for the same hour.
