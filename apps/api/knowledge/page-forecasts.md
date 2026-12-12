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
Compare observed daily volumes with past forecasts, the same-hour-last-week baseline and peak markers. Choose a year and month and adjust the chart scrubber to narrow the dates. The model quality cards and holdout comparison are part of History. The selected-window cards show model error, baseline error, peaks caught and false alarms for the bank and channel filters.

## Event impact tab
Pick an event (upcoming or past) and a channel to see the estimated lift with its range, the forecast with versus without the event against the threshold, and what drives the forecast (the event, payday week, day of week, seasonality, trend). Figures are estimates with uncertainty, not proven causation.

## Geographic tab
Explore forecast or historical volume across Algeria's 58 wilayas. Use Bubble or Heatmap mode, North Focus to center on northern wilayas, and Zoom Lens to inspect dense areas. Select a wilaya for its volume, change from usual and channel mix. Compare places side by side, or open Top 5 surging wilayas to see the largest estimated increases and jump to a wilaya on the map. Geographic forecasts allocate bank and channel forecasts using historical geographic shares.
