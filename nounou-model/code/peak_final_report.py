"""Compact final tables for the peaks v2 model (reads the outputs of train_peaks_v2.py --final).

* Walk-forward per month (default lead 24h): F1, precision, recall, false alerts,
  missed peak hours on the original labels, plus June with CAL_0062 label-completed.
* Test month at leads 1/24/168 for the walk-forward model and for the model trained
  through the month before validation (official split), overall and per bank.
* The old rule "any announced event active = peak" for comparison.

Writes retraining_results/peaks_v2/final_report.json.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

RESULTS = Path("retraining_results/peaks_v2")
CAL_0062 = (pd.Timestamp("2026-06-18T07:00:00+01:00"), pd.Timestamp("2026-06-27T21:00:00+01:00"), ("GAB", "MOBILE"))


def metrics(y, a) -> dict:
    y, a = np.asarray(y, bool), np.asarray(a, bool)
    tp = int((y & a).sum()); al = int(a.sum()); pos = int(y.sum())
    return {"f1": round(2 * tp / (al + pos), 3) if al + pos else None,
            "precision": round(tp / al, 3) if al else None,
            "recall": round(tp / pos, 3) if pos else None,
            "false_alerts": al - tp, "missed": pos - tp, "peak_hours": pos}


def cal62(frame: pd.DataFrame) -> np.ndarray:
    start, stop, chans = CAL_0062
    t = frame["timestamp_hour"]
    return ((t >= start) & (t <= stop) & frame["channel"].astype(str).isin(chans)).to_numpy()


def table(rows: list[dict], cols: list[str]) -> str:
    return pd.DataFrame(rows)[cols].to_string(index=False)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--dir", type=Path, default=RESULTS)
    p.add_argument("--lead", type=int, default=24)
    args = p.parse_args()
    preds = pd.read_parquet(args.dir / "peak_predictions.parquet")
    out = {"walk_forward": [], "test_walk_forward": [], "test_holdout": [], "test_holdout_by_bank": []}

    for month, g in preds.loc[preds["lead_hours"].eq(args.lead)].groupby("test_month"):
        y = g["labelled_peak"].to_numpy()
        row = {"month": month, "labels": "original", "threshold": round(float(g["lightgbm_threshold"].iloc[0]), 4),
               **metrics(y, g["lightgbm_peak"])}
        row["event_rule_f1"] = metrics(y, g["event_rule"])["f1"]
        out["walk_forward"].append(row)
        if month == "2026-06":
            yc = y | cal62(g)
            out["walk_forward"].append({"month": month, "labels": "CAL_0062 completed",
                                        "threshold": row["threshold"], **metrics(yc, g["lightgbm_peak"]),
                                        "event_rule_f1": metrics(yc, g["event_rule"])["f1"]})
    test = preds.loc[preds["split"].eq("test")]
    for lead, g in test.groupby("lead_hours"):
        y = g["labelled_peak"].to_numpy()
        out["test_walk_forward"].append({"lead": int(lead), "model": "lightgbm", **metrics(y, g["lightgbm_peak"])})
        out["test_walk_forward"].append({"lead": int(lead), "model": "event_rule", **metrics(y, g["event_rule"])})
    hold_path = args.dir / "peak_predictions_test_holdout.parquet"
    if hold_path.exists():
        hold = pd.read_parquet(hold_path)
        out["holdout_name"] = str(hold["split"].iloc[0])
        for lead, g in hold.groupby("lead_hours"):
            y = g["labelled_peak"].to_numpy()
            out["test_holdout"].append({"lead": int(lead), "model": "lightgbm",
                                        "threshold": round(float(g["lightgbm_threshold"].iloc[0]), 4),
                                        **metrics(y, g["lightgbm_peak"])})
            out["test_holdout"].append({"lead": int(lead), "model": "event_rule", **metrics(y, g["event_rule"])})
            for bank, b in g.groupby("bank_id", observed=True):
                yb = b["labelled_peak"].to_numpy()
                out["test_holdout_by_bank"].append({"lead": int(lead), "bank": str(bank),
                                                    **metrics(yb, b["lightgbm_peak"]),
                                                    "event_rule_f1": metrics(yb, b["event_rule"])["f1"]})
    (args.dir / "final_report.json").write_text(json.dumps(out, indent=1))
    pd.set_option("display.width", 200)
    cols = ["f1", "precision", "recall", "false_alerts", "missed", "peak_hours"]
    print(f"Walk-forward, lead {args.lead}h:")
    print(table(out["walk_forward"], ["month", "labels", "threshold"] + cols + ["event_rule_f1"]))
    print("\nTest month, walk-forward model (trained through the previous month):")
    print(table(out["test_walk_forward"], ["lead", "model"] + cols))
    if out["test_holdout"]:
        print(f"\nTest month, {out['holdout_name']}:")
        print(table(out["test_holdout"], ["lead", "model"] + cols))
        print("\nPer bank (same model):")
        print(table(out["test_holdout_by_bank"], ["lead", "bank"] + cols + ["event_rule_f1"]))


if __name__ == "__main__":
    main()
