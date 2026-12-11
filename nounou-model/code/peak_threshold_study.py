"""Compare alert-threshold rules on out-of-time walk-forward peak predictions.

Input: ``oof_<tag>.parquet`` written by train_peaks_v2.py (one row per scored
forecast, month = fold month, label bit masks per month boundary).  For every
test month M the threshold is computed only from out-of-time rows of months
before M, with labels that ended before M (rows inside label windows still open
at M are dropped).  Rules are ranked by pooled F1 over the development months
(default May-Sep 2026); later months are never read unless --months says so.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

LEADS = (1, 24, 168)
EPS = 1e-7
CAL_0062 = ("2026-06-18T07:00:00+01:00", "2026-06-27T21:00:00+01:00", ("GAB", "MOBILE"))


def month_index(label: str) -> int:
    t = pd.Timestamp(label)
    return (t.year - 2025) * 12 + t.month - 1


def month_name(index: int) -> str:
    return (pd.Timestamp("2025-01-01") + pd.DateOffset(months=int(index))).strftime("%Y-%m")


def logit(p):
    p = np.clip(p, EPS, 1 - EPS)
    return np.log(p) - np.log1p(-p)


def expit(x):
    return 1.0 / (1.0 + np.exp(-x))


# ------------------------------------------------------------------ selectors
def f1_curve(scores, y):
    """F1 at every distinct score used as threshold (alerts = score >= t)."""
    order = np.argsort(-scores, kind="stable")
    s = scores[order]
    tp = np.cumsum(y[order])
    ends = np.r_[np.flatnonzero(np.diff(s) != 0), len(s) - 1]
    f1 = 2 * tp[ends] / (y.sum() + ends + 1)
    return s[ends], f1


def sel_argmax(scores, y, **_):
    if not y.any():
        return np.nan
    t, f1 = f1_curve(scores, y)
    return float(t[np.argmax(f1)])


def grid_f1(scores, y, grid):
    """F1 for thresholds on a logit grid (alerts = logit(score) >= g)."""
    z = np.sort(logit(scores))
    zy = np.sort(logit(scores[y]))
    alerts = len(z) - np.searchsorted(z, grid, side="left")
    tp = len(zy) - np.searchsorted(zy, grid, side="left")
    denom = alerts + y.sum()
    return np.where(denom > 0, 2 * tp / np.maximum(denom, 1), 0.0)


GRID = np.linspace(-16, 16, 641)  # 0.05 logit steps


def sel_smooth(scores, y, width=1.0, **_):
    """Argmax of the F1 curve smoothed with a moving average of ``width`` logits."""
    if not y.any():
        return np.nan
    f1 = grid_f1(scores, y, GRID)
    k = max(1, int(round(width / (GRID[1] - GRID[0]))))
    kernel = np.ones(2 * k + 1) / (2 * k + 1)
    smooth = np.convolve(np.pad(f1, k, mode="edge"), kernel, mode="valid")
    return float(expit(GRID[np.argmax(smooth)]))


def sel_tolerant_low(scores, y, tol=0.01, **_):
    """Lowest threshold whose F1 is within ``tol`` of the best (favours recall)."""
    if not y.any():
        return np.nan
    t, f1 = f1_curve(scores, y)
    ok = f1 >= f1.max() - tol
    return float(t[ok].min())


def sel_plateau_mid(scores, y, tol=0.01, **_):
    """Middle (in logit) of the thresholds whose F1 is within ``tol`` of the best."""
    if not y.any():
        return np.nan
    f1 = grid_f1(scores, y, GRID)
    ok = np.flatnonzero(f1 >= f1.max() - tol)
    return float(expit(0.5 * (GRID[ok.min()] + GRID[ok.max()])))


def sel_platt(scores, y, target="half", **_):
    """Platt-calibrate logit(score) on the pool; threshold where calibrated p = 0.5
    (target='half') or = best calibrated F1 / 2 (target='f1half')."""
    if not y.any() or y.all():
        return np.nan
    from sklearn.linear_model import LogisticRegression
    x = logit(scores).reshape(-1, 1)
    lr = LogisticRegression(C=1e6).fit(x, y)
    a, b = lr.coef_[0, 0], lr.intercept_[0]
    if a <= 0:
        return np.nan
    if target == "half":
        p_star = 0.5
    else:
        cal = expit(a * x[:, 0] + b)
        _, f1 = f1_curve(cal, y)
        p_star = f1.max() / 2
    z = (logit(np.array([p_star]))[0] - b) / a
    return float(expit(z))


SELECTORS = {
    "argmax": sel_argmax,
    "smooth0.5": lambda s, y, **k: sel_smooth(s, y, width=0.5),
    "smooth1": lambda s, y, **k: sel_smooth(s, y, width=1.0),
    "smooth2": lambda s, y, **k: sel_smooth(s, y, width=2.0),
    "tol_low.01": lambda s, y, **k: sel_tolerant_low(s, y, tol=0.01),
    "tol_low.02": lambda s, y, **k: sel_tolerant_low(s, y, tol=0.02),
    "plateau_mid.01": lambda s, y, **k: sel_plateau_mid(s, y, tol=0.01),
    "plateau_mid.02": lambda s, y, **k: sel_plateau_mid(s, y, tol=0.02),
    "platt0.5": lambda s, y, **k: sel_platt(s, y, "half"),
    "platt_f1half": lambda s, y, **k: sel_platt(s, y, "f1half"),
}


# ---------------------------------------------------------------- the study
class Study:
    def __init__(self, oof: pd.DataFrame):
        self.oof = oof.reset_index(drop=True)
        self.month = self.oof["month"].to_numpy()
        self.lead = self.oof["lead_hours"].to_numpy()
        self.score = self.oof["lightgbm_score"].to_numpy()
        self.truth = self.oof["labelled_peak"].to_numpy().astype(bool)
        self.drop_bits = self.oof["drop_bits"].to_numpy()
        self.pseudo_bits = self.oof["pseudo_bits"].to_numpy()
        self.unknown_bits = self.oof["unknown_bits"].to_numpy()
        t = self.oof["timestamp_hour"]
        start, stop, chans = CAL_0062
        in_event = (t >= pd.Timestamp(start)) & (t <= pd.Timestamp(stop)) & self.oof["channel"].astype(str).isin(chans)
        self.cal0062 = in_event.to_numpy()

    def bit(self, bits, m):
        return (bits >> np.int64(m)) & 1 == 1

    def pool_labels(self, m, labels):
        y = self.truth.copy()
        drop = self.bit(self.drop_bits, m)
        if labels == "augmented":
            y |= self.bit(self.pseudo_bits, m)
            drop |= self.bit(self.unknown_bits, m)
        return y, drop

    def thresholds(self, m, rule):
        pool_k, labels, leadmode, selector, cap, floor = (
            rule["pool"], rule["labels"], rule["leads"], rule["selector"], rule["cap"], rule["floor"])
        if selector.startswith("fixed"):
            value = float(selector[5:])
            return {lead: value for lead in LEADS}
        y, drop = self.pool_labels(m, labels)
        lo = m - pool_k if pool_k > 0 else self.month.min()
        base = (self.month >= lo) & (self.month < m) & ~drop
        out = {}
        if selector == "median_monthly":
            per = {}
            for lead in (LEADS if leadmode == "per_lead" else ("shared",)):
                vals = []
                for mm in np.unique(self.month[base]):
                    sel = base & (self.month == mm) & (True if lead == "shared" else (self.lead == lead))
                    t = sel_argmax(self.score[sel], y[sel])
                    if not np.isnan(t):
                        vals.append(logit(np.array([t]))[0])
                per[lead] = float(expit(np.median(vals))) if vals else np.nan
            out = per if leadmode == "per_lead" else {lead: per["shared"] for lead in LEADS}
        elif leadmode == "per_lead":
            for lead in LEADS:
                sel = base & (self.lead == lead)
                out[lead] = SELECTORS[selector](self.score[sel], y[sel])
        else:
            t = SELECTORS[selector](self.score[base], y[base])
            out = {lead: t for lead in LEADS}
        for lead in LEADS:
            t = out[lead]
            if np.isnan(t):
                t = 0.5
            if cap is not None:
                t = min(t, cap)
            if floor is not None:
                t = max(t, floor)
            out[lead] = t
        return out

    def evaluate(self, rule, months):
        alerts = np.zeros(len(self.oof), dtype=bool)
        used = np.zeros(len(self.oof), dtype=bool)
        thr = {}
        for m in months:
            thr[month_name(m)] = self.thresholds(m, rule)
            for lead in LEADS:
                sel = (self.month == m) & (self.lead == lead)
                alerts[sel] = self.score[sel] >= thr[month_name(m)][lead]
                used |= sel
        return alerts, used, thr


def f1(y, a):
    tp = np.count_nonzero(y & a)
    d = np.count_nonzero(y) + np.count_nonzero(a)
    return 2 * tp / d if d else np.nan


def prf(y, a):
    tp = int(np.count_nonzero(y & a))
    al = int(np.count_nonzero(a))
    pos = int(np.count_nonzero(y))
    return {"f1": round(2 * tp / (al + pos), 4) if al + pos else None,
            "precision": round(tp / al, 4) if al else None,
            "recall": round(tp / pos, 4) if pos else None,
            "false_alerts": al - tp, "missed": pos - tp, "peak_hours": pos, "alerts": al}


def rule_grid():
    rules = []
    for pool in (0, 1, 2, 3, 4, 6):
        for labels in ("original", "augmented"):
            for leads in ("per_lead", "shared"):
                for selector in list(SELECTORS) + ["median_monthly"]:
                    for cap in (None, 0.99, 0.95, 0.9):
                        rules.append(dict(pool=pool, labels=labels, leads=leads, selector=selector,
                                          cap=cap, floor=None))
    for value in (0.3, 0.5, 0.7, 0.9):
        rules.append(dict(pool=0, labels="original", leads="shared", selector=f"fixed{value}", cap=None, floor=None))
    return rules


def rule_name(r):
    cap = "" if r["cap"] is None else f"|cap{r['cap']}"
    if r["selector"].startswith("fixed"):
        return r["selector"]
    pool = "all" if r["pool"] == 0 else f"pool{r['pool']}"
    return f"{pool}|{r['labels'][:4]}|{r['leads']}|{r['selector']}{cap}"


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("oof", type=Path)
    p.add_argument("--months", default="2026-05,2026-09", help="first,last evaluated month (inclusive)")
    p.add_argument("--output", type=Path)
    p.add_argument("--top", type=int, default=25)
    p.add_argument("--rule", help="JSON of one rule: print its per-month table only")
    p.add_argument("--quick", action="store_true", help="Only a short list of reference rules")
    p.add_argument("--log", type=Path, help="Append a one-line summary to this file")
    args = p.parse_args()
    first, last = (month_index(x) for x in args.months.split(","))
    months = list(range(first, last + 1))
    oof = pd.read_parquet(args.oof)
    oof = oof.loc[oof["month"] <= last]  # never read later months
    study = Study(oof)
    if args.rule:
        rule = json.loads(args.rule)
        alerts, used, thr = study.evaluate(rule, months)
        print(rule_name(rule))
        for m in months:
            for lead in LEADS:
                sel = (study.month == m) & (study.lead == lead)
                print(month_name(m), lead, f"thr={thr[month_name(m)][lead]:.4f}", prf(study.truth[sel], alerts[sel]),
                      "| label-completed CAL_0062 F1", prf(study.truth[sel] | study.cal0062[sel], alerts[sel])["f1"])
        return
    rows = []
    grid = rule_grid()
    if args.quick:
        keep = {"fixed0.3", "fixed0.5", "all|orig|shared|plateau_mid.02", "all|orig|per_lead|argmax",
                "pool4|orig|per_lead|argmax", "all|augm|shared|platt_f1half"}
        grid = [r for r in grid if rule_name(r) in keep]
    for rule in grid:
        alerts, used, thr = study.evaluate(rule, months)
        rec = {"rule": rule_name(rule), **{k: rule[k] for k in ("pool", "labels", "leads", "selector", "cap")}}
        rec["pooled_f1_all"] = f1(study.truth[used], alerts[used])
        rec["pooled_f1_all_cal62"] = f1((study.truth | study.cal0062)[used], alerts[used])
        for lead in LEADS:
            sel = used & (study.lead == lead)
            rec[f"pooled_f1_{lead}"] = f1(study.truth[sel], alerts[sel])
        monthly = []
        for m in months:
            sel = (study.month == m) & (study.lead == 24)
            rec[f"f1_24_{month_name(m)}"] = f1(study.truth[sel], alerts[sel])
            monthly.append(f1((study.truth | study.cal0062)[sel], alerts[sel]))
        rec["min_month_f1_24_cal62"] = float(np.nanmin(monthly))
        rec["thr24"] = {k: round(v[24], 4) for k, v in thr.items()}
        rows.append(rec)
    table = pd.DataFrame(rows).sort_values("pooled_f1_all", ascending=False)
    if args.output:
        table.to_csv(args.output, index=False)
    show = ["rule", "pooled_f1_all", "pooled_f1_24", "pooled_f1_all_cal62", "min_month_f1_24_cal62"] + \
        [c for c in table.columns if c.startswith("f1_24_")]
    pd.set_option("display.width", 250)
    print(table[show].head(args.top).round(3).to_string(index=False))
    if args.log:
        parts = []
        for name in ("fixed0.3", "fixed0.5", "all|orig|shared|plateau_mid.02", "pool4|orig|per_lead|argmax"):
            r = table.loc[table["rule"].eq(name)]
            if len(r):
                r = r.iloc[0]
                months_txt = " ".join(f"{c[-2:]}:{r[c]:.3f}" for c in table.columns if c.startswith("f1_24_"))
                parts.append(f"{name} all={r['pooled_f1_all']:.3f} 24h={r['pooled_f1_24']:.3f} [{months_txt}]")
        with open(args.log, "a") as fh:
            fh.write(f"- [variant {args.oof.stem}] " + " ; ".join(parts) + "\n")
    ref = table.loc[table["rule"].isin(["pool4|orig|per_lead|argmax", "all|orig|per_lead|argmax", "fixed0.5"]), show]
    print("\nReference rules:")
    print(ref.round(3).to_string(index=False))


if __name__ == "__main__":
    main()
