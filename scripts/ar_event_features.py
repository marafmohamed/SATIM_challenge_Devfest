"""Forecast-time event phases and the narrow salary adjustment."""

import numpy as np
import pandas as pd

from prepare_hourly import HOUR, eligible_event_versions


CHANNELS = ("GAB", "MOBILE")
EVENT_KINDS = (
    ("salary", "calendar", "calendar_events", "event_id", "category", "salaires/pensions/prestations"),
    ("maintenance", "declared", "declared_events", "declared_event_id", "event_type",
     "maintenance ou incident planifié"),
)
COLUMNS = ["salary_phase", "maintenance_phase"]
PHASES = ["none", "before", "later", "first_six", "onset"]


def event_notice(tables, hours, banks):
    """Map known schedules onto issuance hours, retaining event IDs for sample counts."""
    masks = {(bank, channel): np.zeros((len(hours), 2), dtype=np.uint8)
             for bank in banks for channel in CHANNELS}
    event_ids = {pair: {} for pair in masks}
    audit = tables["event_audit_log"]
    for column, (_, kind, table, id_field, field, category) in enumerate(EVENT_KINDS):
        for record in tables[table].to_dict("records"):
            event_id = record[id_field]
            log = audit.loc[audit.entity_type.eq(kind + "_event") & audit.entity_id.eq(event_id)]
            for known_from, known_until, state, owners in eligible_event_versions(kind, record, log, banks):
                if state[field] != category:
                    continue
                start = pd.Timestamp(state["start_datetime"]).floor("h")
                end = pd.Timestamp(state["end_datetime"]).ceil("h")
                if end <= start:
                    continue
                right = min(end, known_until.ceil("h")) if known_until is not None else end
                left = max(known_from.ceil("h"), start - 6 * HOUR)
                first, last = hours.searchsorted([left, right])
                if first >= last:
                    continue
                selected = hours[first:last]
                phase = np.select([selected < start, selected == start, selected < start + 6 * HOUR],
                                  [1, 4, 3], default=2).astype(np.uint8)
                for bank in owners:
                    for channel in state["channels_concerned"].split(","):
                        pair = (bank, channel.strip())
                        if pair not in masks:
                            continue
                        target = masks[pair][first:last, column]
                        np.maximum(target, phase, out=target)
                        for pos in range(first, last):
                            event_ids[pair].setdefault((pos, column), set()).add(event_id)
    return masks, event_ids


def narrow_salary_notice(forecast, salary_phase, log_shift):
    """Use the existing early-window correction on buckets two through six only."""
    result = np.asarray(forecast, dtype=float).copy()
    selected = np.asarray(salary_phase) == "first_six"
    result[selected] = np.maximum(0, np.expm1(np.log1p(result[selected]) + log_shift))
    return result


def read_event_tables(data_dir):
    names = ("calendar_events", "declared_events", "event_audit_log")
    return {name: pd.read_csv(data_dir / f"{name}.csv", dtype=str, keep_default_na=False,
                              encoding="utf-8-sig") for name in names}
