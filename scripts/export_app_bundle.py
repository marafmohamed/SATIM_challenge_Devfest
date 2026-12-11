"""Export what the platform backend needs to issue forecasts with event effects.

Writes to output/hourly-model/app-bundle/:

* forecast_models.json: per bank/channel log AR parameters fitted on all history
  before 1 November 2026 (plain and holiday-filtered), launch date, historical
  mean, peak threshold and forecast ranges from out-of-sample log errors.
* event_effects.json: the effect table, with the horizons it may be applied at.
* weekly_curves.csv: the selected weekly LightGBM 168-hour curves issued at
  1 November 2026 00:00.
* golden_cases.json: worked forecasts the backend port must reproduce.
"""

import argparse
import json
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd

from ar_event_features import read_event_tables
from compare_holiday_filter import holiday_versions, known_at_cutoff
from event_effects import HISTORY_END, apply, build, event_links, event_versions
from prepare_hourly import HOUR, OUTPUT, PEAK_MEAN_MULTIPLIER, ROOT
from selected_forecasters import AR_LAGS, LABEL, fit_log_ar, predict, predict_log_ar


APPLY_HORIZONS = (1, 24)
RANGE_DAYS = 92
GOLDEN_SERIES = (("BNK_03", "GAB"), ("BNK_03", "MOBILE"), ("BNK_01", "GAB"))


def horizon_bucket(lead):
    """Effect and range horizon for a lead: 1 for the next hour, 24 up to a day, 168 beyond."""
    return 1 if lead == 1 else 24 if lead <= 24 else 168


def forecast_ranges(forecasts):
    recent = forecasts.loc[forecasts.hour_start >= HISTORY_END - pd.Timedelta(days=RANGE_DAYS)]
    return recent.groupby(["bank_id", "channel", "lead"]).log_error.quantile([.05, .95]).unstack()


def series_models(source, versions, launches, ranges):
    models = []
    for (bank, channel), series in source.sort_values("hour_start").groupby(["bank_id", "channel"]):
        hours = pd.DatetimeIndex(series.hour_start)
        counts = series[LABEL].to_numpy(float)
        historical_mean = float(np.nanmean(counts))
        plain = fit_log_ar(hours, counts, HISTORY_END)
        filtered = fit_log_ar(hours, counts, HISTORY_END,
                              holidays=known_at_cutoff(versions, hours, channel, HISTORY_END))
        models.append(dict(
            bank_id=bank, channel=channel, launch=launches[bank, channel],
            historical_mean_tx_per_hour=historical_mean,
            peak_threshold_tx_per_hour=PEAK_MEAN_MULTIPLIER * historical_mean,
            p95=float(np.nanquantile(counts, .95)), p90=float(np.nanquantile(counts, .90)),
            plain=dict(profile=plain["profile"], coefficients=plain["coefficients"]),
            holiday_filtered=dict(profile=filtered["profile"], coefficients=filtered["coefficients"]),
            log_error_range={str(lead): dict(q05=float(ranges.loc[(bank, channel, lead), .05]),
                                             q95=float(ranges.loc[(bank, channel, lead), .95]))
                             for lead in (1, 24, 168)}))
    return models


def weekly_curves(directory, banks):
    curves = []
    with tempfile.TemporaryDirectory() as folder:
        for bank in banks:
            predict(directory, bank, HISTORY_END, Path(folder))
            hourly = pd.read_csv(Path(folder) / f"{bank}_selected_hourly.csv")
            curves.append(hourly.loc[hourly.method.eq("weekly_lightgbm")])
    return pd.concat(curves, ignore_index=True)


def golden_case(series, versions, entries, model, extra=()):
    """One 24-hour forecast issued at the cutoff, with known events and applied effects."""
    bank, channel = series.bank_id.iloc[0], series.channel.iloc[0]
    hours = pd.DatetimeIndex(series.hour_start)
    counts = series[LABEL].to_numpy(float)
    threshold = PEAK_MEAN_MULTIPLIER * float(np.nanmean(counts))
    grid = hours.append(pd.date_range(HISTORY_END, periods=24, freq="h"))
    padded = np.concatenate([counts, np.full(24, np.nan)])
    issue = len(hours)
    baseline = predict_log_ar(model, grid, padded, np.array([issue]), 24)[0]
    allowed = [*versions, *extra]
    links = pd.concat([event_links(allowed, grid, bank, channel, lead)
                       .loc[lambda rows, lead=lead: rows["index"].eq(issue + lead - 1)]
                       .assign(bank_id=bank, channel=channel, horizon=horizon_bucket(lead))
                       for lead in range(1, 25)], ignore_index=True)
    applied = links.loc[links.horizon.isin(APPLY_HORIZONS)].rename(columns={"lead": "target_lead"})
    winners = apply(applied.rename(columns={"horizon": "lead"}), entries).set_index("index")
    log_effect = np.array([winners.effect.get(issue + lead - 1, 0.) for lead in range(1, 25)])
    adjusted = np.maximum(0., np.expm1(np.log1p(baseline) + log_effect))
    known = {(row.source, row.event_id): row for row in links.itertuples(index=False)}
    by_id = {v["event_id"]: v for v in allowed}
    return dict(
        bank_id=bank, channel=channel, issued_at=HISTORY_END.isoformat(),
        peak_threshold_tx_per_hour=threshold,
        history=[dict(hour_start=h.isoformat(), tx_count=None if np.isnan(c) else float(c))
                 for h, c in zip(hours[-168:], counts[-168:])],
        events=[dict(source=s, event_id=e, kind=r.kind, private=bool(r.private),
                     start=by_id[e]["start"].isoformat(), end=by_id[e]["end"].isoformat())
                for (s, e), r in known.items()],
        expected=[dict(lead=lead, target_hour_start=grid[issue + lead - 1].isoformat(),
                       baseline=float(baseline[lead - 1]), log_effect=float(log_effect[lead - 1]),
                       adjusted=float(adjusted[lead - 1]),
                       baseline_peak=bool(baseline[lead - 1] > threshold),
                       adjusted_peak=bool(adjusted[lead - 1] > threshold),
                       effect_from=effect_from(winners, issue + lead - 1))
                  for lead in range(1, 25)])


def effect_from(winners, index):
    if index not in winners.index:
        return None
    row = winners.loc[index]
    return dict(source=row.source, event_id=row.event_id, kind=row.kind, phase=row.phase,
                entry_scope=row.scope, effect_horizon=int(row.lead))


def export(directory, data_dir):
    bundle = directory / "app-bundle"
    bundle.mkdir(parents=True, exist_ok=True)
    tables = read_event_tables(data_dir)
    source = pd.read_parquet(directory / "v2_history.parquet", columns=["bank_id", "channel", "hour_start", LABEL],
                             filters=[("hour_start", "<", HISTORY_END)])
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    launches = {(row["bank_id"], row["channel"]): row["launch"] for row in manifest["coverage"]}
    forecasts, _ = build(directory, data_dir)
    models = series_models(source, list(holiday_versions(tables)), launches, forecast_ranges(forecasts))
    (bundle / "forecast_models.json").write_text(json.dumps(dict(
        fit_cutoff_exclusive=HISTORY_END.isoformat(), timezone="Africa/Algiers, fixed +01:00",
        target="sum of tx_count over operation types for one bank, channel and hour",
        peak_threshold_multiplier=PEAK_MEAN_MULTIPLIER,
        transform="log1p; forecasts are expm1 of the log forecast, floored at 0",
        slot="weekday * 24 + hour, Monday = 0, in +01:00 local time", lags=list(AR_LAGS),
        default_next_hour_model="plain",
        holiday_filtered_status="candidate; May-October confirmation pending, see docs/holiday-filter-confirmation.md",
        range_rule=f"5th-95th percentiles of out-of-sample log errors over the last {RANGE_DAYS} days, "
                   "lead 1 for the next hour, lead 24 for leads 2-24, lead 168 beyond",
        series=models), indent=1), encoding="utf-8")

    effects = json.loads((directory / "event-effects" / "event_effects.json").read_text(encoding="utf-8"))
    effects["apply_horizons"] = list(APPLY_HORIZONS)
    effects["horizon_rule"] = "lead 1 uses horizon 1; leads 2-24 use horizon 24; beyond 24 no effect is applied"
    effects["confirmation"] = ("May-October 2026: MAE -0.43% at +1h, -0.05% at +24h, +2.57% at +168h; "
                               "see docs/event-effects.md")
    (bundle / "event_effects.json").write_text(json.dumps(effects, indent=1, ensure_ascii=False), encoding="utf-8")
    weekly_curves(directory, sorted(source.bank_id.unique())).to_csv(bundle / "weekly_curves.csv", index=False)

    entries = pd.DataFrame(effects["effects"]).rename(columns={"horizon_hours": "lead"})
    versions = event_versions(tables, sorted(source.bank_id.unique()))
    groups = dict(list(source.sort_values("hour_start").groupby(["bank_id", "channel"])))
    plain = {(m["bank_id"], m["channel"]): dict(m["plain"], lags=list(AR_LAGS)) for m in models}
    cases = [golden_case(groups[key], versions, entries, plain[key]) for key in GOLDEN_SERIES]
    # Demo declaration: the strongest pooled rise at the onset of a declared event, a day ahead.
    demo = entries.loc[entries.scope.eq("pooled") & entries.source.eq("declared") & entries.lead.eq(24)
                       & entries.phase.eq("onset")].sort_values("log_effect").iloc[-1]
    start = HISTORY_END + 12 * HOUR
    synthetic = dict(source="declared", kind=demo.kind, event_id="DEMO_DECLARED", owners=("BNK_03",),
                     channels=frozenset({demo.channel}), start=start, end=start + 8 * HOUR,
                     known_from=HISTORY_END - 12 * HOUR, known_until=None, private=False)
    cases.append(golden_case(groups["BNK_03", demo.channel], versions, entries, plain["BNK_03", demo.channel],
                             extra=[synthetic]))
    (bundle / "golden_cases.json").write_text(json.dumps(dict(
        note="Expected outputs for the backend port. The last case adds a synthetic approved declaration.",
        cases=cases), indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {len(models)} series, {len(effects['effects'])} effects and {len(cases)} golden cases to {bundle}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--table-dir", type=Path, default=OUTPUT)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "student_pack_devFest")
    args = parser.parse_args()
    export(args.table_dir, args.data_dir)
