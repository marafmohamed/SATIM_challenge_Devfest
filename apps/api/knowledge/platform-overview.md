---
title: What SATIM Transaction Forecast is
topic: platform
---
SATIM Transaction Forecast is a prototype platform that forecasts electronic payment volumes in Algeria. It combines aggregated payment history, a shared calendar of events and the events declared by banks, so the payment operator and the banks see expected volume peaks in advance instead of reacting after a surge.

## Why it exists
Payment volumes are not constant. They change with the weekday, paydays and pension payouts, public and religious holidays (Eid al-Fitr, Eid al-Adha, Ramadan), the school start, big football matches, commercial campaigns, and one-off operations such as AADL installment deadlines or ticket sales openings. Some events create a sudden rise concentrated on one channel, one bank or one period. Shared advance visibility lets teams prepare: plan staffing, freeze risky deployments, and check capacity with partners.

## What the platform does
- Forecasts payment volumes at three horizons: next hour (1h), next 24 hours (24h) and next 7 days (7d), with an 80% uncertainty range.
- Detects expected volume peaks and unusual variations compared with the usual level.
- Keeps a central calendar of events with dates, duration, category, channels, expected impact, confidence and validation status.
- Lets authorised bank users declare upcoming events; the operator reviews them before they reach the shared network calendar.
- Raises an Expected volume peak alert when the peak model flags an hour and the forecast crosses a configured volume or surge threshold. It shows priority, horizon, reason and a suggested verification action.
- Explains forecasts: estimated event impact, drivers, model quality versus a simple baseline.
- Includes the streaming SATIM AI Agent for platform and data questions, plus AI forecast summaries, Explain with AI on alerts, Alert History AI analysis and Event Timing Check.

## Workspace controls
SATIM roles can open the TV Wall from the top bar for network monitoring on a large display. Notifications covers bank submissions, edits, withdrawals and review decisions for the signed-in role. Dark Mode is available from the theme control. Geographic forecasts cover all 58 wilayas.

## SATIM and the DevFest challenge
SATIM (Société d'Automatisation des Transactions Interbancaires et de Monétique) operates Algeria's interbank electronic payment network (CIB and Edahabia cards, e-payment, POS terminals, ATMs). This prototype answers the "Transaction Forecast" challenge of DevFest Algiers 2026, organised by GDG Algiers at ESI (Oued Smar) on 10–12 December 2026, under the theme "Build, Secure, Scale: Developers and Builders in the Agentic Era". It is a proof of concept, not a production system, and is not connected to SATIM's real systems.

## Data used
Only synthetic, aggregated data: hourly and daily transaction volumes per channel and per bank, with seasonality, growth, holidays and simulated events. No personal data, cardholder identifiers or individual transactions are stored or shown.
