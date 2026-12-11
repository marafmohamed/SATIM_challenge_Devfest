"""Compare V3 with and without one extra next-hour volume feature."""

import argparse
import json

import lightgbm as lgb
import numpy as np
import pandas as pd

from try_peak_models import CALIBRATION, DIRECTORY, KEYS, PARAMS, TARGET, WEEKLY, threshold_for_recall


def compare(without_weekly=False):
    path = DIRECTORY / "v3_events.parquet"
    data = pd.read_parquet(path).sort_values(KEYS).reset_index(drop=True)
    groups = data.groupby(["bank_id", "channel"])
    if not groups.hour_start.diff().dropna().eq(pd.Timedelta(hours=1)).all():
        raise ValueError("A shift requires a continuous hourly grid in every bank/channel.")
    data["volume_lag_72h"] = groups[TARGET].shift(72).astype(float)

    # Verify the actual input is the same series exactly 72 hours ago.
    prior_keys = data[KEYS].assign(hour_start=data.hour_start - pd.Timedelta(hours=72))
    prior = data.set_index(KEYS)[TARGET].reindex(pd.MultiIndex.from_frame(prior_keys)).to_numpy(float)
    np.testing.assert_array_equal(data.volume_lag_72h.to_numpy(), prior)
    data.to_parquet(DIRECTORY / "v3_lag72.parquet", index=False, compression="zstd")

    features = json.loads((DIRECTORY / "manifest.json").read_text(encoding="utf-8"))["model_features"]["v3_events"]
    with_72 = features + ["volume_lag_72h"]
    variants = [("v3_reference", features), ("v3_plus_72h", with_72)]
    report_name = "september_lag72_comparison.csv"
    if without_weekly:
        short_history = [name for name in with_72 if name not in
                         {WEEKLY, "mean_previous_168h", "observed_previous_168h"}]
        only_lags = [name for name in short_history if name not in
                     {"mean_previous_24h", "observed_previous_24h"}]
        assert {name for name in only_lags if name.startswith("volume_lag_")} == {
            "volume_lag_1h", "volume_lag_24h", "volume_lag_72h"}
        variants = [
            ("v3_plus_72h", with_72),
            ("drop_weekly_lag_only", [name for name in with_72 if name != WEEKLY]),
            ("drop_all_weekly_history", short_history),
            ("only_1h_24h_72h_history", only_lags),
        ]
        report_name = "september_weekly_lag_ablation.csv"
        data[[*KEYS, "split", TARGET, *only_lags]].to_parquet(
            DIRECTORY / "v3_lag1_24_72_only.parquet", index=False, compression="zstd")
    reports = []
    for bank, all_rows in data.groupby("bank_id"):
        rows = all_rows.dropna(subset=[TARGET])
        training = rows.loc[rows.hour_start.lt(CALIBRATION)]
        august = rows.loc[rows.split.eq("train") & rows.hour_start.ge(CALIBRATION)]
        september = rows.loc[rows.split.eq("validation")].dropna(subset=[WEEKLY])
        evaluate = pd.concat([august, september])
        thresholds = training.groupby("channel")[TARGET].quantile(.95)
        threshold = evaluate.channel.map(thresholds).to_numpy(float)
        observed = evaluate[TARGET].to_numpy(float)
        peak = observed > threshold
        cutoff_index = len(august)
        for version, inputs in variants:
            model = lgb.train(dict(PARAMS, objective="poisson"),
                              lgb.Dataset(training[inputs], label=training[TARGET].to_numpy(float)),
                              num_boost_round=120)
            forecasts = model.predict(evaluate[inputs], num_threads=4)
            assert np.isfinite(forecasts).all()
            scores = forecasts / threshold
            cutoff = threshold_for_recall(peak[:cutoff_index], scores[:cutoff_index], .90)
            predicted_peak = scores[cutoff_index:] >= cutoff
            actual_peak = peak[cutoff_index:]
            error = np.abs(forecasts[cutoff_index:] - observed[cutoff_index:])
            reports.append(dict(bank_id=bank, version=version, examples=len(september),
                                actual_volume=observed[cutoff_index:].sum(), abs_error=error.sum(),
                                TP=np.count_nonzero(actual_peak & predicted_peak),
                                FP=np.count_nonzero(~actual_peak & predicted_peak),
                                FN=np.count_nonzero(actual_peak & ~predicted_peak),
                                TN=np.count_nonzero(~actual_peak & ~predicted_peak)))

    by_bank = pd.DataFrame(reports)
    total = by_bank.drop(columns="bank_id").groupby("version", as_index=False).sum().assign(bank_id="ALL")
    report = pd.concat([total, by_bank], ignore_index=True)
    report["mae"] = report.abs_error / report.examples
    report["wape_pct"] = 100 * report.abs_error / report.actual_volume
    report["recall_pct"] = 100 * report.TP / (report.TP + report.FN)
    report["false_positive_rate_pct"] = 100 * report.FP / (report.FP + report.TN)
    report.to_csv(DIRECTORY / report_name, index=False)
    print(report[["bank_id", "version", "examples", "mae", "wape_pct", "recall_pct",
                  "false_positive_rate_pct"]].round(3).to_string(index=False))
    print("Rows with a usable 72-hour lag:", data.volume_lag_72h.count(), "/", len(data))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--without-weekly", action="store_true", help="Compare the variants that remove weekly inputs.")
    compare(parser.parse_args().without_weekly)
