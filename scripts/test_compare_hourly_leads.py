"""Check which transaction buckets may contribute to the multi-lead inputs."""

import unittest

import numpy as np
import pandas as pd

from compare_hourly_leads import LABEL, MAX_LEAD, WEEKLY, pair_hours, score_validation


class DynamicLeadTests(unittest.TestCase):
    def test_future_hours_use_history_frozen_at_issuance(self):
        hours = pd.date_range("2026-08-01T00:00:00+01:00", periods=500, freq="h")
        volume = pd.Series(np.arange(len(hours), dtype=float))
        source = pd.DataFrame({
            "hour_start": hours, "bank_id": "A", "channel": "GAB",
            "split": ["train"] * 300 + ["validation"] * 200, LABEL: volume,
            "hour": hours.hour, "volume_lag_1h": volume.shift(1), "volume_lag_168h": volume.shift(168),
        })
        result = pair_hours(source, ["hour"], ["volume_lag_1h"])
        curve = result.loc[result.issued_at.eq(hours[300])].set_index("lead_hour")
        self.assertEqual(len(curve), MAX_LEAD)
        self.assertTrue(curve.issue_volume_lag_1h.eq(299).all())
        self.assertEqual(curve.loc[24, "target_hour_start"], hours[323])
        self.assertEqual(curve.loc[24, "hour"], hours[323].hour)
        self.assertEqual(curve.loc[168, LABEL], 467)
        self.assertEqual(curve.loc[168, WEEKLY], 299)
        train = result.loc[result.split.eq("train")]
        self.assertTrue(train.target_hour_start.lt(hours[300]).all())
        self.assertEqual(result.loc[result.split.eq("validation"), "issued_at"].nunique(), 33)

    def test_a_missing_target_excludes_only_windows_that_need_it(self):
        rows = pd.DataFrame({
            "issued_at": pd.Timestamp("2026-09-01T00:00:00+01:00"), "channel": "GAB",
            "lead_hour": range(1, MAX_LEAD + 1), LABEL: 100.,
            WEEKLY: 80., "lightgbm": 90.,
        })
        rows.loc[30, LABEL] = np.nan
        leads, windows = score_validation(rows, "A")
        self.assertNotIn(31, set(leads.lead_hour))
        self.assertEqual(windows.window_hours.tolist(), [1, 24])
        day = windows.loc[windows.window_hours.eq(24)].iloc[0]
        self.assertEqual(day.model_abs_error, 240.)
        self.assertEqual(day.weekly_abs_error, 480.)


if __name__ == "__main__":
    unittest.main()
