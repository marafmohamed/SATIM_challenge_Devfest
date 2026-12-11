# Peak thresholds and the next MAE experiment

DevFest Algiers 2026 · SATIM Transaction Forecast · 11 December 2026

The chosen app rule is **strictly above 1.30 times the mean of all earlier
observed hours for that bank and channel**. See the [mean-based October
replay](relative-peak-evaluation.md#historical-mean-plus-30) and the
[app forecast contract](app-forecast-integration.md#alerts). The percentile
tables on this page document the earlier experiments.

The October replay found two different uses for P90. As the definition of a high-volume hour, it gave the next-hour log-volume seasonal AR **78.22% recall and 78.84% precision** with a fixed cutoff. As the forecast cutoff for warning about an actual **P95** peak, it gave **94.06% recall and 41.03% precision**. Both results used the same count forecasts. To lower the count error, the most promising first test is a small correction for predictable rises and falls on the busiest ATM and mobile series.

## Data and current count forecasts

The target is the total `tx_count` across operation types in one bank, channel, and hour, after removing exact duplicate exports. An incomplete hour stays missing. Genuine zeros remain zero. There are five banks and five channels. Models and thresholds respect channel launch dates, bank scope, and Africa/Algiers time (UTC+01:00). The observed count history ends on **31 October 2026 at 23:00**. The pack includes November event metadata and supports a November forecast, with November actuals reserved for the jury. September and October have both informed model selection, so the scores below are historical evidence. [Training tables](hourly-training.md) · [Experiment history](forecasting-results.md)

| Forecast window | Current candidate | Matched October windows | MAE per window | WAPE |
|---|---|---:|---:|---:|
| Next hour | Log-volume seasonal AR | 14,326 | 85.28 | 8.59% |
| Next 24 hours | Sum of the log-volume AR hourly curve | 13,848 | 1,519.17 | 6.31% |
| Next seven days | Sum of the shared multi-lead LightGBM hourly curve | 10,970 | 14,371.13 | 7.58% |

The log AR fits each bank/channel independently on `log1p(tx_count)`, with a weekday/hour profile and residual lags of 1, 2, 3, 24, 48, 72, and 168 hours. Weekly LightGBM fits one model per bank across its channels and uses lead hour, target calendar features, completed history at issuance, and last week's volume for the target hour. It predicts an hourly curve of 168 buckets. The direct 24-hour AR is a challenger at **1,424.29 MAE and 5.91% WAPE** in October. In September its 6.68% WAPE trailed the summed log AR's 5.71%. The summed log AR also beat shared LightGBM on September seven-day totals, **6.93% versus 12.45%**. Both direct weekly models trailed the best hourly sum in each month. [Selected models](selected-forecast-models.md) · [Direct totals](direct-window-models.md)

MAE is the average absolute error in requests. WAPE divides the sum of absolute errors by the sum of observed volume. The **91.41%** previously discussed is `100% − 8.59% WAPE`, a derived volume score. Alert accuracy is the share of hours classified correctly, including normal hours. Recall is the share of real peaks caught. Precision is the share of alerts that correspond to real peaks. Always-quiet accuracy is a useful reference when peaks are rare.

## What counts as a peak

| Rule | How an observed hour qualifies | What it measures |
|---|---|---|
| Historical P95 | Actual count is strictly above the 95th percentile of earlier observed counts for that bank and channel | High volume relative to the series' history |
| Historical P90 | Actual count is strictly above the 90th percentile of earlier observed counts for that bank and channel | A broader group of high-volume hours |
| Relative +25% | Actual count is at least 1.25 times the median for the same bank, channel, weekday, and hour | An unusual rise for that slot, including quiet hours |

The relative rule uses up to eight earlier weekly observations available at issuance and requires at least three and a positive median. The historical percentile is computed before the evaluation period. Its exceedance rate in a later period can differ from 5% or 10%. The SATIM brief allows configurable volume thresholds. Percentile thresholds also have a precedent in hourly electricity-load forecasting. In this project they support **expected volume peak** alerts. Any claim about infrastructure saturation requires a comparison with `capacity_tx_per_hour`. [Electricity demand forecasting study](https://www.mdpi.com/1996-1073/10/10/1547)

`peak_labels_train.csv` supplies event and incident windows. The provided window can include a build-up, a peak, and a decline, and days outside the supplied windows do not have exhaustive hour-level labels. The October relative-rule analysis evaluated the four overlapping labeled windows separately, using complete channel totals for national windows. [Relative rule and label-window results](relative-peak-evaluation.md)

## October P90 and P95 replay

The fixed-cutoff replay used saved models fitted before October 1. Each lead used the same forecasts and the same matched bank/channel target hours across percentile definitions. Eligible rows had observed counts, a positive time-of-week reference, and an observed same-hour-last-week value. Historical P90 and P95 were calculated once per bank/channel using pre-October volumes. A fixed alert fires if the forecast exceeds its chosen cutoff. Lead 24 and lead 168 refer to a **single target hour** at that lead. Count-error results for 24-hour and seven-day totals are in the earlier table.

### Next-hour log-volume AR confusion counts

| Observed definition | Forecast cutoff | Scored hours | True alerts | False alerts | Missed peaks | True quiet hours | Recall | Precision | Accuracy |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| P95 | P95 | 15,536 | 674 | 297 | 369 | 14,196 | 64.62% | 69.41% | 95.71% |
| P90 | P90 | 15,536 | 1,885 | 506 | 525 | 12,620 | 78.22% | 78.84% | 93.36% |
| P95 | P90 | 15,536 | 981 | 1,410 | 62 | 13,083 | 94.06% | 41.03% | 90.53% |
| Relative +25% | Relative +25% | 15,536 | 197 | 116 | 559 | 14,664 | 26.06% | 62.94% | 95.66% |

P90 defines **2,410** October peaks versus **1,043** under P95. Changing the observed definition changes which hours count as peaks, so the P90 and P95 recall figures measure different tasks. Holding the observed rule at P95 and lowering the forecast cutoff to P90 caught **307 additional peaks** and added **1,113 false alerts**. The false-positive rate rose from **2.05% to 9.73%** of normal hours. Always staying quiet would score **93.29%** overall accuracy under P95, **84.49%** under P90, and **95.13%** under the relative rule. [Percentile replay by bank, model, and lead](../output/hourly-model/relative-peak-evaluation/october_p90_comparison.csv) · [Relative replay](relative-peak-evaluation.md)

### Fixed-cutoff comparison across models and leads

Each cell gives **recall / precision**. The observed and forecast cutoffs match within each column. For next-hour relative peaks, shared LightGBM caught 37.57% with 19.90% precision, while the same-hour-last-week baseline caught 7.54% with 9.58% precision. [Full percentile replay](../output/hourly-model/relative-peak-evaluation/october_p90_comparison.csv) · [Full relative replay](../output/hourly-model/relative-peak-evaluation/october_confusion.csv)

| Lead | Model | P95 recall / precision | P90 recall / precision |
|---:|---|---:|---:|
| 1 | Log-volume AR | 64.62% / 69.41% | **78.22% / 78.84%** |
| 1 | Shared multi-lead LightGBM | 52.16% / 59.13% | 74.94% / 67.79% |
| 1 | Same hour last week | 49.86% / 46.43% | 62.78% / 62.65% |
| 24 | Log-volume AR | 53.29% / 65.96% | 72.18% / 74.79% |
| 24 | Shared multi-lead LightGBM | 48.94% / 56.02% | 72.09% / 65.40% |
| 24 | Same hour last week | 49.95% / 46.43% | 62.39% / 62.47% |
| 168 | Log-volume AR | 41.10% / 48.71% | 63.07% / 65.88% |
| 168 | Shared multi-lead LightGBM | 41.36% / 55.69% | 66.61% / 63.79% |
| 168 | Same hour last week | 48.53% / 50.53% | 61.42% / 64.00% |

### September-calibrated next-hour cutoffs

For each percentile, the observed definition was set using history before the month being replayed. A per-bank alert cutoff was selected on September forecasts to catch at least 90% of September peaks, using the forecast divided by the channel's historical threshold as the score. The cutoff was frozen for October. This run used **14,326** October bank/channel targets under the earlier holdout protocol, which requires enough room for a full 168-hour forecast at each issue. There were **1,742 P90 peaks** and **751 P95 peaks** in that cohort. Both P95 runs reproduced their previously saved confusion counts exactly.

| Candidate | P95 caught / recall / precision | P90 caught / recall / precision | P90 false alerts |
|---|---:|---:|---:|
| Log-volume AR | 604 / 80.43% / 55.67% | 1,402 / 80.48% / **74.30%** | 485 |
| Three-lag AR (1h, 24h, 72h) | 619 / **82.42%** / 55.82% | 1,439 / 82.61% / 71.91% | 562 |
| Original seasonal AR | 616 / 82.02% / 54.80% | 1,448 / **83.12%** / 71.86% | 567 |
| Same hour last week | 568 / 75.63% / 29.71% | 1,396 / 80.14% / 51.19% | 1,331 |

The earlier dedicated V3 LightGBM experiment used August-calibrated cutoffs and achieved **92.34% P95 recall** (2,241 of 2,427), **62.09% precision**, and **91.31% overall alert accuracy** on its September cohort. The October calibrated replay above used different models and a different cohort. The **94.06%** October result belongs specifically to using **P90 as a fixed forecast cutoff for P95 peaks**. It is a retrospective operating point to validate on new observations before adopting it. [September alert results](forecasting-results.md#peak-alert-results) · [October percentile scores](../output/hourly-model/relative-peak-evaluation/october_p90_comparison.csv)

## Where to work on MAE

Across the 25 short-range fits, an observed hourly target averaged **948.36 requests** across the pack and **992.64** on the matched October sample. **BNK_03 ATM (GAB), BNK_03 MOBILE, and BNK_01 ATM** accounted for **53.0%** of October absolute error. BNK_03 ATM had **504.63 MAE** and **7.94% WAPE**, the lowest WAPE of the 25 fits. Its traffic scale is a large part of why its errors are big in requests.

Sharp rises and falls together represented **10.4%** of the matched hours and **21.8%** of absolute error. The models underestimated sharp rises by **9.21%** in aggregate and overestimated sharp falls by **8.14%**. These are diagnostic groups based on observations after issuance. September-fitted additive and multiplicative corrections gave essentially the same next-hour WAPE as plain log AR in October. Repeating flat corrections, standardizing the existing log target again, or adding synthetic noise has little evidence behind it as a first step. [AR diagnostics](seasonal-ar-diagnostics.md)

The strongest event result so far came from salary hours two through six. Across July–October, WAPE on those ATM/mobile hours fell from **9.65% to 7.99%**, while pooled ATM/mobile WAPE moved from **8.51% to 8.47%**. Eight of ten series improved on the targeted hours, with both BNK_02 series slightly worse. The broader adjustment increased error at salary-window onset. The maintenance result comes from a single three-hour October event. Treat it as a case study. Event features must use the calendar and declarations as they were known at issuance, including publication, approval, bank visibility, and channel scope. The audit history helps reconstruct that state. [Event notice experiments](ar-event-notice-results.md)

### Recommended next experiment

1. **Freeze the comparator.** Use plain log-volume AR and retain the existing salary-hours-two-through-six rule as a separate benchmark. Start with BNK_03 ATM, BNK_03 MOBILE, and BNK_01 ATM. Report the overall result across all 25 series as well, using plain AR elsewhere.
2. **Test one small correction for predictable ramps.** Fit a regularized correction to earlier out-of-sample log AR residuals. Start with the expected change from the weekday/hour profile and changes or deviations in the last completed buckets. Then add in-scope salary phases as a separate feature group. Use completed observations and known events only, with plain AR as the fallback for missing inputs or sparse event history. Keep actual rises/falls and supplied peak labels for scoring.
3. **Use rolling chronological comparisons.** Fit the baseline and correction using earlier data for each evaluated month. Run both on identical bank/channel/hours. Report MAE, WAPE, signed bias, and change in absolute error overall and for the three series, busy hours, sharp rises/falls, and eligible event hours. Check whether changed forecasts raise false alerts at the same observed P95 and alert cutoff. Look for improvements across several months and report regressions by segment. September and October are retrospective checks now. Freeze a candidate before evaluating newly available actuals.
4. **Tune alerts after measuring the count forecast.** Keep the observed P95 definition fixed when comparing alert cutoffs. Report precision and false alerts per 100 normal hours alongside recall. A high-recall informational alert may tolerate the P90 cutoff. The same alert volume may be unsuitable for an escalated notification.

The proposed correction is an experiment to run. All MAE and alert figures above come from completed replays. The [P90 CSV](../output/hourly-model/relative-peak-evaluation/october_p90_comparison.csv) is a local generated artifact. Its fixed replay used `replay_series` from [the relative peak evaluator](../scripts/evaluate_relative_peaks.py), with P90 computed alongside P95 from the pre-October targets. Its calibrated replay used `predict_ar` from [the October holdout script](../scripts/evaluate_october.py) and the same historical calibration procedure for both percentiles.
