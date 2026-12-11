import unittest

import numpy as np
import pandas as pd

from evaluate_relative_peaks import score, typical_volume


class RelativePeakTests(unittest.TestCase):
    def test_typical_volume_excludes_counts_unavailable_at_issuance(self):
        counts = np.full(1801, np.nan)
        counts[[1500, 1332, 1164, 996]] = [1000, 10, 20, 30]
        target = np.array([1668])
        np.testing.assert_array_equal(typical_volume(counts, np.array([1500]), target), [20.])
        np.testing.assert_array_equal(typical_volume(counts, np.array([1501]), target), [25.])
        counts[996] = np.nan
        self.assertTrue(np.isnan(typical_volume(counts, np.array([1500]), target)[0]))

    def test_relative_rule_includes_exact_cutoff_and_excludes_zero_baselines(self):
        frame = pd.DataFrame(dict(actual=[125, 100, 20], typical=[100, 100, 0], p95=[125, 125, 125],
                                  mean_peak_threshold=[130, 130, 130],
                                  log_ar=[125, 125, 20], weekly_lightgbm=[125, 125, 20],
                                  same_hour_last_week=[100, 100, 0]))
        chosen = next(row for row in score(frame, "ALL", 1)
                      if row["rule"] == "relative_25pct" and row["model"] == "log_ar")
        self.assertEqual((chosen["scored_hours"], chosen["TP"], chosen["FP"], chosen["FN"]), (2, 1, 1, 0))

    def test_mean_rule_requires_strict_exceedance_for_counts_and_forecasts(self):
        frame = pd.DataFrame(dict(actual=[130, 131, 131, 129], typical=100, p95=150,
                                  mean_peak_threshold=130, log_ar=[131, 131, 130, 130],
                                  weekly_lightgbm=100, same_hour_last_week=100))
        chosen = next(row for row in score(frame, "ALL", 1)
                      if row["rule"] == "historical_mean_30pct" and row["model"] == "log_ar")
        self.assertEqual(tuple(chosen[k] for k in ("TP", "FP", "FN", "TN")), (1, 1, 1, 1))


if __name__ == "__main__":
    unittest.main()
