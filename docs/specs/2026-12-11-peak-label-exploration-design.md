# Peak-label exploration and data-quality report

## Purpose

Help us understand how hourly transaction volumes change around known peak,
decrease, incident, and maintenance windows, and identify preparation needed
before forecasting. This is local exploration of the synthetic challenge pack.

## Approaches

- **Python script producing a standalone HTML report (proposed):** rerunnable
  from the terminal, opens in a browser, and supports a label selector and
  charts without requiring a web server. Use existing pandas and NumPy;
  embed chart rendering in the report so no CDN or chart-library installation
  is required.
- **Notebook:** useful for editing analysis interactively, but adds notebook
  tooling and makes rerunning the whole exploration less direct.

The user asked for a script; the proposed implementation uses the first option.
The user approved this design on 2026-12-11 and requested implementation.

## Script and outputs

- Add `scripts/explore_peak_labels.py`, with data-directory, output-directory,
  label-selection, and context-window arguments. Default to all provided labels
  with 48 hours of context on each side.
- Write a standalone HTML report, machine-readable quality summary, and
  label-level summary CSV under `output/peak-exploration/` by default.
- Keep raw dataset files unchanged. Do not commit data or generated reports.
- Document the command and the existing Python dependencies in the README.

## Label visualization

- Aggregate transaction types to one bank/channel/hour, or sum all banks for
  national labels. Explain that a national label does not prove each bank peaked.
- Show observed hourly authorization counts, the label's shaded interval, and
  a same-hour-seven-days-earlier comparison. This comparison is descriptive;
  it does not prove event causality or define an official peak threshold.
  For national comparisons, flag changing active-bank coverage across launches
  rather than presenting a change in composition as like-for-like growth.
- Show the label type, associated event title when present, bank, channel,
  interval, missing-data markers, and summaries for the selected window.
- Display all label types accurately: a maintenance/decrease label is not
  automatically an upward peak. An unlabeled hour is not automatically normal.
- Define overlap using half-open hourly intervals and report partial boundary
  hours. The CSVs do not explicitly specify inclusive/exclusive end semantics;
  document this analysis convention.
- Never join events to transactions in a way that multiplies transaction totals.

## Conservative preparation for exploration

- Report exact duplicate exports separately from conflicting rows sharing
  `(timestamp_hour, bank_id, channel, tx_type)`.
- Remove only exact duplicate exports in the derived view. Treat conflicting
  duplicate keys as unresolved, not as additional volume or an arbitrary winner.
- Keep missing observations missing; do not substitute zero. Flag incomplete
  hourly totals and gaps so incomplete sums cannot look like real decreases.
- Respect bank/channel launch dates. Distinguish unavailable prelaunch periods
  from missing observations after launch.
- Retain observed anomalies for inspection. Do not automatically remove peaks,
  maintenance periods, or incidents as outliers.
- Preserve ISO 8601 timestamps in fixed UTC+01:00.

## Quality checks and training guidance

- Audit missing fields/measurements, exact and conflicting duplicates, timestamp
  format/alignment, negative/nonintegral counts, accepted/refused reconciliation,
  amount validity, channel/type combinations, hourly coverage, and prelaunch data.
- Audit ID links, event/label interval validity, channels, validation metadata,
  and available event history. Surface issues without rewriting source files.
- Explain useful candidate features: hour/day/week patterns, lagged volumes,
  past-only rolling summaries, launch age/availability, and authorized event
  category/timing/impact. These are preparation suggestions, not model training.
- Explain leakage risks: future peak labels, future transaction values, and
  declaration/validation/impact changes unknown at forecast creation time.
  Peak labels are retrospective evaluation annotations, not future predictors.
- No model training, event publication, operational decisions, or shared hosting.

## Verification

Run against the provided pack; manually reconcile a known bank/channel/hour,
check a national label and a partial-hour label, inspect the generated chart,
and check missing/conflicting observations remain visible rather than zero-filled.
Use small focused fixture checks where needed for aggregation and interval rules.

## Preliminary read-only audit of the supplied pack

- 772,826 raw transaction rows; 386 are exact duplicate exports. No conflicting
  values were found for duplicate transaction keys after exact deduplication.
- 2,501 rows have all four measures missing. These affect 1,186 distinct
  bank/channel/hour totals, so an ordinary sum that skips missing values would
  produce incomplete totals that can resemble declines.
- All expected hourly channel/type rows exist after launch. BNK_02 MOBILE starts
  on 2025-05-15; BNK_05 ECOMMERCE starts on 2025-09-01. Their earlier absence is
  structural, not missing measurements.
- No negative measures, fractional counts, non-hourly transaction timestamps,
  prelaunch rows, or complete-row count-reconciliation failures were found.
- 152 labels: 112 event peaks, 11 event decreases, 4 unexplained peaks,
  12 downward incidents, and 13 maintenance windows. 73 have national scope;
  32 have no linked event and 35 have a partial-hour boundary.
- Seven labels extend beyond their linked calendar event's interval. Such
  differences can describe delayed effects; flag for inspection rather than
  automatically clipping labels or treating the difference as an error.
- The earlier reference audit found no broken bank, user, or event references.

These are observations about this pack, not assumptions to hard-code into the
script. The script should calculate its checks each time it runs.

## Implementation checklist

1. [x] Implement conservative hourly aggregation and reusable data-quality checks.
2. [x] Build selectable label charts and descriptive comparisons in a standalone HTML report.
3. [x] Export quality JSON and label-summary CSV; document usage and ignore generated data.
4. [x] Check aggregation/interval edge cases, run the full dataset, and inspect the report.

Verification completed: all 152 labels rendered; nine focused aggregation and
interval tests passed. Headless Chrome checks covered all five label types,
national and maintenance windows, label switching, hover inspection, and narrow
viewports, with no browser errors. The known BNK_01 ECOMMERCE hour on
2025-02-10T09:00:00+01:00 reconciled to 1,150 authorizations. Desktop and maintenance
screenshots were visually inspected. The generated reports and local browser-test
dependencies are ignored outputs, not part of the source deliverable.
