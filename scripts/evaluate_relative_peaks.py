"""Replay the October models under historical mean, P95 and time-of-week peak rules."""

import argparse
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from compare_hourly_leads import LABEL, MAX_LEAD, build_lead_rows
from prepare_hourly import HOUR, HISTORY_END, OUTPUT, PEAK_MEAN_MULTIPLIER, ROOT, TEST
from selected_forecasters import predict_log_ar


LEADS = (1, 24, 168)
MODELS = ("log_ar", "weekly_lightgbm", "same_hour_last_week")


def typical_volume(counts, issues, targets):
    """Median from up to eight completed same-hour week lags, with three required."""
    locations = targets[:, None] - 168 * np.arange(1, 9)
    available = (locations >= 0) & (locations < issues[:, None])
    previous = np.where(available, counts[np.maximum(0, locations)], np.nan)
    enough = np.isfinite(previous).sum(axis=1) >= 3
    medians = np.full(len(targets), np.nan)
    medians[enough] = np.nanmedian(previous[enough], axis=1)
    return medians


def replay_series(series, channel_model, booster, manifest):
    series = series.sort_values("hour_start").reset_index(drop=True)
    hours = pd.DatetimeIndex(series.hour_start)
    if hours[-1] != HISTORY_END - HOUR or not (hours[1:] - hours[:-1] == HOUR).all():
        raise ValueError("Expected continuous series through October 31.")
    counts = series[LABEL].to_numpy(float)
    cutoff = hours.searchsorted(TEST)
    history = counts[:cutoff]
    positions = np.arange(cutoff, len(hours))
    leads = np.tile(LEADS, len(positions))
    issues = np.repeat(positions, len(LEADS))
    keep = issues + leads - 1 < len(hours)
    issues, leads = issues[keep], leads[keep]
    targets = issues + leads - 1
    inputs = build_lead_rows(series, hours, issues, leads, manifest["time_columns"], manifest["history_columns"])

    # Pad timestamps for the AR recursion. Observed October values after issuance
    # are present only for scoring, since predict_log_ar reads history before issue.
    padding = pd.date_range(HISTORY_END, periods=MAX_LEAD - 1, freq="h")
    ar = predict_log_ar(channel_model, hours.append(padding),
                        np.pad(counts, (0, len(padding)), constant_values=np.nan), positions, MAX_LEAD)
    return pd.DataFrame(dict(
        bank_id=inputs.bank_id, channel=inputs.channel, issue_hour=hours.take(issues),
        target_hour=hours.take(targets), lead_hour=leads, actual=counts[targets],
        typical=typical_volume(counts, issues, targets),
        p95=np.nanquantile(history, .95),
        mean_peak_threshold=PEAK_MEAN_MULTIPLIER * np.nanmean(history),
        log_ar=ar[issues - positions[0], leads - 1],
        weekly_lightgbm=booster.predict(inputs[manifest["weekly_predictors"]], num_threads=4),
        same_hour_last_week=counts[targets - 168],
    ))


def score(rows, bank, lead):
    eligible = rows.actual.notna() & rows.typical.gt(0) & rows.same_hour_last_week.notna()
    matched = rows.loc[eligible]
    results = []
    for rule, threshold, compare in (
        ("relative_25pct", 1.25 * matched.typical, pd.Series.ge),
        ("historical_p95", matched.p95, pd.Series.gt),
        ("historical_mean_30pct", matched.mean_peak_threshold, pd.Series.gt),
    ):
        actual = compare(matched.actual, threshold)
        for model in MODELS:
            announced = compare(matched[model], threshold)
            results.append(dict(bank_id=bank, lead_hour=lead, rule=rule, model=model,
                                available_hours=len(rows), scored_hours=len(matched),
                                TP=int((actual & announced).sum()), FP=int((~actual & announced).sum()),
                                FN=int((actual & ~announced).sum()), TN=int((~actual & ~announced).sum())))
    return results


def score_labels(frame, source, data_dir):
    """Check peak-labeled windows separately, using national curves for national labels."""
    labels = pd.read_csv(data_dir / "peak_labels_train.csv", keep_default_na=False, encoding="utf-8-sig")
    hourly = frame.loc[frame.lead_hour.eq(1)]
    results = []
    for label in labels.loc[labels.label_type.str.startswith("pic_")].itertuples(index=False):
        start, end = pd.Timestamp(label.start_datetime), pd.Timestamp(label.end_datetime)
        if end <= TEST or start >= HISTORY_END:
            continue
        channel_rows = hourly.loc[hourly.channel.eq(label.channel)]
        if label.bank_id:
            scoped = channel_rows.loc[channel_rows.bank_id.eq(label.bank_id)].set_index("target_hour")
        else:
            scoped = channel_rows.groupby("target_hour")[["actual", *MODELS]].sum(min_count=source.bank_id.nunique())
            history = source.loc[source.channel.eq(label.channel)].pivot(
                index="hour_start", columns="bank_id", values=LABEL)
            national = history.sum(axis=1, min_count=source.bank_id.nunique()).astype(float)
            pos = national.index.get_indexer(scoped.index)
            scoped["typical"] = typical_volume(national.to_numpy(), pos, pos)
        within = scoped.loc[(scoped.index < end) & (scoped.index + HOUR > start)]
        within = within.loc[within.actual.notna() & within.typical.gt(0) & within.same_hour_last_week.notna()]
        if within.empty:
            continue
        peak = within.actual.ge(1.25 * within.typical)
        peak_hour = within.actual.idxmax()
        for model in MODELS:
            alert = within[model].ge(1.25 * within.typical)
            results.append(dict(label_id=label.label_id, bank_id=label.bank_id or "NATIONAL",
                                channel=label.channel, method=model, compared_hours=len(within),
                                observed_relative_peaks=int(peak.sum()), caught_relative_peaks=int((alert & peak).sum()),
                                maximum_observed_hour=peak_hour.isoformat(),
                                maximum_observed_volume=within.actual.loc[peak_hour],
                                forecast_at_maximum=within[model].loc[peak_hour],
                                alert_at_maximum=bool(alert.loc[peak_hour])))
    return pd.DataFrame(results)


def evaluate(directory, data_dir):
    source = pd.read_parquet(directory / "v2_history.parquet")
    models = directory / "selected-models"
    manifest = json.loads((models / "manifest.json").read_text(encoding="utf-8"))
    if pd.Timestamp(manifest["training_cutoff_exclusive"]) != TEST:
        raise ValueError("Use the models fitted before the October holdout.")
    predictions = []
    for bank, rows in source.groupby("bank_id"):
        booster = lgb.Booster(model_file=str(models / f"{bank}.weekly.lgb.txt"))
        for channel, series in rows.groupby("channel"):
            predictions.append(replay_series(series, manifest["log_ar_by_bank"][bank][channel], booster, manifest))
    frame = pd.concat(predictions, ignore_index=True)
    records = []
    for lead, rows in frame.groupby("lead_hour"):
        records.extend(score(rows, "ALL", lead))
        for bank, group in rows.groupby("bank_id"):
            records.extend(score(group, bank, lead))
    report = pd.DataFrame(records)
    assert report[["TP", "FP", "FN", "TN"]].sum(axis=1).eq(report.scored_hours).all()
    for name, numerator, denominator in [
        ("recall_pct", report.TP, report.TP + report.FN),
        ("precision_pct", report.TP, report.TP + report.FP),
        ("false_positive_rate_pct", report.FP, report.FP + report.TN),
        ("accuracy_pct", report.TP + report.TN, report.scored_hours),
    ]:
        report[name] = 100 * numerator / denominator.where(denominator.gt(0))
    output = directory / "relative-peak-evaluation"
    output.mkdir(parents=True, exist_ok=True)
    report.to_csv(output / "october_confusion.csv", index=False)
    score_labels(frame, source, data_dir).to_csv(output / "october_label_windows.csv", index=False)
    print(report.loc[report.bank_id.eq("ALL")].drop(columns="bank_id").round(2).to_string(index=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--table-dir", type=Path, default=OUTPUT)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "student_pack_devFest")
    args = parser.parse_args()
    evaluate(args.table_dir, args.data_dir)
