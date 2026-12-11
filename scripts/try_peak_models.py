"""Compare prepared hourly tables for volume forecasts and peak alerts.

Run with the hourly-model virtual environment after building the hourly tables.
"""

import json
import math

import lightgbm as lgb
import numpy as np
import pandas as pd

from prepare_hourly import OUTPUT


DIRECTORY = OUTPUT
CALIBRATION = pd.Timestamp("2026-08-01T00:00:00+01:00")
KEYS = ["bank_id", "channel", "hour_start"]
TARGET = "target_tx_count"
WEEKLY = "volume_lag_168h"
PARAMS = dict(learning_rate=.08, num_leaves=31, seed=42, num_threads=4,
              deterministic=True, force_col_wise=True, verbosity=-1)
COUNTS = ["TP", "FP", "FN", "TN"]


def score_alerts(version, method, policy, bank, period, actual, predicted, cutoff=None):
    return dict(version=version, method=method, policy=policy, bank_id=bank, period=period,
                cutoff=cutoff, TP=np.count_nonzero(actual & predicted),
                FP=np.count_nonzero(~actual & predicted), FN=np.count_nonzero(actual & ~predicted),
                TN=np.count_nonzero(~actual & ~predicted))


def threshold_for_recall(actual, scores, minimum):
    """Use the highest cutoff that achieves the requested calibration recall."""
    positives = scores[actual]
    if not len(positives):
        raise ValueError("Calibration requires observed peak hours.")
    index = len(positives) - math.ceil(minimum * len(positives))
    return np.partition(positives, index)[index]


def compare():
    manifest = json.loads((DIRECTORY / "manifest.json").read_text(encoding="utf-8"))
    filters = [("split", "in", ["train", "validation"])]
    reference = pd.read_parquet(DIRECTORY / "v2_history.parquet", filters=filters,
                                columns=[*KEYS, TARGET, WEEKLY, "split"]).dropna(subset=[TARGET])
    historic = reference.loc[reference.hour_start.lt(CALIBRATION)]
    peaks = historic.groupby(["bank_id", "channel"])[TARGET].quantile(.95).rename("peak_threshold")
    reference = reference.join(peaks, on=["bank_id", "channel"]).set_index(KEYS).sort_index()
    reference["peak"] = reference[TARGET].gt(reference.peak_threshold)
    september = reference.loc[reference.split.eq("validation")].dropna(subset=[WEEKLY])
    august = reference.loc[reference.split.eq("train") &
                           (reference.index.get_level_values("hour_start") >= CALIBRATION)]
    alert_records, volume_records = [], []

    def record_volume(version, bank, observed, predicted):
        volume_records.append(dict(version=version, bank_id=bank, examples=len(observed),
                                   actual_volume=observed.sum(), abs_error=np.abs(observed - predicted).sum()))

    for bank, rows in september.groupby(level="bank_id"):
        record_volume("weekly_baseline", bank, rows[TARGET].to_numpy(float), rows[WEEKLY].to_numpy(float))
        alert_records.append(score_alerts("weekly_baseline", "weekly", "volume_threshold", bank, "september",
                                          rows.peak.to_numpy(), rows[WEEKLY].gt(rows.peak_threshold).to_numpy()))

    for version, inputs in manifest["model_features"].items():
        data = pd.read_parquet(DIRECTORY / f"{version}.parquet", filters=filters).set_index(KEYS).sort_index()
        for bank, rows in historic.groupby("bank_id"):
            fit = reference.loc[reference.index.get_level_values("hour_start") < CALIBRATION].xs(
                bank, level="bank_id", drop_level=False)
            cal = august.xs(bank, level="bank_id", drop_level=False)
            sep = september.xs(bank, level="bank_id", drop_level=False)
            x_train = data.loc[fit.index, inputs]
            x_eval = data.loc[cal.index.append(sep.index), inputs]
            for objective in ("poisson", "binary"):
                label = fit[TARGET].to_numpy(float) if objective == "poisson" else fit.peak.to_numpy(int)
                model = lgb.train(dict(PARAMS, objective=objective), lgb.Dataset(x_train, label=label),
                                  num_boost_round=120)
                predictions = model.predict(x_eval, num_threads=4)
                if not np.isfinite(predictions).all():
                    raise ValueError(f"Invalid {objective} predictions for {bank}.")
                aug_score, sep_score = np.split(predictions, [len(cal)])
                if objective == "poisson":
                    observed = sep[TARGET].to_numpy(float)
                    record_volume(version, bank, observed, sep_score)
                    alert_records.append(score_alerts(
                        version, objective, "volume_threshold", bank, "september", sep.peak.to_numpy(),
                        sep_score > sep.peak_threshold.to_numpy(float)))
                    # Calibrate an alert on the predicted volume as a fraction of the peak threshold.
                    aug_score = aug_score / cal.peak_threshold.to_numpy(float)
                    sep_score = sep_score / sep.peak_threshold.to_numpy(float)
                for minimum in (.90, .95):
                    cutoff = threshold_for_recall(cal.peak.to_numpy(), aug_score, minimum)
                    policy = f"august_recall_{minimum:.0%}"
                    for period, frame, scores in (("august", cal, aug_score), ("september", sep, sep_score)):
                        alert_records.append(score_alerts(version, objective, policy, bank, period,
                                                          frame.peak.to_numpy(), scores >= cutoff, cutoff))
        print(f"Finished {version}", flush=True)

    alerts = pd.DataFrame(alert_records)
    groups = ["version", "method", "policy", "period"]
    totals = alerts.groupby(groups, as_index=False)[COUNTS].sum().assign(bank_id="ALL")
    alerts = pd.concat([totals, alerts], ignore_index=True)
    alerts["accuracy_pct"] = 100 * (alerts.TP + alerts.TN) / alerts[COUNTS].sum(axis=1)
    alerts["recall_pct"] = 100 * alerts.TP / (alerts.TP + alerts.FN)
    alerts["precision_pct"] = 100 * alerts.TP / (alerts.TP + alerts.FP)
    alerts["false_positive_rate_pct"] = 100 * alerts.FP / (alerts.FP + alerts.TN)
    alerts.to_csv(DIRECTORY / "september_peak_models.csv", index=False)
    volume = pd.DataFrame(volume_records)
    totals = volume.drop(columns="bank_id").groupby("version", as_index=False).sum().assign(bank_id="ALL")
    volume = pd.concat([totals, volume], ignore_index=True)
    volume["mae"] = volume.abs_error / volume.examples
    volume["wape_pct"] = 100 * volume.abs_error / volume.actual_volume
    volume.to_csv(DIRECTORY / "september_peak_experiment_volume.csv", index=False)
    print(volume.query("bank_id == 'ALL'").round(2).to_string(index=False))
    print(alerts.query("bank_id == 'ALL' and period == 'september'").drop(
        columns=["bank_id", "period", "cutoff"]).round(2).to_string(index=False))


if __name__ == "__main__":
    compare()
