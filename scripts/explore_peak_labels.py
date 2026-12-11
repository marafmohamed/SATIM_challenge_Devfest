#!/usr/bin/env python3
"""Explore retrospective peak labels without modifying the synthetic source pack.

Usage: python scripts/explore_peak_labels.py --labels LBL_TR_0003 LBL_TR_0025
Requires pandas and numpy; the generated HTML works offline without a server.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys

import numpy as np
import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
TZ = timezone(timedelta(hours=1))
HOUR = pd.Timedelta(hours=1)
KEY = ["timestamp_hour", "bank_id", "channel", "tx_type"]
MEASURES = ["tx_count", "approved_count", "declined_count", "amount_dzd"]
TYPES = {
    "GAB": ["RETRAIT"],
    "GUICHET": ["RETRAIT"],
    "TPE": ["ACHAT"],
    "ECOMMERCE": ["ACHAT", "AUTRE", "PAIEMENT_FACTURE"],
    "MOBILE": ["ACHAT", "AUTRE", "PAIEMENT_FACTURE", "TRANSFERT"],
}
FILES = ["banks", "users", "transactions_hourly_train", "calendar_events",
         "declared_events", "event_audit_log", "peak_labels_train"]
ISO_PATTERN = r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+01:00"


def timestamp(value):
    """Return a timezone-aware timestamp, or None for an invalid/empty value."""
    result = pd.to_datetime(value, format="ISO8601", utc=True, errors="coerce")
    return None if pd.isna(result) else result.tz_convert(TZ)


def iso(value):
    return value.isoformat() if value is not None and not pd.isna(value) else None


def number(value):
    return float(value) if value is not None and np.isfinite(value) else None


def audit_tables(tables):
    checks = []

    def check(name, count, meaning, action, severity="review"):
        checks.append(dict(name=name, count=int(count), meaning=meaning,
                           action=action, severity=severity))

    banks = tables["banks"]
    if banks.bank_id.eq("").any() or banks.bank_id.duplicated().any():
        raise ValueError("banks.csv needs nonempty, unique bank_id values.")
    bank_ids = set(banks.bank_id)
    users = set(tables["users"].user_id)
    calendar = tables["calendar_events"]
    declared = tables["declared_events"]
    event_ids = set(calendar.event_id) | set(declared.declared_event_id)
    raw = tables["transactions_hourly_train"]
    tx = raw.drop_duplicates().copy()
    check("Exact duplicate transaction exports", len(raw) - len(tx),
          "Identical copies inflate sums.", "Remove exact copies in the derived view.")
    conflicts = tx.duplicated(KEY, keep=False)
    check("Conflicting transaction keys", tx.loc[conflicts, KEY].drop_duplicates().shape[0],
          "The same hour/bank/channel/type has different values.",
          "Resolve from source; derived totals with these keys remain unknown.")
    blank = tx[MEASURES].eq("")
    for col in MEASURES:
        original = tx[col]
        tx[col] = pd.to_numeric(original, errors="coerce")
        invalid = original.ne("") & (tx[col].isna() | ~np.isfinite(tx[col]))
        check(f"Missing {col}", blank[col].sum(), "Measurement is absent, not zero.",
              "Keep missing; decide on past-only imputation during model preparation.")
        check(f"Invalid {col}", invalid.sum(), "Non-numeric or infinite measurement.",
              "Review source and mark unusable values missing.")
        check(f"Negative {col}", tx[col].lt(0).sum(), "Counts and amounts must be nonnegative.",
              "Review source; do not use invalid counts in hourly totals.")
        if col != "amount_dzd":
            check(f"Fractional {col}", (tx[col].notna() & tx[col].mod(1).ne(0)).sum(),
                  "Authorization counts must be integers.", "Review source.")

    count_columns = MEASURES[:3]
    counts = tx[count_columns]
    complete_counts = counts.notna().all(axis=1) & np.isfinite(counts).all(axis=1)
    bad_equation = complete_counts & (tx.approved_count + tx.declined_count != tx.tx_count)
    check("Count reconciliation failures", bad_equation.sum(),
          "approved_count + declined_count must equal tx_count.", "Review source.")
    check("Positive amount with zero approvals",
          ((tx.approved_count == 0) & (tx.amount_dzd > 0)).sum(),
          "amount_dzd should cover accepted operations only.", "Review amount/count consistency.")
    check("Positive approvals with zero amount",
          ((tx.approved_count > 0) & (tx.amount_dzd == 0)).sum(),
          "Potential amount/count inconsistency; investigate rather than automatically deleting.",
          "Check operation semantics and source.")
    parsed = pd.to_datetime(tx.timestamp_hour, format="ISO8601", utc=True, errors="coerce")
    tx["hour"] = parsed.dt.tz_convert(TZ)
    valid_time = tx.timestamp_hour.str.fullmatch(ISO_PATTERN) & parsed.notna()
    aligned = parsed.notna() & parsed.eq(parsed.dt.floor("h"))
    check("Invalid timestamp format/timezone", (~valid_time).sum(),
          "Expected ISO 8601 with fixed +01:00 offset.", "Review source timestamps.")
    check("Non-hourly timestamps", (parsed.notna() & ~aligned).sum(),
          "Transaction timestamps must start an hourly bucket.", "Review source timestamps.")
    valid_bank = tx.bank_id.isin(bank_ids)
    valid_combo = pd.Series(False, index=tx.index)
    for channel, types in TYPES.items():
        valid_combo |= tx.channel.eq(channel) & tx.tx_type.isin(types)
    check("Unknown transaction banks", (~valid_bank).sum(), "Missing bank reference.", "Fix the bank mapping.")
    check("Invalid channel/type combinations", (~valid_combo).sum(),
          "Channel and operation type do not match the dictionary.", "Review source categories.")
    valid_counts = counts.isna() | (np.isfinite(counts) & counts.ge(0) & counts.mod(1).eq(0))
    tx["usable"] = (tx.tx_count.notna() & np.isfinite(tx.tx_count) &
                    valid_counts.all(axis=1) & ~bad_equation & ~conflicts)
    tx["schema_valid"] = valid_bank & valid_combo & valid_time & aligned

    # Check references without joining event rows onto transaction observations.
    references = {
        "users": [("bank_id", bank_ids)],
        "calendar_events": [("responsible_user", users)],
        "declared_events": [("bank_id", bank_ids), ("created_by", users), ("validated_by", users)],
        "peak_labels_train": [("bank_id", bank_ids), ("linked_event_id", event_ids)],
        "event_audit_log": [("actor_user_id", users)],
    }
    for table, fields in references.items():
        for field, allowed in fields:
            values = tables[table][field]
            check(f"Broken reference: {table}.{field}", (values.ne("") & ~values.isin(allowed)).sum(),
                  "Nonempty reference does not exist in its source table.", "Repair the mapping.")
    id_columns = {"users": "user_id", "calendar_events": "event_id", "declared_events": "declared_event_id",
                  "peak_labels_train": "label_id", "event_audit_log": "audit_id"}
    for table, column in id_columns.items():
        values = tables[table][column]
        check(f"Missing/duplicate ID: {table}", (values.eq("") | values.duplicated(keep=False)).sum(),
              "Record identifiers must be present and unique.", "Review source identifiers.")
        if values.eq("").any() or values.duplicated().any():
            raise ValueError(f"{table}.csv needs nonempty, unique {column} values.")
    audit = tables["event_audit_log"]
    valid_audit_target = ((audit.entity_type.eq("calendar_event") & audit.entity_id.isin(calendar.event_id)) |
                          (audit.entity_type.eq("declared_event") & audit.entity_id.isin(declared.declared_event_id)))
    check("Broken audit event references", (~valid_audit_target).sum(),
          "Audit entity_type and entity_id must agree.", "Review target references.")
    statuses = {"calendar_events": {"confirmé", "estimé", "proposé"},
                "declared_events": {"approuvé", "rejeté", "en_attente"}}
    for table, allowed in statuses.items():
        check(f"Unknown validation statuses: {table}", (~tables[table].validation_status.isin(allowed)).sum(),
              "Status is outside the challenge vocabulary.", "Review status mapping.")
    check("Unknown declaration visibility", (~declared.visibility.isin(
        ["publié_immédiatement", "soumis_validation", "organisation_uniquement"])).sum(),
        "Visibility governs sharing, separately from approval.", "Review visibility mapping.")
    for table in ["calendar_events", "declared_events", "peak_labels_train"]:
        frame = tables[table]
        starts = pd.to_datetime(frame.start_datetime, format="ISO8601", utc=True, errors="coerce")
        ends = pd.to_datetime(frame.end_datetime, format="ISO8601", utc=True, errors="coerce")
        check(f"Invalid intervals: {table}", (starts.isna() | ends.isna() | ends.le(starts)).sum(),
              "Intervals need valid, ordered start and end times.", "Review before matching hours.")
        channels = frame["channel"] if table == "peak_labels_train" else frame.channels_concerned
        check(f"Unknown channels: {table}", sum(
            not value or not set(value.split(",")).issubset(TYPES) for value in channels),
            "Channel names must match the dictionary.", "Review channel mapping.")
    for table, fields in {
        "banks": ["launch_" + c for c in TYPES], "users": ["created_at"],
        "calendar_events": ["start_datetime", "end_datetime"],
        "declared_events": ["start_datetime", "end_datetime", "declared_at", "validated_at"],
        "peak_labels_train": ["start_datetime", "end_datetime"],
        "event_audit_log": ["action_timestamp"],
    }.items():
        for field in fields:
            values = tables[table][field]
            parsed_values = pd.to_datetime(values.replace("", pd.NA), format="ISO8601", utc=True, errors="coerce")
            bad = values.ne("") & (~values.str.fullmatch(ISO_PATTERN) | parsed_values.isna())
            check(f"Invalid datetime: {table}.{field}", bad.sum(),
                  "Expected a valid ISO 8601 timestamp at +01:00.", "Review datetime values.")
    dates = {field: pd.to_datetime(declared[field].replace("", pd.NA), format="ISO8601", utc=True,
                                  errors="coerce") for field in ["declared_at", "validated_at", "start_datetime"]}
    check("Declarations submitted after start", dates["declared_at"].gt(dates["start_datetime"]).sum(),
          "Retrospective information was unavailable before declaration.", "Apply as-of-time filtering.", "info")
    check("Validation before declaration", dates["validated_at"].lt(dates["declared_at"]).sum(),
          "Validation history has inconsistent ordering.", "Review timestamps.")
    check("Decision missing validation metadata", (declared.validation_status.isin(["approuvé", "rejeté"]) &
          (declared.validated_by.eq("") | declared.validated_at.eq(""))).sum(),
          "An approval/rejection should identify its actor and time.", "Review validation records.")
    check("Missing declaration creation metadata", (declared.bank_id.eq("") | declared.created_by.eq("") |
          declared.declared_at.eq("")).sum(), "Declaration ownership/time is required.", "Review creation records.")
    confidence = pd.to_numeric(calendar.confidence_level, errors="coerce")
    check("Invalid calendar confidence", (confidence.isna() | ~confidence.between(0, 1)).sum(),
          "Calendar confidence must be between zero and one.", "Review confidence values.")
    for table, field in [("calendar_events", "expected_impact"), ("declared_events", "declared_impact")]:
        check(f"Unknown impact: {table}", (~tables[table][field].isin(["faible", "moyen", "élevé"])).sum(),
              "Impact is qualitative strength, not direction or a multiplier.", "Review impact vocabulary.")
    label_types = {"pic_événement", "baisse_événement", "pic_inexpliqué", "incident_baisse", "maintenance"}
    check("Unknown label types", (~tables["peak_labels_train"].label_type.isin(label_types)).sum(),
          "Label type must distinguish rises, falls, and maintenance.", "Review label categories.")
    events = {r.event_id: r._asdict() for r in calendar.itertuples(index=False)}
    events.update({r.declared_event_id: r._asdict() for r in declared.itertuples(index=False)})
    extended, channel_mismatch, bank_mismatch = [], [], []
    for label in tables["peak_labels_train"].to_dict("records"):
        event = events.get(label["linked_event_id"])
        if not event:
            continue
        start, end = timestamp(label["start_datetime"]), timestamp(label["end_datetime"])
        event_start, event_end = timestamp(event["start_datetime"]), timestamp(event["end_datetime"])
        if all(x is not None for x in [start, end, event_start, event_end]):
            if start < event_start or end > event_end:
                extended.append(label["label_id"])
        if label["channel"] not in event["channels_concerned"].split(","):
            channel_mismatch.append(label["label_id"])
        if event.get("bank_id") and event["bank_id"] != label["bank_id"]:
            bank_mismatch.append(label["label_id"])
    check("Labels extending beyond linked event", len(extended),
          "May represent delayed effects rather than an error.", "Inspect both windows; do not automatically clip.", "info")
    check("Label/event channel mismatch", len(channel_mismatch), "Linked scopes disagree.", "Review event association.")
    check("Label/event bank mismatch", len(bank_mismatch), "Linked bank scopes disagree.", "Review event association.")
    check("Labels without event references", tables["peak_labels_train"].linked_event_id.eq("").sum(),
          "An unlinked anomaly is still a valid retrospective annotation.", "Keep it; do not invent an event.", "info")
    return tx, checks, events, {"labels_extending_beyond_event": extended,
                              "label_channel_mismatches": channel_mismatch, "label_bank_mismatches": bank_mismatch}


def aggregate_hourly(tx, banks, checks):
    """Keep incomplete/conflicting hourly totals unknown; never zero-fill gaps."""
    valid = tx.loc[tx.schema_valid]
    if valid.empty:
        raise ValueError("No transaction rows have valid bank/channel/type/hour keys.")
    hours = pd.date_range(valid.hour.min(), valid.hour.max(), freq="h")
    series, coverage = {}, []
    grouped = {(bank, channel): frame for (bank, channel), frame in valid.groupby(["bank_id", "channel"])}
    for bank in banks.to_dict("records"):
        for channel, types in TYPES.items():
            launch = timestamp(bank.get("launch_" + channel, ""))
            if launch is None:
                raise ValueError(f"Invalid/missing launch date for {bank['bank_id']} {channel}.")
            frame = grouped.get((bank["bank_id"], channel), valid.iloc[:0])
            prelaunch = frame.hour.lt(launch)
            active_frame = frame.loc[~prelaunch]
            by_hour = active_frame.groupby("hour")
            present = by_hour.tx_type.nunique().reindex(hours, fill_value=0)
            usable = by_hour.usable.sum().reindex(hours, fill_value=0)
            values = active_frame.tx_count.where(active_frame.usable).groupby(active_frame.hour).sum(min_count=1)
            expected = pd.Series(np.where(hours >= launch, len(types), 0), index=hours)
            complete = expected.gt(0) & usable.eq(expected)
            result = pd.DataFrame({"volume": values.reindex(hours).where(complete),
                                   "expected": expected, "usable": usable,
                                   "roster": np.where(expected.gt(0), bank["bank_id"], "")}, index=hours)
            series[(bank["bank_id"], channel)] = result
            coverage.append({"bank_id": bank["bank_id"], "channel": channel, "launch": iso(launch),
                             "expected_rows": int(expected.sum()), "present_rows": int(present.sum()),
                             "missing_rows": int((expected - present).clip(lower=0).sum()),
                             "incomplete_hours": int((expected.gt(0) & ~complete).sum()),
                             "prelaunch_rows": int(prelaunch.sum()),
                             "prelaunch_positive_rows": int((prelaunch & frame.tx_count.gt(0)).sum())})
    for channel in TYPES:
        frames = [series[(bank, channel)] for bank in banks.bank_id]
        expected = sum(frame.expected for frame in frames)
        usable = sum(frame.usable for frame in frames)
        volumes = pd.concat([frame.volume for frame in frames], axis=1).sum(axis=1, min_count=1)
        roster = pd.Series(["|".join(frame.roster.iloc[i] for frame in frames if frame.roster.iloc[i])
                            for i in range(len(hours))], index=hours)
        series[("", channel)] = pd.DataFrame({"volume": volumes.where(expected.gt(0) & usable.eq(expected)),
                                              "expected": expected, "usable": usable, "roster": roster})
    for name, field, meaning, action in [
        ("Missing postlaunch transaction rows", "missing_rows", "Expected channel/type/hour combinations are absent.",
         "Keep unknown and investigate the missing export."),
        ("Incomplete bank/channel/hour totals", "incomplete_hours", "At least one expected type has no usable count.",
         "Show a gap; do not sum a subset and mistake it for a decline."),
        ("Prelaunch transaction rows", "prelaunch_rows", "Channel was not yet available.",
         "Exclude prelaunch records from the derived view and review source."),
        ("Positive prelaunch counts", "prelaunch_positive_rows", "Violates channel availability.",
         "Review source; forecasts must respect launch dates."),
    ]:
        checks.append(dict(name=name, count=sum(row[field] for row in coverage), meaning=meaning,
                           action=action, severity="review"))
    return series, coverage


def label_view(label, series, events, context_hours):
    start, end = timestamp(label["start_datetime"]), timestamp(label["end_datetime"])
    if start is None or end is None or end <= start:
        raise ValueError("Invalid label interval.")
    source = series.get((label["bank_id"], label["channel"]))
    if source is None:
        raise ValueError("Unknown label bank/channel.")
    context = pd.Timedelta(hours=context_hours)
    hours = pd.date_range((start - context).floor("h"), (end + context).ceil("h"), freq="h", inclusive="left")
    current = source.reindex(hours)
    previous = source.reindex(hours - pd.Timedelta(days=7))
    previous.index = hours
    inside = (hours < end) & (hours + HOUR > start)
    fractions = [max(0., (min(h + HOUR, end) - max(h, start)) / HOUR) for h in hours]
    same_roster = current.roster.eq(previous.roster) & current.expected.gt(0)
    comparison = previous.volume.where(same_roster)
    paired = inside & current.volume.notna() & comparison.notna()
    paired_count = int(paired.sum())
    current_sum = current.loc[paired, "volume"].sum() if paired_count else np.nan
    previous_sum = comparison[paired].sum() if paired_count else np.nan
    observed = current.volume[inside].dropna()
    peak_time = observed.idxmax() if len(observed) else None
    summary = {
        **label, "overlapping_hours": int(inside.sum()), "complete_hours": len(observed),
        "incomplete_or_unavailable_hours": int(inside.sum()) - len(observed),
        "partial_boundary_hours": sum(0 < f < 1 for f in fractions),
        "maximum_hourly_volume": number(observed.max()) if len(observed) else None,
        "maximum_hour_start": iso(peak_time), "minimum_hourly_volume": number(observed.min()) if len(observed) else None,
        "mean_hourly_volume": number(observed.mean()) if len(observed) else None,
        "paired_comparison_hours": paired_count,
        "paired_change_percent": number((current_sum / previous_sum - 1) * 100) if previous_sum > 0 else None,
        "comparison_roster_mismatch_hours": int((inside & current.roster.notna() & previous.roster.notna() &
                                                   current.roster.ne(previous.roster)).sum()),
    }
    points = []
    for i, hour in enumerate(hours):
        active = current.expected.iloc[i]
        status = ("outside history" if pd.isna(active) else "prelaunch / unavailable" if active == 0 else
                  "incomplete measurement" if pd.isna(current.volume.iloc[i]) else "complete")
        points.append([iso(hour), number(current.volume.iloc[i]), number(comparison.iloc[i]),
                       status, round(fractions[i], 4), current.roster.iloc[i] if pd.notna(current.roster.iloc[i]) else ""])
    event = events.get(label["linked_event_id"])
    event_info = {k: event[k] for k in ["title", "start_datetime", "end_datetime", "validation_status",
                                        "visibility", "declared_impact", "expected_impact"] if event and k in event}
    return {"summary": summary, "event": event_info, "points": points}


def write_report(tables, checks, coverage, details, views, skipped, output):
    output.mkdir(parents=True, exist_ok=True)
    quality = {
        "generated_at": datetime.now(TZ).isoformat(timespec="seconds"),
        "file_rows": {name: len(frame) for name, frame in tables.items()},
        "checks": checks, "coverage": coverage, "details": details, "skipped_labels": skipped,
        "label_types": tables["peak_labels_train"].label_type.value_counts().to_dict(),
        "notes": ["Coverage checks use the observed global history extent; missing leading/trailing exports need an external expected date range.",
                  "Half-open label intervals [start,end) overlap hourly buckets; partial-hour totals are not prorated.",
                  "Previous-week comparisons require the same active bank roster and complete observations on both sides.",
                  "Source CSVs are unchanged. Only exact duplicates are removed from the derived view.",
                  "This local report contains bank-confidential synthetic data; it is for authorized central exploration, not a bank-facing portal."],
    }
    (output / "quality_summary.json").write_text(json.dumps(quality, indent=2, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    pd.DataFrame([view["summary"] for view in views]).to_csv(output / "label_summary.csv", index=False, encoding="utf-8-sig")
    payload = json.dumps({"quality": quality, "views": views}, ensure_ascii=False, allow_nan=False).replace("<", "\\u003c")
    template = Path(__file__).with_name("peak_report.html").read_text(encoding="utf-8")
    (output / "report.html").write_text(template.replace("__REPORT_DATA__", payload), encoding="utf-8")
    return quality


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "student_pack_devFest")
    parser.add_argument("--output-dir", type=Path, default=ROOT / "output" / "peak-exploration")
    parser.add_argument("--labels", nargs="+", help="Label IDs to chart (default: all labels). The audit always covers the whole pack.")
    parser.add_argument("--context-hours", type=int, default=48, help="Hours before and after each label (default: 48).")
    args = parser.parse_args(argv)
    if not 0 <= args.context_hours <= 24 * 365:
        parser.error("--context-hours must be between 0 and 8760.")
    try:
        if args.output_dir.resolve().is_relative_to(args.data_dir.resolve()):
            parser.error("Keep generated reports outside the raw data directory.")
        tables = {name: pd.read_csv(args.data_dir / f"{name}.csv", dtype=str, keep_default_na=False,
                                    encoding="utf-8-sig") for name in FILES}
        labels = tables["peak_labels_train"]
        if args.labels:
            unknown = set(args.labels) - set(labels.label_id)
            if unknown:
                parser.error("Unknown label IDs: " + ", ".join(sorted(unknown)))
            labels = labels.loc[labels.label_id.isin(args.labels)]
        print("Auditing source tables and building complete hourly totals...")
        tx, checks, events, details = audit_tables(tables)
        series, coverage = aggregate_hourly(tx, tables["banks"], checks)
        views, skipped = [], []
        for label in labels.to_dict("records"):
            try:
                views.append(label_view(label, series, events, args.context_hours))
            except ValueError as error:
                skipped.append({"label_id": label["label_id"], "reason": str(error)})
        if not views:
            raise ValueError("No selected labels have valid intervals and bank/channel references.")
        quality = write_report(tables, checks, coverage, details, views, skipped, args.output_dir)
        print(f"Report: {(args.output_dir / 'report.html').resolve()}")
        print(f"Charts: {len(views)}; skipped labels: {len(skipped)}")
        for row in quality["checks"]:
            if row["count"]:
                print(f"  {row['name']}: {row['count']:,}")
        print("Also written: quality_summary.json and label_summary.csv. Raw CSVs unchanged.")
    except (OSError, ValueError, KeyError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
