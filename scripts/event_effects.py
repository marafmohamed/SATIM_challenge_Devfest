"""Estimate, evaluate and export event effects on top of the log AR forecast.

An effect is the typical forecast miss of the baseline during past events of
one kind, on one channel, in one phase of the event, at one horizon:

    log effect = median over past events of
                 median over that event's hours of log1p(observed) - log1p(baseline)

Rules (fixed before the May-October 2026 scores were computed):

* Events are eligible calendar or declared versions (eligible_event_versions):
  national calendar events confirmé or estimé; declared events approuvé, or
  en_attente when published immediately; rejected versions never count.
* An event affects a target hour only if its version was known when the
  forecast for that hour was issued (issue = target - (lead - 1) hours).
* Phases: `before` (6 hours before start), `onset` (first hour), `first_six`
  (hours 2-6) and `later`. Windows are half-open [floor(start), ceil(end)).
* A bank entry uses that bank's own events, private ones included, and needs
  at least 3 events. A pooled entry uses non-private events only, and needs at
  least 3 events from at least 3 banks. Any entry also needs at least three
  quarters of its events to have moved in the same direction as the estimate.
  A bank entry wins over a pooled one;
  with neither, the effect is not estimated and the forecast is unchanged.
* When several estimated events overlap an hour, only the largest absolute
  effect applies, so co-occurring events are not counted twice.
* Each evaluated month uses effects estimated from earlier months only.
"""

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from ar_event_features import read_event_tables
from prepare_hourly import HOUR, OUTPUT, ROOT, eligible_event_versions
from selected_forecasters import LABEL, fit_log_ar, predict_log_ar


LEADS = (1, 24, 168)
PHASES = ("before", "onset", "first_six", "later")
LEAD_IN = 6 * HOUR
MIN_EVENTS = 3
MIN_POOLED_BANKS = 3
MIN_SIGN_AGREEMENT = .75
FIRST_ISSUE_MONTH = pd.Timestamp("2025-02-01T00:00:00+01:00")
HISTORY_END = pd.Timestamp("2026-11-01T00:00:00+01:00")
PERIODS = {
    "dev": pd.date_range("2025-08-01T00:00:00+01:00", "2026-05-01T00:00:00+01:00", freq="MS"),
    "confirm": pd.date_range("2026-05-01T00:00:00+01:00", "2026-11-01T00:00:00+01:00", freq="MS"),
}
KEY = ["source", "kind", "channel", "phase", "lead"]


def event_versions(tables, banks):
    """Eligible versions of every calendar and declared event, with their known-from times."""
    audit = tables["event_audit_log"]
    rows = []
    for source, table, id_field, kind_field in [("calendar", "calendar_events", "event_id", "category"),
                                                ("declared", "declared_events", "declared_event_id", "event_type")]:
        for record in tables[table].to_dict("records"):
            log = audit.loc[audit.entity_type.eq(source + "_event") & audit.entity_id.eq(record[id_field])]
            for known_from, known_until, state, owners in eligible_event_versions(source, record, log, banks):
                start = pd.Timestamp(state["start_datetime"]).floor("h")
                end = pd.Timestamp(state["end_datetime"]).ceil("h")
                if end <= start:
                    continue
                rows.append(dict(source=source, kind=state[kind_field], event_id=record[id_field],
                                 owners=tuple(owners), start=start, end=end,
                                 channels=frozenset(c.strip() for c in state["channels_concerned"].split(",")),
                                 known_from=known_from, known_until=known_until,
                                 private=source == "declared" and state["visibility"] == "organisation_uniquement"))
    return rows


def phase_of(targets, start):
    codes = np.select([targets < start, targets == start, targets < start + LEAD_IN], [0, 1, 2], default=3)
    return np.asarray(PHASES)[codes]


def event_links(versions, hours, bank, channel, lead):
    """One row per (target index, event) known at the issue time of `lead`."""
    blocks = []
    for v in versions:
        if bank not in v["owners"] or channel not in v["channels"]:
            continue
        first, last = hours.searchsorted([v["start"] - LEAD_IN, v["end"]])
        if first >= last:
            continue
        targets = hours[first:last]
        issued = targets - (lead - 1) * HOUR
        known = issued >= v["known_from"]
        if v["known_until"] is not None:
            known &= issued < v["known_until"]
        if not known.any():
            continue
        blocks.append(pd.DataFrame(dict(index=np.arange(first, last)[known], lead=lead, source=v["source"],
                                        kind=v["kind"], event_id=v["event_id"], private=v["private"],
                                        phase=phase_of(targets[known], v["start"]))))
    columns = ["index", "lead", "source", "kind", "event_id", "private", "phase"]
    return pd.concat(blocks, ignore_index=True) if blocks else pd.DataFrame(columns=columns)


def ar_lead_forecasts(hours, counts, leads=LEADS):
    """Out-of-sample log AR forecasts per target and lead, refitted at each issue month."""
    pad = pd.date_range(hours[-1] + HOUR, periods=max(leads), freq="h")
    grid, padded = hours.append(pad), np.concatenate([counts, np.full(len(pad), np.nan)])
    months = pd.date_range(FIRST_ISSUE_MONTH, HISTORY_END, freq="MS")
    blocks = []
    for start, end in zip(months[:-1], months[1:]):
        if start - hours[0] < pd.Timedelta(days=28):
            continue
        issues = np.arange(max(hours.searchsorted(start), 168), hours.searchsorted(end))
        if not len(issues):
            continue
        curve = predict_log_ar(fit_log_ar(hours, counts, start), grid, padded, issues, max(leads))
        for lead in leads:
            targets = issues + lead - 1
            keep = targets < len(hours)
            blocks.append(pd.DataFrame(dict(index=targets[keep], lead=lead, baseline=curve[keep, lead - 1])))
    frame = pd.concat(blocks, ignore_index=True)
    frame["observed"] = counts[frame["index"]]
    frame["hour_start"] = hours.take(frame["index"])
    return frame.loc[frame.observed.notna()]


def estimate(links):
    """Effect entries from linked rows that carry an out-of-sample log error."""
    units = links.groupby(["bank_id", *KEY, "event_id", "private"], as_index=False).agg(
        unit_effect=("log_error", "median"), hours=("log_error", "size"))

    def summarize(groups, scope):
        out = groups.agg(log_effect=("unit_effect", "median"), low=("unit_effect", lambda v: v.quantile(.1)),
                         high=("unit_effect", lambda v: v.quantile(.9)), events=("event_id", "nunique"),
                         banks=("bank_id", "nunique"), hours=("hours", "sum"))
        out["agreement"] = groups.unit_effect.apply(lambda v: (np.sign(v) == np.sign(v.median())).mean())
        out = out.loc[out.agreement >= MIN_SIGN_AGREEMENT]
        return out.reset_index().assign(scope=scope)

    bank = summarize(units.groupby(["bank_id", *KEY]), "bank")
    bank = bank.loc[bank.events >= MIN_EVENTS]
    pooled = summarize(units.loc[~units.private].groupby(KEY), "pooled")
    pooled = pooled.loc[(pooled.events >= MIN_EVENTS) & (pooled.banks >= MIN_POOLED_BANKS)].assign(bank_id=None)
    return pd.concat([bank, pooled], ignore_index=True)


def apply(links, entries):
    """Log effect per linked row: bank entry first, then pooled; largest absolute effect per hour.

    Each returned hour names the event that set its effect and the scope of the entry used."""
    columns = ["bank_id", "channel", "index", "lead", "effect", "source", "kind", "event_id", "phase", "scope"]
    bank = entries.loc[entries.scope.eq("bank"), ["bank_id", *KEY, "log_effect"]]
    pooled = entries.loc[entries.scope.eq("pooled"), [*KEY, "log_effect"]]
    rows = links.merge(bank, on=["bank_id", *KEY], how="left")
    rows = rows.merge(pooled, on=KEY, how="left", suffixes=("", "_pooled"))
    rows["scope"] = np.where(rows.log_effect.notna(), "bank", "pooled")
    rows["effect"] = rows.log_effect.fillna(rows.log_effect_pooled)
    rows = rows.loc[rows.effect.notna()]
    if rows.empty:
        return pd.DataFrame(columns=columns)
    strongest = rows.effect.abs().groupby([rows.bank_id, rows.channel, rows["index"], rows.lead]).idxmax()
    return rows.loc[strongest.to_numpy(), columns]


def build(directory, data_dir):
    tables = read_event_tables(data_dir)
    source = pd.read_parquet(directory / "v2_history.parquet", columns=["bank_id", "channel", "hour_start", LABEL])
    versions = event_versions(tables, sorted(source.bank_id.unique()))
    forecasts, links = [], []
    for (bank, channel), series in source.sort_values("hour_start").groupby(["bank_id", "channel"]):
        hours = pd.DatetimeIndex(series.hour_start)
        if not ((hours[1:] - hours[:-1]) == HOUR).all():
            raise ValueError("The AR replay requires a continuous hourly grid.")
        forecasts.append(ar_lead_forecasts(hours, series[LABEL].to_numpy(float)).assign(bank_id=bank, channel=channel))
        links.extend(event_links(versions, hours, bank, channel, lead).assign(bank_id=bank, channel=channel)
                     for lead in LEADS)
    forecasts = pd.concat(forecasts, ignore_index=True)
    forecasts["month"] = forecasts.hour_start.dt.strftime("%Y-%m")
    forecasts["log_error"] = np.log1p(forecasts.observed) - np.log1p(forecasts.baseline)
    links = pd.concat(links, ignore_index=True).astype({"index": int, "lead": int, "private": bool})
    links = links.merge(
        forecasts[["bank_id", "channel", "index", "lead", "month", "log_error"]],
        on=["bank_id", "channel", "index", "lead"], how="inner")
    return forecasts, links


def replay(forecasts, links, months):
    """Apply effects estimated before each month to that month's forecasts."""
    blocks = []
    for start in months[:-1]:
        month = start.strftime("%Y-%m")
        entries = estimate(links.loc[links.month < month])
        current = forecasts.loc[forecasts.month.eq(month)].copy()
        effects = apply(links.loc[links.month.eq(month)], entries)
        current = current.merge(effects, on=["bank_id", "channel", "index", "lead"], how="left")
        current["effect"] = current.effect.fillna(0.)
        current["adjusted"] = np.maximum(0., np.expm1(np.log1p(current.baseline) + current.effect))
        blocks.append(current)
    return pd.concat(blocks, ignore_index=True)


def errors(frame):
    if frame.empty or frame.observed.sum() <= 0:
        return dict(hours=len(frame))
    volume = frame.observed.sum()
    base, adj = frame.baseline - frame.observed, frame.adjusted - frame.observed
    return dict(hours=len(frame), baseline_mae=base.abs().mean(), adjusted_mae=adj.abs().mean(),
                mae_change_pct=100 * (adj.abs().sum() / base.abs().sum() - 1) if base.abs().sum() else np.nan,
                baseline_wape_pct=100 * base.abs().sum() / volume, adjusted_wape_pct=100 * adj.abs().sum() / volume,
                baseline_bias_pct=100 * base.sum() / volume, adjusted_bias_pct=100 * adj.sum() / volume)


def score(scored, links):
    keyed = ["bank_id", "channel", "index", "lead"]
    event_rows = links[[*keyed, "source", "kind", "event_id", "phase"]].merge(
        scored[[*keyed, "month", "observed", "baseline", "adjusted", "effect"]], on=keyed)
    rows = []
    for lead, frame in scored.groupby("lead"):
        rows.append(dict(view="all_hours", lead=lead, **errors(frame)))
        hit = event_rows.loc[event_rows.lead.eq(lead)].drop_duplicates(keyed)
        rows.append(dict(view="event_hours", lead=lead, **errors(hit)))
        rows.append(dict(view="adjusted_hours", lead=lead, **errors(frame.loc[frame.effect.ne(0)])))
        for (source, kind), linked in event_rows.loc[event_rows.lead.eq(lead)].groupby(["source", "kind"]):
            group = linked.drop_duplicates(keyed)
            monthly = group.groupby("month").apply(
                lambda g: (g.adjusted - g.observed).abs().sum() < (g.baseline - g.observed).abs().sum(),
                include_groups=False)
            changed = group.groupby("month").effect.apply(lambda e: e.ne(0).any())
            rows.append(dict(view="kind", lead=lead, source=source, kind=kind, events=linked.event_id.nunique(),
                             adjusted_share_pct=100 * group.effect.ne(0).mean(),
                             months_better=int(monthly[changed].sum()), months_adjusted=int(changed.sum()),
                             **errors(group)))
        for phase, group in event_rows.loc[event_rows.lead.eq(lead)].groupby("phase"):
            rows.append(dict(view="phase", lead=lead, phase=phase, **errors(group.drop_duplicates(keyed))))
    return pd.DataFrame(rows)


def export(links, path):
    entries = estimate(links.loc[links.month < HISTORY_END.strftime("%Y-%m")])
    effects = []
    for row in entries.sort_values(["scope", "bank_id", *KEY], na_position="first").itertuples(index=False):
        effects.append(dict(scope=row.scope, bank_id=row.bank_id, source=row.source, kind=row.kind,
                            channel=row.channel, phase=row.phase, horizon_hours=int(row.lead),
                            log_effect=round(float(row.log_effect), 5),
                            effect_pct=round(100 * float(np.expm1(row.log_effect)), 2),
                            low_pct=round(100 * float(np.expm1(row.low)), 2),
                            high_pct=round(100 * float(np.expm1(row.high)), 2),
                            events=int(row.events), banks=int(row.banks), hours=int(row.hours),
                            sign_agreement=round(float(row.agreement), 3)))
    payload = dict(
        baseline="log-volume seasonal AR, refitted monthly", fit_cutoff_exclusive=HISTORY_END.isoformat(),
        min_events=MIN_EVENTS, min_pooled_banks=MIN_POOLED_BANKS, min_sign_agreement=MIN_SIGN_AGREEMENT,
        overlap_rule="largest_absolute_effect",
        phases=dict(before="6 hours before start", onset="first hour", first_six="hours 2-6", later="rest"),
        lookup="bank entry for the forecast's bank, else pooled entry, else not estimated",
        bank_entries_visible_to="that bank and central administrators only", effects=effects)
    path.write_text(json.dumps(payload, indent=1, ensure_ascii=False), encoding="utf-8")
    return entries


def run(period, directory, data_dir, force=False):
    output = directory / "event-effects"
    output.mkdir(parents=True, exist_ok=True)
    forecasts, links = build(directory, data_dir)
    if period == "export":
        entries = export(links, output / "event_effects.json")
        print(f"Exported {len(entries)} effect entries to {output / 'event_effects.json'}.")
        return
    target = output / f"{period}_scores.csv"
    if period == "confirm" and target.exists() and not force:
        raise SystemExit(f"{target} exists; the confirmation runs once.")
    scored = replay(forecasts, links, PERIODS[period])
    scores = score(scored, links.loc[links.month.isin(scored.month.unique())])
    scores.to_csv(target, index=False)
    shown = ["view", "lead", "source", "kind", "phase", "events", "hours", "adjusted_share_pct", "months_better",
             "months_adjusted", "baseline_mae", "adjusted_mae", "mae_change_pct", "baseline_bias_pct",
             "adjusted_bias_pct"]
    print(scores.reindex(columns=shown).round(2).to_string(index=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("period", choices=[*PERIODS, "export"])
    parser.add_argument("--table-dir", type=Path, default=OUTPUT)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "student_pack_devFest")
    parser.add_argument("--force", action="store_true", help="Overwrite an existing confirmation (not for use).")
    args = parser.parse_args()
    run(args.period, args.table_dir, args.data_dir, force=args.force)
