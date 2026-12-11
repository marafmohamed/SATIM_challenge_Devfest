# SATIM Member Bank Portal

**Working draft.** This is an initial study for Bank A and Bank B. The proposed interface and workflows will evolve as the product, backend, and forecasting teams refine the permissions, event lifecycle, and available outputs. Use the shared API contract for currently documented permissions and the forecasting handoff for proposed model behavior and data. [Operator UI plan](OPERATOR_UI.md) · [API contract](API_CONTRACT.md) · [Backend and forecasting handoff](BACKEND_DASHBOARD_HANDOFF.md)

## 1. Design direction

In five to ten seconds, a bank user should know whether a payment channel needs attention, when to check it, and what happened to the bank’s latest event declarations. Forecasts, Events, and Alerts carry the detail behind those answers.

Use the operator console’s visual language. The dark `#0B1324` sidebar anchors a light `#FBFBFB` workspace with `#0F172A` text and `#E2E8F0` dividers. Reserve SATIM red `#E1251B` for primary actions and high-priority peaks. Use amber `#D97706` for pending review, green `#16A34A` for approval, and readable text for every status. Use uniform borders and whitespace to separate content. [Design guide](../DESIGN.md)

Keep Plus Jakarta Sans for headings and UI text, tabular digits for volumes and times, and JetBrains Mono for technical IDs. Align the page title, main content, and table labels to one left edge. Give each page a single focal point. Overview leads with the next check, Forecasts with the timeline, Events with the month, and Alerts with a priority-ordered list.

## 2. App shell and navigation

Use a dedicated bank route group in the existing app shell. This gives the bank workspace stable deep links and a clear tenant identity while keeping shared charts, calendars, and detail panels in one implementation. The following paths omit the locale prefix.

| Page | Proposed route | What it answers |
|---|---|---|
| Overview | `/bank-space` | What does my bank need to check next? |
| Forecasts | `/bank-space/forecasts` | How much volume is expected, when, and in which channel? |
| Events | `/bank-space/events` | What is coming up, and what is the status of our declarations? |
| Alerts | `/bank-space/alerts` | Which expected peaks need a verification check? |

```text
 SATIM                           Bank overview / Bank A               FR ▾
 ┌─────────────────┐
 │ Bank A          │   Expected peak     Next 24h      Pending     Alerts
 │ Bank admin      │   Internet          3.5M          0           2
 │                 │
 │ Overview        │   Actual vs forecast volume       Recommended check
 │ Forecasts       │   [Hourly chart]                  Check internet activity.
 │ Events          │                                   Events calendar
 │ Alerts       2  │                                   [Month and linked event]
 └─────────────────┘
```

- The header shows the signed-in bank and current page. The sidebar shows the role and the bank’s active alert count. Only the current destination has a persistent highlight.
- Keep the shadcn language selector in the top bar. On narrow screens, move navigation into the existing sheet and stack content in reading order.
- For the bank portal, update the existing demo role switcher to land on the selected workspace’s Overview. On a role change, dismiss record details and clear the previous scope before rendering the destination. Signed-in bank sessions derive their workspace from the session. Send bank users who open a shared top-level page to its bank equivalent, and direct operator sessions opening bank-only routes to the operator console.
- Use shadcn primitives and Heroicons for controls, TanStack Table for lists and pagination, FullCalendar for the month grid, and ECharts for the forecast visualizations. Reuse the existing event sheet, threshold comparison, and chart components where their data and actions fit the bank view.

## 3. Roles, scope, and workflow ownership

| Capability | Bank Admin | Bank User |
|---|---|---|
| View bank forecasts, alerts, events, and permitted calendar entries | Yes | Yes |
| View bank declaration status, review feedback, and permitted history | Yes | Yes |
| Declare a reviewable or private event for the signed-in bank | Yes | Read-only |
| Revise a bank declaration and resubmit it | Planned for the owning bank, subject to the event-update contract | Read-only |
| View network aggregate trends | Only with an explicit entitlement and aggregate data | Same requirement |

In the demo, use named Bank Admin and Bank User accounts for each simulated bank. Operator handles approval, rejection, alert acknowledgement, threshold configuration, and central administration in its own workspace. The prototype uses operator approval as the path to publication for bank-submitted events. The PDF also permits direct publication for specifically authorized profiles, which would require a separate governance rule.

- Resolve bank scope from the authenticated user via `GET /api/auth/me`. Apply it on the server to lists, counts, charts, individual records, and event history. Any authorized network view uses aggregate data under a clearly labeled **Network aggregate** scope. The default is the signed-in bank.
- The bank calendar includes its own declarations plus published events permitted by the sharing policy. A peer bank can only see the published shared details it has rights to. Private and pending declarations, internal comments, and peer-bank volume series stay within their authorized scope.
- Include role and tenant in data cache boundaries. If a deep link targets an inaccessible record, return the user to the appropriate scoped view with a generic unavailable message. The browser-local demo can illustrate scoped views. Verify authorization separately against the API.

### SATIM Operator and Bank Admin responsibilities

| Area | SATIM Operator | Bank Admin |
|---|---|---|
| Monitoring | Monitors consolidated network activity and authorized bank-level forecasts, actual volumes, and alerts. | Monitors forecasts, actual volumes, and alerts for their own bank. Network aggregates require an explicit entitlement. |
| Event governance | Manages the shared calendar, publishes SATIM events, and approves or rejects bank submissions with review feedback. | Declares own-bank events, submits them for review or keeps them private, and follows the decision and event history. Revision and resubmission depend on the event-update contract. |
| Expected peaks | Configures volume and percentage-above-usual thresholds, acknowledges alerts, and coordinates checks across the network. | Reads the scoped alert, its reason, and its suggested check, then acts within the bank. |
| Administration and traceability | Owns central governance of accounts, access rights, categories, and validation rules in the project brief. Reviews the central governance trail. | Reviews their bank’s declarations and permitted history. Bank-level account administration is an open scope decision. |

### What the backend and model provide

- A Bank Admin supplies event details and visibility. A SATIM Operator records the decision for a submission that requires review. The backend records the event version and decision, enforces access, and requests a fresh forecast for the affected bank and channels when eligibility changes. Any use of a private event stays within its authorized bank scope.
- The model estimates hourly authorization request volumes by bank and channel, with an uncertainty interval. The backend evaluates each hour against the configured threshold and supplies the alert. Both roles see the forecast and supporting information within their respective access scope. Use **Expected volume peak** for a threshold breach.
- In the handoff’s AADL example, the model estimates 540 requests without the event and 620 with it for the same hour. The estimated effect is +80 requests. The backend flags the hour because 620 exceeds the cutoff of 600. Actual observations can later be compared with that saved forecast. The handoff’s example treats the event author as a bank participant. Under the current role contract, declaration is available to `BANK_ADMIN` and `OPERATOR`.

## 4. Pages

### 4.1 Overview

Share the SATIM Operator’s Overview layout. The top strip shows **Expected peak**, **Forecast, next 24h**, **Pending review**, and **Active alerts** for the signed-in bank. Each KPI links into the corresponding bank view. The expected peak opens the affected forecast hour.

Place the actual-versus-forecast chart beside the recommended check and mini calendar. The check shows the scoped verification action and expands to show the expected value, threshold, and linked event when available. If the bank has declarations awaiting review and no active peak, direct users to their declarations. On mobile, stack the chart and right rail below the two-column KPI strip.

Show the linked event or pending declaration below the mini calendar, with the bank’s latest declaration update or an upcoming event as fallbacks. Each opens the event details. Bank Admins can add an event from the calendar header.

### 4.2 Forecasts

```text
 Forecasts                                            Bank A
 [Next hour | Next 24 hours | Next 7 days]        [Channel ▾] [Period ▾]

 Actual ━━━  Forecast ┄┄┄  Prediction range ░   Expected peak ●
 ┌───────────────────────────────────────────────────────────────────┐
 │       Historical actuals           Forecast and prediction range  │
 └───────────────────────────────────────────────────────────────────┘

 Period breakdown                    [All periods ▾] [Event category ▾]
 Time window       Actual        Forecast        Range        Event / peak
                                                          ‹  Page 1  ›
```

- Use the same time axis for observed and forecast volumes. Default to the next 24 hours. Keep the prediction range and the expected peak marker legible by line style, label, and color. Show an em dash with an accessible **Unavailable** label for missing actuals, and keep observed zero as `0`.
- Open alert deep links with the channel and horizon selected and the relevant forecast hour in view. Apply channel and period to the chart, summary, and breakdown. Treat event category as a filter on related periods and annotations, with the underlying forecast still representing the selected bank and channel.
- Paginate the hourly or daily breakdown. Include **All periods** and **Peaks only**, with dates, counts, and units matching the displayed resolution. Clicking a permitted event annotation opens its details and any available estimated effect.
- Reuse the ECharts Channel Mix donut as secondary content for **All channels**. Keep the bank total and a labeled legend visible. Hover reveals channel volume and share of the selected period, and the legend makes the same values available by keyboard and touch. Keep the forecast timeline primary.
- After actuals arrive, show the observed volume and the difference from the saved forecast. When the bank has scoped quality metrics, expose forecast error, peak detection, and false-alarm rate in a compact expandable section. Show the model and baseline evaluation period with those metrics.

### 4.3 Events

```text
 Events                                                    [Declare event]
 [Calendar | Declarations]      [Category ▾] [Channel ▾] [Visibility ▾]
 [‹] December 2026 [›] [Today]

 Mon        Tue        Wed        Thu        Fri        Sat        Sun
 ────────────────────────────────────────────────────────────────────
 14         15         16         17         18         19         20
                                 ● AADL campaign
                                 +2 more

 Select an event to open its detail sheet.
```

- **Calendar** is the default workspace. Reuse the operator’s compact month grid, one-line event labels, and overflow popover. Clearly label the bank’s declarations and shared calendar entries. Keep the month grid within the initial content viewport at `1280 × 720` when the browser is at default zoom. On phones, use an agenda-style list for the selected month.
- **Declarations** lists the bank’s own submissions, including past and private ones. Reuse the operator’s table rhythm with Event, Dates, Channel, Validation, and Last update. Default to newest update first and offer period, category, channel, and status filters. Keep the status visible when the row wraps on phones.
- **Declare event** opens a Bank Admin sheet with title, category, separate start and end date and time controls in Algiers time, affected channels, expected impact, confidence, and optional description. **Draft with AI** fills available details for review when the assistant is enabled. The bank comes from the session, and the author chooses whether to submit for SATIM review or save a bank-only event.
- **Event details** puts status, dates, channels, visibility, and review feedback first. Use labels such as **Pending review**, **Approved**, **Rejected**, and **Private**. A published shared entry displays its permitted details. Expand longer descriptions and an initially collapsed **History** section for dated creation, revision, and review entries. Show review comments and permitted estimated impact where available. Display status updates in the bank’s declaration view and recent updates on Overview.
- **Revision** belongs in the same sheet once the API supports edits and revision history. A rejected declaration can then be corrected and resubmitted for review. An already published event follows the operator’s validation policy before an edited version becomes shared.

### 4.4 Alerts

```text
 Alerts                                                       Bank A
 [Active | Recent]                         [Priority ▾] [Channel ▾] [Horizon ▾]

 Expected volume peak                                      High priority
 Internet · Thu 17 Dec, 10:00–11:00 · 24h horizon
 620 forecast payment requests   600 threshold       550–690 prediction range
 Associated event  AADL installment campaign
 Check internet payment activity during this window.
                                                         [View forecast]
```

- Sort active alerts by priority, then upcoming peak time. Recent shows authorized historical or acknowledged alerts when available. Show priority, horizon, affected channel and time, forecast and threshold, the prediction range when supplied, and a suggested verification action.
- Use **Expected volume peak**. Link the event when its details are visible and describe its associated impact as an estimate. Keep the suggested check, channel, and time visible when a long reason is collapsed.
- **View forecast** opens the affected time and channel. A related event opens the same detail sheet as Events. Alert acknowledgement and threshold editing remain operator actions under the current contract.
- For grouped peaks on consecutive dates, identify the individual flagged hours. Apply the same alert identity across overlapping forecast horizons so the active count reflects unique alerts.

## 5. Shared states and language

- Keep filters visible during loading, with a stable skeleton matching the eventual chart, calendar, or table. Give failed requests a retry action. Use distinct empty states for a successful empty result, no filter matches, and unavailable forecast data.
- Keep verification actions, status, and access to event details usable by keyboard and touch. Maintain visible focus, return focus when a sheet closes, and respect reduced motion. Confidence and validation status are separate labels.
- Add all text to both `messages/en.json` and `messages/fr.json`. Suggested labels are **Overview / Vue d’ensemble**, **Forecasts / Prévisions**, **Events / Événements**, **Alerts / Alertes**, and **Expected volume peak / Pic de volume attendu**.
- Format volume counts, percentages, dates, and validation messages for the locale. Use `Africa/Algiers` to render time windows and group calendar dates, including when timestamps arrive as UTC instants.

## 6. Demo from the bank’s perspective

| Step | What the bank sees |
|---|---|
| Day −7 | Bank A Admin declares the AADL installment campaign and sees **Pending review**. A separately created private declaration appears only in Bank A’s authorized workspace. |
| Day −6 | After operator review, Bank A sees **Approved** and the review entry in history. Switch to Bank B to demonstrate that Bank A’s private and pending records stay out of its list, counts, and direct links. |
| Day −5 | Bank A inspects the updated forecast, prediction range, and estimated effect on the affected channels. |
| Day −1 | An expected volume peak appears with the channel, time, and suggested verification. **View forecast** opens the affected period. |
| Event day | Bank A compares observed and forecast volumes when observations are available. The Bank User account can read the result and declaration history with read-only controls. |

## 7. Coverage against the brief and current app

The supplied *Transaction Forecast — DevFest Alger 2026* PDF calls for a distinct bank workspace with named accounts, declaration status and notifications, and forecasts according to access rights (§5.2–5.5 and the screen annex). The official SATIM challenge PDF specifies bank role separation, isolation checks, and traceability (Feature 6 and security validation). The repository defines the two demo banks, the AADL walkthrough, and the current route and data assumptions. [Project brief](PROJECT.md) · [API contract](API_CONTRACT.md) · [Forecast handoff](BACKEND_DASHBOARD_HANDOFF.md)

| Brief requirement | Current starting point and proposed coverage |
|---|---|
| Distinct bank workspace | `/bank-space` renders a placeholder. The shared navigation already switches roles and hides the operator audit item for bank roles. The proposed routes give the bank its own landing page and scoped navigation. |
| Event declaration, validation, and notifications | The shared Events UI supports synthetic declarations and operator review. The bank needs its own declaration tracking and review updates. The contract lists creation, review, and history. Event editing and live notifications require their own backend support. Derive visible status updates from authorized event data for the first pass. |
| Bank forecasts and consolidated trends by permission | Reuse the chart and breakdown with bank data. The forecast contract defines tenant-scoped results. Entitlement and data for a network aggregate view need confirmation before exposing that control. |
| Expected peaks with human verification | Reuse scoped alerts and threshold comparisons. Add exact forecast links and keep the operator’s acknowledgement rules. |
| Roles, audit, and confidential data separation | The role switcher and synthetic data support UI walkthroughs. Live verification requires server-scoped records, history, and named accounts plus cross-tenant access tests. The bank’s audit view is event history in context. |

Central administration and the operations wallboard belong to the operator workspace. Both admins can prepare declarations with the optional assistant in the shared event sheet. The author reviews the draft and submits it separately. [Operator UI plan](OPERATOR_UI.md)

## 8. Proposed build order

1. Add the bank shell routes and adapt session-aware navigation. Use the existing synthetic data for the frontend demo.
2. Build the Overview and Events workflow, including private declaration, pending review, approval, reviewer feedback, and read-only access.
3. Adapt Forecasts and Alerts to bank scope and link alerts to the exact forecast period.
4. Check the AADL walkthrough for both banks, then inspect a `1280 × 720` desktop and a `375 × 812` mobile viewport in both locales. Check keyboard navigation, empty states, and scoped deep links. When the endpoints are wired, verify that peer-bank requests for records and history are denied server-side.

## 9. First frontend pass

The four bank routes run on the shared synthetic replay in English and French. Bank Admins can create a private event or submit one for SATIM review. Bank Users can inspect permitted data and event history. An approved shared declaration exposes its calendar details to peer banks. Internal notes, history, and bank-level impact estimates stay with the owning bank. Bank alert drill-down uses the matching hourly point from the synthetic forecast for the 24-hour and seven-day views.

The remaining decisions include when revisions can be resubmitted, any entitlement to network aggregates, and how notifications are delivered. New declarations use the synthetic review workflow. The seeded AADL campaign drives the replay’s forecast change. Live forecasts, recalculation from declarations, and server-side access enforcement depend on the backend and model integration.
