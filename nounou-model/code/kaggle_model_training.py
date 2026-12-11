"""Fit the two SATIM forecasting approaches on the prepared benchmark splits."""

from __future__ import annotations

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

import joblib
import numpy as np
import pandas as pd
import pyarrow.parquet as pq
import sklearn
from sklearn.ensemble import HistGradientBoostingRegressor
from threadpoolctl import threadpool_limits


ANCHOR_LEADS = (1, 24, 168)
CATEGORICAL_COLUMNS = ("bank_id", "channel")
TARGET_COLUMN = "target_tx_count"
BASELINE_COLUMN = "tx_count_target_lag_168h"
IDENTITY_COLUMNS = (
    "split",
    "issued_at",
    "timestamp_hour",
    "lead_hours",
    "bank_id",
    "channel",
    TARGET_COLUMN,
    "usual_tx_count",
)
CORE_FEATURES = (
    "lead_hours",
    *CATEGORICAL_COLUMNS,
    "hour_of_day",
    "day_of_week",
    "day_of_month",
    "month",
    "hour_of_week",
    "days_to_month_end",
    "tx_count_last_completed_hour",
    "usual_tx_count",
    "tx_count_mean_last_24h",
    "observed_hours_last_24h",
    "tx_count_mean_last_168h",
    "observed_hours_last_168h",
    BASELINE_COLUMN,
    "tx_count_target_lag_336h",
    "tx_count_target_lag_504h",
    "tx_count_target_lag_672h",
)
SEED = 42
HGB_SETTINGS = (
    {"max_iter": 80, "max_leaf_nodes": 31},
    {"max_iter": 120, "max_leaf_nodes": 63},
)
LIGHTGBM_SETTINGS = (
    {"n_estimators": 150, "num_leaves": 31},
    {"n_estimators": 220, "num_leaves": 63},
)


def _feature_columns(path: Path) -> list[str]:
    columns = pq.read_schema(path).names
    required = set(IDENTITY_COLUMNS).union(CORE_FEATURES)
    missing = sorted(required.difference(columns))
    if missing:
        raise ValueError(f"Prepared features are missing required columns: {missing}")
    return [*CORE_FEATURES, *(name for name in columns if name.startswith("event_"))]


def _read_split(
    path: Path, split: str, columns: list[str], *, anchors_only: bool = False
) -> pd.DataFrame:
    filters = [("split", "=", split)]
    if anchors_only:
        filters.append(("lead_hours", "in", list(ANCHOR_LEADS)))
    frame = pq.read_table(path, columns=columns, filters=filters).to_pandas(
        split_blocks=True
    )
    missing_leads = sorted(set(ANCHOR_LEADS).difference(frame["lead_hours"].unique()))
    if missing_leads:
        raise ValueError(f"The {split} split has no rows for leads {missing_leads}.")
    target = frame[TARGET_COLUMN].to_numpy()
    if not np.isfinite(target).all() or (target < 0).any():
        raise ValueError(f"The {split} split contains missing or invalid targets.")
    print(f"Loaded {len(frame):,} {split} rows.", flush=True)
    return frame


def _model_features(
    frame: pd.DataFrame, columns: list[str], category_levels: dict[str, list[str]]
) -> pd.DataFrame:
    features = frame.loc[:, columns].copy(deep=False)
    for name, levels in category_levels.items():
        features[name] = pd.Categorical(features[name], categories=levels)
    return features


def _predict(model, features: pd.DataFrame) -> np.ndarray:
    predictions = np.maximum(model.predict(features), 0.0)
    if not np.isfinite(predictions).all():
        raise ValueError(f"{type(model).__name__} produced invalid predictions.")
    return predictions


def _fit_candidates(
    name,
    build_model,
    settings,
    train_x,
    train_y,
    validation_x,
    validation_y,
    fit_options=None,
):
    trials = []
    best_model = None
    best_predictions = None
    best_mae = np.inf
    selected_trial = None
    actual_volume = validation_y.sum(dtype=np.float64)

    for trial_number, setting in enumerate(settings, start=1):
        print(f"Fitting {name}, trial {trial_number}/{len(settings)} {setting}", flush=True)
        started = perf_counter()
        model = build_model(**setting)
        model.fit(train_x, train_y, **(fit_options or {}))
        predictions = _predict(model, validation_x)
        absolute_error = np.abs(validation_y - predictions).sum(dtype=np.float64)
        mae = float(absolute_error / len(validation_y))
        wape = float(absolute_error / actual_volume) if actual_volume else None
        elapsed = round(perf_counter() - started, 2)
        trials.append(
            {
                "trial": trial_number,
                "params": model.get_params(),
                "validation_mae": mae,
                "validation_wape": wape,
                "elapsed_seconds": elapsed,
            }
        )
        wape_text = f"{wape:.2%}" if wape is not None else "undefined"
        print(
            f"  {elapsed:.2f}s, September MAE {mae:.2f}, WAPE {wape_text}",
            flush=True,
        )
        if mae < best_mae:
            best_model = model
            best_predictions = predictions
            best_mae = mae
            selected_trial = trial_number

    print(f"Selected {name} trial {selected_trial}.", flush=True)
    selection = {
        "training_rows": len(train_y),
        "validation_rows": len(validation_y),
        "selected_trial": selected_trial,
        "trials": trials,
    }
    return best_model, best_predictions, selection


def _score_selected_models(features, shared_model, specialists):
    shared_predictions = _predict(shared_model, features)
    specialist_predictions = np.empty(len(features), dtype=np.float64)
    for lead, model in specialists.items():
        rows = features["lead_hours"].to_numpy() == lead
        specialist_predictions[rows] = _predict(model, features.loc[rows])
    return shared_predictions, specialist_predictions


def _without_events(features, event_columns):
    return features.assign(**{name: np.float32(0) for name in event_columns})


def _prediction_frame(frame, fitted_predictions, no_event_predictions):
    predictions = frame.loc[:, list(IDENTITY_COLUMNS)].copy(deep=False)
    predictions["seasonal_naive_prediction"] = frame[BASELINE_COLUMN]
    predictions["shared_hgb_prediction"], predictions["per_horizon_lgbm_prediction"] = (
        fitted_predictions
    )
    predictions["shared_hgb_without_events"], predictions["per_horizon_lgbm_without_events"] = (
        no_event_predictions
    )
    return predictions


def run_benchmark(
    features_path: str | Path, output_dir: str | Path, *, threads: int = 4
) -> dict[str, Path]:
    """Select models on September, then save October forecasts and fitted models.

    Returns paths with the keys ``predictions_path``, ``selection_path``, and
    ``models_path``. WAPE is stored as a fraction in the selection JSON.
    """
    import lightgbm

    if threads < 1:
        raise ValueError("threads must be at least one.")
    started = perf_counter()
    features_path = Path(features_path)
    output_dir = Path(output_dir)
    feature_columns = _feature_columns(features_path)
    event_columns = [name for name in feature_columns if name.startswith("event_")]
    evaluation_columns = list(dict.fromkeys((*IDENTITY_COLUMNS, *feature_columns)))

    train = _read_split(features_path, "train", [*feature_columns, TARGET_COLUMN])
    category_levels = {
        name: sorted(train[name].dropna().unique().tolist())
        for name in CATEGORICAL_COLUMNS
    }
    train_y = train[TARGET_COLUMN].to_numpy()
    train_x = _model_features(train, feature_columns, category_levels)
    del train

    validation = _read_split(
        features_path, "validation", evaluation_columns, anchors_only=True
    )
    validation_x = _model_features(validation, feature_columns, category_levels)
    validation_y = validation[TARGET_COLUMN].to_numpy()
    per_horizon_lgbm = {}
    lgbm_validation_predictions = np.empty(len(validation), dtype=np.float64)
    lgbm_selection = {}

    def build_hgb(**setting):
        return HistGradientBoostingRegressor(
            loss="poisson",
            learning_rate=0.08,
            min_samples_leaf=75,
            max_bins=127,
            l2_regularization=1.0,
            categorical_features="from_dtype",
            early_stopping=False,
            random_state=SEED,
            **setting,
        )

    def build_lgbm(**setting):
        return lightgbm.LGBMRegressor(
            objective="poisson",
            learning_rate=0.08,
            min_child_samples=75,
            max_bin=127,
            reg_lambda=1.0,
            device_type="cpu",
            n_jobs=threads,
            deterministic=True,
            force_col_wise=True,
            use_missing=True,
            zero_as_missing=False,
            verbosity=-1,
            random_state=SEED,
            **setting,
        )

    with threadpool_limits(limits=threads):
        shared_hgb, hgb_validation_predictions, hgb_selection = _fit_candidates(
            "shared HistGradientBoostingRegressor",
            build_hgb,
            HGB_SETTINGS,
            train_x,
            train_y,
            validation_x,
            validation_y,
        )

        for lead in ANCHOR_LEADS:
            train_rows = train_x["lead_hours"].to_numpy() == lead
            validation_rows = validation_x["lead_hours"].to_numpy() == lead
            model, predictions, selection = _fit_candidates(
                f"LightGBM +{lead}h",
                build_lgbm,
                LIGHTGBM_SETTINGS,
                train_x.loc[train_rows],
                train_y[train_rows],
                validation_x.loc[validation_rows],
                validation_y[validation_rows],
                fit_options={"categorical_feature": list(CATEGORICAL_COLUMNS)},
            )
            per_horizon_lgbm[lead] = model
            lgbm_validation_predictions[validation_rows] = predictions
            lgbm_selection[str(lead)] = selection

        del train_x, train_y, validation_y
        no_event_validation = _score_selected_models(
            _without_events(validation_x, event_columns), shared_hgb, per_horizon_lgbm
        )
        del validation_x
        test = _read_split(features_path, "test", evaluation_columns, anchors_only=True)
        test_x = _model_features(test, feature_columns, category_levels)
        fitted_test = _score_selected_models(test_x, shared_hgb, per_horizon_lgbm)
        no_event_test = _score_selected_models(
            _without_events(test_x, event_columns), shared_hgb, per_horizon_lgbm
        )

    predictions = pd.concat(
        [
            _prediction_frame(
                validation,
                (hgb_validation_predictions, lgbm_validation_predictions),
                no_event_validation,
            ),
            _prediction_frame(test, fitted_test, no_event_test),
        ],
        ignore_index=True,
    )
    predictions = predictions.sort_values(
        ["issued_at", "lead_hours", "bank_id", "channel"], ignore_index=True
    )
    selection_report = {
        "feature_columns": feature_columns,
        "anchor_leads": ANCHOR_LEADS,
        "threads": threads,
        "selection_rule": (
            "Lowest September absolute error, pooled across anchor leads for the "
            "shared model and calculated per lead for each specialist. MAE and "
            "WAPE rank settings identically on the same rows when WAPE is defined."
        ),
        "shared_hgb": hgb_selection,
        "per_horizon_lgbm": lgbm_selection,
        "event_ablation": (
            "Re-score the same rows with all event features set to zero. "
            "The difference is model sensitivity to the event inputs."
        ),
        "versions": {
            "scikit-learn": sklearn.__version__,
            "lightgbm": lightgbm.__version__,
            "pandas": pd.__version__,
            "numpy": np.__version__,
        },
        "benchmark_rows": [
            {"split": split, "lead_hours": int(lead), "rows": int(count)}
            for (split, lead), count in predictions.groupby(["split", "lead_hours"]).size().items()
        ],
    }
    models = {
        "shared_hgb": shared_hgb,
        "per_horizon_lgbm": per_horizon_lgbm,
        "feature_columns": feature_columns,
        "category_levels": category_levels,
        "anchor_leads": ANCHOR_LEADS,
    }
    paths = {
        "predictions_path": output_dir / "benchmark_predictions.parquet",
        "selection_path": output_dir / "model_selection.json",
        "models_path": output_dir / "forecast_models.joblib",
    }
    output_dir.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".benchmark-", dir=output_dir) as directory:
        temporary = Path(directory)
        predictions.to_parquet(temporary / paths["predictions_path"].name, index=False)
        (temporary / paths["selection_path"].name).write_text(
            json.dumps(selection_report, indent=2, allow_nan=False) + "\n", encoding="utf-8"
        )
        joblib.dump(models, temporary / paths["models_path"].name, compress=3)
        for path in paths.values():
            (temporary / path.name).replace(path)

    print(
        f"Saved {len(predictions):,} benchmark predictions in {perf_counter() - started:.2f}s.",
        flush=True,
    )
    return paths
