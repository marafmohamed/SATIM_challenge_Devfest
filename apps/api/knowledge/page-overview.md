---
title: Overview page
topic: pages
page: overview
---
The Overview page is the dashboard: the network view for the operator, or the bank's own view in the Bank space. It answers "what needs attention now" at a glance.

## What it shows
- KPI cards: forecast volume for the next 24 hours (versus usual), expected peaks (active threshold breaches, high-priority count), pending approvals (bank events waiting for operator review), the next peak window (channel and estimated rise) and the model error (MAPE versus the baseline).
- An AI recommended check: the most important alert (highest priority, then the highest peak model score) summarised in plain language with its evidence (threshold breach, linked event, 80% range, peak model score against the 0.30 cutoff) and the verification to do first, matched to the channel and event type. Click "Why?" for the evidence rows and a short AI explanation of the alert (the same explanation as "Explain with AI" on the alert). Next to it, "Daily brief" opens a side panel with a shift brief for your own scope: expected peaks and alerts in the next 24 hours, events waiting for approval, yesterday's forecast error against the same-hour-last-week baseline, and the first check to do. The AI writes it from live data; when the AI is off, the same four sections show the key figures.
- The actual versus forecast chart: the solid line is observed volume, the dashed line the forecast with its 80% uncertainty band, and shaded zones are expected peaks.
- Channel mix: the projected share of each payment channel, with the peak channel highlighted.
- Upcoming events for the next 7 days and a mini events calendar.
In the Bank space, the overview also shows the bank's declarations with their review status and recent alerts.

## How to use it
Check the active alerts and the next peak window, open View forecast to inspect a peak, open All alerts to review them, and use Events → Approvals to review declarations if you have a SATIM role.

## Top bar
SATIM roles can open the TV Wall for a large-screen readout of network forecasts and alerts. The Notifications bell shows updates to the event workflow. Use the theme control to switch to Dark Mode, and Ask AI to open the streaming SATIM AI Agent.
