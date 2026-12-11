"""Train one shared LightGBM model for all lead times, with extra weight on peak hours.

Runs as a notebook cell after the setup cell, which defines files, OUTPUT_DIR and threads.
"""

import joblib
import lightgbm
import numpy as np
import pandas as pd

from kaggle_model_training import (
    CATEGORICAL_COLUMNS,
    IDENTITY_COLUMNS,
    TARGET_COLUMN,
    _feature_columns,
    _model_features,
    _read_split,
)

PEAK_WEIGHTS = (1, 3, 8)

path = files["forecast_features.parquet"]
columns = _feature_columns(path)
train = _read_split(path, "train", [*columns, TARGET_COLUMN])
levels = {name: sorted(train[name].dropna().unique().tolist()) for name in CATEGORICAL_COLUMNS}
y = train[TARGET_COLUMN].to_numpy()
peak = y > np.maximum(25.0, 1.35 * train["usual_tx_count"].to_numpy())
x = _model_features(train, columns, levels)
del train
print(f"Peak rows in training: {peak.sum():,} ({peak.mean():.2%})", flush=True)

eval_columns = list(dict.fromkeys((*IDENTITY_COLUMNS, *columns)))
evaluation = pd.concat(
    [_read_split(path, split, eval_columns, anchors_only=True) for split in ("validation", "test")],
    ignore_index=True,
)
evaluation_x = _model_features(evaluation, columns, levels)
output = evaluation.loc[:, list(IDENTITY_COLUMNS)].copy()
september = evaluation["split"].eq("validation").to_numpy()

models = {}
for weight in PEAK_WEIGHTS:
    print(f"Fitting shared LightGBM with peak weight {weight}", flush=True)
    model = lightgbm.LGBMRegressor(
        objective="poisson",
        n_estimators=600,
        num_leaves=127,
        learning_rate=0.05,
        min_child_samples=75,
        max_bin=127,
        reg_lambda=1.0,
        n_jobs=threads,
        deterministic=True,
        force_col_wise=True,
        random_state=42,
        verbosity=-1,
    )
    model.fit(
        x,
        y,
        sample_weight=np.where(peak, float(weight), 1.0),
        categorical_feature=list(CATEGORICAL_COLUMNS),
    )
    prediction = np.maximum(model.predict(evaluation_x), 0.0)
    output[f"peak_weight_{weight}"] = prediction
    models[weight] = model
    error = np.abs(prediction[september] - evaluation[TARGET_COLUMN].to_numpy()[september])
    print(f"  September MAE {np.nanmean(error):.2f}", flush=True)

output.to_parquet(OUTPUT_DIR / "peak_predictions.parquet", index=False)
joblib.dump(
    {"models": models, "feature_columns": columns, "category_levels": levels},
    OUTPUT_DIR / "peak_models.joblib",
    compress=3,
)
print("Peak model run complete", flush=True)
