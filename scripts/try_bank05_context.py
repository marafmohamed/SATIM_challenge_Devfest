"""Compare one engineered context category with the BNK_05 input columns."""

import json

import lightgbm as lgb
import numpy as np
import pandas as pd

from try_peak_models import CALIBRATION, DIRECTORY, PARAMS, TARGET, WEEKLY, threshold_for_recall


CONTEXT = "recent_traffic_and_known_event"


def add_context(data):
    # Compare the latest closed hour to that hour's prior-week volume.
    # The table's weekly lag is for the target, so move it back one more hour.
    by_channel = data.groupby("channel")
    if not by_channel.hour_start.diff().dropna().eq(pd.Timedelta(hours=1)).all():
        raise ValueError("Context requires a continuous hourly grid.")
    recent = data.volume_lag_1h.to_numpy()
    reference = by_channel[WEEKLY].shift(1).to_numpy()
    tolerance = np.maximum(5, .25 * reference)
    change = recent - reference
    traffic = np.select(
        [np.isnan(change), change > tolerance, change < -tolerance],
        ["unknown", "busier", "quieter"],
        default="typical",
    )

    # Event flags in V3 already obey issue-time visibility and eligibility.
    flags = data.filter(regex=r"^(calendar|declared)_")
    any_declared = flags.filter(regex=r"^declared_(?!high_impact$)").gt(0).any(axis=1)
    any_calendar = flags.filter(regex=r"^calendar_(?!high_impact$|estimated$)").gt(0).any(axis=1)
    event = np.select(
        [data.declared_maintenance_ou_incident_planifie.gt(0), any_declared,
         data.calendar_ramadan.gt(0),
         data.calendar_fete_religieuse.gt(0) | data.calendar_jour_ferie_national.gt(0),
         data.calendar_salaires_pensions_prestations.gt(0), any_calendar],
        ["maintenance", "bank_event", "ramadan", "holiday", "salary_period", "other_calendar_event"],
        default="no_known_event",
    )
    data[CONTEXT] = pd.Categorical([f"{state} | {kind}" for state, kind in zip(traffic, event)])
    return data


def compare():
    source = DIRECTORY / "v3_lag72.parquet"
    filters = [("bank_id", "=", "BNK_05"), ("split", "in", ["train", "validation"])]
    data = add_context(pd.read_parquet(source, filters=filters).sort_values(["channel", "hour_start"]))
    data.to_parquet(DIRECTORY / "bank05_context_features.parquet", index=False, compression="zstd")
    feature_sets = json.loads((DIRECTORY / "manifest.json").read_text(encoding="utf-8"))["model_features"]
    v3 = feature_sets["v3_events"]
    rows = data.dropna(subset=[TARGET])
    train = rows.loc[rows.hour_start.lt(CALIBRATION)]
    august = rows.loc[rows.split.eq("train") & rows.hour_start.ge(CALIBRATION)]
    september = rows.loc[rows.split.eq("validation")].dropna(subset=[WEEKLY])
    evaluate = pd.concat([august, september])
    threshold = evaluate.channel.map(train.groupby("channel")[TARGET].quantile(.95)).to_numpy(float)
    observed = evaluate[TARGET].to_numpy(float)
    actual_peaks = observed > threshold
    n = len(august)
    summary = []
    for variant, columns in [
        ("v3_reference", v3),
        ("v3_plus_72h", v3 + ["volume_lag_72h"]),
        ("time_and_context", feature_sets["v1_time"] + [CONTEXT]),
        ("v3_plus_context", v3 + [CONTEXT]),
    ]:
        model = lgb.train(dict(PARAMS, objective="poisson"),
                          lgb.Dataset(train[columns], label=train[TARGET].to_numpy(float)),
                          num_boost_round=120)
        prediction = model.predict(evaluate[columns], num_threads=4)
        assert np.isfinite(prediction).all()
        ratio = prediction / threshold
        cutoff = threshold_for_recall(actual_peaks[:n], ratio[:n], .90)
        alerts = ratio[n:] >= cutoff
        peak = actual_peaks[n:]
        error = np.abs(prediction[n:] - observed[n:])
        index = model.feature_name().index(CONTEXT) if CONTEXT in columns else None
        summary.append(dict(variant=variant, inputs=len(columns), rows=len(error), mae=error.mean(),
                            wape_pct=100 * error.sum() / observed[n:].sum(),
                            recall_pct=100 * alerts[peak].mean(),
                            false_positive_rate_pct=100 * alerts[~peak].mean(),
                            context_splits=model.feature_importance()[index] if index is not None else None))
    report = pd.DataFrame(summary)
    report.to_csv(DIRECTORY / "september_bank05_context.csv", index=False)
    print(report.round(3).to_string(index=False))
    print("Contexts during fitting and evaluation")
    print(pd.concat([train[CONTEXT].value_counts().rename("train"),
                     september[CONTEXT].value_counts().rename("september")], axis=1).to_string())


if __name__ == "__main__":
    compare()
