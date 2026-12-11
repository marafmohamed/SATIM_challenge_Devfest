"""Hourly event features replayed as they were known at forecast issuance."""

from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd


TIME_ZONE = "Africa/Algiers"
HOUR = pd.Timedelta(hours=1)
HOUR_NS = HOUR.value
CHANNELS = ("TPE", "GAB", "ECOMMERCE", "MOBILE", "GUICHET")
CHANNEL_MASKS = {channel: 1 << index for index, channel in enumerate(CHANNELS)}
REGIONS = {
    "Centre (Alger)": {"Centre"},
    "Ouest (Oran)": {"Ouest"},
    "Est (Constantine, Sétif)": {"Est"},
    "Littoral (Alger, Oran, Béjaïa, Annaba, Jijel)": {"Centre", "Ouest", "Est"},
    "Grand Sud (Taghit, Timimoun, Djanet, Tamanrasset)": {"Sud"},
}
IMPACTS = {"faible": 1, "moyen": 2, "élevé": 3}
CALENDAR_CATEGORIES = {
    "salaires/pensions/prestations": "payday",
    "fête religieuse": "religious_holiday",
    "jour férié national": "national_holiday",
    "activité touristique": "tourism",
    "sport": "sport",
    "échéance administrative ou financière": "deadline",
    "soldes et campagnes commerciales": "sales_campaign",
    "rentrée scolaire": "school_start",
    "Ramadan": "ramadan",
}
DECLARED_CATEGORIES = {
    "promotion commerçant": "merchant_promotion",
    "campagne de souscription": "subscription_campaign",
    "campagne de factures": "bill_campaign",
    "tranche AADL": "aadl_installment",
    "mise en service d'un service numérique": "digital_service_launch",
    "maintenance ou incident planifié": "planned_maintenance",
    "billetterie en ligne": "online_ticketing",
}
CATEGORIES_BY_GROUP = {
    "calendar_confirmed": CALENDAR_CATEGORIES,
    "calendar_estimated": CALENDAR_CATEGORIES,
    "declared": DECLARED_CATEGORIES,
}
FEATURE_COLUMNS = tuple(
    column
    for group, categories in CATEGORIES_BY_GROUP.items()
    for column in (
        f"event_{group}_count",
        *(f"event_{group}_{name}_impact" for name in (*categories.values(), "other")),
    )
)
FEATURE_INDEX = {name: index for index, name in enumerate(FEATURE_COLUMNS)}


@dataclass(frozen=True)
class EventVersion:
    start: int
    stop: int
    known_from: int
    known_until: int
    bank_mask: int
    channel_mask: int
    count_column: int
    impact_column: int
    impact: int


def local_timestamp(value):
    timestamp = pd.Timestamp(value)
    if pd.isna(timestamp) or timestamp.tzinfo is None:
        raise ValueError(f"Expected a timezone-aware timestamp, got {value!r}.")
    return timestamp.tz_convert(TIME_ZONE)


def comma_values(value):
    return {part.strip() for part in value.split(",") if part.strip()}


def replay_states(final_state, changes, event_id):
    """Rewind the export snapshot, then yield state over each audit interval."""
    if not changes or changes[0]["action"] != "CREATE":
        raise ValueError(f"{event_id} is missing its creation audit entry.")
    creation, *edits = changes
    state = final_state.copy()
    for edit in reversed(edits):
        field = edit["field_changed"]
        if edit["action"] not in {"UPDATE", "APPROVE", "REJECT"}:
            raise ValueError(f"Unexpected audit action for {event_id}: {edit['action']!r}.")
        if state.get(field) != edit["new_value"]:
            raise ValueError(f"Audit history for {event_id} disagrees with {field!r}.")
        state[field] = edit["old_value"]
    if state.get(creation["field_changed"]) != creation["new_value"]:
        raise ValueError(f"Creation audit entry for {event_id} disagrees with its original state.")

    for index, change in enumerate(changes):
        known_from = change["timestamp_ns"]
        known_until = (
            changes[index + 1]["timestamp_ns"] if index + 1 < len(changes) else pd.Timestamp.max.value
        )
        state[change["field_changed"]] = change["new_value"]
        if known_from < known_until:
            yield state, known_from, known_until


class EventFeatureBuilder:
    """Replay audit history once and transform arbitrary batches of forecast rows.

    An eligible event contributes one to its group count when its interval
    overlaps the target hour. Its category impact is 1/2/3 for low/medium/high
    multiplied by the fraction of that hour covered. Concurrent events add.
    Event versions and event windows use exclusive end times, with the last
    labelled hour retained for whole-day calendar windows ending at 23:00.
    """

    feature_columns = FEATURE_COLUMNS

    def __init__(self, data_dir: Path):
        data_dir = Path(data_dir)
        banks = self._read(data_dir / "banks.csv")
        bank_ids = [bank["bank_id"] for bank in banks]
        if len(set(bank_ids)) != len(bank_ids) or "" in bank_ids or len(bank_ids) > 63:
            raise ValueError("Expected unique nonempty bank IDs with at most 63 banks.")
        self._bank_masks = {bank_id: 1 << index for index, bank_id in enumerate(bank_ids)}
        self._bank_regions = {bank["bank_id"]: comma_values(bank["primary_regions"]) for bank in banks}

        audit = self._read(data_dir / "event_audit_log.csv")
        histories = defaultdict(list)
        for entry in audit:
            entry["timestamp_ns"] = local_timestamp(entry["action_timestamp"]).value
            histories[(entry["entity_type"], entry["entity_id"])].append(entry)
        for changes in histories.values():
            changes.sort(key=lambda entry: (entry["timestamp_ns"], entry["audit_id"]))

        snapshot_counts = {}
        eligible_counts = Counter()
        replayed_count = 0
        day_end_count = 0
        versions = []
        for kind, filename, id_column in (
            ("calendar_event", "calendar_events.csv", "event_id"),
            ("declared_event", "declared_events.csv", "declared_event_id"),
        ):
            snapshots = self._read(data_dir / filename)
            snapshot_counts[filename] = len(snapshots)
            for snapshot in snapshots:
                event_id = snapshot[id_column]
                changes = histories.pop((kind, event_id), [])
                for state, known_from, known_until in replay_states(snapshot, changes, event_id):
                    replayed_count += 1
                    group = self._eligible_group(kind, state)
                    if group is None:
                        continue
                    version, normalized_end = self._compile_version(
                        kind, state, known_from, known_until, group
                    )
                    versions.append(version)
                    eligible_counts[group] += 1
                    day_end_count += int(normalized_end)
        if histories:
            raise ValueError(f"Audit references events absent from both snapshots: {sorted(histories)}.")

        self._versions = tuple(versions)
        self._report = {
            "snapshot_events": snapshot_counts,
            "audit_entries": len(audit),
            "replayed_versions": replayed_count,
            "eligible_versions": {group: eligible_counts[group] for group in CATEGORIES_BY_GROUP},
            "calendar_full_day_end_versions_extended": day_end_count,
            "feature_column_count": len(FEATURE_COLUMNS),
        }

    @staticmethod
    def _read(path):
        return pd.read_csv(path, dtype=str, keep_default_na=False).to_dict("records")

    @staticmethod
    def _eligible_group(kind, state):
        status = state["validation_status"]
        if kind == "calendar_event":
            return {
                "confirmé": "calendar_confirmed", "estimé": "calendar_estimated", "proposé": None
            }[status]

        # The snapshot uses one visibility field for publication mode. Private and
        # immediate events can enter the owning bank's forecast from creation.
        auto_publish = {
            "publié_immédiatement": True, "organisation_uniquement": True, "soumis_validation": False
        }[state["visibility"]]
        if status not in {"approuvé", "rejeté", "en_attente"}:
            raise ValueError(f"Unexpected declared-event validation status: {status!r}.")
        if status == "approuvé" or (
            status == "en_attente" and auto_publish
        ):
            return "declared"
        return None

    def _scope_mask(self, kind, state):
        # A declared event always concerns the declaring bank, even if it is public.
        if kind == "declared_event":
            return self._bank_masks[state["bank_id"]]
        scope = state["scope"]
        if scope == "national":
            return sum(self._bank_masks.values())
        regions = REGIONS[scope]
        return sum(
            self._bank_masks[bank_id]
            for bank_id, bank_regions in self._bank_regions.items()
            if bank_regions & regions
        )

    def _compile_version(self, kind, state, known_from, known_until, group):
        start = local_timestamp(state["start_datetime"])
        stop = local_timestamp(state["end_datetime"])
        if start >= stop:
            raise ValueError(f"Invalid event interval from {start} to {stop}.")
        # Whole-day calendar records label the final hour by its 23:00 start.
        # Convert that convention to a half-open interval ending at midnight.
        normalized_end = kind == "calendar_event" and start == start.normalize() and stop == (
            stop.normalize() + 23 * HOUR
        )
        if normalized_end:
            stop += HOUR

        if kind == "calendar_event":
            category = state["category"]
            impact = IMPACTS[state["expected_impact"]]
        else:
            category = state["event_type"]
            impact = IMPACTS[state["declared_impact"]]
        category_name = CATEGORIES_BY_GROUP[group].get(category, "other")
        channels = comma_values(state["channels_concerned"])
        channel_mask = sum(CHANNEL_MASKS[channel] for channel in channels)
        return EventVersion(
            start.value,
            stop.value,
            known_from,
            known_until,
            self._scope_mask(kind, state),
            channel_mask,
            FEATURE_INDEX[f"event_{group}_count"],
            FEATURE_INDEX[f"event_{group}_{category_name}_impact"],
            impact,
        ), normalized_end

    @staticmethod
    def _time_ns(rows, column):
        times = pd.DatetimeIndex(rows[column])
        if times.tz is None or times.hasnans:
            raise ValueError(f"{column} must contain timezone-aware timestamps.")
        return times.as_unit("ns").asi8

    def transform(self, rows: pd.DataFrame) -> pd.DataFrame:
        """Return model features aligned positionally to the input index."""
        features = np.zeros((len(rows), len(FEATURE_COLUMNS)), dtype=np.float32)
        if rows.empty:
            return pd.DataFrame(features, index=rows.index, columns=FEATURE_COLUMNS)

        targets = self._time_ns(rows, "timestamp_hour")
        origins = self._time_ns(rows, "issued_at")
        if (targets % HOUR_NS != 0).any() or (targets < origins).any():
            raise ValueError("Expected full upcoming target-hour buckets at or after issuance.")
        bank_masks = rows["bank_id"].map(self._bank_masks)
        channel_masks = rows["channel"].map(CHANNEL_MASKS)
        if bank_masks.isna().any() or channel_masks.isna().any():
            raise ValueError("Forecast rows contain unknown bank IDs or channels.")

        # Search only target hours overlapping each event, then check version and
        # scope. Keep row positions so arbitrary ordering and indexes are retained.
        order = np.argsort(targets, kind="stable")
        sorted_targets = targets[order]
        sorted_origins = origins[order]
        sorted_banks = bank_masks.to_numpy(dtype=np.int64)[order]
        sorted_channels = channel_masks.to_numpy(dtype=np.int64)[order]
        for event in self._versions:
            first = np.searchsorted(sorted_targets, event.start - HOUR_NS, side="right")
            last = np.searchsorted(sorted_targets, event.stop, side="left")
            if first == last:
                continue
            candidates = slice(first, last)
            matches = (
                (sorted_origins[candidates] >= event.known_from)
                & (sorted_origins[candidates] < event.known_until)
                & ((sorted_banks[candidates] & event.bank_mask) != 0)
                & ((sorted_channels[candidates] & event.channel_mask) != 0)
            )
            positions = order[candidates][matches]
            hours = sorted_targets[candidates][matches]
            overlap = np.minimum(hours + HOUR_NS, event.stop) - np.maximum(hours, event.start)
            features[positions, event.count_column] += 1
            features[positions, event.impact_column] += (event.impact * overlap / HOUR_NS).astype(np.float32)
        return pd.DataFrame(features, index=rows.index, columns=FEATURE_COLUMNS)

    def quality_report(self) -> dict:
        return {
            **self._report,
            "snapshot_events": self._report["snapshot_events"].copy(),
            "eligible_versions": self._report["eligible_versions"].copy(),
        }
