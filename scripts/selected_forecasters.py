"""Save the selected October models and issue short-range and seven-day forecasts."""

import argparse
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from compare_hourly_leads import LABEL, MAX_LEAD, WEEKLY, build_lead_rows, pair_hours
from prepare_hourly import HOUR, OUTPUT, make_series_table


OCTOBER = pd.Timestamp("2026-10-01T00:00:00+01:00")
AR_LAGS = (1, 2, 3, 24, 48, 72, 168)
LIGHTGBM_PARAMS = dict(objective="poisson", learning_rate=.08, num_leaves=31, seed=42,
                       num_threads=4, deterministic=True, force_col_wise=True, verbosity=-1)


def weekly_slots(hours):
    return np.asarray(hours.day_of_week * 24 + hours.hour)


def fit_log_ar(hours, counts, cutoff):
    log_counts = np.log1p(counts)
    slots = weekly_slots(hours)
    profile_window = (hours >= cutoff - pd.Timedelta(days=365)) & (hours < cutoff)
    profile = pd.Series(log_counts[profile_window]).groupby(slots[profile_window]).mean()
    profile = profile.reindex(range(168)).to_numpy(float)
    if not np.isfinite(profile).all():
        raise ValueError("The weekly profile requires observations in all 168 slots.")
    residuals = log_counts - profile[slots]
    lags = np.asarray(AR_LAGS)
    indexes = np.arange(lags.max(), hours.searchsorted(cutoff))
    inputs = residuals[indexes[:, None] - lags]
    targets = residuals[indexes]
    complete = np.isfinite(inputs).all(axis=1) & np.isfinite(targets)
    design = np.column_stack([np.ones(complete.sum()), inputs[complete]])
    coefficients = np.linalg.lstsq(design, targets[complete], rcond=None)[0]
    return dict(profile=profile.tolist(), lags=list(AR_LAGS), coefficients=coefficients.tolist())


def predict_log_ar(model, hours, counts, issues, width):
    profile = np.asarray(model["profile"])[weekly_slots(hours)]
    coefficients = np.asarray(model["coefficients"])
    lags = np.asarray(model["lags"])
    span = lags.max()
    if (issues < span).any() or (issues + width > len(hours)).any():
        raise ValueError("Each issue needs 168 history slots and a complete target time grid.")
    residuals = np.log1p(counts) - profile
    past = issues[:, None] + np.arange(-span, 0)
    state = np.empty((len(issues), span + width))
    state[:, :span] = np.nan_to_num(residuals[past], nan=0)
    predicted = np.empty((len(issues), width))
    for lead in range(width):
        expected = profile[issues + lead]
        deviation = coefficients[0] + state[:, span + lead - lags] @ coefficients[1:]
        log_forecast = np.maximum(0, expected + deviation)
        state[:, span + lead] = log_forecast - expected
        predicted[:, lead] = np.expm1(log_forecast)
    return predicted


def train(directory):
    source = pd.read_parquet(directory / "v2_history.parquet")
    original = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    time_cols = original["model_features"]["v1_time"]
    history_cols = [c for c in original["model_features"]["v2_history"] if c not in time_cols]
    features = ["lead_hour", *time_cols, *[f"issue_{c}" for c in history_cols], WEEKLY]
    launches = {(row["bank_id"], row["channel"]): row["launch"] for row in original["coverage"]}
    folder = directory / "selected-models"
    folder.mkdir(parents=True, exist_ok=True)
    models = {}
    training = source.loc[source.hour_start.lt(OCTOBER)].assign(split="train")
    for bank, rows in training.groupby("bank_id"):
        tables = []
        models[bank] = {}
        for channel, group in rows.groupby("channel"):
            series = group.sort_values("hour_start")
            hours = pd.DatetimeIndex(series.hour_start)
            models[bank][channel] = fit_log_ar(hours, series[LABEL].to_numpy(float), OCTOBER)
            tables.append(pair_hours(series, time_cols, history_cols))
        examples = pd.concat(tables, ignore_index=True).dropna(subset=[LABEL])
        booster = lgb.train(LIGHTGBM_PARAMS,
                            lgb.Dataset(examples[features], label=examples[LABEL].to_numpy(float)),
                            num_boost_round=120)
        booster.save_model(str(folder / f"{bank}.weekly.lgb.txt"))
        print(f"Saved {bank}: {len(models[bank])} log AR models and one weekly LightGBM.", flush=True)
    manifest = dict(training_cutoff_exclusive=OCTOBER.isoformat(), weekly_predictors=features,
                    time_columns=time_cols, history_columns=history_cols,
                    launch_dates={bank: {ch: launches[bank, ch] for ch in channels}
                                  for bank, channels in models.items()},
                    log_ar_by_bank=models)
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2, allow_nan=False), encoding="utf-8")


def predict(directory, bank, issued_at, output):
    folder = directory / "selected-models"
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    cutoff = pd.Timestamp(manifest["training_cutoff_exclusive"])
    if issued_at.utcoffset() != HOUR or issued_at != issued_at.floor("h") or issued_at < cutoff:
        raise ValueError("Use a whole-hour timestamp at +01:00 on or after the training cutoff.")
    if bank not in manifest["log_ar_by_bank"]:
        raise ValueError(f"No selected forecasters saved for {bank}.")
    source = pd.read_parquet(directory / "v2_history.parquet", filters=[("bank_id", "=", bank)])
    weekly_model = lgb.Booster(model_file=str(folder / f"{bank}.weekly.lgb.txt"))
    curves = []
    for channel, ar in manifest["log_ar_by_bank"][bank].items():
        previous = source.loc[source.channel.eq(channel) & source.hour_start.lt(issued_at)].sort_values("hour_start")
        last = pd.DatetimeIndex(previous.hour_start)
        if (len(last) < MAX_LEAD or last[-1] != issued_at - HOUR or
                not ((last[1:] - last[:-1]) == HOUR).all()):
            raise ValueError(f"{bank}/{channel} requires a continuous grid through the last closed hour.")
        future = pd.date_range(issued_at, periods=MAX_LEAD, freq="h")
        hours = last.append(future)
        counts = np.concatenate([previous[LABEL].to_numpy(float), np.full(MAX_LEAD, np.nan)])
        ar_curve = predict_log_ar(ar, hours, counts, np.array([len(last)]), 24)[0]
        launch = pd.Timestamp(manifest["launch_dates"][bank][channel])
        active = (hours >= launch).astype(int)
        table, _ = make_series_table(bank, channel, pd.DataFrame({"volume": counts, "expected": active},
                                                                index=hours), launch, {}, [])
        leads = np.arange(1, MAX_LEAD + 1)
        inputs = build_lead_rows(table, hours, np.full(MAX_LEAD, len(last)), leads,
                                 manifest["time_columns"], manifest["history_columns"])
        weekly_curve = weekly_model.predict(inputs[manifest["weekly_predictors"]], num_threads=4)
        for method, curve in [("log_volume_ar", ar_curve), ("weekly_lightgbm", weekly_curve)]:
            curves.append(pd.DataFrame(dict(bank_id=bank, channel=channel, issued_at=issued_at.isoformat(),
                                            target_hour_start=[hour.isoformat() for hour in future[:len(curve)]],
                                            lead_hour=leads[:len(curve)], method=method,
                                            forecast_tx_count=curve)))
    forecast = pd.concat(curves, ignore_index=True)
    totals = []
    for width, method in [(1, "log_volume_ar"), (24, "log_volume_ar"), (168, "weekly_lightgbm")]:
        groups = forecast.loc[forecast.method.eq(method) & forecast.lead_hour.le(width)]
        totals.append(groups.groupby(["bank_id", "channel", "issued_at", "method"],
                                     as_index=False).forecast_tx_count.sum().assign(window_hours=width))
    output.mkdir(parents=True, exist_ok=True)
    forecast.to_csv(output / f"{bank}_selected_hourly.csv", index=False)
    pd.concat(totals, ignore_index=True).to_csv(output / f"{bank}_selected_totals.csv", index=False)
    print(f"Saved selected forecasts for {bank} in {output}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--table-dir", type=Path, default=OUTPUT)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("train", help="Save fixed pre-October model artifacts.")
    inference = commands.add_parser("predict", help="Issue forecasts for one bank.")
    inference.add_argument("--bank", required=True)
    inference.add_argument("--issued-at", type=pd.Timestamp, required=True)
    inference.add_argument("--output-dir", type=Path)
    args = parser.parse_args()
    if args.command == "train":
        train(args.table_dir)
    else:
        predict(args.table_dir, args.bank, args.issued_at, args.output_dir or args.table_dir / "selected-models")
