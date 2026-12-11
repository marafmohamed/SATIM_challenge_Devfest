"""Score Mohamed's selected forecasters and ours on the same October 2026 rows.

His system (feat/hourly-model, as the app bundle uses it):
  +1h  : log-volume seasonal AR (fit before Oct 1) + event effect for horizon 1
  +24h : same AR + event effect for horizon 24
  +168h: per-bank weekly LightGBM (fit before Oct 1), no event effect
  peak : forecast > 1.30 x the series' mean hourly count (history before Oct 1)

Ours: LightGBM v2 count model (trained through Aug, early stop on Sep) and the
peak classifier v2 (trained through Aug, cutoff 0.3), saved October predictions.
"""
import json
import sys
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

REPO = Path(sys.argv[1])
PROJECT = Path(sys.argv[2])
OUT = Path(sys.argv[3])
sys.path.insert(0, str(REPO / "scripts"))

import event_effects as ee  # noqa: E402
from compare_hourly_leads import LABEL, build_lead_rows  # noqa: E402

DIRECTORY = REPO / "output" / "hourly-model"
OCT, NOV = pd.Timestamp("2026-10-01T00:00:00+01:00"), pd.Timestamp("2026-11-01T00:00:00+01:00")
LEADS = (1, 24, 168)

# 1. AR + event effects, walk-forward (fit and effect table from data before October)
forecasts, links = ee.build(DIRECTORY, PROJECT)
scored = ee.replay(forecasts, links, pd.date_range(OCT, NOV, freq="MS"))
scored = scored.loc[scored.hour_start.ge(OCT) & scored.hour_start.lt(NOV)]
ar = scored[["bank_id", "channel", "hour_start", "lead", "observed", "baseline", "adjusted", "effect", "kind"]].rename(
    columns={"hour_start": "timestamp_hour", "lead": "lead_hours", "baseline": "ar_plain", "adjusted": "ar_events",
             "kind": "his_event_kind"})
ar.loc[ar.lead_hours.eq(168), "ar_events"] = ar.ar_plain  # app applies effects at 1h and 24h only

# 2. Weekly LightGBM per bank (saved by `selected_forecasters.py train`)
source = pd.read_parquet(DIRECTORY / "v2_history.parquet")
manifest = json.loads((DIRECTORY / "selected-models" / "manifest.json").read_text())
weekly = []
for bank, rows in source.groupby("bank_id"):
    booster = lgb.Booster(model_file=str(DIRECTORY / "selected-models" / f"{bank}.weekly.lgb.txt"))
    for channel, series in rows.groupby("channel"):
        series = series.sort_values("hour_start").reset_index(drop=True)
        hours = pd.DatetimeIndex(series.hour_start)
        target = np.flatnonzero((hours >= OCT) & (hours < NOV))
        issue_rows, leads = [], []
        for lead in LEADS:
            issues = target - (lead - 1)
            issue_rows.append(issues)
            leads.append(np.full(len(issues), lead))
        issue_rows, leads = np.concatenate(issue_rows), np.concatenate(leads)
        table = build_lead_rows(series, hours, issue_rows, leads, manifest["time_columns"], manifest["history_columns"])
        table["weekly_lgbm"] = booster.predict(table[manifest["weekly_predictors"]], num_threads=8)
        weekly.append(table[["bank_id", "channel", "target_hour_start", "lead_hour", "weekly_lgbm"]])
weekly = pd.concat(weekly).rename(columns={"target_hour_start": "timestamp_hour", "lead_hour": "lead_hours"})

# 3. His peak threshold: 1.30 x mean before October
means = source.loc[source.hour_start.lt(OCT)].groupby(["bank_id", "channel"])[LABEL].mean().rename("his_threshold") * 1.30

# 4. Our saved October predictions
ours = pd.read_parquet(PROJECT / "retraining_results/volume_v2/predictions.parquet")
ours = ours.loc[ours.split.eq("test"), ["issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel",
                                        "target_tx_count", "lightgbm_v2", "lower_80", "upper_80", "seasonal_naive"]]
peaks = pd.read_parquet(PROJECT / "retraining_results/peaks_v2/peak_predictions.parquet")
peaks = peaks.loc[peaks.test_month.eq("2026-10"), ["timestamp_hour", "lead_hours", "bank_id", "channel",
                                                   "labelled_peak", "lightgbm_score", "lightgbm_peak", "event_rule"]]

key = ["timestamp_hour", "lead_hours", "bank_id", "channel"]
for frame in (ar, weekly, ours, peaks):
    frame["timestamp_hour"] = pd.to_datetime(frame.timestamp_hour).dt.tz_convert("Africa/Algiers")
    frame["lead_hours"] = frame.lead_hours.astype(int)
rows = (ours.merge(ar, on=key, how="inner").merge(weekly, on=key, how="inner")
        .merge(peaks, on=key, how="inner").merge(means.reset_index(), on=["bank_id", "channel"]))
assert np.allclose(rows.target_tx_count, rows.observed), "actual counts differ between pipelines"
rows["his_forecast"] = np.where(rows.lead_hours.eq(168), rows.weekly_lgbm, rows.ar_events)
rows["his_peak"] = rows.his_forecast > rows.his_threshold
rows["his_rule_on_actual"] = rows.target_tx_count > rows.his_threshold
OUT.mkdir(parents=True, exist_ok=True)
rows.to_parquet(OUT / "october_side_by_side.parquet", index=False)
print("rows per lead:", rows.groupby("lead_hours").size().to_dict())
print("missing rows vs our test set:", len(ours) - len(rows))
