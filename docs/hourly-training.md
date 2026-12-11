# Hourly transaction training tables

At 09:00 in Algiers, predict how many authorization requests a bank and channel will receive during 09:00–10:00. The training target is the sum of all expected operation types in that hour. The forecast assumes the 08:00–09:00 total is available at 09:00. Increase the lag if the operational feed arrives later.

## Reproduce the tables and the first comparison

Run from the repository root with the synthetic pack extracted. In PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r scripts/requirements-hourly.txt
.\.venv\Scripts\python scripts/prepare_hourly.py
.\.venv\Scripts\python scripts/compare_hourly.py
```

Outputs live in `output/hourly-model/` for local central analysis. Open `column_plan.md` for the treatment, observed blank count and number of distinct values of every source column. `source_column_profile.csv` adds numeric and timestamp ranges, blank percentages and most frequent values. `training_column_coverage.csv` shows missing inputs and outcomes by split. `manifest.json` records the predictor list for each version, the checks and bank/channel coverage.

## What the source files contribute

| Source | Treatment |
|---|---|
| Transactions | Keep one copy of each exact export. Retain a target only when every expected operation type has a usable count. Keep true zeros. A blank outcome stays on the hourly grid and is excluded from fitting and scoring. |
| Banks | Match each channel to its launch date. Create rows from launch onward and calculate days since launch. Fleet snapshots lack a measurement date. Reserve capacity for whole-bank comparisons. |
| Calendar | Count national events active during the forecast hour on the indicated channel. Include confirmed and estimated events known at issuance, with a separate estimated count. Regional assignment needs more detailed geographic data. |
| Declared events | Count the owning bank's active events by type. A submitted declaration requires approval. Immediate publication starts at declaration and audit creation. Private declarations are used only in their bank's model after approval. Rejected events are excluded from the time of rejection onward. |
| Audit log | Replay timestamped revisions to reconstruct what was knowable when the forecast was issued. A change during the target hour becomes available at the next hourly issuance. Unrevised fields are assumed to have held their snapshot value since creation. |
| Users | Verify ownership, actor references and decision provenance. Account identities are excluded from the numerical training matrix. |
| Peak labels | Reserve for evaluating model behavior during known unusual windows. A blank bank means national scope. A blank event reference leaves the association unknown. Preserve labels extending beyond the event. |

## Three experiments on the same examples

| File | Model inputs |
|---|---|
| `v1_time.parquet` | Target hour, weekday, month, Friday/Saturday indicator, days since channel launch and five channel indicators. |
| `v2_history.parquet` | V1 plus volume 1, 24 and 168 hours earlier, and mean and count of observed volumes in the preceding 24 and 168 hours. |
| `v3_events.parquet` | V2 plus counts by eligible event category, high-impact counts and an estimated-calendar-event count. Overlapping events add features to one hourly row. |

Each table uses the same keys, outcome and split. Read a Parquet file with `pandas.read_parquet`. Use the manifest's feature list to build the numerical input matrix. Train each bank on its own records. The tables can feed either LightGBM or XGBoost. The comparison script uses LightGBM's Python API. [LightGBM training documentation](https://lightgbm.readthedocs.io/en/stable/Python-Intro.html)

Missing historical inputs stay null for the tree model. A rolling mean uses only available earlier observations and is null if the entire window is missing. The accompanying count tells the model how many hours contributed. Scheduled events use overlap with the half-open target hour. An event scheduled to start at 09:30 can contribute to the 09:00 forecast if its schedule was known by 09:00. An impact of high describes strength and has no fixed percentage or direction.

## Evaluation plan

1. Fit each version on complete targets from January 2025 through August 2026. Forecast each validation hour using only information available when it starts. This is a rolling one-hour experiment.
2. Compare on September 2026. Fit one Poisson LightGBM model per bank per version with the same parameters and 120 boosting rounds. Score every candidate and the same-hour-last-week benchmark on identical hours with observed targets and usable weekly references.
3. Read `september_validation.csv` for mean absolute error (MAE, requests per hour) and weighted absolute percentage error (WAPE, sum of absolute errors divided by total observed volume). The ALL row combines hourly errors across banks. Inspect bank results and labeled peak windows before choosing a version.
4. Reserve October 2026 for a final internal test after feature/model selection and uncertainty calibration. November observations are held by the jury.

## One model per bank for leads 1 through 168

After building the hourly tables, run the basic multi-lead experiment.

```powershell
.\.venv\Scripts\python scripts/compare_hourly_leads.py
```

A row contains the issue hour, bank, channel and one target hour. At 09:00, lead 1 predicts the 09:00–10:00 bucket, lead 24 predicts the bucket starting at 08:00 tomorrow, and lead 168 predicts the bucket starting at 08:00 seven days later. Each lead predicts a single hourly count. Sum the first 24 or 168 predictions from the same issue time for a day or week total.

| What LightGBM receives | Where it comes from |
|---|---|
| `lead_hour` | The requested hourly lead |
| Hour of day, weekday, month, Friday/Saturday indicator, channel indicators and channel age | The target hour's calendar and the bank's launch date |
| Recorded volumes 1, 24 and 168 hours before issuance | That bank and channel's history, with the latest completed hour assumed available |
| Means and counts of available hours in the previous 24 and 168 hours | Windows ending at issuance |
| Volume at the target hour one week earlier | That bank and channel's history. This bucket closes by issuance for every lead up to 168. |

Bank ID selects the model. The issue timestamp defines which history may be used. The observed target count is used during fitting and evaluation. This basic experiment uses time and observed volumes. Adding event features later requires reconstructing what was known at issuance for each target hour.

Training uses the first, 24th and 168th leads plus one rotating lead from each of five intervening ranges. This keeps the training table manageable while exposing the model to every lead. All training targets are dated before September. Validation scores all 168 leads for every issue with a complete forecast window inside September, so some late September issue times are reserved from this comparison. Weekly and model scores use the same observed targets with an available weekly reference. Window totals require all hours to be available for both sides.

The per-bank input tables and saved models are in `output/hourly-model/dynamic-leads/`. The feature list is in `manifest.json`. `september_by_lead.csv` compares individual target hours, and `september_by_window.csv` compares cumulative volumes. This experiment measures point forecast error. Uncertainty calibration and peak alert evaluation remain part of the challenge evaluation.

## Reproduce the seasonal model comparisons

After preparing the hourly tables and running the multi-lead comparison above,
use the same virtual environment to run these scripts in order:

```powershell
.\.venv\Scripts\python scripts/try_lag72.py --without-weekly
.\.venv\Scripts\python scripts/compare_time_series.py
.\.venv\Scripts\python scripts/try_seasonal_ar_inputs.py
.\.venv\Scripts\python scripts/evaluate_october.py
```

All generated files go to `output/hourly-model/`. The other trial scripts
in `scripts/` cover peak calibration, bank-specific diagnostics and the
BNK_03 training-window comparison. The latter uses Matplotlib for its chart.
