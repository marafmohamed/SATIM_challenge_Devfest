"""Compare statistical hourly forecasting methods on the existing September cohort."""

import json

import lightgbm as lgb
import numpy as np
import pandas as pd

from try_peak_models import CALIBRATION, DIRECTORY, PARAMS, TARGET, WEEKLY


HORIZONS = (1, 24, 168)
AR_LAGS = np.array([1, 2, 3, 24, 48, 72, 168])
ALPHAS = (.005, .02, .08, .25, .50)
SEPTEMBER = pd.Timestamp("2026-09-01T00:00:00+01:00")
OCTOBER = pd.Timestamp("2026-10-01T00:00:00+01:00")
DYNAMIC = DIRECTORY / "dynamic-leads"


def weekly_profile(actual, hours, cutoff):
    """Estimate the usual count by Algiers weekday and hour over the last year."""
    slot = hours.day_of_week * 24 + hours.hour
    training = (hours < cutoff) & (hours >= cutoff - pd.Timedelta(days=365))
    means = pd.Series(actual[training]).groupby(slot[training]).mean()
    profile = means.reindex(slot).to_numpy()
    if not np.isfinite(profile).all():
        raise ValueError("Training data needs observations in every hour of the week.")
    return profile


def smooth_forecast(actual, profile, issue, targets, alpha):
    """Apply simple exponential smoothing to departures from the weekly profile."""
    residual = pd.Series(actual - profile)
    level = residual.ewm(alpha=alpha, adjust=False, ignore_na=True).mean().shift(1).fillna(0)
    return np.maximum(0, profile[targets] + level.to_numpy()[issue, None])


def fit_smoothing(actual, hours):
    # Choose the smoothing strength on August forecasts built with a July cutoff.
    profile = weekly_profile(actual, hours, CALIBRATION)
    august = np.flatnonzero((hours >= CALIBRATION) & (hours < SEPTEMBER))
    issue = august[:len(august) - HORIZONS[-1] + 1]
    matrix = issue[:, None] + np.arange(HORIZONS[-1])
    observed = actual[matrix]

    def loss(alpha):
        prediction = smooth_forecast(actual, profile, issue, matrix, alpha)
        losses = []
        for width in HORIZONS:
            valid = np.isfinite(observed[:, :width]).all(axis=1)
            y = observed[valid, :width].sum(axis=1)
            estimate = prediction[valid, :width].sum(axis=1)
            if y.sum() > 0:
                losses.append(np.abs(estimate - y).sum() / y.sum())
        return np.mean(losses)

    return min(ALPHAS, key=loss)


def ar_forecast(actual, profile, fit_end, issue, targets, lags=AR_LAGS, trim=None, closed_slots=None):
    """Fit a sparse autoregression on residuals, then forecast recursively."""
    residual = actual - profile
    fit_residual = residual[:fit_end]
    if trim is not None:
        fit_residual = np.clip(fit_residual, *np.nanquantile(fit_residual, [trim, 1 - trim]))
    offsets = np.arange(lags.max(), fit_end)
    x = fit_residual[offsets[:, None] - lags]
    y = fit_residual[offsets]
    observed = np.isfinite(x).all(axis=1) & np.isfinite(y)
    design = np.column_stack([np.ones(observed.sum()), x[observed]])
    coeff = np.linalg.lstsq(design, y[observed], rcond=None)[0]

    span = lags.max()
    before_issue = issue[:, None] + np.arange(-span, 0)
    state = np.empty((len(issue), span + targets.shape[1]))
    state[:, :span] = np.nan_to_num(residual[before_issue], nan=0)
    prediction = np.empty(targets.shape)
    for i in range(targets.shape[1]):
        forecast_residual = coeff[0] + state[:, span + i - lags] @ coeff[1:]
        prediction[:, i] = np.maximum(0, profile[targets[:, i]] + forecast_residual)
        if closed_slots is not None:
            prediction[closed_slots[targets[:, i]], i] = 0
        state[:, span + i] = prediction[:, i] - profile[targets[:, i]]
    return prediction


def score(records, bank, channel, method, prediction, observed, paired):
    if not np.isfinite(prediction).all():
        raise ValueError(f"Invalid predictions for {bank} {channel} {method}.")
    for measure in ("individual_hour", "window_total"):
        for width in HORIZONS:
            if width > prediction.shape[1]:
                continue
            last = width - 1
            if measure == "individual_hour":
                mask = paired[:, last]
                y, estimate = observed[mask, last], prediction[mask, last]
            else:
                mask = paired[:, :width].all(axis=1)
                y = observed[mask, :width].sum(axis=1)
                estimate = prediction[mask, :width].sum(axis=1)
            records.append(dict(bank_id=bank, channel=channel, method=method, measure=measure, hours=width,
                                examples=len(y), abs_error=np.abs(y - estimate).sum(), observed_volume=y.sum()))


def compare():
    filters = [("split", "in", ["train", "validation"])]
    source = pd.read_parquet(DIRECTORY / "v2_history.parquet", filters=filters,
                             columns=["bank_id", "channel", "hour_start", TARGET])
    short_lags = pd.read_parquet(DIRECTORY / "v3_lag1_24_72_only.parquet", filters=filters)
    dedicated_features = [c for c in short_lags if c not in {"bank_id", "channel", "hour_start", "split", TARGET}]
    shared_features = json.loads((DYNAMIC / "manifest.json").read_text(encoding="utf-8"))["predictors"]
    records, settings = [], []

    for bank, bank_rows in source.groupby("bank_id"):
        train = short_lags.loc[short_lags.bank_id.eq(bank) & short_lags.split.eq("train")].dropna(subset=[TARGET])
        dedicated = lgb.train(dict(PARAMS, objective="poisson"),
                              lgb.Dataset(train[dedicated_features], label=train[TARGET].to_numpy(float)),
                              num_boost_round=120)
        dedicated_rows = short_lags.loc[short_lags.bank_id.eq(bank) & short_lags.split.eq("validation")].set_index(
            ["channel", "hour_start"])
        shared = lgb.Booster(model_file=str(DYNAMIC / f"{bank}.lgb.txt"))
        validation = pd.read_parquet(DYNAMIC / f"{bank}.parquet", filters=[("split", "=", "validation")])
        validation = validation.sort_values(["channel", "issued_at", "lead_hour"])
        validation["shared_prediction"] = shared.predict(validation[shared_features], num_threads=4)
        for channel, frame in validation.groupby("channel"):
            series = bank_rows.loc[bank_rows.channel.eq(channel)].sort_values("hour_start")
            hours = pd.DatetimeIndex(series.hour_start)
            assert (hours[1:] - hours[:-1] == pd.Timedelta(hours=1)).all() and hours[-1] < OCTOBER
            issues = pd.DatetimeIndex(frame.issued_at.drop_duplicates())
            issue = hours.get_indexer(issues)
            assert (issue >= HORIZONS[-1]).all()
            shape = (len(issues), HORIZONS[-1])
            targets = issue[:, None] + np.arange(HORIZONS[-1])
            actual = series[TARGET].to_numpy(float)
            observed = actual[targets]
            weekly = actual[targets - 168]
            # Match both targets and corresponding weekly volumes to the shared-model cohort.
            assert hours.take(targets.ravel()).equals(pd.DatetimeIndex(frame.target_hour_start))
            np.testing.assert_array_equal(observed, frame[TARGET].to_numpy(float).reshape(shape))
            np.testing.assert_array_equal(weekly, frame["target_hour_volume_last_week"].to_numpy(float).reshape(shape))
            paired = np.isfinite(observed) & np.isfinite(weekly)
            profile = weekly_profile(actual, hours, SEPTEMBER)
            alpha = fit_smoothing(actual, hours)
            settings.append(dict(bank_id=bank, channel=channel, smoothing_alpha=alpha,
                                 ar_lags="1,2,3,24,48,72,168"))
            forecasts = {
                "weekly_baseline": np.nan_to_num(weekly, nan=0),
                "shared_lightgbm": frame.shared_prediction.to_numpy().reshape(shape),
                "seasonal_smoothing": smooth_forecast(actual, profile, issue, targets, alpha),
                "seasonal_ar": ar_forecast(actual, profile, hours.searchsorted(SEPTEMBER), issue, targets),
                "dedicated_1h_lightgbm": dedicated.predict(
                    dedicated_rows.loc[pd.MultiIndex.from_arrays([[channel] * len(issues), issues]),
                                       dedicated_features], num_threads=4)[:, None],
            }
            for method, prediction in forecasts.items():
                score(records, bank, channel, method, prediction, observed, paired)
        print(f"Finished {bank}.", flush=True)

    by_channel = pd.DataFrame(records)
    totals = by_channel.groupby(["method", "measure", "hours"], as_index=False).sum(numeric_only=True)
    totals = totals.assign(bank_id="ALL", channel="ALL")
    by_bank = by_channel.groupby(["bank_id", "method", "measure", "hours"], as_index=False).sum(numeric_only=True)
    report = pd.concat([totals, by_bank.assign(channel="ALL"), by_channel], ignore_index=True)
    report["mae"] = report.abs_error / report.examples
    report["wape_pct"] = 100 * report.abs_error / report.observed_volume.where(report.observed_volume.ne(0))
    assert totals.groupby(["measure", "hours"]).examples.nunique().eq(1).all()
    report.to_csv(DIRECTORY / "september_time_series_comparison.csv", index=False)
    pd.DataFrame(settings).to_csv(DIRECTORY / "time_series_settings.csv", index=False)
    print(report.loc[report.bank_id.eq("ALL"), ["method", "measure", "hours", "examples", "mae", "wape_pct"]]
          .round(3).to_string(index=False))


if __name__ == "__main__":
    compare()
