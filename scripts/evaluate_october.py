"""Replay October with fixed candidates and issue a first-week November forecast."""

import json

import lightgbm as lgb
import numpy as np
import pandas as pd

from compare_hourly_leads import pair_hours
from compare_time_series import DYNAMIC, HORIZONS, OCTOBER, SEPTEMBER, score
from try_peak_models import DIRECTORY, PARAMS, TARGET, threshold_for_recall
from try_seasonal_ar_inputs import CANDIDATES, forecast


NOVEMBER = pd.Timestamp("2026-11-01T00:00:00+01:00")
AR = [c for c in CANDIDATES if c.name in {"original_ar", "only_1h_24h_72h", "log_volume"}]


def predict_ar(series, start, stop):
    hours = pd.DatetimeIndex(series.hour_start)
    assert (hours[1:] - hours[:-1] == pd.Timedelta(hours=1)).all()
    observed = series[TARGET].to_numpy(float)
    issue = np.arange(hours.searchsorted(start), hours.searchsorted(stop) - HORIZONS[-1] + 1)
    targets = issue[:, None] + np.arange(HORIZONS[-1])
    weekly = observed[targets - 168]
    predictions = {c.name: forecast(observed, hours, start, issue, targets, c) for c in AR}
    predictions["weekly_baseline"] = weekly
    return hours.take(issue), observed[targets], weekly, predictions


def bank_models(bank, rows, short):
    manifest = json.loads((DIRECTORY / "manifest.json").read_text(encoding="utf-8"))
    time_cols = manifest["model_features"]["v1_time"]
    history_cols = [c for c in manifest["model_features"]["v2_history"] if c not in time_cols]
    shared_features = json.loads((DYNAMIC / "manifest.json").read_text(encoding="utf-8"))["predictors"]
    dedicated_features = [c for c in short if c not in {"bank_id", "channel", "hour_start", "split", TARGET}]

    def fit(train, features):
        train = train.dropna(subset=[TARGET])
        return lgb.train(dict(PARAMS, objective="poisson"),
                         lgb.Dataset(train[features], label=train[TARGET].to_numpy(float)),
                         num_boost_round=120)

    shared_prior = lgb.Booster(model_file=str(DYNAMIC / f"{bank}.lgb.txt"))
    september = pd.read_parquet(DYNAMIC / f"{bank}.parquet", filters=[("split", "=", "validation")])
    september = september.sort_values(["channel", "issued_at", "lead_hour"])
    september["estimate"] = shared_prior.predict(september[shared_features], num_threads=4)
    shifted = rows.assign(split=np.where(rows.hour_start.lt(OCTOBER), "train", "validation"))
    table = pd.concat([pair_hours(part, time_cols, history_cols) for _, part in shifted.groupby("channel")],
                      ignore_index=True)
    shared_october = fit(table.loc[table.split.eq("train")], shared_features)
    october = table.loc[table.split.eq("validation")].sort_values(["channel", "issued_at", "lead_hour"]).copy()
    october["estimate"] = shared_october.predict(october[shared_features], num_threads=4)

    prior_dedicated = fit(short.loc[short.hour_start.lt(SEPTEMBER)], dedicated_features)
    october_dedicated = fit(short.loc[short.hour_start.lt(OCTOBER)], dedicated_features)
    estimates = {}
    for start, validation, model in [(SEPTEMBER, september, prior_dedicated), (OCTOBER, october, october_dedicated)]:
        one_hour_rows = validation.loc[validation.lead_hour.eq(1)]
        keys = pd.MultiIndex.from_frame(one_hour_rows[["channel", "issued_at"]])
        inputs = short.set_index(["channel", "hour_start"]).loc[keys, dedicated_features]
        estimates[start] = (validation, pd.Series(model.predict(inputs, num_threads=4), index=keys))
    return estimates


def compare():
    source = pd.read_parquet(DIRECTORY / "v2_history.parquet")
    short = pd.read_parquet(DIRECTORY / "v3_lag1_24_72_only.parquet")
    if source.hour_start.max() != NOVEMBER - pd.Timedelta(hours=1):
        raise ValueError("Expected supplied observations to end on October 31 at 23:00.")
    reports, alerts, intervals, november = [], [], [], []
    for bank, rows in source.groupby("bank_id"):
        models = bank_models(bank, rows, short.loc[short.bank_id.eq(bank)])
        alert_rows = {SEPTEMBER: [], OCTOBER: []}
        for channel, series in rows.groupby("channel"):
            series = series.sort_values("hour_start").reset_index(drop=True)
            monthly = {}
            for start, stop in [(SEPTEMBER, OCTOBER), (OCTOBER, NOVEMBER)]:
                issues, actual, weekly, predictions = predict_ar(series, start, stop)
                shared, dedicated = models[start]
                other = shared.loc[shared.channel.eq(channel)]
                assert pd.DatetimeIndex(other.issued_at.drop_duplicates()).equals(issues)
                np.testing.assert_array_equal(other[TARGET].to_numpy(float).reshape(actual.shape), actual)
                predictions["shared_lightgbm"] = other.estimate.to_numpy().reshape(actual.shape)
                predictions["dedicated_1h_lightgbm"] = dedicated.xs(channel).loc[issues].to_numpy()[:, None]
                paired = np.isfinite(actual) & np.isfinite(weekly)
                peak_threshold = series.loc[series.hour_start.lt(start), TARGET].quantile(.95)
                for name, prediction in predictions.items():
                    if start == OCTOBER:
                        score(reports, bank, channel, name, np.nan_to_num(prediction) if name == "weekly_baseline"
                              else prediction, actual, paired)
                    keep = paired[:, 0]
                    alert_rows[start].append(pd.DataFrame({
                        "method": name, "peak": actual[keep, 0] > peak_threshold,
                        "ratio": prediction[keep, 0] / peak_threshold,
                    }))
                    for width in HORIZONS:
                        if prediction.shape[1] < width:
                            continue
                        usable = paired[:, :width].all(axis=1)
                        y = actual[usable, :width].sum(axis=1)
                        monthly[start, name, width] = (y, prediction[usable, :width].sum(axis=1))

            # Use September residuals to set interval offsets, then evaluate October.
            for (start, name, width), (actual, prediction) in monthly.items():
                if start != OCTOBER:
                    continue
                past, past_prediction = monthly[SEPTEMBER, name, width]
                q05, q95 = np.quantile(past - past_prediction, [.05, .95])
                lower = np.maximum(0, prediction + q05)
                upper = np.maximum(0, prediction + q95)
                intervals.append(dict(bank_id=bank, channel=channel, method=name, hours=width,
                                      examples=len(actual), covered=int(((actual >= lower) & (actual <= upper)).sum()),
                                      total_width=(upper - lower).sum()))

            # The November export has one fixed issue and seven forecast days.
            # Missing November targets stay missing throughout construction.
            future_hours = pd.date_range(NOVEMBER, periods=168, freq="h")
            history_and_future = pd.concat([
                series[["hour_start", TARGET]], pd.DataFrame({"hour_start": future_hours, TARGET: np.nan}),
            ], ignore_index=True)
            _, _, _, predictions = predict_ar(history_and_future, NOVEMBER, NOVEMBER + pd.Timedelta(days=7))
            for name, prediction in predictions.items():
                november.extend(dict(issued_at=NOVEMBER.isoformat(), hour_start=hour.isoformat(),
                                     lead_hour=i + 1, bank_id=bank, channel=channel, method=name,
                                     forecast=estimate)
                                for i, (hour, estimate) in enumerate(zip(future_hours, prediction[0])))

        before = pd.concat(alert_rows[SEPTEMBER], ignore_index=True)
        after = pd.concat(alert_rows[OCTOBER], ignore_index=True)
        for method, test in after.groupby("method"):
            calibration = before.loc[before.method.eq(method)]
            cutoff = threshold_for_recall(calibration.peak.to_numpy(), calibration.ratio.to_numpy(), .90)
            predicted = test.ratio.ge(cutoff)
            alerts.append(dict(bank_id=bank, method=method, cutoff=cutoff,
                               TP=(predicted & test.peak).sum(), FP=(predicted & ~test.peak).sum(),
                               FN=(~predicted & test.peak).sum(), TN=(~predicted & ~test.peak).sum()))
        print(f"Scored October and generated November forecasts for {bank}.", flush=True)

    channel_scores = pd.DataFrame(reports)
    keys = ["method", "measure", "hours"]
    totals = channel_scores.groupby(keys, as_index=False).sum(numeric_only=True).assign(bank_id="ALL", channel="ALL")
    assert totals.groupby(["measure", "hours"]).examples.nunique().eq(1).all()
    by_bank = channel_scores.groupby(["bank_id", *keys], as_index=False).sum(numeric_only=True).assign(channel="ALL")
    report = pd.concat([totals, by_bank, channel_scores], ignore_index=True)
    report["mae"] = report.abs_error / report.examples
    report["wape_pct"] = 100 * report.abs_error / report.observed_volume.where(report.observed_volume.ne(0))
    report.to_csv(DIRECTORY / "october_holdout_scores.csv", index=False)
    per_bank_alerts = pd.DataFrame(alerts)
    alert_totals = per_bank_alerts.drop(columns=["bank_id", "cutoff"]).groupby(
        "method", as_index=False).sum(numeric_only=True).assign(bank_id="ALL")
    alert_report = pd.concat([alert_totals, per_bank_alerts], ignore_index=True)
    alert_report["recall_pct"] = 100 * alert_report.TP / (alert_report.TP + alert_report.FN)
    alert_report["precision_pct"] = 100 * alert_report.TP / (alert_report.TP + alert_report.FP)
    alert_report["false_positive_rate_pct"] = 100 * alert_report.FP / (alert_report.FP + alert_report.TN)
    alert_report["accuracy_pct"] = 100 * (alert_report.TP + alert_report.TN) / alert_report[["TP", "FP", "FN", "TN"]].sum(axis=1)
    alert_report.to_csv(DIRECTORY / "october_holdout_alerts.csv", index=False)
    by_channel = pd.DataFrame(intervals)
    ranges = by_channel.groupby(["method", "hours"], as_index=False).sum(numeric_only=True)
    ranges["coverage_pct"] = 100 * ranges.covered / ranges.examples
    ranges["mean_width"] = ranges.total_width / ranges.examples
    ranges.to_csv(DIRECTORY / "october_holdout_intervals.csv", index=False)
    pd.DataFrame(november).to_csv(DIRECTORY / "november_01_to_07_forecasts.csv", index=False)
    print(report.query("bank_id == 'ALL' and measure == 'window_total'").pivot(
        index="method", columns="hours", values="wape_pct").round(3).to_string())
    print(alert_totals.to_string(index=False))


if __name__ == "__main__":
    compare()
