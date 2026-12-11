"""Check lag removal and derived volume transforms for seasonal autoregression."""

from dataclasses import dataclass

import numpy as np
import pandas as pd

from compare_time_series import AR_LAGS, HORIZONS, OCTOBER, ar_forecast, score
from try_peak_models import DIRECTORY, TARGET


@dataclass(frozen=True)
class Candidate:
    name: str
    lags: tuple = tuple(AR_LAGS)
    profile_days: int = 365
    profile_statistic: str = "mean"
    log_volume: bool = False
    trim_training_tail: float | None = None
    learn_zero_slots: bool = False


CANDIDATES = (
    Candidate("original_ar"),
    Candidate("only_1h_24h_72h", lags=(1, 24, 72)),
    Candidate("only_1h_24h_168h", lags=(1, 24, 168)),
    Candidate("drop_168h_lag", lags=(1, 2, 3, 24, 48, 72)),
    Candidate("median_weekly_profile", profile_statistic="median"),
    Candidate("profile_last_90_days", profile_days=90),
    Candidate("log_volume", log_volume=True),
    Candidate("clip_training_residual_tails", trim_training_tail=.005),
    Candidate("learn_repeated_zero_slots", learn_zero_slots=True),
)
STARTS = pd.date_range("2026-07-01T00:00:00+01:00", periods=4, freq="MS")


def forecast(actual, hours, start, issue, targets, candidate):
    transformed = np.log1p(actual) if candidate.log_volume else actual
    weekday_hour = hours.day_of_week * 24 + hours.hour
    fit = (hours < start) & (hours >= start - pd.Timedelta(days=candidate.profile_days))
    samples = pd.Series(transformed[fit]).groupby(weekday_hour[fit])
    profile = samples.agg(candidate.profile_statistic).reindex(weekday_hour).to_numpy(float)
    if not np.isfinite(profile).all():
        raise ValueError(f"Incomplete training profile for {candidate.name}.")
    zero_slots = None
    if candidate.learn_zero_slots:
        # A slot must have enough observed targets and a confirmed zero every time.
        zero_slots = (samples.count().ge(20) & samples.max().eq(0)).reindex(weekday_hour, fill_value=False).to_numpy()
    predicted = ar_forecast(
        transformed, profile, hours.searchsorted(start), issue, targets,
        lags=np.array(candidate.lags), trim=candidate.trim_training_tail, closed_slots=zero_slots)
    return np.expm1(predicted) if candidate.log_volume else predicted


def compare():
    source = pd.read_parquet(
        DIRECTORY / "v2_history.parquet", filters=[("split", "in", ["train", "validation"])],
        columns=["bank_id", "channel", "hour_start", TARGET])
    all_scores = []
    for (bank, channel), series in source.groupby(["bank_id", "channel"]):
        series = series.sort_values("hour_start")
        hours = pd.DatetimeIndex(series.hour_start)
        assert (hours[1:] - hours[:-1] == pd.Timedelta(hours=1)).all() and hours[-1] < OCTOBER
        actual = series[TARGET].to_numpy(float)
        for start, stop in zip(STARTS, STARTS[1:]):
            issue = np.arange(hours.searchsorted(start), hours.searchsorted(stop) - HORIZONS[-1] + 1)
            targets = issue[:, None] + np.arange(HORIZONS[-1])
            observed = actual[targets]
            weekly = actual[targets - 168]
            paired = np.isfinite(observed) & np.isfinite(weekly)
            peak_cutoff = np.nanquantile(actual[:hours.searchsorted(start)], .95)
            peak = paired[:, 0] & (observed[:, 0] > peak_cutoff)
            month_scores = []
            score(month_scores, bank, channel, "weekly_baseline", np.nan_to_num(weekly), observed, paired)
            for candidate in CANDIDATES:
                predicted = forecast(actual, hours, start, issue, targets, candidate)
                score(month_scores, bank, channel, candidate.name, predicted, observed, paired)
                month_scores.append(dict(
                    bank_id=bank, channel=channel, method=candidate.name, measure="peak_hour", hours=1,
                    examples=int(peak.sum()), observed_volume=observed[peak, 0].sum(),
                    abs_error=np.abs(predicted[peak, 0] - observed[peak, 0]).sum()))
            for row in month_scores:
                row["month"] = start.strftime("%Y-%m")
            all_scores.extend(month_scores)

    breakdown = pd.DataFrame(all_scores)
    by_month = breakdown.groupby(["month", "method", "measure", "hours"], as_index=False).sum(numeric_only=True)
    by_month["wape_pct"] = 100 * by_month.abs_error / by_month.observed_volume
    assert by_month.groupby(["month", "measure", "hours"]).examples.nunique().eq(1).all()
    breakdown["period"] = np.where(breakdown.month.eq("2026-09"), "september_check", "july_august_selection")
    totals = breakdown.groupby(["period", "method", "measure", "hours"], as_index=False).sum(numeric_only=True)
    totals["mae"] = totals.abs_error / totals.examples
    totals["wape_pct"] = 100 * totals.abs_error / totals.observed_volume

    # Choose one candidate with equal weight per horizon relative to the original AR.
    selection = totals.loc[totals.period.eq("july_august_selection") & totals.measure.eq("window_total")]
    table = selection.pivot(index="method", columns="hours", values="wape_pct")
    results = table.drop(index="weekly_baseline").div(table.loc["original_ar"]).mean(axis=1).sort_values()
    print("July-August WAPE as a fraction of original AR, averaged across horizons:")
    print(results.round(4).to_string())
    print("\nWindow validation WAPE:")
    print(totals.loc[totals.measure.eq("window_total")].pivot(
        index=["period", "method"], columns="hours", values="wape_pct").round(3).to_string())
    breakdown.to_csv(DIRECTORY / "seasonal_ar_input_trials_by_channel.csv", index=False)
    by_month.to_csv(DIRECTORY / "seasonal_ar_input_trials_by_month.csv", index=False)
    totals.to_csv(DIRECTORY / "seasonal_ar_input_trials.csv", index=False)
    results.rename("wape_ratio_vs_original_ar").to_csv(DIRECTORY / "seasonal_ar_input_selection.csv")


if __name__ == "__main__":
    compare()
