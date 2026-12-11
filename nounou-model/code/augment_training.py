"""Extra training rows for the transaction-count model, built from real patterns.

The real history has very few unannounced spikes (4 labels) and outages (25),
so the model never learned that they last a few hours, and every event type
has only a handful of occurrences, so it never learned to read how strongly
an event is running. This script makes AUGMENTED COPIES of the training
period (target hours before 2026-09-01 only; September/October stay untouched
for validation and testing):

* unannounced spikes   2-4 h, x1.6-3.4   (real pic_inexpliqué: 2-3 h, x1.6-3.6)
* unannounced outages  2-4 h, x0.05-0.5  (real incident_baisse: 2-3 h, x0.08-0.68)
* night maintenance    3-5 h, x0.1-0.6   (real maintenance: 3-4.5 h at 01-02h, x0.11-0.58)
* real labelled event windows with their extra volume scaled by 0.5-2.0
  (real event hours range from about -10% to +60% around normal)

and builds forecast rows around those hours with exactly the same feature
code as the real rows (events replayed from the audit log, nothing read after
issuance). Output: retraining_data/augmented/copy_<i>/{features,volume_extra}.parquet
"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "retraining_data" / "augmented"
TZ = "Africa/Algiers"
TRAIN_END = pd.Timestamp("2026-09-01", tz=TZ)
FIRST = pd.Timestamp("2025-04-01", tz=TZ)   # leave 12 weeks of history for the inputs
ANOMALIES = {  # kind: (per series per copy, durations, duration probabilities, low, high, start hours)
    "spike": (8, [2, 3, 4], [0.4, 0.4, 0.2], 1.6, 3.4, range(6, 23)),
    "outage": (8, [2, 3, 4], [0.4, 0.4, 0.2], 0.05, 0.5, range(7, 22)),
    "maintenance": (4, [3, 4, 5], [0.4, 0.4, 0.2], 0.1, 0.6, range(0, 4)),
}
MAX_TRIES = 3000
ANOMALY_LEADS = (1, 2, 3, 4, 6, 24, 168)
EVENT_LEADS = (1, 6, 24, 72, 168)


def labelled_mask(hours, labels, bank, channel):
    mask = np.zeros(len(hours), dtype=bool)
    rows = labels[(labels["channel"] == channel) & (labels["bank_id"].isna() | (labels["bank_id"] == bank))]
    for r in rows.itertuples():
        mask |= (hours >= r.start.floor("h")) & (hours <= r.end)
    return mask


def make_copy(index: int, seed: int) -> dict:
    from prepare_forecast_data import TransactionHistory
    from prepare_event_features import EventFeatureBuilder
    from prepare_volume_extra_features import build as build_extra

    rng = np.random.default_rng(seed)
    out = OUT / f"copy_{index}"
    if out.exists():
        shutil.rmtree(out)
    data = out / "data"
    data.mkdir(parents=True)
    for name in ("banks.csv", "calendar_events.csv", "declared_events.csv", "event_audit_log.csv"):
        (data / name).symlink_to(ROOT / name)

    panel = pd.read_parquet(ROOT / "hourly_transactions.parquet")
    history = TransactionHistory(panel)
    hours, counts = history.hours, history.counts.copy()
    series_keys = list(zip(history.banks, history.channels))
    # Normal level = 12-week same-hour median (same definition the inputs use).
    lagged = np.full((12, *counts.shape), np.nan)
    for k in range(1, 13):
        lagged[k - 1, k * 168:] = counts[:-k * 168]
    with np.errstate(all="ignore"):
        import warnings

        warnings.simplefilter("ignore", RuntimeWarning)
        normal = np.nanmedian(lagged, axis=0)
    del lagged

    labels = pd.read_csv(ROOT / "peak_labels_train.csv", dtype=str)
    labels["start"] = pd.to_datetime(labels["start_datetime"], utc=True).dt.tz_convert(TZ)
    labels["end"] = pd.to_datetime(labels["end_datetime"], utc=True).dt.tz_convert(TZ)

    in_train = (hours >= FIRST) & (hours < TRAIN_END - pd.Timedelta(hours=12))
    targets = {lead: set() for lead in set(ANOMALY_LEADS) | set(EVENT_LEADS)}
    log = []
    for s, (bank, channel) in enumerate(series_keys):
        busy = labelled_mask(hours, labels, bank, channel)
        for kind, (count, durations, probs, low, high, starts) in ANOMALIES.items():
            placed, tries = 0, 0
            candidates = np.flatnonzero(in_train & np.isin(hours.hour, list(starts)))
            # Some series can never host a kind (GUICHET is closed at night, so
            # no maintenance with normal >= 20): give up after MAX_TRIES draws.
            while placed < count and tries < MAX_TRIES:
                tries += 1
                h = int(rng.choice(candidates))
                d = int(rng.choice(durations, p=probs))
                window = slice(h, h + d)
                if busy[max(h - 12, 0):h + d + 12].any() or not np.isfinite(counts[window, s]).all() \
                        or not (np.nan_to_num(normal[window, s]) >= 20).all():
                    continue
                factor = rng.uniform(low, high)
                counts[window, s] = np.round(counts[window, s] * factor)
                busy[max(h - 12, 0):h + d + 12] = True
                for lead in ANOMALY_LEADS:
                    targets[lead].update((t, s) for t in range(h, h + d + 4))
                log.append({"kind": kind, "bank": bank, "channel": channel, "start": str(hours[h]),
                            "hours": d, "factor": round(factor, 2)})
                placed += 1
        # Real labelled event windows: scale the extra volume above (or below) normal.
        peaks = labels[(labels["label_type"] == "pic_événement") & (labels["channel"] == channel)
                       & (labels["bank_id"].isna() | (labels["bank_id"] == bank)) & (labels["end"] < TRAIN_END)]
        for r in peaks.itertuples():
            window = np.flatnonzero((hours >= r.start.floor("h")) & (hours <= r.end) & (hours >= FIRST))
            if not len(window):
                continue
            k = rng.uniform(0.5, 2.0)
            base = normal[window, s]
            ok = np.isfinite(base) & np.isfinite(counts[window, s])
            counts[window[ok], s] = np.maximum(np.round(base[ok] + k * (counts[window[ok], s] - base[ok])), 0)
            for lead in EVENT_LEADS:
                targets[lead].update((int(t), s) for t in window[::2])
            log.append({"kind": "event_scaled", "bank": bank, "channel": channel, "start": str(r.start),
                        "hours": len(window), "factor": round(k, 2), "event": r.linked_event_id})

    print(f"copy {index}: injected {pd.Series([e['kind'] for e in log]).value_counts().to_dict()}", flush=True)
    # Write the modified panel (unknown hours stay unknown).
    wide = pd.DataFrame(counts, index=pd.DatetimeIndex(hours, name="timestamp_hour"),
                        columns=pd.MultiIndex.from_tuples(series_keys, names=["bank_id", "channel"]))
    long = wide.stack(["bank_id", "channel"], future_stack=True).rename("new").reset_index()
    merged = panel.merge(long, on=["timestamp_hour", "bank_id", "channel"], how="left", validate="one_to_one")
    changed = merged["new"].notna() & merged["is_complete"]
    merged.loc[changed, "tx_count"] = merged.loc[changed, "new"].round().astype("int64")
    merged.drop(columns="new").to_parquet(data / "hourly_transactions.parquet", index=False)

    # Forecast rows with the standard builders (on the modified history).
    history = TransactionHistory(merged.drop(columns="new"))
    events = EventFeatureBuilder(data)
    batches = []
    for lead, pairs in targets.items():
        if not pairs:
            continue
        frame = pd.DataFrame(sorted(pairs), columns=["t", "s"])
        frame["issue"] = frame["t"] - lead + 1
        frame = frame[(frame["issue"] >= 0) & (hours[frame["t"].to_numpy()] < TRAIN_END)]
        wanted = pd.DataFrame({
            "timestamp_hour": hours[frame["t"].to_numpy()],
            "bank_id": [series_keys[i][0] for i in frame["s"]],
            "channel": [series_keys[i][1] for i in frame["s"]],
        })
        # The builder makes rows for every series at each issue time; keep the wanted ones.
        rows = history.rows_for_lead("train", np.unique(frame["issue"].to_numpy(dtype=np.int64)), lead)
        batches.append(rows.merge(wanted, on=["timestamp_hour", "bank_id", "channel"], how="inner"))
    rows = pd.concat(batches, ignore_index=True).sort_values(["issued_at", "lead_hours", "bank_id", "channel"],
                                                               ignore_index=True)
    table = pa.Table.from_pandas(pd.concat([rows, events.transform(rows)], axis=1), preserve_index=False)
    features = out / "features.parquet"
    pq.write_table(table, features, row_group_size=50_000, compression="zstd")
    build_extra(data, features, out / "volume_extra.parquet")
    pd.DataFrame(log).to_csv(out / "injected.csv", index=False)
    summary = {"copy": index, "seed": seed, "rows": len(rows),
               "injected": pd.DataFrame(log)["kind"].value_counts().to_dict()}
    (out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary), flush=True)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--copies", type=int, default=2)
    args = parser.parse_args()
    for i in range(args.copies):
        make_copy(i, seed=1000 + i)


if __name__ == "__main__":
    main()
