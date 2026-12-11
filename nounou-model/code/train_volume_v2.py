"""LightGBM v2 for hourly SATIM transaction counts (+1h, +24h, +168h).

Stages
------
explore : greedy ablation on sampled issue origins (``--origin-stride``),
          every choice judged by pooled September WAPE (anchor leads).
final   : refit the chosen configuration on all training origins with early
          stopping on September, add 10%/90% quantile models conformalised on
          September, then read October once and write all outputs.

Inputs: ``forecast_features.parquet`` (v1 features) and
``retraining_data/volume_extra_features.parquet`` (row-aligned extra
point-in-time features from ``prepare_volume_extra_features.py``).
"""

from __future__ import annotations

import argparse
import gc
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
    TARGET_COLUMN,
    _feature_columns,
)
from train_local_volume import _origin_sample


ROOT = Path(__file__).resolve().parent
DATA = ROOT / "forecast_features.parquet"
EXTRA = ROOT / "retraining_data" / "volume_extra_features.parquet"
OUTPUT = ROOT / "retraining_results" / "volume_v2"
IDENTITY = ["split", "issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel"]
TARGET_KEYS = ["issued_at", "timestamp_hour", "bank_id", "channel"]
LEVELS = {
    "bank_id": ["BNK_01", "BNK_02", "BNK_03", "BNK_04", "BNK_05"],
    "channel": ["ECOMMERCE", "GAB", "GUICHET", "MOBILE", "TPE"],
}

BASE_NUMERIC = [c for c in _feature_columns(DATA) if c not in CATEGORICAL_COLUMNS]
EXTRA_ALL = [
    c for c in pq.read_schema(EXTRA).names if c not in TARGET_KEYS
] if EXTRA.exists() else []
GROUPS = {
    "median_stats": [c for c in EXTRA_ALL if c.startswith("same_hour_") and "day" not in c],
    "recent_days": ["same_hour_latest_day", "same_hour_mean_last3_days"],
    "last_year": [c for c in EXTRA_ALL if "last_year" in c],
    "trend": [
        c for c in EXTRA_ALL
        if c.startswith(("last_hour_", "last_3h_", "ratio_", "median_"))
    ],
    "event_structure": [
        c for c in EXTRA_ALL
        if c.startswith(("event_", "payday_", "holiday_")) and "_impact_at_" not in c
    ],
    "event_at_lags": [c for c in EXTRA_ALL if "_impact_at_" in c and "last_year" not in c],
    "channel_age": ["channel_age_days"],
}
ALL_NUMERIC = [*BASE_NUMERIC, *EXTRA_ALL]
COLUMNS = [*ALL_NUMERIC, *CATEGORICAL_COLUMNS]
COL = {name: i for i, name in enumerate(COLUMNS)}


# ----------------------------------------------------------------------------
# Data
# ----------------------------------------------------------------------------

def _encode(frame: pd.DataFrame, columns: list[str]) -> np.ndarray:
    matrix = np.empty((len(frame), len(columns)), dtype=np.float32, order="F")
    for i, name in enumerate(columns):
        if name in LEVELS:
            codes = pd.Categorical(frame[name], categories=LEVELS[name]).codes
            if (codes < 0).any():
                raise ValueError(f"Unknown category in {name}.")
            matrix[:, i] = codes
        else:
            matrix[:, i] = frame[name].to_numpy(dtype=np.float32)
    return matrix


def load(splits: tuple[str, ...], stride: int, anchors_only: bool, columns: list[str],
         eval_all_leads: bool = False):
    """Read rows of the given splits from both aligned files.

    Train rows keep every lead (optionally hashed issue-origin sampling);
    validation/test keep only the benchmark leads.
    """
    base_cols = [c for c in columns if c in BASE_NUMERIC or c in CATEGORICAL_COLUMNS]
    extra_cols = [c for c in columns if c in EXTRA_ALL]
    read_base = list(dict.fromkeys([*IDENTITY, TARGET_COLUMN, BASELINE_COLUMN, "usual_tx_count", *base_cols]))
    read_extra = list(dict.fromkeys([*TARGET_KEYS, "same_hour_median_12w", *extra_cols]))
    parts, frames = [], []
    sources = [(DATA, EXTRA)]
    if "train" in splits:  # augmented copies are training rows only (targets before September)
        sources += [(d / "features.parquet", d / "volume_extra.parquet") for d in AUGMENT_DIRS]
    for number, (base_path, extra_path) in enumerate(sources):
        _load_pairs(pq.ParquetFile(base_path), pq.ParquetFile(extra_path), splits, stride, anchors_only,
                    columns, eval_all_leads, read_base, read_extra, parts, frames, augmented=number > 0)
    matrix = np.asfortranarray(np.concatenate(parts)) if len(parts) > 1 else parts[0]
    del parts
    info = pd.concat(frames, ignore_index=True)
    y = info[TARGET_COLUMN].to_numpy(dtype=np.float64)
    if not np.isfinite(y).all() or (y < 0).any():
        raise ValueError("Targets must be observed nonnegative counts.")
    return matrix, info


AUGMENT_DIRS: list[Path] = []
AUGMENT_KEEP_ALL = False  # keep every augmented row instead of 1/stride of the issue origins


def _load_pairs(base, extra, splits, stride, anchors_only, columns, eval_all_leads, read_base, read_extra,
                parts, frames, augmented=False):
    for g in range(base.num_row_groups):
        stats = base.metadata.row_group(g).column(base.schema_arrow.names.index("split")).statistics
        if stats is not None and stats.has_min_max and stats.min == stats.max and stats.min not in splits:
            continue
        left = base.read_row_group(g, columns=read_base, use_threads=False).to_pandas()
        keep = left["split"].isin(splits).to_numpy()
        is_train = left["split"].eq("train").to_numpy()
        anchor = left["lead_hours"].isin(ANCHOR_LEADS).to_numpy()
        if stride > 1:
            keep &= ~is_train | _origin_sample(left["issued_at"], stride) | (augmented and AUGMENT_KEEP_ALL)
        if eval_all_leads:  # deploy: September/October rows are training rows too
            keep &= anchor | (not anchors_only)
        else:
            keep &= (is_train & (anchor | (not anchors_only))) | (~is_train & anchor)
        if not keep.any():
            continue
        right = extra.read_row_group(g, columns=read_extra, use_threads=False).to_pandas()
        left, right = left.loc[keep], right.loc[keep]
        for key in TARGET_KEYS:
            if not np.array_equal(left[key].to_numpy(), right[key].to_numpy()):
                raise ValueError(f"Row-group {g} is misaligned on {key}.")
        merged = pd.concat(
            [left.reset_index(drop=True), right.drop(columns=TARGET_KEYS).reset_index(drop=True)], axis=1
        )
        merged = merged.loc[:, ~merged.columns.duplicated()]
        parts.append(_encode(merged, columns))
        frame = merged[[*IDENTITY, TARGET_COLUMN, BASELINE_COLUMN, "usual_tx_count", "same_hour_median_12w"]].copy()
        frame["augmented"] = augmented
        frames.append(frame)
        del left, right, merged


# ----------------------------------------------------------------------------
# Model configurations
# ----------------------------------------------------------------------------

V1_PARAMS = {
    "objective": "poisson", "num_leaves": 63, "learning_rate": 0.07, "min_data_in_leaf": 75,
    "max_bin": 127, "lambda_l2": 1.0,
}


def feature_list(spec) -> list[str]:
    """'v1' = v1 features with the 12-week median as usual level; 'all' = v1 + extras;
    or a dict {"base": "all", "drop": [groups]}."""
    if spec == "v1":
        return [*BASE_NUMERIC, *CATEGORICAL_COLUMNS]
    if isinstance(spec, dict):
        drop = {c for group in spec.get("drop", []) for c in GROUPS[group]}
        drop |= set(spec.get("drop_columns", []))
        return [c for c in COLUMNS if c not in drop]
    return list(COLUMNS)


def _subset(matrix: np.ndarray, columns: list[str], spec) -> np.ndarray:
    idx = [COL[c] for c in columns]
    sub = np.asfortranarray(matrix[:, idx])
    if spec == "v1":  # replace the 4-week usual level by the 12-week median (v1 selection)
        sub[:, columns.index("usual_tx_count")] = matrix[:, COL["same_hour_median_12w"]]
    return sub


def _weights(info: pd.DataFrame, rule) -> np.ndarray | None:
    if not rule:
        return None
    y = info[TARGET_COLUMN].to_numpy(dtype=np.float64)
    usual = info["usual_tx_count"].to_numpy(dtype=np.float64)
    with np.errstate(invalid="ignore"):
        peak = y > np.maximum(25.0, 1.35 * np.nan_to_num(usual, nan=np.inf))
    return np.where(peak, float(rule), 1.0).astype(np.float32)


def _offset(info: pd.DataFrame) -> np.ndarray:
    level = info["same_hour_median_12w"].to_numpy(dtype=np.float64)
    fallback = info["usual_tx_count"].to_numpy(dtype=np.float64)
    level = np.where(np.isfinite(level), level, fallback)
    level = np.where(np.isfinite(level), level, np.nanmedian(level))
    return np.log(np.maximum(level, 1.0))


def _label(y: np.ndarray, config) -> np.ndarray:
    return np.log1p(y) if config.get("target") == "log1p" else y


def _inverse(raw: np.ndarray, config, offset=None) -> np.ndarray:
    if config.get("target") == "log1p":
        out = np.expm1(raw)
    elif config.get("offset"):
        out = np.exp(raw + offset)
    elif {**V1_PARAMS, **config["params"]}["objective"] in ("poisson", "tweedie", "gamma"):
        out = np.exp(raw)
    else:
        out = raw
    return np.maximum(out, 0.0)


def progress(line: str) -> None:
    """Append one line to PROGRESS.md so finished work survives interruptions."""
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with (OUTPUT / "PROGRESS.md").open("a") as handle:
        handle.write(f"- {line}\n")


def wape(actual, prediction) -> float:
    actual = np.asarray(actual, dtype=np.float64)
    return float(np.abs(actual - prediction).sum() / actual.sum())


def fit(config, train_x, train_info, val_x, val_info, threads, seed=42, log_every=0):
    import lightgbm as lgb

    params = {
        **V1_PARAMS,
        **config["params"],
        "num_threads": threads, "seed": seed, "deterministic": True,
        "force_col_wise": True, "verbosity": -1, "metric": "None",
    }
    columns = config["columns"]
    y = train_info[TARGET_COLUMN].to_numpy(dtype=np.float64)
    vy = val_info[TARGET_COLUMN].to_numpy(dtype=np.float64)
    train_offset = _offset(train_info) if config.get("offset") else None
    val_offset = _offset(val_info) if config.get("offset") else None
    train = lgb.Dataset(
        train_x, label=_label(y, config), weight=_weights(train_info, config.get("weight")),
        init_score=train_offset, feature_name=columns,
        categorical_feature=list(CATEGORICAL_COLUMNS), free_raw_data=True,
    )
    valid = lgb.Dataset(
        val_x, label=_label(vy, config), init_score=val_offset, reference=train,
        feature_name=columns, categorical_feature=list(CATEGORICAL_COLUMNS),
    )
    denominator = vy.sum()

    def feval(raw_scores, data):
        # Built-in objectives hand over link-transformed scores; undo to raw
        # so a single inverse transformation applies everywhere.
        objective = params["objective"]
        scores = np.asarray(raw_scores, dtype=np.float64)
        if config.get("target") == "log1p":
            pred = np.expm1(scores)
        elif objective in ("poisson", "tweedie", "gamma"):
            pred = scores  # already exp(raw + init_score)
        else:
            pred = scores
        return "wape", float(np.abs(vy - np.maximum(pred, 0)).sum() / denominator), False

    callbacks = []
    rounds = config.get("rounds", 300)
    if config.get("early_stopping"):
        callbacks.append(lgb.early_stopping(config["early_stopping"], first_metric_only=True, verbose=False))
    if log_every:
        callbacks.append(lgb.log_evaluation(log_every))
    started = perf_counter()
    model = lgb.train(
        params, train, num_boost_round=rounds, valid_sets=[valid], valid_names=["september"],
        feval=feval, callbacks=callbacks,
    )
    seconds = perf_counter() - started
    del train, valid
    gc.collect()
    return model, seconds


def predict(model, config, x, info, threads, iteration=None):
    raw = model.predict(x, raw_score=True, num_threads=threads, num_iteration=iteration)
    return _inverse(raw, config, _offset(info) if config.get("offset") else None)


# ----------------------------------------------------------------------------
# Exploration (greedy ablation on sampled origins)
# ----------------------------------------------------------------------------

def per_lead(info, prediction) -> dict:
    out = {}
    for lead in ANCHOR_LEADS:
        mask = info["lead_hours"].to_numpy() == lead
        out[f"+{lead}h"] = wape(info[TARGET_COLUMN].to_numpy()[mask], prediction[mask])
    return out


def explore(args) -> None:
    out_dir = args.output_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    log_path = out_dir / f"explore_stride{args.origin_stride}.jsonl"
    done = {}
    if log_path.exists():
        for line in log_path.read_text().splitlines():
            record = json.loads(line)
            done[record["name"]] = record
    started = perf_counter()
    train_x, train_info = load(("train",), args.origin_stride, False, COLUMNS)
    val_x, val_info = load(("validation",), 1, True, COLUMNS)
    print(f"Loaded {len(train_info):,} train / {len(val_info):,} September rows "
          f"in {perf_counter() - started:.0f}s.", flush=True)
    vy = val_info[TARGET_COLUMN].to_numpy(dtype=np.float64)
    anchor_train = train_info["lead_hours"].isin(ANCHOR_LEADS).to_numpy()
    val_preds = {}
    if args.compare:
        return compare(args, train_x, train_info, val_x, val_info)

    def run(name, config, keep_prediction=False):
        config = {**config, "columns": feature_list(config["features"])}
        if name in done and not keep_prediction:
            r = done[name]
            print(f"[cached] {name:<34} Sept WAPE {r['validation_wape']:.4%}", flush=True)
            return r["validation_wape"]
        rows = anchor_train if config.get("anchors_only") else slice(None)
        tx = _subset(train_x[rows], config["columns"], config["features"]) if config.get("anchors_only") \
            else _subset(train_x, config["columns"], config["features"])
        vx = _subset(val_x, config["columns"], config["features"])
        tinfo = train_info.loc[rows] if config.get("anchors_only") else train_info
        model, seconds = fit(config, tx, tinfo, vx, val_info, args.threads, seed=config.get("seed", 42))
        del tx
        prediction = predict(model, config, vx, val_info, args.threads, model.best_iteration or None)
        score = wape(vy, prediction)
        record = {
            "name": name, "validation_wape": score, **per_lead(val_info, prediction),
            "best_iteration": model.best_iteration, "seconds": round(seconds, 1),
            "config": {k: v for k, v in config.items() if k != "columns"},
            "n_features": len(config["columns"]),
        }
        val_preds[name] = prediction
        if name not in done:
            done[name] = record
            with log_path.open("a") as handle:
                handle.write(json.dumps(record) + "\n")
            progress(f"[explore stride{args.origin_stride}, lr{config['params'].get('learning_rate', 0.07)}] "
                     f"{name} Sept {score:.3%} (+1h {record['+1h']:.3%} +24h {record['+24h']:.3%} "
                     f"+168h {record['+168h']:.3%}) iter {model.best_iteration} {seconds:.0f}s")
        print(f"{name:<42} Sept WAPE {score:.4%}  "
              f"(+1h {record['+1h']:.4%} +24h {record['+24h']:.4%} +168h {record['+168h']:.4%})  "
              f"iter {model.best_iteration}  {seconds:.0f}s", flush=True)
        return score

    lr = args.explore_lr
    es = {"rounds": 4000, "early_stopping": 100}
    v1 = {"features": "v1", "params": {}, "weight": 3, "rounds": 300}
    run("00_v1_replica", v1)
    run("01_v1_early_stop", {**v1, **es, "params": {"learning_rate": lr}})
    best = {"features": "all", "params": {"learning_rate": lr}, "weight": 3, **es}
    best_score = run("02_all_features", best)

    quick = {"03_no_peak_weight", "05_tweedie_1.2", "05_tweedie_1.5", "06_leaves127", "08_feature_frac0.7"}

    def try_variant(name, change):
        nonlocal best, best_score
        if args.quick and name not in quick:
            return best_score
        candidate = {**best, **change, "params": {**best["params"], **change.get("params", {})}}
        score = run(name, candidate)
        if score < best_score - 3e-4:
            best, best_score = candidate, score
            print(f"   -> kept {name}", flush=True)
        return score

    try_variant("03_no_peak_weight", {"weight": None})
    try_variant("04_peak_weight_x2", {"weight": 2})
    for name, change in [
        ("05_tweedie_1.2", {"params": {"objective": "tweedie", "tweedie_variance_power": 1.2}}),
        ("05_tweedie_1.5", {"params": {"objective": "tweedie", "tweedie_variance_power": 1.5}}),
        ("05_l1", {"params": {"objective": "regression_l1"}}),
        ("05_huber", {"params": {"objective": "huber", "alpha": 30.0}}),
        ("05_l2_log1p", {"params": {"objective": "regression"}, "target": "log1p"}),
        ("05_l1_log1p", {"params": {"objective": "regression_l1"}, "target": "log1p"}),
        ("05_poisson_offset12w", {"params": {"objective": "poisson"}, "offset": True}),
    ]:
        try_variant(name, {"target": None, "offset": False, **change})
    for name, change in [
        ("06_leaves31", {"params": {"num_leaves": 31}}),
        ("06_leaves127", {"params": {"num_leaves": 127}}),
        ("06_leaves255", {"params": {"num_leaves": 255, "min_data_in_leaf": 100}}),
        ("07_min_leaf20", {"params": {"min_data_in_leaf": 20}}),
        ("07_min_leaf300", {"params": {"min_data_in_leaf": 300}}),
        ("08_feature_frac0.7", {"params": {"feature_fraction": 0.7}}),
        ("08_feature_frac0.5", {"params": {"feature_fraction": 0.5}}),
        ("09_bagging0.8", {"params": {"bagging_fraction": 0.8, "bagging_freq": 1}}),
        ("10_lambda_l2_10", {"params": {"lambda_l2": 10.0}}),
        ("10_lambda_l1_1", {"params": {"lambda_l1": 1.0}}),
        ("11_max_bin255", {"params": {"max_bin": 255}}),
        ("12_anchor_leads_only", {"anchors_only": True}),
    ]:
        try_variant(name, change)
    # Feature-group ablation on the selected configuration (drop one group each,
    # accumulating drops that help).
    for group in GROUPS:
        current = best["features"]
        drop = list(current.get("drop", [])) if isinstance(current, dict) else []
        try_variant(f"13_drop_{group}", {"features": {"drop": drop + [group]}})
    # Learning-rate check on the selected configuration (selection stays at lr).
    lr_scores = {}
    if args.quick:
        summary = {"selected_config": best, "selected_validation_wape": best_score, "seed_ensemble": None,
                   "objective_blend": None, "lr_check": None, "origin_stride": args.origin_stride,
                   "explore_lr": lr, "quick": sorted(quick)}
        (out_dir / f"explore_stride{args.origin_stride}_summary.json").write_text(json.dumps(summary, indent=2) + "\n")
        print(json.dumps(summary, indent=2))
        return
    for small_lr in (0.04,):
        name = f"15_lr{small_lr}"
        lr_scores[small_lr] = run(name, {**best, "params": {**best["params"], "learning_rate": small_lr},
                                         "rounds": 8000, "early_stopping": 150}, keep_prediction=True)
    # Seed ensemble check on the selected configuration.
    seeds = []
    for seed in (42, 7, 2026):
        name = f"14_seed_{seed}"
        variant = {**best, "seed": seed}
        if "bagging_fraction" not in variant["params"]:
            variant["params"] = {**variant["params"], "bagging_fraction": 0.9, "bagging_freq": 1,
                                 "feature_fraction": variant["params"].get("feature_fraction", 0.9)}
        run(name, variant, keep_prediction=True)
        seeds.append(val_preds[name])
    ensemble_score = wape(vy, np.mean(seeds, axis=0))
    single_scores = [wape(vy, p) for p in seeds]
    print(f"Seed ensemble Sept WAPE {ensemble_score:.4%} vs singles {single_scores}", flush=True)
    progress(f"[explore stride{args.origin_stride}] 14_seed_ensemble(3, bagging0.9) Sept {ensemble_score:.3%} "
             f"vs singles {', '.join(f'{s:.3%}' for s in single_scores)}")
    # Objective blend: selected model + the best other objective, same tuned params.
    objective_runs = [r for r in done.values() if r["name"].startswith("05_")]
    blend = None
    best_objective = {**V1_PARAMS, **best["params"]}["objective"], best.get("target")
    alternatives = sorted(
        (r for r in objective_runs
         if ({**V1_PARAMS, **r["config"]["params"]}["objective"], r["config"].get("target")) != best_objective),
        key=lambda r: r["validation_wape"],
    )
    if alternatives:
        alt = alternatives[0]["config"]
        alt_params = {k: v for k, v in alt["params"].items()
                      if k in ("objective", "tweedie_variance_power", "alpha")}
        base_params = {k: v for k, v in best["params"].items()
                       if k not in ("objective", "tweedie_variance_power", "alpha")}
        variant = {**best, "params": {**base_params, **alt_params}, "target": alt.get("target"),
                   "offset": alt.get("offset", False)}
        run("16_alt_objective_tuned", variant, keep_prediction=True)
        if "16_alt_objective_tuned" in val_preds and seeds:
            main_pred = val_preds.get("14_seed_42", seeds[0])
            blend_score = wape(vy, 0.5 * main_pred + 0.5 * val_preds["16_alt_objective_tuned"])
            blend = {"alternative": variant["params"], "target": variant.get("target"),
                     "wape_50_50": blend_score, "main_single": wape(vy, main_pred)}
            progress(f"[explore stride{args.origin_stride}] 16_objective_blend 50/50 Sept {blend_score:.3%} "
                     f"(main {blend['main_single']:.3%}, alt {wape(vy, val_preds['16_alt_objective_tuned']):.3%})")
    summary = {
        "selected_config": best, "selected_validation_wape": best_score,
        "seed_ensemble": {"wape": ensemble_score, "singles": single_scores},
        "objective_blend": blend, "lr_check": lr_scores,
        "origin_stride": args.origin_stride, "explore_lr": lr,
    }
    (out_dir / f"explore_stride{args.origin_stride}_summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary, indent=2))


NEW_INPUTS = ["nowcast_last_hour_vs_12w", "nowcast_run_high_h", "nowcast_run_low_h", "event_running_ratio",
              "event_running_hours", "median_4w_x_last1h", "median_12w_x_event_running"]


def _december(columns, spec):
    """Synthetic December rows from december_test.py (pipeline test, not real accuracy)."""
    folder = ROOT / "december_test"
    base = pd.read_parquet(folder / "december_features.parquet")
    extra = pd.read_parquet(folder / "december_volume_extra.parquet")
    frame = pd.concat([base, extra.drop(columns=[c for c in extra if c in base])], axis=1)
    frame = frame[frame["split"] == "december"].reset_index(drop=True)
    return frame, _encode(frame, columns)


def compare(args, train_x, train_info, val_x, val_info) -> None:
    """Selected configuration: old inputs vs + new inputs vs + new inputs and augmented copies."""
    config = {"params": {"learning_rate": args.explore_lr, "objective": "tweedie", "tweedie_variance_power": 1.2},
              "weight": 3, "rounds": 4000, "early_stopping": 100, "target": None, "offset": False}
    vy = val_info[TARGET_COLUMN].to_numpy(dtype=np.float64)
    real = ~train_info["augmented"].to_numpy()
    tz = "Africa/Algiers"
    traps = {  # (bank, channel, first hour, last hour) - the hours after the trap started
        "spike (hours 2-3)": ("BNK_04", "TPE", "2026-12-08 19:00", "2026-12-08 20:00"),
        "outage (hours 2-4)": ("BNK_05", "GAB", "2026-12-13 03:00", "2026-12-13 05:00"),
        "ticketing (all 61 h)": ("BNK_02", "ECOMMERCE", "2026-12-10 10:00", "2026-12-12 22:00"),
    }
    results = []
    for name, spec, rows in [
        ("A_old_inputs", {"drop_columns": NEW_INPUTS}, real),
        ("B_new_inputs", "all", real),
        ("C_new_inputs_plus_augmented", "all", slice(None)),
    ]:
        columns = feature_list(spec)
        cfg = {**config, "features": spec, "columns": columns}
        tx = _subset(train_x[rows], columns, spec)
        tinfo = train_info.loc[rows] if not isinstance(rows, slice) else train_info
        vx = _subset(val_x, columns, spec)
        model, seconds = fit(cfg, tx, tinfo, vx, val_info, args.threads)
        del tx
        pred = predict(model, cfg, vx, val_info, args.threads, model.best_iteration)
        record = {"name": name, "train_rows": int(len(tinfo)), "sept_wape": wape(vy, pred),
                  **{f"sept_{k}": v for k, v in per_lead(val_info, pred).items()},
                  "best_iteration": model.best_iteration, "seconds": round(seconds)}
        dec, dx = _december(COLUMNS, spec)
        dpred = predict(model, cfg, _subset(dx, columns, spec), dec, args.threads, model.best_iteration)
        dec["pred"] = dpred
        for lead in ANCHOR_LEADS:
            d = dec[dec["lead_hours"] == lead]
            record[f"dec_+{lead}h"] = wape(d[TARGET_COLUMN].to_numpy(dtype=float), d["pred"].to_numpy())
        for trap, (bank, channel, first, last) in traps.items():
            for lead in (1, 24):
                d = dec[(dec["bank_id"] == bank) & (dec["channel"] == channel) & (dec["lead_hours"] == lead)
                        & (dec["timestamp_hour"] >= pd.Timestamp(first, tz=tz))
                        & (dec["timestamp_hour"] <= pd.Timestamp(last, tz=tz))]
                record[f"{trap} +{lead}h actual/forecast"] = (
                    round(float(d[TARGET_COLUMN].mean())), round(float(d["pred"].mean())))
        results.append(record)
        progress(f"[compare stride{args.origin_stride}] {name}: Sept {record['sept_wape']:.3%} "
                 f"(+1h {record['sept_+1h']:.3%} +24h {record['sept_+24h']:.3%} +168h {record['sept_+168h']:.3%}); "
                 f"synthetic Dec +1h {record['dec_+1h']:.3%} +24h {record['dec_+24h']:.3%}; "
                 + "; ".join(f"{k} {v}" for k, v in record.items() if "actual/forecast" in k))
        print(json.dumps(record, default=str), flush=True)
    (args.output_dir / f"compare_stride{args.origin_stride}.json").write_text(json.dumps(results, indent=2, default=str) + "\n")


# ----------------------------------------------------------------------------
# Final fit, intervals, October read, outputs
# ----------------------------------------------------------------------------

def _score(frame: pd.DataFrame, methods: list[str]) -> pd.DataFrame:
    records = []

    def add(rows, split, bank, lead):
        paired = rows["seasonal_naive"].notna()
        for coverage, sample in (("full", rows), ("matched", rows.loc[paired])):
            actual = sample[TARGET_COLUMN].to_numpy(dtype=np.float64)
            for method in methods + (["seasonal_naive"] if coverage == "matched" else []):
                if method == "v1_lightgbm" and sample[method].isna().any():
                    continue
                error = np.abs(actual - sample[method].to_numpy(dtype=np.float64))
                records.append({
                    "split": split, "bank_id": bank, "lead_hours": lead, "coverage": coverage,
                    "model": method, "rows": len(sample), "actual_volume": float(actual.sum()),
                    "absolute_error": float(error.sum()),
                    "mae": float(error.mean()) if len(error) else None,
                    "wape": float(error.sum() / actual.sum()) if actual.sum() else None,
                })

    for split, rows in frame.groupby("split"):
        add(rows, split, "all", "all")
        for lead, group in rows.groupby("lead_hours"):
            add(group, split, "all", int(lead))
        for bank, bank_rows in rows.groupby("bank_id"):
            add(bank_rows, split, bank, "all")
            for lead, group in bank_rows.groupby("lead_hours"):
                add(group, split, bank, int(lead))
    return pd.DataFrame(records)


def _interval_scores(frame: pd.DataFrame, lo: str, hi: str) -> dict:
    result = {}
    for split, rows in frame.groupby("split"):
        y = rows[TARGET_COLUMN].to_numpy()
        inside = (y >= rows[lo].to_numpy()) & (y <= rows[hi].to_numpy())
        width = (rows[hi] - rows[lo]).to_numpy()
        entry = {"coverage": float(inside.mean()), "relative_width": float(width.sum() / y.sum())}
        for lead in ANCHOR_LEADS:
            m = rows["lead_hours"].to_numpy() == lead
            entry[f"coverage_+{lead}h"] = float(inside[m].mean())
            entry[f"relative_width_+{lead}h"] = float(width[m].sum() / y[m].sum())
        result[split] = entry
    return result


def final(args) -> None:
    import lightgbm as lgb

    out = args.output_dir
    out.mkdir(parents=True, exist_ok=True)
    summary_path = out / f"explore_stride{args.explore_stride}_summary.json"
    explore_summary = json.loads(summary_path.read_text())
    config = explore_summary["selected_config"]
    config = {**config, "params": {**config["params"], "learning_rate": args.final_lr},
              "rounds": 8000, "early_stopping": 200}
    columns = feature_list(config["features"])
    config["columns"] = columns
    started = perf_counter()

    load_cols = list(dict.fromkeys([*columns, "same_hour_median_12w"]))
    global COLUMNS, COL
    COLUMNS, COL = load_cols, {name: i for i, name in enumerate(load_cols)}
    train_x, train_info = load(("train",), 1, bool(config.get("anchors_only")), load_cols)
    val_x, val_info = load(("validation",), 1, True, load_cols)
    print(f"Loaded {len(train_info):,} train / {len(val_info):,} September rows "
          f"({train_x.nbytes / 1e9:.2f} GB) in {perf_counter() - started:.0f}s.", flush=True)
    tx = _subset(train_x, columns, config["features"])
    vx = _subset(val_x, columns, config["features"])
    del train_x
    gc.collect()

    seeds = args.seeds
    models, val_point = [], []
    for seed in seeds:
        cfg = dict(config)
        if len(seeds) > 1:
            cfg["params"] = {**cfg["params"], "bagging_fraction": cfg["params"].get("bagging_fraction", 0.9),
                             "bagging_freq": 1}
        print(f"Fitting point model seed {seed} (lr {args.final_lr}).", flush=True)
        model, seconds = fit(cfg, tx, train_info, vx, val_info, args.threads, seed=seed, log_every=250)
        models.append((model, cfg, seconds))
        val_point.append(predict(model, cfg, vx, val_info, args.threads, model.best_iteration))
        print(f"  best iteration {model.best_iteration}, Sept WAPE "
              f"{wape(val_info[TARGET_COLUMN], val_point[-1]):.4%} in {seconds:.0f}s", flush=True)
    val_info = val_info.copy()
    val_info["lightgbm_v2"] = np.mean(val_point, axis=0)
    point_score = wape(val_info[TARGET_COLUMN], val_info["lightgbm_v2"])
    print(f"September WAPE (point, {len(seeds)} model(s)): {point_score:.4%}", flush=True)

    # Quantile models (10% / 90%) on a hashed half of training origins, then
    # split-conformal widening on September in log space, per lead.
    quantile_models = {}
    q_rows = _origin_sample(train_info["issued_at"], args.quantile_stride) if args.quantile_stride > 1 \
        else np.ones(len(train_info), dtype=bool)
    q_x = np.asfortranarray(tx[q_rows])
    q_info = train_info.loc[q_rows]
    for alpha in (0.1, 0.9):
        qcfg = {
            "features": config["features"], "columns": columns,
            "params": {**{k: v for k, v in config["params"].items()
                          if k not in ("objective", "tweedie_variance_power", "alpha")},
                       "objective": "quantile", "alpha": alpha, "learning_rate": 0.05},
            "rounds": args.quantile_rounds, "early_stopping": None, "weight": None,
        }
        print(f"Fitting quantile {alpha} on {len(q_info):,} rows.", flush=True)
        model, seconds = fit(qcfg, q_x, q_info, vx, val_info, args.threads)
        quantile_models[alpha] = (model, qcfg, seconds)
        print(f"  done in {seconds:.0f}s", flush=True)
    del q_x, tx
    gc.collect()

    def raw_interval(x, info, point):
        lo = predict(quantile_models[0.1][0], quantile_models[0.1][1], x, info, args.threads)
        hi = predict(quantile_models[0.9][0], quantile_models[0.9][1], x, info, args.threads)
        return np.minimum(lo, point), np.maximum(hi, point)

    target_coverage = 0.8
    val_lo, val_hi = raw_interval(vx, val_info, val_info["lightgbm_v2"].to_numpy())
    vy = val_info[TARGET_COLUMN].to_numpy(dtype=np.float64)
    conformal = {}
    for lead in ANCHOR_LEADS:
        m = val_info["lead_hours"].to_numpy() == lead
        score = np.maximum(np.log1p(val_lo[m]) - np.log1p(vy[m]), np.log1p(vy[m]) - np.log1p(val_hi[m]))
        n = m.sum()
        level = min(1.0, np.ceil((n + 1) * target_coverage) / n)
        conformal[lead] = float(np.quantile(score, level, method="higher"))
    # Simple alternative: residual quantiles of log1p(actual) - log1p(point) by lead x channel.
    residual_q = {}
    for (lead, channel), rows in val_info.groupby(["lead_hours", "channel"]):
        r = np.log1p(rows[TARGET_COLUMN].to_numpy()) - np.log1p(rows["lightgbm_v2"].to_numpy())
        residual_q[f"{lead}|{channel}"] = [float(np.quantile(r, 0.1)), float(np.quantile(r, 0.9))]

    def apply_intervals(frame, lo, hi):
        shift = frame["lead_hours"].map(conformal).to_numpy()
        frame["lower_80"] = np.maximum(np.expm1(np.log1p(lo) - shift), 0.0)
        frame["upper_80"] = np.expm1(np.log1p(hi) + shift)
        keys = frame["lead_hours"].astype(str) + "|" + frame["channel"]
        q = np.array([residual_q[k] for k in keys])
        base = np.log1p(frame["lightgbm_v2"].to_numpy())
        frame["lower_80_residual"] = np.maximum(np.expm1(base + q[:, 0]), 0.0)
        frame["upper_80_residual"] = np.expm1(base + q[:, 1])

    apply_intervals(val_info, val_lo, val_hi)
    del vx

    # --- October: read once. ---------------------------------------------------
    test_x, test_info = load(("test",), 1, True, load_cols)
    tx_test = _subset(test_x, columns, config["features"])
    del test_x
    test_info = test_info.copy()
    test_info["lightgbm_v2"] = np.mean(
        [predict(m, c, tx_test, test_info, args.threads, m.best_iteration) for m, c, _ in models], axis=0
    )
    test_lo, test_hi = raw_interval(tx_test, test_info, test_info["lightgbm_v2"].to_numpy())
    apply_intervals(test_info, test_lo, test_hi)

    forecasts = pd.concat([val_info, test_info], ignore_index=True)
    forecasts = forecasts.rename(columns={BASELINE_COLUMN: "seasonal_naive"})
    # Attach v1 predictions for a like-for-like comparison.
    v1_path = ROOT / "retraining_results" / "volume" / "predictions.parquet"
    if v1_path.exists():
        v1 = pd.read_parquet(v1_path, columns=["split", "issued_at", "timestamp_hour", "bank_id", "channel", "lightgbm"])
        v1 = v1.rename(columns={"lightgbm": "v1_lightgbm"})
        forecasts = forecasts.merge(v1, on=["split", "issued_at", "timestamp_hour", "bank_id", "channel"], how="left")
    methods = ["lightgbm_v2"] + (["v1_lightgbm"] if "v1_lightgbm" in forecasts else [])
    metrics = _score(forecasts, methods)
    intervals = {
        "conformalised_quantile": _interval_scores(forecasts, "lower_80", "upper_80"),
        "residual_quantile_by_lead_channel": _interval_scores(forecasts, "lower_80_residual", "upper_80_residual"),
    }

    # --- Save. -----------------------------------------------------------------
    for i, (model, cfg, _) in enumerate(models):
        model.save_model(str(out / f"lightgbm_volume_v2_seed{seeds[i]}.txt"), num_iteration=model.best_iteration)
    for alpha, (model, _, _) in quantile_models.items():
        model.save_model(str(out / f"lightgbm_volume_v2_q{int(alpha * 100):02d}.txt"))
    keep = [*IDENTITY, TARGET_COLUMN, "lightgbm_v2", "lower_80", "upper_80", "lower_80_residual",
            "upper_80_residual", "seasonal_naive", "usual_tx_count", "same_hour_median_12w", *methods[1:]]
    forecasts[keep].to_parquet(out / "predictions.parquet", index=False)
    metrics.to_csv(out / "metrics.csv", index=False)

    explore_log = out / f"explore_stride{args.explore_stride}.jsonl"
    ablation = [json.loads(line) for line in explore_log.read_text().splitlines()] if explore_log.exists() else []
    importance = models[0][0].feature_importance("gain")
    info = {
        "runtime": "local CPU",
        "versions": {"lightgbm": lgb.__version__},
        "train_rows": len(train_info),
        "selection": "pooled September WAPE over the +1h, +24h, +168h forecasts; October read once at the end",
        "config": {k: v for k, v in config.items() if k != "columns"},
        "final_learning_rate": args.final_lr,
        "seeds": seeds,
        "best_iterations": [m.best_iteration for m, _, _ in models],
        "fit_seconds": [round(s, 1) for _, _, s in models],
        "feature_columns": columns,
        "top_features_by_gain": [
            {"feature": columns[i], "gain_share": float(importance[i] / importance.sum())}
            for i in np.argsort(importance)[::-1][:25]
        ],
        "validation_wape": point_score,
        "intervals": {
            "nominal_coverage": target_coverage,
            "method": "LightGBM quantile models (alpha 0.1 / 0.9), split-conformal widening in log1p space per lead on September",
            "quantile_train_stride": args.quantile_stride,
            "quantile_rounds": args.quantile_rounds,
            "conformal_log_shift_by_lead": conformal,
            "residual_quantiles_by_lead_channel": residual_q,
            "scores": intervals,
        },
        "ablation_stride": args.explore_stride,
        "ablation": ablation,
        "explore_summary": explore_summary,
        "elapsed_seconds": perf_counter() - started,
    }
    (out / "run.json").write_text(json.dumps(info, indent=2, default=str) + "\n")
    write_examples(forecasts, out)
    table = metrics[(metrics.bank_id == "all") & (metrics.coverage == "matched")].pivot_table(
        index=["split", "lead_hours"], columns="model", values="wape")
    print(table.to_string())
    print(json.dumps(intervals, indent=2))


def deploy(args) -> None:
    """Refit the selected configuration on every row through 2026-10-31 for November.

    No month is left for early stopping, so the tree count is the September
    best iteration scaled by the growth in training rows. The 80% interval keeps
    the September conformal shifts from run.json.
    """
    out = args.output_dir / "deploy"
    out.mkdir(parents=True, exist_ok=True)
    run = json.loads((args.output_dir / "run.json").read_text())
    config = {**run["config"], "params": {**run["config"]["params"], "learning_rate": run["final_learning_rate"]}}
    columns = run["feature_columns"]
    config["columns"] = columns
    started = perf_counter()
    load_cols = list(dict.fromkeys([*columns, "same_hour_median_12w"]))
    global COLUMNS, COL
    COLUMNS, COL = load_cols, {name: i for i, name in enumerate(load_cols)}
    x, info = load(("train", "validation", "test"), 1, bool(config.get("anchors_only")), load_cols,
                   eval_all_leads=True)
    x = _subset(x, columns, config["features"])
    gc.collect()
    rounds = int(round(run["best_iterations"][0] * len(info) / run["train_rows"]))
    print(f"Loaded {len(info):,} rows through {info['timestamp_hour'].max()} in "
          f"{perf_counter() - started:.0f}s; fitting {rounds} trees.", flush=True)
    # A small October slice only feeds the training log; nothing stops early.
    monitor = ((info["split"] == "test") & info["lead_hours"].isin(ANCHOR_LEADS)).to_numpy()
    mx, minfo = np.asfortranarray(x[monitor]), info.loc[monitor]
    cfg = {**config, "rounds": rounds, "early_stopping": None}
    model, seconds = fit(cfg, x, info, mx, minfo, args.threads, seed=args.seeds[0], log_every=250)
    print(f"Point model done in {seconds:.0f}s.", flush=True)
    model.save_model(str(out / "lightgbm_volume_v2_deploy.txt"))
    q_rows = _origin_sample(info["issued_at"], args.quantile_stride) if args.quantile_stride > 1 \
        else np.ones(len(info), dtype=bool)
    q_x, q_info = np.asfortranarray(x[q_rows]), info.loc[q_rows]
    del x
    gc.collect()
    for alpha in (0.1, 0.9):
        qcfg = {
            "features": config["features"], "columns": columns,
            "params": {**{k: v for k, v in config["params"].items()
                          if k not in ("objective", "tweedie_variance_power", "alpha")},
                       "objective": "quantile", "alpha": alpha, "learning_rate": 0.05},
            "rounds": args.quantile_rounds, "early_stopping": None, "weight": None,
        }
        qmodel, qseconds = fit(qcfg, q_x, q_info, mx, minfo, args.threads)
        qmodel.save_model(str(out / f"lightgbm_volume_v2_deploy_q{int(alpha * 100):02d}.txt"))
        print(f"Quantile {alpha} done in {qseconds:.0f}s.", flush=True)
    in_sample = wape(minfo[TARGET_COLUMN], predict(model, cfg, mx, minfo, args.threads))
    meta = {
        "purpose": "November 2026 forecasts (jury month); trained on every row through 2026-10-31",
        "train_rows": len(info),
        "train_target_hours": [str(info["timestamp_hour"].min()), str(info["timestamp_hour"].max())],
        "trees": rounds,
        "tree_rule": f"September best iteration {run['best_iterations'][0]} x row growth",
        "config": {k: v for k, v in cfg.items() if k != "columns"},
        "feature_columns": columns,
        "categorical_columns": list(CATEGORICAL_COLUMNS),
        "category_levels": LEVELS,
        "prediction": "exp(raw_score), clipped at 0 (Tweedie log link)",
        "interval_80": {
            "files": ["lightgbm_volume_v2_deploy_q10.txt", "lightgbm_volume_v2_deploy_q90.txt"],
            "rule": "lower = expm1(log1p(min(q10, point)) - shift[lead]); "
                    "upper = expm1(log1p(max(q90, point)) + shift[lead])",
            "conformal_log_shift_by_lead": run["intervals"]["conformal_log_shift_by_lead"],
            "shift_source": "calibrated on September with the August-trained quantile models",
        },
        "honest_scores": "see ../run.json and ../metrics.csv (model trained through August, October unseen)",
        "october_in_sample_wape_sanity_only": in_sample,
        "elapsed_seconds": round(perf_counter() - started, 1),
    }
    (out / "deploy.json").write_text(json.dumps(meta, indent=2, default=str) + "\n")
    progress(f"[deploy] refit through 2026-10-31 on {len(info):,} rows, {rounds} trees, "
             f"October in-sample WAPE {in_sample:.3%} (sanity only)")
    print(json.dumps({k: meta[k] for k in ("train_rows", "train_target_hours", "trees",
                                           "october_in_sample_wape_sanity_only")}, indent=2, default=str))


def write_examples(forecasts: pd.DataFrame, out: Path) -> None:
    october = forecasts[forecasts["split"] == "test"]
    tz = "Africa/Algiers"
    picks = [
        ("BNK_03", "GAB", pd.Timestamp("2026-10-21 11:00", tz=tz), "inside CAL_0070 October payday window (GAB)"),
        ("BNK_01", "MOBILE", pd.Timestamp("2026-10-07 15:00", tz=tz), "ordinary weekday hour"),
    ]
    examples = []
    for bank, channel, hour, note in picks:
        for lead in ANCHOR_LEADS:
            row = october[(october.bank_id == bank) & (october.channel == channel)
                          & (october.timestamp_hour == hour) & (october.lead_hours == lead)]
            if row.empty:
                continue
            r = row.iloc[0]
            examples.append({
                "bank_id": bank, "channel": channel, "context": note, "lead_hours": int(lead),
                "issued_at": r["issued_at"].isoformat(), "target_hour": r["timestamp_hour"].isoformat(),
                "predicted_tx_count": round(float(r["lightgbm_v2"]), 1),
                "uncertainty_80": [round(float(r["lower_80"]), 1), round(float(r["upper_80"]), 1)],
                "actual_tx_count": int(r[TARGET_COLUMN]),
                "error": round(float(r["lightgbm_v2"] - r[TARGET_COLUMN]), 1),
                "abs_pct_error": round(float(abs(r["lightgbm_v2"] - r[TARGET_COLUMN]) / max(r[TARGET_COLUMN], 1)), 4),
                "same_hour_last_week_baseline": None if pd.isna(r["seasonal_naive"]) else int(r["seasonal_naive"]),
                "v1_prediction": None if "v1_lightgbm" not in r or pd.isna(r["v1_lightgbm"]) else round(float(r["v1_lightgbm"]), 1),
            })
    (out / "examples.json").write_text(json.dumps(examples, indent=2, ensure_ascii=False) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("stage", choices=["explore", "final", "deploy"])
    parser.add_argument("--output-dir", type=Path, default=OUTPUT)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--origin-stride", type=int, default=4, help="explore: keep 1/N issue origins")
    parser.add_argument("--explore-lr", type=float, default=0.08)
    parser.add_argument("--quick", action="store_true", help="explore: only the five most useful variants")
    parser.add_argument("--augment", type=Path, nargs="*", default=[],
                        help="augmented copy folders (augment_training.py) added to the training rows")
    parser.add_argument("--compare", action="store_true",
                        help="explore: only compare the selected config with/without the new inputs and copies")
    parser.add_argument("--explore-stride", type=int, default=4, help="final: which exploration to load")
    parser.add_argument("--final-lr", type=float, default=0.03)
    parser.add_argument("--seeds", type=int, nargs="+", default=[42])
    parser.add_argument("--quantile-stride", type=int, default=2)
    parser.add_argument("--quantile-rounds", type=int, default=600)
    args = parser.parse_args()
    AUGMENT_DIRS[:] = args.augment
    if args.threads > 8:
        parser.error("Use at most 8 threads.")
    {"explore": explore, "final": final, "deploy": deploy}[args.stage](args)


if __name__ == "__main__":
    main()
