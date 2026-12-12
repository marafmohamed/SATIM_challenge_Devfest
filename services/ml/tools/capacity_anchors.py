"""Real anchors for the synthetic technical-metrics layer (no synthetic data here).

Reads the challenge pack + the October predictions shipped in demo_data/ and prints:
  1. bank load = sum of all channels / banks.capacity_tx_per_hour (real history)
  2. decline rate by load band (the only real "error-like" signal in the pack)
  3. the busiest real hours per bank (what overload demos should be built on)
  4. October forecast load per bank and the probability that load > 85 %,
     derived from the model's 80 % interval (method documented in 05_TECH_METRICS_GUIDE.md)

Usage:  python tools/capacity_anchors.py --pack /path/to/student_pack --demo demo_data
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import norm

Z80 = norm.ppf(0.9)  # 1.2816: an 80 % central interval spans +-1.2816 sigma


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pack", type=Path, required=True, help="folder with transactions_hourly_train.csv and banks.csv")
    ap.add_argument("--demo", type=Path, default=Path(__file__).resolve().parents[1] / "demo_data")
    ap.add_argument("--risk-load", type=float, default=0.85)
    a = ap.parse_args()

    banks = pd.read_csv(a.pack / "banks.csv").set_index("bank_id")
    cap = banks["capacity_tx_per_hour"]
    tx = pd.read_csv(a.pack / "transactions_hourly_train.csv")
    g = tx.groupby(["timestamp_hour", "bank_id"])[["tx_count", "declined_count"]].sum(min_count=1).reset_index()
    g["load"] = g["tx_count"] / g["bank_id"].map(cap)
    g["decline_rate"] = g["declined_count"] / g["tx_count"]

    print("\n1. Real bank load (all channels / capacity_tx_per_hour)")
    print(g.groupby("bank_id")["load"].describe(percentiles=[0.5, 0.9, 0.99]).round(3).to_string())
    print(f"hours with load > 0.80: {(g['load'] > 0.8).sum()}, > 1.00: {(g['load'] > 1).sum()}")

    print("\n2. Decline rate by load band (business + technical declines mixed)")
    g["band"] = pd.cut(g["load"], [0, 0.2, 0.4, 0.6, 0.8, 1.0, 9])
    print(g.groupby("band", observed=True)["decline_rate"].agg(hours="size", mean="mean",
          p90=lambda s: s.quantile(0.9)).round(4).to_string())

    print("\n2b. Excess decline vs load, controlling for bank x hour of day, and a hinge fit")
    g["hour"] = pd.to_datetime(g["timestamp_hour"].str[:19]).dt.hour
    base = g[g["load"] < 0.6].groupby(["bank_id", "hour"])["decline_rate"].median().rename("base")
    g = g.join(base, on=["bank_id", "hour"])
    g["excess"] = g["decline_rate"] - g["base"]
    g["band2"] = pd.cut(g["load"], [0, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 1.0])
    print(g.groupby("band2", observed=True)["excess"].agg(hours="size", mean_excess="mean").round(4).to_string())
    ok = g.dropna(subset=["excess", "load"])
    for r0 in (0.75, 0.78, 0.80):
        x = np.clip(ok["load"] - r0, 0, None)
        m = x > 0
        k = float((x[m] * ok["excess"][m]).sum() / (x[m] ** 2).sum())
        print(f"hinge  excess = {k:.3f} * max(0, load - {r0})   -> at 0.85: {k * max(0, .85 - r0):.4f}, at 0.95: {k * max(0, .95 - r0):.4f}")

    print("\n3. Busiest real hours per bank")
    top = g.sort_values("load", ascending=False).groupby("bank_id").head(3)
    print(top[["bank_id", "timestamp_hour", "tx_count", "load", "decline_rate"]].round(3).to_string(index=False))

    pred = a.demo / "volume_predictions_sep_oct.parquet"
    if pred.exists():
        p = pd.read_parquet(pred)
        p = p[(p["split"] == "test") & (p["lead_hours"] == 24)]
        # log-normal per channel from the 80 % interval; channels summed assuming perfect correlation
        # (conservative: upper bounds add up). sigma_bank from the summed bounds.
        b = p.groupby(["timestamp_hour", "bank_id"])[["lightgbm_v2", "lower_80", "upper_80", "target_tx_count"]].sum().reset_index()
        b["cap"] = b["bank_id"].map(cap)
        b["load_forecast"] = b["lightgbm_v2"] / b["cap"]
        b["load_actual"] = b["target_tx_count"] / b["cap"]
        sigma = (np.log(b["upper_80"].clip(lower=1)) - np.log(b["lower_80"].clip(lower=1))) / (2 * Z80)
        b["p_over"] = 1 - norm.cdf((np.log(a.risk_load * b["cap"]) - np.log(b["lightgbm_v2"].clip(lower=1))) / sigma.clip(lower=1e-3))
        print(f"\n4. October 2026, 24h-ahead forecast (eval model): load and P(load > {a.risk_load:.0%})")
        print(b.groupby("bank_id").agg(max_load_forecast=("load_forecast", "max"), max_load_actual=("load_actual", "max"),
              hours_p_over_30pct=("p_over", lambda s: int((s > 0.3).sum())),
              actual_hours_over=("load_actual", lambda s: int((s > a.risk_load).sum()))).round(3).to_string())
        hi = b[b["p_over"] > 0.3]
        if len(hi):
            hit = (hi["load_actual"] > a.risk_load).mean()
            print(f"hours flagged (p>0.3): {len(hi)}; of those actually above {a.risk_load:.0%}: {hit:.0%}")
        print(b.sort_values("p_over", ascending=False).head(5)[["timestamp_hour", "bank_id", "load_forecast", "load_actual", "p_over"]].round(3).to_string(index=False))


if __name__ == "__main__":
    main()
