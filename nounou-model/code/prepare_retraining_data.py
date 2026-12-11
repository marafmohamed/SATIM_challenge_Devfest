"""Reconcile the SATIM benchmark and prepare weekly median inputs locally."""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from hashlib import file_digest
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from prepare_event_features import EventFeatureBuilder
from prepare_forecast_data import (
    BENCHMARK_LEADS,
    FEATURES_FILENAME,
    HOUR,
    HOURLY_FILENAME,
    SPLITS,
    TIME_ZONE,
    WEEK_HOURS,
    TransactionHistory,
)
from prepare_hourly import HOURLY_KEY, build_hourly_panel


MEDIAN_WEEKS = (4, 8, 12)
PEAK_TYPES = {"pic_événement", "pic_inexpliqué"}
LABEL_TYPES = PEAK_TYPES | {"baisse_événement", "incident_baisse", "maintenance"}
LABELS_FILENAME = "peak_labels_train.csv"
INPUT_FILES = (
    "transactions_hourly_train.csv",
    "banks.csv",
    "calendar_events.csv",
    "declared_events.csv",
    "event_audit_log.csv",
    LABELS_FILENAME,
    HOURLY_FILENAME,
    FEATURES_FILENAME,
)


def reconcile_hourly(root: Path) -> tuple[pd.DataFrame, dict]:
    rebuilt, quality = build_hourly_panel(root)
    saved = pd.read_parquet(root / HOURLY_FILENAME)
    if saved[HOURLY_KEY].isna().any().any() or saved.duplicated(HOURLY_KEY).any():
        raise ValueError("Saved hourly keys must be present and unique.")
    if not saved["tx_count"].notna().equals(saved["is_complete"]):
        raise ValueError("Saved hourly completeness does not match observed counts.")
    pd.testing.assert_frame_equal(
        saved.sort_values(HOURLY_KEY, ignore_index=True),
        rebuilt,
        check_dtype=False,
        check_exact=True,
    )
    return saved, quality


def verify_labels(root: Path, panel: pd.DataFrame) -> dict:
    labels = pd.read_csv(root / LABELS_FILENAME, dtype=str, keep_default_na=False)
    if labels["label_id"].eq("").any() or labels["label_id"].duplicated().any():
        raise ValueError("The peak-label file requires unique, nonempty labels.")
    if labels.drop(columns="label_id").duplicated().any():
        raise ValueError("The peak-label file repeats the same labelled window.")
    if not labels["label_type"].isin(LABEL_TYPES).all():
        raise ValueError("The peak-label file contains an unexpected label type.")
    if not labels["bank_id"].isin(["", *panel["bank_id"].unique()]).all():
        raise ValueError("A peak label has an unknown bank.")
    if not labels["channel"].isin(panel["channel"].unique()).all():
        raise ValueError("A peak label has an unknown channel.")

    for column in ("start_datetime", "end_datetime"):
        if not labels[column].str.fullmatch(r".+\+01:00").all():
            raise ValueError(f"{column} must include the local UTC+01:00 offset.")
        labels[column] = pd.to_datetime(labels[column], utc=True).dt.tz_convert(TIME_ZONE)
    if (
        (labels["start_datetime"] < panel["timestamp_hour"].min()).any()
        or (labels["end_datetime"] > panel["timestamp_hour"].max() + HOUR).any()
        or not labels["start_datetime"].lt(labels["end_datetime"]).all()
    ):
        raise ValueError("A peak label falls outside the historical interval or is empty.")

    event_ids = set()
    for filename, id_column in (
        ("calendar_events.csv", "event_id"),
        ("declared_events.csv", "declared_event_id"),
    ):
        events = pd.read_csv(root / filename, dtype=str, keep_default_na=False)
        linked = labels.merge(events, left_on="linked_event_id", right_on=id_column, validate="many_to_one")
        channel_matches = [
            channel in {part.strip() for part in event_channels.split(",")}
            for channel, event_channels in zip(linked["channel"], linked["channels_concerned"])
        ]
        if not all(channel_matches):
            raise ValueError(f"A label links to an event outside its channel in {filename}.")
        if filename == "declared_events.csv" and not linked["bank_id_x"].eq(linked["bank_id_y"]).all():
            raise ValueError("A label links to another bank's declared event.")
        event_ids.update(events[id_column])
    if set(labels["linked_event_id"]) - event_ids - {""}:
        raise ValueError("A peak label references an unknown event.")

    positive = labels.loc[labels["label_type"].isin(PEAK_TYPES)]
    crossings = {}
    boundaries = sorted(set(pd.date_range("2026-05-01", "2026-11-01", freq="MS", tz=TIME_ZONE)))
    for cutoff in boundaries:
        crossing = positive.loc[
            positive["start_datetime"].lt(cutoff) & positive["end_datetime"].gt(cutoff)
        ]
        if not crossing.empty:
            columns = ["label_id", "linked_event_id", "bank_id", "channel", "start_datetime", "end_datetime"]
            crossings[cutoff.date().isoformat()] = [
                {
                    **row,
                    "start_datetime": row["start_datetime"].isoformat(),
                    "end_datetime": row["end_datetime"].isoformat(),
                }
                for row in crossing[columns].to_dict("records")
            ]
    return {
        "status": "partial historical labels",
        "rows_by_type": labels["label_type"].value_counts().to_dict(),
        "positive_windows": len(positive),
        "positive_windows_crossing_fold_boundaries": crossings,
    }


def weekly_medians(panel: pd.DataFrame, history: TransactionHistory) -> pd.DataFrame:
    completed = panel.loc[panel["is_complete"], HOURLY_KEY]
    sidecar = completed.sort_values(HOURLY_KEY, ignore_index=True)
    target_positions = history.hours.get_indexer(sidecar["timestamp_hour"])
    known_series = pd.MultiIndex.from_arrays([history.banks, history.channels])
    series_positions = known_series.get_indexer(pd.MultiIndex.from_frame(sidecar[HOURLY_KEY[1:]]))
    lags = np.column_stack([
        history._at(history.counts, target_positions - weeks * WEEK_HOURS, series_positions)
        for weeks in range(1, max(MEDIAN_WEEKS) + 1)
    ])
    observed = np.isfinite(lags)
    for width in MEDIAN_WEEKS:
        has_history = observed[:, :width].any(axis=1)
        median = np.full(len(sidecar), np.nan, dtype=np.float32)
        median[has_history] = np.nanmedian(lags[has_history, :width], axis=1)
        sidecar[f"usual_tx_count_{width}w"] = median
    return sidecar


def audit_features(root: Path, history: TransactionHistory, sidecar: pd.DataFrame) -> dict:
    saved = pq.ParquetFile(root / FEATURES_FILENAME)
    event_builder = EventFeatureBuilder(root)
    for event in event_builder._versions:
        if event.count_column == event_builder.feature_columns.index("event_declared_count"):
            if event.bank_mask.bit_count() != 1:
                raise ValueError("A declared-event feature version has multi-bank scope.")

    bounds = {
        split: (pd.Timestamp(start, tz=TIME_ZONE), pd.Timestamp(stop, tz=TIME_ZONE))
        for split, start, stop in SPLITS
    }
    medians_4w = sidecar.set_index(HOURLY_KEY)["usual_tx_count_4w"]
    split_leads = {split: Counter() for split in bounds}
    monthly_leads = defaultdict(Counter)
    row_groups = 0
    total = 0
    target_zero_rows = 0
    for row_group, (split, lead, rebuilt) in enumerate(history.batches()):
        if row_group >= saved.num_row_groups:
            raise ValueError("The prepared feature file has missing forecast batches.")
        expected = pd.concat([rebuilt, event_builder.transform(rebuilt)], axis=1)
        rows = saved.read_row_group(row_group, use_threads=False).to_pandas(use_threads=False)
        pd.testing.assert_frame_equal(rows, expected, check_dtype=False, check_exact=True)
        key = ["issued_at", *HOURLY_KEY]
        if rows[key].isna().any().any() or rows.duplicated(key).any():
            raise ValueError(f"Forecast group {row_group} has missing or repeated keys.")
        target = rows["timestamp_hour"]
        issue = rows["issued_at"]
        start, stop = bounds[split]
        if not ((issue >= start) & (target < stop) & (target - issue == (lead - 1) * HOUR)).all():
            raise ValueError(f"Forecast group {row_group} crosses a split or has the wrong lead.")
        if not (target - (WEEK_HOURS - 1) * HOUR <= issue).all():
            raise ValueError(f"Forecast group {row_group} uses an unfinished weekly lag.")
        if rows["target_tx_count"].isna().any() or rows["target_tx_count"].lt(0).any():
            raise ValueError(f"Forecast group {row_group} includes a missing or negative target.")
        indexes = pd.MultiIndex.from_frame(rows[HOURLY_KEY])
        if not indexes.isin(medians_4w.index).all():
            raise ValueError(f"Forecast group {row_group} is missing keys in the median sidecar.")
        np.testing.assert_array_equal(
            medians_4w.reindex(indexes).to_numpy(),
            rows["usual_tx_count"].to_numpy(),
            err_msg=f"The new four-week median differs in forecast group {row_group}.",
        )
        if lead in BENCHMARK_LEADS:
            observed_months = target.dt.strftime("%Y-%m").value_counts()
            for month, count in observed_months.items():
                monthly_leads[month][lead] += int(count)
        row_groups += 1
        total += len(rows)
        target_zero_rows += int(rows["target_tx_count"].eq(0).sum())
        split_leads[split][lead] += len(rows)

    if row_groups != saved.num_row_groups or total != saved.metadata.num_rows:
        raise ValueError("Prepared forecast groups and row counts differ from the raw replay.")
    if sum(counts[1] for counts in split_leads.values()) != len(sidecar):
        raise ValueError("The sidecar contains unexpected keys outside the +1-hour target set.")
    return {
        "rows": total,
        "row_groups_reconciled": row_groups,
        "zero_target_rows": target_zero_rows,
        "missing_target_rows": 0,
        "four_week_feature_matches_all_rows": True,
        "splits": {
            split: {
                "starts_at_inclusive": bounds[split][0].isoformat(),
                "ends_before": bounds[split][1].isoformat(),
                "rows": sum(counts.values()),
                "rows_by_lead": dict(sorted(counts.items())),
            }
            for split, counts in split_leads.items()
        },
        "monthly_benchmark_leads_by_target_hour": {
            month: dict(sorted(counts.items())) for month, counts in sorted(monthly_leads.items())
        },
        "point_in_time_features": {
            "lead_convention": "target timestamp = issue timestamp + (lead_hours - 1) hours",
            "oldest_weekly_input": "target timestamp minus 12 weeks",
            "latest_weekly_input": "target timestamp minus one week, completed by issue time",
            "event_inputs_replayed_and_reconciled": event_builder.quality_report(),
            "declared_event_scope": "one declaring bank and listed channels, as of issuance",
        },
    }


def prepare_retraining_data(root: Path, output_dir: Path) -> None:
    hashes = {}
    for filename in INPUT_FILES:
        with (root / filename).open("rb") as source:
            hashes[filename] = file_digest(source, "sha256").hexdigest()
    panel, quality = reconcile_hourly(root)
    labels = verify_labels(root, panel)
    print(f"Reconciled {len(panel):,} hourly rows and checked all labelled windows.", flush=True)
    history = TransactionHistory(panel)
    sidecar = weekly_medians(panel, history)
    forecast = audit_features(root, history, sidecar)
    report = {
        "status": "passed",
        "input_sha256": hashes,
        "hourly": quality,
        "labels": labels,
        "forecast_features": forecast,
        "weekly_medians": {
            "rows": len(sidecar),
            "keys": HOURLY_KEY,
            "missing_rows_by_window": {
                str(weeks): int(sidecar[f"usual_tx_count_{weeks}w"].isna().sum())
                for weeks in MEDIAN_WEEKS
            },
            "genuine_zero_counts_kept": True,
        },
    }
    output_dir.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".retraining-prep-", dir=output_dir) as stage:
        staged_sidecar = Path(stage) / "weekly_medians.parquet"
        staged_report = Path(stage) / "data_audit.json"
        sidecar.to_parquet(staged_sidecar, index=False, compression="zstd")
        key_schema = pq.ParquetFile(root / FEATURES_FILENAME).schema_arrow
        sidecar_schema = pq.ParquetFile(staged_sidecar).schema_arrow
        if any(sidecar_schema.field(key).type != key_schema.field(key).type for key in HOURLY_KEY):
            raise ValueError("The weekly median sidecar uses incompatible key types.")
        staged_report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        staged_sidecar.replace(output_dir / staged_sidecar.name)
        staged_report.replace(output_dir / staged_report.name)
    print(f"Reconciled {forecast['rows']:,} forecast rows and wrote {len(sidecar):,} median keys.", flush=True)
    print(f"Verified chronological training, validation, and test splits in {output_dir / 'data_audit.json'}.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("."))
    parser.add_argument("--output-dir", type=Path, default=Path("retraining_data"))
    args = parser.parse_args()
    prepare_retraining_data(args.root, args.output_dir)


if __name__ == "__main__":
    main()
