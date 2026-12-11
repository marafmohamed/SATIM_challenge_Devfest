"""Test salary and maintenance notice on next-hour ATM and mobile forecasts."""

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from ar_event_features import CHANNELS, COLUMNS, PHASES, event_notice, narrow_salary_notice, read_event_tables
from prepare_hourly import HOUR, OUTPUT, ROOT
from selected_forecasters import LABEL, OCTOBER, fit_log_ar, predict_log_ar


MONTHS = pd.date_range("2025-05-01T00:00:00+01:00", "2026-11-01T00:00:00+01:00", freq="MS")
REPLAY_MONTHS = ("2026-07", "2026-08", "2026-09", "2026-10")
EXTRA_CHECK_MONTHS = ("2026-05", "2026-06")


def monthly_replay(series, phase_codes):
    hours = pd.DatetimeIndex(series.hour_start)
    count = series[LABEL].to_numpy(float)
    if not ((hours[1:] - hours[:-1]) == HOUR).all():
        raise ValueError("AR lags require a continuous hourly grid.")
    blocks = []
    for start, end in zip(MONTHS, MONTHS[1:]):
        if start - hours[0] < pd.Timedelta(days=28):
            continue
        model = fit_log_ar(hours, count, start)
        indexes = np.arange(hours.searchsorted(start), hours.searchsorted(end))
        indexes = indexes[np.isfinite(count[indexes])]
        base = predict_log_ar(model, hours, count, indexes, 1)[:, 0]
        rows = pd.DataFrame(dict(month=start.strftime("%Y-%m"), hour_start=hours.take(indexes),
                                 observed=count[indexes], saved_ar=base))
        for col, name in enumerate(COLUMNS):
            rows[name] = np.asarray(PHASES)[phase_codes[indexes, col]]
        blocks.append(rows)
    return pd.concat(blocks, ignore_index=True)


def adjustments(frame):
    """Learn robust count corrections from earlier rolling forecast errors only."""
    residual = np.log1p(frame.observed) - np.log1p(frame.saved_ar)
    result = {}
    for column in COLUMNS:
        active = ~frame[column].isin(["none", "before"])
        result[column, "active"] = float(residual[active].median()) if active.any() else 0.
        # The first six buckets share one estimate to avoid fitting a single onset observation.
        groups = frame[column].replace({"onset": "first_six"})
        for phase in ("before", "first_six", "later"):
            selected = groups.eq(phase)
            result[column, phase] = float(residual[selected].median()) if selected.any() else 0.
    return result


def compare(directory, data_dir):
    source = pd.read_parquet(directory / "v2_history.parquet", filters=[("channel", "in", CHANNELS)])
    hours = pd.DatetimeIndex(source.hour_start.unique()).sort_values()
    tables = read_event_tables(data_dir)
    masks, ids = event_notice(tables, hours, source.bank_id.unique().tolist())
    predictions, samples, frozen = [], [], {}
    for pair, series in source.sort_values("hour_start").groupby(["bank_id", "channel"]):
        selected = hours.get_indexer(pd.DatetimeIndex(series.hour_start))
        replay = monthly_replay(series, masks[pair][selected])
        for month in (*EXTRA_CHECK_MONTHS, *REPLAY_MONTHS):
            earlier = replay.loc[replay.month.lt(month)]
            current = replay.loc[replay.month.eq(month)].copy()
            weights = adjustments(earlier)
            if month == OCTOBER.strftime("%Y-%m"):
                frozen.setdefault(pair[0], {})[pair[1]] = weights["salary_phase", "first_six"]
            for i, column in enumerate(COLUMNS):
                event_hours = hours.get_indexer(pd.DatetimeIndex(current.loc[
                    ~current[column].isin(["none", "before"]), "hour_start"]))
                distinct = set().union(*(ids[pair].get((pos, i), set()) for pos in event_hours))
                training_hours = hours.get_indexer(pd.DatetimeIndex(earlier.loc[
                    ~earlier[column].isin(["none", "before"]), "hour_start"]))
                training_events = set().union(*(ids[pair].get((pos, i), set()) for pos in training_hours))
                samples.append(dict(bank_id=pair[0], channel=pair[1], month=month, event_type=column,
                                    calibration_events=len(training_events), evaluation_events=len(distinct),
                                    evaluation_event_hours=len(event_hours)))
            active_shift = np.zeros(len(current))
            phase_shift = np.zeros(len(current))
            for column in COLUMNS:
                active = ~current[column].isin(["none", "before"])
                active_shift += active.to_numpy() * weights[column, "active"]
                phases = current[column].replace({"onset": "first_six"})
                phase_shift += phases.map({phase: weights.get((column, phase), 0.) for phase in PHASES}).to_numpy()
            current["active_notice"] = np.maximum(0, np.expm1(np.log1p(current.saved_ar) + active_shift))
            current["phased_notice"] = np.maximum(0, np.expm1(np.log1p(current.saved_ar) + phase_shift))
            current["salary_hours_2_to_6_only"] = narrow_salary_notice(
                current.saved_ar, current.salary_phase, weights["salary_phase", "first_six"])
            predictions.append(current.assign(bank_id=pair[0], channel=pair[1]))

    frame = pd.concat(predictions, ignore_index=True)
    metrics = []
    for month, period in [*frame.groupby("month"), ("all", frame.loc[frame.month.isin(REPLAY_MONTHS)]),
                          ("may_june", frame.loc[frame.month.isin(EXTRA_CHECK_MONTHS)])]:
        salary, maintenance = period.salary_phase, period.maintenance_phase
        groups = {"all": np.ones(len(period), dtype=bool),
                  "salary_first_hour": salary.eq("onset"),
                  "salary_first_six": salary.isin(["onset", "first_six"]),
                  "salary_hours_two_to_six": salary.eq("first_six"),
                  "salary_before": salary.eq("before"),
                  "salary_later": salary.eq("later"),
                  "maintenance_first_hour": maintenance.eq("onset"),
                  "maintenance_active": ~maintenance.isin(["none", "before"]),
                  "neither_notice": salary.eq("none") & maintenance.eq("none")}
        for segment, mask in groups.items():
            subset = period.loc[mask]
            if subset.empty:
                continue
            for model in ("saved_ar", "active_notice", "phased_notice", "salary_hours_2_to_6_only"):
                difference = subset[model] - subset.observed
                volume = subset.observed.sum()
                metrics.append(dict(month=month, segment=segment, model=model, hours=len(subset),
                                    mae=difference.abs().mean(), wape_pct=100 * difference.abs().sum() / volume
                                    if volume > 0 else np.nan, bias=difference.mean()))
    report = pd.DataFrame(metrics)
    output = directory / "ar-event-notice"
    output.mkdir(parents=True, exist_ok=True)
    report.to_csv(output / "scores.csv", index=False)
    frame.to_csv(output / "hourly_predictions.csv", index=False)
    pd.DataFrame(samples).to_csv(output / "event_support.csv", index=False)
    (output / "salary_adjustments.json").write_text(json.dumps({
        "calibration_cutoff_exclusive": OCTOBER.isoformat(),
        "log_shift_by_bank_and_channel": frozen,
    }, indent=2, allow_nan=False), encoding="utf-8")
    print(report.round(3).to_string(index=False))
    print(f"Saved event notice results in {output}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--table-dir", type=Path, default=OUTPUT)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "student_pack_devFest")
    args = parser.parse_args()
    compare(args.table_dir, args.data_dir)
