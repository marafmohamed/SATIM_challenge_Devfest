"""June diagnosis: is CAL_0062 (payday June 2026) a real but unlabelled peak?

For every "Paie Fonction Publique" calendar event and every bank, compare the
actual hourly counts inside the event window (channels GAB and MOBILE) with a
clean normal: the median count of the same bank/channel/hour-of-week in the
four weeks before and four weeks after, using only hours that are outside every
peak label (same bank/channel) and outside every calendar/declared event window
that concerns that bank/channel.  Uses data up to 2026-10-31 only.

Writes retraining_results/peaks_v2/june_diagnosis/payday_uplift.csv and prints a
compact table.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

TZ = "Africa/Algiers"
OUT = Path("retraining_results/peaks_v2/june_diagnosis")
CHANNELS = ("GAB", "MOBILE")
LAST = pd.Timestamp("2026-11-01", tz=TZ)


def load():
    hourly = pd.read_parquet("hourly_transactions.parquet")
    hourly = hourly.loc[hourly["timestamp_hour"] < LAST]
    cal = pd.read_csv("calendar_events.csv")
    dec = pd.read_csv("declared_events.csv")
    labels = pd.read_csv("peak_labels_train.csv", keep_default_na=False)
    labels = labels.loc[labels["label_type"].isin(["pic_événement", "pic_inexpliqué"])]
    for frame in (cal, dec, labels):
        for col in ("start_datetime", "end_datetime"):
            frame[col] = pd.to_datetime(frame[col], utc=True).dt.tz_convert(TZ)
    return hourly, cal, dec, labels


def busy_mask(hourly, cal, dec, labels):
    """Hours inside any peak label or event window for the same bank/channel."""
    t = hourly["timestamp_hour"]
    bank = hourly["bank_id"].to_numpy()
    chan = hourly["channel"].to_numpy()
    busy = np.zeros(len(hourly), dtype=bool)
    for row in labels.itertuples():
        m = (t >= row.start_datetime.floor("h")) & (t < row.end_datetime.ceil("h")) & (chan == row.channel)
        if row.bank_id:
            m &= bank == row.bank_id
        busy |= m.to_numpy()
    for row in cal.itertuples():
        chans = str(row.channels_concerned).split(",")
        m = (t >= row.start_datetime.floor("h")) & (t < row.end_datetime.ceil("h")) & np.isin(chan, chans)
        busy |= m.to_numpy()
    for row in dec.loc[dec["validation_status"].ne("rejeté")].itertuples():
        chans = str(row.channels_concerned).split(",")
        m = (t >= row.start_datetime.floor("h")) & (t < row.end_datetime.ceil("h")) & np.isin(chan, chans) & (bank == row.bank_id)
        busy |= m.to_numpy()
    return busy


def main():
    np.seterr(all="ignore")
    OUT.mkdir(parents=True, exist_ok=True)
    hourly, cal, dec, labels = load()
    hourly = hourly.loc[hourly["is_complete"] & hourly["tx_count"].notna()].reset_index(drop=True)
    hourly["busy"] = busy_mask(hourly, cal, dec, labels)
    hourly["how"] = hourly["timestamp_hour"].dt.dayofweek * 24 + hourly["timestamp_hour"].dt.hour
    hourly["tx"] = hourly["tx_count"].astype(float)
    labelled_events = set(labels["linked_event_id"])
    paydays = cal.loc[cal["title"].str.startswith("Paie") & (cal["start_datetime"] < LAST)]

    rows = []
    for ev in paydays.itertuples():
        start, stop = ev.start_datetime.floor("h"), ev.end_datetime.ceil("h")
        near = hourly.loc[(hourly["timestamp_hour"] >= start - pd.Timedelta(days=28))
                          & (hourly["timestamp_hour"] < stop + pd.Timedelta(days=28))
                          & hourly["channel"].isin(CHANNELS)]
        inside = near.loc[(near["timestamp_hour"] >= start) & (near["timestamp_hour"] < stop)]
        clean = near.loc[~near["busy"]]
        base = clean.groupby(["bank_id", "channel", "how"])["tx"].median().rename("normal")
        inside = inside.join(base, on=["bank_id", "channel", "how"])
        for (b, c), g in inside.groupby(["bank_id", "channel"]):
            g = g.dropna(subset=["normal"])
            # Active hours only (07-21) so the night zeros do not dilute the ratio.
            day = g.loc[g["timestamp_hour"].dt.hour.between(7, 21)]
            rows.append({
                "event_id": ev.event_id, "month": ev.start_datetime.strftime("%Y-%m"),
                "labelled": ev.event_id in labelled_events, "bank_id": b, "channel": c,
                "hours": len(g), "actual_sum": g["tx"].sum(), "normal_sum": g["normal"].sum(),
                "uplift_pct": 100 * (g["tx"].sum() / g["normal"].sum() - 1),
                "uplift_day_pct": 100 * (day["tx"].sum() / day["normal"].sum() - 1),
                "share_hours_above_normal": float((g["tx"] > g["normal"]).mean()),
            })
    table = pd.DataFrame(rows)
    table.to_csv(OUT / "payday_uplift.csv", index=False)
    pivot = table.pivot_table(index=["event_id", "month", "labelled"], columns="channel",
                              values="uplift_pct", aggfunc="median").round(1)
    by_bank = table.loc[table["event_id"].isin(["CAL_0060", "CAL_0062", "CAL_0064", "CAL_0034", "CAL_0040"])]
    print("Median uplift over banks (%), all event hours vs clean same-hour-of-week normal:")
    print(pivot.to_string())
    summary = table.groupby("labelled")["uplift_pct"].describe()[["count", "min", "50%", "max"]].round(1)
    print("\nUplift distribution by label status (bank x channel units):")
    print(summary.to_string())
    print("\nPer bank, selected events (uplift %):")
    print(by_bank.pivot_table(index=["event_id", "labelled"], columns=["channel", "bank_id"],
                              values="uplift_pct").round(0).to_string())


if __name__ == "__main__":
    main()
