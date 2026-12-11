# OPERATOR_UI.md — SATIM Operator Console (UI plan)

> Scope: the **SATIM Operator** pages only, **UI only**. Pages read from a swappable mock data source; backend and DB come later. Bank pages and AI features are out of scope for this phase.
> Follows `DESIGN.md` — this doc defines the operator layout hierarchy, components, official SATIM brand assets, and libraries.

---

## 1. Design direction

**Who:** a SATIM operations analyst in the ops room, a few days before a known surge (payday, Eid, AADL deadline). They open the console to answer one question: *"Is a volume peak coming, where, and what should we check?"* Then they approve bank events and acknowledge alerts.

**Feel:** a calm, open-canvas control room. Figures, narrative observations, and charts breathe **directly on the canvas background** instead of being trapped inside boxes. Hierarchy comes from **type scale, weight, and whitespace** — not card borders. SATIM red (`#E1251B`) appears **only** where something needs attention (a peak, a pending decision, a primary CTA). If the screen has no red, nothing needs the operator.

**Two signature elements:**
1. **Horizon ribbon (top bar):** a thin strip showing the 5-step demo timeline (Day −7 → Event day) with a red "now" cursor and small peak ticks. Clicking a stop moves the whole app to that day.
2. **Timeline range scrubber (Forecasts page):** inspired by financial analytics range scrubbers — a full-width horizontal tick-marked timeline spanning historical months + the upcoming forecast window, with a draggable selection window, resize handles, floating date-range pill (`Dec 04 – Dec 18`), and tiny red ticks where peaks occur. Dragging or snapping it updates the forecast chart and headline metrics live.

**Defaults we are rejecting**

| Generic default | What we do instead |
|---|---|
| Boxed KPI cards with icon badges | **Bare metrics directly on the canvas**: hero figure at 36px, peer metrics at 24px, subtle dotted-underline labels (hover tooltip explains the metric). No card boxes. |
| Chart wrapped in a bordered card | **Open-canvas chart** floating directly on the workspace with quiet dotted horizontal gridlines; controls aligned on the same baseline as the KPIs. |
| Alert/insight boxes stacked everywhere | **Direct-on-canvas insight rows** on Overview (directional arrow + bold headline + concise copy with inline channel/event pills) and **hairline-divided alert rows** with a 3px left severity rail on Alerts. Reserve bordered surfaces only for discrete decision units (Approvals) and overlays (Sheets/Dialogs). |
| Calendar with rainbow category pills | Neutral chips: **category = icon**, **confidence = fill style** (solid / hatched / dashed outline); day cells lightly tinted by expected volume. |
| ECharts default boxy `dataZoom` slider | Custom **Timeline range scrubber** on `/forecasts` — fine ticks, month labels, peak markers, draggable window + floating range badge. |

### Palette & brand assets

- **SATIM Official Red:** `--brand-primary: #E1251B` · hover/dark: `--brand-dark: #B51B13` · peak tint: `--brand-tint: #FFF1F0`.
- **Canvas & inks:** `#FBFBFB` canvas · `#FFFFFF` card containers · `#F8FAFC` subtle surface (table headers, hover states) · `#0F172A` primary ink · `#475569` muted ink · `#E2E8F0` hairlines · `#0B1324` dark sidebar rail.
- **Strict visual rule:** Never use colored left/side accent borders or strokes on any card, alert, chip, label, row, or nav item. Use clean status dots, subtle badges, or uniform `1px` borders instead.
- **Status:** high severity / peak = `#E1251B` · medium / pending = `#D97706` · approved / ok = `#16A34A` · low / neutral = `#64748B`.
- **Chart colours:** actual = `#0F172A` solid 2px · forecast = `#475569` dashed 2px · uncertainty band = slate at ~10% · peak zone = `#FFF1F0` fill + `#E1251B` edge · threshold = `#E1251B` dotted 1px · baseline model = `#D97706` dotted.

**Official SATIM assets (`assets/` → web-ready copies in `apps/web/public/brand/`):**

| Source file | What it is | Where to use it |
|---|---|---|
| `assets/images.jpg` | Square `#E1251B` tile with white circular `S` + white `SATIM` | Sidebar brand icon (replaces the placeholder `SF` box), favicon / app icon |
| `assets/images (1).jpg` | Square white tile with red circular `S` + red `SATIM` | Operator tenant icon in the switcher dropdown, light-mode compact mark |
| `assets/logo.png` | Transparent horizontal lockup (red `S` + `SATIM` + Arabic/French full name) | Printable/exported summary headers, empty/splash states on light backgrounds |
| `assets/logo-form.png` | Wide `#E1251B` banner with white lockup + Arabic/French full name | Optional Ops TV wall top-left brand badge or presentation cover |

### Tokens & rules

- **Depth:** open canvas first; hairline `1px` dividers (`--border-default`) only to separate major sections or list rows. Shadows strictly on floating layers (tooltip, popover, sheet, dialog).
- **Type scale (1.25 ratio, 14px base):** meta 12 · body 14 · section title 16/600 · page title 28/700 (tight tracking) · secondary KPI 24/600 · hero KPI 36/700 · TV KPI 56/700. All numbers `tabular-nums`.
- **Labels in sentence case** (no all-caps eyebrows; change existing uppercase sidebar section labels to sentence case).
- **Spacing (4px base):** page padding 32 · section gap 28 · row height 40px · control height 36px.
- **Radius:** controls 6px · panels 8px · dialogs/sheets 12px.
- **Motion:** < 250ms, ease-out `cubic-bezier(0.23,1,0.32,1)`; only transform/opacity; respect reduced motion. Alive touches: KPI count-up on load/day change, pulsing `#E1251B` dot on high alerts, ribbon cursor slide, approval item collapse.

---

## 2. Libraries & components

| Need | Library | Notes |
|---|---|---|
| UI primitives | **shadcn/ui** (`radix-nova`) | Add: `dialog`, `alert-dialog`, `select`, `popover`, `calendar`, `date-picker`, `input`, `textarea`, `field`, `label`, `checkbox`, `toggle-group`, `sonner`, `empty`, `scroll-area`, `progress`, `hover-card`, `button-group`, `spinner`, `data-table` pattern. Existing: badge, button, card, dropdown-menu, separator, sheet, skeleton, table, tabs, tooltip |
| Icons | **Heroicons** (`@heroicons/react`) | `components.json` is set to `lucide`, so swap Lucide imports in newly added shadcn components to Heroicons |
| Charts | **Apache ECharts** (installed) + **echarts-for-react** (add) | Tree-shaken `ReactEChartsCore` (Line, Bar, Grid, Tooltip, MarkArea, MarkLine, MarkPoint, Legend); client-only. Dotted horizontal gridlines, no outer card frame |
| Timeline scrubber | Custom accessible React component (`TimelineRangeScrubber`) | Built with native pointer events + ARIA dual-slider semantics + Tailwind tokens (~120 LOC). Supports fine tick marks, month labels, red peak ticks, draggable selection window, left/right resize handles, floating range pill, and keyboard `←`/`→` |
| Tables | **@tanstack/react-table** (installed) | Via shadcn data-table pattern: sorting, filters, row click → sheet |
| Month calendar | **FullCalendar** (`@fullcalendar/react` + daygrid, MIT) | `dayGridMonth`, custom `eventContent` chips and day-cell volume tint; styled with our tokens |
| Date pickers | shadcn `calendar` / `date-picker` (react-day-picker + date-fns) | Event form date range, audit filters |
| Forms | shadcn `field` + react-hook-form + zod | New event form, reject comment, threshold edit |
| Animated numbers | **ReactBits** `CountUp` (`CountUp-TS-TW` via shadcn CLI) | Bare hero/secondary KPI figures and TV wall |
| Toasts | `sonner` (shadcn) | "Event approved", "Alert acknowledged", "Threshold saved" |
| Dates & numbers | **next-intl** `useFormatter` | FR/EN number grouping (`2 480 000` / `2,480,000`), compact axes, dates |

**Icon map** — categories: payday `BanknotesIcon` · Ramadan `MoonIcon` · Eid `GiftIcon` · school start `AcademicCapIcon` · football match `TrophyIcon` · housing / AADL `HomeModernIcon` · ticket drop `TicketIcon` · national holiday `FlagIcon` · other `CalendarIcon`. Channels: cards `CreditCardIcon` · mobile `DevicePhoneMobileIcon` · internet `GlobeAltIcon` · POS `ReceiptPercentIcon` · ATM `BuildingLibraryIcon`.

---

## 3. App shell (operator)

```
┌──────────────┬────────────────────────────────────────────────────────────────────┐
│ [SATIM]      │ Network       ┃ D−7 ── D−6 ── D−5 ── D−1 ──▲── Event day ┃  FR | EN│
│ Forecast     │               ┃ Declared Approved Updated  Alert   Event ┃         │
│ [Operator ▾] ├────────────────────────────────────────────────────────────────────┤
│              │                                                                    │
│ Overview     │   Page title                                [filters]   [actions]  │
│ Forecasts    │   Tabs (if any)                                                    │
│ Events     2 │   ───────────────────────────────────────────────────────────────  │
│ Alerts     1●│   open-canvas content                                              │
│ Audit log    │                                                                    │
│              │                                                                    │
│              │                                                                    │
└──────────────┴────────────────────────────────────────────────────────────────────┘
```

- **Sidebar** (240px, dark `#0B1324`): top brand header uses official `SATIM` square red mark (`assets/images.jpg`) + "Transaction Forecast"; sentence-case nav labels with live count badges (Events = pending approvals, Alerts = active alerts with pulsing `#E1251B` dot when a high alert is active). Bank Space is hidden for the operator in this phase.
- **Top bar:** scope indicator, **Horizon ribbon** (center), shadcn language selector.
- **Horizon ribbon:** 5 stops matching the demo (Declared · Approved · Forecast updated · Peak alert · Event day). Red cursor slides between stops; tiny red ticks mark peak days; "Reset demo" in ribbon menu; `←`/`→` keyboard support.
- **Page header:** 28px title left; compact filter pills right; underlined tabs directly below when a page has sub-views (tab synced to URL `?tab=`).
- **Content width:** max 1440px; full-bleed at ≥1920px.

---

## 4. Shared components

| Component | What it looks like / does |
|---|---|
| `MetricRow` | **Bare metrics directly on the canvas** (no boxes): first metric is hero (`36px/700`, `CountUp`), peers are `24px/600`. Labels use a subtle dotted underline with a `Tooltip` defining the metric. Compact delta line underneath (`#E1251B` for risk, `#16A34A` for good). |
| `TimelineRangeScrubber` | Full-width horizontal timeline with month labels, fine tick track, tiny red peak ticks, a `"Now"` hairline, and a draggable selection window (`#E1251B` border + subtle tint, left/right resize handles, floating range pill like `Dec 04 – Dec 18`). Used on **Forecasts**. |
| `ForecastChart` | Open-canvas ECharts time-series (no outer card border): actual solid ink, forecast dashed slate, uncertainty band, `#FFF1F0`/`#E1251B` peak zones, dotted threshold line, `"Now"` line, clickable event markers on x-axis → opens `EventSheet`. Variants: `withBaseline`, `withoutEventCompare`, `compact` (sparkline). |
| `InsightNote` | Direct-on-canvas operational takeaway (like Mercury's left-rail notes): small directional icon (`↗` / `↘` / alert dot) + bold 14px title + 2-line plain-language summary with inline tinted pills (`Internet`, `AADL campaign`) and optional inline action link (`Acknowledge` / `Inspect`). |
| `FilterBar` | Compact pill triggers (`Channel ▾`, `Bank ▾`, `Period ▾`) directly under the page title, aligned cleanly in one row. |
| `StatusBadge` / `ConfidenceMark` / `SeverityBadge` | Event status (approved green, pending amber, rejected slate); confidence mark (solid / hatched / dashed square); severity pill (high `#E1251B` with pulsing dot, medium amber, low slate). |
| `ThresholdBar` | Slim horizontal bar comparing forecast vs threshold with a threshold tick and `#E1251B` overflow segment. |
| `EventChip` | Category icon + short title + confidence fill; subtle `#E1251B` dot if linked to an expected peak. |
| `EventSheet` | Right side sheet (480px): event details, impact estimate with range, mini chart, history timeline. |
| `EmptyState` | shadcn `empty`: icon + one direct sentence + action. |

---

## 5. Pages

### 5.1 Overview — `/`

**Focal point:** the hero forecast figure + open-canvas chart, paired with bare narrative operational takeaways on the left (Mercury-inspired open hierarchy).

```
Network overview                                                      [Export summary]
[All channels ▾] [All banks ▾] [Next 7 days ▾]

Forecast, next 24h          Expected peaks       Pending approvals    Forecast error
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄          ┄┄┄┄┄┄┄┄┄┄┄┄┄┄       ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄    ┄┄┄┄┄┄┄┄┄┄┄┄┄┄
2 480 000                   1 high · 1 med       1                    6.4%
▲ +38% vs usual             Internet, 17 Dec     Bank A · Review →    baseline 14.8%

┌─ Left rail (4 cols, bare on canvas) ──┐ ┌─ Right hero (8 cols, bare on canvas) ────┐
│                                       │ │                             [1h│24h│7d]  │
│ ● Expected volume peak                │ │           ┊threshold┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄  │
│   [Internet] projected at 2.48M on    │ │    ___          │Now   ░░▓▓▓▓░░  peak    │
│   17 Dec (+38%), associated with      │ │ __/   \_________│_ _ _/        \_ _ _    │
│   [AADL campaign]. Verify 3DS/OTP     │ │                 │  ▒▒▒ band ▒▒▒          │
│   capacity and freeze deployments.    │ │   ⚑ Payday            ⚑ AADL campaign    │
│   Inspect peak →   Acknowledge        │ │                                          │
│                                       │ │                                          │
│ ↗ Secondary watch                     │ │                                          │
│   [Mobile] up +21% around [Payday]    │ │                                          │
│   on 20 Dec. Within threshold.        │ │                                          │
│                                       │ │                                          │
│ ───────────────────────────────────── │ │                                          │
│ Upcoming events (next 7 days)         │ │                                          │
│ Thu 17  ⌂ AADL campaign       Bank A  │ │                                          │
│ Sun 20  ₪ Payday              All     │ │                                          │
│ Tue 22  🏆 DZ–EG match        Pending │ │                                          │
└───────────────────────────────────────┘ └──────────────────────────────────────────┘
──────────────────────────────────────────────────────────────────────────────────────
Channel mix (forecast share)   Cards 34%  Internet 27% ●  Mobile 18%  POS 13%  ATM 8%
███████████████████ ███████████████ ██████████ ███████ ████
```

| ID | Feature |
|---|---|
| OV1 | Bare `MetricRow` directly on canvas: 36px hero 24h forecast + 24px secondary metrics (peaks, pending approvals, forecast error); dotted-underline labels reveal metric definitions on hover |
| OV2 | Open-canvas `ForecastChart` (8 cols right): solid actual, dashed forecast, uncertainty band, red peak zones, event flags, `1h · 24h · 7d` toggle |
| OV3 | Compact filter pills directly under page title: channel, bank (All / Bank A / Bank B), period |
| OV4 | Left rail (4 cols, bare on canvas): top active peak alerts rendered as concise `InsightNote` blocks with inline `[Channel]` and `[Event]` pills + quick `Inspect` / `Acknowledge` actions |
| OV5 | Below a quiet hairline in the left rail: next 7 days of events → click opens `EventSheet` |
| OV6 | Bottom hairline + flat stacked **Channel mix** bar directly on canvas; the channel with an active peak is highlighted in `#E1251B` |
| OV7 | Event day: clean inline status line above the chart — `"Actual vs forecast today: 94% accuracy"` with a green check |

*Note on why the Timeline range scrubber is NOT on Overview:* Overview already has the Horizon ribbon (demo clock) in the top bar; adding a second horizontal timeline here would create visual competition. The full scrubber lives on **Forecasts**.

---

### 5.2 Forecasts — `/forecasts`

Tabs: **Forecast · Model quality · Event impact**.

**Forecast tab** — this is the home of the **Timeline range scrubber**.

```
Forecasts
Forecast   Model quality   Event impact
━━━━━━━━

[All channels ▾] [All banks ▾] [Dec 04 – Dec 18 ▾]          Presets: [1h] [24h] [7d] [30d]

                                                           ┌Dec 04 – Dec 18┐
Jul    Aug    Sep    Oct    Nov    Dec            Now      │    Dec        │  Jan
· · · · · · · · · · · · · · · · · · · · · · · · · ·|· · · ·║· · · ● · · · ·║· · · ·
                                                    ↑      └───────────────┘
                                                  today       ● = expected peak

Total forecast (selected range)    Peak hour            Expected peaks      Range width
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄    ┄┄┄┄┄┄┄┄┄            ┄┄┄┄┄┄┄┄┄┄┄┄┄┄      ┄┄┄┄┄┄┄┄┄┄┄
18 420 000                         2 480 000            2                   ±10.8%
+24% vs prior period               17 Dec 14:00         Internet, Mobile

( Open-canvas ForecastChart — 400px tall, synced 1-to-1 with the scrubber above )

──────────────────────────────────────────────────────────────────────────────────────────
By channel:  [All] [Cards] [Mobile] [Internet] [POS] [ATM]
 Time ▾          Forecast      Range              Actual       Gap      Peak
 17 Dec 14:00    2 480 000     2.21M – 2.74M      —            —        ● peak
 17 Dec 13:00    2 310 000     2.08M – 2.55M      2 295 000    −0.6%
```

**Model quality tab** — uses the same **Timeline range scrubber** restricted to the historical test period so the operator can scrub between normal months and holiday peaks (e.g., Ramadan / Eid) and watch our model vs. baseline error recalculate live.

```
Our model is 2.3× more accurate than the baseline on the selected test period.

( Timeline range scrubber across historical test months — e.g. Mar – Nov 2026 )

Our model           Baseline            Peaks caught        False alarms
┄┄┄┄┄┄┄┄┄           ┄┄┄┄┄┄┄┄            ┄┄┄┄┄┄┄┄┄┄┄┄        ┄┄┄┄┄┄┄┄┄┄┄┄
6.4% error          14.8% error         9 of 10             1

( Open-canvas test-period chart: actual vs our model vs baseline, ✓ caught / ✕ false alarm )

──────────────────────────────────────────────────────────────────────────────────────────
Error by horizon       1h      24h      7d
Our model              3.1%    6.4%     9.8%
Baseline               7.9%    14.8%    21.2%
```

**Event impact tab** — open two-column split separated by a vertical hairline (no nested cards).

```
Approved events                │  AADL installment campaign
                               │  Estimated +38% on Internet  (range +29% to +46%)
▌ AADL campaign       +38%     │
  Payday              +22%     │  ( Open-canvas chart: forecast WITH event dashed
  DZ–EG match         +15%     │    vs WITHOUT event dotted; shaded gap = effect )
  Back to school      +19%     │
                               │  What drives this forecast
                               │  Event               ██████████████  +38%
                               │  Payday week         █████  +14%
                               │  Day of week         ██  +6%
                               │  This is an estimate, not proven causation.
```

| ID | Feature |
|---|---|
| FC1 | **Timeline range scrubber** below filters: drag window or resize handles to pick any historical/forecast range, synced with chart, KPIs, and date dropdown; presets (`1h · 24h · 7d · 30d`) snap cleanly |
| FC2 | Bare `MetricRow` + open-canvas tall `ForecastChart` + channel toggle + sortable TanStack table; clicking a row highlights that timestamp on the chart |
| FC3 | Model quality: plain-language comparison headline, historical scrubber, bare 4-metric row, test-period chart with caught-peak / false-alarm markers, error matrix by horizon |
| FC4 | Event impact: hairline-split master/detail; "with vs without event" chart; impact always shown as an **estimate with a range** |
| FC5 | Factor bars ("What drives this forecast") directly on canvas; event bar in `#E1251B`, baseline factors in ink/slate |

---

### 5.3 Events — `/events`

Tabs: **Calendar · List · Approvals** (count badge). Header: category filter, bank filter, **[+ New event]** (`#E1251B` primary CTA).

**Calendar tab** — FullCalendar month view directly on canvas, clean 1px cell grid:
- Category icon + short title + confidence fill (`■` confirmed, `▨` estimated, `┆┆` proposed/pending).
- Day cells lightly tinted by expected volume; `#E1251B` left edge on peak-linked events.
- Legend sits quietly on one line below the calendar.

**List tab** — full-width TanStack data table directly on canvas (Title · Category · Dates · Channels · Impact · Confidence · Status · Source). Row click → `EventSheet`.

**Approvals tab** — one of the few places where a subtle surface panel (`--bg-subtle` + 1px border) is intentional, because each item is a discrete governance decision unit:

```
┌ Bank A · AADL installment campaign                                    ⏳ Pending approval ┐
│ Thu 17 Dec, 08:00–20:00 · Internet, Mobile · Expected impact high · Estimated             │
│ "Scheduled installment payment window for AADL subscribers."                              │
│                                                                                           │
│ If approved, forecast on Internet (+38% est.)    ▁▂▃▅█▇▄▂▁   (mini before/after sparkline)│
│                                                                                           │
│ Submitted by ops@bank-a.demo, 10 Dec 09:12                   [Reject…]   [Approve event]  │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

**New event & EventSheet** — right slide-over sheet (`480px`). Operator events publish directly → toast `"Event published"`. `EventSheet` shows details, impact estimate, mini chart, and history timeline.

| ID | Feature |
|---|---|
| EV1 | Month calendar: category icon chips, confidence fill styles, volume tint per day, `#E1251B` edge for peak-linked events |
| EV2 | List tab data table with filters |
| EV3 | Approvals queue with inline forecast preview; Reject opens a dialog with required comment; Approve is the `#E1251B` primary button |
| EV4 | On approve: panel collapses, toast `"Event approved. Forecast updated."`, badges clear, event appears on charts |
| EV5 | `EventSheet` with details, impact estimate, and audit history timeline |
| EV6 | New event sheet (operator global events publish directly) |
| EV7 | Pre-loaded Algerian calendar in mock data: paydays, Ramadan, Eid al-Fitr / al-Adha, school start, Mawlid, Yennayer, Independence Day, football matches |

---

### 5.4 Alerts — `/alerts`

Tabs: **Active · Acknowledged · Thresholds**. Header filters: severity, channel, horizon.

Instead of bulky rounded cards, active alerts use **open, hairline-divided rows with a crisp 3px left severity rail** — calmer to scan, zero visual noise:

```
Active alerts (2)                                    [All severities ▾] [All channels ▾]

▌ ● High · Expected volume peak                                      in 24h · Thu 17 14:00
▌   [Internet] · [AADL campaign]  →  Verify 3DS/OTP capacity with the acquiring bank;
▌                                     freeze gateway deployments during the window.
▌   ██████████████████████████▏░░░░  2 480 000 forecast / 2 000 000 threshold (+24%)
▌   Associated with approved AADL campaign (Bank A). 80% range: 2.21M – 2.74M.
▌                                                        [View on chart]   [Acknowledge]
───────────────────────────────────────────────────────────────────────────────────────────
▌ ● Medium · Expected volume peak                                     in 7d · Sun 20 11:00
▌   [Mobile] · [Payday]  →  Check mobile gateway queue depth ahead of morning payout.
▌   ███████████████████▏░░░░░░░░░░░  1 680 000 forecast / 1 500 000 threshold (+12%)
▌   Associated with monthly salary payout window. 80% range: 1.54M – 1.81M.
▌                                                        [View on chart]   [Acknowledge]
```

**Acknowledged tab** — same divided rows, muted ink, with `"Acknowledged by operator@satim.demo, 16 Dec 08:15"`.

**Thresholds tab** — open table per channel (Volume threshold, Surge %, Last change, `Edit`), with inline edit and live preview `"With these values, N alerts would fire."`

| ID | Feature |
|---|---|
| AL1 | Hairline-divided alert rows with 3px severity rail, `Channel + Event → Suggested check`, `ThresholdBar`, reason (as estimate), uncertainty range |
| AL2 | Acknowledge → row animates out to Acknowledged tab, toast, records actor/time |
| AL3 | `"View on chart"` → `/forecasts?channel=internet&focus=<peakAt>` (snaps scrubber to that window & highlights peak) |
| AL4 | Thresholds table per channel (volume + surge %), inline edit |
| AL5 | Live preview while editing: `"With these values, N alerts would fire."` |
| AL6 | Pulsing `#E1251B` dot on high-severity alerts (row + sidebar badge) |

Wording guardrail: always `"Expected volume peak"`, never `"overload"`; reasons say `"associated with"`, never `"caused by"`.

---

### 5.5 Audit log — `/audit`

Open full-width TanStack table directly on canvas. Filters: action type, actor, date range. Expandable rows reveal comment and before/after values; timestamps in monospace `tabular-nums`. (AU1)

---

### 5.6 Optional — Ops TV wall — `/wall`

Fullscreen, no sidebar, dark canvas (`#0B1324`), official `SATIM` red banner mark (`assets/logo-form.png` or `assets/images.jpg`) top-left, bare 56px KPIs directly on the dark background, open-canvas hero chart, rotating active alerts, Horizon ribbon at the bottom. Build only if time allows. (X1)

---

## 6. Demo flow, operator view

| Ribbon stop | What the operator sees |
|---|---|
| D−7 Declared | Events badge shows 1; AADL campaign appears in Approvals (pending, dashed chip on calendar) |
| D−6 Approved | Presenter clicks **Approve event** live → toast, chip turns solid, badge clears (moving to D−5 auto-approves if skipped) |
| D−5 Forecast updated | Overview + Forecasts charts show a new `#E1251B` peak zone on 17 Dec; Event impact tab shows +38% estimate |
| D−1 Peak alert | Alerts badge 1 with pulsing `#E1251B` dot; Overview left-rail `InsightNote` flags the peak with suggested check |
| Event day | Actual line drawn up to `"Now"`; Overview shows `"Actual vs forecast today: 94% accuracy"`; Model quality updated |

---

## 7. Copy & i18n

- Namespaces: `nav`, `demo`, `common`, `pages.overview`, `pages.forecasts`, `pages.events`, `pages.alerts`, `pages.audit`. Every visible string added to both `en.json` and `fr.json`.
- Direct single-line copy; active-verb CTAs (`"Approve event"`, `"Acknowledge"`, `"Save threshold"`); matching toasts (`"Event approved"`).
- Numbers and dates strictly via `next-intl` `useFormatter`.

---

## 8. Build order (UI)

1. Brand & shell: update `--brand-primary` to `#E1251B` (`#B51B13` / `#FFF1F0`), copy clean SATIM logos into `apps/web/public/brand/`, update sidebar mark + live badges + sentence-case labels, build Horizon ribbon, install shadcn components + `echarts-for-react` + FullCalendar + ReactBits `CountUp`.
2. Shared open-canvas primitives: `MetricRow`, `TimelineRangeScrubber`, `ForecastChart`, `InsightNote`, `FilterBar`, badges, `ThresholdBar`, `EventChip`, `EventSheet`, `EmptyState`.
3. Pages: Overview → Forecasts (with scrubber) → Alerts → Events → Audit log → (TV wall).

## 9. Out of scope (this phase)

Backend endpoints, DB, auth changes, bank pages, AI assistant UI, real ML output.

---

## 10. Gap assessment vs. `PROJECT.md` & official SATIM challenge PDFs

> Audited against `docs/PROJECT.md`, `docs/BACKEND_DASHBOARD_HANDOFF.md`, `4. DevFest challenge - SATIM_ TRANSACTION FORECAST.pdf` (14p), and `Transaction_Forecast_DevFest_Alger_2026.pdf` (8p + conceptual dashboard mockup).

### 10.1 What is now built in the Operator UI (frontend, mock-backed)

- **Overview (`/`)**: bare KPIs, channel/bank filters, active peak alerts (acknowledge + deep-link), upcoming events opening `EventSheet`, framed `1h / 24h / 7d` ECharts forecast, Event Day accuracy check, top-bar 5-step demo Horizon ribbon.
- **Forecasts (`/forecasts`)**: *Forecast* tab (`1h / 24h / 7d / Custom` + `TimelineRangeScrubber` + Channel Mix + sortable breakdown table with `All periods / Peaks only`), *Model quality* tab (historical scrubber, Actual vs. Model vs. Baseline chart with caught-peak & false-alarm markers, horizon error matrix), *Event impact* tab (master/detail, with-vs-without chart, driver bars, direct approve action).
- **Events (`/events`)**: FullCalendar *Calendar* view (category icons, confidence marks, volume load tinting), sortable *List* tab with category/bank/status filters, *Approvals* tab with inline before/after forecast preview + Reject-with-comment dialog + Approve CTA, `+ New event` slide-over form, and `EventSheet` with audit history.
- **Alerts (`/alerts`)**: *Active* / *Acknowledged* / *Thresholds* tabs, severity/channel/horizon filters, `ThresholdBar` + 80% prediction interval, `Acknowledge`, and inline editable per-channel thresholds with live `"N alerts would fire"` preview.
- **Audit log (`/audit`)**: filterable governance table (created, approved, rejected, acknowledged, threshold updated) with expandable Before/After + comment details.

### 10.2 Still missing inside the Operator UI

| Priority | Missing page or capability | Where the challenge PDF asks for it | Recommended addition |
|---|---|---|---|
| **High** | **Central Administration page (`/settings` or `/admin` — Banks, Accounts & Validation Rules)** | Feature 6 (p. 4): *"The central administration manages accounts, event categories, validation rules, thresholds, and access rights."* Conceptual mockup (FR PDF p. 7) also includes `Banques` and `Paramètres` in the Operator sidebar. | Add a clean **`/settings`** (or **`/admin`**) Operator page with 2 tabs: **(1) Member banks & accounts** (Bank A / Bank B list, roles `OPERATOR` / `BANK_ADMIN` / `BANK_USER`, indicative `capacity_tx_per_hour`, tenant isolation status) and **(2) Event categories & validation rules** (configure which categories auto-publish vs. require approval). |
| **High** | **`Africa/Algiers` (`UTC+01:00`) timezone formatting** | Hard technical constraint (PDF p. 6 & p. 8): fixed `UTC+01:00` all year, ISO 8601 `YYYY-MM-DDTHH:MM:SS+01:00`. Currently the UI formats mock dates in `UTC`. | Switch mock timestamps and `format.dateTime` calls to `timeZone: "Africa/Algiers"` (`+01:00`) across all charts, tables, and sheets. |
| **Medium** | **Unusual deviations & historical incident labels (`pic_inexpliqué`, `incident_baisse`, `maintenance`)** | Feature 1 (p. 3) & Edge cases (p. 11) + `BACKEND_DASHBOARD_HANDOFF.md`: detect *"expected peaks and unusual deviations from the usual level"* (actuals falling outside the 80% interval, downward drops, maintenance windows). | Add an **"Unusual deviation"** badge/marker on Forecasts charts & breakdown rows when an actual falls outside the 80% band, and surface `maintenance` / `incident_baisse` annotations on historical backtests. |
| **Medium** | **Edit existing event (modification traceability)** | Feature 3 (p. 3) & Security validation (p. 12): *"keeps a history of creations and modifications."* Currently create, approve, and reject are supported, but not editing an existing event. | Add an **Edit** toggle inside `EventSheet` (for Operator / owning Bank Admin) that appends an `"updated"` entry to event history and `/audit`. |
| **Medium** | **Multi-day peak grouping wording** | `BACKEND_DASHBOARD_HANDOFF.md`: distinguish *"Expected peaks on three consecutive days"* (≥1 flagged hour per day across 3 local days) vs. *"continuous three-day peak"* (uninterrupted 72h). | Add a summary banner/grouping helper on Alerts & Overview once real hourly backend alerts are wired. |
| **Low (Optional)** | **Ops TV Wall (`/wall`)** | Optional Advanced Feature (PDF p. 5 & FR PDF p. 8): fullscreen dark display for operations-room screens with large KPIs, hero curve, and active alerts. | Build `/wall` (no sidebar, `#0B1324` canvas, official `satim-banner-red.png`, 56px KPIs) only if time remains after Bank space, Backend, and AI Assistant. |

### 10.3 Missing outside the Operator UI (next project phases)

1. **Member Bank Space (`/bank-space`, mandatory — Feature 6):** Currently a placeholder. Needs a dedicated bank-facing workspace for `Bank A` and `Bank B` (`BANK_ADMIN` + read-only `BANK_USER`) with strict tenant isolation (`org_private` events invisible to peer banks), bank-scoped forecasts, event declaration status tracking, and bank-scoped alerts.
2. **AI Assistant UI (10% of rubric — Feature 5.6, decoupled):** Natural-language event drafting (`"AADL payment campaign around the 17th"` → structured draft pre-filling `NewEventSheet` for human review), plain-language alert summaries, and grounded platform Q&A drawer (`"What is the next expected peak?"`).
3. **Live Backend & ML Wiring (`apps/api` + `services/ml`):** Swap `mockDataSource` → `apiDataSource` against `docs/API_CONTRACT.md` and `docs/BACKEND_DASHBOARD_HANDOFF.md` (`BNK_01`/`BNK_02` mapping, `ECOMMERCE` ↔ `internet`, real `transactions_hourly_train.csv` model outputs, and `capacity_tx_per_hour` indicator if modeled).
4. **Optional `/login` screen:** Lightweight demo login gate (complementing the quick sidebar role switcher) if judges want to test named bank/operator login explicitly.

## 11. Current frontend coverage and remaining pages

Compared with [PROJECT.md](PROJECT.md) and *Transaction Forecast — DevFest Alger 2026*, sections 5.1–5.6, section 6, and the screen annex.

| Operator view | Coverage in the frontend |
|---|---|
| `/` Overview | Network forecast, peak triage, verification action, event drill-down, and the demo replay. |
| `/forecasts` Forecasts | Forecast, model quality, and event impact views with channel and bank filters, uncertainty, and paginated detail. Channel mix uses an interactive ECharts donut. Its total and segment breakdown use the same forecast horizon. |
| `/events` Events | Compact FullCalendar month view, filtered list, declarations, approvals, rejection comments, and event history. Calendar ranges use an exclusive end so multi-day events occupy the intended days. |
| `/alerts` Alerts | Active and acknowledged lists, threshold comparisons, local threshold editing, and an alert-count preview. |
| `/audit` Audit log | Filterable operator activity with expandable details. |

**Operator routes still missing.** The PDF’s central administration capabilities are only partially represented by thresholds and workflow controls. A dedicated administration view for bank accounts, access rights, event categories, and approval rules remains open. The wallboard in the screen annex remains an optional route.

**Remaining work within existing views.** Event editing with revision history, exact forecast focus from an alert, and the remaining gaps in §10.2 are still open. The optional AI assistant, full member-bank workspace, and live API/model integration remain separate project phases. The routes above run on synthetic demo data and browser-local workflow state.
