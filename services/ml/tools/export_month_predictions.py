"""Export hourly model predictions for a month, per horizon (1h / 24h / weekly).

For every target hour of a month and every bank/channel series, the script replays the
forecast that the served hybrid model (`nounou-jury-v2` + Mohamed lead-1) issues
  * 1h     -> issued 1 hour before (lead 1, Mohamed lead-1 log-AR)
  * 24h    -> issued 24 hours before (lead 24, Nounou LightGBM)
  * weekly -> issued 168 hours before (lead 168, Nounou LightGBM)
using only data and event declarations known at the issue time. Observed history ends on
2026-10-31 23:00, so November has no actuals. Run 1h first, then pass its file with
--fill-history-from: the missing November hours are filled with those 1h forecasts (recursive
forecasting), so the 24h / weekly models get complete last-24h / last-week inputs instead of
empty ones (without this they drift to ~50% of normal volume by late November).

Usage (from services/ml):
    ML_HYBRID_LEAD1_ENABLED=true python tools/export_month_predictions.py \
        --months 2026-11 --horizons 1h
    ML_HYBRID_LEAD1_ENABLED=true python tools/export_month_predictions.py \
        --months 2026-11 --horizons 24h weekly \
        --fill-history-from ../../output/predictions/predictions_2026-11_1h.csv
"""

from __future__ import annotations

import argparse
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

SERVICE_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_DIR))

HORIZONS = {"1h": 1, "24h": 24, "weekly": 168}
TZ = "Africa/Algiers"

_engine = None
_events: list[dict] = []


def _split(value: object) -> list[str]:
    return [c.strip() for c in str(value or "").split(",") if c.strip()]


def load_pack_events(data_dir: Path) -> list[dict]:
    """Calendar + declared events in the /predict eligible_events shape (for the lead-1 layer)."""
    audit = pd.read_csv(data_dir / "event_audit_log.csv", dtype=str, keep_default_na=False)
    first_seen = audit.groupby("entity_id")["action_timestamp"].min().to_dict()
    events: list[dict] = []
    cal = pd.read_csv(data_dir / "calendar_events.csv", dtype=str, keep_default_na=False)
    for r in cal.to_dict("records"):
        conf = float(r["confidence_level"] or 1)
        status = r["validation_status"].strip().lower()
        events.append({
            "id": r["event_id"], "source": "calendar", "type": r["category"],
            "confidence": "proposed" if status.startswith("propos") else ("confirmed" if conf >= 1 else "estimated"),
            "scope": r["scope"], "bank_id": None, "channels": _split(r["channels_concerned"]),
            "start": r["start_datetime"], "end": r["end_datetime"],
            "eligible_at": first_seen.get(r["event_id"]) or None,
        })
    dec = pd.read_csv(data_dir / "declared_events.csv", dtype=str, keep_default_na=False)
    for r in dec.to_dict("records"):
        status = r["validation_status"]
        if status == "approuvé":
            eligible_at = r["validated_at"] or r["declared_at"]
        elif status == "en_attente" and r["visibility"] == "publié_immédiatement":
            eligible_at = r["declared_at"]
        else:
            continue
        events.append({
            "id": r["declared_event_id"], "source": "declared", "type": r["event_type"],
            "status": "approved", "scope": "bank", "bank_id": r["bank_id"],
            "channels": _split(r["channels_concerned"]),
            "start": r["start_datetime"], "end": r["end_datetime"], "eligible_at": eligible_at,
        })
    return events


def _filled_panel_builder(build_hourly_panel, fill_csv: str):
    """Wrap build_hourly_panel to append forecast counts for hours after the observed history."""

    def build(data_dir):
        panel, quality = build_hourly_panel(data_dir)
        fill = pd.read_csv(fill_csv, usecols=["timestamp_hour", "bank_id", "channel", "forecast_tx_count"])
        fill["timestamp_hour"] = pd.to_datetime(fill["timestamp_hour"], utc=True).dt.tz_convert(TZ)
        fill = fill[fill["timestamp_hour"] > panel["timestamp_hour"].max()]
        fill = fill.assign(
            tx_count=fill["forecast_tx_count"].round().astype("Int64"), is_complete=True
        )[panel.columns]
        return pd.concat([panel, fill], ignore_index=True), quality

    return build


def _init_worker(fill_csv: str | None = None) -> None:
    global _engine, _events
    os.environ.setdefault("ML_HYBRID_LEAD1_ENABLED", "true")
    os.environ.setdefault("OMP_NUM_THREADS", "1")  # one LightGBM thread per worker process
    import inference
    from inference import NounouModelEngine

    if fill_csv:
        inference.build_hourly_panel = _filled_panel_builder(inference.build_hourly_panel, fill_csv)

    eng = NounouModelEngine()
    # Backtest mode: the frozen CSV catalog already carries point-in-time known_from/known_until,
    # so keep every historical version (the live API only keeps ended ones and sends the rest
    # as eligible_events). Live events are fed to the lead-1 layer only, never twice.
    all_idx = np.arange(len(eng._hist_versions))

    def build_all(_start_ns, _live):
        return (
            list(eng._hist_versions),
            eng._hist_maintenance.copy(),
            eng._hist_payday.copy(),
            eng._hist_holiday.copy(),
            [{"source": "hist", "hist_idx": int(i)} for i in all_idx],
        )

    eng._build_combined_event_arrays = build_all
    eng._compile_live_events = lambda _evs: []
    _engine = eng
    _events = load_pack_events(eng.data_dir)


def _run_series(job: tuple[str, str, list[str], str]) -> list[dict]:
    bank_id, channel, target_iso, horizon = job
    lead = HORIZONS[horizon]
    rows = []
    for t in target_iso:
        target = pd.Timestamp(t)
        issued = target - pd.Timedelta(hours=lead - 1)  # lead = target - issue + 1
        out = _engine.predict(
            bank_id=bank_id, channel=channel,
            issued_at=issued.isoformat(), forecast_start=target.isoformat(),
            horizon_hours=1, eligible_events=_events,
        )
        f = out["forecasts"][0]
        rows.append({
            "timestamp_hour": f["timestamp_hour"],
            "issued_at": issued.isoformat(),
            "bank_id": bank_id, "channel": channel, "horizon": horizon, "lead_hours": lead,
            "forecast_tx_count": f["forecast_tx_count"],
            "lower_80": f["lower_tx_count"], "upper_80": f["upper_tx_count"],
            "usual_tx_count": f["usual_tx_count"],
            "peak_score": f["peak_score"], "is_peak": f["is_peak"],
            "model_version": out["model_version"],
        })
    return rows


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--months", nargs="+", default=["2026-11"])
    ap.add_argument("--horizons", nargs="+", default=list(HORIZONS))
    ap.add_argument("--out", default=str(SERVICE_DIR.parents[1] / "output" / "predictions"))
    ap.add_argument("--fill-history-from", default=None,
                    help="1h predictions CSV used to fill hours after the observed history")
    ap.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) - 1))
    args = ap.parse_args()

    from inference import resolve_student_pack_dir
    from prepare_event_features import CHANNELS  # type: ignore

    resolve_student_pack_dir()  # fail fast if the student pack is missing
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    banks = ["BNK_01", "BNK_02", "BNK_03", "BNK_04", "BNK_05"]

    with ProcessPoolExecutor(max_workers=args.workers, initializer=_init_worker,
                             initargs=(args.fill_history_from,)) as pool:
        for month in args.months:
            start = pd.Timestamp(f"{month}-01 00:00", tz=TZ)
            hours = pd.date_range(start, start + pd.offsets.MonthBegin(1), freq="h", tz=TZ, inclusive="left")
            target_iso = [h.isoformat() for h in hours]
            for horizon in args.horizons:
                jobs = [(b, c, target_iso, horizon) for b in banks for c in CHANNELS]
                rows = [r for chunk in pool.map(_run_series, jobs) for r in chunk]
                df = pd.DataFrame(rows).sort_values(["timestamp_hour", "bank_id", "channel"])
                path = out_dir / f"predictions_{month}_{horizon}.csv"
                df.to_csv(path, index=False)
                print(f"{path.name}: {len(df)} rows", flush=True)


if __name__ == "__main__":
    main()
