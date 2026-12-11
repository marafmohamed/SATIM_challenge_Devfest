# Seasonal AR diagnostics

All 25 saved log-volume AR fits were replayed against the same **14,326 matched October 2026 next-hour forecasts** as the holdout. The tables cover five banks and five channels. All fit-level scores reconcile to the original October results. This analysis concerns the short-range AR models. [Selected model setup](selected-forecast-models.md)

## Average transaction count

| Level | Observed rows or hours | Average requests |
|---|---:|---:|
| Source row, one bank/channel/hour/transaction type | 769,939 | 481.81 |
| Model target, one bank/channel/hour across transaction types, entire pack | 391,166 | **948.36** |
| Model target, data before October | 372,685 | 945.37 |
| Model target, all observed October hours | 18,481 | 1,008.62 |
| Model target, October hours matched for next-hour evaluation | 14,326 | 992.64 |

The averages exclude unknown counts and retain genuine zeros. The source-row average uses exact deduplication. An hourly target requires every expected transaction type. The matched October sample follows the original holdout, using issue times where the full seven-day forecast would fit within October and requiring the weekly reference for each scored hour.

## All 25 model fits

Volume columns use all observed hours in the named period. Error columns use the matched October next-hour forecasts. MAE measures an average miss in requests per hour. WAPE measures total absolute miss as a percentage of observed volume.

| Bank | Channel | Whole-pack mean | October mean | October MAE | October WAPE |
|---|---|---:|---:|---:|---:|
| BNK_01 | ECOMMERCE | 634.74 | 710.90 | 63.42 | 9.08% |
| BNK_01 | GAB | 3,062.01 | 3,043.83 | 270.04 | 9.03% |
| BNK_01 | GUICHET | 115.57 | 104.05 | 16.88 | 16.55% |
| BNK_01 | MOBILE | 852.79 | 1,015.60 | 84.01 | 8.42% |
| BNK_01 | TPE | 258.26 | 287.38 | 27.01 | 9.63% |
| BNK_02 | ECOMMERCE | 651.85 | 726.86 | 64.89 | 9.00% |
| BNK_02 | GAB | 783.46 | 806.21 | 67.68 | 8.61% |
| BNK_02 | GUICHET | 19.39 | 16.99 | 2.47 | 14.66% |
| BNK_02 | MOBILE | 840.00 | 1,146.62 | 100.23 | 8.76% |
| BNK_02 | TPE | 263.31 | 292.78 | 26.87 | 9.42% |
| BNK_03 | ECOMMERCE | 1,573.68 | 1,739.73 | 136.40 | 7.99% |
| BNK_03 | GAB | 6,540.21 | 6,459.22 | 504.63 | 7.94% |
| BNK_03 | GUICHET | 37.16 | 34.03 | 4.20 | 12.66% |
| BNK_03 | MOBILE | 3,563.48 | 4,182.03 | 348.80 | 8.43% |
| BNK_03 | TPE | 113.15 | 122.32 | 13.75 | 11.50% |
| BNK_04 | ECOMMERCE | 362.28 | 409.69 | 34.33 | 8.55% |
| BNK_04 | GAB | 1,819.22 | 1,813.81 | 154.38 | 8.71% |
| BNK_04 | GUICHET | 69.79 | 63.70 | 8.00 | 12.97% |
| BNK_04 | MOBILE | 456.88 | 558.71 | 51.44 | 9.30% |
| BNK_04 | TPE | 188.88 | 205.63 | 20.28 | 10.21% |
| BNK_05 | ECOMMERCE | 370.84 | 405.03 | 36.43 | 9.04% |
| BNK_05 | GAB | 418.26 | 422.84 | 37.87 | 9.12% |
| BNK_05 | GUICHET | 11.38 | 10.27 | 1.73 | 17.21% |
| BNK_05 | MOBILE | 322.73 | 411.17 | 35.53 | 8.80% |
| BNK_05 | TPE | 138.45 | 149.35 | 15.31 | 10.38% |

## Where the errors concentrate

The average fitted weight on the previous hour's deviation was **0.49**, compared with **0.21** for the same hour yesterday. These coefficients act on log-volume deviations from expected weekly levels. Across October, sharp rises were underpredicted and sharp falls were overpredicted. Here a sharp move exceeds the series-specific 90th percentile of absolute hour-to-hour change estimated before October. These groups classify the observed outcome retrospectively.

| October next-hour segment | Forecasts | MAE | WAPE | Net bias as a share of observed volume |
|---|---:|---:|---:|---:|
| Sharp rise | 728 | 250.29 | 11.88% | −9.21% |
| Sharp fall | 764 | 111.01 | 10.87% | +8.14% |
| Other movements with observed previous hour | 12,813 | 74.27 | 8.00% | +0.18% |
| Volume above historical bank/channel p95 | 751 | 254.86 | 9.92% | −6.99% |
| All matched hours | 14,326 | 85.28 | 8.59% | −0.42% |

Sharp moves represented **10.4% of matched hours** and **21.8% of total absolute error**. The busiest three series by absolute error were BNK_03 GAB, BNK_03 MOBILE and BNK_01 GAB, responsible for **53.0%** combined. BNK_03 GAB had the largest absolute error and the lowest WAPE of the 25 fits. At the opposite end, BNK_05 GUICHET had the highest WAPE and missed by only **1.73 requests per forecast** on average.

Average volume fell from September to October in **24 of 25 series**. BNK_02 MOBILE was the exception, increasing from about **1,090 to 1,147 requests per hour**. BNK_03 MOBILE fell from about **4,606 to 4,182**, and its ATM channel fell from **7,075 to 6,459**. In the October matched sample, observed volume peaked at **10:00** on average. The largest errors in requests concentrate around the busier parts of the day.

Hours with eligible events known at issuance had **8.84% WAPE** and **−2.18% net bias**, versus **8.41% WAPE** and **+0.84% net bias** in other hours. They also had higher traffic. This is a descriptive split and does not establish that events caused the errors. The current AR does not use the event flags.

## Normalization and augmentation

The fits already use a log transform to compress the range of counts and a separate profile per bank and channel. Centering or scaling the same log series by a fixed amount gives ordinary least squares with an intercept the same information. With equivalent handling of missing values and the zero floor, predictions should convert back to the same units and values. Transformations such as log volume can change fit behavior, and the log version already improved on the original seven-lag count AR in October.

We also tried two count-level adjustments. For each series, both used earlier-model predictions on September, then applied the fitted adjustment to the saved October forecasts. The additive correction used the median residual. The multiplier matched total observed volume in September.

| Trial | October next-hour WAPE | October 24-hour total WAPE |
|---|---:|---:|
| Saved log AR | **8.591%** | 6.307% |
| September additive correction | 8.593% | 6.312% |
| September volume multiplier | 8.599% | 6.304% |

Neither adjustment reliably improved the forecasts. Keep the log setup. The error profile favors testing **signals available before an abrupt change**, such as the time until a known salary payment, campaign or maintenance window. Try that first on GAB and MOBILE, and compare it with the frozen AR on chronological folds. Treat augmentation as a later experiment, since random noise or repeated blocks cannot supply evidence of when a new surge will arrive. No augmentation was tested in this replay. October is now diagnostic data, so any new variant chosen from these results needs a fresh holdout for a final claim.

Run the [diagnostics script](../scripts/analyze_selected_ar.py) after saving the selected models. It writes the [25-fit breakdown and coefficients](../output/hourly-model/ar-diagnostics/fits.csv), [monthly count profiles](../output/hourly-model/ar-diagnostics/monthly_counts.csv), [error segments](../output/hourly-model/ar-diagnostics/error_segments.csv), and [calibration scores](../output/hourly-model/ar-diagnostics/calibration_trials.csv).
