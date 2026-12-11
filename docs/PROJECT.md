# PROJECT.md — Transaction Forecast

**Event:** DevFest Algiers 2026 Hackathon (GDG Algiers, ESI Oued Smar, Dec 10–12, 2026)  
**Theme:** Build, Secure, Scale: Developers and Builders in the Agentic Era

## 1. Core Problem
Electronic payment volumes in Algeria fluctuate sharply around paydays, public and religious holidays (Eid al-Fitr, Eid al-Adha, Ramadan), school starts, major football matches, and one-off events like AADL installment deadlines or ticket drops. Because operators and banks lack shared advance visibility, teams react *after* surges hit.

**Goal:** Build a 3-day proof-of-concept platform on **synthetic data** that combines historical payment volumes, a centralized event calendar, and bank-declared events to forecast volumes, flag expected peaks early, and support operational decisions.

## 2. Users & Demo Accounts (3-Day Scope)
Demonstrate role-based access and data isolation with **3 accounts**:
1. **Payment Operator (Admin + Ops):** Views consolidated network forecasts and alerts, manages the master calendar and thresholds, and approves or rejects bank-submitted events. (Optional TV/Ops wall view.)
2. **Bank A (Member Bank):** Declares bank-specific upcoming events, tracks approval status, and views only Bank A's forecasts plus authorized global trends.
3. **Bank B (Member Bank):** Isolated peer bank—proves Bank A and Bank B cannot see each other's confidential events or bank-specific volumes.

## 3. Core Capabilities
- **Synthetic Data Generator:** Aggregated hourly/daily transaction volumes with `bank_id`, channel (`cards`, `mobile`, `internet`, `pos`, `atm`), seasonality, gradual growth, holidays, simulated events, and labeled ground-truth peaks.
- **Forecasting Engine:** Predicts volumes across **3 horizons** (`1 hour`, `24 hours`, `7 days`), benchmarks an ML/time-series model against a simple baseline on a test set, outputs **uncertainty ranges**, detects peaks/anomalies, estimates event impact (as an estimate, not proven causation), and tracks actual-vs-forecast quality (error, peak detection, false-alarm rate).
- **Intelligent Event Calendar & Governance:** Distinguishes `confirmed`, `estimated`, and `proposed` events. User-declared events follow a governance workflow (`published`, `pending_approval`, or `org_private`) with creation/modification history.
- **Operational Dashboard & Alerts:** Unified actual vs. forecast chart with peak highlights, event calendar, filters (period, category, channel, bank/scope), configurable alerts (absolute threshold or % surge) with priority, horizon, reason, and a **suggested verification action**.
- **AI Assistant (Decoupled Module):** Converts natural-language input into structured event drafts for human approval, summarizes alerts/forecast drivers in plain language, and answers grounded platform Q&A. Never auto-publishes or modifies forecasts.

## 4. Illustrative 5-Step Demo Scenario (Accelerated Replay)
1. **Day -7 (Declaration):** Bank A declares an upcoming AADL installment payment campaign (period + affected channel/scope).
2. **Day -6 (Approval):** Operator reviews and approves the event into the calendar.
3. **Day -5 (Forecast):** Forecasting engine recalculates and projects a volume surge during the event window.
4. **Day -1 (Alert):** Dashboard flags an **"Expected volume peak"** above threshold with horizon, confidence, reason, and suggested verification action.
5. **Event Day (Monitoring):** Observed volumes are compared against the forecast to display accuracy.

## 5. Evaluation Priorities
| Criterion | Weight |
| :--- | :---: |
| Forecast quality (test error + baseline comparison) | 20% |
| Event handling (calendar, declaration, impact on forecasts) | 15% |
| Dashboard usefulness (clarity, filters, alerts, decision support) | 15% |
| Innovation & explainability (uncertainty, factor explanations) | 15% |
| Feasibility, live demonstration & pitch | 15% |
| Security & access management (roles, bank isolation, audit trail) | 10% |
| AI & Google/cloud ecosystem integration with human control | 10% |
