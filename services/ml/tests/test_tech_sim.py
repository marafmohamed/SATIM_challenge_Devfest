"""Tests for the technical load layer (tech_sim.py).

Run from services/ml:  python -m unittest discover -s tests -v
Optional, for the data checks: STUDENT_PACK_DIR=<pack> and GEOTECH_DEMO_DIR=<handoff demo_data>.
"""
from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import tech_sim as t  # noqa: E402

PACK = Path(os.environ["STUDENT_PACK_DIR"]) if os.environ.get("STUDENT_PACK_DIR") else None
DEMO = Path(os.environ["GEOTECH_DEMO_DIR"]) if os.environ.get("GEOTECH_DEMO_DIR") else None
TZ = t.TIME_ZONE


def ts(value: str) -> pd.Timestamp:
    return pd.Timestamp(value).tz_convert(TZ) if pd.Timestamp(value).tzinfo else pd.Timestamp(value, tz=TZ)


def points(bank: str, hours: list[str], channel_volumes: dict[str, float], spread: float = 0.1,
           peak_score: float | None = None) -> pd.DataFrame:
    rows = []
    for h in hours:
        for channel, volume in channel_volumes.items():
            rows.append({"bank_id": bank, "hour": ts(h), "channel": channel, "forecast": volume,
                         "lower": volume * (1 - spread), "upper": volume * (1 + spread), "peak_score": peak_score})
    return pd.DataFrame(rows)


class CalibrationTable(unittest.TestCase):
    """Guide 05 section 5: must hold within +-10 % (noise-free formulas)."""

    TABLE = [  # load, p95 GAB ms, p95 ECOMMERCE ms, CPU %, technical error rate
        (0.25, 200, 390, 29, 0.002),
        (0.50, 245, 475, 50, 0.002),
        (0.85, 540, 1000, 80, 0.023),
        (0.93, 1000, 2000, 87, 0.040),
    ]

    def test_table_within_ten_percent(self):
        cal = t.load_calibration()
        for load, gab, ecom, cpu, err in self.TABLE:
            f = float(t.latency_factor(load))
            with self.subTest(load=load):
                self.assertAlmostEqual(t.L0_MS["GAB"] * f / gab, 1, delta=0.10)
                self.assertAlmostEqual(t.L0_MS["ECOMMERCE"] * f / ecom, 1, delta=0.10)
                self.assertAlmostEqual(float(t.cpu_pct(load)) / cpu, 1, delta=0.10)
                self.assertAlmostEqual(float(t.tech_error_rate(load, cal)) / err, 1, delta=0.10)

    def test_overload_what_if_row(self):
        f = float(t.latency_factor(1.2))
        self.assertGreater(t.L0_MS["GAB"] * f, 3000)
        self.assertGreater(t.L0_MS["ECOMMERCE"] * f, 6000)
        self.assertEqual(float(t.cpu_pct(1.2)), 100.0)
        self.assertGreater(float(t.tech_error_rate(1.2)), 0.15)


class Shape(unittest.TestCase):
    loads = np.linspace(0, 1.6, 400)

    def test_monotonic_in_load(self):
        for name, values in {
            "latency": t.latency_factor(self.loads),
            "errors": t.tech_error_rate(self.loads),
            "cpu": t.cpu_pct(self.loads),
            "memory": t.memory_pct(self.loads),
        }.items():
            with self.subTest(metric=name):
                self.assertTrue(np.all(np.diff(values) >= -1e-12))

    def test_bounds(self):
        self.assertTrue(np.all(t.latency_factor(self.loads) >= 1))
        errors = t.tech_error_rate(self.loads)
        self.assertTrue(np.all((errors >= 0) & (errors <= 1)))
        self.assertTrue(np.all((t.cpu_pct(self.loads, 5) >= 0) & (t.cpu_pct(self.loads, 5) <= 100)))

    def test_metrics_non_negative_and_flagged(self):
        frame = t.load_outlook(points("BNK_01", ["2026-11-20T10:00:00", "2026-11-20T11:00:00"],
                                      {"GAB": 9000, "ECOMMERCE": 4000}), {"BNK_01": 18200})
        m = t.simulate_metrics(frame, seed=3)
        numeric = m.select_dtypes("number")
        self.assertTrue((numeric >= 0).all().all())
        self.assertTrue(m["is_simulated"].all())
        self.assertTrue((m["simulator_version"] == t.SIMULATOR_VERSION).all())
        for col in ("tech_error_rate", "business_decline_rate", "total_decline_rate"):
            self.assertTrue(m[col].between(0, 1).all())


class Determinism(unittest.TestCase):
    def test_same_seed_same_output(self):
        frame = t.load_outlook(points("BNK_03", [f"2026-11-2{d}T10:00:00" for d in range(5)],
                                      {"GAB": 30000, "MOBILE": 5000}), {"BNK_03": 44500})
        a, b = t.simulate_metrics(frame, seed=11), t.simulate_metrics(frame, seed=11)
        pd.testing.assert_frame_equal(a, b)
        c = t.simulate_metrics(frame, seed=12)
        self.assertFalse(np.allclose(a["p95_ms"], c["p95_ms"]))

    def test_noise_does_not_depend_on_batch(self):
        frame = t.load_outlook(points("BNK_01", ["2026-11-20T10:00:00", "2026-11-20T11:00:00"], {"GAB": 9000}),
                               {"BNK_01": 18200})
        whole = t.simulate_metrics(frame, seed=5)
        single = t.simulate_metrics(frame.iloc[[1]].reset_index(drop=True), seed=5)
        self.assertEqual(whole["p95_ms"].iloc[1], single["p95_ms"].iloc[0])


class OverloadProbability(unittest.TestCase):
    def test_half_at_threshold(self):
        self.assertAlmostEqual(float(t.p_over(850, 700, 1000, 1000)), 0.5, places=9)

    def test_falls_as_capacity_rises(self):
        caps = np.array([800, 1000, 1250, 1500])
        p = t.p_over(900, 750, 1050, caps)
        self.assertTrue(np.all(np.diff(p) < 0))
        self.assertTrue(np.all((p >= 0) & (p <= 1)))

    def test_risk_levels(self):
        levels = t.risk_level(np.array([0.05, 0.12, 0.12, 0.35]), np.array([True, False, True, False]))
        self.assertEqual(list(levels), ["low", "medium", "high", "high"])

    def test_outlook_sums_channels_and_uses_peak_on_main_channel(self):
        pts = points("BNK_01", ["2026-11-20T10:00:00"], {"GAB": 10000, "ECOMMERCE": 3000}, peak_score=0.9)
        out = t.load_outlook(pts, {"BNK_01": 18200})
        self.assertAlmostEqual(out["forecast"].iloc[0], 13000)
        self.assertAlmostEqual(out["load"].iloc[0], 13000 / 18200)
        self.assertEqual(out["main_channel"].iloc[0], "GAB")
        self.assertTrue(bool(out["peak_active"].iloc[0]))


class Windows(unittest.TestCase):
    def test_availability_overlap_and_lowest_factor(self):
        windows = [
            t.Window("BNK_01", ts("2026-11-20T09:30:00"), ts("2026-11-20T11:00:00"), "maintenance", "test"),
            t.Window(None, ts("2026-11-20T10:00:00"), ts("2026-11-20T10:30:00"), "incident", "test"),
        ]
        hours = [ts("2026-11-20T08:00:00"), ts("2026-11-20T09:00:00"), ts("2026-11-20T10:00:00"), ts("2026-11-20T10:00:00")]
        av = t.availability(["BNK_01", "BNK_01", "BNK_01", "BNK_02"], hours, windows)
        self.assertEqual(list(av), [1.0, 0.5, 0.4, 0.4])


class WhatIf(unittest.TestCase):
    capacity = {"BNK_01": 18200}
    hours = [f"2026-11-20T{h:02d}:00:00" for h in range(9, 13)]

    def test_scale_out_lowers_risk(self):
        pts = points("BNK_01", self.hours, {"GAB": 11000, "ECOMMERCE": 4500})
        r = t.what_if(pts, self.capacity, [], "BNK_01", ts(self.hours[0]), ts("2026-11-20T13:00:00"), capacity_multiplier=1.25)
        self.assertLess(r["summary"]["maxPOverAfter"], r["summary"]["maxPOverBefore"])
        self.assertAlmostEqual(r["summary"]["maxLoadAfter"], round(r["summary"]["maxLoadBefore"] / 1.25, 3), places=2)
        self.assertTrue(r["isSimulated"])

    def test_moving_maintenance_to_night_removes_high_risk(self):
        pts = points("BNK_01", self.hours, {"GAB": 9500, "ECOMMERCE": 4200})
        maint = [t.Window("BNK_01", ts("2026-11-20T10:00:00"), ts("2026-11-20T12:00:00"), "maintenance", "test")]
        r = t.what_if(pts, self.capacity, maint, "BNK_01", ts(self.hours[0]), ts("2026-11-20T13:00:00"),
                      move_maintenance=(ts("2026-11-20T10:00:00"), ts("2026-11-21T02:00:00")))
        self.assertGreater(r["summary"]["highHoursBefore"], 0)
        self.assertEqual(r["summary"]["highHoursAfter"], 0)
        self.assertTrue(r["changedHours"])

    def test_traffic_shift_only_touches_digital_channels(self):
        pts = points("BNK_01", self.hours, {"GAB": 8000})
        r = t.what_if(pts, self.capacity, [], "BNK_01", ts(self.hours[0]), ts("2026-11-20T13:00:00"), traffic_shift_pct=30)
        self.assertEqual(r["summary"]["maxLoadBefore"], r["summary"]["maxLoadAfter"])


class FittedCurveOnRealData(unittest.TestCase):
    """The fitted excess-decline curve stays within +-1 pt of the real band means (from the
    calibration file written by tools/fit_decline_curve.py on the real pack)."""

    def test_bands_within_one_point(self):
        cal = t.load_calibration()
        bands = [b for b in cal.get("bands", []) if b["mean_load"] >= 0.8]
        self.assertTrue(bands, "calibration file has no band table: run tools/fit_decline_curve.py")
        for band in bands:
            with self.subTest(band=band["band"]):
                self.assertLessEqual(abs(band["fitted_excess"] - band["observed_excess"]), 0.01)


@unittest.skipUnless(PACK, "set STUDENT_PACK_DIR to run the real-history checks")
class RealHistory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.history = t.generate_history(PACK, seed=7)

    def test_row_count_and_no_gaps(self):
        self.assertEqual(len(self.history), 80072)
        self.assertEqual(int(self.history.isna().sum().sum()), 0)

    def test_busiest_real_hour(self):
        h = self.history
        row = h[(h["bank_id"] == "BNK_03") & (h["hour"] == ts("2026-08-26T10:00:00"))].iloc[0]
        self.assertAlmostEqual(row["load_nominal"], 0.938, places=2)
        self.assertAlmostEqual(row["p95_ms_GAB"], 1000, delta=350)
        self.assertAlmostEqual(row["total_decline_rate"], 0.09, delta=0.01)

    def test_quiet_banks_stay_quiet(self):
        h = self.history
        for bank in ("BNK_02", "BNK_05"):
            self.assertLess(h.loc[h["bank_id"] == bank, "load_nominal"].max(), 0.55)

    def test_history_is_deterministic(self):
        again = t.generate_history(PACK, seed=7)
        pd.testing.assert_frame_equal(self.history, again)


@unittest.skipUnless(DEMO, "set GEOTECH_DEMO_DIR to run the October backtest")
class OctoberBacktest(unittest.TestCase):
    """Real out-of-sample forecasts (eval model trained through Aug 2026), +24h, October 2026."""

    def test_not_alarmist(self):
        p = pd.read_parquet(DEMO / "volume_predictions_sep_oct.parquet")
        p = p[(p["split"] == "test") & (p["lead_hours"] == 24)]
        pts = pd.DataFrame({"bank_id": p["bank_id"], "hour": pd.to_datetime(p["timestamp_hour"], utc=True),
                            "channel": p["channel"], "forecast": p["lightgbm_v2"], "lower": p["lower_80"],
                            "upper": p["upper_80"]})
        capacity = {"BNK_01": 18200, "BNK_02": 24500, "BNK_03": 44500, "BNK_04": 13200, "BNK_05": 13500}
        out = t.load_outlook(pts, capacity)
        self.assertEqual(int((out["p_over"] > 0.30).sum()), 0)
        top = out.sort_values("p_over", ascending=False).head(5)
        self.assertTrue((top["bank_id"] == "BNK_01").all())
        self.assertTrue(top["p_over"].between(0.10, 0.20).all())


if __name__ == "__main__":
    unittest.main()
