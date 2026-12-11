import unittest

import pandas as pd

from compare_direct_totals import LABEL, TOTAL, fit_inputs, make_total_table, window_lags
from prepare_hourly import HOUR


class DirectTotalsTests(unittest.TestCase):
    def test_lag_windows_end_by_issue_and_training_totals_end_by_cutoff(self):
        hours = pd.date_range("2026-01-01T00:00:00+01:00", periods=480, freq="h")
        series = pd.DataFrame({"hour_start": hours, "channel": "GAB", LABEL: 1.})
        cutoff = hours[240]
        for width in (24, 168):
            with self.subTest(width=width):
                baseline = make_total_table(series, width)
                changed = series.copy()
                changed.loc[changed.hour_start.ge(cutoff), LABEL] = 9.
                after = make_total_table(changed, width)

                self.assertEqual(baseline.loc[cutoff, TOTAL], width)
                self.assertEqual(after.loc[cutoff, TOTAL], 9 * width)
                columns = [f"total_lag_{lag}h" for lag in window_lags(width)]
                pd.testing.assert_series_equal(baseline.loc[cutoff, columns], after.loc[cutoff, columns])
                pd.testing.assert_frame_equal(fit_inputs(baseline, cutoff), fit_inputs(after, cutoff))
                self.assertEqual(fit_inputs(baseline, cutoff).index.max(), cutoff - width * HOUR)
                self.assertEqual(baseline.loc[cutoff, columns[0]], width)

    def test_missing_hour_makes_the_entire_target_unknown(self):
        hours = pd.date_range("2026-01-01T00:00:00+01:00", periods=48, freq="h")
        series = pd.DataFrame({"hour_start": hours, "channel": "GAB", LABEL: 10.})
        series.loc[23, LABEL] = float("nan")
        table = make_total_table(series, 24)
        self.assertTrue(pd.isna(table.loc[hours[0], TOTAL]))
        self.assertEqual(table.loc[hours[24], TOTAL], 240.)
        self.assertTrue(pd.isna(table.loc[hours[24], "total_lag_24h"]))


if __name__ == "__main__":
    unittest.main()
