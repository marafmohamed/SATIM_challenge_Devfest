---
title: How the forecast works
topic: forecasting
---
## Horizons
The model forecasts aggregated transaction volumes at three horizons: the next hour (1h, hourly points), the next 24 hours (24h) and the next 7 days (7d, the maximum, 168 hours). Each horizon can be filtered by payment channel and, for the operator, by bank.

## Uncertainty range
Every forecast point comes with an 80% prediction interval (lower and upper bound), drawn as a shaded band around the dashed forecast line. Actual volume is expected inside the band about 8 times out of 10; it can fall outside. Average uncertainty is the average half-width of that band.

## Model versus baseline
The event-aware model is compared with a simple baseline: a 7-day seasonal naive forecast, which repeats last week's volume. Both are evaluated on a held-out test period that the model did not see.
- MAPE (mean absolute percentage error): the average gap between forecast and actual volume, in percent. Lower is better; under 5% means tight daily tracking.
- Peaks caught (peak detection rate): the share of real high-volume days that were predicted ahead of time.
- False alarms (false alarm rate): days flagged as peaks when actual volume stayed normal. Keeping it low avoids unnecessary checks.
The Model quality tab of the Forecasts page shows these metrics for the selected banks, channels and dates.

## Events and estimated impact
Approved calendar events and approved bank declarations feed the forecast. For each event the platform estimates an extra lift (for example +38%, with a range of +29% to +46%) at peak hour, compares the forecast with and without the event, and splits the peak into drivers (the event, payday week, day of week, seasonality, trend). These figures are model estimates with uncertainty, never proven causation.

## Actual versus forecast
On the event day, observed volumes are compared with the forecast to measure the error and judge how well the peak was anticipated.
