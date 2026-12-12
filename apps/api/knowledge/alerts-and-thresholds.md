---
title: Alerts and thresholds
topic: alerts
---
## Expected volume peak alerts
An alert fires when two signals agree on an hour: the peak model flags it (peak score at or above its 0.30 cutoff) and the forecast crosses a configured threshold on the channel. A busy hour the model scores as routine does not raise an alert, even above the threshold. It is called an "expected volume peak": it describes expected payment volume, not a technical overload. System health would need technical metrics (latency, error rate), which are not modelled here.

Each alert shows the channel, the horizon (1h, 24h, 7d), the expected peak time, the forecast volume versus the threshold, the 80% range, the priority (high, medium, low), the linked event when there is one, the reason, and a suggested verification action. Example: "Projected 24h volume of 2.48M exceeds the 2M threshold. The forecast accounts for Bank A's approved AADL campaign." with the action "Verify 3DS/OTP capacity with the acquiring bank and freeze gateway deployments during the window."

## Triggers
- Volume threshold: the forecast reaches the absolute volume limit configured for the channel (24h volume threshold).
- Surge threshold: the forecast is a configured percentage above the usual volume.
- Both: the two rules are reached.

## Using the Alerts page
- Active alerts need attention; acknowledged alerts were already reviewed by a person.
- Open Details on an alert for its context, and click "Explain with AI" for a plain-language explanation: how it was detected, what triggered it, what the range means, and what to verify first.
- Alert history shows alerts received in the last 24 hours, 7 days or 30 days by priority, with likely drivers, and can be analysed with AI.

## Thresholds (operator only)
The operator edits the per-channel thresholds (24h volume threshold and surge threshold) in the thresholds section of the Alerts page. Before saving, a preview shows how many alerts these values would fire over the next 14 days. Every change is recorded in the audit log. Banks and the AI assistant cannot change thresholds.
