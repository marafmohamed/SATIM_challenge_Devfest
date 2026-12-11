# DESIGN.md — Transaction Forecast

> **Living Guide:** This design spec is a working guide for AI agents and will evolve iteratively throughout the hackathon. Check `docs/design-references/` for visual layout references before building new screens.

## 1. Visual Theme & Atmosphere
- **Identity:** Modern Algerian electronic-payment operations console inspired by SATIM's red-and-white visual identity.
- **Feel:** Clean, sharp, and alive—calm high-clarity workspace for data and tables, paired with subtle motion and bold typography on KPIs, active alerts, and peak highlights so the app feels modern rather than flat.
- **Primary mode:** High-contrast light workspace paired with a deep dark navigation sidebar (optional dark mode for Ops/TV Wall display).

## 2. Color Palette & Roles
| Role | Token | Hex | Usage |
| :--- | :--- | :--- | :--- |
| Primary Brand | `--brand-primary` | `#E1251B` | Official SATIM red — primary CTAs, active indicators, critical peak markers |
| Brand Dark | `--brand-dark` | `#B51B13` | Hover/pressed states, high-emphasis accents |
| Brand Tint | `--brand-tint` | `#FFF1F0` | Subtle alert/peak callout backgrounds |
| Sidebar Surface | `--sidebar-bg` | `#0B1324` | Fixed left navigation rail |
| Canvas Background | `--bg-canvas` | `#FBFBFB` | Main workspace background (subtle light gray; cards sit in pure `#FFFFFF`) |
| Subtle Surface | `--bg-subtle` | `#F8FAFC` | Unified KPI strip, table header/zebra rows |
| Border | `--border-default` | `#E2E8F0` | Crisp `1px` dividers and input borders |
| Text Primary | `--text-primary` | `#0F172A` | Headings, KPI figures, body text |
| Text Muted | `--text-muted` | `#475569` | Axis labels, timestamps, metadata |
| Status Warning | `--status-warn` | `#D97706` | Medium-priority alerts, pending approvals |
| Status Success | `--status-ok` | `#16A34A` | Approved events, normal system status |

## 3. Typography Rules
- **Font Family:** Clean geometric sans-serif (`Inter` or `Plus Jakarta Sans`) for UI; monospace (`JetBrains Mono`) only for technical IDs or timestamps.
- **Large, confident scale:** Use generous sizing for page titles (`28px–32px`, `font-bold`) and hero KPI figures (`24px–32px`, `font-bold`, `tabular-nums`) so numbers read effortlessly from a distance.
- **Copy rule:** Write direct, concise labels and sentences. Avoid `title + redundant subtext` pairs when one clear line communicates the meaning.

## 4. Component Stylings
- **Base primitives:** Build on `shadcn/ui` components (buttons, dialogs, drawers, tabs, selects, badges) styled with the tokens above.
- **Icons:** Use **Heroicons** (`@heroicons/react`, outline for nav/actions, solid for status badges). Do not mix in Lucide icons.
- **KPI Strip:** Prefer bare figures directly on the canvas (separated by whitespace and scale, with subtle dotted-underline labels for tooltips) over grids of bordered cards. Reserve subtle containers (`--bg-subtle` or `1px` hairline) only for discrete actionable units like pending approvals or modals.
- **Charts:** Use Apache ECharts or ApexCharts with clean horizontal gridlines, clear solid (Actual) vs. dashed (Forecast) series, shaded peak zones, and rich floating tooltips.
- **AI conversation (Declare event sheet):** user messages sit right-aligned in white bubbles with a 1px border; agent replies are plain text with a small red sparkles icon, no bubble. The thread scrolls within the AI panel, and the input keeps the `AiButton` as its send action.
- **Ask AI assistant (navbar):** same conversation pattern in a non-modal right sheet. Under an agent reply: small secondary `Badge`s for the tools used, outline `Badge`s with a book icon for knowledge sources, and outline buttons with an arrow for suggested pages. Status lines (draft discarded, submitted) are centered muted text. When the agent prepares an event, the Declare event sheet opens **next to** the chat on large screens (non-modal, its own AI box hidden), so the user can keep chatting while reviewing the form. Chats are saved in the browser per account: two ghost icon buttons in the sheet header open the history (search, then one row per chat with its time and a delete button on hover) and start a new chat.
- **Timing check (Declare event form):** a bordered `surface-subtle` panel under the channels with a one-line hint and a small `AiButton` ("Check timing"). Results: one line for the chosen window (peak hours, per channel, overlapping events), up to two suggestion rows (date range, secondary `Badge` with peak hours, outline "Use this window" button that only changes the dates), a muted line under the chosen window naming the model's main reasons ("Busy because of: …"), and a muted footnote saying it is a hypothetical estimate, which engine produced it, and that nothing is saved.
- **Brand assets:** Official SATIM marks live in `assets/` (to be served from `apps/web/public/brand/`): use the square red tile (`images.jpg`) or circular `S` mark in the dark sidebar, and the transparent lockup (`logo.png`) on light surfaces or reports.

## 5. Layout Principles
- **App Shell:** Fixed dark left sidebar (`240px`) with a workspace switcher and sectioned navigation. The switcher groups roles under SATIM, Bank A, and Bank B, and marks the active role with a check.
- **Page Header:** Bold page title on the left and compact filters on the right (`Channel / Bank`, `Date Range`). The top bar uses a shadcn Select for language selection.
- **Sub-Navigation:** Clean underlined tabs directly below the title when a page has sub-views.
- **Hero + Drill-Down Flow:** Place the main time-series chart with a top-right segmented horizon toggle (`1h | 24h | 7d`) above a drill-down table or event/alert list anchored directly underneath.
- **Forecast Breakdown:** Paginate by period and respect the forecast’s horizon, channel, and bank scope. Allow users to narrow the table to expected peaks or periods that overlap a visible event category.
- **Events:** Use the same bordered table as Forecasts, with one row per event. Keep the status visible on phones and move dates and bank scope beneath the event name.
- **Long Details:** Preview event descriptions, audit comments, and alert explanations in two lines when they overflow. Let users expand them in place and keep suggested verification actions visible.
- **Overview:** Lead with the highest-priority active volume alert and its verification action. Follow with the 24-hour forecast, active alert count, and pending approval count. Keep the chart and associated event below this summary and link to dedicated views for the full lists.
- **Motion:** Use a single brief viewport reveal for the secondary Overview content, a hover-only outline on primary actions, and a soft light sweep on chart placeholders during loading. Respect reduced motion. Hover nudges sidebar rows, and the current page has the only persistent highlight.

## 6. Depth & Elevation
- Keep the workspace mostly flat: rely on whitespace, subtle surface contrast (`#FFFFFF` vs `#F8FAFC`), and crisp `1px` borders.
- Reserve soft shadows (`shadow-md` / `shadow-lg`) strictly for floating chart tooltips, dropdowns, modals, and drawers.

## 7. Do's and Don'ts
- **Do:** Use `tabular-nums` on every transaction volume, percentage, and timestamp.
- **Do:** Keep SATIM crimson focused on primary actions, active states, and critical peaks so it carries real visual weight.
- **Do:** Check `docs/design-references/` for spacing, density, and visual hierarchy cues.
- **Don't:** Add decorative gradients, glassmorphism, neon glows, or unnecessary subtext under every heading.
- **Don't:** Use colored left/side accent borders, strokes, or edge bars on any card, alert, label, chip, row, or nav item. Use clean dots, badges, or uniform 1px borders instead.
- **Don't:** Reinvent tables, dropdowns, date pickers, or tooltips when `shadcn/ui` or the chart library already provides them.
- **Don't:** Hardcode English or French text—every visible string belongs in `next-intl` translation files.

## 8. Responsive Behavior
- **Primary target:** Desktop (`1280px–1920px`) and operations-room TV display (`1920px+`, larger KPIs and hidden sidebar toggle).
- **Tablet/Small screens:** Collapse the left sidebar into a slide-over drawer and wrap KPI strip items cleanly into 2 columns.

## 9. Agent Prompt Guide
When creating or updating any screen:
1. Reuse existing components from `apps/web/src/components` and `shadcn/ui` before creating new ones.
2. Follow the App Shell + flat KPI strip + hero chart + drill-down table rhythm from `docs/design-references/`.
3. Keep copy short and direct (no filler subtitles) and add keys to both `messages/en.json` and `messages/fr.json`.
