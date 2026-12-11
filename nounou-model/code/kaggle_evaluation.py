"""Shared chronological scoring for the SATIM hourly forecast benchmark."""

import json
from pathlib import Path

import numpy as np
import pandas as pd


TIME_ZONE = "Africa/Algiers"
HOUR = pd.Timedelta(hours=1)
LEADS = (1, 24, 168)
PERIODS = {
    "validation": ("2026-09-01", "2026-10-01"),
    "test": ("2026-10-01", "2026-11-01"),
}
MODEL_PREDICTIONS = {
    "seasonal_naive": "seasonal_naive_prediction",
    "shared_hgb": "shared_hgb_prediction",
    "per_horizon_lgbm": "per_horizon_lgbm_prediction",
}
BASELINE = MODEL_PREDICTIONS["seasonal_naive"]
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
ROW_KEY = ["issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel"]


def _period(split):
    return tuple(pd.Timestamp(day, tz=TIME_ZONE) for day in PERIODS[split])


def _comparable_rows(frame, split):
    start, stop = _period(split)
    selected = frame.loc[frame["split"].eq(split) & frame["lead_hours"].isin(LEADS)].copy()
    for column in ("issued_at", "timestamp_hour"):
        if not isinstance(selected[column].dtype, pd.DatetimeTZDtype):
            raise ValueError(f"{column} must contain timezone-aware timestamps.")
        selected[column] = selected[column].dt.tz_convert(TIME_ZONE)
        if not (selected[column].ge(start) & selected[column].lt(stop)).all():
            raise ValueError(f"{column} contains values outside the {split} period.")
    expected_target = selected["issued_at"] + pd.to_timedelta(selected["lead_hours"] - 1, unit="h")
    if not selected["timestamp_hour"].eq(expected_target).all():
        raise ValueError("Target hour does not match the issue time and lead.")
    if selected.duplicated(ROW_KEY).any():
        raise ValueError(f"Duplicate forecast rows in {split}.")

    scored = {}
    coverage = []
    for lead in LEADS:
        rows = selected.loc[selected["lead_hours"].eq(lead)]
        known_target = np.isfinite(rows["target_tx_count"])
        comparable = rows.loc[known_target & np.isfinite(rows[BASELINE])].copy()
        if comparable.empty:
            raise ValueError(f"No comparable rows in {split} at +{lead}h.")
        counts = comparable[["target_tx_count", "usual_tx_count", *MODEL_PREDICTIONS.values()]]
        values = counts.to_numpy(dtype=np.float64)
        if not np.isfinite(values).all() or (values < 0).any():
            raise ValueError(f"Expected finite, nonnegative counts and predictions in {split} at +{lead}h.")
        comparable["peak_cutoff"] = np.maximum(25.0, 1.35 * comparable["usual_tx_count"].astype(float))
        coverage.append({
            "split": split,
            "lead_hours": lead,
            "available_rows": len(rows),
            "missing_target_rows": int((~known_target).sum()),
            "missing_baseline_on_observed_rows": int(known_target.sum()) - len(comparable),
            "scored_rows": len(comparable),
            "first_scored_target": comparable["timestamp_hour"].min().isoformat(),
            "last_scored_target": comparable["timestamp_hour"].max().isoformat(),
        })
        scored[lead] = comparable
    return scored, coverage


def _division(numerator, denominator):
    return float(numerator / denominator) if denominator else None


def _mean(values):
    return float(values.mean()) if values.size else None


def _interval_offsets(validation):
    offsets = {}
    for lead, rows in validation.items():
        actual = rows["target_tx_count"].to_numpy(dtype=np.float64)
        for model, column in MODEL_PREDICTIONS.items():
            lower, upper = np.quantile(actual - rows[column].to_numpy(dtype=np.float64), [0.1, 0.9])
            offsets[(lead, model)] = (min(0.0, float(lower)), max(0.0, float(upper)))
    return offsets


def _score(rows, column, offsets):
    actual = rows["target_tx_count"].to_numpy(dtype=np.float64)
    prediction = rows[column].to_numpy(dtype=np.float64)
    usual = rows["usual_tx_count"].to_numpy(dtype=np.float64)
    cutoff = rows["peak_cutoff"].to_numpy(dtype=np.float64)
    error = prediction - actual
    actual_peak = actual > cutoff
    forecast_peak = prediction > cutoff
    true_positive = int((forecast_peak & actual_peak).sum())
    false_positive = int((forecast_peak & ~actual_peak).sum())
    positive_count = int(actual_peak.sum())
    negative_count = len(rows) - positive_count
    alert_count = int(forecast_peak.sum())
    lower = np.maximum(0.0, prediction + offsets[0])
    upper = prediction + offsets[1]
    covered = (actual >= lower) & (actual <= upper)
    mse = _mean(np.square(error))

    return {
        "n": len(rows),
        "mae": _mean(np.abs(error)),
        "rmse": float(np.sqrt(mse)) if mse is not None else None,
        "wape_pct": _division(100 * np.abs(error).sum(), actual.sum()),
        "mean_error": _mean(error),
        "mean_actual_tx_count": _mean(actual),
        "mean_forecast_tx_count": _mean(prediction),
        "mean_usual_tx_count": _mean(usual),
        "actual_peak_hours": positive_count,
        "actual_nonpeak_hours": negative_count,
        "predicted_peak_hours": alert_count,
        "true_positive_hours": true_positive,
        "false_positive_hours": false_positive,
        "false_negative_hours": positive_count - true_positive,
        "true_negative_hours": negative_count - false_positive,
        "peak_recall": _division(true_positive, positive_count),
        "peak_precision": _division(true_positive, alert_count),
        "peak_f1": _division(2 * true_positive, alert_count + positive_count),
        "false_alarm_rate": _division(false_positive, negative_count),
        "observed_below_usual_hours": int((actual < usual).sum()),
        "forecast_below_usual_hours": int((prediction < usual).sum()),
        "interval_coverage": _mean(covered),
        "interval_mean_width": _mean(upper - lower),
    }


def _read_labels(path):
    labels = pd.read_csv(path, dtype=str, keep_default_na=False)
    for column in ("start_datetime", "end_datetime"):
        labels[column] = pd.to_datetime(labels[column], utc=True).dt.tz_convert(TIME_ZONE)
    if labels["label_id"].duplicated().any() or not labels["start_datetime"].lt(labels["end_datetime"]).all():
        raise ValueError("Peak labels must have unique IDs and positive intervals.")
    return labels


def _label_slices(rows, labels, split, lead, offsets):
    start, stop = _period(split)
    in_period = labels.loc[labels["start_datetime"].lt(stop) & labels["end_datetime"].gt(start)]
    target_start = rows["timestamp_hour"]
    target_end = target_start + HOUR
    by_type = []
    by_window = []

    for label_type in sorted(labels["label_type"].unique()):
        subset = in_period.loc[in_period["label_type"].eq(label_type)]
        members = np.zeros(len(rows), dtype=bool)
        windows_with_rows = 0
        for label in subset.itertuples(index=False):
            overlap = (
                target_start.lt(label.end_datetime)
                & target_end.gt(label.start_datetime)
                & rows["channel"].eq(label.channel)
            )
            if label.bank_id:
                overlap &= rows["bank_id"].eq(label.bank_id)
            window_rows = rows.loc[overlap]
            windows_with_rows += int(not window_rows.empty)
            members |= overlap.to_numpy()
            by_window.append({
                "split": split,
                "lead_hours": lead,
                "label_id": label.label_id,
                "label_type": label_type,
                "bank_id": label.bank_id or None,
                "scope": "bank" if label.bank_id else "national",
                "channel": label.channel,
                "linked_event_id": label.linked_event_id or None,
                "start_datetime": label.start_datetime.isoformat(),
                "end_datetime": label.end_datetime.isoformat(),
                "scored_rows": len(window_rows),
                "metrics_by_model": {
                    model: _score(window_rows, column, offsets[(lead, model)])
                    for model, column in MODEL_PREDICTIONS.items()
                },
            })
        type_rows = rows.iloc[members]
        by_type.extend({
            "split": split,
            "lead_hours": lead,
            "model": model,
            "label_type": label_type,
            "labeled_windows_in_period": len(subset),
            "labeled_windows_with_scored_hours": windows_with_rows,
            **_score(type_rows, column, offsets[(lead, model)]),
        } for model, column in MODEL_PREDICTIONS.items())

    return by_type, by_window


def evaluate_predictions(frame: pd.DataFrame, labels_path: Path) -> dict:
    """Evaluate validation and October anchors from the trainer's predictions."""
    validation, validation_coverage = _comparable_rows(frame, "validation")
    test, test_coverage = _comparable_rows(frame, "test")
    offsets = _interval_offsets(validation)
    labels = _read_labels(labels_path)
    metrics = []
    by_weekday = []
    by_label_type = []
    by_label_window = []

    for split, by_lead in (("validation", validation), ("test", test)):
        for lead, rows in by_lead.items():
            local_weekday = rows["timestamp_hour"].dt.dayofweek
            for model, column in MODEL_PREDICTIONS.items():
                band = offsets[(lead, model)]
                identifiers = {"split": split, "lead_hours": lead, "model": model}
                metrics.append({
                    **identifiers,
                    **_score(rows, column, band),
                    "calibrated_lower_offset_tx": band[0],
                    "calibrated_upper_offset_tx": band[1],
                })
                for day_index, weekday in enumerate(WEEKDAYS):
                    day_rows = rows.loc[local_weekday.eq(day_index)]
                    by_weekday.append({**identifiers, "weekday": weekday, **_score(day_rows, column, band)})
            types, windows = _label_slices(rows, labels, split, lead, offsets)
            by_label_type.extend(types)
            by_label_window.extend(windows)

    return {
        "protocol": {
            "time_zone": TIME_ZONE,
            "lead_hours": list(LEADS),
            "split_bounds_inclusive_start_exclusive_end": PERIODS,
            "jury_reserved_month": "2026-11",
            "baseline": "Observed count exactly 168 hours before target start for the same bank and channel.",
            "common_rows": "Observed target and exact baseline both present. Every model scores on these same rows.",
            "peak_cutoff": "max(25, 1.35 × usual_tx_count) fixed before October scoring. This is the benchmark alert policy.",
            "usual_tx_count": "Median of available counts from the previous four matching weekly hours as of issuance.",
            "peak_detection": "Observed and predicted counts must each strictly exceed the same row cutoff to be classified as peaks.",
            "false_alarm_rate": "False positives divided by all observed non-peak hours.",
            "label_slices": "Retrospective window annotations. Match positive overlap with the half-open interval and the same channel. An empty bank is national. Count each row once within each label type.",
            "uncertainty": "Nominal 80% bands use September residual 10th/90th percentiles by model and lead. The bands include the point forecast and start at zero or above. October coverage is empirical.",
            "wape_pct": "100 × total absolute error divided by total observed transactions. Zero denominators are undefined.",
        },
        "coverage": validation_coverage + test_coverage,
        "metrics": metrics,
        "weekday_metrics": by_weekday,
        "label_type_metrics": by_label_type,
        "label_window_metrics": by_label_window,
    }


def _markdown(results):
    def display(value, scale=1.0):
        return "—" if value is None else f"{value * scale:.2f}"

    lines = [
        "# SATIM October benchmark",
        "",
        "All three candidates use the same observed rows with an exact same-hour-last-week baseline.",
        "September supplies the residual offsets for the prediction bands. October supplies the held-out scores.",
        "",
        "| Lead | Model | Scored hours | MAE | RMSE | WAPE (%) | Peak recall (%) | False-alarm rate (%) | Interval coverage (%) |",
        "| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for row in results["metrics"]:
        if row["split"] != "test":
            continue
        lines.append(
            f"| +{row['lead_hours']}h | {row['model']} | {row['n']:,} | {display(row['mae'])} | "
            f"{display(row['rmse'])} | {display(row['wape_pct'])} | {display(row['peak_recall'], 100)} | "
            f"{display(row['false_alarm_rate'], 100)} | {display(row['interval_coverage'], 100)} |"
        )
    lines.extend([
        "",
        "A peak requires a count strictly above the larger of 25 transactions and 135% of usual volume.",
        "This fixed benchmark rule applies to both the forecast and observed count. Recall uses all observed",
        "peak hours as the denominator. The false-alarm rate uses all observed non-peak hours.",
        "",
        "The JSON contains comparable coverage at each lead, local weekday scores, and separate scores on",
        "known event, maintenance, and downturn windows. Those annotations describe windows. The hourly",
        "peak truth inside them comes from observed transaction counts.",
        "",
    ])
    return "\n".join(lines)


def evaluate_benchmark(predictions_path: Path, labels_path: Path, output_dir: Path) -> dict:
    """Read predictions and write the shared machine-readable and Markdown reports."""
    results = evaluate_predictions(pd.read_parquet(predictions_path), labels_path)
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "benchmark_evaluation.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )
    pd.DataFrame(results["metrics"]).to_csv(output_dir / "benchmark_metrics.csv", index=False)
    (output_dir / "benchmark_report.md").write_text(_markdown(results), encoding="utf-8")
    return results
