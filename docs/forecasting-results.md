# Forecasting results and current candidates

Status as of 11 December 2026. Development and model selection used data through September. **October 2026 has now been scored as the internal holdout.** The supplied transaction history ends on 31 October. November observations are reserved for the jury.

The saved horizon-specific models, their inputs and run commands are in the [selected model guide](selected-forecast-models.md).

## Candidates identified before the October holdout

| Scope | First candidate | Why |
|---|---|---|
| Next-hour forecast across the five banks | Seasonal autoregression per bank and channel. The **1h, 24h and 72h** AR lags are the default candidate across horizons, with the original seven-lag AR and event-aware dedicated V3 LightGBM as comparisons. | The three-lag AR gave **9.01%** September WAPE. The original AR gave **9.05%**, and dedicated LightGBM gave **9.88%** on matched hours. |
| BNK_01 | Original V3, with the weekly inputs | Lowest MAE among the matched July-fit V3 lag variants, at **120.06** in September. |
| BNK_02 | V3 with the 72h lag added, keeping weekly inputs | **66.52** September MAE. The tested lag variants were close. |
| BNK_03 | V3 time and event features with the three short lags, fitted on the most recent **365 days** | A year of training history matched all available history on overall WAPE and gave slightly lower error on high-volume hours. |
| BNK_04 | V3 time and event features with the three short lags | **69.12** September MAE, compared with **69.44** for the version with weekly inputs and the 72h lag. |
| BNK_05 | V3 with the 72h lag added, keeping weekly inputs | **34.93** September MAE and **8.22** false alerts per 100 normal hours. V3 with the engineered context column is a secondary candidate for volume accuracy. |
| 24-hour and seven-day window totals | Seasonal autoregression, with the same hours last week as the benchmark | Lowest pooled September WAPE at both lengths. Shared LightGBM still had lower seven-day WAPE for BNK_01 and BNK_05. |
| Next-hour peak alerts | Apply a bank-specific cutoff to the count forecast, calibrated on a separate period | The original V3 with a cutoff calibrated for 90% recall in August achieved **92.34% recall** and **91.31% accuracy** in September. Recalibrate and verify the cutoffs for the selected model versions. |

The bank-specific variants above are provisional LightGBM choices based on validation, with the latest matched September lag experiment as the reference. They have not been evaluated together as a final five-bank configuration. For the BNK_03 LightGBM, **365 days** is the fitting span and **1h, 24h and 72h** are the times from which individual model inputs are drawn.

## Data and training setup

- The synthetic source pack contains seven CSVs. The column audit profiled **74 columns**. See the [column plan](../output/hourly-model/column_plan.md) and [source profile](../output/hourly-model/source_column_profile.csv).
- The transactions file contains **772,826 rows**. Removing **386 exact duplicate copies** leaves **772,440 distinct rows**. Another **2,501 rows** have all four numerical measurements missing, affecting **1,186 bank/channel/hour targets**. No conflicting duplicate keys or prelaunch transaction rows were found.
- The hourly panel has **392,352 active hours** across the bank/channel series, with **391,166 observed targets**. A target sums authorization requests across all expected transaction types. True zeros are preserved. Hours with incomplete totals stay on the timeline and are excluded from fitting and scoring as targets.
- One bank-specific model learns across that bank's channels. The target is the observed hourly `tx_count` total. LightGBM gets one row of numerical inputs per forecast, including calendar inputs, lag values and event counts where applicable. Missing inputs remain distinguishable from zeros. Features assume each completed hourly bucket is available when it closes.
- V3 event inputs use the eligibility and event changes known at forecast time, reconstructed from the audit log. National calendar events can apply across banks. Declared events only enter the owning bank's model. Regional calendar events are deferred because the transaction data does not identify regions.
- The **152 supplied historical labels** include peaks, decreases, incidents and maintenance. **32** have no linked event and **seven** extend beyond the linked event window. These are retrospective annotations. The alert confusion matrices below use a historical volume threshold and do not measure agreement with the supplied labels.

[Hourly training guide](hourly-training.md) · [Preparation manifest](../output/hourly-model/manifest.json) · [Peak exploration report](../output/peak-exploration/report.html)

## Next-hour count forecasts

**MAE** is the average absolute forecast error in authorization requests per bank, channel and hour. **WAPE** is the total absolute error divided by total observed volume. Lower values are better. WAPE helps compare banks with different traffic volumes.

The first comparison fit through August 2026. The subsequent alert study fit through July and used August for alert cutoff calibration. Both compared count forecasts on the same **17,874 September targets** with a weekly reference.

| Method | Inputs | Initial MAE, fit through August | Alert-study MAE, fit through July | Alert-study WAPE |
|---|---|---:|---:|---:|
| Same hour last week | Volume at the corresponding hour seven days earlier | 211.96 | 211.96 | 18.81% |
| V1 | Hour, weekday, month, Friday/Saturday, channel and age since launch | 189.32 | 186.42 | 16.54% |
| V2 | V1 plus 1h, 24h and 168h lags and past-only 24h/168h means and observation counts | 112.31 | 114.30 | 10.14% |
| V3 | V2 plus eligible calendar and declared event counts | **112.26** | **112.62** | **9.99%** |

Recent transaction history gave the largest gain. Event inputs gave a smaller improvement in average volume error. Their value around known events still needs a separate check.

[Initial comparison](../output/hourly-model/september_validation.csv) · [Alert-study volume results by bank](../output/hourly-model/september_peak_experiment_volume.csv)

### What changed when we added 72 hours and removed the weekly inputs

All rows below use the same September targets and the July fitting cutoff. Calendar, channel and event inputs are common to all variants. Alert cutoffs were estimated on August data for roughly 90% recall.

| Volume inputs | Overall MAE | WAPE | Peak recall | False-positive rate |
|---|---:|---:|---:|---:|
| Original V3 | 112.62 | 9.99% | 92.34% | 8.86% |
| V3 plus 72h lag | 112.13 | 9.95% | 92.34% | **8.76%** |
| V3 plus 72h, remove only the 168h lag | 112.04 | 9.94% | 91.96% | 8.94% |
| Remove the 168h lag and 168h summaries, retain 24h summaries | 111.88 | 9.93% | 92.09% | 8.88% |
| **Use only the 1h, 24h and 72h volume lags** | **111.22** | **9.87%** | **92.38%** | 9.13% |

The simplest history covered slightly more peaks and raised more false alerts. BNK_03 benefited most from removing weekly summaries in this validation. BNK_01 and BNK_05 had lower September MAE with weekly inputs.

[72h comparison](../output/hourly-model/september_lag72_comparison.csv) · [Weekly-input comparison by bank](../output/hourly-model/september_weekly_lag_ablation.csv) · [Three-lag table](../output/hourly-model/v3_lag1_24_72_only.parquet)

## Peak alert results

An observed hour is counted as high volume when its count exceeds the historical **95th percentile for that bank and channel**. The count forecast remains the same when we change the alert cutoff. **Recall** is the share of observed peaks caught, **precision** is the share of emitted alerts that were correct, and the **false-positive rate** is the share of normal hours incorrectly flagged. Overall alert accuracy includes both correctly flagged peaks and quiet hours.

On the initial shared-model subset of **13,737 lead-1 forecasts**, the dedicated V2 next-hour model had **1,434 correct alerts**, **479 false alerts**, **429 missed peaks** and **11,395 quiet hours correctly left unflagged**. Its peak recall was **76.97%**, ahead of the shared model (**65.11%**) and the weekly baseline (**68.87%**). The next study used a larger September cohort and a separate August calibration period.

| Alert-study setting | Correct alerts | Missed peaks | False alerts | Accuracy | Recall | Precision | False-positive rate |
|---|---:|---:|---:|---:|---:|---:|---:|
| Weekly baseline | 1,687 | 740 | 1,038 | 90.05% | 69.51% | 61.91% | 6.72% |
| V3, forecast must exceed the observed-volume threshold | 1,864 | 563 | 599 | **93.50%** | 76.80% | **75.68%** | **3.88%** |
| V3, cutoff calibrated to 90% recall in August | 2,241 | 186 | 1,368 | **91.31%** | **92.34%** | 62.09% | 8.86% |
| V3, cutoff calibrated to 95% recall in August | 2,333 | **94** | 2,130 | 87.56% | **96.13%** | 52.27% | 13.79% |

The 90%-recall calibration met both 90% recall and 90% accuracy in each bank in September for original V3. Compared with V2 at that calibration target, it missed **four** more peaks but raised **68** fewer false alerts. The direct peak-classification experiment was also run. Its V3 setting that exceeded 90% September recall raised more false alerts than the calibrated V3 count forecast at the 90% August target. Keep alert claims separate from volume accuracy and from claims about infrastructure capacity.

[Calibrated confusion counts and cutoffs](../output/hourly-model/september_peak_models.csv) · [Initial confusion matrices by lead](../output/hourly-model/dynamic-leads/september_peak_confusion.csv)

## BNK_03 analysis

BNK_03 represented **49.6% of observed volume** and **48.1% of absolute forecast error** in the July-fit September comparison. Its **269.79** raw MAE was highest among the banks, while its **9.69% WAPE** was lowest. ATM and mobile hours accounted for **80%** of its absolute error. On its 411 high-volume September hours, the original V3 forecast was **272 requests low on average**.

| September diagnostic trial | MAE | Interpretation |
|---|---:|---|
| Original V3 | 269.79 | Reference for this diagnostic run |
| Bias adjustments based on August median residuals by channel | 261.17 | Reduced error overall. The false-positive rate rose from 9.56% to 10.63% and ATM MAE rose slightly. |
| Normalize volumes within each channel | 292.26 | This scaling worsened September error. |
| Train a separate ATM model | 269.88 | Overall error was essentially unchanged. |
| Absolute-error training objective | 282.22 | Higher error with the original features. |
| Add 2h/3h lags and a same-hour four-week median | 265.00 | Small improvement with additional history features. |
| Additional history with an absolute-error objective | 264.87 | Similar error to additional history with the Poisson objective. |

The training-window backtest refit before each validation month from **May through September 2026**, scoring **18,172** matched hourly predictions in total. The three short lags use the same time and event inputs in each fold.

| Training span | Short-lag MAE | Short-lag WAPE | WAPE during high-volume hours |
|---|---:|---:|---:|
| 30 days | 363.26 | 13.07% | 15.95% |
| 60 days | 325.96 | 11.73% | 13.35% |
| 90 days | 319.17 | 11.49% | 12.54% |
| 180 days | 315.64 | 11.36% | 12.90% |
| 270 days | 309.02 | 11.12% | 12.67% |
| **365 days** | **298.74** | **10.751%** | **12.07%** |
| All available history | 298.72 | 10.750% | 12.17% |
| Same hour last week | 700.86 | 25.22% | 28.17% |

Using 365 days with the weekly inputs instead gave **306.60 MAE** and **11.03% WAPE**. Traffic levels changed by month and channel. For example, the ATM 95th-percentile hour dropped from **24,056** in May to **16,811** in June, while September average mobile volume was **32% higher year over year**. The results favor keeping a year of training history over a short rolling fit. They do not yet establish a repeatable gain from bias adjustments.

[Channel breakdown](../output/hourly-model/bank03_by_channel.csv) · [Largest misses](../output/hourly-model/bank03_largest_errors.csv) · [Diagnostic comparisons](../output/hourly-model/bank03_experiments.csv) · [Training-window backtest](../output/hourly-model/bank03_window_backtest.csv) · [Variation chart](../output/hourly-model/bank03_training_windows.png)

## BNK_05 context experiment

The engineered context category combines the last completed hour's traffic state relative to the prior week with a known event type. One example is `busier | salary_period`. Calendar and channel inputs were present in every variant, and the experiment used **3,557** paired September forecasts.

| Variant | MAE | Peak recall | False-positive rate |
|---|---:|---:|---:|
| Original V3 | 35.30 | 90.70% | 8.79% |
| V3 plus 72h lag | 34.93 | 90.70% | **8.22%** |
| Context replaces detailed history and event inputs | 48.55 | 87.07% | 11.39% |
| V3 plus context | **34.79** | **90.93%** | 8.89% |

The summary is a candidate extra feature. Replacing the detailed history and event columns with it lost too much information. Its advantage over the 72h version was **0.14 requests/hour**, so use the alert tradeoff to decide which candidate to prioritize.

[BNK_05 comparison](../output/hourly-model/september_bank05_context.csv)

## Shared LightGBM for hourly leads 1–168

The shared experiment used one model per bank for all leads. It includes `lead_hour`, the target hour's calendar and channel information, and historical volumes available at issue time. This base experiment excludes event features. Fitting uses three fixed leads and five rotating leads per issue to cover all 168. September validation uses issue times with the entire 168-hour window still inside September.

| Cumulative forecast window | Comparable windows | Weekly baseline WAPE | Shared LightGBM WAPE |
|---|---:|---:|---:|
| Next hour | 13,737 | 18.21% | **16.85%** |
| Next 24 hours | 13,150 | **12.78%** | 13.77% |
| Next seven days | 9,873 | **7.84%** | 12.45% |

For the **individual target hour** at lead 24, weekly and model WAPE were **17.99%** and **17.94%**. At lead 168, they were **16.17%** and **18.52%**. Individual hours and cumulative totals answer different questions. The shared and dedicated volume experiments also use different September cohorts. The lead-1 confusion comparison above uses matched hours.

[Shared model manifest](../output/hourly-model/dynamic-leads/manifest.json) · [Results by individual lead](../output/hourly-model/dynamic-leads/september_by_lead.csv) · [Results by cumulative window](../output/hourly-model/dynamic-leads/september_by_window.csv)

## Seasonal time-series comparison

Two statistical methods were evaluated on the same September forecast issues, target hours and complete windows as the shared LightGBM. Each fits a separate bank/channel series and starts with a weekly profile learned from the most recent 365 days before September. Calendar and declared event records were omitted from these statistical methods. The dedicated next-hour LightGBM comparison retains its eligible event inputs.

- **Seasonal exponential smoothing** adds a smoothed estimate of recent deviations to the weekly profile. The smoothing rate was selected using August forecasts. [Exponential smoothing](https://otexts.com/fpp3/exponential-smoothing.html)
- **Seasonal autoregression** fits a linear autoregression to the deviations from the weekly profile, using lags of 1, 2, 3, 24, 48, 72 and 168 hours. Within a forecast window, later hours use the model's earlier predictions when the historical observation is unavailable at issuance. [Autoregression](https://www.statsmodels.org/stable/generated/statsmodels.tsa.ar_model.AutoReg.html)

| Forecast window | Comparable examples | Weekly WAPE | Shared LightGBM WAPE | Dedicated LightGBM WAPE | Seasonal smoothing WAPE | Seasonal autoregression WAPE |
|---|---:|---:|---:|---:|---:|---:|
| Next hour | 13,737 | 18.21% | 16.85% | 9.88% | 13.76% | **9.05%** |
| Next 24 hours | 13,150 | 12.78% | 13.77% | — | 6.63% | **5.81%** |
| Next seven days | 9,873 | 7.84% | 12.45% | — | 7.74% | **6.65%** |

Seasonal autoregression improved the matched next-hour MAE from **113.68 to 104.20 requests/hour** and beat dedicated LightGBM for all five banks at that horizon. It also gave the best 24-hour total for all five banks. At the seven-day horizon, the shared LightGBM gave lower WAPE for BNK_01 and BNK_05, while seasonal autoregression led for the other three. These are one-month point-forecast comparisons. The statistical models still need peak-alert and uncertainty evaluation, including performance around known events.

[All time-series results by bank, channel and horizon](../output/hourly-model/september_time_series_comparison.csv) · [Experiment script](../scripts/compare_time_series.py)

### Seasonal autoregression input and data trials

Each trial fits the hourly counts for one bank and channel independently. The model inputs are time and observed volume history. The bank and channel identify the series and launch coverage. Static bank fields such as card counts, branch counts and capacity do not vary within a series. They are kept as metadata for context and for capacity comparisons at the appropriate level.

We compared smaller lag sets, median and shorter weekly profiles, a log volume transform inverted back to counts, clipping extreme training residuals, and a rule learned from clock slots that repeatedly recorded zero activity. Selection used July and August forecasts with equal weight per horizon on relative WAPE versus original AR. September was a follow-up check on matching windows. The three-lag model ranked first on the joint selection metric.

| Candidate | September next-hour WAPE | 24-hour total WAPE | Seven-day total WAPE |
|---|---:|---:|---:|
| Original seven-lag AR | 9.05% | 5.81% | 6.65% |
| **Only the 1h, 24h and 72h lags** | **9.01%** | **5.74%** | **6.58%** |
| Only the 1h, 24h and 168h lags | 9.05% | 5.82% | 6.41% |
| Log-transformed volume | 8.59% | 5.71% | 6.93% |
| Median weekly profile | 9.10% | 5.97% | 6.84% |
| Weekly profile using just the prior 90 days | 9.03% | 6.11% | 7.18% |

The reduced model still includes a typical volume profile for each weekday and hour. It only reduces the lags used to forecast deviations from that profile. On the **1,863** September next-hour observations above the historical bank/channel 95th percentile, its WAPE was **8.94%**, compared with **8.88%** for the original and **8.68%** for the log variant. These are errors on high-volume hours, separate from alert recall. The three-lag model is the all-horizon candidate, and the log variant is worth retaining for the next-hour comparison.

[AR input comparison](../output/hourly-model/seasonal_ar_input_trials.csv) · [Results by month](../output/hourly-model/seasonal_ar_input_trials_by_month.csv)

## October internal holdout

October contains **18,481 observed bank/channel/hour targets** out of 18,600 active hourly rows. The retained models and feature sets were frozen before scoring. Each model was fitted on data through September for this replay. The dedicated LightGBM comparison uses the same three-lag V3 feature set and expanding training history for every bank. The monthly replay uses the same nested-window protocol as the September comparison. It includes October issue times with room for all 168 hours inside the month, with matched observed and weekly-baseline values required for scoring.

| Model | Next-hour WAPE (14,326) | 24-hour total WAPE (13,848) | Seven-day total WAPE (10,970) |
|---|---:|---:|---:|
| Same hours last week | 16.34% | 12.10% | 8.58% |
| Dedicated next-hour LightGBM | 9.82% | — | — |
| Shared LightGBM | 12.80% | 9.91% | **7.58%** |
| Original seasonal AR | 9.12% | 6.46% | 8.16% |
| Three-lag seasonal AR | 9.10% | **6.31%** | 8.09% |
| Log-volume seasonal AR | **8.59%** | **6.31%** | 8.31% |

The log-volume AR gave the lowest next-hour MAE at **85.28 requests/hour**. Both short-lag and log AR were practically tied at 24 hours. Shared LightGBM led the seven-day totals in October, reversing the pooled September ordering. Both months matter when choosing the seven-day model.

The next-hour cutoffs targeted 90% peak recall on September forecasts. In October the three-lag AR gave the highest recall at **82.4%**. It caught **619** of **751** observed peaks, missed **132**, and generated **490** false alerts. Its overall alert accuracy was **95.7%**, which reflects the many correctly identified normal hours. These peaks use the historical bank/channel volume percentile.

The nominal 90% forecast ranges used September errors to estimate their offsets. October coverage for the three-lag AR was **93.35%** at one hour, **91.62%** at 24 hours and **74.65%** at seven days. Shared LightGBM's seven-day range covered **61.43%**. The seven-day intervals need further calibration. Evaluation around the supplied event labels is a separate check.

[October volume results](../output/hourly-model/october_holdout_scores.csv) · [October alerts](../output/hourly-model/october_holdout_alerts.csv) · [Forecast-range coverage](../output/hourly-model/october_holdout_intervals.csv)

## November availability

There are November central calendar events and bank declarations in the pack. Observed transaction rows end on **31 October 2026 at 23:00 UTC+01:00**, so November MAE, WAPE, alert scores and interval coverage cannot be calculated from this pack. The forecast export contains bank/channel/hour predictions issued at **1 November 2026 at 00:00 UTC+01:00** for **1–7 November**, for the three seasonal AR candidates and the weekly reference. It contains forecasts only. Further 168-hour windows would require observations available at their own issue times.

[First-week November forecasts](../output/hourly-model/november_01_to_07_forecasts.csv) · [October replay and November export script](../scripts/evaluate_october.py)

The linked CSVs, Parquet tables and charts are generated local outputs under `output/`. Commands for the core data preparation and initial model comparisons are in the [hourly training guide](hourly-training.md).
