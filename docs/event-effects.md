# Event effects on the log AR forecast

`scripts/event_effects.py` adds a correction for each calendar or declared
event to the log-volume seasonal AR. Its docstring holds the exact rules.
This page records how those rules were tested and which parts the platform
uses.

## What an effect is

For one event kind, one channel, one phase of the event and one horizon, the
effect is the AR's typical miss during past events:

    log effect = median over past events of
                 median over that event's hours of log1p(observed) - log1p(AR forecast)

The forecast with the effect is `expm1(log1p(AR forecast) + log effect)`.

**Phases.** Each event has four phases:

| Phase | Hours |
|---|---|
| `before` | 6 hours before start |
| `onset` | first hour |
| `first_six` | hours 2–6 |
| `later` | the rest |

**Horizons.** Effects are estimated at +1h, +24h and +168h. An event counts
only if its validated version was known when the forecast was issued.

**Where entries come from.**

- A **bank entry** uses that bank's own events, private ones included, and
  needs at least 3 events.
- A **pooled entry** uses non-private events from at least 3 banks.
- Both need at least 75% of their events to have moved in the estimated
  direction.

**Lookup.** A forecast uses its bank's entry first, then the pooled entry,
then nothing. When events overlap an hour, only the largest absolute effect
applies.

**Which events count.**

- **Calendar events:** national ones with status `confirmé` or `estimé`, for
  every bank.
- **Declared events:** status `approuvé`, or `en_attente` with visibility
  `publié_immédiatement`, and only for the declaring bank's series.
- `proposé` and `rejeté` versions never count.

## Splits

| Period | Months | Use |
|---|---|---|
| Estimation start | February 2025 onward | events available to the first table |
| Development | August 2025 – April 2026 | rules chosen here |
| Confirmation | May – October 2026 | scored once, after the rules were committed |

Each evaluated month uses an effect table estimated from earlier months only,
so the scores are walk-forward.

The sign-agreement rule was added on development data, after the first
version mixed rises and drops within `fête religieuse`. The rule was committed
(ae8bdc2) before the confirmation scores were computed.

## Volume errors

MAE in transactions per series-hour. "Months better" counts months where
the adjusted forecast had the lower MAE.

**Development, August 2025 – April 2026** (161,833 hours at +1h)

| Horizon | AR MAE | With effects | Change | Bias: AR → with effects |
|---|---:|---:|---:|---:|
| +1h | 97.89 | 97.57 | −0.32% | −1.30% → −0.74% |
| +24h | 130.74 | 129.77 | −0.74% | −2.02% → −0.53% |
| +168h | 200.08 | 195.16 | −2.46% | −2.05% → +3.23% |

**Confirmation, May – October 2026** (109,976 hours)

| Horizon | AR MAE | With effects | Change | Bias: AR → with effects | Months better |
|---|---:|---:|---:|---:|---:|
| +1h | 97.68 | 97.26 | −0.43% | −0.68% → +0.13% | 4/6 |
| +24h | 137.86 | 137.80 | −0.05% | −0.96% → +0.98% | 3/6 |
| +168h | 228.29 | 234.15 | **+2.57%** | −0.75% → +6.22% | — |

On confirmation hours that fall inside or just before an event, MAE changed
by −0.68% at +1h, −0.07% at +24h and +3.93% at +168h.

**Confirmation by phase** (MAE change; hour counts are for +1h)

| Phase | Hours | +1h | +24h | +168h |
|---|---:|---:|---:|---:|
| before | 2,545 | +1.71% | +13.41% | +20.04% |
| onset | 437 | −12.73% | −16.48% | −16.41% |
| first_six | 2,052 | −12.34% | −12.42% | −13.02% |
| later | 54,651 | −0.33% | −0.17% | +3.86% |

**Confirmation by event kind** (MAE change at +1h / +24h; events counted in
the confirmation months)

| Kind | Events | Hours | +1h | +24h |
|---|---:|---:|---:|---:|
| salaires/pensions/prestations | 12 | 36,470 | −0.95% | −0.75% |
| rentrée scolaire | 2 | 14,907 | −0.18% | −0.33% |
| fête religieuse | 5 | 7,560 | −0.62% | +0.90% |
| soldes et campagnes commerciales | 1 | 4,972 | +2.88% | +7.72% |
| échéance administrative ou financière | 1 | 2,400 | +1.84% | +9.00% |
| jour férié national | 3 | 1,450 | −3.98% | −21.84% |
| sport | 1 | 160 | −56.69% | −63.80% |
| declared: campagne de factures | 4 | 836 | −6.14% | −7.78% |
| declared: tranche AADL | 2 | 522 | −2.39% | −3.00% |
| declared: campagne de souscription | 2 | 398 | −5.55% | −7.83% |
| declared: mise en service d'un service numérique | 1 | 345 | 0 (no entry yet) | 0 |
| declared: promotion commerçant | 2 | 261 | +0.22% | +0.09% |
| declared: billetterie en ligne | 1 | 178 | −20.99% | +2.75% |
| declared: maintenance ou incident planifié | 1 | 27 | −16.12% | −23.33% |

## Alert scores

These scores are separate from the volume errors above.

- **Peak:** an observed count at or above the series' P95, computed from all
  observed counts before the evaluated month.
- **Alert:** a forecast at or above that same P95.
- These scores were computed after the confirmation run. They did not enter
  any choice above.

| Period | Horizon | Recall: AR → with effects | Precision | False alerts per 100 normal hours | AR recall at the same false-alert rate |
|---|---|---:|---:|---:|---:|
| Development | +1h | 64.47% → 66.70% | 72.65% → 71.84% | 1.77 → 1.91 | 65.92% |
| Development | +24h | 48.63% → 54.00% | 64.73% → 63.39% | 1.93 → 2.27 | 52.13% |
| Confirmation | +1h | 73.16% → 76.32% | 78.11% → 76.49% | 2.40 → 2.74 | 75.64% |
| Confirmation | +24h | 63.01% → 69.48% | 73.12% → 70.61% | 2.71 → 3.38 | 67.98% |

Most of the recall gain comes from forecasts being higher overall. The AR
gets most of it back by lowering its cutoff to 0.98–0.99 × P95.

At an equal false-alert rate, effects still add 0.7 to 1.9 points of recall,
in all four cells.

## Decision

**Apply effects at +1h and +24h only.** A forecast for lead 1 uses +1h
entries, leads 2–24 use +24h entries, and leads beyond 24 hours are left
unchanged. At +168h, confirmation MAE rose by 2.57% and bias reached +6.22%.

The case for the layer rests on event-start hours, not on overall MAE:

- Overall MAE moves by −0.43% at +1h and by nothing measurable at +24h.
- Onset and first-six hours improve by 12–16% at every horizon.
- National public holidays improve by 22% at +24h.
- Each adjusted hour can name the event, the phase and the entry behind its
  change, with that entry's spread across past events.

### Open: drop the `before` phase?

On confirmation, the `before` phase made forecasts worse: +1.7% at +1h and
+13.4% at +24h. Without it, total confirmation MAE would have changed by
−0.46% at +1h and −0.20% at +24h, instead of −0.43% and −0.05%. Monthly
counts stay at 4/6 and 3/6.

This comparison uses confirmation data, so May–October can no longer confirm
it. Dropping `before` only returns those hours to the plain AR. The exported
bundle still applies it until this is decided.

## Limits

- **Bias overshoots after correction.** At +24h, bias goes from −0.96% to
  +0.98%.
  - A likely cause: effects are median errors from the estimation months,
    which carry the AR's general under-forecast there (about −1.3% to −2%).
    In May–October that general bias was smaller.
  - A possible fix: measure each event against the same series' non-event
    errors in the same weeks. Not tested.
- **Effects are measured against the plain AR.** If the holiday-filtered
  hybrid (`docs/holiday-filter-confirmation.md`) is adopted, effects must be
  re-estimated on its errors. The hybrid already handles Ramadan and Eid
  hours, so holiday effects would otherwise be counted twice.
- **Declared kinds are thin.** There are 4–9 past declarations per kind, and
  pooled entries need 3 banks. Most declared kind and channel pairs have no
  entry, so a new declaration of that kind leaves the forecast unchanged.
- **Some kinds still hurt at +24h.** `soldes` (+7.7%) and `échéance
  administrative` (+9.0%) rest on one event each in the confirmation months.
  They were not removed, because removing kinds one by one on confirmation
  data would tune to it.
- **Calendar windows are half-open by the hour.** A holiday recorded as
  00:00–23:00 does not cover the 23:00 hour. Estimation and application use
  the same rule.

## Reproduce

```
.venv/Scripts/python.exe scripts/event_effects.py dev
.venv/Scripts/python.exe scripts/event_effects.py confirm   # refuses to overwrite an existing confirmation
.venv/Scripts/python.exe scripts/event_effects.py export
```

Outputs go to `output/hourly-model/event-effects/` (not committed).
