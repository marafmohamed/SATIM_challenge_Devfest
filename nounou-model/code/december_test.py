"""December 2026 dry run of both deployment models on SYNTHETIC data.

There is no real data after 2026-10-31, so this script invents November and
December 2026 transactions, runs the deployment models exactly as the backend
would, and scores them against the invented truth. It checks the full
pipeline (events -> inputs -> forecast -> alert -> explanation); it does NOT
measure real-world accuracy (that is the October hold-out test).

How the synthetic data is made, per bank x channel and hour:
  normal  = median of the same hour-of-week over Sep 7 - Oct 31 2026 (hours
            outside any organiser label), x the Nov (or Dec) 2025 vs
            Sep-Oct 2025 level ratio of that series (seasonality)
  noise   = AR(1) log-noise with the series' own October spread
  events  = calendar / declared events active in Nov-Dec 2026. An event type
            whose past occurrences were mostly labelled as peaks on that
            channel gets an uplift (+15/+25/+40% for low/medium/high impact)
            and a peak label; other event types get +5% and no label.
            National holidays close counters (GUICHET x0.35).
  traps   = three December test cases (see TRAPS).

Steps: generate -> features -> predict. Output folder: december_test/.
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "december_test"
DATA = OUT / "data"           # a copy of the student pack + synthetic months
TZ = "Africa/Algiers"
SEED = 2026
NOV, DEC, JAN = (pd.Timestamp(d, tz=TZ) for d in ("2026-11-01", "2026-12-01", "2027-01-01"))
PEAK_TYPES = ("pic_événement", "pic_inexpliqué")
NOISE_SCALE = 0.45
UPLIFT = {"faible": 1.15, "moyen": 1.25, "élevé": 1.40}

DEMO_EVENT = {
    "declared_event_id": "DEC_DEMO1", "bank_id": "BNK_02", "created_by": "USR_B02_U02",
    "title": "Billetterie en ligne — Finale Coupe d'Algérie (TEST)", "event_type": "billetterie en ligne",
    "start_datetime": "2026-12-10T10:00:00+01:00", "end_datetime": "2026-12-12T22:00:00+01:00",
    "channels_concerned": "ECOMMERCE,MOBILE", "declared_impact": "élevé",
    "description": "Événement de test ajouté pour la démonstration de décembre.",
    "declared_at": "2026-12-04T12:00:00+01:00", "visibility": "soumis_validation",
    "validation_status": "approuvé", "validated_by": "USR_ADM_00", "validated_at": "2026-12-04T15:00:00+01:00",
}
TRAPS = [
    # (name, bank, channel, start, end, multiplier, label_type)
    ("declared ticketing event (known from Dec 4 15:00)", "BNK_02", "ECOMMERCE",
     "2026-12-10 10:00", "2026-12-12 22:00", 1.60, "pic_événement"),
    ("declared ticketing event (known from Dec 4 15:00)", "BNK_02", "MOBILE",
     "2026-12-10 10:00", "2026-12-12 22:00", 1.45, "pic_événement"),
    ("surprise spike, never announced", "BNK_04", "TPE",
     "2026-12-08 18:00", "2026-12-08 20:00", 2.20, "pic_inexpliqué"),
    ("ATM outage, never announced", "BNK_05", "GAB",
     "2026-12-13 02:00", "2026-12-13 05:00", 0.15, "incident_baisse"),
]
WEEK_ISSUES = {"week_before_declaration": "2026-12-04 11:00", "week_after_approval": "2026-12-04 16:00"}


# ----------------------------------------------------------------------------
# Step 1: synthetic November + December
# ----------------------------------------------------------------------------

def _series_mask(frame, bank, channel):
    return (frame["bank_id"] == bank) & (frame["channel"] == channel)


def _label_mask(hours: pd.DatetimeIndex, labels: pd.DataFrame, bank: str, channel: str) -> np.ndarray:
    mask = np.zeros(len(hours), dtype=bool)
    rows = labels[(labels["channel"] == channel) & (labels["bank_id"].isna() | (labels["bank_id"] == bank))]
    for r in rows.itertuples():
        mask |= (hours >= r.start.floor("h")) & (hours <= r.end)
    return mask


def _event_units(data_dir: Path, demo: bool):
    """Final-state calendar + declared events as (key, banks, channels, start, end, impact, kind) units."""
    from prepare_event_features import REGIONS, comma_values
    from peak_event_structure import series_name

    banks = pd.read_csv(data_dir / "banks.csv", dtype=str)
    regions = {b: comma_values(r) for b, r in zip(banks["bank_id"], banks["primary_regions"])}
    all_banks = sorted(regions)
    cal = pd.read_csv(data_dir / "calendar_events.csv", dtype=str)
    dec = pd.read_csv(data_dir / "declared_events.csv", dtype=str)
    if demo:
        dec = pd.concat([dec, pd.DataFrame([DEMO_EVENT])], ignore_index=True)
    units = []
    for r in cal.itertuples():
        if r.validation_status == "proposé":
            continue
        scope = all_banks if r.scope == "national" else [b for b in all_banks if regions[b] & REGIONS[r.scope]]
        units.append((r.event_id, series_name("calendar_event", {"title": r.title}), r.category,
                      r.scope == "national", scope,
                      comma_values(r.channels_concerned), r.start_datetime, r.end_datetime, r.expected_impact))
    for r in dec.itertuples():
        if r.validation_status == "rejeté":
            continue
        units.append((r.declared_event_id, series_name("declared_event", {"bank_id": r.bank_id,
                      "event_type": r.event_type}), r.event_type, False, [r.bank_id],
                      comma_values(r.channels_concerned), r.start_datetime, r.end_datetime, r.declared_impact))
    frame = pd.DataFrame(units, columns=["event_id", "series", "category", "national", "banks", "channels",
                                         "start", "end", "impact"])
    for c in ("start", "end"):
        frame[c] = pd.to_datetime(frame[c], utc=True).dt.tz_convert(TZ)
    return frame


def _label_rates(events: pd.DataFrame, labels: pd.DataFrame) -> dict:
    """Share of past (event, channel) units that the organisers labelled as a peak."""
    peaks = labels[labels["label_type"].isin(PEAK_TYPES)]
    linked = set(zip(peaks["linked_event_id"], peaks["channel"]))
    past = events[events["end"] < NOV]
    rows = [(e.series, e.category, ch, (e.event_id, ch) in linked) for e in past.itertuples() for ch in e.channels]
    table = pd.DataFrame(rows, columns=["series", "category", "channel", "labelled"])
    by_series = table.groupby(["series", "channel"])["labelled"].agg(["mean", "size"])
    by_pair = table.groupby(["category", "channel"])["labelled"].agg(["mean", "size"])
    by_cat = table.groupby("category")["labelled"].mean()
    rates = {}  # same recurring series on this channel first, then event type on this channel, then type
    for (cat, ch), r in by_pair.iterrows():
        rates[(cat, ch)] = r["mean"] if r["size"] >= 2 else by_cat[cat]
    for (series, ch), r in by_series.iterrows():
        if r["size"] >= 2:
            rates[(series, ch)] = r["mean"]
    return rates, by_cat.to_dict()


def generate() -> None:
    rng = np.random.default_rng(SEED)
    if DATA.exists():
        shutil.rmtree(DATA)
    DATA.mkdir(parents=True)
    for name in ("banks.csv", "calendar_events.csv", "users.csv"):
        shutil.copy(ROOT / name, DATA / name)

    real = pd.read_parquet(ROOT / "hourly_transactions.parquet")
    labels = pd.read_csv(ROOT / "peak_labels_train.csv", dtype=str)
    labels["start"] = pd.to_datetime(labels["start_datetime"], utc=True).dt.tz_convert(TZ)
    labels["end"] = pd.to_datetime(labels["end_datetime"], utc=True).dt.tz_convert(TZ)

    events = _event_units(ROOT, demo=True)
    rates, cat_rates = _label_rates(events, labels)
    future = events[(events["end"] >= NOV) & (events["start"] < JAN)]

    hours = pd.date_range(NOV, JAN - pd.Timedelta(hours=1), freq="h")
    how = (hours.dayofweek * 24 + hours.hour).to_numpy()
    new_rows, new_labels, event_log = [], [], []

    for (bank, channel), series in real.groupby(["bank_id", "channel"]):
        series = series.sort_values("timestamp_hour")
        t = pd.DatetimeIndex(series["timestamp_hour"])
        y = series["tx_count"].astype("float64").where(series["is_complete"]).to_numpy()
        clean = np.isfinite(y) & ~_label_mask(t, labels, bank, channel)

        def clean_mean(start, stop):
            m = clean & (t >= pd.Timestamp(start, tz=TZ)) & (t < pd.Timestamp(stop, tz=TZ))
            return float(np.nanmean(y[m]))

        recent = clean & (t >= pd.Timestamp("2026-09-07", tz=TZ))
        frame = pd.DataFrame({"how": (t.dayofweek * 24 + t.hour)[recent], "y": y[recent]})
        profile = frame.groupby("how")["y"].median().reindex(range(168)).to_numpy()
        base_2025 = clean_mean("2025-09-07", "2025-11-01")
        season = {
            11: np.clip(clean_mean("2025-11-01", "2025-12-01") / base_2025, 0.8, 1.25),
            12: np.clip(clean_mean("2025-12-01", "2026-01-01") / base_2025, 0.8, 1.25),
        }
        october = clean & (t >= pd.Timestamp("2026-10-01", tz=TZ))
        fitted = profile[(t.dayofweek * 24 + t.hour)[october]]
        # Scaled so the copy-last-week baseline error on synthetic December matches its real
        # October value (about 17%); calibrated on the baseline only, never on our models.
        sigma = NOISE_SCALE * float(np.clip(np.nanstd(np.log1p(y[october]) - np.log1p(fitted)), 0.03, 0.25))

        level = profile[how] * np.where(hours.month == 11, season[11], season[12])
        noise = np.empty(len(hours))
        noise[0] = rng.normal(0, sigma)
        for i in range(1, len(hours)):
            noise[i] = 0.6 * noise[i - 1] + np.sqrt(1 - 0.36) * rng.normal(0, sigma)
        multiplier = np.ones(len(hours))

        for e in future.itertuples():
            if bank not in e.banks or channel not in e.channels:
                continue
            window = (hours >= e.start.floor("h")) & (hours <= e.end)
            if not window.any():
                continue
            if e.category == "jour férié national":
                if channel == "GUICHET":
                    multiplier[window] *= 0.35
                continue
            rate = rates.get((e.series, channel), rates.get((e.category, channel), cat_rates.get(e.category, 0.0)))
            peak = rate >= 0.5
            lift = UPLIFT[e.impact] * rng.uniform(0.92, 1.08) if peak else 1.05
            if e.event_id == DEMO_EVENT["declared_event_id"]:  # the declared trap is always a real peak
                peak, lift = True, next(m for _, b, c, *_, m, _k in TRAPS if (b, c) == (bank, channel))
            multiplier[window] *= lift
            event_log.append({"event_id": e.event_id, "bank": bank, "channel": channel,
                              "past_label_rate": round(float(rate), 2), "uplift": round(float(lift), 3),
                              "peak_label": bool(peak)})
            if peak and not (e.national and bank != "BNK_01"):
                new_labels.append({
                    "start_datetime": e.start.isoformat(), "end_datetime": e.end.isoformat(),
                    "bank_id": "" if e.national else bank, "channel": channel,
                    "label_type": "pic_événement", "linked_event_id": e.event_id,
                })

        for name, tb, tc, start, end, mult, kind in TRAPS:
            if (tb, tc) != (bank, channel) or name.startswith("declared"):
                continue  # the declared trap is already applied as a declared event
            window = (hours >= pd.Timestamp(start, tz=TZ)) & (hours <= pd.Timestamp(end, tz=TZ))
            multiplier[window] *= mult
            new_labels.append({"start_datetime": pd.Timestamp(start, tz=TZ).isoformat(),
                               "end_datetime": pd.Timestamp(end, tz=TZ).isoformat(), "bank_id": bank,
                               "channel": channel, "label_type": kind, "linked_event_id": ""})

        counts = np.round(np.maximum(level * multiplier * np.exp(noise), 0.0))
        new_rows.append(pd.DataFrame({"timestamp_hour": hours, "bank_id": bank, "channel": channel,
                                      "tx_count": pd.array(counts.astype(np.int64), dtype="Int64"),
                                      "is_complete": True}))

    panel = pd.concat([real, *new_rows], ignore_index=True).sort_values(["timestamp_hour", "bank_id", "channel"])
    panel.to_parquet(DATA / "hourly_transactions.parquet", index=False)

    # Declared events + audit trail with the demo event declared on Dec 4 and approved 3 hours later.
    declared = pd.read_csv(ROOT / "declared_events.csv", dtype=str, keep_default_na=False)
    pd.concat([declared, pd.DataFrame([DEMO_EVENT])], ignore_index=True).to_csv(DATA / "declared_events.csv", index=False)
    audit = pd.read_csv(ROOT / "event_audit_log.csv", dtype=str, keep_default_na=False)
    n = len(audit)
    extra = [
        [f"AUD_{n + 1:05d}", "declared_event", "DEC_DEMO1", "CREATE", "USR_B02_U02", DEMO_EVENT["declared_at"],
         "validation_status", "", "en_attente", "Déclaration (soumis_validation) : événement de test."],
        [f"AUD_{n + 2:05d}", "declared_event", "DEC_DEMO1", "APPROVE", "USR_ADM_00", DEMO_EVENT["validated_at"],
         "validation_status", "en_attente", "approuvé", "Fiche validée (test)."],
    ]
    pd.concat([audit, pd.DataFrame(extra, columns=audit.columns)], ignore_index=True).to_csv(
        DATA / "event_audit_log.csv", index=False)

    # Labels: November goes into the model's history; December is the hidden answer key.
    synth = pd.DataFrame(new_labels).drop_duplicates()
    synth["start"] = pd.to_datetime(synth["start_datetime"], utc=True).dt.tz_convert(TZ)
    base_cols = ["label_id", "start_datetime", "end_datetime", "bank_id", "channel", "label_type", "linked_event_id"]
    synth["label_id"] = [f"LBL_SYN_{i + 1:04d}" for i in range(len(synth))]
    known = synth[synth["start"] < DEC]
    truth = synth[synth["end_datetime"].map(lambda s: pd.Timestamp(s).tz_convert(TZ) >= DEC)]
    original = pd.read_csv(ROOT / "peak_labels_train.csv", dtype=str, keep_default_na=False)
    pd.concat([original, known[base_cols]], ignore_index=True).to_csv(DATA / "peak_labels_train.csv", index=False)
    truth[base_cols].to_csv(OUT / "december_truth_labels.csv", index=False)
    pd.DataFrame(event_log).to_csv(OUT / "synthetic_event_effects.csv", index=False)
    print(f"Synthetic hours: {sum(len(r) for r in new_rows):,}; November labels {len(known)}, "
          f"December answer-key labels {len(truth)}.", flush=True)


# ----------------------------------------------------------------------------
# Step 2: model inputs for December (same builders as training)
# ----------------------------------------------------------------------------

def features() -> None:
    from prepare_event_features import EventFeatureBuilder
    from prepare_forecast_data import TransactionHistory
    from prepare_volume_extra_features import build as build_extra
    from peak_event_structure import write_structure_file

    panel = pd.read_parquet(DATA / "hourly_transactions.parquet")
    history = TransactionHistory(panel)
    events = EventFeatureBuilder(DATA)
    first, stop = history.hours.searchsorted([DEC, JAN])
    batches = []
    for lead in (1, 24, 168):
        targets = np.arange(first, stop)
        batches.append(history.rows_for_lead("december", targets - lead + 1, lead))
    for split, when in WEEK_ISSUES.items():
        issue = history.hours.get_loc(pd.Timestamp(when, tz=TZ))
        for lead in range(1, 169):
            batches.append(history.rows_for_lead(split, np.array([issue]), lead))
    rows = pd.concat(batches, ignore_index=True)
    table = pa.Table.from_pandas(pd.concat([rows, events.transform(rows)], axis=1), preserve_index=False)
    path = OUT / "december_features.parquet"
    pq.write_table(table, path, row_group_size=20_000, compression="zstd")
    print(f"Forecast rows: {len(rows):,}", flush=True)
    build_extra(DATA, path, OUT / "december_volume_extra.parquet")
    write_structure_file(path, OUT / "december_structure.parquet", DATA)


# ----------------------------------------------------------------------------
# Step 3: predict with the deployment models and score
# ----------------------------------------------------------------------------

def _truth(rows: pd.DataFrame, path: Path, types=PEAK_TYPES) -> np.ndarray:
    labels = pd.read_csv(path, dtype=str, keep_default_na=False)
    labels = labels[labels["label_type"].isin(types)]
    y = np.zeros(len(rows), dtype=bool)
    t = pd.DatetimeIndex(rows["timestamp_hour"])
    for r in labels.itertuples():
        s = pd.Timestamp(r.start_datetime).tz_convert(TZ).floor("h")
        e = pd.Timestamp(r.end_datetime).tz_convert(TZ)
        m = (rows["channel"].to_numpy() == r.channel) & (t >= s) & (t <= e)
        if r.bank_id:
            m &= rows["bank_id"].to_numpy() == r.bank_id
        y |= m
    return y


def _f1(y, p) -> dict:
    tp, fp, fn = int((y & p).sum()), int((~y & p).sum()), int((y & ~p).sum())
    return {"real_peak_hours": int(y.sum()), "caught": tp, "false_alerts": fp, "missed": fn,
            "precision": round(tp / max(tp + fp, 1), 3), "recall": round(tp / max(tp + fn, 1), 3),
            "f1": round(2 * tp / max(2 * tp + fp + fn, 1), 3)}


def predict() -> None:
    import joblib
    import lightgbm as lgb
    import explain_local_peaks as v1
    from explain_peaks_v2 import explain_rows
    from train_local_peaks import model_inputs

    base = pd.read_parquet(OUT / "december_features.parquet")
    extra = pd.read_parquet(OUT / "december_volume_extra.parquet")
    struct = pd.read_parquet(OUT / "december_structure.parquet")
    for other in (extra, struct):
        for key in ("issued_at", "timestamp_hour", "bank_id", "channel"):
            if not np.array_equal(base[key].to_numpy(), other[key].to_numpy()):
                raise ValueError(f"Feature files are misaligned on {key}.")
    frame = pd.concat([base, extra.drop(columns=[c for c in extra if c in base]),
                       struct.drop(columns=[c for c in struct if c in base])], axis=1)

    # Count model (deployment, trained through Oct 31)
    deploy_dir = ROOT / "retraining_results" / "volume_v2" / "deploy"
    meta = json.loads((deploy_dir / "deploy.json").read_text())
    levels = meta["category_levels"]
    x = np.column_stack([
        pd.Categorical(frame[c], categories=levels[c]).codes.astype(np.float32) if c in levels
        else frame[c].to_numpy(dtype=np.float32, na_value=np.nan)
        for c in meta["feature_columns"]
    ])
    point = np.exp(lgb.Booster(model_file=str(deploy_dir / "lightgbm_volume_v2_deploy.txt")).predict(x, raw_score=True))
    q10 = lgb.Booster(model_file=str(deploy_dir / "lightgbm_volume_v2_deploy_q10.txt")).predict(x)
    q90 = lgb.Booster(model_file=str(deploy_dir / "lightgbm_volume_v2_deploy_q90.txt")).predict(x)
    shift_by_lead = {int(k): v for k, v in meta["interval_80"]["conformal_log_shift_by_lead"].items()}
    shift = frame["lead_hours"].map(lambda lead: shift_by_lead[min(shift_by_lead, key=lambda k: abs(k - lead))]).to_numpy()
    frame["forecast"] = point
    frame["low_80"] = np.maximum(np.expm1(np.log1p(np.maximum(np.minimum(q10, point), 0)) - shift), 0)
    frame["high_80"] = np.expm1(np.log1p(np.maximum(q90, point)) + shift)

    # Peak model (deployment, trained through Oct 31)
    bundle = joblib.load(ROOT / "retraining_results" / "peaks_v2" / "peak_models.joblib")
    inputs = model_inputs(frame, list(bundle["feature_columns"]), bundle["categories"])
    frame["peak_score"] = v1._probabilities(bundle["models"]["lightgbm"], "lightgbm", inputs, 4)
    frame["peak_alert"] = frame["peak_score"] >= 0.3
    frame["real_peak"] = _truth(frame, OUT / "december_truth_labels.csv")
    frame["actual"] = frame["target_tx_count"].astype(float)

    dec = frame[frame["split"] == "december"]
    wape = lambda a, f: round(100 * float(np.abs(a - f).sum() / a.sum()), 2)
    results = {"note": "SYNTHETIC December: pipeline dry run, not a real accuracy measurement.",
               "count": {}, "peaks": {}, "peaks_by_bank_24h": {}}
    for lead, g in dec.groupby("lead_hours"):
        a = g["actual"].to_numpy()
        results["count"][int(lead)] = {
            "model_error_pct": wape(a, g["forecast"]),
            "copy_last_week_error_pct": wape(a, g["tx_count_target_lag_168h"].fillna(0)),
            "range_80_coverage_pct": round(100 * float(((a >= g["low_80"]) & (a <= g["high_80"])).mean()), 1),
        }
        results["peaks"][int(lead)] = _f1(g["real_peak"].to_numpy(), g["peak_alert"].to_numpy())
    for bank, g in dec[dec["lead_hours"] == 24].groupby("bank_id"):
        results["peaks_by_bank_24h"][bank] = _f1(g["real_peak"].to_numpy(), g["peak_alert"].to_numpy())

    # Each trap at each lead: how many of its hours were alerted / how far off the count was.
    traps = []
    for name, bank, channel, start, end, _, kind in TRAPS:
        for lead in (1, 24, 168):
            g = dec[(dec["bank_id"] == bank) & (dec["channel"] == channel) & (dec["lead_hours"] == lead)
                    & (dec["timestamp_hour"] >= pd.Timestamp(start, tz=TZ))
                    & (dec["timestamp_hour"] <= pd.Timestamp(end, tz=TZ))]
            traps.append({"trap": name, "bank": bank, "channel": channel, "lead": lead, "hours": len(g),
                          "alerted_hours": int(g["peak_alert"].sum()),
                          "mean_actual": round(float(g["actual"].mean())),
                          "mean_forecast": round(float(g["forecast"].mean()))})
    results["traps"] = traps

    # Real outputs to show: one row per case, with "what drives it".
    def pick(split, bank, channel, when, lead):
        g = frame[(frame["split"] == split) & (frame["bank_id"] == bank) & (frame["channel"] == channel)
                  & (frame["timestamp_hour"] == pd.Timestamp(when, tz=TZ)) & (frame["lead_hours"] == lead)]
        return g.iloc[[0]]

    cases = {
        "payday peak, 24h ahead": pick("december", "BNK_03", "GAB", "2026-12-22 11:00", 24),
        "ticketing event, issued 1h BEFORE it was declared":
            pick("week_before_declaration", "BNK_02", "ECOMMERCE", "2026-12-10 12:00", 146),
        "ticketing event, issued AFTER approval": pick("week_after_approval", "BNK_02", "ECOMMERCE",
                                                       "2026-12-10 12:00", 141),
        "surprise spike, 1h ahead": pick("december", "BNK_04", "TPE", "2026-12-08 19:00", 1),
        "ordinary hour, 24h ahead": pick("december", "BNK_01", "MOBILE", "2026-12-02 15:00", 24),
    }
    examples = []
    for title, row in cases.items():
        explained = explain_rows(row.reset_index(drop=True), bundle, threads=1, top=3)[0]
        r = row.iloc[0]
        examples.append({
            "case": title, "bank": r["bank_id"], "channel": r["channel"],
            "issued_at": str(r["issued_at"]), "hour": str(r["timestamp_hour"]), "lead_hours": int(r["lead_hours"]),
            "forecast": round(float(r["forecast"])), "range_80": [round(float(r["low_80"])), round(float(r["high_80"]))],
            "actual": int(r["actual"]), "copy_last_week": None if pd.isna(r["tx_count_target_lag_168h"])
            else int(r["tx_count_target_lag_168h"]),
            "peak_score": round(float(r["peak_score"]), 4), "alert": bool(r["peak_alert"]),
            "real_peak": bool(r["real_peak"]),
            "drivers": [(d["name"], round(d["score_contribution_pp"], 1)) for d in explained["drivers"]],
        })
    results["examples"] = examples
    (OUT / "results.json").write_text(json.dumps(results, indent=2, ensure_ascii=False, default=str) + "\n")
    keep = ["split", "issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel", "actual", "forecast",
            "low_80", "high_80", "tx_count_target_lag_168h", "peak_score", "peak_alert", "real_peak"]
    frame[keep].to_parquet(OUT / "december_predictions.parquet", index=False)
    print(json.dumps({k: results[k] for k in ("count", "peaks")}, indent=1))


if __name__ == "__main__":
    steps = sys.argv[1:] or ["generate", "features", "predict"]
    for step in steps:
        print(f"== {step}", flush=True)
        {"generate": generate, "features": features, "predict": predict}[step]()
