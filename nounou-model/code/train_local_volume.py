"""Compare shared local transaction-count models on the SATIM benchmark."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from time import perf_counter

import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from kaggle_model_training import (
    ANCHOR_LEADS,
    BASELINE_COLUMN,
    CATEGORICAL_COLUMNS,
    IDENTITY_COLUMNS,
    TARGET_COLUMN,
    _feature_columns,
)


MEDIAN_WEEKS = (4, 8, 12)
MEDIAN_COLUMNS = [f"usual_tx_count_{weeks}w" for weeks in MEDIAN_WEEKS]
TARGET_KEYS = ["timestamp_hour", *CATEGORICAL_COLUMNS]
HOUR_NS = 3_600_000_000_000


def _encode_features(
    frame: pd.DataFrame, matrix: np.ndarray, columns: list[str], levels: dict
) -> None:
    for position, column in enumerate(columns):
        if column in levels:
            codes = pd.Categorical(frame[column], categories=levels[column]).codes
            if (codes < 0).any():
                raise ValueError(f"Unknown or missing category in {column}.")
            matrix[:, position] = codes
        else:
            matrix[:, position] = frame[column].to_numpy(dtype=np.float32)


def _origin_sample(issued_at: pd.Series, stride: int) -> np.ndarray:
    # Hash issuing hours rather than sampling clock-hour modulo the stride.
    # Each selected origin keeps every bank, channel and available lead.
    hours = (issued_at.to_numpy(dtype="datetime64[ns]").view(np.int64) // HOUR_NS).astype(
        np.uint64
    )
    scrambled = (hours ^ (hours >> 16)) * np.uint64(0x9E3779B97F4A7C15)
    scrambled ^= scrambled >> 31
    return scrambled % stride == 0


def _training_parts(source: pq.ParquetFile, stride: int) -> list[tuple]:
    split_index = source.schema_arrow.names.index("split")
    parts = []
    for number in range(source.num_row_groups):
        group = source.metadata.row_group(number)
        split = group.column(split_index).statistics
        if split is not None and split.has_min_max and split.min == split.max:
            if split.min != "train":
                continue
            keep = None
            if stride > 1:
                issue = source.read_row_group(number, columns=["issued_at"]).to_pandas()["issued_at"]
                keep = _origin_sample(issue, stride)
        else:
            identity = source.read_row_group(number, columns=["split", "issued_at"]).to_pandas()
            keep = identity["split"].eq("train").to_numpy() & _origin_sample(
                identity["issued_at"], stride
            )
        size = group.num_rows if keep is None else int(keep.sum())
        if size:
            parts.append((number, keep, size))
    return parts


def _load_training(path: Path, columns: list[str], levels: dict, medians: pd.DataFrame, stride: int):
    source = pq.ParquetFile(path)
    parts = _training_parts(source, stride)
    rows = sum(part[2] for part in parts)
    if not rows:
        raise ValueError("No training rows were selected.")
    matrix = np.empty((rows, len(columns)), dtype=np.float32, order="F")
    targets = np.empty(rows, dtype=np.float32)
    train_medians = np.empty((rows, len(MEDIAN_WEEKS)), dtype=np.float32, order="F")
    read_columns = list(dict.fromkeys([*columns, *TARGET_KEYS, TARGET_COLUMN]))
    offset = 0
    for group, keep, size in parts:
        frame = source.read_row_group(group, columns=read_columns, use_threads=False).to_pandas(
            use_threads=False
        )
        if keep is not None:
            frame = frame.loc[keep]
        segment = slice(offset, offset + size)
        _encode_features(frame, matrix[segment], columns, levels)
        targets[segment] = frame[TARGET_COLUMN].to_numpy(dtype=np.float32)
        train_medians[segment] = _find_medians(frame, medians)
        offset += size
    if not np.isfinite(targets).all() or (targets < 0).any():
        raise ValueError("Training targets must be observed, nonnegative counts.")
    return matrix, targets, train_medians


def _find_medians(frame: pd.DataFrame, medians: pd.DataFrame) -> np.ndarray:
    target_keys = pd.MultiIndex.from_frame(frame[TARGET_KEYS])
    positions = medians.index.get_indexer(target_keys)
    if (positions < 0).any():
        raise ValueError("The weekly median table is missing target keys.")
    values = medians.to_numpy(dtype=np.float32, copy=False)[positions]
    if not np.array_equal(values[:, 0], frame["usual_tx_count"].to_numpy(), equal_nan=True):
        raise ValueError("The new four-week history differs from the benchmark feature.")
    return values


def _load_evaluation(path: Path, split: str, columns: list[str], levels: dict, medians: pd.DataFrame):
    fields = list(dict.fromkeys([*IDENTITY_COLUMNS, *columns]))
    frame = pq.read_table(
        path, columns=fields, filters=[("split", "=", split), ("lead_hours", "in", list(ANCHOR_LEADS))]
    ).to_pandas(split_blocks=True)
    if set(frame["lead_hours"]) != set(ANCHOR_LEADS):
        raise ValueError(f"The {split} split is missing a benchmark lead.")
    matrix = np.empty((len(frame), len(columns)), dtype=np.float32, order="F")
    _encode_features(frame, matrix, columns, levels)
    values = _find_medians(frame, medians)
    identity = frame.loc[:, [*IDENTITY_COLUMNS, BASELINE_COLUMN]].rename(
        columns={BASELINE_COLUMN: "seasonal_naive"}
    )
    identity.rename(columns={"usual_tx_count": "usual_tx_count_4w"}, inplace=True)
    if identity.duplicated(["issued_at", *TARGET_KEYS]).any():
        raise ValueError(f"Duplicate evaluation keys in {split}.")
    if not np.isfinite(identity[TARGET_COLUMN]).all() or (identity[TARGET_COLUMN] < 0).any():
        raise ValueError(f"Invalid evaluation targets in {split}.")
    return identity, matrix, values


def _wape(actual: np.ndarray, prediction: np.ndarray) -> float:
    return float(np.abs(actual - prediction).sum(dtype=np.float64) / actual.sum(dtype=np.float64))


def _predictions(model, data, method: str, threads: int) -> np.ndarray:
    if method == "catboost":
        prediction = model.predict(data, prediction_type="Exponent", thread_count=threads)
    else:
        prediction = model.predict(data, num_threads=threads)
    result = np.maximum(np.asarray(prediction, dtype=np.float64), 0.0)
    if not np.isfinite(result).all():
        raise ValueError(f"{method} predicted invalid counts.")
    return result


def _score_group(frame: pd.DataFrame, bank: str, lead: int | str, split: str) -> list[dict]:
    metrics = []
    paired = frame["seasonal_naive"].notna()
    for scope, sample, methods in (
        ("full", frame, ("lightgbm", "catboost")),
        ("matched", frame.loc[paired], ("lightgbm", "catboost", "seasonal_naive")),
    ):
        actual = sample[TARGET_COLUMN].to_numpy(dtype=np.float64)
        volume = float(actual.sum())
        for method in methods:
            error = np.abs(actual - sample[method].to_numpy(dtype=np.float64))
            total_error = float(error.sum())
            metrics.append({
                "split": split,
                "bank_id": bank,
                "lead_hours": lead,
                "coverage": scope,
                "model": method,
                "rows": len(sample),
                "eligible_rows": len(frame),
                "baseline_rows": int(paired.sum()),
                "actual_volume": volume,
                "absolute_error": total_error,
                "mae": float(error.mean()) if len(error) else None,
                "wape": total_error / volume if volume else None,
            })
    return metrics


def _score_forecasts(predictions: pd.DataFrame) -> pd.DataFrame:
    records = []
    for split, rows in predictions.groupby("split"):
        records += _score_group(rows, "all", "all", split)
        for lead, group in rows.groupby("lead_hours"):
            records += _score_group(group, "all", int(lead), split)
        for bank, bank_rows in rows.groupby("bank_id"):
            records += _score_group(bank_rows, bank, "all", split)
            for lead, group in bank_rows.groupby("lead_hours"):
                records += _score_group(group, bank, int(lead), split)
    return pd.DataFrame(records)


def _cat_pool(matrix, columns, levels, *, labels=None, weights=None, threads=4):
    from catboost import FeaturesData, Pool

    categorical_names = list(CATEGORICAL_COLUMNS)
    numeric_count = len(columns) - len(categorical_names)
    categorical = np.empty((len(matrix), len(categorical_names)), dtype=object)
    for offset, name in enumerate(categorical_names):
        dictionary = np.asarray([value.encode("utf-8") for value in levels[name]], dtype=object)
        categorical[:, offset] = dictionary[matrix[:, numeric_count + offset].astype(np.intp)]
    data = FeaturesData(
        num_feature_data=matrix[:, :numeric_count],
        cat_feature_data=categorical,
        num_feature_names=columns[:numeric_count],
        cat_feature_names=categorical_names,
    )
    return Pool(data, label=labels, weight=weights, thread_count=threads)


def run_volume_benchmark(
    data_path: Path,
    median_path: Path,
    output: Path,
    *,
    threads: int,
    iterations: int,
    origin_stride: int,
) -> dict:
    import catboost
    import lightgbm

    output.mkdir(parents=True, exist_ok=True)
    medians = pd.read_parquet(median_path, columns=[*TARGET_KEYS, *MEDIAN_COLUMNS])
    if medians[TARGET_KEYS].isna().any().any() or medians.duplicated(TARGET_KEYS).any():
        raise ValueError("The weekly median table needs unique, complete target keys.")
    levels = {name: sorted(medians[name].unique().tolist()) for name in CATEGORICAL_COLUMNS}
    medians = medians.set_index(TARGET_KEYS)[MEDIAN_COLUMNS]
    columns = [name for name in _feature_columns(data_path) if name not in CATEGORICAL_COLUMNS]
    columns.extend(CATEGORICAL_COLUMNS)
    median_index = columns.index("usual_tx_count")

    started = perf_counter()
    train_x, train_y, train_medians = _load_training(data_path, columns, levels, medians, origin_stride)
    val_result, val_x, val_medians = _load_evaluation(data_path, "validation", columns, levels, medians)
    actual = val_result[TARGET_COLUMN].to_numpy(dtype=np.float64)
    if actual.sum() <= 0:
        raise ValueError("September must contain a positive transaction total for WAPE.")
    weights = np.where(train_y > np.maximum(25.0, 1.35 * train_medians[:, 0]), 3.0, 1.0).astype(
        np.float32
    )
    rows = len(train_y)
    weighted_rows = int(np.count_nonzero(weights == 3))
    print(f"Loaded {rows:,} training rows and {len(actual):,} validation forecasts.", flush=True)

    lightgbm_parameters = {
        "objective": "poisson",
        "num_leaves": 63,
        "learning_rate": 0.07,
        "min_data_in_leaf": 75,
        "max_bin": 127,
        "lambda_l2": 1.0,
        "num_threads": threads,
        "deterministic": True,
        "force_col_wise": True,
        "seed": 42,
        "verbosity": -1,
    }
    trials = []
    selected_score = float("inf")
    best_model = None
    selected_index = 0
    for index, weeks in enumerate(MEDIAN_WEEKS):
        print(f"Fitting LightGBM with the {weeks}-week median.", flush=True)
        trial_start = perf_counter()
        train_x[:, median_index] = train_medians[:, index]
        val_x[:, median_index] = val_medians[:, index]
        training = lightgbm.Dataset(
            train_x,
            label=train_y,
            weight=weights,
            feature_name=columns,
            categorical_feature=list(CATEGORICAL_COLUMNS),
        )
        fitted = lightgbm.train(lightgbm_parameters, training, num_boost_round=iterations)
        prediction = _predictions(fitted, val_x, "lightgbm", threads)
        score = _wape(actual, prediction)
        duration = perf_counter() - trial_start
        print(f"  September WAPE {score:.4%} in {duration:.1f}s.", flush=True)
        trials.append({"median_weeks": weeks, "validation_wape": score, "seconds": duration})
        if score < selected_score:
            best_model = fitted
            selected_score = score
            selected_index = index
            val_result["lightgbm"] = prediction
        del training, fitted

    selected_weeks = MEDIAN_WEEKS[selected_index]
    print(f"Fitting CatBoost with the selected {selected_weeks}-week median.", flush=True)
    challenger_start = perf_counter()
    train_x[:, median_index] = train_medians[:, selected_index]
    val_x[:, median_index] = val_medians[:, selected_index]
    val_result["usual_tx_count"] = val_medians[:, selected_index]
    train_pool = _cat_pool(train_x, columns, levels, labels=train_y, weights=weights, threads=threads)
    del train_x, train_medians, train_y, weights
    catboost_parameters = {
        "loss_function": "Tweedie:variance_power=1.5",
        "iterations": iterations,
        "depth": 8,
        "learning_rate": 0.07,
        "border_count": 127,
        "one_hot_max_size": 16,
        "thread_count": threads,
        "random_seed": 42,
        "allow_writing_files": False,
        "verbose": False,
    }
    challenger = catboost.CatBoostRegressor(**catboost_parameters)
    challenger.fit(train_pool)
    del train_pool
    val_result["catboost"] = _predictions(
        challenger, _cat_pool(val_x, columns, levels, threads=threads), "catboost", threads
    )
    challenger_score = _wape(actual, val_result["catboost"].to_numpy())
    print(f"  September WAPE {challenger_score:.4%} in {perf_counter() - challenger_start:.1f}s.", flush=True)
    del val_x, val_medians

    # Only read October once September determines the median and finalist.
    winner = "catboost" if challenger_score < selected_score else "lightgbm"
    test_result, test_x, test_medians = _load_evaluation(data_path, "test", columns, levels, medians)
    test_x[:, median_index] = test_medians[:, selected_index]
    test_result["usual_tx_count"] = test_medians[:, selected_index]
    test_result["lightgbm"] = _predictions(best_model, test_x, "lightgbm", threads)
    test_result["catboost"] = _predictions(
        challenger, _cat_pool(test_x, columns, levels, threads=threads), "catboost", threads
    )
    forecasts = pd.concat([val_result, test_result], ignore_index=True)
    metrics = _score_forecasts(forecasts)
    info = {
        "runtime": "local CPU",
        "versions": {"lightgbm": lightgbm.__version__, "catboost": catboost.__version__},
        "train_rows": rows,
        "train_origin_stride": origin_stride,
        "weighted_rows": weighted_rows,
        "sample_weights": "3 when observed count > max(25, 1.35 × fixed four-week median), else 1",
        "selection_metric": "pooled September WAPE over all available +1h, +24h and +168h forecasts",
        "wape_units": "fraction",
        "median_trials": trials,
        "median_weeks": selected_weeks,
        "validation_wape": {"lightgbm": selected_score, "catboost": challenger_score},
        "selected_model": winner,
        "feature_columns": columns,
        "categories": levels,
        "lightgbm_parameters": lightgbm_parameters,
        "lightgbm_iterations": iterations,
        "catboost_parameters": catboost_parameters,
        "elapsed_seconds": perf_counter() - started,
    }
    best_model.save_model(str(output / "lightgbm_volume.txt"))
    challenger.save_model(str(output / "catboost_volume.cbm"))
    forecasts.to_parquet(output / "predictions.parquet", index=False)
    metrics.to_csv(output / "metrics.csv", index=False)
    (output / "run.json").write_text(json.dumps(info, indent=2, allow_nan=False) + "\n")
    print(f"Selected {winner} on September. Wrote October scores to {output}.", flush=True)
    return info


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("forecast_features.parquet"))
    parser.add_argument("--medians", type=Path, default=Path("retraining_data/weekly_medians.parquet"))
    parser.add_argument("--output-dir", type=Path, default=Path("retraining_results/volume"))
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--iterations", type=int, default=160)
    parser.add_argument("--origin-stride", type=int, default=1)
    args = parser.parse_args()
    if min(args.threads, args.iterations, args.origin_stride) < 1:
        parser.error("Threads, iterations and origin stride must be positive.")
    run_volume_benchmark(
        args.data,
        args.medians,
        args.output_dir,
        threads=args.threads,
        iterations=args.iterations,
        origin_stride=args.origin_stride,
    )


if __name__ == "__main__":
    main()
