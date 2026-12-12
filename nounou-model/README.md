# nounou-model: LightGBM count model + peak classifier

Two models for the SATIM "Transaction Forecast" challenge, ready for Islam to test.

| Model | What it does | Files |
|---|---|---|
| **Count model v2** | LightGBM (Tweedie). Predicts transactions per hour for every bank x channel, at leads 1 to 168 h. Quantile models give an 80% interval. | `models/volume/` |
| **Peak classifier v2** | LightGBM classifier trained on the official labels. Says whether an hour is a peak (cutoff 0.3). | `models/peaks/` |

## The model the jury tests

| File | What it is |
|---|---|
| `models/volume/lightgbm_volume_v2_deploy.txt` | Count model (996 trees, 106 inputs) |
| `models/volume/lightgbm_volume_v2_deploy_q10.txt`, `_q90.txt` | Lower and upper bound of the 80% range |
| `models/volume/deploy.json` | Settings and the 106 inputs, in order |
| `models/peaks/peak_models.joblib` | Peak classifier (64 inputs, cutoff 0.3) |

Trained on every hour from **Jan 2025 to Oct 31, 2026**. It forecasts **November 2026**, the month kept for the jury.
Don't score it on October: October was part of its training.

## How we know it is accurate (October test)

Before the final training we trained the **same recipe** on data up to Aug 31, 2026 only, and scored it on October 2026, a month it had never seen (official labels):

| Lead | Count error (WAPE) | Peak F1 |
|---|---|---|
| +1 h | 8.83% | .963 |
| +24 h | 9.16% | .962 |
| +7 days | 9.53% | .988 |

Same-hour-last-week baseline: about 16.6% WAPE. Those test models are not in this folder (they are kept in the tag `nounou-model-v1`). Their results are in `results/`, and their settings in `results/volume_test_run.json`.
The comparison with Islam's branch is in `comparison/README.md`.

## The data is NOT in this branch

The challenge pack is not to be redistributed (see `.gitignore`), and the feature tables are built from it.
Islam has the pack, so rebuild the tables from it (about 5 minutes in total). Run from a folder that holds the pack's CSV files:

```bash
pip install pandas pyarrow lightgbm joblib scikit-learn shap
python code/prepare_forecast_data.py --data-dir . --output-dir .    # hourly_transactions.parquet, forecast_features.parquet
python code/prepare_volume_extra_features.py --data-dir .           # retraining_data/volume_extra_features.parquet (the 56 extra inputs)
python code/peak_event_structure.py --data-dir .                    # retraining_data/peak_event_structure_features.parquet
```

macOS: LightGBM needs libomp. If the import fails, set `DYLD_FALLBACK_LIBRARY_PATH` to a folder containing `libomp.dylib`.

## Use the models

```python
import lightgbm as lgb, joblib, json, pandas as pd

cols = json.load(open("models/volume/deploy.json"))["feature_columns"]   # 106 inputs, in order
model = lgb.Booster(model_file="models/volume/lightgbm_volume_v2_deploy.txt")
q10   = lgb.Booster(model_file="models/volume/lightgbm_volume_v2_deploy_q10.txt")
q90   = lgb.Booster(model_file="models/volume/lightgbm_volume_v2_deploy_q90.txt")
# rows = forecast_features.parquet joined with volume_extra_features.parquet (bank_id, channel as categories)
# forecast = model.predict(rows[cols])

bundle = joblib.load("models/peaks/peak_models.joblib")
# keys: models, feature_columns, categories, thresholds ({1: .3, 24: .3, 168: .3}), structure_file
```

- One row = one forecast of one series, issued at `issued_at`, for hour `issued_at + lead_hours - 1`.
- `bank_id`, `channel` and `lead_hours` are inputs of the model.
- Events are replayed from `event_audit_log.csv` as they stood at `issued_at`, so nothing from the future leaks in.
- `code/explain_peaks_v2.py` produces the "what drives this peak" explanation.
- `code/train_volume_v2.py` and `code/train_peaks_v2.py` retrain everything.
