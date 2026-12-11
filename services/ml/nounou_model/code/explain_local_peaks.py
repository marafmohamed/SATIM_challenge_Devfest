"""Explain positive SATIM peak predictions with grouped native TreeSHAP."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.special import expit

from train_local_peaks import model_inputs


KEY_COLUMNS = ["split", "issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel"]
RESULTS_DIR = Path("retraining_results/peaks")


def _feature_group(column: str) -> str:
    if column.startswith("event_calendar_") and column.endswith("_payday_impact"):
        return "Payday and pension events"
    if column.startswith("event_calendar_"):
        return "Calendar event activity"
    if column.startswith("event_declared_"):
        return "Bank-declared events"
    if column in {"day_of_week", "hour_of_week", "hour_of_day"}:
        return "Weekday and time of day"
    if column in {"day_of_month", "month", "days_to_month_end"}:
        return "Monthly calendar patterns"
    if column == "usual_tx_count" or column.startswith("tx_count_target_lag_"):
        return "Typical weekly traffic"
    if column.startswith(("tx_count_", "observed_hours_")):
        return "Recent transaction history"
    if column in {"bank_id", "channel"}:
        return "Bank and payment channel"
    if column == "lead_hours":
        return "Forecast lead time"
    return "Other model inputs"


def _model_data(model_name: str, inputs: pd.DataFrame, categories: dict):
    if model_name == "catboost":
        from catboost import Pool

        return Pool(inputs, cat_features=list(categories))
    if model_name == "lightgbm":
        return inputs
    raise ValueError(f"Unsupported peak model {model_name!r}.")


def _probabilities(model, model_name: str, inputs, threads: int) -> np.ndarray:
    thread_args = {"thread_count": threads} if model_name == "catboost" else {"num_threads": threads}
    return np.asarray(model.predict_proba(inputs, **thread_args)[:, 1], dtype=np.float64)


def _score_contributions(
    model, model_name: str, inputs, scores: np.ndarray, feature_count: int, threads: int
):
    if model_name == "catboost":
        native = model.get_feature_importance(inputs, type="ShapValues", thread_count=threads)
    else:
        native = model.predict(inputs, pred_contrib=True, num_threads=threads)
    shap = np.asarray(native, dtype=np.float64)
    if shap.shape != (len(scores), feature_count + 1) or not np.isfinite(shap).all():
        raise ValueError("Expected finite binary TreeSHAP values with one reference column.")

    contributions, raw_reference = shap[:, :-1], shap[:, -1]
    raw_change = contributions.sum(axis=1)
    reference = expit(raw_reference)
    reconstructed = expit(raw_reference + raw_change)
    if not np.allclose(reconstructed, scores, atol=1e-8, rtol=0):
        raise ValueError("TreeSHAP values do not reconstruct the classifier score.")

    # TreeSHAP adds on the raw log-odds scale. Apply one sigmoid slope per row
    # so the displayed effects preserve signs and sum to the score change.
    slope = np.divide(
        reconstructed - reference,
        raw_change,
        out=reference * (1 - reference),
        where=np.abs(raw_change) > 1e-9,
    )
    points = contributions * slope[:, None] * 100
    if not np.allclose(points.sum(axis=1), (scores - reference) * 100, atol=1e-6, rtol=0):
        raise ValueError("Percentage-point contributions do not sum to the score change.")
    return reference, points


def _source_value(value):
    if pd.isna(value):
        return None
    return value.item() if isinstance(value, np.generic) else value


def explain_peak_predictions(
    frame: pd.DataFrame,
    bundle: dict,
    *,
    model_name: str | None = None,
    threads: int = 1,
) -> list[dict]:
    """Explain only rows whose peak score meets the model's validated cutoff."""
    if frame.empty:
        return []
    model_name = model_name or bundle["selected_model"]
    model = bundle["models"][model_name]
    features = list(bundle["feature_columns"])
    categories = bundle["categories"]
    threshold_by_lead = {int(lead): value for lead, value in bundle["thresholds"][model_name].items()}
    thresholds = (
        frame["lead_hours"].map(threshold_by_lead)
        .fillna(bundle["fallback_thresholds"][model_name])
        .to_numpy(dtype=np.float64)
    )
    inputs = model_inputs(frame, features, categories)
    scores = _probabilities(model, model_name, _model_data(model_name, inputs, categories), threads)
    peaks = scores >= thresholds
    for column, values, tolerance in (
        (f"{model_name}_score", scores, 1e-7),
        (f"{model_name}_threshold", thresholds, 1e-7),
        (f"{model_name}_peak", peaks, 0),
    ):
        if column in frame and not np.allclose(frame[column].to_numpy(), values, atol=tolerance, rtol=0):
            raise ValueError(f"Recomputed predictions do not match the saved {column} values.")
    if not peaks.any():
        return []

    peak_frame = frame.loc[peaks]
    peak_inputs = inputs.loc[peaks]
    peak_scores = scores[peaks]
    peak_thresholds = thresholds[peaks]
    references, points = _score_contributions(
        model,
        model_name,
        _model_data(model_name, peak_inputs, categories),
        peak_scores,
        len(features),
        threads,
    )
    columns_by_group = {}
    for index, column in enumerate(features):
        columns_by_group.setdefault(_feature_group(column), []).append(index)
    payloads = []
    for pos, row in enumerate(peak_frame.itertuples(index=False)):
        drivers = []
        for group, indexes in columns_by_group.items():
            driver_points = points[pos, indexes]
            strongest = indexes[int(np.argmax(np.abs(driver_points)))]
            drivers.append({
                "name": group,
                "score_contribution_pp": float(driver_points.sum()),
                "strongest_feature": features[strongest],
                "strongest_feature_value": _source_value(peak_inputs.iat[pos, strongest]),
            })
        payloads.append({
            "bank_id": row.bank_id,
            "channel": row.channel,
            "issued_at": row.issued_at.isoformat(),
            "timestamp_hour": row.timestamp_hour.isoformat(),
            "lead_hours": int(row.lead_hours),
            "peak_score": float(peak_scores[pos]),
            "reference_peak_score": float(references[pos]),
            "peak_threshold": float(peak_thresholds[pos]),
            "drivers": sorted(drivers, key=lambda driver: -abs(driver["score_contribution_pp"])),
        })
    return payloads


def _matching_hour(value: str) -> pd.Timestamp:
    timestamp = pd.Timestamp(value)
    if timestamp.tz is None:
        return timestamp.tz_localize("Africa/Algiers")
    return timestamp.tz_convert("Africa/Algiers")


def _aligned_rows(args, bundle: dict, model_name: str) -> pd.DataFrame:
    score_column, threshold_column, peak_column = (
        f"{model_name}_{kind}" for kind in ("score", "threshold", "peak")
    )
    filters = [("split", "=", args.split)]
    for column, value in (
        ("bank_id", args.bank),
        ("channel", args.channel),
        ("lead_hours", args.lead_hours),
        ("timestamp_hour", args.target_hour),
        ("issued_at", args.issued_at),
    ):
        if value is not None:
            filters.append((column, "=", value))
    predictions = pd.read_parquet(
        args.predictions,
        columns=[*KEY_COLUMNS, score_column, threshold_column, peak_column],
        filters=filters,
    )
    predictions = predictions.loc[predictions[peak_column]].sort_values(
        [score_column, *KEY_COLUMNS], ascending=[False] + [True] * len(KEY_COLUMNS)
    )
    if not args.all:
        predictions = predictions.head(args.limit)
    if predictions.empty:
        return predictions
    if args.lead_hours is None:
        filters.append(("lead_hours", "in", predictions["lead_hours"].unique().tolist()))
    features = pd.read_parquet(
        args.features,
        columns=list(dict.fromkeys([*KEY_COLUMNS, *bundle["feature_columns"]])),
        filters=filters,
    )
    aligned = predictions.merge(features, on=KEY_COLUMNS, validate="one_to_one")
    if len(aligned) != len(predictions):
        raise ValueError("Some prediction keys do not have exactly one prepared feature row.")
    return aligned


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models", type=Path, default=RESULTS_DIR / "peak_models.joblib")
    parser.add_argument("--predictions", type=Path, default=RESULTS_DIR / "peak_predictions.parquet")
    parser.add_argument("--features", type=Path, default=Path("forecast_features.parquet"))
    parser.add_argument("--output", type=Path, default=RESULTS_DIR / "peak_explanations.json")
    parser.add_argument("--model", choices=("lightgbm", "catboost"), help="Defaults to the validation winner.")
    parser.add_argument("--split", choices=("validation", "test"), default="test")
    parser.add_argument("--bank")
    parser.add_argument("--channel")
    parser.add_argument("--lead-hours", type=int)
    parser.add_argument("--target-hour", type=_matching_hour)
    parser.add_argument("--issued-at", type=_matching_hour)
    parser.add_argument("--threads", type=int, default=1)
    count = parser.add_mutually_exclusive_group()
    count.add_argument("--limit", type=int, default=12)
    count.add_argument("--all", action="store_true")
    args = parser.parse_args()
    if args.limit < 1 or args.threads < 1:
        parser.error("--limit and --threads must be positive")

    bundle = joblib.load(args.models)
    model_name = args.model or bundle["selected_model"]
    rows = _aligned_rows(args, bundle, model_name)
    explanations = explain_peak_predictions(rows, bundle, model_name=model_name, threads=args.threads)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps({
        "model": model_name,
        "split": args.split,
        "method": "Grouped TreeSHAP",
        "contribution_unit": "Classifier score percentage points",
        "interpretation": "Contributions describe the fitted model's score and are associative estimates.",
        "explanations": explanations,
    }, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    print(f"Saved {len(explanations):,} {model_name} peak explanations to {args.output}")


if __name__ == "__main__":
    main()
