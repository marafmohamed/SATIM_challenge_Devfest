import unittest

import numpy as np
import pandas as pd

from compare_holiday_filter import (alerts, day_bootstrap, holiday_versions, hybrid, known_at_cutoff,
                                    known_at_issuance)
from prepare_hourly import HOUR
from selected_forecasters import fit_log_ar


START = pd.Timestamp("2026-01-01T00:00:00+01:00")


def calendar(events):
    """Build calendar and audit tables; each event is created as estimé at `created`."""
    records, log = [], []
    for i, event in enumerate(events):
        status = event.get("status", "confirmé")
        records.append(dict(event_id=f"E{i}", title=f"Event {i}", category=event["category"],
                            start_datetime=event["start"].isoformat(), end_datetime=event["end"].isoformat(),
                            scope="national", channels_concerned=event["channels"],
                            expected_impact=event["impact"], validation_status=status))
        created = event.get("created", START - pd.Timedelta(days=30))
        first = "proposé" if status == "proposé" else "estimé"
        log.append(dict(audit_id=f"A{i}a", entity_type="calendar_event", entity_id=f"E{i}", action="CREATE",
                        action_timestamp=created.isoformat(), field_changed="validation_status",
                        old_value="", new_value=first))
        if status != first:
            log.append(dict(audit_id=f"A{i}b", entity_type="calendar_event", entity_id=f"E{i}", action="UPDATE",
                            action_timestamp=(created + HOUR).isoformat(), field_changed="validation_status",
                            old_value=first, new_value=status))
    return dict(calendar_events=pd.DataFrame(records), declared_events=pd.DataFrame(),
                event_audit_log=pd.DataFrame(log))


class HolidayRuleTests(unittest.TestCase):
    def test_only_high_impact_ramadan_and_religious_events_on_their_channels(self):
        hours = pd.date_range(START, periods=10, freq="h")
        half = HOUR / 2
        tables = calendar([
            dict(category="Ramadan", impact="élevé", channels="GAB, MOBILE",
                 start=hours[2] + half, end=hours[4] + half),
            dict(category="fête religieuse", impact="moyen", channels="GAB", start=hours[6], end=hours[8]),
            dict(category="salaires/pensions/prestations", impact="élevé", channels="GAB",
                 start=hours[7], end=hours[9]),
            dict(category="Ramadan", impact="élevé", channels="GAB", start=hours[8], end=hours[9],
                 status="proposé"),
        ])
        versions = list(holiday_versions(tables))

        gab = known_at_issuance(versions, hours, "GAB")

        self.assertEqual(gab.astype(int).tolist(), [0, 0, 1, 1, 1, 0, 0, 0, 0, 0])
        self.assertTrue(np.array_equal(known_at_issuance(versions, hours, "MOBILE"), gab))
        self.assertFalse(known_at_issuance(versions, hours, "ECOMMERCE").any())

    def test_window_counts_only_once_known(self):
        hours = pd.date_range(START, periods=10, freq="h")
        tables = calendar([dict(category="fête religieuse", impact="élevé", channels="GAB",
                                start=hours[1], end=hours[6], created=hours[3] + HOUR / 2)])
        versions = list(holiday_versions(tables))

        self.assertEqual(known_at_issuance(versions, hours, "GAB").astype(int).tolist(),
                         [0, 0, 0, 0, 1, 1, 0, 0, 0, 0])
        self.assertFalse(known_at_cutoff(versions, hours, "GAB", hours[2]).any())
        self.assertEqual(known_at_cutoff(versions, hours, "GAB", hours[8]).astype(int).tolist(),
                         [0, 1, 1, 1, 1, 1, 0, 0, 0, 0])


class FilteredFitTests(unittest.TestCase):
    def test_holiday_hours_leave_profile_and_targets_but_stay_as_lags(self):
        hours = pd.date_range(START, periods=24 * 7 * 5, freq="h")
        counts = np.full(len(hours), 100.)
        holiday = np.zeros(len(hours), dtype=bool)
        holiday[24 * 15:24 * 15 + 30] = True
        counts[holiday] = 10_000.
        cutoff = hours[-1] + HOUR

        plain = fit_log_ar(hours, counts, cutoff)
        filtered = fit_log_ar(hours, counts, cutoff, holidays=holiday)

        np.testing.assert_allclose(filtered["profile"], np.log1p(100.))
        np.testing.assert_allclose(filtered["coefficients"], 0., atol=1e-10)
        self.assertGreater(max(plain["profile"]), np.log1p(100.) + .1)

    def test_hybrid_switches_to_plain_inside_windows_only(self):
        np.testing.assert_array_equal(hybrid([1., 2., 3.], [10., 20., 30.], [False, True, False]), [10., 2., 30.])


class ScoringTests(unittest.TestCase):
    def test_alerts_use_fixed_observed_p95(self):
        frame = pd.DataFrame(dict(observed=[10., 1., 1., 10.], hybrid=[9., 9., 1., 1.],
                                  p95=5., p90=3.))
        result = alerts(frame, "hybrid", "p95")
        self.assertEqual((result["true_alerts"], result["false_alerts"], result["missed_peaks"]), (1, 1, 1))
        self.assertEqual(result["false_alerts_per_100_normal"], 50.)

    def test_day_bootstrap_brackets_a_constant_gap(self):
        hours = pd.date_range(START, periods=96, freq="h")
        frame = pd.DataFrame(dict(hour_start=hours, observed=10., plain=12., hybrid=11.))
        self.assertEqual(day_bootstrap(frame, draws=50), (-1., -1.))


if __name__ == "__main__":
    unittest.main()
