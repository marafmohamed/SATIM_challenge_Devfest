/**
 * Africa/Algiers is UTC+01:00 all year (no daylight saving time), so a
 * constant offset is safe. Matches `PAYMENT_TIME_OFFSET` in apps/web.
 */
export const ALGIERS_OFFSET = '+01:00';
const OFFSET_MS = 60 * 60 * 1000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function shifted(date: Date): Date {
  return new Date(date.getTime() + OFFSET_MS);
}

/** `YYYY-MM-DD` in Algiers for the given instant. */
export function algiersDate(date: Date = new Date()): string {
  return shifted(date).toISOString().slice(0, 10);
}

/** `HH:mm` in Algiers for the given instant. */
export function algiersTime(date: Date = new Date()): string {
  return shifted(date).toISOString().slice(11, 16);
}

export function algiersWeekday(date: Date = new Date()): string {
  return WEEKDAYS[shifted(date).getUTCDay()];
}

/** True when `value` is a real calendar date in `YYYY-MM-DD` form. */
export function isLocalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** True when `value` is a valid `HH:mm` time. */
export function isLocalTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** Builds an ISO 8601 timestamp with the Algiers offset. */
export function toAlgiersIso(date: string, time: string): string {
  return `${date}T${time}:00${ALGIERS_OFFSET}`;
}

/** `Weekday YYYY-MM-DD` lines for the next `days` days, starting today. */
export function algiersCalendar(now: Date = new Date(), days = 14): string[] {
  const lines: string[] = [];
  for (let index = 0; index < days; index += 1) {
    const day = new Date(now.getTime() + index * 24 * OFFSET_MS);
    lines.push(`${algiersWeekday(day)} ${algiersDate(day)}`);
  }
  return lines;
}

/** A UTC ISO 8601 instant as produced by `Date.toISOString()` (`…Z`). */
const UTC_ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/**
 * Rewrites a UTC instant (`2026-10-31T23:00:00.000Z`) as the same instant in
 * Africa/Algiers (`2026-11-01T00:00:00.000+01:00`), as the challenge spec
 * requires for every timestamp. Any other value is returned unchanged.
 */
export function toAlgiersInstant(value: string): string {
  if (!UTC_ISO_INSTANT.test(value)) return value;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value;
  return `${new Date(ms + OFFSET_MS).toISOString().slice(0, -1)}${ALGIERS_OFFSET}`;
}

/** `JSON.stringify` replacer: every UTC instant leaves the API in Algiers time. */
export function algiersJsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'string' ? toAlgiersInstant(value) : value;
}
