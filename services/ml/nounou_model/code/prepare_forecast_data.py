"""Prepare the shared, point-in-time SATIM benchmark without fitting models."""

from __future__ import annotations

import argparse
from collections import defaultdict
from contextlib import ExitStack
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Iterator

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq


TIME_ZONE = "Africa/Algiers"
HOUR = pd.Timedelta(hours=1)
WEEK_HOURS = 168
BENCHMARK_LEADS = (1, 24, 168)
INTERMEDIATE_ORIGIN_STEP_HOURS = 25
MAX_BATCH_ROWS = 100_000
SPLITS = (
    ("train", "2025-01-01", "2026-09-01"),
    ("validation", "2026-09-01", "2026-10-01"),
    ("test", "2026-10-01", "2026-11-01"),
)

HOURLY_FILENAME = "hourly_transactions.parquet"
FEATURES_FILENAME = "forecast_features.parquet"
REPORT_FILENAME = "data_preparation_report.md"


class TransactionHistory:
    """Index observed counts by elapsed local hour and bank-channel series."""

    def __init__(self, panel: pd.DataFrame) -> None:
        if panel.empty:
            raise ValueError("The hourly transaction panel is empty.")

        targets = panel["tx_count"].where(panel["is_complete"])
        observed = (
            panel.assign(observed_count=targets)
            .pivot(index="timestamp_hour", columns=["bank_id", "channel"], values="observed_count")
            .sort_index()
            .sort_index(axis=1)
        )
        observed.index = observed.index.tz_convert(TIME_ZONE)
        self.hours = pd.date_range(observed.index[0], observed.index[-1], freq="h")
        if not observed.index.isin(self.hours).all():
            raise ValueError("The hourly panel contains timestamps outside the hour grid.")

        observed = observed.reindex(self.hours).astype("float64")
        self.counts = observed.to_numpy()
        self.banks = observed.columns.get_level_values("bank_id").to_numpy()
        self.channels = observed.columns.get_level_values("channel").to_numpy()
        self.series_count = len(observed.columns)
        self.recent_means = {}
        self.recent_observations = {}
        for window in (24, WEEK_HOURS):
            rolling = observed.rolling(window, min_periods=1)
            self.recent_means[window] = rolling.mean().to_numpy(dtype=np.float32)
            self.recent_observations[window] = rolling.count().to_numpy(dtype=np.int16)

    @staticmethod
    def _at(
        values: np.ndarray,
        hour_positions: np.ndarray,
        series_positions: np.ndarray,
        fill: float = np.nan,
    ) -> np.ndarray:
        selected = values[hour_positions.clip(min=0), series_positions].copy()
        selected[hour_positions < 0] = fill
        return selected

    def rows_for_lead(
        self, split: str, origins: np.ndarray, lead: int
    ) -> pd.DataFrame:
        issue_positions = np.repeat(origins, self.series_count)
        series = np.tile(np.arange(self.series_count), len(origins))
        target_positions = issue_positions + lead - 1
        target_counts = self.counts[target_positions, series]

        # This is the labeled feature table. Unknown targets stay in the
        # hourly panel but have no training answer to attach to a forecast.
        valid = np.isfinite(target_counts)
        issue_positions = issue_positions[valid]
        series = series[valid]
        target_positions = target_positions[valid]
        target_counts = target_counts[valid].astype(np.int64)

        target_times = self.hours.take(target_positions)
        last_completed = issue_positions - 1
        same_hour_lags = np.column_stack(
            [
                self._at(self.counts, target_positions - weeks * WEEK_HOURS, series)
                for weeks in range(1, 5)
            ]
        )
        # At every lead through 168h, the previous week's matching bucket
        # finishes by issuance. Early or missing history remains unavailable.
        has_weekly_history = np.isfinite(same_hour_lags).any(axis=1)
        usual_count = np.full(len(series), np.nan, dtype=np.float32)
        usual_count[has_weekly_history] = np.nanmedian(
            same_hour_lags[has_weekly_history], axis=1
        )

        rows = {
            "split": np.full(len(series), split, dtype=object),
            "issued_at": self.hours.take(issue_positions),
            "timestamp_hour": target_times,
            "lead_hours": np.full(len(series), lead, dtype=np.int16),
            "bank_id": self.banks[series],
            "channel": self.channels[series],
            "target_tx_count": target_counts,
            "hour_of_day": target_times.hour.astype(np.int8),
            "day_of_week": target_times.dayofweek.astype(np.int8),
            "day_of_month": target_times.day.astype(np.int8),
            "month": target_times.month.astype(np.int8),
            "hour_of_week": (target_times.dayofweek * 24 + target_times.hour).astype(np.int16),
            "days_to_month_end": (target_times.days_in_month - target_times.day).astype(np.int8),
            "tx_count_last_completed_hour": self._at(
                self.counts, last_completed, series
            ).astype(np.float32),
            "usual_tx_count": usual_count,
        }
        for window in (24, WEEK_HOURS):
            rows[f"tx_count_mean_last_{window}h"] = self._at(
                self.recent_means[window], last_completed, series
            )
            rows[f"observed_hours_last_{window}h"] = self._at(
                self.recent_observations[window], last_completed, series, fill=0
            )
        for index in range(4):
            lag_hours = (index + 1) * WEEK_HOURS
            rows[f"tx_count_target_lag_{lag_hours}h"] = same_hour_lags[:, index].astype(
                np.float32
            )
        return pd.DataFrame(rows)

    def batches(self) -> Iterator[tuple[str, int, pd.DataFrame]]:
        issue_batch_size = max(1, MAX_BATCH_ROWS // self.series_count)
        for split, start, end in SPLITS:
            first, stop = self.hours.searchsorted(
                [pd.Timestamp(start, tz=TIME_ZONE), pd.Timestamp(end, tz=TIME_ZONE)]
            )
            for lead in range(1, WEEK_HOURS + 1):
                step = 1 if lead in BENCHMARK_LEADS else INTERMEDIATE_ORIGIN_STEP_HOURS
                # Stop before any target that falls in the next partition.
                origins = np.arange(first, stop - lead + 1, step, dtype=np.int64)
                for offset in range(0, len(origins), issue_batch_size):
                    rows = self.rows_for_lead(
                        split, origins[offset : offset + issue_batch_size], lead
                    )
                    if not rows.empty:
                        yield split, lead, rows


def write_forecast_features(
    path: Path, history: TransactionHistory, event_builder
) -> dict[str, dict[int, int]]:
    counts = {split: defaultdict(int) for split, _, _ in SPLITS}
    with ExitStack() as stack:
        writer = None
        for split, lead, rows in history.batches():
            events = event_builder.transform(rows)
            if not events.index.equals(rows.index):
                raise ValueError("Event features do not align with the forecast rows.")
            if not rows.columns.intersection(events.columns).empty:
                raise ValueError("Event features duplicate columns in the forecast rows.")
            table = pa.Table.from_pandas(
                pd.concat([rows, events], axis="columns"), preserve_index=False
            )
            if writer is None:
                writer = stack.enter_context(
                    pq.ParquetWriter(path, table.schema, compression="zstd")
                )
            writer.write_table(table)
            counts[split][lead] += len(rows)
        if writer is None:
            raise ValueError("No complete targets are available in the benchmark splits.")
    return counts


def quality_lines(report: dict) -> list[str]:
    lines = []
    for key, value in report.items():
        label = key.replace("_", " ").capitalize()
        if isinstance(value, dict):
            lines.append(f"- **{label}**")
            lines.extend(f"  {line}" for line in quality_lines(value))
        elif isinstance(value, (list, tuple)):
            lines.append(f"- **{label}** — {json.dumps(value, ensure_ascii=False)}")
        else:
            detail = f"{value:,}" if type(value) is int else str(value)
            lines.append(f"- **{label}** — {detail}")
    return lines


def write_report(
    path: Path,
    panel: pd.DataFrame,
    hourly_quality: dict,
    event_quality: dict,
    feature_counts: dict[str, dict[int, int]],
) -> None:
    complete = panel.loc[panel["is_complete"], "tx_count"]
    lines = [
        "# SATIM forecast data preparation",
        "",
        "The cleaned hourly panel and labeled forecast features are shared by both",
        "model candidates. All timestamps use Africa/Algiers.",
        "",
        "## Files",
        "",
        f"- `{HOURLY_FILENAME}` has one row per active hour, bank, and channel.",
        "  Known counts sum the operation-type counts. Genuine zero counts remain zero.",
        "  Missing or incomplete totals remain null and are marked incomplete.",
        f"- `{FEATURES_FILENAME}` has one row per issue hour, target hour, bank, and",
        "  channel. `target_tx_count` contains the known answer. `split` identifies",
        "  the benchmark partition. Use `lead_hours` to select each specialist's rows.",
        "- `peak_labels_train.csv` stays alongside the prepared data as an evaluation",
        "  reference for known historical windows.",
        "",
        "## Hourly quality checks",
        "",
        f"- Active bank–channel–hour rows — {len(panel):,}",
        f"- Complete hourly targets — {len(complete):,}",
        f"- Incomplete hourly targets — {len(panel) - len(complete):,}",
        f"- Genuine zero targets — {int(complete.eq(0).sum()):,}",
        f"- Sum across complete hourly targets — {int(complete.sum()):,}",
        *quality_lines(hourly_quality),
        "",
        "## Point-in-time inputs",
        "",
        "The target hour starts at the issue time plus `lead_hours - 1` hours.",
        "Recent counts use hours whose buckets ended by issuance. A recent mean uses",
        "the available counts in its 24- or 168-hour window. Observed-hour columns record",
        "how many observations entered each mean. Missing history stays null.",
        "`usual_tx_count` is the median of the available counts from the previous four",
        "matching weekly hours. The same-hour-last-week baseline uses `tx_count_target_lag_168h`.",
        "",
        "Event features use the event versions and approval information available at",
        "issuance, matched to the target hour and applicable bank and channel.",
        "",
        *quality_lines(event_quality),
        "",
        "## Comparison rows by split",
        "",
        "The three benchmark leads use every eligible hourly origin. Intermediate leads",
        "use a common set of origins spaced 25 hours apart within each split. This interval",
        "rotates through times of day. Both issue and target must be inside the split.",
        "The counts below include only rows with observed targets.",
        "",
        "| Split | Included dates | +1h | +24h | +168h | Intermediate leads | Total |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for split, start, end in SPLITS:
        counts = feature_counts[split]
        total = sum(counts.values())
        anchors = [counts[lead] for lead in BENCHMARK_LEADS]
        last = (pd.Timestamp(end) - pd.Timedelta(days=1)).date()
        lines.append(
            f"| {split} | {start} to {last} | {anchors[0]:,} | {anchors[1]:,} | "
            f"{anchors[2]:,} | {total - sum(anchors):,} | {total:,} |"
        )
    lines += [
        "",
        "Use September to select settings and October to report the head-to-head results.",
        "November 2026 is reserved for the jury.",
        "",
        "Regenerate locally with `python3 prepare_forecast_data.py` from the student pack directory.",
    ]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def prepare_data(data_dir: Path, output_dir: Path) -> None:
    from prepare_event_features import EventFeatureBuilder
    from prepare_hourly import build_hourly_panel

    panel, hourly_quality = build_hourly_panel(data_dir)
    history = TransactionHistory(panel)
    event_builder = EventFeatureBuilder(data_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    with TemporaryDirectory(prefix=".forecast-prep-", dir=output_dir) as stage:
        staging = Path(stage)
        panel.to_parquet(staging / HOURLY_FILENAME, index=False, compression="zstd")
        feature_counts = write_forecast_features(
            staging / FEATURES_FILENAME, history, event_builder
        )
        write_report(
            staging / REPORT_FILENAME,
            panel,
            hourly_quality,
            event_builder.quality_report(),
            feature_counts,
        )
        for name in (HOURLY_FILENAME, FEATURES_FILENAME, REPORT_FILENAME):
            (staging / name).replace(output_dir / name)

    for name in (HOURLY_FILENAME, FEATURES_FILENAME, REPORT_FILENAME):
        print(output_dir / name)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path.cwd(), help="Student pack directory")
    parser.add_argument(
        "--output-dir", type=Path, default=Path.cwd(), help="Directory for prepared files"
    )
    args = parser.parse_args()
    prepare_data(args.data_dir.resolve(), args.output_dir.resolve())


if __name__ == "__main__":
    main()
