"""Grouped TreeSHAP explanations for the peaks v2 LightGBM bundle.

Reads features from ``forecast_features.parquet`` plus the row-aligned
``peak_event_structure_features.parquet`` and explains any prediction row
(alerts and non-alerts).  ``--examples`` writes five real October examples
(correct alert, false alert, missed peak, correct quiet hour, extra lead).
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

import explain_local_peaks as v1
from peak_event_structure import AlignedReader
from train_local_peaks import model_inputs


RESULTS_DIR = Path("retraining_results/peaks_v2")
KEYS = ["issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel"]


def feature_group(column: str) -> str:
    if column in ("ev_best_rate", "ev_best_rate_coarse", "ev_best_rate_n"):
        return "Past label rate of the active event type"
    if column.startswith("ev_post_"):
        return "Hours just after an event (e.g. match end)"
    if column in ("ev_best_hours_since_start", "ev_best_hours_to_end",
                  "ev_best_duration_h", "ev_best_frac_elapsed"):
        return "Position inside the event window"
    if column.startswith("ev_"):
        return "Active event type, impact and overlap"
    return v1._feature_group(column)


def load_feature_rows(frame: pd.DataFrame, bundle: dict, features: Path) -> pd.DataFrame:
    wanted = pd.MultiIndex.from_frame(frame[["issued_at", "timestamp_hour", "lead_hours"]])
    reader = AlignedReader(features, Path(bundle["structure_file"]))

    def select(keys):
        return pd.MultiIndex.from_frame(keys[["issued_at", "timestamp_hour", "lead_hours"]]).isin(wanted)

    rows = reader.read(list(bundle["feature_columns"]), select)
    for column in ("bank_id", "channel"):
        rows[column] = rows[column].astype(str)
    left = frame.copy()
    for column in ("bank_id", "channel"):
        left[column] = left[column].astype(str)
    merged = left.merge(rows, on=KEYS, how="left", validate="one_to_one", suffixes=("", "_feat"))
    if merged[bundle["feature_columns"][0]].isna().any() and len(merged):
        missing = merged[bundle["feature_columns"]].isna().all(axis=1)
        if missing.any():
            raise ValueError("Some prediction rows have no feature row.")
    return merged


def explain_rows(frame: pd.DataFrame, bundle: dict, threads: int = 1, top: int = 6) -> list[dict]:
    model = bundle["models"]["lightgbm"]
    features = list(bundle["feature_columns"])
    thresholds = {int(k): v for k, v in bundle["thresholds"]["lightgbm"].items()}
    inputs = model_inputs(frame, features, bundle["categories"])
    scores = v1._probabilities(model, "lightgbm", inputs, threads)
    if "lightgbm_score" in frame and not np.allclose(frame["lightgbm_score"], scores, atol=1e-7):
        raise ValueError("Recomputed scores differ from the saved predictions.")
    reference, points = v1._score_contributions(model, "lightgbm", inputs, scores, len(features), threads)
    groups = {}
    for index, column in enumerate(features):
        groups.setdefault(feature_group(column), []).append(index)
    out = []
    for pos, row in enumerate(frame.itertuples(index=False)):
        threshold = float(thresholds.get(int(row.lead_hours), bundle["fallback_thresholds"]["lightgbm"]))
        drivers = []
        for name, indexes in groups.items():
            values = points[pos, indexes]
            strongest = indexes[int(np.argmax(np.abs(values)))]
            drivers.append({
                "name": name,
                "score_contribution_pp": round(float(values.sum()), 3),
                "strongest_feature": features[strongest],
                "strongest_feature_value": v1._source_value(inputs.iat[pos, strongest]),
            })
        drivers.sort(key=lambda d: -abs(d["score_contribution_pp"]))
        order = np.argsort(-np.abs(points[pos]))[:top]
        payload = {
            "bank_id": row.bank_id,
            "channel": row.channel,
            "issued_at": row.issued_at.isoformat(),
            "timestamp_hour": row.timestamp_hour.isoformat(),
            "lead_hours": int(row.lead_hours),
            "peak_score": round(float(scores[pos]), 6),
            "reference_peak_score": round(float(reference[pos]), 6),
            "peak_threshold": round(threshold, 6),
            "alert": bool(scores[pos] >= threshold),
            "drivers": drivers[:top],
            "top_features": [
                {"feature": features[i], "value": v1._source_value(inputs.iat[pos, i]),
                 "score_contribution_pp": round(float(points[pos, i]), 3)}
                for i in order
            ],
        }
        if hasattr(row, "labelled_peak"):
            payload["labelled_peak"] = bool(row.labelled_peak)
        if hasattr(row, "label_completed_diag"):
            payload["label_completed_diag"] = bool(row.label_completed_diag)
        out.append(payload)
    return out


def pick_examples(preds: pd.DataFrame) -> list[tuple[str, pd.Series]]:
    """Deterministic, real October cases covering every outcome and every lead."""
    tp = preds["lightgbm_peak"] & preds["labelled_peak"]
    fp = preds["lightgbm_peak"] & ~preds["labelled_peak"]
    fn = ~preds["lightgbm_peak"] & preds["labelled_peak"]
    tn = ~preds["lightgbm_peak"] & ~preds["labelled_peak"]
    lead = preds["lead_hours"]
    chosen = []

    def median_row(mask):
        rows = preds.loc[mask]
        if rows.empty:
            return None
        target = rows["lightgbm_score"].median()
        return rows.iloc[int(np.argmin(np.abs(rows["lightgbm_score"].to_numpy() - target)))]

    def top_row(mask, ascending=False):
        rows = preds.loc[mask].sort_values(["lightgbm_score", "issued_at"], ascending=[ascending, True])
        return None if rows.empty else rows.iloc[0]

    def first(*candidates):
        for c in candidates:
            if c is not None:
                return c
        return None

    chosen.append(("correct alert (labelled peak, alert raised)", median_row(tp & lead.eq(24))))
    chosen.append(("false alert (alert raised, no label)", first(top_row(fp & lead.eq(1)), top_row(fp))))
    chosen.append(("missed peak (labelled, no alert)", first(top_row(fn & lead.eq(168)), top_row(fn))))
    chosen.append(("correct quiet hour inside an announced event (no alert, no label)",
                   first(top_row(tn & lead.eq(24) & preds["event_rule"]), top_row(tn & lead.eq(24)))))
    chosen.append(("7-days-ahead alert (+168h, labelled peak)",
                   first(median_row(tp & lead.eq(168)), median_row(preds["lightgbm_peak"] & lead.eq(168)))))
    return [(name, row) for name, row in chosen if row is not None]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--models", type=Path,
                   help="Default: peak_models.joblib, or for --examples the out-of-time model that "
                        "scored the test month (peak_models_eval_test.joblib) when it exists.")
    p.add_argument("--predictions", type=Path, default=RESULTS_DIR / "peak_predictions.parquet")
    p.add_argument("--features", type=Path, default=Path("forecast_features.parquet"))
    p.add_argument("--split", choices=("validation", "test"), default="test")
    p.add_argument("--examples", action="store_true", help="Write five example explanations.")
    p.add_argument("--output", type=Path)
    p.add_argument("--limit", type=int, default=12, help="Top alerts to explain without --examples.")
    p.add_argument("--threads", type=int, default=1)
    args = p.parse_args()
    if args.models is None:
        eval_bundle = RESULTS_DIR / "peak_models_eval_test.joblib"
        use_eval = args.split == "test" and eval_bundle.exists()
        args.models = eval_bundle if use_eval else RESULTS_DIR / "peak_models.joblib"
    bundle = joblib.load(args.models)
    preds = pd.read_parquet(args.predictions, filters=[("split", "=", args.split)])
    if args.examples:
        picked = pick_examples(preds)
        frame = pd.DataFrame([row for _, row in picked]).reset_index(drop=True)
        names = [name for name, _ in picked]
        output = args.output or RESULTS_DIR / "examples.json"
    else:
        frame = preds.loc[preds["lightgbm_peak"]].sort_values("lightgbm_score", ascending=False).head(args.limit)
        names = None
        output = args.output or RESULTS_DIR / "peak_explanations.json"
    frame = load_feature_rows(frame.reset_index(drop=True), bundle, args.features)
    explanations = explain_rows(frame, bundle, args.threads)
    if names:
        for name, item in zip(names, explanations):
            item["case"] = name
            item["outcome"] = (
                ("true alert" if item["labelled_peak"] else "false alert") if item["alert"]
                else ("missed peak" if item["labelled_peak"] else "correct quiet hour"))
    output.write_text(json.dumps({
        "model": "lightgbm",
        "bundle": str(args.models),
        "split": args.split,
        "method": "Grouped TreeSHAP (LightGBM pred_contrib), score percentage points",
        "interpretation": "Contributions describe the fitted model's score relative to its average "
                          "score and are associative, not causal. Labels are the original partial labels.",
        "explanations": explanations,
    }, indent=2, ensure_ascii=False, default=str) + "\n", encoding="utf-8")
    print(f"Saved {len(explanations)} explanations to {output}")


if __name__ == "__main__":
    main()
