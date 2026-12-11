"""Compare the peak-weighted model with the first benchmark.

All choices (peak weight, alert sensitivity) are made on September. October is only scored.

Usage: python3 compare_peak_model.py <benchmark_predictions.parquet> <peak_predictions.parquet>
"""

import sys

import numpy as np
import pandas as pd

KEYS = ["split", "issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel"]
WEIGHTS = ("peak_weight_1", "peak_weight_3", "peak_weight_8")
OLD = {
    "Copy last week": "seasonal_naive_prediction",
    "Shared model (v1)": "shared_hgb_prediction",
    "3 LightGBM models (v1)": "per_horizon_lgbm_prediction",
}
# An alert fires when forecast > factor * peak cutoff. 1.00 is the original rule.
FACTORS = np.round(np.arange(0.60, 1.201, 0.01), 2)

old = pd.read_parquet(sys.argv[1])
new = pd.read_parquet(sys.argv[2])
data = old.merge(new[KEYS + list(WEIGHTS)], on=KEYS, how="inner", validate="one_to_one")
assert len(data) == len(old) == len(new), (len(data), len(old), len(new))
data = data[data.target_tx_count.notna() & data.seasonal_naive_prediction.notna()].copy()
data["cutoff"] = np.maximum(25.0, 1.35 * data.usual_tx_count)
data["peak"] = data.target_tx_count > data.cutoff


def score(rows, column, factor=1.0):
    alert = rows[column] > factor * rows.cutoff
    caught = int((alert & rows.peak).sum())
    peaks, alerts = int(rows.peak.sum()), int(alert.sum())
    error = (rows[column] - rows.target_tx_count).abs()
    return {
        "accuracy": 100 - 100 * error.sum() / rows.target_tx_count.sum(),
        "mae": error.mean(),
        "peaks": peaks,
        "caught": caught,
        "false_alarms": alerts - caught,
        "f1": 2 * caught / (alerts + peaks) if alerts + peaks else 0.0,
    }


def best_factor(rows, column):
    return max(FACTORS, key=lambda factor: score(rows, column, factor)["f1"])


september = data[data.split == "validation"]
october = data[data.split == "test"]
leads = (1, 24, 168)

print("== September: choosing the peak weight ==")
summary = {}
for column in WEIGHTS:
    mae = score(september, column)["mae"]
    f1 = np.mean([
        score(rows, column, best_factor(rows, column))["f1"]
        for rows in (september[september.lead_hours == lead] for lead in leads)
    ])
    summary[column] = (mae, f1)
    print(f"{column}: MAE {mae:.1f}, mean peak F1 {f1:.3f}")
lowest = min(mae for mae, _ in summary.values())
chosen = max((c for c in WEIGHTS if summary[c][0] <= 1.10 * lowest), key=lambda c: summary[c][1])
print(f"Chosen (best F1 with MAE within 10% of the lowest): {chosen}")

models = {**OLD, "New one-model LightGBM": chosen}
results = []
for lead in leads:
    for name, column in models.items():
        tune = september[september.lead_hours == lead]
        test = october[october.lead_hours == lead]
        factor = best_factor(tune, column)
        plain, tuned = score(test, column), score(test, column, factor)
        results.append({
            "lead_hours": lead,
            "model": name,
            "accuracy_pct": round(plain["accuracy"], 2),
            "peaks": plain["peaks"],
            "caught_original_rule": plain["caught"],
            "false_original_rule": plain["false_alarms"],
            "alert_factor": factor,
            "caught_tuned": tuned["caught"],
            "false_tuned": tuned["false_alarms"],
            "f1_tuned": round(tuned["f1"], 3),
        })

table = pd.DataFrame(results)
pd.set_option("display.width", 200)
print("\n== October results ==")
print(table.to_string(index=False))
table.to_csv(sys.argv[2].replace("peak_predictions.parquet", "peak_comparison.csv"), index=False)
