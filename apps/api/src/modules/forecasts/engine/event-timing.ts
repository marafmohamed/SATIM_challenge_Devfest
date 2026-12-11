/**
 * Timing check for an event draft: which nearby windows would carry fewer
 * expected volume peaks? Pure helpers (candidates and ranking); the engine
 * runs live in ForecastRefreshService.checkEventTiming.
 */

import type { PeakReasonKey } from './peak-drivers';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Algiers is UTC+1 all year (no DST). */
const ALGIERS_OFFSET_MS = HOUR_MS;

export const TIMING_DAY_SHIFTS = [-3, -2, -1, 1, 2, 3] as const;
/** Local start hours tried on the chosen day, for events of 12 h or less. */
export const TIMING_SLOT_HOURS = [8, 13, 18] as const;
export const TIMING_MAX_DURATION_MS = 7 * DAY_MS;
/** Hours scored on each side of a window (ramp-up and shoulders). */
export const TIMING_PAD_HOURS = 2;
export const TIMING_MAX_SUGGESTIONS = 2;
/** A check that runs longer answers "unavailable" instead of hanging on a slow model. */
export const TIMING_BUDGET_MS = 15_000;
/**
 * Engine calls in flight at once. The ML service is fastest one call at a time
 * (parallel calls contend on the same LightGBM models and can crash it), so the
 * default is 1; raise TIMING_ENGINE_CONCURRENCY only for a service that scales out.
 */
export const TIMING_CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.TIMING_ENGINE_CONCURRENCY) || 1));
/** Longest span one engine call may cover (the ML service accepts up to 336 h). */
export const TIMING_MAX_SPAN_HOURS = 336;

export interface TimingWindow {
  startAt: Date;
  endAt: Date;
}

export interface TimingWindowScore {
  startAt: string;
  endAt: string;
  /** Channel-hours flagged as expected volume peaks with the event in this window. */
  peakHours: number;
  /** Of those, the ones that are not peaks without the event: peaks the event would add. */
  newPeakHours: number;
  peakHoursByChannel: Record<string, number>;
  maxPeakScore: number;
  /** Other eligible events overlapping the window on the same channels. */
  overlapping: string[];
  /** Strongest model reasons behind this window's peak hours (stable keys). */
  reasons: PeakReasonKey[];
}

export interface TimingCheckResult {
  original: TimingWindowScore;
  suggestions: TimingWindowScore[];
  candidatesChecked: number;
  bankIds: string[];
  channels: string[];
  modelVersion: string;
  /** Which engine scored every window: the served model or the built-in fallback. */
  engine: 'model' | 'fallback';
  /** What-if runs only: nothing is stored and no alert is raised. */
  hypothetical: true;
}

/**
 * The same duration moved by a few days, plus morning / afternoon / evening
 * starts on the chosen day for short events. Windows starting before
 * `earliestStart` are dropped.
 */
export function timingCandidates(original: TimingWindow, earliestStart: number): TimingWindow[] {
  const duration = original.endAt.getTime() - original.startAt.getTime();
  const start = original.startAt.getTime();
  const seen = new Set<number>([start]);
  const out: TimingWindow[] = [];
  const add = (startMs: number) => {
    if (seen.has(startMs) || startMs < earliestStart) return;
    seen.add(startMs);
    out.push({ startAt: new Date(startMs), endAt: new Date(startMs + duration) });
  };

  if (duration <= 12 * HOUR_MS) {
    const localMidnight = Math.floor((start + ALGIERS_OFFSET_MS) / DAY_MS) * DAY_MS - ALGIERS_OFFSET_MS;
    for (const hour of TIMING_SLOT_HOURS) {
      const slotStart = localMidnight + hour * HOUR_MS;
      // Stay within the day: a window that is quiet only because it runs overnight is no suggestion.
      if (slotStart + duration <= localMidnight + DAY_MS) add(slotStart);
    }
  }
  for (const days of TIMING_DAY_SHIFTS) add(start + days * DAY_MS);
  return out;
}

/** Fewer peaks first, then fewer event-made peaks, then a lower peak score, then closer to the chosen date. */
export function compareTiming(a: TimingWindowScore, b: TimingWindowScore, originalStart: number) {
  return (
    a.peakHours - b.peakHours ||
    a.newPeakHours - b.newPeakHours ||
    a.maxPeakScore - b.maxPeakScore ||
    Math.abs(Date.parse(a.startAt) - originalStart) - Math.abs(Date.parse(b.startAt) - originalStart)
  );
}

/**
 * A suggestion must be clearly quieter: at least 2 fewer peak hours and a quarter
 * fewer than the chosen window. Smaller differences are within the model's noise.
 */
export function isClearlyBetter(candidate: TimingWindowScore, original: TimingWindowScore) {
  const fewer = original.peakHours - candidate.peakHours;
  return fewer >= Math.max(2, Math.ceil(original.peakHours * 0.25));
}

export function pickSuggestions(original: TimingWindowScore, candidates: TimingWindowScore[]) {
  const originalStart = Date.parse(original.startAt);
  return candidates
    .filter((candidate) => isClearlyBetter(candidate, original))
    .sort((a, b) => compareTiming(a, b, originalStart))
    .slice(0, TIMING_MAX_SUGGESTIONS);
}

export class TimingBudgetExceeded extends Error {}

/**
 * Runs tasks with at most `limit` in flight and gives up once `deadline` passes
 * (calls already started finish in the background; their results are ignored).
 */
export async function runWithinBudget<T>(
  tasks: Array<() => Promise<T>>,
  limit: number,
  deadline: number,
): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      if (Date.now() > deadline) throw new TimingBudgetExceeded();
      const index = next++;
      results[index] = await tasks[index]();
    }
  };
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimingBudgetExceeded()), Math.max(0, deadline - Date.now()));
  });
  try {
    await Promise.race([
      Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker)),
      expired,
    ]);
  } finally {
    clearTimeout(timer);
  }
  return results;
}
