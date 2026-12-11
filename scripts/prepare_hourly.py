"""Build three comparable tables for next-hour bank/channel volume forecasting."""

import argparse
import json
from pathlib import Path
import re
import unicodedata

import numpy as np
import pandas as pd

from explore_peak_labels import FILES, HOUR, ROOT, TYPES, aggregate_hourly, audit_tables
from hourly_column_profile import profile_columns

OUTPUT = ROOT / "output" / "hourly-model"
KEYS = ["hour_start", "bank_id", "channel", "split", "target_tx_count"]
VALIDATION = pd.Timestamp("2026-09-01T00:00:00+01:00")
TEST = pd.Timestamp("2026-10-01T00:00:00+01:00")
HISTORY_START = pd.Timestamp("2025-01-01T00:00:00+01:00")
HISTORY_END = pd.Timestamp("2026-11-01T00:00:00+01:00")
PEAK_MEAN_MULTIPLIER = 1.30


def slug(value):
    ascii_name = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "_", ascii_name.lower()).strip("_")


def versions_at_issuance(record, log):
    """Undo logged changes, then replay them from creation in chronological order."""
    actions = log.sort_values(["action_timestamp", "audit_id"]).to_dict("records")
    if not actions or actions[0]["action"] != "CREATE":
        raise ValueError(f"Missing creation history for {record.get('title')}")
    state = record.copy()
    for action in reversed(actions):
        field = action["field_changed"]
        if state[field] != action["new_value"]:
            raise ValueError(f"Inconsistent history at {action['audit_id']} for {field}")
        state[field] = action["old_value"]
    for i, action in enumerate(actions):
        state[action["field_changed"]] = action["new_value"]
        until = actions[i + 1]["action_timestamp"] if i + 1 < len(actions) else None
        yield pd.Timestamp(action["action_timestamp"]), pd.Timestamp(until) if until else None, state.copy()


def eligible_event_versions(kind, record, log, bank_ids):
    """Apply publication and ownership rules to each time-stamped event version."""
    for known_from, known_until, state in versions_at_issuance(record, log):
        status = state["validation_status"]
        if kind == "calendar":
            if state["scope"] != "national" or status not in {"confirmé", "estimé"}:
                continue
            owners = bank_ids
        else:
            immediate = state["visibility"] == "publié_immédiatement"
            if status != "approuvé" and not (immediate and status == "en_attente"):
                continue
            owners = [state["bank_id"]]
            known_from = max(known_from, pd.Timestamp(state["declared_at"]))
            if not immediate:
                known_from = max(known_from, pd.Timestamp(state["validated_at"]))
        yield known_from, known_until, state, owners


def event_features(tables, hours, bank_ids):
    """Count active, eligible event versions once per bank/channel/target hour."""
    matrices = {}
    columns = []
    audit = tables["event_audit_log"]
    for kind, table, id_field, category in [
        ("calendar", "calendar_events", "event_id", "category"),
        ("declared", "declared_events", "declared_event_id", "event_type"),
    ]:
        vocabulary = sorted(set(tables[table][category]))
        names = {label: f"{kind}_{slug(label)}" for label in vocabulary}
        if len(set(names.values())) != len(vocabulary):
            raise ValueError("Ambiguous event category names")
        columns.extend(names.values())
        columns.append(f"{kind}_high_impact")
        if kind == "calendar":
            columns.append("calendar_estimated")
        for record in tables[table].to_dict("records"):
            log = audit.loc[audit.entity_type.eq(kind + "_event") & audit.entity_id.eq(record[id_field])]
            for known_from, known_until, state, owners in eligible_event_versions(kind, record, log, bank_ids):
                impact = state["expected_impact"] if kind == "calendar" else state["declared_impact"]
                # An 08:30 event touches the 08:00 bucket only if known by 08:00.
                first = max(known_from.ceil("h"), pd.Timestamp(state["start_datetime"]).floor("h"))
                stop = pd.Timestamp(state["end_datetime"]).ceil("h")
                if known_until is not None:
                    stop = min(stop, known_until.ceil("h"))
                left, right = hours.searchsorted([first, stop])
                if left >= right:
                    continue
                flags = [names[state[category]]]
                if impact == "élevé":
                    flags.append(f"{kind}_high_impact")
                if kind == "calendar" and state["validation_status"] == "estimé":
                    flags.append("calendar_estimated")
                for bank in owners:
                    for channel in state["channels_concerned"].split(","):
                        key = (bank, channel)
                        features = matrices.setdefault(key, {})
                        for flag in flags:
                            if flag not in features:
                                features[flag] = np.zeros(len(hours), dtype=np.int16)
                            features[flag][left:right] += 1
    return matrices, columns


def make_series_table(bank, channel, hourly, launch, events, event_names):
    hours = hourly.index
    volume = hourly.volume
    result = pd.DataFrame(index=hours)
    result["hour_start"] = hours
    result["bank_id"] = bank
    result["channel"] = channel
    result["split"] = np.select([hours < VALIDATION, hours < TEST], ["train", "validation"], default="test")
    result["target_tx_count"] = volume.astype("Int64")
    result["hour"] = hours.hour
    result["weekday"] = hours.day_of_week
    result["month"] = hours.month
    result["is_fri_sat"] = hours.day_of_week.isin([4, 5])
    result["days_since_launch"] = (hours - launch).days
    for name in TYPES:
        result[f"channel_{name.lower()}"] = int(channel == name)
    time_cols = [col for col in result if col not in KEYS]
    for lag in (1, 24, 168):
        result[f"volume_lag_{lag}h"] = volume.shift(lag)
    for window in (24, 168):
        history = volume.shift(1).rolling(window, min_periods=1)
        result[f"mean_previous_{window}h"] = history.mean()
        result[f"observed_previous_{window}h"] = history.count().fillna(0).astype("int16")
    hist_cols = [col for col in result if col not in KEYS]
    for name in event_names:
        result[name] = events.get(name, 0)
    return result.loc[hourly.expected.gt(0)], {
        "v1_time": time_cols, "v2_history": hist_cols, "v3_events": hist_cols + event_names}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "student_pack_devFest")
    parser.add_argument("--output-dir", type=Path, default=OUTPUT)
    args = parser.parse_args()
    out = args.output_dir.resolve()
    if out.is_relative_to(args.data_dir.resolve()):
        parser.error("Choose an output directory outside the input pack.")
    tables = {n: pd.read_csv(args.data_dir / f"{n}.csv", dtype=str, keep_default_na=False,
                             encoding="utf-8-sig") for n in FILES}
    profile = profile_columns(tables)
    tx, checks, _, _ = audit_tables(tables)
    series, coverage = aggregate_hourly(tx, tables["banks"], checks)
    hours = next(iter(series.values())).index
    if hours[0] != HISTORY_START or hours[-1] + HOUR != HISTORY_END:
        raise ValueError("Observed history differs from the challenge training period.")
    bank_ids = tables["banks"].bank_id.tolist()
    events, names = event_features(tables, hours, bank_ids)
    parts = []
    for coverage_row in coverage:
        bank, channel = coverage_row["bank_id"], coverage_row["channel"]
        key = (bank, channel)
        part, features = make_series_table(bank, channel, series[key], pd.Timestamp(coverage_row["launch"]),
                                           events.get(key, {}), names)
        parts.append(part)
    panel = pd.concat(parts, ignore_index=True)
    if panel.duplicated(["bank_id", "channel", "hour_start"]).any():
        raise ValueError("Hourly table key is not unique")
    out.mkdir(parents=True, exist_ok=True)
    profile.to_csv(out / "source_column_profile.csv", index=False, encoding="utf-8-sig")
    guide = ["# Source columns and their use in the hourly model", "",
             "Blank counts refer to source rows before deduplication. Distinct counts exclude blanks.",
             "The companion CSV includes ranges, the most frequent nonblank value and its count. Ties show one value.", ""]
    for table, group in profile.groupby("file", sort=False):
        guide.extend([f"## {table}.csv ({len(tables[table]):,} rows)", "",
                      "| Column | Blank | Distinct | How we use it |", "|---|---:|---:|---|"])
        guide.extend(f"| `{r.column}` | {r.blank:,} | {r.distinct:,} | {r.treatment} |"
                     for r in group.itertuples(index=False))
        guide.append("")
    (out / "column_plan.md").write_text("\n".join(guide), encoding="utf-8")
    availability = []
    for split, rows in panel.groupby("split"):
        for column in ["target_tx_count", *features["v3_events"]]:
            availability.append(dict(split=split, column=column, hours=len(rows),
                                     missing=int(rows[column].isna().sum())))
    pd.DataFrame(availability).to_csv(out / "training_column_coverage.csv", index=False)
    for version, cols in features.items():
        panel[KEYS + cols].to_parquet(out / f"{version}.parquet", index=False, compression="zstd")
    split_counts = panel.groupby("split").target_tx_count.agg(["size", "count"]).rename(
        columns={"size": "active_hours", "count": "observed_targets"}).to_dict("index")
    manifest = {
        "forecast": "Rolling +1h. At hour_start, predict total authorizations in [hour_start, hour_start + 1h).",
        "assumption": "The previous hour is available when it closes. All times are Africa/Algiers.",
        "keys_and_outcome": KEYS, "model_features": features, "split_counts": split_counts,
        "validation_start": VALIDATION.isoformat(), "test_start": TEST.isoformat(),
        "source_rows": {k: len(v) for k, v in tables.items()},
        "coverage": coverage, "audit": checks,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Profiled {len(profile)} columns across {len(tables)} files. Output: {out}")
    print(pd.DataFrame.from_dict(split_counts, orient="index").to_string())
    print("Numeric predictors per version:", {k: len(v) for k, v in features.items()})


if __name__ == "__main__":
    main()
