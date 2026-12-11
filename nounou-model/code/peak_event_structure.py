"""Point-in-time event-structure features and label-pattern statistics for peaks v2.

Everything here is replayed from the audit log exactly like
``prepare_event_features.EventFeatureBuilder``: a forecast row only sees event
versions known at its ``issued_at``.  Historical label rates use only peak
labels (and events) that ended before the first day of the month of
``issued_at``; every evaluation period is a whole month, so these statistics
never use a label from the period being predicted.

Run as a script to write ``retraining_data/peak_event_structure_features.parquet``
row-aligned (same row order and row groups) with ``forecast_features.parquet``.
"""

from __future__ import annotations

import argparse
import re
from collections import defaultdict
from pathlib import Path
from time import perf_counter

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

from prepare_event_features import CHANNELS, HOUR_NS, TIME_ZONE, EventFeatureBuilder


PEAK_TYPES = {"pic_événement", "pic_inexpliqué"}
POST_HOURS = 3
RATE_PRIOR_WEIGHT = 2.0
SERIES_PRIOR_WEIGHT = 1.0
MONTH_ORIGIN = pd.Timestamp("2025-01-01", tz=TIME_ZONE)
N_MONTHS = 36
KEY_COLUMNS = ["issued_at", "timestamp_hour", "lead_hours", "bank_id", "channel"]
STRUCTURE_COLUMNS = (
    "ev_active_n",
    "ev_active_max_impact",
    "ev_best_rate",
    "ev_best_rate_coarse",
    "ev_best_rate_n",
    "ev_best_rate_pattern",
    "ev_best_series_n",
    "ev_best_impact",
    "ev_best_category",
    "ev_best_hours_since_start",
    "ev_best_hours_to_end",
    "ev_best_duration_h",
    "ev_best_frac_elapsed",
    "ev_post_rate",
    "ev_post_hours_since_end",
    "ev_post_category",
)


def series_name(kind: str, state: dict) -> str:
    """Recurring-event identity: calendar title without years/dates, or bank + type."""
    if kind == "calendar_event":
        title = re.sub(r"\([^)]*\)", " ", state["title"].lower())
        title = re.sub(r"[0-9]+", " ", title)
        return "cal|" + " ".join(title.split())
    return f"dec|{state['bank_id']}|{state['event_type']}"


def month_index(times_ns: np.ndarray) -> np.ndarray:
    times = pd.DatetimeIndex(times_ns, tz="UTC").tz_convert(TIME_ZONE)
    return ((times.year - 2025) * 12 + times.month - 1).to_numpy(dtype=np.int64)


def month_start(index: int) -> pd.Timestamp:
    return MONTH_ORIGIN + pd.DateOffset(months=int(index))


class EventCatalog(EventFeatureBuilder):
    """EventFeatureBuilder that also remembers which event each version belongs to."""

    def __init__(self, data_dir: Path):
        self._meta = []
        super().__init__(data_dir)
        if len(self._meta) != len(self._versions):
            raise RuntimeError("Event metadata is not aligned with compiled versions.")
        self.meta = pd.DataFrame(self._meta)
        self.versions = self._versions
        cats = sorted(set(zip(self.meta["kind"], self.meta["category"])))
        self.category_codes = {cat: code for code, cat in enumerate(cats)}
        self.meta["category_code"] = [
            self.category_codes[(k, c)] for k, c in zip(self.meta["kind"], self.meta["category"])
        ]
        self.bank_masks = self._bank_masks

    def _compile_version(self, kind, state, known_from, known_until, group):
        version, normalized = super()._compile_version(kind, state, known_from, known_until, group)
        calendar = kind == "calendar_event"
        self._meta.append({
            "event_id": state["event_id"] if calendar else state["declared_event_id"],
            "kind": "cal" if calendar else "dec",
            "category": state["category"] if calendar else state["event_type"],
            "series": series_name(kind, state),
        })
        return version, normalized

    def versions_known_at(self, when: pd.Timestamp) -> dict[str, int]:
        """Index of the eligible version of each event known at ``when``."""
        moment = when.value
        known = {}
        for index, version in enumerate(self.versions):
            if version.known_from <= moment < version.known_until:
                known[self.meta.at[index, "event_id"]] = index
        return known


def read_peak_labels(path: Path) -> pd.DataFrame:
    labels = pd.read_csv(path, dtype=str, keep_default_na=False)
    labels = labels.loc[labels["label_type"].isin(PEAK_TYPES)].copy()
    for name in ("start_datetime", "end_datetime"):
        labels[name] = pd.to_datetime(labels[name], utc=True).dt.tz_convert(TIME_ZONE)
    labels["start_ns"] = labels["start_datetime"].dt.floor("h").astype("int64")
    labels["stop_ns"] = labels["end_datetime"].dt.ceil("h").astype("int64")
    labels["end_ns"] = labels["end_datetime"].astype("int64")
    return labels


class PatternStats:
    """Label rates for (source, category, impact, channel) event patterns.

    One unit is an event-channel pair whose eligible event version, as known at
    the reference time, ended before it.  A unit is labelled "in" when a peak
    label linked to the event on that channel overlaps the event window and
    "post" when one overlaps the ``POST_HOURS`` after the window.  Only labels
    that ended before the reference time count.
    """

    def __init__(self, catalog: EventCatalog, labels: pd.DataFrame):
        self.catalog = catalog
        self.labels = labels.loc[labels["linked_event_id"].ne("")]
        meta = catalog.meta
        keys, coarse = {}, {}
        for version, row in zip(catalog.versions, meta.itertuples(index=False)):
            for channel_index, channel in enumerate(CHANNELS):
                if version.channel_mask & (1 << channel_index):
                    keys.setdefault((row.kind, row.category, version.impact, channel), len(keys))
                    coarse.setdefault((row.kind, row.category, channel), len(coarse))
        series = {}
        for version, row in zip(catalog.versions, meta.itertuples(index=False)):
            for channel_index, channel in enumerate(CHANNELS):
                if version.channel_mask & (1 << channel_index):
                    series.setdefault((row.series, channel), len(series))
        self.keys, self.coarse, self.series = keys, coarse, series
        self.key_of = np.full((len(catalog.versions), len(CHANNELS)), -1, dtype=np.int64)
        self.coarse_of = np.full_like(self.key_of, -1)
        self.series_of = np.full_like(self.key_of, -1)
        for index, (version, row) in enumerate(zip(catalog.versions, meta.itertuples(index=False))):
            for channel_index, channel in enumerate(CHANNELS):
                self.key_of[index, channel_index] = keys.get(
                    (row.kind, row.category, version.impact, channel), -1)
                self.coarse_of[index, channel_index] = coarse.get(
                    (row.kind, row.category, channel), -1)
                self.series_of[index, channel_index] = series.get((row.series, channel), -1)
        self.units = {}
        shape_full = (len(keys), N_MONTHS)
        shape_coarse = (len(coarse), N_MONTHS)
        self.rate_in = np.zeros(shape_full, dtype=np.float32)
        self.rate_post = np.zeros(shape_full, dtype=np.float32)
        self.count = np.zeros(shape_full, dtype=np.float32)
        self.rate_in_coarse = np.zeros(shape_coarse, dtype=np.float32)
        shape_series = (len(series), N_MONTHS)
        self.series_n = np.zeros(shape_series, dtype=np.float32)
        self.series_in = np.zeros(shape_series, dtype=np.float32)
        self.series_post = np.zeros(shape_series, dtype=np.float32)
        for month in range(N_MONTHS):
            table = self.unit_table(month_start(month))
            self.units[month] = table
            self._fill(month, table)

    def unit_table(self, when: pd.Timestamp) -> pd.DataFrame:
        """Event-channel units that ended before ``when`` and their label status."""
        moment = when.value
        known_labels = self.labels.loc[self.labels["end_ns"] <= moment]
        by_event = defaultdict(list)
        for row in known_labels.itertuples(index=False):
            by_event[(row.linked_event_id, row.channel)].append((row.start_ns, row.stop_ns))
        rows = []
        for event_id, index in self.catalog.versions_known_at(when).items():
            version = self.catalog.versions[index]
            if version.stop > moment:
                continue
            meta = self.catalog.meta.iloc[index]
            for channel_index, channel in enumerate(CHANNELS):
                if not version.channel_mask & (1 << channel_index):
                    continue
                windows = by_event.get((event_id, channel), [])
                inside = any(a < version.stop and b > version.start for a, b in windows)
                post_stop = version.stop + POST_HOURS * HOUR_NS
                post = any(a < post_stop and b > version.stop for a, b in windows)
                rows.append({
                    "event_id": event_id, "version": index, "channel": channel,
                    "kind": meta["kind"], "category": meta["category"], "impact": version.impact,
                    "start": version.start, "stop": version.stop, "bank_mask": version.bank_mask,
                    "key": self.key_of[index, channel_index],
                    "coarse": self.coarse_of[index, channel_index],
                    "series": self.series_of[index, channel_index],
                    "labelled_in": inside, "labelled_post": post,
                })
        return pd.DataFrame(rows)

    def _fill(self, month: int, table: pd.DataFrame) -> None:
        if table.empty:
            prior_in, prior_post = 0.3, 0.05
            self.rate_in[:, month] = prior_in
            self.rate_post[:, month] = prior_post
            self.rate_in_coarse[:, month] = prior_in
            return
        prior_in = float(table["labelled_in"].mean())
        prior_post = float(table["labelled_post"].mean())
        weight = RATE_PRIOR_WEIGHT
        for column, out, prior, key in (
            ("labelled_in", self.rate_in, prior_in, "key"),
            ("labelled_post", self.rate_post, prior_post, "key"),
            ("labelled_in", self.rate_in_coarse, prior_in, "coarse"),
        ):
            grouped = table.groupby(key)[column].agg(["sum", "count"])
            values = np.full(out.shape[0], prior, dtype=np.float64)
            values[grouped.index.to_numpy()] = (
                (grouped["sum"] + weight * prior) / (grouped["count"] + weight)
            ).to_numpy()
            out[:, month] = values
        counts = table.groupby("key").size()
        self.count[counts.index.to_numpy(), month] = counts.to_numpy()
        grouped = table.groupby("series")[["labelled_in", "labelled_post"]].agg(["sum", "count"])
        index = grouped.index.to_numpy()
        self.series_n[index, month] = grouped[("labelled_in", "count")].to_numpy()
        self.series_in[index, month] = grouped[("labelled_in", "sum")].to_numpy()
        self.series_post[index, month] = grouped[("labelled_post", "sum")].to_numpy()

    def combined(self, version_index, channels, months, post=False):
        """Series label rate shrunk toward the (source, category, impact, channel) rate."""
        key = self.key_of[version_index, channels]
        series = self.series_of[version_index, channels]
        prior = (self.rate_post if post else self.rate_in)[key, months]
        hits = (self.series_post if post else self.series_in)[series, months]
        n = self.series_n[series, months]
        return (hits + SERIES_PRIOR_WEIGHT * prior) / (n + SERIES_PRIOR_WEIGHT), prior, n

    def reliable_patterns(self, when: pd.Timestamp, min_units: int, min_rate: float) -> set[int]:
        """Pattern keys almost always labelled among units that ended before ``when``."""
        table = self.unit_table(when)
        if table.empty:
            return set()
        grouped = table.groupby("key")["labelled_in"].agg(["sum", "count"])
        good = grouped.loc[(grouped["count"] >= min_units)
                           & (grouped["sum"] / grouped["count"] >= min_rate)]
        return set(good.index.tolist())


def structure_features(rows: pd.DataFrame, catalog: EventCatalog, stats: PatternStats) -> pd.DataFrame:
    """Return STRUCTURE_COLUMNS aligned positionally to ``rows``."""
    n = len(rows)
    out = {name: np.full(n, np.nan, dtype=np.float32) for name in STRUCTURE_COLUMNS}
    out["ev_active_n"][:] = 0
    out["ev_active_max_impact"][:] = 0
    out["ev_best_rate"][:] = 0
    out["ev_post_rate"][:] = 0
    if n == 0:
        return pd.DataFrame(out, index=rows.index)
    targets = pd.DatetimeIndex(rows["timestamp_hour"]).as_unit("ns").asi8
    origins = pd.DatetimeIndex(rows["issued_at"]).as_unit("ns").asi8
    months = np.clip(month_index(origins), 0, N_MONTHS - 1)
    bank_masks = rows["bank_id"].map(catalog.bank_masks).to_numpy(dtype=np.int64)
    channel_index = rows["channel"].map({c: i for i, c in enumerate(CHANNELS)}).to_numpy(dtype=np.int64)
    channel_masks = np.left_shift(1, channel_index)
    order = np.argsort(targets, kind="stable")
    sorted_targets = targets[order]
    best_rate = np.full(n, -1.0, dtype=np.float32)
    post_rate = np.full(n, -1.0, dtype=np.float32)
    for index, event in enumerate(catalog.versions):
        first = np.searchsorted(sorted_targets, event.start - HOUR_NS, side="right")
        last = np.searchsorted(sorted_targets, event.stop + POST_HOURS * HOUR_NS, side="left")
        if first == last:
            continue
        candidates = order[first:last]
        keep = (
            (origins[candidates] >= event.known_from)
            & (origins[candidates] < event.known_until)
            & ((bank_masks[candidates] & event.bank_mask) != 0)
            & ((channel_masks[candidates] & event.channel_mask) != 0)
        )
        positions = candidates[keep]
        if not len(positions):
            continue
        hours = targets[positions]
        chan = channel_index[positions]
        month = months[positions]
        key = stats.key_of[index, chan]
        coarse = stats.coarse_of[index, chan]
        category = catalog.meta.at[index, "category_code"]
        inside = hours < event.stop
        # In-window statistics.
        pos_in = positions[inside]
        if len(pos_in):
            k_in, m_in, c_in, h_in = key[inside], month[inside], coarse[inside], hours[inside]
            rate, pattern, series_n = stats.combined(index, chan[inside], m_in)
            out["ev_active_n"][pos_in] += 1
            out["ev_active_max_impact"][pos_in] = np.maximum(
                out["ev_active_max_impact"][pos_in], event.impact)
            better = rate > best_rate[pos_in]
            sel = pos_in[better]
            best_rate[sel] = rate[better]
            out["ev_best_rate"][sel] = rate[better]
            out["ev_best_rate_coarse"][sel] = stats.rate_in_coarse[c_in[better], m_in[better]]
            out["ev_best_rate_n"][sel] = stats.count[k_in[better], m_in[better]]
            out["ev_best_rate_pattern"][sel] = pattern[better]
            out["ev_best_series_n"][sel] = series_n[better]
            out["ev_best_impact"][sel] = event.impact
            out["ev_best_category"][sel] = category
            duration = (event.stop - event.start) / HOUR_NS
            since = (h_in[better] - event.start) / HOUR_NS
            out["ev_best_hours_since_start"][sel] = since
            out["ev_best_hours_to_end"][sel] = (event.stop - h_in[better]) / HOUR_NS
            out["ev_best_duration_h"][sel] = duration
            out["ev_best_frac_elapsed"][sel] = np.clip(since / max(duration, 1e-6), 0, 1)
        # Hours right after the window (e.g. a match's final whistle).
        after = ~inside
        pos_post = positions[after]
        if len(pos_post):
            rate, _, _ = stats.combined(index, chan[after], month[after], post=True)
            better = rate > post_rate[pos_post]
            sel = pos_post[better]
            post_rate[sel] = rate[better]
            out["ev_post_rate"][sel] = rate[better]
            out["ev_post_hours_since_end"][sel] = (hours[after][better] - event.stop) / HOUR_NS
            out["ev_post_category"][sel] = category
    return pd.DataFrame(out, index=rows.index)


def write_structure_file(features: Path, output: Path, data_dir: Path, batch_groups: int = 40) -> None:
    started = perf_counter()
    catalog = EventCatalog(data_dir)
    stats = PatternStats(catalog, read_peak_labels(data_dir / "peak_labels_train.csv"))
    source = pq.ParquetFile(features)
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_suffix(".tmp.parquet")
    writer = None
    try:
        groups = source.metadata.num_row_groups
        for first in range(0, groups, batch_groups):
            ids = list(range(first, min(first + batch_groups, groups)))
            table = source.read_row_groups(ids, columns=KEY_COLUMNS, use_threads=False)
            rows = table.to_pandas()
            feats = structure_features(rows, catalog, stats)
            combined = pa.Table.from_pandas(
                pd.concat([rows.reset_index(drop=True), feats.reset_index(drop=True)], axis=1),
                preserve_index=False,
            )
            if writer is None:
                writer = pq.ParquetWriter(tmp, combined.schema, compression="zstd")
            offset = 0
            for gid in ids:
                size = source.metadata.row_group(gid).num_rows
                writer.write_table(combined.slice(offset, size), row_group_size=max(size, 1))
                offset += size
            print(f"row groups {ids[0]}-{ids[-1]} done ({perf_counter() - started:.0f} s)", flush=True)
        writer.close()
        writer = None
        tmp.replace(output)
    finally:
        if writer is not None:
            writer.close()
    print(f"Wrote {output} in {perf_counter() - started:.0f} s")


class AlignedReader:
    """Read forecast features and structure features row-group by row-group."""

    def __init__(self, features: Path, structure: Path | None):
        self.features = pq.ParquetFile(features)
        self.structure = pq.ParquetFile(structure) if structure else None
        if self.structure is not None and (
            self.structure.metadata.num_row_groups != self.features.metadata.num_row_groups
            or self.structure.metadata.num_rows != self.features.metadata.num_rows
        ):
            raise ValueError("Structure features are not row-aligned with the forecast features.")

    def read(self, columns: list[str], select) -> pd.DataFrame:
        """``select(frame) -> bool mask`` is applied per row group on KEY_COLUMNS."""
        base_cols = [c for c in dict.fromkeys([*KEY_COLUMNS, *columns])
                     if c in self.features.schema_arrow.names]
        struct_cols = [c for c in columns if c in STRUCTURE_COLUMNS]
        parts = []
        for gid in range(self.features.metadata.num_row_groups):
            keys = self.features.read_row_group(gid, columns=KEY_COLUMNS[:3], use_threads=False).to_pandas()
            mask = select(keys)
            if not mask.any():
                continue
            frame = self.features.read_row_group(gid, columns=base_cols, use_threads=False).to_pandas()
            if struct_cols:
                extra = self.structure.read_row_group(
                    gid, columns=["issued_at", "timestamp_hour", *struct_cols], use_threads=False
                ).to_pandas()
                if not (extra["issued_at"].values == frame["issued_at"].values).all() or not (
                    extra["timestamp_hour"].values == frame["timestamp_hour"].values
                ).all():
                    raise ValueError(f"Row group {gid} is misaligned.")
                for c in struct_cols:
                    frame[c] = extra[c].to_numpy()
            parts.append(frame.loc[np.asarray(mask)])
        out = pd.concat(parts, ignore_index=True)
        for c in ("bank_id", "channel"):
            out[c] = out[c].astype("category")
        return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--features", type=Path, default=Path("forecast_features.parquet"))
    parser.add_argument("--data-dir", type=Path, default=Path("."))
    parser.add_argument("--output", type=Path,
                        default=Path("retraining_data/peak_event_structure_features.parquet"))
    args = parser.parse_args()
    write_structure_file(args.features, args.output, args.data_dir)


if __name__ == "__main__":
    main()
