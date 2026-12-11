import sys
from pathlib import Path
import numpy as np, pandas as pd
REPO, PROJECT = Path(sys.argv[1]), Path(sys.argv[2])
sys.path.insert(0, str(REPO / "scripts"))
import event_effects as ee
D = REPO / "output" / "hourly-model"
f, l = ee.build(D, PROJECT)
s = ee.replay(f, l, pd.date_range("2026-09-01T00:00:00+01:00", "2026-11-01T00:00:00+01:00", freq="MS"))
s = s.rename(columns={"hour_start": "timestamp_hour", "lead": "lead_hours"})
s["timestamp_hour"] = pd.to_datetime(s.timestamp_hour).dt.tz_convert("Africa/Algiers")
o = pd.read_parquet(PROJECT / "retraining_results/volume_v2/predictions.parquet")
o["timestamp_hour"] = pd.to_datetime(o.timestamp_hour).dt.tz_convert("Africa/Algiers")
m = o.merge(s[["timestamp_hour", "lead_hours", "bank_id", "channel", "adjusted"]], on=["timestamp_hour", "lead_hours", "bank_id", "channel"])
w = lambda a, p: 100 * np.abs(p - a).sum() / a.sum()
for (split, lead), g in m.loc[m.lead_hours.isin([1, 24])].groupby(["split", "lead_hours"]):
    a = g.target_tx_count
    print(split, lead, len(g), "ours %.2f his %.2f blend50 %.2f" % (w(a, g.lightgbm_v2), w(a, g.adjusted), w(a, (g.lightgbm_v2 + g.adjusted) / 2)))
