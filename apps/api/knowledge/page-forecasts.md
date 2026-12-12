---
title: Forecasts page
topic: pages
page: forecasts
---
The Forecasts page shows projected payment volumes with uncertainty, how events affect them and how accurate the model is.

## Forecast tab
- Pick the horizon (1h, 24h, 7d; up to 7 days ahead) and the channels (and banks for the operator).
- The volume forecast chart shows the dashed forecast, its 80% prediction interval and the peak threshold; points above the threshold are expected peaks.
- KPIs: forecast for the selected period, peak volume, expected peaks in the window and the average uncertainty. Use the timeline scrubber to select a window.
- The AI forecast summary describes the window on screen in one or two sentences written by the AI from server-read numbers: expected peak hours, the highest hour, the channels the peak model flags most, its main reasons and an overlapping event, all as estimates. While it loads, or when AI is off, a fixed sentence shows the same counts and the busiest channel; the channel mix shows each channel's share and change versus usual.
- Breakdown opens the period-by-period table.

## History tab
Observed daily volumes compared with past forecasts, the 7-day seasonal baseline and peak markers, by year and month.

## Model quality tab
Model error (MAPE) versus the baseline error, peaks caught and false alarms, recalculated for the selected banks, channels and dates.

## Event impact tab
Pick an event (upcoming or past) and a channel to see the estimated lift with its range, the forecast with versus without the event against the threshold, and what drives the forecast (the event, payday week, day of week, seasonality, trend). Figures are estimates with uncertainty, not proven causation.
