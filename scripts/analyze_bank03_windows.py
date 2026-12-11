"""Measure BNK_03 variation and compare training durations on earlier months."""

import json

import lightgbm as lgb
import matplotlib
import numpy as np
import pandas as pd

from try_peak_models import DIRECTORY, PARAMS, TARGET, WEEKLY

matplotlib.use("Agg")
from matplotlib import pyplot as plt


DAYS = (30, 60, 90, 180, 270, 365, None)
MONTHS = pd.date_range(pd.Timestamp("2026-05-01T00:00:00+01:00"),
                      periods=6, freq="MS")
COLORS = {"GAB": "#126788", "MOBILE": "#a02f54", "ECOMMERCE": "#86601c"}


def analyze():
    data = pd.read_parquet(DIRECTORY / "v3_lag72.parquet",
                           filters=[("bank_id", "=", "BNK_03"), ("split", "in", ["train", "validation"])])
    data = data.sort_values(["channel", "hour_start"])
    if data.duplicated(["channel", "hour_start"]).any():
        raise ValueError("Expected one row per active channel and hour.")
    if data.hour_start.max() >= MONTHS[-1]:
        raise ValueError("October is reserved for final testing.")
    rows = data.dropna(subset=[TARGET]).copy()
    rows["month_start"] = rows.hour_start.dt.strftime("%Y-%m")
    monthly = rows.groupby(["month_start", "channel"], as_index=False).agg(
        observations=(TARGET, "size"), average_requests=(TARGET, "mean"),
        median_requests=(TARGET, "median"), p95_requests=(TARGET, lambda s: s.quantile(.95)))
    monthly["year_over_year_average_change_pct"] = 100 * (
        monthly.average_requests / monthly.groupby("channel").average_requests.shift(12) - 1)
    monthly.to_csv(DIRECTORY / "bank03_monthly_variation.csv", index=False)

    original = json.loads((DIRECTORY / "manifest.json").read_text(encoding="utf-8"))
    with_weekly = original["model_features"]["v3_events"] + ["volume_lag_72h"]
    excluded = {WEEKLY, "mean_previous_168h", "observed_previous_168h",
                "mean_previous_24h", "observed_previous_24h"}
    only_short = [name for name in with_weekly if name not in excluded]
    assert {name for name in only_short if name.startswith("volume_lag_")} == {
        "volume_lag_1h", "volume_lag_24h", "volume_lag_72h"}
    feature_sets = {"short_lags": only_short, "weekly_features": with_weekly}
    records = []
    for start, end in zip(MONTHS, MONTHS[1:]):
        history = rows.loc[rows.hour_start.lt(start)]
        subset = rows.loc[rows.hour_start.ge(start) & rows.hour_start.lt(end)].dropna(subset=[WEEKLY])
        assert len(subset) > 0 and history.hour_start.max() < subset.hour_start.min()
        # Each fold compares all candidates against one peak definition fixed before that month.
        thresholds = history.groupby("channel")[TARGET].quantile(.95)
        observed = subset[TARGET].to_numpy(float)
        peak = observed > subset.channel.map(thresholds).to_numpy(float)

        def collect(method, window, train_rows, prediction):
            assert np.isfinite(prediction).all()
            error = np.abs(prediction - observed)
            categories = {"ALL": np.ones(len(subset), dtype=bool)}
            categories.update({ch: subset.channel.eq(ch).to_numpy() for ch in subset.channel.unique()})
            for channel, mask in categories.items():
                peak_mask = mask & peak
                records.append(dict(
                    validation_month=start.strftime("%Y-%m"), method=method, training_window=window,
                    channel=channel, training_rows=train_rows, examples=int(mask.sum()),
                    actual_volume=observed[mask].sum(), abs_error=error[mask].sum(),
                    peak_examples=int(peak_mask.sum()), peak_volume=observed[peak_mask].sum(),
                    peak_abs_error=error[peak_mask].sum()))

        collect("same_hour_last_week", "reference", 0, subset[WEEKLY].to_numpy(float))
        for duration in DAYS:
            window = str(duration) if duration is not None else "all"
            train = history.loc[history.hour_start.ge(start - pd.Timedelta(days=duration))] if duration else history
            for method, predictors in feature_sets.items():
                model = lgb.train(dict(PARAMS, objective="poisson"),
                                  lgb.Dataset(train[predictors], label=train[TARGET].to_numpy(float)),
                                  num_boost_round=120)
                collect(method, window, len(train), model.predict(subset[predictors], num_threads=4))
        print("Finished", start.strftime("%Y-%m"), f"({len(subset):,} validation hours)", flush=True)

    by_month = pd.DataFrame(records)
    summary = by_month.drop(columns=["validation_month", "training_rows"]).groupby(
        ["method", "training_window", "channel"], as_index=False).sum(numeric_only=True)
    for table in (by_month, summary):
        table["mae"] = table.abs_error / table.examples
        table["wape_pct"] = 100 * table.abs_error / table.actual_volume
        table["peak_wape_pct"] = 100 * table.peak_abs_error / table.peak_volume.replace(0, np.nan)
    assert by_month.groupby(["validation_month", "channel"]).examples.nunique().eq(1).all()
    by_month.to_csv(DIRECTORY / "bank03_window_backtest.csv", index=False)
    summary.to_csv(DIRECTORY / "bank03_window_summary.csv", index=False)
    best = summary.loc[summary.channel.eq("ALL")].sort_values("wape_pct")
    print(best[["method", "training_window", "examples", "mae", "wape_pct", "peak_wape_pct"]]
          .round(3).to_string(index=False))

    fig, axes = plt.subplots(2, 1, figsize=(10, 7.5), layout="constrained")
    trend = monthly.loc[monthly.month_start.ge("2026-01")]
    for channel, color in COLORS.items():
        line = trend.loc[trend.channel.eq(channel)]
        axes[0].plot(line.month_start, line.average_requests, marker="o", color=color, label=channel)
    axes[0].set(title="BNK_03 volume by month", ylabel="Average requests per hour")
    axes[0].legend(frameon=False, ncols=3)
    windows = [str(n) if n is not None else "all" for n in DAYS]
    for method, label, color in [
        ("short_lags", "1h, 24h and 72h lags", "#126788"),
        ("weekly_features", "Also includes weekly lag and summaries", "#a02f54"),
    ]:
        scores = best.loc[best.method.eq(method)].set_index("training_window").loc[windows]
        axes[1].plot(windows, scores.wape_pct, color=color, marker="o", label=label)
    axes[1].set(title="Next-hour validation · May–September 2026",
                xlabel="Days of training history before each validation month",
                ylabel="WAPE (%) · lower is better")
    axes[1].legend(frameon=False)
    for ax in axes:
        ax.grid(axis="y", color="#d9e0e5")
        ax.spines[["top", "right"]].set_visible(False)
    fig.savefig(DIRECTORY / "bank03_training_windows.png", dpi=150)
    plt.close(fig)


if __name__ == "__main__":
    analyze()
