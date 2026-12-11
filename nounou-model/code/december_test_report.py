"""Build december_test/december_test_report.html from december_test.py outputs."""

import json
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "december_test"
TZ = "Africa/Algiers"

p = pd.read_parquet(OUT / "december_predictions.parquet")
r = json.loads((OUT / "results.json").read_text())


def series(frame, cols):
    frame = frame.sort_values("timestamp_hour")
    out = {"t": [t.strftime("%a %d %b %H:00") for t in frame["timestamp_hour"]]}
    for c in cols:
        values = frame[c]
        out[c] = [bool(v) for v in values] if values.dtype == bool else [round(float(v)) for v in values]
    return out


atm = p[(p.split == "december") & (p.lead_hours == 24) & (p.bank_id == "BNK_03") & (p.channel == "GAB")]
chart1 = series(atm, ["actual", "forecast", "low_80", "high_80", "peak_alert", "real_peak"])

window = lambda f: f[(f.bank_id == "BNK_02") & (f.channel == "ECOMMERCE")
                     & (f.timestamp_hour >= pd.Timestamp("2026-12-09 00:00", tz=TZ))
                     & (f.timestamp_hour <= pd.Timestamp("2026-12-13 23:00", tz=TZ))].sort_values("timestamp_hour")
keys = ["timestamp_hour", "actual", "real_peak"]
before = window(p[p.split == "week_before_declaration"])
after = window(p[p.split == "week_after_approval"])
both = before[keys + ["forecast", "peak_alert"]].rename(columns={"forecast": "before", "peak_alert": "before_alert"}).merge(
    after[["timestamp_hour", "forecast", "peak_alert"]].rename(columns={"forecast": "after", "peak_alert": "after_alert"}),
    on="timestamp_hour", how="inner", validate="one_to_one")
chart2 = series(both, ["actual", "before", "after", "real_peak", "before_alert", "after_alert"])

data = {"chart1": chart1, "chart2": chart2, "results": r}
html = (ROOT / "december_test_report_template.html").read_text().replace("__DATA__", json.dumps(data, ensure_ascii=False))
(OUT / "december_test_report.html").write_text(html)
print(OUT / "december_test_report.html")
