---
title: Alerts page
topic: pages
page: alerts
---
The Alerts page lists expected volume peak alerts and, for the operator, the thresholds that trigger them.

## Tabs and filters
- Active: alerts that need attention. Acknowledged: alerts a person already reviewed.
- Filter by priority, horizon and related event category.
- Each alert shows the channel, expected peak time, forecast versus threshold, priority, the reason and the suggested verification action.
- The suggested verification action follows the channel and the event type: for example an ATM peak linked to a payday suggests loading cash before the morning withdrawal rush, and a mobile peak after a football match suggests watching switch throughput right after the final whistle. With no linked event, the peak model's strongest reason (such as payday payouts) picks it; otherwise the channel's standard check applies.

## Details and AI help
Open Details for the alert context and the trigger (volume threshold, surge threshold or both). "Explain with AI" explains how it was detected, what triggered it, what the 80% range means and what to verify first. Alert history shows alerts by detection date and priority over 24 hours, 7 days or 30 days, and can be analysed with AI.

## Thresholds (operator)
The Thresholds tab lists per-channel 24h volume and surge thresholds. Edit a row to see how many alerts the new values would fire over the next 14 days, then save; the change is logged in the audit log.
