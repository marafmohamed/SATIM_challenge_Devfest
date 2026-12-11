"""Peak-period classifier v2 (LightGBM): expanding monthly walk-forward with pooled
out-of-time thresholds, event-structure features and positive-unlabelled label
completion for training only.

For every cutoff month m (first..last) one LightGBM model is trained on rows whose
target hour is before m (labels censored at m exactly like train_local_peaks.py)
and scores month m at leads 1/24/168.  The cutoff for test month M at each lead is
chosen on the pooled out-of-time predictions of the K months before M, using only
labels that ended before M.  Evaluation always uses the original labels.
"""

from __future__ import annotations

import argparse
import gc
import json
from pathlib import Path
from time import perf_counter

import joblib
import numpy as np
import pandas as pd
import pyarrow.parquet as pq
from lightgbm import LGBMClassifier

from peak_event_structure import (
    STRUCTURE_COLUMNS, AlignedReader, EventCatalog, PatternStats, read_peak_labels,
)
from prepare_forecast_data import BENCHMARK_LEADS, HOUR, TIME_ZONE
from train_local_peaks import (
    EVENT_COUNTS, PARTITIONS, LabelIndex, best_threshold, metrics, model_inputs, read_labels,
)

SEED = 42
BASE_EXCLUDED = {"split", "issued_at", "timestamp_hour", "target_tx_count"}
CALENDAR_DRIFT = ("month", "day_of_month")
TRAIN_START = PARTITIONS["train"][0]
GOLDEN = np.uint64(11400714819323198485)


def month_of(values_ns: np.ndarray) -> np.ndarray:
    times = pd.DatetimeIndex(values_ns, tz="UTC").tz_convert(TIME_ZONE)
    return ((times.year - 2025) * 12 + times.month - 1).to_numpy(dtype=np.int64)


def month_label(index: int) -> str:
    return (pd.Timestamp("2025-01-01") + pd.DateOffset(months=int(index))).strftime("%Y-%m")


def month_ts(index: int) -> pd.Timestamp:
    return pd.Timestamp("2025-01-01", tz=TIME_ZONE) + pd.DateOffset(months=int(index))


def feature_columns_for(args, base_columns: list[str]) -> list[str]:
    columns = [c for c in base_columns if c not in BASE_EXCLUDED]
    if args.feature_set in ("struct", "struct_nomonth"):
        columns += list(STRUCTURE_COLUMNS)
    if args.feature_set in ("struct_nomonth", "base_nomonth"):
        columns = [c for c in columns if c not in CALENDAR_DRIFT]
    return columns


# --------------------------------------------------------------------------- data
def load_data(args, feature_columns, categories, first_eval: int, last_cutoff: int):
    reader = AlignedReader(args.features, args.structure)
    stop_ns = month_ts(last_cutoff + 1).value
    # With --deploy the extra model is trained on targets up to the end of the last month.
    last_cut_ns = month_ts(last_cutoff + (1 if args.deploy else 0)).value
    train_leads = {
        "all": None, "bench": set(BENCHMARK_LEADS), "24": {24},
    }[args.train_leads]

    def select(keys: pd.DataFrame) -> np.ndarray:
        issued = keys["issued_at"].array.asi8
        target = keys["timestamp_hour"].array.asi8
        lead = keys["lead_hours"].to_numpy()
        origin = (issued // HOUR.value).astype(np.uint64)
        sample = (origin * GOLDEN) % np.uint64(args.train_issue_stride) == 0
        train = sample & (issued >= TRAIN_START.value) & (target < last_cut_ns)
        if train_leads is not None:
            train &= np.isin(lead, list(train_leads))
        bench = np.isin(lead, BENCHMARK_LEADS) & (target < stop_ns)
        target_month = month_of(target)
        evaluation = bench & (target_month >= first_eval) & (month_of(issued) == target_month)
        return train | evaluation

    started = perf_counter()
    rows = reader.read(feature_columns, select)
    issued = rows["issued_at"].array.asi8
    target = rows["timestamp_hour"].array.asi8
    origin = (issued // HOUR.value).astype(np.uint64)
    sample = (origin * GOLDEN) % np.uint64(args.train_issue_stride) == 0
    lead = rows["lead_hours"].to_numpy()
    is_train = sample & (issued >= TRAIN_START.value) & (target < last_cut_ns)
    if train_leads is not None:
        is_train &= np.isin(lead, list(train_leads))
    target_month = month_of(target)
    is_eval = np.isin(lead, BENCHMARK_LEADS) & (target_month >= first_eval) & (
        month_of(issued) == target_month)
    inputs = model_inputs(rows, feature_columns, categories)
    keys = rows[["issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel"]].copy()
    keys["event_rule"] = rows[EVENT_COUNTS].gt(0).any(axis=1).to_numpy()
    del rows
    gc.collect()
    print(f"Loaded {len(inputs):,} rows ({is_train.sum():,} train-sample, {is_eval.sum():,} eval) "
          f"in {perf_counter() - started:.0f} s", flush=True)
    return inputs, keys, is_train, is_eval, target_month


# --------------------------------------------------------------------- labels/PU
class Grids:
    """Label lookups for the loaded rows plus fold-specific PU completion."""

    def __init__(self, args, categories, keys, inputs):
        self.labels = LabelIndex(read_labels(args.labels), categories)
        self.catalog = EventCatalog(Path(args.data_dir))
        self.stats = PatternStats(self.catalog, read_peak_labels(args.labels))
        self.categories = categories
        self.pos = (keys["timestamp_hour"].array.asi8 - self.labels.origin) // HOUR.value
        self.bank = inputs["bank_id"].cat.codes.to_numpy()
        self.chan = inputs["channel"].cat.codes.to_numpy()
        self.truth = self.take(self.labels.labels)
        self.args = args
        self._cache = {}

    def take(self, grid):
        return grid[self.bank, self.chan, self.pos]

    def censored(self, boundary: pd.Timestamp) -> np.ndarray:
        return self.take(self.labels.censor_grid(boundary))

    def pu(self, boundary: pd.Timestamp):
        """(pseudo_positive, unknown) row masks from patterns known before ``boundary``."""
        key = boundary.value
        if key in self._cache:
            return self._cache[key]
        lab = self.labels
        shape = (lab.banks, lab.channels, lab.size)
        pseudo = np.zeros(shape, dtype=bool)
        unknown = np.zeros(shape, dtype=bool)
        reliable = self.stats.reliable_patterns(boundary, self.args.pu_min_units, self.args.pu_min_rate)
        bank_codes = {b: i for i, b in enumerate(self.categories["bank_id"])}
        chan_codes = {c: i for i, c in enumerate(self.categories["channel"])}
        details = []
        if reliable:
            ended = self.stats.unit_table(boundary)
            if not ended.empty:
                for row in ended.loc[ended["key"].isin(reliable) & ~ended["labelled_in"]].itertuples():
                    self._mark(pseudo, row.start, row.stop, row.bank_mask, chan_codes[row.channel], bank_codes)
                    details.append(f"{row.event_id}:{row.channel}")
            moment = boundary.value
            for event_id, index in self.catalog.versions_known_at(boundary).items():
                version = self.catalog.versions[index]
                if not (version.start < moment < version.stop):
                    continue
                for ci, channel in enumerate(("TPE", "GAB", "ECOMMERCE", "MOBILE", "GUICHET")):
                    if version.channel_mask & (1 << ci) and self.stats.key_of[index, ci] in reliable:
                        self._mark(unknown, version.start, version.stop, version.bank_mask,
                                   chan_codes[channel], bank_codes)
        result = (self.take(pseudo) & ~self.truth, self.take(unknown) & ~self.truth, details)
        self._cache[key] = result
        return result

    def _mark(self, grid, start_ns, stop_ns, bank_mask, channel_code, bank_codes):
        lab = self.labels
        begin = int(np.floor((start_ns - lab.origin) / HOUR.value))
        end = int(np.ceil((stop_ns - lab.origin) / HOUR.value))
        for bank_id, bit in self.catalog.bank_masks.items():
            if bank_mask & bit:
                grid[bank_codes[bank_id], channel_code, max(begin, 0):min(end, lab.size)] = True


# ------------------------------------------------------------------------- model
def make_model(args):
    return LGBMClassifier(
        objective="binary",
        n_estimators=args.n_estimators,
        learning_rate=args.learning_rate,
        num_leaves=args.num_leaves,
        min_child_samples=args.min_child_samples,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=args.feature_fraction,
        reg_lambda=1.0,
        scale_pos_weight=args.scale_pos_weight,
        max_bin=127,
        random_state=SEED,
        n_jobs=args.threads,
        verbosity=-1,
        force_col_wise=True,
        deterministic=True,
    )


def fold_training_set(args, grids: Grids, is_train, target_ns, cutoff: pd.Timestamp):
    mask = is_train & (target_ns < cutoff.value)
    y = grids.truth.copy()
    drop = grids.censored(cutoff)
    info = {"censored_rows": int((mask & drop).sum())}
    if args.pu_mode != "none":
        pseudo, unknown, details = grids.pu(cutoff)
        drop = drop | unknown
        info["pu_units"] = details
        info["pu_rows"] = int((mask & pseudo & ~drop).sum())
        info["unknown_rows"] = int((mask & unknown).sum())
        if args.pu_mode == "positive":
            y = y | pseudo
        elif args.pu_mode == "drop":
            drop = drop | pseudo
    mask &= ~drop
    return np.flatnonzero(mask), y, info


def threshold_labels(args, grids: Grids, boundary: pd.Timestamp):
    """Labels usable for choosing the cutoff for the period starting at ``boundary``."""
    y = grids.truth.copy()
    drop = grids.censored(boundary)
    if args.threshold_labels == "augmented":
        pseudo, unknown, _ = grids.pu(boundary)
        y = y | pseudo
        drop = drop | unknown
    return y, drop


# ------------------------------------------------------------------- reporting
def metric_rows(frame: pd.DataFrame, truth_col: str, extra: dict, by_bank=True):
    out = []
    for lead, rows in frame.groupby("lead_hours", sort=True):
        groups = [("ALL", rows)] + (list(rows.groupby("bank_id", sort=True, observed=True)) if by_bank else [])
        for bank, group in groups:
            truth = group[truth_col].to_numpy()
            for name, alerts in (
                ("lightgbm", group["lightgbm_peak"].to_numpy()),
                ("eligible_event_rule", group["event_rule"].to_numpy()),
            ):
                out.append({**extra, "lead_hours": int(lead), "bank_id": str(bank), "model": name,
                            "threshold": float(group["lightgbm_threshold"].iloc[0]) if name == "lightgbm" else None,
                            **metrics(truth, alerts)})
    return out


def save_oof(args, oof: pd.DataFrame, grids: Grids, first_cutoff: int, last_cutoff: int):
    """Out-of-time predictions plus, for every month boundary b, bit b of
    ``drop_bits`` (label window still open at b), ``pseudo_bits`` (PU pseudo-positive
    from patterns known at b) and ``unknown_bits`` (reliable event still running at b).
    This lets peak_threshold_study.py replay any threshold rule point-in-time."""
    rows = oof["row"].to_numpy()
    bits = {name: np.zeros(len(oof), dtype=np.int64) for name in ("drop_bits", "pseudo_bits", "unknown_bits")}
    for b in range(first_cutoff + 1, last_cutoff + 2):
        boundary = month_ts(b)
        bit = np.int64(1) << np.int64(b)
        pseudo, unknown, _ = grids.pu(boundary)
        for name, mask in (("drop_bits", grids.censored(boundary)), ("pseudo_bits", pseudo),
                           ("unknown_bits", unknown)):
            bits[name] |= np.where(mask[rows], bit, np.int64(0))
    out = oof.drop(columns=["row"]).assign(**bits)
    out.to_parquet(args.output_dir / f"oof_{args.tag}.parquet", index=False)


def pooled(frame: pd.DataFrame, truth_col="labelled_peak") -> dict:
    out = {}
    for lead, rows in frame.groupby("lead_hours"):
        out[int(lead)] = metrics(rows[truth_col].to_numpy(), rows["lightgbm_peak"].to_numpy())["f1"]
    out["all"] = metrics(frame[truth_col].to_numpy(), frame["lightgbm_peak"].to_numpy())["f1"]
    return out


# --------------------------------------------------------------------------- main
def run(args):
    started = perf_counter()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    base_columns = pq.read_schema(args.features).names
    feature_columns = feature_columns_for(args, base_columns)
    from train_local_peaks import load_schema
    _, categories = load_schema(args.features)

    first_cutoff = month_of(np.array([pd.Timestamp(args.first_cutoff, tz=TIME_ZONE).value]))[0]
    last_cutoff = month_of(np.array([pd.Timestamp(args.last_cutoff, tz=TIME_ZONE).value]))[0]
    report_from = month_of(np.array([pd.Timestamp(args.report_from, tz=TIME_ZONE).value]))[0]
    inputs, keys, is_train, is_eval, target_month = load_data(
        args, feature_columns, categories, first_cutoff, last_cutoff)
    grids = Grids(args, categories, keys, inputs)
    target_ns = keys["timestamp_hour"].array.asi8

    oof = []
    fold_info = {}
    models = {}
    for month in range(first_cutoff, last_cutoff + 1):
        cutoff = month_ts(month)
        idx, y, info = fold_training_set(args, grids, is_train, target_ns, cutoff)
        t0 = perf_counter()
        model = make_model(args)
        model.fit(inputs.iloc[idx], y[idx].astype(np.int8))
        eval_idx = np.flatnonzero(is_eval & (target_month == month))
        scores = model.predict_proba(inputs.iloc[eval_idx])[:, 1]
        frame = keys.iloc[eval_idx].copy()
        frame["month"] = month
        frame["lightgbm_score"] = scores
        frame["labelled_peak"] = grids.truth[eval_idx]
        frame["row"] = eval_idx
        oof.append(frame)
        info.update({"train_rows": int(len(idx)), "train_positive": int(y[idx].sum()),
                     "fit_seconds": round(perf_counter() - t0, 1)})
        fold_info[month_label(month)] = info
        print(f"cutoff {month_label(month)}: {len(idx):,} rows, {int(y[idx].sum()):,} positive, "
              f"PU rows {info.get('pu_rows', 0):,}, fit {info['fit_seconds']} s", flush=True)
        if month == last_cutoff:
            models["final"] = model
        elif month == last_cutoff - 1 and args.final:
            # Model trained through the month before the validation month (e.g. through
            # August): also scores the test month, the official train/validation/test split.
            hold_idx = np.flatnonzero(is_eval & (target_month == last_cutoff))
            hold = keys.iloc[hold_idx].copy()
            hold["month"] = last_cutoff
            hold["lightgbm_score"] = model.predict_proba(inputs.iloc[hold_idx])[:, 1]
            hold["labelled_peak"] = grids.truth[hold_idx]
            hold["row"] = hold_idx
            models["holdout"] = (model, hold)
        else:
            del model
        gc.collect()
    oof = pd.concat(oof, ignore_index=True)
    save_oof(args, oof, grids, first_cutoff, last_cutoff)

    # Thresholds for each month from pooled earlier out-of-time months.
    def rule_thresholds(month: int) -> dict:
        """Thresholds for ``month`` from earlier out-of-time months and labels ended before it."""
        if args.threshold_mode == "fixed":
            return {lead: args.fixed_threshold for lead in BENCHMARK_LEADS}
        boundary = month_ts(month)
        y_thr, drop_thr = threshold_labels(args, grids, boundary)
        lo = month - args.pool_months if args.pool_months > 0 else first_cutoff
        pool = oof.loc[(oof["month"] >= max(lo, first_cutoff)) & (oof["month"] < month)]
        if pool.empty:
            raise ValueError(f"No out-of-time months before {month_label(month)} to set thresholds")
        rows = pool["row"].to_numpy()
        keep = ~drop_thr[rows]
        out = {}
        for lead in BENCHMARK_LEADS:
            sel = keep & (pool["lead_hours"].to_numpy() == lead)
            out[lead] = best_threshold(pool["lightgbm_score"].to_numpy()[sel], y_thr[rows[sel]])
        return out

    thresholds = {}
    evaluated = []
    for month in range(report_from, last_cutoff + 1):
        thresholds[month] = rule_thresholds(month)
        frame = oof.loc[oof["month"] == month].copy()
        frame["lightgbm_threshold"] = frame["lead_hours"].map(thresholds[month]).astype(float)
        frame["lightgbm_peak"] = frame["lightgbm_score"].to_numpy() >= frame["lightgbm_threshold"].to_numpy()
        # Diagnostic only: complete labels with reliable-pattern events that ended
        # before the end of the month.  Never used for the official numbers.
        pseudo, _, _ = grids.pu(month_ts(month + 1))
        frame["label_completed_diag"] = frame["labelled_peak"].to_numpy() | pseudo[frame["row"].to_numpy()]
        evaluated.append(frame)
    evaluated = pd.concat(evaluated, ignore_index=True)

    # Summaries.
    wf_rows, diag_rows = [], []
    for month, frame in evaluated.groupby("month"):
        extra = {"test_month": month_label(month), "train_issue_stride": args.train_issue_stride}
        wf_rows += metric_rows(frame, "labelled_peak", extra)
        diag_rows += metric_rows(frame, "label_completed_diag", {**extra, "labels": "label_completed_diag"}, by_bank=False)
    walk = pd.DataFrame(wf_rows)
    diag = pd.DataFrame(diag_rows)
    dev = evaluated.loc[evaluated["month"] < args.dev_until_month]
    summary = {
        "tag": args.tag,
        "per_month_f1": {
            month_label(m): {int(l): metrics(g["labelled_peak"].to_numpy(), g["lightgbm_peak"].to_numpy())["f1"]
                             for l, g in f.groupby("lead_hours")}
            for m, f in evaluated.groupby("month")
        },
        "pooled_f1_dev": pooled(dev) if len(dev) else None,
        "pooled_f1_all": pooled(evaluated),
        "thresholds": {month_label(m): v for m, v in thresholds.items()},
    }
    print(json.dumps(summary, indent=1), flush=True)
    tag = args.tag
    walk.to_csv(args.output_dir / f"walk_forward_{tag}.csv", index=False)
    diag.to_csv(args.output_dir / f"walk_forward_diag_{tag}.csv", index=False)
    (args.output_dir / f"summary_{tag}.json").write_text(json.dumps(
        {**summary, "fold_info": fold_info, "settings": settings(args, feature_columns)}, indent=1, default=str))

    if args.final:
        write_final(args, evaluated, walk, diag, thresholds, models, feature_columns,
                    categories, fold_info, last_cutoff, started, grids)
    if args.deploy:
        deploy_month = last_cutoff + 1
        cutoff = month_ts(deploy_month)
        idx, y, info = fold_training_set(args, grids, is_train, target_ns, cutoff)
        t0 = perf_counter()
        model = make_model(args)
        model.fit(inputs.iloc[idx], y[idx].astype(np.int8))
        info.update({"train_rows": int(len(idx)), "train_positive": int(y[idx].sum()),
                     "fit_seconds": round(perf_counter() - t0, 1)})
        print(f"deployment model (targets before {month_label(deploy_month)}): {len(idx):,} rows, "
              f"{int(y[idx].sum()):,} positive, fit {info['fit_seconds']} s", flush=True)
        deploy_thr = rule_thresholds(deploy_month)
        bundle = make_bundle(args, model, feature_columns, categories, deploy_thr, deploy_month,
                             "Deployment model for the next month: trained on every target hour "
                             f"before {cutoff.date()} with labels known then.")
        bundle["fold_info"] = info
        joblib.dump(bundle, args.output_dir / "peak_models.joblib", compress=3)
        print("Saved deployment bundle peak_models.joblib, thresholds", deploy_thr, flush=True)
    print(f"Done in {perf_counter() - started:.0f} s", flush=True)


def settings(args, feature_columns):
    out = {k: (str(v) if isinstance(v, Path) else v) for k, v in vars(args).items()}
    out["feature_columns"] = feature_columns
    return out


def threshold_rule_text(args) -> str:
    if args.threshold_mode == "fixed":
        return (f"fixed {args.fixed_threshold} for every lead (chosen by pooled out-of-time F1 over "
                "May-Sep 2026 among pooled/pool-K/per-lead/shared/smoothed/calibrated/capped rules)")
    pool = "all earlier" if args.pool_months == 0 else f"previous {args.pool_months}"
    return f"per-lead F1-optimal threshold on pooled out-of-time predictions of the {pool} months"


def make_bundle(args, model, feature_columns, categories, thresholds_for_month, month, note):
    final_thresholds = {int(k): float(v) for k, v in thresholds_for_month.items()}
    return {
        "selected_model": "lightgbm",
        "models": {"lightgbm": model},
        "feature_columns": feature_columns,
        "structure_columns": [c for c in feature_columns if c in STRUCTURE_COLUMNS],
        "structure_file": str(args.structure),
        "categories": categories,
        "thresholds": {"lightgbm": final_thresholds},
        "fallback_thresholds": {"lightgbm": float(np.median(list(final_thresholds.values())))},
        "threshold_rule": threshold_rule_text(args),
        "training_cutoff": month_ts(month).isoformat(),
        "scores_month": month_label(month),
        "train_issue_stride": args.train_issue_stride,
        "train_leads": args.train_leads,
        "hyperparameters": {k: getattr(args, k) for k in (
            "n_estimators", "learning_rate", "num_leaves", "min_child_samples",
            "feature_fraction", "scale_pos_weight", "pu_mode", "pu_min_units", "pu_min_rate")},
        "time_zone": TIME_ZONE,
        "note": note,
        "label_semantics": "Positive = target hour inside a pic_événement/pic_inexpliqué window "
                           "(same channel, applicable bank). Evaluation uses original labels only.",
    }


def write_final(args, evaluated, walk, diag, thresholds, models, feature_columns, categories,
                fold_info, last_cutoff, started, grids):
    out = args.output_dir
    test_month, val_month = last_cutoff, last_cutoff - 1
    split = np.where(evaluated["month"].eq(test_month), "test",
                     np.where(evaluated["month"].eq(val_month), "validation", "walk_forward"))
    preds = evaluated.drop(columns=["row"]).assign(split=split, test_month=evaluated["month"].map(month_label))
    preds = preds.drop(columns=["month"])
    preds.to_parquet(out / "peak_predictions.parquet", index=False)
    metric_table = []
    for name, month in (("validation", val_month), ("test", test_month)):
        frame = evaluated.loc[evaluated["month"].eq(month)]
        metric_table += metric_rows(frame, "labelled_peak", {"split": name, "labels": "original"})
        metric_table += metric_rows(frame, "label_completed_diag",
                                    {"split": name, "labels": "label_completed_diag"}, by_bank=False)
    # Official split: model trained through the month before validation scores the test month.
    if "holdout" in models:
        hold_model, hold = models["holdout"]
        hold["lightgbm_threshold"] = hold["lead_hours"].map(thresholds[test_month]).astype(float)
        hold["lightgbm_peak"] = hold["lightgbm_score"].to_numpy() >= hold["lightgbm_threshold"].to_numpy()
        pseudo, _, _ = grids.pu(month_ts(test_month + 1))
        hold["label_completed_diag"] = hold["labelled_peak"].to_numpy() | pseudo[hold["row"].to_numpy()]
        name = f"test_model_through_{month_label(val_month - 1)}"
        metric_table += metric_rows(hold, "labelled_peak", {"split": name, "labels": "original"})
        hold.drop(columns=["row", "month"]).assign(split=name, test_month=month_label(test_month)).to_parquet(
            out / "peak_predictions_test_holdout.parquet", index=False)
        joblib.dump(make_bundle(args, hold_model, feature_columns, categories, thresholds[test_month],
                                val_month, f"Evaluation model trained through {month_label(val_month - 1)} "
                                "(official split); scores peak_predictions_test_holdout.parquet."),
                    out / "peak_models_eval_holdout.joblib", compress=3)
    pd.DataFrame(metric_table).to_csv(out / "peak_metrics.csv", index=False)
    walk.to_csv(out / "peak_walk_forward.csv", index=False)
    diag.to_csv(out / "peak_walk_forward_label_completed_diag.csv", index=False)
    eval_name = "peak_models_eval_test.joblib" if args.deploy else "peak_models.joblib"
    joblib.dump(make_bundle(args, models["final"], feature_columns, categories, thresholds[test_month],
                            test_month, f"Walk-forward model that scored {month_label(test_month)} "
                            "(split=test in peak_predictions.parquet); used for the explanation examples."),
                out / eval_name, compress=3)
    final_thresholds = {int(k): float(v) for k, v in thresholds[test_month].items()}
    run_info = {
        "settings": settings(args, feature_columns),
        "fold_info": fold_info,
        "threshold_rule": threshold_rule_text(args),
        "thresholds_by_month": {month_label(m): {int(k): float(v) for k, v in t.items()}
                                for m, t in thresholds.items()},
        "final_thresholds": final_thresholds,
        "runtime_seconds": round(perf_counter() - started, 1),
        "notes": [
            "One LightGBM model per monthly cutoff; month m scored by the model trained on targets before m.",
            "Training labels censored at the cutoff (windows open at the cutoff are dropped).",
            "PU completion (training only): unlabelled event-channel units of patterns with "
            f">= {args.pu_min_units} ended units and label rate >= {args.pu_min_rate}, computed from labels "
            "that ended before the cutoff.",
            "Threshold rule: " + threshold_rule_text(args),
            "label_completed_diag columns are diagnostic only.",
        ],
    }
    (out / "run.json").write_text(json.dumps(run_info, indent=2, default=str))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--features", type=Path, default=Path("forecast_features.parquet"))
    p.add_argument("--structure", type=Path,
                   default=Path("retraining_data/peak_event_structure_features.parquet"))
    p.add_argument("--labels", type=Path, default=Path("peak_labels_train.csv"))
    p.add_argument("--data-dir", type=Path, default=Path("."))
    p.add_argument("--output-dir", type=Path, default=Path("retraining_results/peaks_v2"))
    p.add_argument("--tag", default="run")
    p.add_argument("--threads", type=int, default=4)
    p.add_argument("--train-issue-stride", type=int, default=1)
    p.add_argument("--train-leads", choices=("all", "bench", "24"), default="all")
    p.add_argument("--feature-set", choices=("base", "base_nomonth", "struct", "struct_nomonth"),
                   default="struct_nomonth")
    p.add_argument("--first-cutoff", default="2026-01-01")
    p.add_argument("--last-cutoff", default="2026-09-01")
    p.add_argument("--report-from", default="2026-05-01")
    p.add_argument("--dev-until", default="2026-10-01",
                   help="Months before this date form the development pool.")
    p.add_argument("--pool-months", type=int, default=4, help="0 = all earlier out-of-time months")
    p.add_argument("--threshold-mode", choices=("pooled", "fixed"), default="pooled")
    p.add_argument("--fixed-threshold", type=float, default=0.5)
    p.add_argument("--threshold-labels", choices=("original", "augmented"), default="original")
    p.add_argument("--pu-mode", choices=("none", "drop", "positive"), default="positive")
    p.add_argument("--pu-min-units", type=int, default=4)
    p.add_argument("--pu-min-rate", type=float, default=0.75)
    p.add_argument("--n-estimators", type=int, default=300)
    p.add_argument("--learning-rate", type=float, default=0.05)
    p.add_argument("--num-leaves", type=int, default=31)
    p.add_argument("--min-child-samples", type=int, default=200)
    p.add_argument("--feature-fraction", type=float, default=0.8)
    p.add_argument("--scale-pos-weight", type=float, default=1.0)
    p.add_argument("--final", action="store_true", help="Write the model bundle and final outputs.")
    p.add_argument("--deploy", action="store_true",
                   help="Also refit on every target before the month after --last-cutoff and save it "
                        "as peak_models.joblib (the walk-forward test model becomes peak_models_eval_test.joblib).")
    args = p.parse_args()
    args.dev_until_month = month_of(np.array([pd.Timestamp(args.dev_until, tz=TIME_ZONE).value]))[0]
    if args.final and args.last_cutoff < "2026-10-01":
        p.error("--final expects --last-cutoff 2026-10-01")
    run(args)


if __name__ == "__main__":
    main()
