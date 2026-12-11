import sys, json
import numpy as np, pandas as pd
r = pd.read_parquet(sys.argv[1])
def wape(a, f): return 100 * np.abs(f - a).sum() / a.sum()
def bias(a, f): return 100 * (f - a).sum() / a.sum()
def f1(y, p):
    tp = (y & p).sum(); fp = (~y & p).sum(); fn = (y & ~p).sum()
    return dict(f1=2*tp/(2*tp+fp+fn), precision=tp/(tp+fp) if tp+fp else np.nan, recall=tp/(tp+fn), false_alerts=int(fp), missed=int(fn), tp=int(tp))
out = {}
for lead, g in r.groupby("lead_hours"):
    a = g.target_tx_count
    pk = g.labelled_peak.astype(bool)
    out[lead] = dict(
        n=len(g), peak_hours=int(pk.sum()),
        wape_ours=wape(a, g.lightgbm_v2), wape_his=wape(a, g.his_forecast),
        wape_his_ar_plain=wape(a, g.ar_plain), wape_his_ar_events=wape(a, g.ar_events), wape_his_weekly=wape(a, g.weekly_lgbm),
        wape_copy_last_week=wape(a, g.seasonal_naive),
        bias_ours=bias(a, g.lightgbm_v2), bias_his=bias(a, g.his_forecast),
        wape_peak_hours_ours=wape(a[pk], g.lightgbm_v2[pk]), wape_peak_hours_his=wape(a[pk], g.his_forecast[pk]),
        mae_ours=np.abs(g.lightgbm_v2 - a).mean(), mae_his=np.abs(g.his_forecast - a).mean(),
        peak_ours=f1(pk, g.lightgbm_peak.astype(bool)), peak_his=f1(pk, g.his_peak),
        peak_his_rule_perfect_forecast=f1(pk, g.his_rule_on_actual),
        peak_his_rule_on_our_forecast=f1(pk, g.lightgbm_v2 > g.his_threshold),
        cover80_ours=100*((a >= g.lower_80) & (a <= g.upper_80)).mean(),
        win_hours_ours=100*(np.abs(g.lightgbm_v2-a) < np.abs(g.his_forecast-a)).mean(),
    )
bank = r.loc[r.lead_hours.eq(24)].groupby("bank_id").apply(lambda g: pd.Series(dict(ours=wape(g.target_tx_count, g.lightgbm_v2), his=wape(g.target_tx_count, g.his_forecast))), include_groups=False)
chan = r.loc[r.lead_hours.eq(24)].groupby("channel").apply(lambda g: pd.Series(dict(ours=wape(g.target_tx_count, g.lightgbm_v2), his=wape(g.target_tx_count, g.his_forecast))), include_groups=False)
ev = r.loc[r.lead_hours.eq(24) & r.event_rule.astype(bool)]
print(json.dumps(out, indent=1, default=float))
print("24h WAPE by bank\n", bank.round(2)); print("24h WAPE by channel\n", chan.round(2))
print("24h rows with an active event:", len(ev), "WAPE ours %.2f his %.2f" % (wape(ev.target_tx_count, ev.lightgbm_v2), wape(ev.target_tx_count, ev.his_forecast)))
