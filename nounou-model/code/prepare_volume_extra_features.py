"""Build extra point-in-time inputs for the v2 transaction-count model.

The output has exactly the same rows, order and row groups as
``forecast_features.parquet`` so both files can be read side by side.

Every transaction input uses only hours that finished before ``issued_at``
(position <= issue - 1). For leads up to 168h, ``target - k * 168h`` with k >= 1
is always at or before ``issue - 1``. Event inputs use only event versions whose
audit interval contains ``issued_at`` (the same rule as prepare_event_features).
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from time import perf_counter

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

from prepare_event_features import CHANNEL_MASKS, FEATURE_COLUMNS, HOUR_NS, EventFeatureBuilder
from prepare_forecast_data import TIME_ZONE, WEEK_HOURS, TransactionHistory


KEY_COLUMNS = ["issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel"]
MAX_WEEKS = 12
YEAR_WEEKS = 52
CAP_HOURS = 168.0


def _safe_ratio(numerator, denominator, low=0.0, high=10.0):
    with np.errstate(divide="ignore", invalid="ignore"):
        ratio = numerator / np.where(denominator > 0, denominator, np.nan)
    return np.clip(ratio, low, high).astype(np.float32)


class History:
    def __init__(self, panel: pd.DataFrame):
        base = TransactionHistory(panel)
        self.hours = base.hours
        self.counts = base.counts  # float64, NaN when unknown
        self.series = pd.MultiIndex.from_arrays([base.banks, base.channels])
        self.mean24 = base.recent_means[24].astype(np.float64)
        self.mean168 = base.recent_means[WEEK_HOURS].astype(np.float64)
        # Normal level of every hour: median of the same hour over the 12 previous weeks
        # (reads only hours at least one week earlier).
        lagged = np.full((MAX_WEEKS, *self.counts.shape), np.nan)
        for k in range(1, MAX_WEEKS + 1):
            lagged[k - 1, k * WEEK_HOURS:] = self.counts[:-k * WEEK_HOURS]
        with np.errstate(all="ignore"):
            import warnings

            warnings.simplefilter("ignore", RuntimeWarning)
            self.normal12 = np.nanmedian(lagged, axis=0)
            ratio = self.counts / np.where(self.normal12 >= 5, self.normal12, np.nan)
        del lagged
        # Consecutive abnormal hours ending at each hour (an unknown hour breaks the run).
        self.run_high = np.zeros(self.counts.shape, dtype=np.float32)
        self.run_low = np.zeros(self.counts.shape, dtype=np.float32)
        for h in range(len(ratio)):
            prev_high = self.run_high[h - 1] if h else 0
            prev_low = self.run_low[h - 1] if h else 0
            self.run_high[h] = np.where(ratio[h] > 1.4, prev_high + 1, 0)
            self.run_low[h] = np.where(ratio[h] < 0.6, prev_low + 1, 0)
        valid = np.isfinite(self.counts) & np.isfinite(self.normal12)
        self.cum_count = np.vstack([np.zeros((1, self.counts.shape[1])),
                                    np.cumsum(np.where(valid, self.counts, 0.0), axis=0)])
        self.cum_normal = np.vstack([np.zeros((1, self.counts.shape[1])),
                                     np.cumsum(np.where(valid, self.normal12, 0.0), axis=0)])

    def at(self, values, hours, series):
        valid = (hours >= 0) & (hours < len(values))
        out = np.full(len(hours), np.nan, dtype=np.float64)
        out[valid] = values[hours[valid], series[valid]]
        return out


def transaction_features(history: History, issue, target, series, lead, launch_age_days):
    last = issue - 1
    counts = history.counts
    lags = np.column_stack([
        history.at(counts, target - k * WEEK_HOURS, series) for k in range(1, MAX_WEEKS + 1)
    ])
    if np.any(target - WEEK_HOURS > last):
        raise ValueError("A weekly lag would read an hour after issuance.")
    out = {}
    with np.errstate(all="ignore"):
        import warnings

        warnings.simplefilter("ignore", RuntimeWarning)
        for width in (4, 8, 12):
            window = lags[:, :width]
            out[f"same_hour_median_{width}w"] = np.nanmedian(window, axis=1)
            out[f"same_hour_mean_{width}w"] = np.nanmean(window, axis=1)
            out[f"same_hour_std_{width}w"] = np.nanstd(window, axis=1)
            out[f"same_hour_min_{width}w"] = np.nanmin(window, axis=1)
            out[f"same_hour_max_{width}w"] = np.nanmax(window, axis=1)
        out["same_hour_cv_12w"] = _safe_ratio(out["same_hour_std_12w"], out["same_hour_mean_12w"])
        # Robust slope: recent four weeks against weeks 9-12.
        out["same_hour_trend_4v12"] = _safe_ratio(
            out["same_hour_mean_4w"], np.nanmean(lags[:, 8:12], axis=1)
        )

        # Most recent finished day at the same clock hour, then a 3-day mean.
        days = np.ceil(lead / 24).astype(np.int64)
        daily = np.column_stack([
            history.at(counts, target - (days + extra) * 24, series) for extra in range(3)
        ])
        if np.any(target - days * 24 > last):
            raise ValueError("A daily lag would read an hour after issuance.")
        out["same_hour_latest_day"] = daily[:, 0]
        out["same_hour_mean_last3_days"] = np.nanmean(daily, axis=1)

        # Last year (52 weeks keeps the weekday). Ratio to its own then-usual level.
        year = target - YEAR_WEEKS * WEEK_HOURS
        yearly = np.column_stack([
            history.at(counts, year + shift * WEEK_HOURS, series) for shift in (-1, 0, 1)
        ])
        out["last_year_same_hour"] = yearly[:, 1]
        out["last_year_same_hour_mean3w"] = np.nanmean(yearly, axis=1)
        year_usual = np.nanmedian(np.column_stack([
            history.at(counts, year - k * WEEK_HOURS, series) for k in range(1, 5)
        ]), axis=1)
        out["last_year_lift"] = _safe_ratio(yearly[:, 1], year_usual)
        out["last_year_growth_168h"] = _safe_ratio(
            history.at(history.mean168, last, series),
            history.at(history.mean168, last - YEAR_WEEKS * WEEK_HOURS, series),
        )

        # Activity right before issuance compared with its usual level.
        last_hours = np.column_stack([history.at(counts, last - j, series) for j in range(3)])
        last_usual = np.column_stack([
            np.nanmedian(np.column_stack([
                history.at(counts, last - j - k * WEEK_HOURS, series) for k in range(1, 5)
            ]), axis=1)
            for j in range(3)
        ])
        out["last_hour_usual"] = last_usual[:, 0]
        out["last_hour_ratio"] = _safe_ratio(last_hours[:, 0], last_usual[:, 0])
        out["last_3h_ratio"] = _safe_ratio(
            np.nansum(last_hours, axis=1), np.nansum(last_usual, axis=1)
        )
        mean24 = history.at(history.mean24, last, series)
        mean168 = history.at(history.mean168, last, series)
        prior24 = np.nanmean(np.column_stack([
            history.at(history.mean24, last - k * WEEK_HOURS, series) for k in range(1, 5)
        ]), axis=1)
        prior168 = np.nanmean(np.column_stack([
            history.at(history.mean168, last - k * WEEK_HOURS, series) for k in range(1, 5)
        ]), axis=1)
        out["ratio_24h_vs_prior4w"] = _safe_ratio(mean24, prior24)
        out["ratio_24h_vs_last_week"] = _safe_ratio(
            mean24, history.at(history.mean24, last - WEEK_HOURS, series)
        )
        out["ratio_168h_vs_prior4w"] = _safe_ratio(mean168, prior168)
        out["ratio_168h_vs_4w_ago"] = _safe_ratio(
            mean168, history.at(history.mean168, last - 4 * WEEK_HOURS, series)
        )
        # Explicit products are hard for trees to rebuild from ratios.
        level = np.clip(out["ratio_168h_vs_prior4w"], 0.5, 2.0)
        out["median_12w_x_trend168"] = out["same_hour_median_12w"] * level
        out["median_4w_x_trend24"] = out["same_hour_median_4w"] * np.clip(
            out["ratio_24h_vs_prior4w"], 0.5, 2.0
        )
        out["median_4w_x_last3h"] = out["same_hour_median_4w"] * np.clip(
            out["last_3h_ratio"], 0.25, 4.0
        )
    out["channel_age_days"] = launch_age_days
    return {name: np.asarray(values, dtype=np.float32) for name, values in out.items()}


def nowcast_features(history: History, issue, series, lead, since_start, columns) -> dict:
    """What is happening right now, from hours that finished before issuance.

    - nowcast_last_hour_vs_12w: last finished hour / its 12-week normal
    - nowcast_run_high_h / nowcast_run_low_h: consecutive finished hours above 1.4x / below 0.6x normal
    - event_running_ratio: actual / normal over the finished hours of the event active at the
      target (at most the last 48), NaN when the event has not started yet at issuance
    - products with the usual level, which trees cannot rebuild from ratios
    """
    last = issue - 1
    out = {}
    with np.errstate(all="ignore"):
        normal_last = history.at(history.normal12, last, series)
        out["nowcast_last_hour_vs_12w"] = _safe_ratio(
            history.at(history.counts, last, series), np.where(normal_last >= 5, normal_last, np.nan))
        out["nowcast_run_high_h"] = np.minimum(history.at(history.run_high, last, series), 24)
        out["nowcast_run_low_h"] = np.minimum(history.at(history.run_low, last, series), 24)
        done = np.floor(since_start.astype(np.float64)) - (lead - 1)
        width = np.clip(np.nan_to_num(done, nan=0.0), 0, 48).astype(np.int64)
        hi, lo = last + 1, last + 1 - width
        ok = (width >= 1) & (lo >= 0) & (hi < len(history.cum_count))
        c = np.full(len(issue), np.nan)
        n = np.full(len(issue), np.nan)
        c[ok] = history.cum_count[hi[ok], series[ok]] - history.cum_count[lo[ok], series[ok]]
        n[ok] = history.cum_normal[hi[ok], series[ok]] - history.cum_normal[lo[ok], series[ok]]
        out["event_running_ratio"] = _safe_ratio(c, np.where(n > 0, n, np.nan), 0.0, 10.0)
        out["event_running_hours"] = np.where(ok, width, 0).astype(np.float32)
        out["median_4w_x_last1h"] = columns["same_hour_median_4w"] * np.clip(
            np.nan_to_num(columns["last_hour_ratio"], nan=1.0), 0.05, 4.0)
        out["median_12w_x_event_running"] = columns["same_hour_median_12w"] * np.clip(
            np.nan_to_num(out["event_running_ratio"], nan=1.0), 0.2, 4.0)
    return {name: np.asarray(values, dtype=np.float32) for name, values in out.items()}


class EventStructure:
    """Event timing replayed as known at issuance, for any query hour."""

    def __init__(self, data_dir: Path):
        self.builder = EventFeatureBuilder(data_dir)
        versions = self.builder._versions
        names = [FEATURE_COLUMNS[version.impact_column] for version in versions]
        self.start = np.array([v.start for v in versions], dtype=np.int64)
        self.stop = np.array([v.stop for v in versions], dtype=np.int64)
        self.known_from = np.array([v.known_from for v in versions], dtype=np.int64)
        self.known_until = np.array([v.known_until for v in versions], dtype=np.int64)
        self.bank_mask = np.array([v.bank_mask for v in versions], dtype=np.int64)
        self.channel_mask = np.array([v.channel_mask for v in versions], dtype=np.int64)
        self.impact = np.array([v.impact for v in versions], dtype=np.float32)
        self.maintenance = np.array(["planned_maintenance" in name for name in names])
        self.payday = np.array(["payday" in name for name in names])
        self.holiday = np.array([
            ("religious_holiday" in name) or ("national_holiday" in name) for name in names
        ])
        self.bank_masks = self.builder._bank_masks

    def _iterate(self, query, origin, banks, channels, low_offsets, high_offsets, subset):
        """Yield (version, row positions, query hours) for rows with
        start + low <= query < stop + high, known at origin and in scope."""
        order = np.argsort(query, kind="stable")
        sorted_query = query[order]
        for index in np.flatnonzero(subset):
            low = self.start[index] + low_offsets(index)
            high = high_offsets(index)
            first = np.searchsorted(sorted_query, low, side="left")
            last = np.searchsorted(sorted_query, high, side="left")
            if first == last:
                continue
            rows = order[first:last]
            matches = (
                (origin[rows] >= self.known_from[index])
                & (origin[rows] < self.known_until[index])
                & ((banks[rows] & self.bank_mask[index]) != 0)
                & ((channels[rows] & self.channel_mask[index]) != 0)
            )
            rows = rows[matches]
            if len(rows):
                yield index, rows, query[rows]

    def target_features(self, target, origin, banks, channels):
        n = len(target)
        nan = lambda: np.full(n, np.nan, dtype=np.float32)
        out = {
            "event_active_n": np.zeros(n, dtype=np.float32),
            "event_max_impact": np.zeros(n, dtype=np.float32),
            "event_hours_since_start": nan(),
            "event_hours_to_end": nan(),
            "event_duration_hours": nan(),
            "event_frac_elapsed": nan(),
            "payday_hours_since_start": nan(),
            "payday_frac_elapsed": nan(),
            "holiday_hours_since_start": nan(),
            "event_hours_to_next_start": np.full(n, CAP_HOURS, dtype=np.float32),
            "event_next_impact": np.zeros(n, dtype=np.float32),
            "holiday_hours_to_next_start": np.full(n, CAP_HOURS, dtype=np.float32),
            "event_hours_since_last_end": np.full(n, CAP_HOURS, dtype=np.float32),
            "event_last_impact": np.zeros(n, dtype=np.float32),
        }
        best_impact = np.full(n, -1.0, dtype=np.float32)
        positive = ~self.maintenance
        stop = self.stop
        start = self.start
        cap = int(CAP_HOURS * HOUR_NS)
        # Active events (target hour overlaps [start, stop)).
        for index, rows, hours in self._iterate(
            target, origin, banks, channels, lambda i: -HOUR_NS + 1, lambda i: stop[i], positive
        ):
            since = (hours - start[index]) / HOUR_NS
            to_end = (stop[index] - hours) / HOUR_NS
            duration = (stop[index] - start[index]) / HOUR_NS
            impact = self.impact[index]
            out["event_active_n"][rows] += 1
            out["event_max_impact"][rows] = np.maximum(out["event_max_impact"][rows], impact)
            better = impact > best_impact[rows]
            sel = rows[better]
            best_impact[sel] = impact
            out["event_hours_since_start"][sel] = since[better]
            out["event_hours_to_end"][sel] = to_end[better]
            out["event_duration_hours"][sel] = duration
            out["event_frac_elapsed"][sel] = np.clip(since[better] / duration, 0, 1)
            if self.payday[index]:
                current = out["payday_hours_since_start"][rows]
                keep = np.isnan(current) | (since < current)
                out["payday_hours_since_start"][rows[keep]] = since[keep]
                out["payday_frac_elapsed"][rows[keep]] = np.clip(since[keep] / duration, 0, 1)
            if self.holiday[index]:
                current = out["holiday_hours_since_start"][rows]
                keep = np.isnan(current) | (since < current)
                out["holiday_hours_since_start"][rows[keep]] = since[keep]
        # Upcoming events: start - cap <= target < start.
        for index, rows, hours in self._iterate(
            target, origin, banks, channels, lambda i: -cap, lambda i: start[i], positive
        ):
            ahead = (start[index] - hours) / HOUR_NS
            closer = ahead < out["event_hours_to_next_start"][rows]
            out["event_hours_to_next_start"][rows[closer]] = ahead[closer]
            out["event_next_impact"][rows[closer]] = self.impact[index]
            if self.holiday[index]:
                closer = ahead < out["holiday_hours_to_next_start"][rows]
                out["holiday_hours_to_next_start"][rows[closer]] = ahead[closer]
        # Recently ended events: stop <= target < stop + cap.
        for index, rows, hours in self._iterate(
            target, origin, banks, channels,
            lambda i: stop[i] - start[i], lambda i: stop[i] + cap, positive,
        ):
            after = (hours - stop[index]) / HOUR_NS
            closer = after < out["event_hours_since_last_end"][rows]
            out["event_hours_since_last_end"][rows[closer]] = after[closer]
            out["event_last_impact"][rows[closer]] = self.impact[index]
        return out

    def impact_at(self, query, origin, banks, channels):
        """Overlap-weighted impact at a (usually past) hour, as known at origin."""
        n = len(query)
        positive = np.zeros(n, dtype=np.float32)
        maintenance = np.zeros(n, dtype=np.float32)
        stop = self.stop
        for index, rows, hours in self._iterate(
            query, origin, banks, channels, lambda i: -HOUR_NS + 1, lambda i: stop[i],
            np.ones(len(self.start), dtype=bool),
        ):
            overlap = (np.minimum(hours + HOUR_NS, stop[index]) - np.maximum(hours, self.start[index]))
            value = self.impact[index] * overlap / HOUR_NS
            if self.maintenance[index]:
                maintenance[rows] += value
            else:
                positive[rows] += value
        return positive, maintenance


def build(data_dir: Path, features_path: Path, output: Path) -> dict:
    started = perf_counter()
    panel = pd.read_parquet(data_dir / "hourly_transactions.parquet")
    history = History(panel)
    events = EventStructure(data_dir)
    source = pq.ParquetFile(features_path)
    keys = pq.read_table(features_path, columns=KEY_COLUMNS).to_pandas()
    print(f"Loaded {len(keys):,} forecast keys in {perf_counter() - started:.1f}s.", flush=True)

    issue = history.hours.get_indexer(keys["issued_at"]).astype(np.int64)
    target = history.hours.get_indexer(keys["timestamp_hour"]).astype(np.int64)
    series = history.series.get_indexer(pd.MultiIndex.from_frame(keys[["bank_id", "channel"]]))
    lead = keys["lead_hours"].to_numpy(dtype=np.int64)
    if (issue < 0).any() or (target < 0).any() or (series < 0).any():
        raise ValueError("Forecast keys fall outside the hourly history.")
    if not np.array_equal(target - issue + 1, lead):
        raise ValueError("Target hours do not match issue time plus lead.")

    banks_table = pd.read_csv(data_dir / "banks.csv", dtype=str)
    launch = {}
    for row in banks_table.to_dict("records"):
        for channel in CHANNEL_MASKS:
            launch[(row["bank_id"], channel)] = pd.Timestamp(row[f"launch_{channel}"]).tz_convert(TIME_ZONE)
    launch_ns = np.array(
        [launch[pair].value for pair in zip(keys["bank_id"], keys["channel"])], dtype=np.int64
    )
    target_ns = pd.DatetimeIndex(keys["timestamp_hour"]).as_unit("ns").asi8
    origin_ns = pd.DatetimeIndex(keys["issued_at"]).as_unit("ns").asi8
    age_days = ((target_ns - launch_ns) / (24 * HOUR_NS)).astype(np.float32)

    columns = {}
    chunk = 400_000
    for begin in range(0, len(keys), chunk):
        part = slice(begin, begin + chunk)
        values = transaction_features(
            history, issue[part], target[part], series[part], lead[part], age_days[part]
        )
        for name, array in values.items():
            if name not in columns:
                columns[name] = np.empty(len(keys), dtype=np.float32)
            columns[name][part] = array
        del values
    print(f"Transaction features done in {perf_counter() - started:.1f}s.", flush=True)

    banks = keys["bank_id"].map(events.bank_masks).to_numpy(dtype=np.int64)
    channels = keys["channel"].map(CHANNEL_MASKS).to_numpy(dtype=np.int64)
    columns.update(events.target_features(target_ns, origin_ns, banks, channels))
    columns.update(nowcast_features(history, issue, series, lead, columns["event_hours_since_start"], columns))
    for label, offset in (
        ("lag168", WEEK_HOURS), ("lag336", 2 * WEEK_HOURS), ("last_year", YEAR_WEEKS * WEEK_HOURS)
    ):
        positive, maintenance = events.impact_at(
            target_ns - offset * HOUR_NS, origin_ns, banks, channels
        )
        columns[f"event_impact_at_{label}"] = positive
        columns[f"maintenance_impact_at_{label}"] = maintenance
    positive, maintenance = events.impact_at(origin_ns - HOUR_NS, origin_ns, banks, channels)
    columns["event_impact_at_last_hour"] = positive
    columns["maintenance_impact_at_last_hour"] = maintenance
    print(f"Event features done in {perf_counter() - started:.1f}s.", flush=True)

    names = list(columns)
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(".tmp.parquet")
    offset = 0
    with pq.ParquetWriter(temporary, _schema(names), compression="zstd") as writer:
        for number in range(source.num_row_groups):
            size = source.metadata.row_group(number).num_rows
            part = slice(offset, offset + size)
            arrays = [
                pa.array(keys["issued_at"].iloc[part]),
                pa.array(keys["timestamp_hour"].iloc[part]),
                pa.array(keys["bank_id"].iloc[part].to_numpy()),
                pa.array(keys["channel"].iloc[part].to_numpy()),
                *(pa.array(columns[name][part]) for name in names),
            ]
            writer.write_table(
                pa.Table.from_arrays(arrays, names=["issued_at", "timestamp_hour", "bank_id", "channel", *names]),
                row_group_size=size,
            )
            offset += size
    temporary.replace(output)
    summary = {
        "rows": len(keys),
        "feature_columns": names,
        "missing_share": {name: float(np.isnan(columns[name]).mean()) for name in names},
        "seconds": perf_counter() - started,
    }
    output.with_suffix(".json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"Wrote {len(names)} features to {output} in {summary['seconds']:.1f}s.", flush=True)
    return summary


def _schema(names):
    stamp = pa.timestamp("ns", tz=TIME_ZONE)
    return pa.schema([
        ("issued_at", stamp), ("timestamp_hour", stamp), ("bank_id", pa.string()), ("channel", pa.string()),
        *((name, pa.float32()) for name in names),
    ])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path.cwd())
    parser.add_argument("--features", type=Path, default=Path("forecast_features.parquet"))
    parser.add_argument("--output", type=Path, default=Path("retraining_data/volume_extra_features.parquet"))
    args = parser.parse_args()
    build(args.data_dir, args.features, args.output)


if __name__ == "__main__":
    main()
