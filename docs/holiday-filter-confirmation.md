# Holiday-filtered next-hour AR

The selected log-volume AR learns its weekday/hour profile from the previous 365 days, Ramadan and Eid included. Outside those periods, that profile underforecasts 18:00 and overforecasts 20:00–21:00 in every development month. The holiday-filtered AR leaves those hours out of the fit. The hybrid uses it on ordinary hours and keeps the plain AR inside known Ramadan and Eid windows.

## Frozen rule

The rule and the confirmation checks below were committed before any May–October 2026 score was computed. [Script](../scripts/compare_holiday_filter.py) · [Tests](../scripts/test_compare_holiday_filter.py)

| Part | Rule |
|---|---|
| Holiday window | National calendar event with category `Ramadan` or `fête religieuse` and expected impact `élevé`, in the version known at the time (`confirmé` or `estimé`, replayed from the audit log). Only on the event's `channels_concerned`. Hours from `floor(start)` up to, not including, `ceil(end)`. |
| Filtered AR | Same model as the selected log AR. Hours inside windows known at the fit cutoff are left out of the weekly profile and are not used as AR targets. They stay available as lag inputs, in fitting and at forecast time. |
| Hybrid | Plain AR when the target hour lies in a window known at issuance, filtered AR otherwise. |
| Scope | Next-hour forecasts only. 24-hour and seven-day forecasts are unchanged. |
| Refit | Both models are refitted at each month start on data before that month. |

The rule keeps Mawlid (`moyen`), Awal Mouharram and Achoura (`faible`) as ordinary hours. The 2026 Ramadan and Eid dates were entered on 11 December 2025 as `estimé` and were never edited, so the windows were known well ahead.

## Development results, August 2025 to April 2026

All 25 bank/channel series, 161,833 observed hours, 19,101 of them in holiday windows.

| Next-hour MAE | Plain AR | Filtered AR | Hybrid |
|---|---:|---:|---:|
| Ordinary hours | 83.20 | 75.44 | 75.44 |
| Ramadan and Eid hours | 207.68 | 301.66 | 207.68 |
| Seven days after a window | 93.13 | 74.65 | 74.65 |
| All hours | 97.89 | 102.14 | **91.05** |

- The hybrid lowered all-hour MAE by **6.99%**. The 95% interval for the MAE gap, resampling whole days, is −7.84 to −5.98 requests per hour.
- Ordinary-hour MAE fell in all nine months, by 6.7% to 16.9%, and in 21 of 25 series. The four TPE series moved by 0.0% to +1.2%.
- The three priority series improved on ordinary hours: BNK_03 ATM −10.1%, BNK_03 MOBILE −10.4%, BNK_01 ATM −7.9%.
- The clock-hour pattern is gone. On ordinary hours the plain AR's bias ranged from −7.94% at 18:00 to +4.72% at 20:00. The hybrid's ranges from −2.05% to −0.41%.
- The hybrid forecasts slightly lower overall: −1.08% bias on ordinary hours against −0.36% for plain AR.

An earlier exploratory run reported 75.32 ordinary-hour MAE and 90.94 for the hybrid. Its code was not kept and handled the excluded hours slightly differently. The figures above come from the committed script.

## Peak alerts on the same hours

Observed peaks exceed each series' 95th percentile of all counts before the month. There were 10,894 development peaks.

| Model | Alert cutoff | Recall | Precision | False alerts per 100 normal hours |
|---|---|---:|---:|---:|
| Plain AR | P95 | 64.76% | 72.33% | 1.79 |
| Hybrid | P95 | 60.91% | 81.17% | 1.02 |
| Hybrid | 0.965 × P95 | 69.81% | — | 1.78 |
| Plain AR | P90 | 88.12% | 47.42% | 7.05 |
| Hybrid | P90 | 87.37% | 51.47% | 5.95 |

At the same P95 cutoff the hybrid raises fewer alerts, so recall drops. With the cutoff moved until both models raise the same number of false alerts, the hybrid catches five points more peaks. The lower count level, not worse peak ranking, explains the drop.

## Confirmation checks, May to October 2026

The hybrid is kept only if every check passes on May–October. Otherwise the plain AR stays and nothing is retuned on those months.

| Check | Threshold | Development value |
|---|---|---|
| Pooled MAE reduction | At least 1%, with the day-resampled 95% interval below zero | 6.99%, passes |
| Ordinary-hour MAE lower | At least 5 of 6 months | 9 of 9, passes |
| Priority series | All three lower on ordinary hours | Passes |
| Series more than 2% worse on ordinary hours | At most 3 | 0, passes |
| Pooled bias | Within ±1.5% of volume | −1.92%, **fails** |
| P95 recall at the fixed P95 cutoff | Drops at most 2 points | −3.86 points, **fails** |
| False alerts at the fixed P95 cutoff | Rise at most 0.5 per 100 normal hours | −0.77, passes |

The confirmation also reports the October matched sample (14,326 hours, plain AR 85.28 MAE), the Eid al-Adha hours, which must equal plain AR, and the seven days after each window.

**Status:** May–October has not been scored. On development data the hybrid already fails the bias and fixed-cutoff recall checks. Whether those two checks stay as written is decided before the run.

## Run

```powershell
.\.venv\Scripts\python.exe scripts/compare_holiday_filter.py dev
.\.venv\Scripts\python.exe scripts/compare_holiday_filter.py confirm   # runs once
```

Outputs go to `output/hourly-model/holiday-filter/<period>/`: `scores.csv`, `alerts.csv`, `decision.json` and the hourly predictions.
