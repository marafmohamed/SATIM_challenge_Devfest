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
Explore forecast or historical volume across Algeria's 58 wilayas. Use Bubble or Heatmap mode, North Focus to center on northern wilayas, and Zoom Lens to inspect dense areas. Select a wilaya for its volume, change from usual and channel mix. Compare places side by side, or open Top 5 surging wilayas to see the largest estimated increases and jump to a wilaya on the map. The split is an estimate (the data has no geography): each wilaya gets a share of the national forecast from hub weights and census population, adjusted for where each bank operates and by channel. Regional events (for example SILA in Algiers or the Saharan tourism season) shift volume toward their wilayas, and the 58 wilayas always add up to the national total.

## Load risk tab
Expected load = forecast volume ÷ the bank's declared capacity per hour; an approved maintenance window halves capacity (an incident: 40 %). The risk is the chance that load exceeds 85 % of capacity, read from the forecast's 80 % range: medium from 10 %, high from 30 % (or from 10 % when the peak model flags the hour). KPIs show the highest expected load, the first hour at risk, the time left to act and the hours at risk; the chart shows load per hour with the 85 % threshold and shaded maintenance windows, and the bank list (operator) switches the chart. Latency and error rates in the tooltip are simulated from load (tech-sim-v1), not measured. **AI suggestions** lists simulated options that lower the risk. **Details** opens the **Ways to reduce load** dialog.

## Ways to reduce load
Also opened from the Overview's Recommended check. The simulator tests options for the bank at risk (move a maintenance window to the quietest hours of the same day, spread half of the bill payments off-peak, add 25 % temporary capacity) and shows each one's peak load, risk and hours at risk before and after. The AI explains the recommended option, why the others are not enough on their own and the first human check; **Based on** lists every input (forecast model, declared capacity, maintenance windows, simulator version). Nothing is applied automatically.
