"""Compare direct 24-hour and seven-day models on matched historical windows."""

import argparse
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from prepare_hourly import HOUR, HISTORY_END, OUTPUT, TEST, VALIDATION
from selected_forecasters import LABEL, LIGHTGBM_PARAMS, fit_log_ar, predict_log_ar


WIDTHS = (24, 168)
TOTAL = "observed_total"
CHANNELS = ("GAB", "GUICHET", "TPE", "ECOMMERCE", "MOBILE")
COMPARATORS = {
    "september": ("september_time_series_comparison.csv", {
        "seasonal_ar": "hourly_ar_sum", "shared_lightgbm": "hourly_lightgbm_sum",
        "weekly_baseline": "same_hours_last_week"}),
    "october": ("october_holdout_scores.csv", {
        "log_volume": "hourly_log_ar_sum", "shared_lightgbm": "hourly_lightgbm_sum",
        "weekly_baseline": "same_hours_last_week"}),
}


def window_lags(width):
    return (24, 48, 72, 168, 336, 672) if width == 24 else (168, 336, 504, 672)


def make_total_table(series, width):
    """Each row forecasts a full window starting at the row's issue time."""
    series = series.sort_values("hour_start")
    hours = pd.DatetimeIndex(series.hour_start)
    if not ((hours[1:] - hours[:-1]) == HOUR).all():
        raise ValueError("Direct totals need a continuous grid with missing hours retained.")
    counts = series.set_index("hour_start")[LABEL].astype(float).reindex(hours.append(
        pd.DatetimeIndex([hours[-1] + HOUR])))
    forward = counts.rolling(width, min_periods=width).sum().shift(1 - width)
    table = pd.DataFrame({TOTAL: forward, "target_end": counts.index + width * HOUR,
                          "hour": counts.index.hour, "weekday": counts.index.day_of_week,
                          "month": counts.index.month}, index=counts.index)
    channel = series.channel.iloc[0]
    for name in CHANNELS:
        table[f"channel_{name.lower()}"] = int(channel == name)
    for lag in window_lags(width):
        # Every input window ends at or before issuance.
        table[f"total_lag_{lag}h"] = forward.shift(lag)
    return table


def fit_inputs(table, cutoff):
    return table.loc[table.target_end.le(cutoff) & table[TOTAL].notna()]


def validation_rows(table, start, end):
    # Match existing hourly-model comparisons, which share the 168h issue cohort.
    issues = table.index[(table.index >= start) & (table.index + 168 * HOUR <= end)]
    return table.loc[issues].dropna(subset=[TOTAL, "total_lag_168h"])


def compare(directory):
    source = pd.read_parquet(directory / "v2_history.parquet",
                             columns=["bank_id", "channel", "hour_start", LABEL])
    if source.hour_start.max() != HISTORY_END - HOUR:
        raise ValueError("Expected the original hourly panel ending on October 31.")
    destination = directory / "direct-totals"
    destination.mkdir(parents=True, exist_ok=True)
    records, examples, saved_ar = [], [], {}
    for width in WIDTHS:
        for bank, group in source.groupby("bank_id"):
            tables = {channel: make_total_table(series, width) for channel, series in group.groupby("channel")}
            predictors = [name for name in next(iter(tables.values())) if name not in {TOTAL, "target_end"}]
            for month, start, end in [("september", VALIDATION, TEST), ("october", TEST, HISTORY_END)]:
                # Even the last training target must finish before or at the evaluation cutoff.
                training = pd.concat([fit_inputs(table, start) for table in tables.values()], ignore_index=True)
                booster = lgb.train(LIGHTGBM_PARAMS, lgb.Dataset(training[predictors], label=training[TOTAL]),
                                    num_boost_round=120)
                for channel, table in tables.items():
                    val = validation_rows(table, start, end)
                    first_open_target = start - (width - 1) * HOUR
                    ar = fit_log_ar(table.index, table[TOTAL].to_numpy(), first_open_target, lags=window_lags(width))
                    ar_prediction = predict_log_ar(ar, table.index, table[TOTAL].to_numpy(),
                                                   table.index.get_indexer(val.index), 1)[:, 0]
                    for name, prediction in [("direct_log_ar", ar_prediction),
                                             ("direct_lightgbm", booster.predict(val[predictors], num_threads=4)),
                                             ("same_hours_last_week", val.total_lag_168h.to_numpy())]:
                        if not np.isfinite(prediction).all():
                            raise ValueError(f"Nonfinite forecast for {bank}/{channel} in {month}.")
                        actual = val[TOTAL].to_numpy()
                        records.append(dict(month=month, window_hours=width, method=name, bank_id=bank,
                                            channel=channel, examples=len(actual), observed_volume=actual.sum(),
                                            abs_error=np.abs(actual - prediction).sum()))
                    if month == "october":
                        saved_ar.setdefault(str(width), {}).setdefault(bank, {})[channel] = ar
                        future = table.loc[[HISTORY_END]]
                        row = table.index.get_indexer(future.index)
                        examples.append(dict(issued_at=HISTORY_END.isoformat(), bank_id=bank, channel=channel,
                                             window_hours=width, direct_log_ar=predict_log_ar(
                                                 ar, table.index, table[TOTAL].to_numpy(), row, 1)[0, 0],
                                             direct_lightgbm=booster.predict(future[predictors], num_threads=4)[0]))
                if month == "october":
                    booster.save_model(str(destination / f"{bank}_{width}h.lgb.txt"))
    by_channel = pd.DataFrame(records)
    keys = ["month", "window_hours", "method"]
    totals = by_channel.groupby(keys, as_index=False).sum(numeric_only=True).assign(bank_id="ALL", channel="ALL")
    by_bank = by_channel.groupby([*keys, "bank_id"], as_index=False).sum(numeric_only=True).assign(channel="ALL")
    report = pd.concat([totals, by_bank, by_channel], ignore_index=True)
    for month, (filename, mapping) in COMPARATORS.items():
        previous = pd.read_csv(directory / filename)
        previous = previous.loc[previous.measure.eq("window_total") & previous.hours.isin(WIDTHS) &
                                previous.method.isin(mapping)].copy()
        previous = previous.rename(columns={"hours": "window_hours"}).assign(month=month)
        previous["method"] = previous.method.map(mapping)
        baseline = previous.loc[previous.method.eq("same_hours_last_week")]
        # Validate both the scored population and the errors of the shared benchmark.
        compare_on = ["month", "window_hours", "method", "bank_id", "channel"]
        expected = baseline.set_index(compare_on)[["examples", "observed_volume", "abs_error"]]
        actual = report.set_index(compare_on).loc[expected.index, expected.columns]
        np.testing.assert_allclose(actual, expected, rtol=1e-10)
        hourly_models = previous.loc[previous.method.ne("same_hours_last_week"), report.columns]
        report = pd.concat([report, hourly_models], ignore_index=True)
    september_log = pd.read_csv(directory / "seasonal_ar_input_trials_by_channel.csv")
    september_log = september_log.loc[
        september_log.month.eq("2026-09") & september_log.measure.eq("window_total") &
        september_log.method.eq("log_volume") & september_log.hours.isin(WIDTHS)
    ].rename(columns={"hours": "window_hours"}).assign(month="september", method="hourly_log_ar_sum")
    september_log = september_log[report.columns]
    log_all = september_log.groupby(keys, as_index=False).sum(numeric_only=True).assign(bank_id="ALL", channel="ALL")
    log_banks = september_log.groupby(["bank_id", *keys], as_index=False).sum(numeric_only=True).assign(channel="ALL")
    expected = totals.loc[totals.month.eq("september") & totals.method.eq("same_hours_last_week")]
    match = ["month", "window_hours"]
    counts = ["examples", "observed_volume"]
    np.testing.assert_allclose(log_all.set_index(match).loc[expected.set_index(match).index, counts],
                               expected.set_index(match)[counts], rtol=1e-10)
    report = pd.concat([report, log_all, log_banks, september_log], ignore_index=True)
    report["mae"] = report.abs_error / report.examples
    report["wape_pct"] = 100 * report.abs_error / report.observed_volume.where(report.observed_volume.gt(0))
    report.to_csv(destination / "window_scores.csv", index=False)
    pd.DataFrame(examples).to_csv(destination / "november_01_direct_forecasts.csv", index=False)
    (destination / "ar_models.json").write_text(json.dumps({
        "first_excluded_training_hour": TEST.isoformat(), "models": saved_ar,
    }, indent=2, allow_nan=False), encoding="utf-8")
    print(report.loc[report.bank_id.eq("ALL"), keys + ["examples", "mae", "wape_pct"]]
          .sort_values(keys).round(3).to_string(index=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--table-dir", type=Path, default=OUTPUT)
    compare(parser.parse_args().table_dir)
