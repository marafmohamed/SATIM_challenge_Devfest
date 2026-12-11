# nounou-model: LightGBM count model + peak classifier

Two models for the SATIM "Transaction Forecast" challenge, ready for Islam to test.

| Model | What it does | Files |
|---|---|---|
| **Count model v2** | LightGBM (Tweedie). Predicts transactions per hour for every bank x channel, at leads 1 to 168 h. Quantile models give an 80% interval. | `models/volume_*` |
| **Peak classifier v2** | LightGBM classifier trained on the official labels. Says whether an hour is a peak (cutoff 0.3). | `models/peaks/` |

## Two sets of models: use the right one

| Folder | Trained on | Use it to |
|---|---|---|
| `models/volume_eval/`, `models/peaks/peak_models_eval_test.joblib` | Jan 2025 to **Aug 2026** (September = early stopping) | **Test on September or October.** These never saw those months. |
| `models/volume_deploy/`, `models/peaks/peak_models.joblib` | Jan 2025 to **Oct 2026** | Forecast **November**. Do not score them on October, because that data was in training. |

## October results (eval models, official labels)

| Lead | Count error (WAPE) | Peak F1 |
|---|---|---|
| +1 h | 8.83% | .963 |
| +24 h | 9.16% | .962 |
| +7 days | 9.53% | .988 |

The comparison with Islam's branch is in `comparison/README.md`. Metrics are in `results/`.

## The data is NOT in this branch

The challenge pack is not to be redistributed (see `.gitignore`), and the feature tables are built from it.
Islam has the pack, so rebuild the tables from it (about 5 minutes in total). Run from a folder that holds the pack's CSV files:

```bash
pip install pandas pyarrow lightgbm joblib scikit-learn shap
python code/prepare_forecast_data.py --data-dir . --output-dir .    # hourly_transactions.parquet, forecast_features.parquet
python code/prepare_volume_extra_features.py --data-dir .           # retraining_data/volume_extra_features.parquet (56 extra inputs, +7 nowcast)
python code/peak_event_structure.py --data-dir .                    # retraining_data/peak_event_structure_features.parquet
```

macOS: LightGBM needs libomp. If the import fails, set `DYLD_FALLBACK_LIBRARY_PATH` to a folder containing `libomp.dylib`.

## Use the models

```python
import lightgbm as lgb, joblib, json, pandas as pd

cols = json.load(open("models/volume_eval/run.json"))["feature_columns"]   # 106 inputs, in order
model = lgb.Booster(model_file="models/volume_eval/lightgbm_volume_v2_seed42.txt")
q10   = lgb.Booster(model_file="models/volume_eval/lightgbm_volume_v2_q10.txt")
q90   = lgb.Booster(model_file="models/volume_eval/lightgbm_volume_v2_q90.txt")
# rows = forecast_features.parquet joined with volume_extra_features.parquet (bank_id, channel as categories)
# forecast = model.predict(rows[cols])

bundle = joblib.load("models/peaks/peak_models_eval_test.joblib")
# keys: models, feature_columns, categories, thresholds ({1: .3, 24: .3, 168: .3}), structure_file
```

- One row = one forecast of one series, issued at `issued_at`, for hour `issued_at + lead_hours - 1`.
- `bank_id`, `channel` and `lead_hours` are inputs of the model.
- Events are replayed from `event_audit_log.csv` as they stood at `issued_at`, so nothing from the future leaks in.
- `code/explain_peaks_v2.py` produces the "what drives this peak" explanation.
- `code/train_volume_v2.py` and `code/train_peaks_v2.py` retrain everything.

## Not done yet

See `CHANTIER_A_FAIRE.md`. The extra training data (spikes, outages, scaled events) is generated but **not used** by these models.
