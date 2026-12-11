"""Train and evaluate shared SATIM models against historical peak annotations."""

from __future__ import annotations

import argparse
from collections import defaultdict
import gc
import json
from pathlib import Path
from time import perf_counter

import joblib
import numpy as np
import pandas as pd
import pyarrow.parquet as pq
from catboost import CatBoostClassifier
from lightgbm import LGBMClassifier

from prepare_forecast_data import BENCHMARK_LEADS, HOUR, SPLITS, TIME_ZONE


KEYS = ["issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel"]
EVENT_COUNTS = [
    "event_calendar_confirmed_count",
    "event_calendar_estimated_count",
    "event_declared_count",
]
CATEGORICALS = ("bank_id", "channel")
MODELS = ("lightgbm", "catboost")
PEAK_TYPES = {"pic_événement", "pic_inexpliqué"}
SEED = 42
PARTITIONS = {
    name: (pd.Timestamp(start, tz=TIME_ZONE), pd.Timestamp(stop, tz=TIME_ZONE))
    for name, start, stop in SPLITS
}


def load_schema(path: Path) -> tuple[list[str], dict[str, list[str]]]:
    excluded = {"split", "issued_at", "timestamp_hour", "target_tx_count"}
    feature_columns = [
        name for name in pq.read_schema(path).names if name not in excluded
    ]
    identifiers = pq.read_table(
        path,
        columns=list(CATEGORICALS),
        read_dictionary=list(CATEGORICALS),
        use_threads=False,
        filters=[("split", "=", "train")],
    )
    categories = {}
    for name in CATEGORICALS:
        values = identifiers[name].unique().to_pylist()
        if None in values or not values:
            raise ValueError(f"Expected non-null identifiers for {name}")
        categories[name] = sorted(values)
    return feature_columns, categories


def model_inputs(
    rows: pd.DataFrame,
    feature_columns: list[str],
    categories: dict[str, list[str]],
) -> pd.DataFrame:
    """Restore the exact feature order and dtypes required by either model."""
    columns = {}
    for name in feature_columns:
        if name in categories:
            categorical = pd.Categorical(rows[name], categories=categories[name])
            if (categorical.codes < 0).any():
                raise ValueError(f"Missing or unknown category in {name}")
            columns[name] = categorical
        else:
            columns[name] = rows[name].to_numpy(dtype=np.float32, na_value=np.nan)
    return pd.DataFrame(columns, index=rows.index, copy=False)


def read_labels(path: Path) -> pd.DataFrame:
    labels = pd.read_csv(path, dtype=str, keep_default_na=False)
    labels = labels.loc[labels["label_type"].isin(PEAK_TYPES)].copy()
    for name in ("start_datetime", "end_datetime"):
        labels[name] = pd.to_datetime(labels[name], utc=True).dt.tz_convert(TIME_ZONE)
    if labels.empty or labels["start_datetime"].ge(labels["end_datetime"]).any():
        raise ValueError("Expected nonempty, positive-duration peak labels")
    return labels


class LabelIndex:
    """Union of annotated hours for each bank and channel, with national scope."""

    def __init__(self, labels: pd.DataFrame, categories: dict[str, list[str]]):
        start = PARTITIONS["train"][0]
        stop = PARTITIONS["test"][1]
        self.size = int((stop - start) / HOUR)
        self.origin = start.value
        self.banks = len(categories["bank_id"])
        self.channels = len(categories["channel"])
        indexed = {
            name: {value: code for code, value in enumerate(values)}
            for name, values in categories.items()
        }
        self.windows = []
        self.linked_stops = defaultdict(list)
        for row in labels.itertuples(index=False):
            bank = indexed["bank_id"][row.bank_id] if row.bank_id else None
            channel = indexed["channel"][row.channel]
            begin = int((row.start_datetime.floor("h") - start) / HOUR)
            end = int((row.end_datetime.ceil("h") - start) / HOUR)
            self.windows.append((begin, end, bank, channel, row.linked_event_id))
            if row.linked_event_id:
                self.linked_stops[row.linked_event_id].append((begin, end))
        self.labels = self._grid()

    def _grid(self, censor_from: pd.Timestamp | None = None) -> np.ndarray:
        marked = np.zeros((self.banks, self.channels, self.size), dtype=bool)
        boundary = None if censor_from is None else int(
            (censor_from.value - self.origin) // HOUR.value
        )
        for begin, end, bank, channel, event_id in self.windows:
            if boundary is not None:
                if begin >= boundary:
                    continue
                overlapping = begin < boundary < end
                if event_id:
                    overlapping |= any(stop > boundary for _, stop in self.linked_stops[event_id])
                if not overlapping:
                    continue
            marked[slice(None) if bank is None else bank, channel,
                   max(begin, 0):min(end, self.size)] = True
        return marked

    def censor_grid(self, boundary: pd.Timestamp) -> np.ndarray:
        return self._grid(boundary)

    def take(self, rows: pd.DataFrame, inputs: pd.DataFrame, grid=None) -> np.ndarray:
        positions = (rows["timestamp_hour"].array.asi8 - self.origin) // HOUR.value
        return (self.labels if grid is None else grid)[
            inputs["bank_id"].cat.codes.to_numpy(),
            inputs["channel"].cat.codes.to_numpy(),
            positions,
        ]


def load_rows(
    path: Path,
    columns: list[str],
    start: pd.Timestamp,
    stop: pd.Timestamp,
    leads: tuple[int, ...] | None = None,
) -> pd.DataFrame:
    filters = [
        ("issued_at", ">=", start),
        ("timestamp_hour", "<", stop),
    ]
    if leads:
        filters.append(("lead_hours", "in", leads))
    table = pq.read_table(path, columns=columns, filters=filters, use_threads=False)
    return table.to_pandas(split_blocks=True, self_destruct=True)


def prepare_partition(
    path: Path,
    feature_columns: list[str],
    categories: dict[str, list[str]],
    labels: LabelIndex,
    start: pd.Timestamp,
    stop: pd.Timestamp,
    *,
    leads: tuple[int, ...] | None = None,
    train_stride: int = 1,
    censor_boundary: pd.Timestamp | None = None,
    keep_keys: bool = False,
) -> tuple[pd.DataFrame, np.ndarray, pd.DataFrame | None, int]:
    columns = list(dict.fromkeys([*KEYS, *feature_columns]))
    rows = load_rows(path, columns, start, stop, leads)
    if train_stride > 1:
        # Sample entire issue origins without selecting a fixed time of day. The
        # multiplicative hash rotates the phase through hours of day and week.
        origin = (rows["issued_at"].array.asi8 // HOUR.value).astype(np.uint64)
        mask = (origin * np.uint64(11400714819323198485)) % train_stride == 0
        rows = rows.loc[mask].reset_index(drop=True)
    inputs = model_inputs(rows, feature_columns, categories)
    target = labels.take(rows, inputs)
    dropped = 0
    if censor_boundary is not None:
        censored = labels.take(rows, inputs, labels.censor_grid(censor_boundary))
        dropped = int(censored.sum())
        if dropped:
            inputs = inputs.loc[~censored].reset_index(drop=True)
            target = target[~censored]
            rows = rows.loc[~censored] if keep_keys else rows
    keys = rows[KEYS].reset_index(drop=True) if keep_keys else None
    return inputs, target, keys, dropped


def fit_model(name: str, inputs: pd.DataFrame, target: np.ndarray, iterations: int, threads: int):
    if not target.any() or target.all():
        raise ValueError("Peak training requires both labelled and unmarked hours")
    if name == "lightgbm":
        model = LGBMClassifier(
            objective="binary",
            n_estimators=iterations,
            learning_rate=0.05,
            num_leaves=31,
            min_child_samples=100,
            max_bin=127,
            random_state=SEED,
            n_jobs=threads,
            verbosity=-1,
            force_col_wise=True,
            deterministic=True,
        )
    elif name == "catboost":
        model = CatBoostClassifier(
            loss_function="Logloss",
            iterations=iterations,
            learning_rate=0.05,
            depth=7,
            border_count=63,
            one_hot_max_size=10,
            cat_features=list(CATEGORICALS),
            random_seed=SEED,
            thread_count=threads,
            allow_writing_files=False,
            verbose=False,
        )
    else:
        raise ValueError(f"Unknown model {name}")
    started = perf_counter()
    print(
        f"Fitting {name} on {len(target):,} rows "
        f"({target.sum():,} labelled peak rows, {iterations} trees)",
        flush=True,
    )
    model.fit(inputs, target.astype(np.int8))
    print(f"Finished {name} in {perf_counter() - started:.1f} s", flush=True)
    return model


def best_threshold(scores: np.ndarray, truth: np.ndarray) -> float:
    """Maximize validation F1, preferring fewer false alerts on ties."""
    if not truth.any():
        return float(np.nextafter(1.0, np.inf))
    order = np.argsort(-scores, kind="stable")
    sorted_scores = scores[order]
    true_positives = np.cumsum(truth[order])
    tie_ends = np.r_[np.flatnonzero(np.diff(sorted_scores) != 0), len(scores) - 1]
    f1 = 2 * true_positives[tie_ends] / (truth.sum() + tie_ends + 1)
    return float(sorted_scores[tie_ends[np.argmax(f1)]])


def metrics(truth: np.ndarray, alerts: np.ndarray) -> dict:
    tp = int(np.count_nonzero(truth & alerts))
    positives = int(np.count_nonzero(truth))
    alerted = int(np.count_nonzero(alerts))
    return {
        "rows": len(truth),
        "labelled_peak_rows": positives,
        "alerts": alerted,
        "true_alerts": tp,
        "unmatched_alerts": alerted - tp,
        "missed_labelled_rows": positives - tp,
        "precision": tp / alerted if alerted else 0.0,
        "recall": tp / positives if positives else None,
        "f1": 2 * tp / (alerted + positives) if alerted + positives else None,
    }


def event_rule(inputs: pd.DataFrame) -> np.ndarray:
    return inputs[EVENT_COUNTS].gt(0).any(axis=1).to_numpy()


def evaluate(predictions: pd.DataFrame) -> pd.DataFrame:
    out = []
    for (split, lead), rows in predictions.groupby(["split", "lead_hours"], sort=False):
        for bank, group in [("ALL", rows), *rows.groupby("bank_id", sort=True)]:
            truth = group["labelled_peak"].to_numpy()
            methods = {"eligible_event_rule": group["event_rule"].to_numpy()}
            methods.update({name: group[f"{name}_peak"].to_numpy() for name in MODELS})
            for name, alerts in methods.items():
                out.append({
                    "split": split, "lead_hours": int(lead), "bank_id": bank,
                    "model": name, **metrics(truth, alerts),
                })
    return pd.DataFrame(out)


def run_main(args, feature_columns, categories, labels):
    load_args = (args.features, feature_columns, categories, labels)
    train_start, train_stop = PARTITIONS["train"]
    train_x, train_y, _, censored = prepare_partition(
        *load_args, train_start, train_stop, train_stride=args.train_issue_stride,
        censor_boundary=train_stop,
    )
    validation_x, validation_y, validation_keys, _ = prepare_partition(
        *load_args, *PARTITIONS["validation"], leads=BENCHMARK_LEADS, keep_keys=True,
    )
    test_x, test_y, test_keys, _ = prepare_partition(
        *load_args, *PARTITIONS["test"], leads=BENCHMARK_LEADS, keep_keys=True,
    )
    validation_keys["event_rule"] = event_rule(validation_x)
    test_keys["event_rule"] = event_rule(test_x)
    validation_keys["labelled_peak"] = validation_y
    test_keys["labelled_peak"] = test_y
    models, lead_thresholds, fallback_thresholds = {}, {}, {}
    validation_leads = validation_keys["lead_hours"].to_numpy()
    for name in MODELS:
        model = fit_model(name, train_x, train_y, args.iterations, args.threads)
        scores = model.predict_proba(validation_x)[:, 1]
        lead_thresholds[name] = {
            lead: best_threshold(scores[validation_leads == lead], validation_y[validation_leads == lead])
            for lead in BENCHMARK_LEADS
        }
        fallback_thresholds[name] = best_threshold(scores, validation_y)
        for keys, split_scores in (
            (validation_keys, scores), (test_keys, model.predict_proba(test_x)[:, 1])
        ):
            keys[f"{name}_score"] = split_scores
            keys[f"{name}_threshold"] = keys["lead_hours"].map(lead_thresholds[name]).astype(float)
            keys[f"{name}_peak"] = split_scores >= keys[f"{name}_threshold"].to_numpy()
        models[name] = model

    predictions = pd.concat([
        validation_keys.assign(split="validation"), test_keys.assign(split="test")
    ], ignore_index=True)
    metric_table = evaluate(predictions)
    validation_results = metric_table.loc[
        metric_table["split"].eq("validation") & metric_table["bank_id"].eq("ALL")
    ]
    mean_f1 = {
        name: float(validation_results.loc[validation_results["model"].eq(name), "f1"].mean())
        for name in MODELS
    }
    selected = max(MODELS, key=mean_f1.__getitem__)
    schema = {
        "selected_model": selected,
        "feature_columns": feature_columns,
        "categories": categories,
        "thresholds": lead_thresholds,
        "fallback_thresholds": fallback_thresholds,
        "validation_mean_f1": mean_f1,
        "training_rows": len(train_y),
        "training_peak_rows": int(train_y.sum()),
        "training_rows_censored": censored,
        "train_issue_stride": args.train_issue_stride,
        "iterations": args.iterations,
        "random_seed": SEED,
        "time_zone": TIME_ZONE,
        "split_bounds": {
            name: [date.isoformat() for date in bounds] for name, bounds in PARTITIONS.items()
        },
        "label_semantics": "Positive label windows overlap the target hour in the same channel and applicable bank. Other hours are unmarked in these partial annotations.",
        "selection": "September F1; mean across the three benchmark leads. October is held out.",
    }
    joblib.dump({**schema, "models": models}, args.output_dir / "peak_models.joblib", compress=3)
    predictions.to_parquet(args.output_dir / "peak_predictions.parquet", index=False)
    metric_table.to_csv(args.output_dir / "peak_metrics.csv", index=False)
    (args.output_dir / "peak_selection.json").write_text(
        json.dumps(schema, indent=2, allow_nan=False) + "\n"
    )
    print(f"Validation selection: {selected} ({mean_f1})", flush=True)
    print(metric_table.loc[
        metric_table["split"].eq("test") & metric_table["bank_id"].eq("ALL")
    ].to_string(index=False), flush=True)


def run_walk_forward(args, feature_columns, categories, labels):
    """Repeat a 24-hour model and threshold fit across six historical months."""
    load_args = (args.features, feature_columns, categories, labels)
    train_start = PARTITIONS["train"][0]
    out = []
    for test_start in pd.date_range("2026-05-01", "2026-10-01", freq="MS", tz=TIME_ZONE):
        validation_start = test_start - pd.offsets.MonthBegin(1)
        test_stop = test_start + pd.offsets.MonthBegin(1)
        print(f"24-hour walk-forward test month {test_start:%Y-%m}", flush=True)
        train_x, train_y, _, censored = prepare_partition(
            *load_args, train_start, validation_start, leads=(24,),
            train_stride=args.train_issue_stride, censor_boundary=validation_start,
        )
        val_x, val_y, _, _ = prepare_partition(
            *load_args, validation_start, test_start, leads=(24,), censor_boundary=test_start,
        )
        test_x, test_y, test_keys, _ = prepare_partition(
            *load_args, test_start, test_stop, leads=(24,), keep_keys=True,
        )
        predicted = {"eligible_event_rule": (None, event_rule(test_x))}
        for name in MODELS:
            model = fit_model(name, train_x, train_y, args.walk_forward_iterations, args.threads)
            cutoff = best_threshold(model.predict_proba(val_x)[:, 1], val_y)
            predicted[name] = (cutoff, model.predict_proba(test_x)[:, 1] >= cutoff)
        groups = {"ALL": np.ones(len(test_y), dtype=bool)}
        groups.update({bank: test_keys["bank_id"].eq(bank).to_numpy()
                       for bank in categories["bank_id"]})
        for bank, mask in groups.items():
            for name, (cutoff, alerts) in predicted.items():
                out.append({
                    "test_month": test_start.strftime("%Y-%m"), "bank_id": bank,
                    "lead_hours": 24, "model": name, "threshold": cutoff,
                    "training_rows_censored": censored, **metrics(test_y[mask], alerts[mask]),
                })
        del train_x, train_y, val_x, val_y, test_x, test_y, test_keys
        gc.collect()
        pd.DataFrame(out).to_csv(args.output_dir / "peak_walk_forward_24h.csv", index=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--features", type=Path, default=Path("forecast_features.parquet"))
    parser.add_argument("--labels", type=Path, default=Path("peak_labels_train.csv"))
    parser.add_argument("--output-dir", type=Path, default=Path("retraining_results/peaks"))
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--iterations", type=int, default=160)
    parser.add_argument("--train-issue-stride", type=int, default=1)
    parser.add_argument("--walk-forward", action="store_true")
    parser.add_argument("--walk-forward-only", action="store_true")
    parser.add_argument("--walk-forward-iterations", type=int, default=120)
    args = parser.parse_args()
    if min(args.threads, args.iterations, args.train_issue_stride, args.walk_forward_iterations) < 1:
        parser.error("threads, iterations and stride must be positive")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    feature_columns, categories = load_schema(args.features)
    peak_labels = LabelIndex(read_labels(args.labels), categories)
    if not args.walk_forward_only:
        run_main(args, feature_columns, categories, peak_labels)
        gc.collect()
    if args.walk_forward or args.walk_forward_only:
        run_walk_forward(args, feature_columns, categories, peak_labels)


if __name__ == "__main__":
    main()
