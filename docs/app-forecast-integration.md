# Forecasts in the platform backend

How the NestJS backend computes forecasts, event effects, ranges and alerts
from the exported model bundle, with no Python at request time. Model choices
and their evidence are in `docs/selected-forecast-models.md`,
`docs/event-effects.md` and `docs/holiday-filter-confirmation.md`.

## The bundle

For the pinned release and the HTTP request and response contract, see
[Using the frozen forecast models through an API](frozen-forecast-api.md).

`scripts/export_app_bundle.py` writes `output/hourly-model/app-bundle/`. The
folder is not committed: it is built from the dataset. To rebuild it, run
these in order:

```
.venv/Scripts/python.exe scripts/prepare_hourly.py           # hourly tables, if not built
.venv/Scripts/python.exe scripts/selected_forecasters.py train  # weekly LightGBM models, if not trained
.venv/Scripts/python.exe scripts/event_effects.py export
.venv/Scripts/python.exe scripts/export_app_bundle.py
```

| File | Content | Size |
|---|---|---|
| `forecast_models.json` | Per bank and channel: launch date, historical hourly mean and peak threshold, plain and holiday-filtered AR parameters, error ranges | 25 series |
| `event_effects.json` | Effect entries and lookup rules | 1,050 entries (863 bank, 187 pooled) |
| `weekly_curves.csv` | Weekly LightGBM 168-hour curves issued 2026-11-01T00:00+01:00 | 4,200 rows |
| `golden_cases.json` | Worked 24-hour forecasts the TypeScript port must reproduce | 4 cases |

Every series is fitted on history before 2026-11-01T00:00:00+01:00. All
times are ISO 8601 in Africa/Algiers, fixed +01:00.

## Next-hour and day-ahead forecast (log AR)

Each series has:

- a `profile` of 168 values, the mean `log1p` count per weekly slot;
- `coefficients` of 8 values: the intercept, then one per lag in
  `lags = [1, 2, 3, 24, 48, 72, 168]`.

**Slot.** `slot(t) = weekday(t) * 24 + hour(t)`, with Monday = 0, in local
+01:00 time.

**Issue time.** The forecast is issued at the start of the first hour without
an observation. Lead 1 is that hour.

```
needs: counts for the 168 hours before the issue hour (missing hours allowed)

r[t] = log1p(count[t]) - profile[slot(t)]   for each of those 168 hours; missing -> 0
for lead = 1 .. H:
    t        = issue + (lead - 1) hours
    dev      = coefficients[0] + sum_k coefficients[k] * r[t - lags[k-1]]
    log_f    = max(0, profile[slot(t)] + dev)
    r[t]     = log_f - profile[slot(t)]          # later leads read their own forecasts
    base[t]  = expm1(log_f)
```

**Which model.** `default_next_hour_model` is `plain`. `holiday_filtered` is a
candidate that has not passed its May–October confirmation; see
`docs/holiday-filter-confirmation.md`. If it is adopted, the rule is:

- the target hour lies inside a known Ramadan or `fête religieuse` window
  with impact `élevé` on that channel: use `plain`;
- otherwise: use `holiday_filtered`.

**Launch.** Do not output a forecast for any hour before the series'
`launch` (hard rule 9). Show no value; do not show zero.

## Event effects (leads 1–24 only)

1. **Find the events that apply.** Calendar events must be national and
   `confirmé` or `estimé`. Declared events must belong to the series' own
   bank, and be `approuvé` or (`en_attente` and `publié_immédiatement`).
   Each event must also:
   - list the series' channel in `channels_concerned`;
   - have been known at the issue time, using the version in force then.
2. **Find each event's phase for the target hour.** Event windows are
   `[floor(start), ceil(end))` in whole hours.

   | Phase | Target hours |
   |---|---|
   | `before` | the 6 hours before start |
   | `onset` | the start hour |
   | `first_six` | the next 5 hours |
   | `later` | the rest |

3. **Pick the effect horizon.** Lead 1 uses `horizon_hours = 1`. Leads 2–24
   use `horizon_hours = 24`. Beyond lead 24, apply no effect.
4. **Look up each applying event.** Use the key (source, kind, channel,
   phase, horizon):
   - first the entry with `scope = "bank"` and `bank_id` = the series' bank;
   - else the entry with `scope = "pooled"`;
   - else nothing.
5. **Keep one effect.** If several events overlap the hour, keep the effect
   with the largest absolute value.
6. **Adjust.** `adjusted = max(0, expm1(log1p(base) + log_effect))`.

Keep the winning entry with the forecast. It holds `event_id`, `phase`,
`scope`, `events`, `banks`, `low_pct` and `high_pct`, so the dashboard and
the assistant can say why a forecast moved.

**No entry is a normal outcome.** Most declared kind and channel pairs have
fewer than 3 comparable past events. For those, the forecast stays the same.
Show "effect not estimated: too few comparable past events". Never invent a
value.

**Edits and status changes.** Forecasts are stored with their `issued_at`.
A later event edit, approval or rejection changes only forecasts issued after
it. The audit log keeps the version history (hard rule 5).

| Status | Used in forecasts |
|---|---|
| calendar `confirmé` | yes |
| calendar `estimé` | yes; show the date as estimated |
| calendar `proposé` | no |
| declared `approuvé` | yes, for the declaring bank, from `validated_at` |
| declared `en_attente` with `publié_immédiatement` | yes, for the declaring bank, from `declared_at` |
| declared `en_attente`, otherwise | no |
| declared `rejeté` | no |

## Ranges

`log_error_range[h]` holds the 5th and 95th percentiles of out-of-sample
`log1p(observed) - log1p(forecast)` over the last 92 days. Look it up with
the same horizon as the effects (1, 24, or 168 beyond lead 24).

```
low  = max(0, expm1(log1p(adjusted) + q05))
high = max(0, expm1(log1p(adjusted) + q95))
```

Show this as "about 9 in 10 recent hours fell in this range". It is an
estimate, not a guarantee (hard rule 6).

## Alerts

- **Expected volume peak** when the hourly forecast is strictly greater than
  `peak_threshold_tx_per_hour` for that series. Use the adjusted forecast where
  an event effect applies and the weekly LightGBM forecast for later hours.
- **Reference volume** is the arithmetic mean of all observed hourly counts
  before the bundle's fit cutoff, calculated separately per bank and channel.
  Genuine zeros are included and missing measurements are excluded. The
  exported threshold equals `1.30 * historical_mean_tx_per_hour`. A forecast
  exactly equal to the threshold is quiet. [October evaluation](relative-peak-evaluation.md#historical-mean-plus-30)
- **Wording:** always "expected volume peak". Never use "overload" or
  "saturation" unless a bank's summed channel forecasts are compared with
  `capacity_tx_per_hour` from `banks.csv` (hard rule 1).
- **No automation:** alerts inform people. They never trigger an operational
  action (hard rule 6).

## Bank isolation

Enforce these rules in queries and guards, not only in the UI (hard rule 2):

- **Forecast models:** `forecast_models.json` holds every bank's profile,
  thresholds and ranges. Load it on the server only. A bank user or bank
  admin may read only their own bank's series.
- **Bank effect entries:** entries with `scope = "bank"` come from that
  bank's volumes and its private events. Use them, and show them, only for
  that bank. Central administrators may see all of them.
- **Pooled effect entries:** these medians combine at least 3 banks and only
  non-private events. Any bank may see them, labelled as a cross-bank
  typical effect.
- **Declared events:** a declared event only moves its own bank's forecasts.
  An `organisation_uniquement` event, and any explanation that names it, stays
  within that bank and the central administrators.

## Weekly view (LightGBM)

`weekly_curves.csv` has the columns `bank_id`, `channel`, `issued_at`,
`target_hour_start`, `lead_hour`, `method` and `forecast_tx_count`. It holds
the selected weekly LightGBM curves for the week from 2026-11-01. The models
are the fixed ones from `selected_forecasters.py train`, fitted before October
2026. The curves contain no event effects; effects beyond 24 hours made
forecasts worse in confirmation.

The dataset ends on 31 October 2026, so the demo has one issue time.
Precomputing the curves is enough; no Python worker is needed. A worker that
calls `selected_forecasters.predict` would be needed only if new observed
hours were loaded.

## Port check

`golden_cases.json` holds 4 cases, each issued at 2026-11-01T00:00+01:00
with 24 leads. Each case lists:

- the 168 hours of history;
- the applying events;
- the case's `peak_threshold_tx_per_hour`;
- per lead: `baseline`, `log_effect`, `adjusted`, `baseline_peak`,
  `adjusted_peak`, and `effect_from` (event, phase, entry scope, effect horizon).

A backend unit test should reproduce `baseline` and `adjusted` to a relative
tolerance of 1e-9 and match both peak flags exactly from the history and bundle.

| Case | What it checks |
|---|---|
| BNK_03 GAB | National holiday CAL_0010 with bank entries: −0.128 at lead 1, −0.186 at leads 2–6, −0.166 to 22:00 |
| BNK_01 GAB | Same holiday, BNK_01's own entries (−0.104 to −0.122) |
| BNK_03 MOBILE | Holiday applies, but no MOBILE entry passes the rules, so the forecast is unchanged |
| BNK_03 MOBILE + DEMO_DECLARED | Synthetic approved "mise en service d'un service numérique", 12:00–20:00, known since 31 Oct 12:00: pooled +0.618 at onset, +0.588 for hours 2–6, +0.024 later |

The last case is the live journey the brief asks for. The bank declares an
event, it is validated, and the forecast updates. At the event's opening hour
the forecast goes from about 5,819 to 10,792 requests. BNK_03 MOBILE has a peak
threshold of 4,632.52 and 14 qualifying hours before and after the adjustment.

Only events in the first 24 hours after the issue time move the forecast. A
demo declaration must therefore start on 1 November 2026.
