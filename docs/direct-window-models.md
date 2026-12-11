# Direct 24-hour and seven-day forecasts

We trained a separate model for each horizon with both log-volume seasonal autoregression and LightGBM. The target for a forecast issued at 09:00 is the **total authorization count** from 09:00 through the next 24 or 168 hours, per bank and channel. Each direct model returns one number for its window.

## Inputs and validation

- The 24-hour models use previous complete 24-hour totals starting **24, 48, 72, 168, 336 and 672 hours** before issuance. The seven-day models use previous complete weekly totals starting **168, 336, 504 and 672 hours** before issuance.
- **Direct log-volume seasonal AR** learns a typical total by issue weekday and hour, then uses deviations from that profile in the previous windows. It fits one model per bank and channel at each horizon.
- **Direct LightGBM** gets the same historical totals plus hour, weekday, month and channel indicators. It fits one model per bank at each horizon.
- Every input window closes by issuance. Every training outcome closes by the fit cutoff, and any window with a missing constituent hour has an unknown total. We refit before September and October and score on the matched windows used by the earlier hourly-model comparisons. The weekly reference's sample counts, observed volume and errors were checked against those comparisons.

## Results

Lower WAPE and MAE are better. MAE is measured in requests per bank/channel/window.

| Evaluation window | Direct AR MAE / WAPE | Direct LightGBM MAE / WAPE | Summed hourly log AR WAPE | Summed hourly LightGBM WAPE |
|---|---:|---:|---:|---:|
| September, 24 hours | 1,843.10 / 6.68% | 2,374.49 / 8.60% | **5.71%** | 13.77% |
| October, 24 hours | **1,424.29 / 5.91%** | 1,998.33 / 8.30% | 6.31% | 9.91% |
| September, seven days | 20,438.85 / 9.27% | 35,286.79 / 16.01% | **6.93%** | 12.45% |
| October, seven days | 15,972.82 / 8.42% | 16,048.97 / 8.46% | 8.31% | **7.58%** |

For 24 hours, direct AR is a challenger. It improved on the summed hourly log AR in October and lost to it in September. At seven days, the best summed hourly model beat both direct models in both months. Keep the summed hourly models for the forecast chart. A direct model can provide a separate total if further validation supports it. If both appear together, make clear that the total and chart can differ.

## Reproduce

After running the previous comparisons in the [hourly training guide](hourly-training.md), generate the September AR input comparison and October holdout scores, then run:

```powershell
.\.venv\Scripts\python.exe scripts/try_seasonal_ar_inputs.py
.\.venv\Scripts\python.exe scripts/evaluate_october.py
.\.venv\Scripts\python.exe scripts/compare_direct_totals.py
```

The experiment saves October-fitted artifacts with a pre-October data cutoff, detailed scores, and direct totals issued on November 1. The November forecasts use observed history through October 31 as inputs. November actuals are absent from the pack.

[Matched results by bank and channel](../output/hourly-model/direct-totals/window_scores.csv) · [November 1 totals](../output/hourly-model/direct-totals/november_01_direct_forecasts.csv)
