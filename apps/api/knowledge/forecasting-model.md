---
title: How the forecast works
topic: forecasting
---
## Horizons
The model forecasts aggregated transaction volumes at three horizons: the next hour (1h, hourly points), the next 24 hours (24h) and the next 7 days (7d, the maximum, 168 hours). Each horizon can be filtered by payment channel and, for the operator, by bank.

## Hybrid forecasting engine
With the ML service and hybrid mode enabled, Mohamed's seasonal `satim-2026-11-01-v1` model (served as `satim-2026-11-01-v1-rebuilt`) estimates the next hour's count and range. Nounou's `nounou-jury-v2` estimates counts and ranges for hours 2 through 168 and scores the likelihood of a peak at every hour. All three horizons share the first hourly point. The service uses the built-in fallback forecast when the ML service is unavailable. Geographic forecasts are allocated using historical geographic shares of bank and channel volumes.

## Uncertainty range
Every forecast point comes with an 80% prediction interval (lower and upper bound), drawn as a shaded band around the dashed forecast line. Actual volume is expected inside the band about 8 times out of 10; it can fall outside. Average uncertainty is the average half-width of that band.

## Model versus baseline
The event-aware model is compared with a simple baseline: a 7-day seasonal naive forecast, which repeats last week's volume. Both are evaluated on a held-out test period that the model did not see.
- Error, labeled MAPE in the History view: the selected-window calculation divides summed absolute daily forecast errors by summed actual volume (weighted absolute percentage error, WAPE). Lower is better.
- Peaks caught (peak detection rate): the share of real high-volume days that were predicted ahead of time.
- False alarms (false alarm rate): days flagged as peaks when actual volume stayed normal. Keeping it low avoids unnecessary checks.
The History tab shows these metrics for the selected banks, channels and dates and lists the separate network-wide held-out October evaluation by horizon. Mohamed's 8.50% next-hour WAPE is from a matched October backtest.

## Events and estimated impact
Approved calendar events and approved bank declarations feed the forecast. Private declarations feed their own bank's forecast. Event impact compares forecasts with and without the event and reports lift, ranges and drivers such as payday, day of week, seasonality and trend. A pending event can be evaluated as a hypothetical scenario. The comparison estimates impact with uncertainty.

## Actual versus forecast
On the event day, observed volumes are compared with the forecast to measure the error and judge how well the peak was anticipated.
