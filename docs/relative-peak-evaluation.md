# Volume peaks relative to a typical hour

An observed peak is a count **at least 25% above the typical volume for that bank, channel, weekday and hour**. Typical volume is the median of up to eight prior weekly observations for that slot, using only completed buckets available at forecast issuance. A scored hour requires at least three such observations, a positive median, an observed target and the same-hour-last-week reference. For the fixed-rule trial, the forecast triggers at the same threshold used to classify the observation.

This October replay uses the saved pre-October models. Each lead is scored on October issue times and target hours that fit inside the month. The 24-hour and seven-day leads here represent **individual target hours**, so these alert scores differ from error metrics on daily or weekly totals. November observed volumes are absent from the pack.

| Lead | Log AR peaks caught | Log AR false alarms per 100 normal hours | Shared LightGBM peaks caught | Shared LightGBM false alarms per 100 normal hours |
|---|---:|---:|---:|---:|
| 1 | 26.06% | 0.78 | 37.57% | 7.73 |
| 24 | 13.23% | 0.69 | 36.43% | 7.97 |
| 168 | 1.45% | 1.57 | 32.61% | 7.29 |

At lead 1, 756 of 15,536 scored hours were relative peaks. Log AR caught 197 and produced 116 false alerts. Shared LightGBM caught 284 and produced 1,143 false alerts. The same-hour-last-week forecast caught 57 and produced 538 false alerts. Log AR's 95.66% overall alert accuracy reflects the many normal hours. An always-quiet rule would have scored 95.13% accuracy while catching zero peaks.

We included a historical all-hours p95 benchmark on the same scored hours. It uses a different definition of an observed peak, so its recall has a different set of positives. The full CSV includes both rules.

## Supplied label windows

Four peak labels overlap October. We evaluated them separately from the full confusion matrix, using a complete channel total across the five banks for national windows. The numbers below count hours that meet the relative definition inside each supplied window.

| Label scope and channel | Relative peak hours | Caught by next-hour log AR | Caught by next-hour shared LightGBM |
|---|---:|---:|---:|
| BNK_02 mobile | 93 | 86 | 38 |
| BNK_03 mobile | 12 | 3 | 0 |
| National ATM | 21 | 5 | 1 |
| National mobile | 1 | 0 | 0 |

The relative definition captures a meaningful type of unusual hour, but the uncalibrated forecasts miss many such hours. Keep it as a candidate observation rule. A further comparison should set alert cutoffs on earlier forecasts, freeze them, then measure recall and false alerts on a later month. The current results do not alter the deployed forecast or alert defaults.

Run `python scripts/evaluate_relative_peaks.py` after saving the [selected models](selected-forecast-models.md). See [confusion counts by bank and lead](../output/hourly-model/relative-peak-evaluation/october_confusion.csv) and [individual label-window results](../output/hourly-model/relative-peak-evaluation/october_label_windows.csv).
