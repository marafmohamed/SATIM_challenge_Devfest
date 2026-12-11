import unittest

import numpy as np
import pandas as pd

from ar_event_features import event_notice, narrow_salary_notice
from prepare_hourly import HOUR


class EventNoticeTests(unittest.TestCase):
    def test_narrow_adjustment_only_changes_eligible_early_buckets(self):
        forecast = np.array([1., 1., 1., 1., 1.])
        phase = ["none", "before", "onset", "first_six", "later"]
        adjusted = narrow_salary_notice(forecast, phase, np.log(2))
        np.testing.assert_allclose(adjusted, [1, 1, 1, 3, 1])
        np.testing.assert_array_equal(forecast, np.ones(5))

    def test_private_notice_uses_approval_and_schedule_known_at_issue(self):
        hours = pd.date_range("2026-01-01T00:00:00+01:00", periods=12, freq="h")
        initial_start = (hours[8] + HOUR / 2).isoformat()
        revised_start = (hours[9] + HOUR / 2).isoformat()
        approval = hours[3] + HOUR / 2
        record = dict(declared_event_id="D1", bank_id="A", visibility="organisation_uniquement",
                      event_type="maintenance ou incident planifié", channels_concerned="GAB",
                      declared_at=hours[1].isoformat(), validated_at=approval.isoformat(),
                      validation_status="approuvé", start_datetime=revised_start,
                      end_datetime=hours[10].isoformat())
        changes = [
            ("CREATE", hours[1], "validation_status", "", "en_attente"),
            ("APPROVE", approval, "validation_status", "en_attente", "approuvé"),
            ("UPDATE", hours[6] + HOUR / 2, "start_datetime", initial_start, revised_start),
        ]
        log = [dict(audit_id=f"A{i}", entity_type="declared_event", entity_id="D1", action=action,
                    action_timestamp=when.isoformat(), field_changed=field, old_value=old, new_value=new)
               for i, (action, when, field, old, new) in enumerate(changes)]
        tables = dict(calendar_events=pd.DataFrame(), declared_events=pd.DataFrame([record]),
                      event_audit_log=pd.DataFrame(log))

        notice, _ = event_notice(tables, hours, ["A", "B"])

        self.assertEqual(notice["A", "GAB"][:, 1].tolist(), [0, 0, 0, 0, 1, 1, 1, 1, 1, 4, 0, 0])
        self.assertFalse(notice["A", "MOBILE"].any())
        self.assertFalse(notice["B", "GAB"].any())


if __name__ == "__main__":
    unittest.main()
