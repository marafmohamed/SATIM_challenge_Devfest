"""Inspect BNK_03 and compare small changes to the V3 one-hour forecast."""

import json

import lightgbm as lgb
import numpy as np
import pandas as pd

from try_peak_models import CALIBRATION, DIRECTORY, PARAMS, TARGET, WEEKLY, threshold_for_recall


BANK = "BNK_03"


def fit_predict(train, evaluate, columns, objective="poisson", scale=None):
    target = train[TARGET].to_numpy(float)
    x_train, x_eval = train[columns].copy(), evaluate[columns].copy()
    if scale is not None:
        train_scale = train.channel.map(scale).to_numpy(float)
        eval_scale = evaluate.channel.map(scale).to_numpy(float)
        volume_columns = [c for c in columns if c.startswith(("volume_lag_", "mean_previous_"))]
        x_train[volume_columns] = x_train[volume_columns].div(train_scale, axis="index")
        x_eval[volume_columns] = x_eval[volume_columns].div(eval_scale, axis="index")
        target /= train_scale
    model = lgb.train(dict(PARAMS, objective=objective), lgb.Dataset(x_train, label=target),
                      num_boost_round=120)
    result = model.predict(x_eval, num_threads=4)
    if scale is not None:
        result *= eval_scale
    return np.maximum(0, result)


def diagnostics():
    path = DIRECTORY / "v3_events.parquet"
    filters = [("bank_id", "=", BANK), ("split", "in", ["train", "validation"])]
    data = pd.read_parquet(path, filters=filters).sort_values(["channel", "hour_start"]).reset_index(drop=True)
    source = data.groupby("channel")[TARGET]
    if not data.groupby("channel").hour_start.diff().dropna().eq(pd.Timedelta(hours=1)).all():
        raise ValueError("History features require a continuous hourly grid.")
    extra = ["volume_lag_2h", "volume_lag_3h", "median_last_4_same_weekday_hours"]
    for lag in (2, 3):
        data[f"volume_lag_{lag}h"] = source.shift(lag)
    prior_weeks = pd.concat([source.shift(lag) for lag in (168, 336, 504, 672)], axis=1)
    data[extra[-1]] = prior_weeks.median(axis=1)
    columns = json.loads((DIRECTORY / "manifest.json").read_text(encoding="utf-8"))["model_features"]["v3_events"]
    known = data.dropna(subset=[TARGET])
    train = known.loc[known.hour_start.lt(CALIBRATION)]
    august = known.loc[known.split.eq("train") & known.hour_start.ge(CALIBRATION)]
    september = known.loc[known.split.eq("validation")].dropna(subset=[WEEKLY])
    evaluate = pd.concat([august, september])
    avg_channel = train.groupby("channel")[TARGET].mean()
    actual = evaluate[TARGET].to_numpy(float)
    channel_thresholds = train.groupby("channel")[TARGET].quantile(.95)
    threshold = evaluate.channel.map(channel_thresholds).to_numpy(float)
    observed_peaks = actual > threshold

    baseline = fit_predict(train, evaluate, columns)
    residuals = august.assign(residual=august[TARGET].to_numpy(float) - baseline[:len(august)])
    offsets = residuals.groupby("channel").residual.median()
    gab_hours = evaluate.channel.eq("GAB")
    gab_forecast = baseline.copy()
    gab_forecast[gab_hours.to_numpy()] = fit_predict(
        train.loc[train.channel.eq("GAB")], evaluate.loc[gab_hours], columns)
    preds = {
        "weekly": evaluate[WEEKLY].to_numpy(float),
        "v3_reference": baseline,
        "august_bias_adjustment": np.maximum(0, baseline + evaluate.channel.map(offsets).to_numpy(float)),
        "scaled_by_channel": fit_predict(train, evaluate, columns, scale=avg_channel),
        "separate_atm_model": gab_forecast,
        "absolute_error_objective": fit_predict(train, evaluate, columns, objective="regression_l1"),
        "extra_history": fit_predict(train, evaluate, columns + extra),
        "extra_history_and_absolute_error": fit_predict(train, evaluate, columns + extra, objective="regression_l1"),
    }
    metrics, breakdown = [], []
    for name, prediction in preds.items():
        n = len(august)
        diff = prediction - actual
        for period, sample in (("august", slice(None, n)), ("september", slice(n, None))):
            mask = np.isfinite(diff[sample])
            errors = diff[sample][mask]
            volume = actual[sample][mask]
            metrics.append(dict(method=name, period=period, rows=len(errors), mae=np.abs(errors).mean(),
                                wape_pct=100*np.abs(errors).sum()/volume.sum(), bias=errors.mean()))
        frame = september[["channel", "hour_start", TARGET]].copy()
        frame["forecast"] = prediction[n:]
        frame["error"] = diff[n:]
        frame["abs_error"] = np.abs(diff[n:])
        frame["observed_peak"] = observed_peaks[n:]
        if name != "weekly":
            cutoff = threshold_for_recall(observed_peaks[:n], prediction[:n] / threshold[:n], .90)
            alert = prediction[n:] / threshold[n:] >= cutoff
            truth = observed_peaks[n:]
            metrics[-1].update(recall_pct=100*alert[truth].mean(), false_positive_rate_pct=100*alert[~truth].mean())
            frame["alert"] = alert
        if name == "v3_reference":
            frame.sort_values("abs_error", ascending=False).head(50).to_csv(
                DIRECTORY / "bank03_largest_errors.csv", index=False)
            for is_peak, subset in frame.groupby("observed_peak"):
                print(f"Observed peak={is_peak}: {len(subset):,} hours, MAE {subset.abs_error.mean():.1f}, "
                      f"bias {subset.error.mean():.1f}, share of error {subset.abs_error.sum()/frame.abs_error.sum():.1%}")
        for channel, group in frame.groupby("channel"):
            breakdown.append(dict(method=name, channel=channel, examples=len(group), avg_volume=group[TARGET].mean(),
                                  mae=group.abs_error.mean(), abs_error=group.abs_error.sum(), bias=group.error.mean(),
                                  wape_pct=100*group.abs_error.sum()/group[TARGET].sum(),
                                  august_residual_offset=float(offsets[channel])))

    report = pd.DataFrame(metrics)
    channels = pd.DataFrame(breakdown)
    report.to_csv(DIRECTORY / "bank03_experiments.csv", index=False)
    channels.to_csv(DIRECTORY / "bank03_by_channel.csv", index=False)
    print(report.round(2).to_string(index=False))
    print(channels.loc[channels.method.eq("v3_reference")].round(2).to_string(index=False))


if __name__ == "__main__":
    diagnostics()
