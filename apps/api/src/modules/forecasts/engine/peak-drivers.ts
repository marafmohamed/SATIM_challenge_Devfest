import type { PeakDriver } from '../../../db/schema';

/**
 * Stable keys for "why is this hour a peak". The ML service names its TreeSHAP
 * groups in English (services/ml/inference.py `_feature_group`); the fallback
 * engine uses its own names. Both map here so callers never match on prose.
 */
export const PEAK_REASON_KEYS = [
  'payday',
  'event_history',
  'after_event',
  'event_window',
  'event_activity',
  'calendar',
  'declared',
  'time_of_day',
  'monthly',
  'typical_traffic',
  'recent_history',
  'bank_channel',
  'lead_time',
  'other',
] as const;
export type PeakReasonKey = (typeof PEAK_REASON_KEYS)[number];

/** Plain English labels for the assistant (the web uses its own EN/FR messages). */
export const PEAK_REASON_LABELS: Record<PeakReasonKey, string> = {
  payday: 'payday and pension payouts',
  event_history: 'how often this event type caused peaks before',
  after_event: 'the hours just after an event (e.g. a match ending)',
  event_window: 'the position inside the event window',
  event_activity: 'the active event type, its impact and overlaps',
  calendar: 'other calendar events',
  declared: 'bank-declared events',
  time_of_day: 'the weekday and time of day',
  monthly: 'monthly calendar patterns (e.g. month end)',
  typical_traffic: 'typical weekly traffic',
  recent_history: 'recent transaction history',
  bank_channel: 'the bank and payment channel',
  lead_time: 'the forecast lead time',
  other: 'other model inputs',
};

/** Reasons that say nothing a user can act on. */
const NOT_ACTIONABLE = new Set<PeakReasonKey>(['bank_channel', 'lead_time', 'other']);

const ML_GROUPS: Record<string, PeakReasonKey> = {
  'past label rate of the active event type': 'event_history',
  'hours just after an event (e.g. match end)': 'after_event',
  'position inside the event window': 'event_window',
  'active event type, impact and overlap': 'event_activity',
  'payday and pension events': 'payday',
  'calendar event activity': 'calendar',
  'bank-declared events': 'declared',
  'weekday and time of day': 'time_of_day',
  'monthly calendar patterns': 'monthly',
  'typical weekly traffic': 'typical_traffic',
  'recent transaction history': 'recent_history',
  'bank and payment channel': 'bank_channel',
  'forecast lead time': 'lead_time',
  'other model inputs': 'other',
};

export function driverKey(name: string): PeakReasonKey {
  const label = name.trim().toLowerCase();
  const known = ML_GROUPS[label];
  if (known) return known;
  // Fallback engine vocabulary (deterministic-fallback.engine.ts).
  if (label.startsWith('active event:')) {
    return /payday|pension|salary/.test(label) ? 'payday' : 'event_activity';
  }
  if (label.startsWith('event impact')) return 'event_window';
  if (label.includes('intraday') || label.includes('weekday')) return 'time_of_day';
  if (label.includes('trend')) return 'recent_history';
  return 'other';
}

/**
 * The strongest actionable reasons across a set of peak hours: positive points
 * summed per key, largest first.
 */
export function topReasons(driverSets: Array<PeakDriver[] | null | undefined>, limit = 2): PeakReasonKey[] {
  const totals = new Map<PeakReasonKey, number>();
  for (const drivers of driverSets) {
    for (const driver of drivers ?? []) {
      if (!(driver.points > 0)) continue;
      const key = driverKey(driver.name);
      if (NOT_ACTIONABLE.has(key)) continue;
      totals.set(key, (totals.get(key) ?? 0) + driver.points);
    }
  }
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key]) => key);
}
