import unittest

import numpy as np
import pandas as pd

from event_effects import apply, estimate, event_links, phase_of
from prepare_hourly import HOUR


START = pd.Timestamp("2026-01-01T00:00:00+01:00")


def unit_rows(bank, source, kind, event, error, private=False, hours=2):
    return [dict(bank_id=bank, source=source, kind=kind, channel="GAB", phase="later", lead=1,
                 event_id=event, private=private, log_error=error) for _ in range(hours)]


class EventEffectTests(unittest.TestCase):
    def test_phases_follow_the_event_start(self):
        hours = pd.date_range(START, periods=14, freq="h")
        phases = phase_of(hours, hours[6]).tolist()
        self.assertEqual(phases, ["before"] * 6 + ["onset"] + ["first_six"] * 5 + ["later"] * 2)

    def test_links_require_the_event_to_be_known_at_each_horizon_issue(self):
        hours = pd.date_range(START, periods=30, freq="h")
        version = dict(source="declared", kind="campagne", event_id="D1", owners=("A",), private=True,
                       start=hours[12], end=hours[20], channels=frozenset({"GAB"}),
                       known_from=hours[10] + HOUR / 2, known_until=None)

        next_hour = event_links([version], hours, "A", "GAB", 1)
        day_ahead = event_links([version], hours, "A", "GAB", 24)

        self.assertEqual(next_hour["index"].tolist(), list(range(11, 20)))
        self.assertEqual(next_hour.phase.iloc[0], "before")
        self.assertTrue(day_ahead.empty)
        self.assertTrue(event_links([version], hours, "B", "GAB", 1).empty)
        self.assertTrue(event_links([version], hours, "A", "MOBILE", 1).empty)

    def test_private_events_stay_in_their_bank_and_pooling_needs_three_banks(self):
        rows = []
        for i in range(3):
            rows += unit_rows("A", "declared", "private campaign", f"P{i}", .2, private=True)
            rows += unit_rows("A", "declared", "one-bank campaign", f"O{i}", .1)
            for bank in "ABC":
                rows += unit_rows(bank, "calendar", "salary", f"S{i}", .3)
        rows += unit_rows("B", "declared", "rare", "R0", .5)

        entries = estimate(pd.DataFrame(rows))
        pooled = entries.loc[entries.scope.eq("pooled")]
        bank = entries.loc[entries.scope.eq("bank")]

        self.assertEqual(pooled.kind.tolist(), ["salary"])
        self.assertEqual(int(pooled.banks.iloc[0]), 3)
        self.assertEqual(sorted(bank.loc[bank.bank_id.eq("A")].kind), ["one-bank campaign", "private campaign",
                                                                         "salary"])
        self.assertNotIn("rare", entries.kind.tolist())

    def test_events_that_disagree_in_direction_get_no_effect(self):
        rows = []
        for i, error in enumerate([.3, .2, -.4, -.1]):
            rows += unit_rows("A", "calendar", "mixed holiday", f"H{i}", error)
        for i, error in enumerate([.3, .2, .25, -.1]):
            rows += unit_rows("A", "calendar", "salary", f"S{i}", error)

        entries = estimate(pd.DataFrame(rows))

        self.assertEqual(entries.kind.tolist(), ["salary"])
        self.assertAlmostEqual(float(entries.agreement.iloc[0]), .75)

    def test_bank_entry_wins_and_overlaps_keep_the_largest_effect(self):
        key = dict(channel="GAB", phase="later", lead=1)
        entries = pd.DataFrame([
            dict(scope="bank", bank_id="A", source="calendar", kind="salary", log_effect=.1, **key),
            dict(scope="pooled", bank_id=None, source="calendar", kind="salary", log_effect=.4, **key),
            dict(scope="pooled", bank_id=None, source="declared", kind="maintenance", log_effect=-.3, **key),
        ])
        links = pd.DataFrame([
            dict(bank_id="A", index=5, source="calendar", kind="salary", event_id="S1", **key),
            dict(bank_id="B", index=5, source="calendar", kind="salary", event_id="S1", **key),
            dict(bank_id="B", index=6, source="calendar", kind="salary", event_id="S2", **key),
            dict(bank_id="B", index=6, source="declared", kind="maintenance", event_id="D1", **key),
            dict(bank_id="B", index=7, source="declared", kind="unknown", event_id="D2", **key),
        ])

        result = apply(links, entries).set_index(["bank_id", "index"])

        np.testing.assert_allclose([result.effect["A", 5], result.effect["B", 5], result.effect["B", 6]],
                                   [.1, .4, .4])
        self.assertEqual(result.loc[[("A", 5), ("B", 5), ("B", 6)], "scope"].tolist(),
                         ["bank", "pooled", "pooled"])
        self.assertEqual(result.event_id["B", 6], "S2")
        self.assertNotIn(("B", 7), result.index)


if __name__ == "__main__":
    unittest.main()
