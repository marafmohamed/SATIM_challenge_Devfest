# Selected transaction forecast models

Use **log-volume seasonal autoregression** for the next hour and next 24 hours, and **LightGBM** for the next seven days. The short-range model is fitted separately for each bank and channel. The weekly model is fitted separately for each bank and learns across that bank's channels.

Each forecast estimates authorization requests for one hour, bank and channel. The target sums the observed `tx_count` values across operation types after exact deduplication. An incomplete hourly total stays missing. The forecast issue time is in Africa/Algiers (UTC+01:00), with the previous hourly bucket assumed available when it closes.

## Next hour and next 24 hours

The short-range model uses `log1p(tx_count)`, which compresses high counts and preserves zero. It learns the average log volume for each of the 168 weekday/hour slots from the preceding 365 days. It then fits a linear autoregression on deviations from that profile using all available fitting history and lags of **1, 2, 3, 24, 48, 72 and 168 hours**.

At issuance, the inputs are the target hours' weekday/hour slots and the observed history from the same bank and channel. A missing historical count falls back to its usual weekly level for the forecast calculation. The model predicts one hour at a time, using its own earlier predictions for later hours in the window. The inverse transform, `expm1`, converts predictions back to request counts. The first predicted bucket is the next-hour count. The sum of the first 24 buckets is the 24-hour total.

## Next seven days

The weekly model uses the same shared multi-lead LightGBM setup evaluated in October. It produces 168 hourly predictions from one issue time. It uses a Poisson objective with 120 boosting rounds. The seven-day total is the sum of its 168 predicted counts.

| Input group | Columns or meaning |
|---|---|
| Distance into the forecast | `lead_hour` from 1 to 168. Lead 1 starts at the issue hour. |
| Target calendar and channel | Hour, weekday, month, Friday/Saturday indicator, channel indicators and days since launch. |
| History at forecast issuance | Volume 1, 24 and 168 hours before issuance, plus means and observed-hour counts over the preceding 24 and 168 hours. |
| Weekly reference for the target hour | Volume at that target hour one week earlier. All 168 reference buckets end by issuance. |

Both models use traffic history rather than event records. Event-aware forecasting and uncertainty calibration are separate work. The next-hour and 24-hour views share the same curve. The first 24 hours of the seven-day curve can differ because the weekly model predicts them independently.

## Matched October holdout results

The fitted artifacts use data before **1 October 2026 at 00:00 UTC+01:00**. October used rolling issue times and observations available at each issue. For each horizon, the comparison uses the same complete target and weekly-reference windows. MAE measures requests per forecast window. WAPE divides absolute error by the total observed volume.

| Window | Selected model | Scored examples | MAE | WAPE | Same-hours-last-week WAPE |
|---|---|---:|---:|---:|---:|
| Next hour | Log-volume seasonal AR | 14,326 | 85.28 | **8.59%** | 16.34% |
| Next 24 hours | Log-volume seasonal AR | 13,848 | 1,519.17 | **6.31%** | 12.10% |
| Next seven days | Shared LightGBM | 10,970 | 14,371.13 | **7.58%** | 8.58% |

The weekly choice reflects October's results. In September, three-lag seasonal AR scored **6.58%** weekly WAPE versus **12.45%** for shared LightGBM. October is now part of model selection. Results on November actuals would provide another independent check.

The September-calibrated log AR next-hour alert rule caught **604 of 751** October peaks (**80.4% recall**), with **481 false alerts**. The nominal 90% ranges covered **92.71%** of next-hour observations and **88.98%** of 24-hour totals for log AR, and **61.43%** of seven-day totals for LightGBM. The saved forecast command returns point estimates. These alert and range results describe the separate holdout evaluation.

## Save and run locally

Build the hourly tables first with [the training guide](hourly-training.md). Then run:

```powershell
.\.venv\Scripts\python.exe scripts/selected_forecasters.py train
.\.venv\Scripts\python.exe scripts/selected_forecasters.py predict --bank BNK_03 --issued-at 2026-11-01T00:00:00+01:00
```

The [selected forecaster script](../scripts/selected_forecasters.py) saves five LightGBM model files and the 25 AR profiles and coefficients in `output/hourly-model/selected-models/`. Prediction writes one bank's hourly curves and window totals to CSV in that folder. Use a whole-hour issue time at or after the fit cutoff and provide a continuous history grid through the last completed hour. Individual counts on that grid can be missing. The supplied count history ends on October 31, so November 1 at midnight is the latest supported issue time with this pack.

See the [October scores by bank and channel](../output/hourly-model/october_holdout_scores.csv) and the [forecasting experiment history](forecasting-results.md).

For an optional next-hour comparison with a salary-window adjustment on ATM and
mobile channels, see the [event notice experiment and command](ar-event-notice-results.md#optional-side-by-side-forecast).
