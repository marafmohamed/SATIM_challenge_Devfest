"""Focused checks for aggregation and retrospective interval matching.

Run: python -m unittest discover -s scripts -p test_explore_peak_labels.py -v
"""

import unittest

import pandas as pd

from explore_peak_labels import (
    HOUR, TYPES, aggregate_hourly, audit_tables, label_view, timestamp,
)


def fixture():
    banks = [{"bank_id": bank, **{"launch_" + c: "2024-01-01T00:00:00+01:00" for c in TYPES}}
             for bank in ["B1", "B2"]]
    rows = []
    for bank in ["B1", "B2"]:
        for hour in ["09", "10"]:
            for kind, volume in zip(TYPES["ECOMMERCE"], [10, 20, 30]):
                rows.append(dict(timestamp_hour=f"2025-01-01T{hour}:00:00+01:00", bank_id=bank,
                                 channel="ECOMMERCE", tx_type=kind, tx_count=str(volume),
                                 approved_count=str(volume), declined_count="0", amount_dzd=str(volume * 100)))
    headers = {
        "users": "user_id,bank_id,created_at",
        "calendar_events": "event_id,responsible_user,validation_status,start_datetime,end_datetime,channels_concerned,confidence_level,expected_impact",
        "declared_events": "declared_event_id,bank_id,created_by,title,event_type,start_datetime,end_datetime,channels_concerned,declared_impact,description,declared_at,visibility,validation_status,validated_by,validated_at",
        "event_audit_log": "audit_id,entity_type,entity_id,actor_user_id,action_timestamp",
        "peak_labels_train": "label_id,start_datetime,end_datetime,bank_id,channel,label_type,linked_event_id",
    }
    tables = {name: pd.DataFrame(columns=columns.split(","), dtype=str) for name, columns in headers.items()}
    tables["banks"] = pd.DataFrame(banks)
    tables["transactions_hourly_train"] = pd.DataFrame(rows)
    return tables


def build(tables):
    tx, checks, _, _ = audit_tables(tables)
    series, _ = aggregate_hourly(tx, tables["banks"], checks)
    return series, {check["name"]: check["count"] for check in checks}


class HourlyVolumeTests(unittest.TestCase):
    def test_exact_duplicates_do_not_inflate_volume(self):
        tables = fixture()
        tx = tables["transactions_hourly_train"]
        tables["transactions_hourly_train"] = pd.concat([tx, tx.iloc[:1]], ignore_index=True)
        series, checks = build(tables)
        self.assertEqual(checks["Exact duplicate transaction exports"], 1)
        self.assertEqual(series[("B1", "ECOMMERCE")].volume.iloc[0], 60)
        self.assertEqual(series[("", "ECOMMERCE")].volume.iloc[0], 120)

    def test_missing_type_measurement_invalidates_channel_and_national_total(self):
        tables = fixture()
        tables["transactions_hourly_train"].loc[0, "tx_count"] = ""
        series, _ = build(tables)
        self.assertTrue(pd.isna(series[("B1", "ECOMMERCE")].volume.iloc[0]))
        self.assertTrue(pd.isna(series[("", "ECOMMERCE")].volume.iloc[0]))
        self.assertEqual(series[("B2", "ECOMMERCE")].volume.iloc[0], 60)

    def test_absent_type_row_is_not_treated_as_zero(self):
        tables = fixture()
        tables["transactions_hourly_train"] = tables["transactions_hourly_train"].iloc[1:]
        series, checks = build(tables)
        self.assertTrue(pd.isna(series[("B1", "ECOMMERCE")].volume.iloc[0]))
        self.assertGreater(checks["Missing postlaunch transaction rows"], 0)

    def test_conflicting_duplicates_are_not_arbitrarily_selected(self):
        tables = fixture()
        tx = tables["transactions_hourly_train"]
        conflict = tx.iloc[:1].copy()
        conflict.loc[:, ["tx_count", "approved_count"]] = "999"
        tables["transactions_hourly_train"] = pd.concat([tx, conflict], ignore_index=True)
        series, checks = build(tables)
        self.assertEqual(checks["Conflicting transaction keys"], 1)
        self.assertTrue(pd.isna(series[("B1", "ECOMMERCE")].volume.iloc[0]))

    def test_observed_zero_is_preserved(self):
        tables = fixture()
        tables["transactions_hourly_train"].loc[:2, ["tx_count", "approved_count", "amount_dzd"]] = "0"
        series, _ = build(tables)
        self.assertEqual(series[("B1", "ECOMMERCE")].volume.iloc[0], 0)

    def test_prelaunch_records_are_excluded_and_availability_is_not_imputed(self):
        tables = fixture()
        tables["banks"].loc[0, "launch_ECOMMERCE"] = "2025-01-01T10:00:00+01:00"
        series, checks = build(tables)
        self.assertEqual(checks["Prelaunch transaction rows"], 3)
        self.assertTrue(pd.isna(series[("B1", "ECOMMERCE")].volume.iloc[0]))
        self.assertEqual(series[("B1", "ECOMMERCE")].expected.iloc[0], 0)
        self.assertEqual(series[("", "ECOMMERCE")].volume.iloc[0], 60)


class LabelMatchingTests(unittest.TestCase):
    def make_source(self):
        hours = pd.date_range(timestamp("2025-01-01T09:00:00+01:00"), periods=7 * 24 + 2, freq="h")
        return pd.DataFrame({"volume": 60., "expected": 3, "usable": 3, "roster": "B1"}, index=hours)

    def label(self):
        return dict(label_id="L1", bank_id="B1", channel="ECOMMERCE", label_type="pic_événement",
                    linked_event_id="", start_datetime="2025-01-08T09:30:00+01:00",
                    end_datetime="2025-01-08T10:30:00+01:00")

    def test_partial_boundary_hours_overlap_without_prorating(self):
        view = label_view(self.label(), {("B1", "ECOMMERCE"): self.make_source()}, {}, 0)
        self.assertEqual([p[4] for p in view["points"]], [0.5, 0.5])
        self.assertEqual([p[1] for p in view["points"]], [60., 60.])
        self.assertEqual(view["summary"]["partial_boundary_hours"], 2)
        self.assertEqual(view["summary"]["paired_change_percent"], 0)

    def test_exact_end_boundary_does_not_include_next_bucket(self):
        label = self.label()
        label["start_datetime"] = "2025-01-08T09:00:00+01:00"
        label["end_datetime"] = "2025-01-08T10:00:00+01:00"
        view = label_view(label, {("B1", "ECOMMERCE"): self.make_source()}, {}, 1)
        self.assertEqual(view["summary"]["overlapping_hours"], 1)

    def test_previous_week_comparison_requires_same_active_banks(self):
        frame = self.make_source()
        frame.loc[frame.index[-2:], "roster"] = "B1|B2"
        view = label_view(self.label(), {("B1", "ECOMMERCE"): frame}, {}, 0)
        self.assertEqual(view["summary"]["comparison_roster_mismatch_hours"], 2)
        self.assertEqual(view["summary"]["paired_comparison_hours"], 0)
        self.assertIsNone(view["summary"]["paired_change_percent"])
        self.assertTrue(all(p[2] is None for p in view["points"]))


if __name__ == "__main__":
    unittest.main()
