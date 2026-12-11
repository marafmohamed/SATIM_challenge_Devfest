import unittest

import numpy as np
import pandas as pd

from prepare_hourly import HOUR, event_features, make_series_table


class HourlyFeatureTests(unittest.TestCase):
    def test_target_change_cannot_affect_same_hours_inputs(self):
        hours = pd.date_range("2025-01-01T00:00:00+01:00", periods=170, freq="h")
        hourly = pd.DataFrame({"volume": np.arange(len(hours), dtype=float), "expected": 1}, index=hours)
        hourly.loc[hours[-3], "volume"] = np.nan
        original, features = make_series_table("bank", "GAB", hourly, hours[0], {}, [])
        hourly.loc[hours[-1], "volume"] = 9999
        revised, _ = make_series_table("bank", "GAB", hourly, hours[0], {}, [])
        pd.testing.assert_frame_equal(original[features["v2_history"]], revised[features["v2_history"]])
        self.assertEqual(original.volume_lag_168h.iloc[-1], 1)
        self.assertTrue(pd.isna(original.volume_lag_1h.iloc[-2]))
        self.assertEqual(original.observed_previous_24h.iloc[-1], 23)

    def test_private_event_approval_and_mid_hour_revision(self):
        hours = pd.date_range("2025-02-01T08:00:00+01:00", periods=5, freq="h")
        event = dict(declared_event_id="D", bank_id="A", event_type="maintenance", channels_concerned="GAB",
                     start_datetime=hours[0].isoformat(), end_datetime=hours[-1].isoformat(),
                     declared_at=hours[0].isoformat(), validated_at=hours[1].isoformat(),
                     declared_impact="élevé", validation_status="approuvé", visibility="organisation_uniquement")
        history = [
            ("CREATE", hours[0], "validation_status", "", "en_attente"),
            ("APPROVE", hours[1], "validation_status", "en_attente", "approuvé"),
            ("UPDATE", hours[2] + HOUR / 2, "declared_impact", "moyen", "élevé"),
        ]
        audit = [dict(audit_id=str(i), entity_type="declared_event", entity_id="D", action=action,
                      action_timestamp=when.isoformat(), field_changed=field, old_value=old, new_value=new)
                 for i, (action, when, field, old, new) in enumerate(history)]
        tables = dict(calendar_events=pd.DataFrame(columns=["category"]), declared_events=pd.DataFrame([event]),
                      event_audit_log=pd.DataFrame(audit))
        actual, _ = event_features(tables, hours, ["A", "B"])
        self.assertNotIn(("B", "GAB"), actual)
        self.assertEqual(actual[("A", "GAB")]["declared_maintenance"].tolist(), [0, 1, 1, 1, 0])
        self.assertEqual(actual[("A", "GAB")]["declared_high_impact"].tolist(), [0, 0, 0, 1, 0])


if __name__ == "__main__":
    unittest.main()
