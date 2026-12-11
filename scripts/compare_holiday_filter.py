"""Develop and confirm the holiday-filtered next-hour log AR ("hybrid").

Frozen rule (committed before any May-October 2026 score was computed):

* Holiday windows are national calendar events with category "Ramadan" or
  "fête religieuse" and expected impact "élevé", in the version known at the
  time (confirmé or estimé, replayed from the audit log), on the event's
  channels_concerned, over the half-open hours [floor(start), ceil(end)).
* The filtered AR is the selected log AR with the windows known at the fit
  cutoff left out of the weekly profile and of the AR targets. Holiday hours
  stay available as lag inputs, in fitting and at forecast time.
* The hybrid forecasts with plain AR when the target hour lies in a window
  known at issuance, and with the filtered AR otherwise. Next hour only.

Both models are refitted at each month start on data before that month.
`dev` replays August 2025-April 2026. `confirm` replays May-October 2026 once,
applies the pre-declared decision rule, and refuses to overwrite its results.
"""

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from ar_event_features import read_event_tables
from prepare_hourly import HOUR, OUTPUT, ROOT, eligible_event_versions
from selected_forecasters import LABEL, fit_log_ar, predict_log_ar


HOLIDAY_CATEGORIES = ("Ramadan", "fête religieuse")
HOLIDAY_IMPACT = "élevé"
PERIODS = {
    "dev": pd.date_range("2025-08-01T00:00:00+01:00", "2026-05-01T00:00:00+01:00", freq="MS"),
    "confirm": pd.date_range("2026-05-01T00:00:00+01:00", "2026-11-01T00:00:00+01:00", freq="MS"),
}
OCTOBER = pd.Timestamp("2026-10-01T00:00:00+01:00")
NOVEMBER = pd.Timestamp("2026-11-01T00:00:00+01:00")
PRIORITY = (("BNK_03", "GAB"), ("BNK_03", "MOBILE"), ("BNK_01", "GAB"))
POST_HOLIDAY_HOURS = 168
BOOTSTRAP_DRAWS = 2000
SEED = 20261211
RULE = dict(min_mae_reduction_pct=1.0, min_ordinary_months_better=5, max_series_worse=3,
            series_worse_pct=2.0, max_abs_bias_pct=1.5, max_recall_drop_pts=2.0,
            max_false_alert_rise_per_100=0.5)


def holiday_versions(tables):
    """Yield (known_from, known_until, start, end, channels) for eligible holiday versions."""
    audit = tables["event_audit_log"]
    for record in tables["calendar_events"].to_dict("records"):
        log = audit.loc[audit.entity_type.eq("calendar_event") & audit.entity_id.eq(record["event_id"])]
        for known_from, known_until, state, _ in eligible_event_versions("calendar", record, log, []):
            if state["category"] not in HOLIDAY_CATEGORIES or state["expected_impact"] != HOLIDAY_IMPACT:
                continue
            start = pd.Timestamp(state["start_datetime"]).floor("h")
            end = pd.Timestamp(state["end_datetime"]).ceil("h")
            channels = {channel.strip() for channel in state["channels_concerned"].split(",")}
            if end > start:
                yield known_from, known_until, start, end, channels


def known_at_issuance(versions, hours, channel):
    """Target hours inside a window whose version was known when that hour was issued."""
    mask = np.zeros(len(hours), dtype=bool)
    for known_from, known_until, start, end, channels in versions:
        if channel not in channels:
            continue
        left = max(start, known_from.ceil("h"))
        right = min(end, known_until.ceil("h")) if known_until is not None else end
        mask |= (hours >= left) & (hours < right)
    return mask


def known_at_cutoff(versions, hours, channel, cutoff):
    """Hours inside a window in the version that was current at the fit cutoff."""
    mask = np.zeros(len(hours), dtype=bool)
    for known_from, known_until, start, end, channels in versions:
        current = known_from <= cutoff and (known_until is None or known_until > cutoff)
        if current and channel in channels:
            mask |= (hours >= start) & (hours < end)
    return mask


def hybrid(plain, filtered, holiday):
    return np.where(holiday, plain, filtered)


def replay_series(series, versions, months):
    hours = pd.DatetimeIndex(series.hour_start)
    counts = series[LABEL].to_numpy(float)
    if not ((hours[1:] - hours[:-1]) == HOUR).all():
        raise ValueError("The AR replay requires a continuous hourly grid.")
    bank, channel = series.bank_id.iloc[0], series.channel.iloc[0]
    issued = known_at_issuance(versions, hours, channel)
    recent = pd.Series(issued.astype(int)).rolling(POST_HOLIDAY_HOURS, min_periods=1).max().shift(1)
    after = recent.fillna(0).astype(bool).to_numpy() & ~issued
    blocks = []
    for start, end in zip(months[:-1], months[1:]):
        if start - hours[0] < pd.Timedelta(days=28):
            continue
        plain_model = fit_log_ar(hours, counts, start)
        filtered_model = fit_log_ar(hours, counts, start, holidays=known_at_cutoff(versions, hours, channel, start))
        indexes = np.arange(hours.searchsorted(start), hours.searchsorted(end))
        indexes = indexes[np.isfinite(counts[indexes])]
        plain = predict_log_ar(plain_model, hours, counts, indexes, 1)[:, 0]
        filtered = predict_log_ar(filtered_model, hours, counts, indexes, 1)[:, 0]
        before = counts[:hours.searchsorted(start)]
        last_issue = hours.searchsorted(end) - 167
        blocks.append(pd.DataFrame(dict(
            bank_id=bank, channel=channel, month=start.strftime("%Y-%m"), hour_start=hours.take(indexes),
            clock_hour=hours.take(indexes).hour, observed=counts[indexes], plain=plain, filtered=filtered,
            hybrid=hybrid(plain, filtered, issued[indexes]), holiday=issued[indexes],
            post_holiday=after[indexes], p95=np.nanquantile(before, .95), p90=np.nanquantile(before, .90),
            matched_window=(indexes < last_issue) & np.isfinite(counts[indexes - 168]))))
    return blocks


def errors(frame, models=("plain", "filtered", "hybrid")):
    volume = frame.observed.sum()
    row = dict(hours=len(frame), volume=volume)
    for model in models:
        error = frame[model] - frame.observed
        row[f"{model}_mae"] = error.abs().mean()
        row[f"{model}_wape_pct"] = 100 * error.abs().sum() / volume if volume > 0 else np.nan
        row[f"{model}_bias_pct"] = 100 * error.sum() / volume if volume > 0 else np.nan
    row["hybrid_vs_plain_mae_pct"] = 100 * (row["hybrid_mae"] / row["plain_mae"] - 1)
    return row


def alerts(frame, model, cutoff):
    peak = frame.observed > frame.p95
    alert = frame[model] > frame[cutoff]
    tp, fp = int((peak & alert).sum()), int((~peak & alert).sum())
    fn, tn = int((peak & ~alert).sum()), int((~peak & ~alert).sum())
    return dict(model=model, alert_cutoff=cutoff, peaks=tp + fn, true_alerts=tp, false_alerts=fp,
                missed_peaks=fn, recall_pct=100 * tp / max(tp + fn, 1),
                precision_pct=100 * tp / max(tp + fp, 1), false_alerts_per_100_normal=100 * fp / max(fp + tn, 1))


def day_bootstrap(frame, draws=BOOTSTRAP_DRAWS, seed=SEED):
    """95% interval for pooled hybrid-minus-plain MAE, resampling whole days."""
    day = frame.hour_start.dt.strftime("%Y-%m-%d")
    by_day = pd.DataFrame(dict(day=day, gap=(frame.hybrid - frame.observed).abs() - (frame.plain - frame.observed).abs()))
    sums = by_day.groupby("day").gap.agg(["sum", "size"])
    rng = np.random.default_rng(seed)
    picks = rng.integers(0, len(sums), size=(draws, len(sums)))
    stats = sums["sum"].to_numpy()[picks].sum(axis=1) / sums["size"].to_numpy()[picks].sum(axis=1)
    return float(np.percentile(stats, 2.5)), float(np.percentile(stats, 97.5))


def report(frame):
    tables = [dict(view="overall", **errors(frame))]
    segments = dict(ordinary=~frame.holiday, holiday=frame.holiday, post_holiday_7d=frame.post_holiday)
    for name, mask in segments.items():
        if mask.any():
            tables.append(dict(view="segment", segment=name, **errors(frame.loc[mask])))
    for month, rows in frame.groupby("month"):
        tables.append(dict(view="month", month=month, **errors(rows)))
        if (~rows.holiday).any():
            tables.append(dict(view="ordinary_month", month=month, **errors(rows.loc[~rows.holiday])))
    for (bank, channel), rows in frame.groupby(["bank_id", "channel"]):
        tables.append(dict(view="series", bank_id=bank, channel=channel, **errors(rows)))
        tables.append(dict(view="ordinary_series", bank_id=bank, channel=channel, **errors(rows.loc[~rows.holiday])))
    for hour, rows in frame.loc[~frame.holiday].groupby("clock_hour"):
        tables.append(dict(view="ordinary_clock_hour", clock_hour=hour, **errors(rows)))
    scores = pd.DataFrame(tables)
    alert_rows = pd.DataFrame([alerts(frame, model, cutoff) for cutoff in ("p95", "p90")
                               for model in ("plain", "filtered", "hybrid")])
    return scores, alert_rows


def decide(frame, scores, alert_rows):
    overall = scores.loc[scores.view.eq("overall")].iloc[0]
    reduction = -overall.hybrid_vs_plain_mae_pct
    low, high = day_bootstrap(frame)
    months = scores.loc[scores.view.eq("ordinary_month")]
    series = scores.loc[scores.view.eq("ordinary_series")].set_index(["bank_id", "channel"])
    priority = series.loc[list(PRIORITY), "hybrid_vs_plain_mae_pct"]
    worse = int((series.hybrid_vs_plain_mae_pct > RULE["series_worse_pct"]).sum())
    p95 = alert_rows.loc[alert_rows.alert_cutoff.eq("p95")].set_index("model")
    recall_drop = p95.loc["plain", "recall_pct"] - p95.loc["hybrid", "recall_pct"]
    alert_rise = p95.loc["hybrid", "false_alerts_per_100_normal"] - p95.loc["plain", "false_alerts_per_100_normal"]
    checks = {
        "mae_reduction": dict(value=reduction, ci95_mae_gap=[low, high],
                              passed=bool(reduction >= RULE["min_mae_reduction_pct"] and high < 0)),
        "ordinary_months_better": dict(value=int((months.hybrid_mae < months.plain_mae).sum()), of=len(months),
                                       passed=bool((months.hybrid_mae < months.plain_mae).sum()
                                                   >= RULE["min_ordinary_months_better"])),
        "priority_series_better": dict(value={f"{b} {c}": float(v) for (b, c), v in priority.items()},
                                       passed=bool((priority < 0).all())),
        "series_worse_than_2pct": dict(value=worse, passed=worse <= RULE["max_series_worse"]),
        "pooled_bias": dict(value=float(overall.hybrid_bias_pct),
                            passed=bool(abs(overall.hybrid_bias_pct) <= RULE["max_abs_bias_pct"])),
        "p95_recall_drop_pts": dict(value=float(recall_drop), passed=bool(recall_drop <= RULE["max_recall_drop_pts"])),
        "p95_false_alert_rise_per_100": dict(value=float(alert_rise),
                                             passed=bool(alert_rise <= RULE["max_false_alert_rise_per_100"])),
    }
    return dict(keep_hybrid=all(check["passed"] for check in checks.values()), rule=RULE, checks=checks)


def october_matched(frame):
    rows = frame.loc[frame.month.eq(OCTOBER.strftime("%Y-%m")) & frame.matched_window]
    return dict(hours=len(rows), plain_mae=float((rows.plain - rows.observed).abs().mean()),
                hybrid_mae=float((rows.hybrid - rows.observed).abs().mean()))


def run(period, directory, data_dir, force=False):
    output = directory / "holiday-filter" / period
    if period == "confirm" and (output / "decision.json").exists() and not force:
        raise SystemExit(f"Confirmation already scored in {output}; it runs once.")
    versions = list(holiday_versions(read_event_tables(data_dir)))
    source = pd.read_parquet(directory / "v2_history.parquet", columns=["bank_id", "channel", "hour_start", LABEL])
    blocks = []
    for _, series in source.sort_values("hour_start").groupby(["bank_id", "channel"]):
        blocks.extend(replay_series(series, versions, PERIODS[period]))
    frame = pd.concat(blocks, ignore_index=True)
    holiday_rows = frame.loc[frame.holiday]
    assert np.array_equal(holiday_rows.hybrid, holiday_rows.plain), "The hybrid must use plain AR in holidays."
    scores, alert_rows = report(frame)
    output.mkdir(parents=True, exist_ok=True)
    frame.to_parquet(output / "hourly_predictions.parquet", index=False)
    scores.to_csv(output / "scores.csv", index=False)
    alert_rows.to_csv(output / "alerts.csv", index=False)
    summary = dict(period=period, months=[str(m.date()) for m in PERIODS[period][:-1]], hours=len(frame),
                   holiday_hours=int(frame.holiday.sum()), **decide(frame, scores, alert_rows))
    if period == "confirm":
        summary["october_matched"] = october_matched(frame)
    (output / "decision.json").write_text(json.dumps(summary, indent=2, default=float), encoding="utf-8")
    shown = ["view", "segment", "month", "hours", "plain_mae", "filtered_mae", "hybrid_mae",
             "hybrid_vs_plain_mae_pct", "plain_bias_pct", "hybrid_bias_pct"]
    print(scores.loc[scores.view.isin(["overall", "segment", "month"]), shown].round(2).to_string(index=False))
    print(alert_rows.round(2).to_string(index=False))
    print(json.dumps(summary, indent=2, default=float))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("period", choices=sorted(PERIODS))
    parser.add_argument("--table-dir", type=Path, default=OUTPUT)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "student_pack_devFest")
    parser.add_argument("--force", action="store_true", help="Overwrite an existing confirmation (not for use).")
    args = parser.parse_args()
    run(args.period, args.table_dir, args.data_dir, force=args.force)
