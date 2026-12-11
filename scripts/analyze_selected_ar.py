"""Diagnose all 25 selected log-AR fits on the matched October evaluation cohort."""

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from prepare_hourly import OUTPUT, ROOT
from selected_forecasters import LABEL, OCTOBER, fit_log_ar, predict_log_ar


SEPTEMBER = pd.Timestamp("2026-09-01T00:00:00+01:00")
NOVEMBER = pd.Timestamp("2026-11-01T00:00:00+01:00")
KEYS = ["bank_id", "channel"]


def replay(hours, counts, model, start, stop):
    # Match the original holdout, including its common issue-time set for all horizons.
    issues = np.arange(hours.searchsorted(start), hours.searchsorted(stop) - 167)
    targets = issues[:, None] + np.arange(24)
    actual = counts[targets]
    paired = np.isfinite(actual) & np.isfinite(counts[targets - 168])
    return issues, actual, paired, predict_log_ar(model, hours, counts, issues, 24)


def describe_errors(frame, groups):
    result = frame.groupby(groups, as_index=False, dropna=False).agg(
        hours=("actual", "size"), volume=("actual", "sum"), mean_tx_count=("actual", "mean"),
        absolute_error=("abs_error", "sum"), mae=("abs_error", "mean"),
        mean_bias=("error", "mean"), signed_error=("error", "sum"))
    volume = result.volume.where(result.volume > 0)
    result["wape_pct"] = 100 * result.absolute_error / volume
    result["signed_bias_pct"] = 100 * result.signed_error / volume
    result["error_share_pct"] = 100 * result.absolute_error / frame.abs_error.sum()
    return result


def analyze(directory, data_dir):
    path = directory / "ar-diagnostics"
    manifest = json.loads((directory / "selected-models" / "manifest.json").read_text(encoding="utf-8"))
    cutoff = pd.Timestamp(manifest["training_cutoff_exclusive"])
    if cutoff != OCTOBER:
        raise ValueError("This diagnostic requires the fits saved with the October 1 cutoff.")
    source = pd.read_parquet(directory / "v3_events.parquet").sort_values([*KEYS, "hour_start"])
    events = [name for name in source if name.startswith(("calendar_", "declared_"))
              and name not in {"calendar_high_impact", "calendar_estimated", "declared_high_impact"}]
    counts = source.dropna(subset=[LABEL]).assign(month=lambda rows: rows.hour_start.dt.strftime("%Y-%m"))
    monthly = counts.groupby(["month", *KEYS], as_index=False)[LABEL].agg(
        observations="size", mean="mean", median="median", p95=lambda v: v.quantile(.95),
        std="std", zero_fraction=lambda v: v.eq(0).mean())
    rows, fits, calibrations = [], [], []

    for (bank, channel), series in source.groupby(KEYS):
        hours = pd.DatetimeIndex(series.hour_start)
        actual = series[LABEL].to_numpy(float)
        if not ((hours[1:] - hours[:-1]) == pd.Timedelta(hours=1)).all():
            raise ValueError(f"{bank}/{channel}: expected continuous hourly grid.")
        model = manifest["log_ar_by_bank"][bank][channel]
        before = hours < cutoff
        fit_actual = actual[before]
        changes = np.diff(fit_actual)
        movement_threshold = np.nanquantile(np.abs(changes), .90)
        peak_threshold = np.nanquantile(fit_actual, .95)
        fits.append(dict(bank_id=bank, channel=channel, observed_pre_october=int(np.isfinite(fit_actual).sum()),
                         pre_october_mean=np.nanmean(fit_actual), pre_october_p95=peak_threshold,
                         sharp_change_threshold=movement_threshold,
                         **{f"coefficient_lag_{lag}h": coefficient for lag, coefficient
                            in zip(model["lags"], model["coefficients"][1:])}))

        # Generate out-of-sample September predictions before observing October.
        september_model = fit_log_ar(hours, actual, SEPTEMBER)
        _, sep_y, sep_ok, sep_hat = replay(hours, actual, september_model, SEPTEMBER, cutoff)
        sep_actual, sep_pred = sep_y[sep_ok[:, 0], 0], sep_hat[sep_ok[:, 0], 0]
        bias_offset = np.median(sep_actual - sep_pred)
        scale = sep_actual.sum() / sep_pred.sum() if sep_pred.sum() > 0 else 1.
        issue, y, matched, forecast = replay(hours, actual, model, cutoff, NOVEMBER)

        for name, predicted in [("saved_ar", forecast),
                                ("september_additive_correction", np.maximum(0, forecast + bias_offset)),
                                ("september_volume_multiplier", forecast * scale)]:
            for width in (1, 24):
                keep = matched[:, :width].all(axis=1)
                observations = y[keep, :width].sum(axis=1)
                error = predicted[keep, :width].sum(axis=1) - observations
                calibrations.append(dict(bank_id=bank, channel=channel, method=name, width_hours=width,
                                         examples=keep.sum(), volume=observations.sum(),
                                         signed_error=error.sum(), absolute_error=np.abs(error).sum(),
                                         sep_additive_offset=bias_offset, sep_volume_multiplier=scale))

        keep = matched[:, 0]
        indexes = issue[keep]
        observed = y[keep, 0]
        estimate = forecast[keep, 0]
        previous = actual[indexes - 1]
        change = observed - previous
        event_hour = series.iloc[indexes][events].gt(0).any(axis=1).to_numpy()
        movement = np.select([np.isnan(change), change > movement_threshold, change < -movement_threshold],
                             ["previous_missing", "sharp_rise", "sharp_fall"], default="other")
        rows.append(pd.DataFrame(dict(bank_id=bank, channel=channel, hour_start=hours.take(indexes),
                                      clock_hour=hours.take(indexes).hour, actual=observed, predicted=estimate,
                                      previous=previous, change=change, movement=movement,
                                      peak=observed > peak_threshold, known_event=event_hour,
                                      error=estimate - observed, abs_error=np.abs(estimate - observed))))

    predictions = pd.concat(rows, ignore_index=True)
    fit_summary = (pd.DataFrame(fits).merge(describe_errors(predictions, KEYS), on=KEYS, validate="one_to_one")
                   .sort_values("absolute_error", ascending=False))
    october = counts.loc[counts.month.eq("2026-10")]
    volume = counts.groupby(KEYS, as_index=False)[LABEL].agg(all_observations="size", all_mean="mean").merge(
        october.groupby(KEYS, as_index=False)[LABEL].agg(oct_observations="size", oct_mean="mean"), on=KEYS)
    fit_summary = fit_summary.merge(volume, on=KEYS, validate="one_to_one")
    adjustments = pd.DataFrame(calibrations)
    metrics = adjustments.groupby(["method", "width_hours"], as_index=False)[
        ["examples", "volume", "signed_error", "absolute_error"]].sum()
    metrics["mae"] = metrics.absolute_error / metrics.examples
    metrics["wape_pct"] = 100 * metrics.absolute_error / metrics.volume
    metrics["signed_bias_pct"] = 100 * metrics.signed_error / metrics.volume
    labels = ["movement", "peak", "known_event", "clock_hour", "channel", "bank_id"]
    segments = pd.concat([describe_errors(predictions, [column]).rename(columns={column: "value"}).assign(
        segment=column) for column in labels], ignore_index=True)

    raw = pd.read_csv(data_dir / "transactions_hourly_train.csv", dtype=str, keep_default_na=False).drop_duplicates()
    raw_count = pd.to_numeric(raw.tx_count, errors="coerce")
    report = dict(distinct_source_rows_with_tx_count=int(raw_count.count()), source_row_mean=float(raw_count.mean()),
                  all_valid_hourly_targets=int(len(counts)), all_hourly_mean=float(counts[LABEL].mean()),
                  train_hourly_mean=float(counts.loc[counts.hour_start.lt(cutoff), LABEL].mean()),
                  october_valid_hourly_targets=int(len(october)), october_hourly_mean=float(october[LABEL].mean()),
                  matched_october_hourly_targets=int(len(predictions)), matched_october_mean=float(predictions.actual.mean()))
    path.mkdir(parents=True, exist_ok=True)
    for name, frame in [("fits", fit_summary), ("monthly_counts", monthly), ("error_segments", segments),
                        ("october_predictions", predictions), ("calibration_trials", metrics),
                        ("calibration_by_series", adjustments)]:
        frame.to_csv(path / f"{name}.csv", index=False)
    (path / "count_summary.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    print(metrics.round(3).to_string(index=False))
    print(f"Saved details for {len(fit_summary)} fits in {path}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--table-dir", type=Path, default=OUTPUT)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "student_pack_devFest")
    args = parser.parse_args()
    analyze(args.table_dir, args.data_dir)
