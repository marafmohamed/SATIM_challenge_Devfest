# Giving seasonal AR advance notice of events

This experiment replays next-hour forecasts for **ATM (GAB) and MOBILE** across five banks. It tests whether knowing where an hour falls within an eligible salary payment or planned maintenance window improves the existing log-volume seasonal AR.

## Inputs and comparison

- **Plain AR** uses the same fitting procedure as the selected short-range model, refitted before each replay month.
- **Active notice** adjusts the plain forecast while an eligible salary or maintenance event is active.
- **Phased notice** estimates separate adjustments for the six hours before the window, the first six buckets, and the later active hours. The opening bucket and the following five use a shared adjustment. The opening bucket is also scored separately.

Adjustments use the median of earlier forecast errors on the log scale, separately per bank, channel, event type, and phase. They are based on rolling forecasts from May 2025 onward, using a month only when the series has at least 28 days of prior history. Calendar and declared-event metadata are reconstructed from the audit log at issuance. A planned change only enters the inputs after publication or approval. Private events stay within their bank and indicated channels. Event phases are based on scheduled hourly bucket overlap in Africa/Algiers time.

The July–October 2026 evaluation includes the same **29,401 complete observed ATM/mobile hours** for every variant. This cohort covers full months and differs from the earlier all-channel October report, which used issue times with a full seven days left in the month. This is a retrospective extension of the prior holdout work.

## Results

| Forecast hours | Count | Plain AR WAPE | Active notice WAPE | Phased notice WAPE |
|---|---:|---:|---:|---:|
| All ATM and mobile hours | 29,401 | 8.51% | 8.52% | **8.48%** |
| First six hours of salary windows | 472 | 9.81% | 9.41% | **8.34%** |
| Opening hour of salary windows | 76 | **11.83%** | 11.93% | 13.04% |

Phased notice improved the first six salary-window hours in all four months. The average absolute miss in these hours fell from **371 to 316 requests**. Much of the improvement came after the opening bucket. During hours two through six, WAPE fell from **9.94% to 8.09%** for ATM and from **8.69% to 7.65%** for mobile. The shared phase adjustment made the opening hour less accurate overall, so a follow-up should test limiting the adjustment to hours two through six on fresh observations.

There was **one** observed maintenance event in the evaluation, covering three BNK_01 ATM hours in October. Its average miss fell from **127 to 24 requests**. For the opening hour the actual was **108**, the plain forecast **337**, and the adjusted forecast **158**. The adjustment had one earlier maintenance event for that series. This is a case study and needs more events to validate.

Keep the selected baseline for general use while evaluating the salary-phase adjustment. The results describe forecast errors around the scheduled windows. They do not measure how many requests the events caused.

## Follow-up: salary hours two through six only

The narrower rule applies the existing early-window adjustment in hours two through six of eligible salary windows. The opening hour, hours outside the rule, and maintenance forecasts use plain AR. For each replay month, the adjustment is estimated only from earlier forecasting errors. May and June are additional historical checks and previously contributed to calibration for later months. July through October motivated the choice of phase. Neither period is a fresh independent holdout for the chosen rule.

| Period | Forecast hours | Count | Plain AR WAPE | Narrow rule WAPE |
|---|---|---:|---:|---:|
| May–June | All ATM and mobile hours | 14,582 | 9.44% | **9.36%** |
| May–June | Salary hours two through six | 200 | 13.23% | **10.54%** |
| July–October | All ATM and mobile hours | 29,401 | 8.51% | **8.47%** |
| July–October | Salary hours two through six | 396 | 9.65% | **7.99%** |
| July–October | Opening hour of salary windows | 76 | 11.83% | 11.83% |

WAPE improved on the targeted hours in all six months when pooled across banks. The July–October bank/channel breakdown improved in eight of ten series. Both BNK_02 series were slightly worse. The rule is a candidate for a fresh replay once November counts are available.

## Optional side-by-side forecast

The event replay exports salary adjustments fitted using rolling forecast errors dated before October. The selected forecast command can load these adjustments and write a time-stamped next-hour comparison. For example:

```powershell
.\.venv\Scripts\python.exe scripts/compare_ar_event_notice.py
.\.venv\Scripts\python.exe scripts/selected_forecasters.py predict --bank BNK_03 --issued-at 2026-10-20T10:00:00+01:00 --salary-notice
```

The comparison CSV contains the plain and adjusted counts, their difference, the eligible salary windows known at issuance, and each forecast's alert flag under the same bank/channel threshold. The threshold is the 95th percentile of the pre-October observed hourly count. The standard forecast CSVs continue to carry the original point estimates. The salary comparison is limited to the next-hour ATM and mobile forecasts.

For the October example above, the ATM forecast rises from **18,353 to 19,932 requests**, against **23,262 observed**. The forecasts are above the threshold in both cases. October is a historical replay. November can be forecast at the first available issue time, and its accuracy requires the jury's actual counts.

Run `python scripts/compare_ar_event_notice.py` after preparing the hourly tables. The script writes the [scores](../output/hourly-model/ar-event-notice/scores.csv), [event sample counts](../output/hourly-model/ar-event-notice/event_support.csv), and [hourly predictions](../output/hourly-model/ar-event-notice/hourly_predictions.csv). See the [selected model guide](selected-forecast-models.md) for the current model setup.
