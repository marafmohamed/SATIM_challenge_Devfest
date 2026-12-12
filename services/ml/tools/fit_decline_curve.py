"""Fit the technical-error curve of the simulator on REAL data from the challenge pack.

The pack has no technical metrics, but it does show a real pattern: once a bank goes above
about 80 % of its stated capacity (banks.capacity_tx_per_hour), declines rise above that
bank's usual rate for the same hour of day. Declines mix business and technical reasons, so
this is consistent with saturation without proving it.

This script measures that excess and fits a hinge   excess = slope * max(0, load - knee),
then writes the result, with the per-channel business decline rates and the bill-payment
shares used by the what-if, to tech_sim_calibration.json (aggregates only, no pack rows).

Usage:  python tools/fit_decline_curve.py --pack <student_pack_devFest> [--out tech_sim_calibration.json]
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

KNEES = (0.70, 0.72, 0.75, 0.78, 0.80, 0.82)
BANDS = [0.0, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 1.0]


def bank_hours(pack: Path) -> pd.DataFrame:
    """Real bank x hour volumes, load against capacity, decline rate, and excess decline
    against the same bank's median at that hour of day (hours below 60 % load)."""
    cap = pd.read_csv(pack / "banks.csv").set_index("bank_id")["capacity_tx_per_hour"]
    tx = pd.read_csv(pack / "transactions_hourly_train.csv")
    g = tx.groupby(["timestamp_hour", "bank_id"])[["tx_count", "declined_count"]].sum(min_count=1).reset_index()
    g = g[g["tx_count"] > 0].copy()
    g["load"] = g["tx_count"] / g["bank_id"].map(cap)
    g["decline_rate"] = g["declined_count"] / g["tx_count"]
    g["hour"] = g["timestamp_hour"].str[11:13].astype(int)
    base = g[g["load"] < 0.6].groupby(["bank_id", "hour"])["decline_rate"].median().rename("base")
    g = g.join(base, on=["bank_id", "hour"])
    g["excess"] = g["decline_rate"] - g["base"]
    return g.dropna(subset=["excess"])


def fit_hinge(g: pd.DataFrame, knee: float) -> dict:
    """Least-squares slope for each candidate knee, scored on the hour-weighted band means above
    0.7 load (where the effect lives). The chosen knee defaults to 0.75, the handoff's value that
    its calibration table and demo numbers use; every candidate is recorded for transparency."""
    g = g.assign(band=pd.cut(g["load"], BANDS))
    bands = g.groupby("band", observed=True).agg(hours=("excess", "size"), mean_load=("load", "mean"),
                                                 mean_excess=("excess", "mean")).reset_index()
    upper = bands[bands["mean_load"] >= 0.7]
    candidates = []
    for k in sorted({*KNEES, knee}):
        x = np.clip(g["load"] - k, 0, None)
        m = x > 0
        slope = float((x[m] * g["excess"][m]).sum() / (x[m] ** 2).sum())
        pred = slope * np.clip(upper["mean_load"] - k, 0, None)
        sse = float((upper["hours"] * (upper["mean_excess"] - pred) ** 2).sum())
        candidates.append({"knee": k, "slope": round(slope, 4), "band_sse": round(sse, 6)})
    chosen = next(c for c in candidates if c["knee"] == knee)
    bands["fitted_excess"] = chosen["slope"] * np.clip(bands["mean_load"] - knee, 0, None)
    return {
        "knee": knee,
        "slope": chosen["slope"],
        "candidates": candidates,
        "bands": [
            {
                "band": f"{b.band.left:.2f}-{b.band.right:.2f}",
                "hours": int(b.hours),
                "mean_load": round(float(b.mean_load), 4),
                "observed_excess": round(float(b.mean_excess), 4),
                "fitted_excess": round(float(b.fitted_excess), 4),
            }
            for b in bands.itertuples()
        ],
    }


def channel_rates(pack: Path) -> tuple[dict, dict]:
    """Business decline rate per channel (all history) and the share of deferrable bill
    payments (PAIEMENT_FACTURE) per bank x channel, both from real aggregates."""
    tx = pd.read_csv(pack / "transactions_hourly_train.csv",
                     usecols=["bank_id", "channel", "tx_type", "tx_count", "declined_count"])
    by_channel = tx.groupby("channel")[["tx_count", "declined_count"]].sum()
    decline = (by_channel["declined_count"] / by_channel["tx_count"]).round(4).to_dict()
    totals = tx.groupby(["bank_id", "channel"])["tx_count"].sum()
    bills = tx[tx["tx_type"] == "PAIEMENT_FACTURE"].groupby(["bank_id", "channel"])["tx_count"].sum()
    share = (bills / totals).fillna(0.0)
    bill_share: dict[str, dict[str, float]] = {}
    for (bank, channel), value in share.items():
        bill_share.setdefault(bank, {})[channel] = round(float(value), 4)
    return decline, bill_share


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--pack", type=Path, required=True)
    ap.add_argument("--knee", type=float, default=0.75, help="hinge knee (load); slope is fitted for it")
    ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parents[1] / "tech_sim_calibration.json")
    a = ap.parse_args()

    g = bank_hours(a.pack)
    hinge = fit_hinge(g, a.knee)
    decline, bill_share = channel_rates(a.pack)
    calibration = {
        "version": "tech-sim-calibration-v1",
        "source": "student_pack_devFest: transactions_hourly_train.csv + banks.csv (aggregates only)",
        "method": "excess decline = decline rate minus the bank's median at that hour of day (hours < 60 % load); "
                  "hinge least squares per knee, knee chosen on hour-weighted band means above 0.7 load",
        "caveat": "Declines mix business and technical reasons: the rise above ~80 % load is consistent with "
                  "saturation but the pack cannot prove the cause.",
        "error_curve": {"knee": hinge["knee"], "slope": hinge["slope"], "base_error": 0.002},
        "knee_candidates": hinge["candidates"],
        "bands": hinge["bands"],
        "business_decline_by_channel": decline,
        "bill_payment_share": bill_share,
        "bank_hours": int(len(g)),
    }
    a.out.write_text(json.dumps(calibration, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({k: calibration[k] for k in ("error_curve", "business_decline_by_channel")}, indent=2))
    for band in hinge["bands"]:
        print(band)


if __name__ == "__main__":
    main()
