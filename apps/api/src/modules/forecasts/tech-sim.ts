/**
 * Technical load layer (tech-sim-v1), TypeScript port of services/ml/tech_sim.py.
 *
 * Load = forecast volume / (bank capacity x availability). P(load > 85 %) reads the forecast as
 * log-normal with the stored 80 % range. Latency and the technical error rate are SIMULATED from
 * load (queueing curve + an error curve fitted on the pack's real declines); no real technical
 * telemetry exists. The Python module is the validated reference (services/ml/tests); this port
 * drops its seeded noise so the API stays deterministic without the ML service.
 */
import type { AppChannelId } from '../../db/dataset-mapping';

export const SIMULATOR_VERSION = 'tech-sim-v1';
export const RISK_THETA = 0.85;
const P_HIGH = 0.3;
const P_MEDIUM = 0.1;
const PEAK_CUTOFF = 0.3;
const Z80 = 1.2815515655446004;
const QUEUE_K = 0.35;
const RHO_CAP = 0.98;
const ERROR_CAP = 0.6;
/** Fitted on the pack (services/ml/tech_sim_calibration.json). */
const ERROR_CURVE = { knee: 0.75, slope: 0.2082, base: 0.002 };
export const AVAILABILITY = { maintenance: 0.5, incident: 0.4 } as const;
/** p95 latency at zero load, ms (GAB, TPE, ECOMMERCE, MOBILE, GUICHET). */
const L0_MS: Record<AppChannelId, number> = { atm: 180, pos: 150, internet: 350, mobile: 250, cards: 200 };
/** Share of bill payments (deferrable) per bank and channel, measured on the pack. */
const BILL_PAYMENT_SHARE: Record<string, Partial<Record<AppChannelId, number>>> = {
  BNK_01: { internet: 0.4489, mobile: 0.3105 },
  BNK_02: { internet: 0.2785, mobile: 0.2233 },
  BNK_03: { internet: 0.4796, mobile: 0.2681 },
  BNK_04: { internet: 0.4461, mobile: 0.3053 },
  BNK_05: { internet: 0.2784, mobile: 0.2258 },
};

export type RiskLevel = 'low' | 'medium' | 'high';
export type WindowKind = keyof typeof AVAILABILITY;

export interface ChannelPoint {
  hour: number; // epoch ms, UTC hour start
  channel: AppChannelId;
  forecast: number;
  lower: number;
  upper: number;
  peakScore: number | null;
}

export interface MaintenanceWindow {
  eventId: string;
  title: string;
  kind: WindowKind;
  start: number;
  end: number;
}

export interface LoadPoint {
  hour: string;
  volume: number;
  lower: number;
  upper: number;
  effectiveCapacity: number;
  availability: number;
  load: number;
  loadLower: number;
  loadUpper: number;
  pOver: number;
  riskLevel: RiskLevel;
  p95Ms: number;
  techErrorRate: number;
}

export interface LoadSummary {
  maxLoad: number;
  peakHour: string | null;
  maxPOver: number;
  highHours: number;
  mediumHours: number;
  riskLevel: RiskLevel;
  firstRiskyHour: string | null;
}

/** Standard normal CDF (Abramowitz-Stegun 7.1.26, |error| < 1.5e-7). */
function normalCdf(z: number) {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

export function latencyFactor(load: number) {
  const rho = Math.min(Math.max(load, 0), RHO_CAP);
  return (1 + (QUEUE_K * rho) / (1 - rho)) * (load > 1 ? 1 + 2 * (load - 1) : 1);
}

export function techErrorRate(load: number) {
  const rate = ERROR_CURVE.base + ERROR_CURVE.slope * Math.max(0, load - ERROR_CURVE.knee) + (load > 1 ? 0.5 * (load - 1) : 0);
  return Math.min(Math.max(rate, 0), ERROR_CAP);
}

export function pOver(forecast: number, lower: number, upper: number, capacity: number, theta = RISK_THETA) {
  const f = Math.max(forecast, 1e-9);
  const sigma = Math.max((Math.log(Math.max(upper, 1e-9)) - Math.log(Math.max(lower, 1e-9))) / (2 * Z80), 1e-3);
  const z = (Math.log(Math.max(theta * capacity, 1e-9)) - Math.log(f)) / sigma;
  return Math.min(Math.max(1 - normalCdf(z), 0), 1);
}

export function riskLevel(p: number, peakActive: boolean): RiskLevel {
  if (p >= P_HIGH || (p >= P_MEDIUM && peakActive)) return 'high';
  return p >= P_MEDIUM ? 'medium' : 'low';
}

export function availabilityAt(hour: number, windows: MaintenanceWindow[]) {
  let factor = 1;
  for (const w of windows) {
    if (hour < w.end && hour + 3_600_000 > w.start) factor = Math.min(factor, AVAILABILITY[w.kind]);
  }
  return factor;
}

const round = (value: number, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;

export interface Levers {
  capacityMultiplier?: number;
  /** Share (0-1) of the bank's bill payments moved to off-peak hours. */
  deferBillShare?: number;
}

/** Per-hour load, risk and simulated metrics for one bank. Channel points are summed per hour. */
export function bankLoadCurve(
  points: ChannelPoint[],
  capacity: number,
  windows: MaintenanceWindow[],
  externalCode: string | null,
  levers: Levers = {},
): LoadPoint[] {
  const multiplier = levers.capacityMultiplier ?? 1;
  const bill = BILL_PAYMENT_SHARE[externalCode ?? ''] ?? {};
  const byHour = new Map<number, ChannelPoint[]>();
  for (const pt of points) byHour.set(pt.hour, [...(byHour.get(pt.hour) ?? []), pt]);

  return [...byHour.entries()].sort(([a], [b]) => a - b).map(([hour, rows]) => {
    let volume = 0;
    let lower = 0;
    let upper = 0;
    let latencyWeighted = 0;
    let main: ChannelPoint | null = null;
    for (const row of rows) {
      const scale = 1 - (levers.deferBillShare ?? 0) * (bill[row.channel] ?? 0);
      volume += row.forecast * scale;
      lower += row.lower * scale;
      upper += row.upper * scale;
      latencyWeighted += row.forecast * scale * L0_MS[row.channel];
      if (!main || row.forecast > main.forecast) main = row;
    }
    const availability = availabilityAt(hour, windows);
    const effectiveCapacity = capacity * availability * multiplier;
    const load = volume / effectiveCapacity;
    const p = pOver(volume, lower, upper, effectiveCapacity);
    const l0 = volume > 0 ? latencyWeighted / volume : 220;
    return {
      hour: new Date(hour).toISOString(),
      volume: Math.round(volume),
      lower: Math.round(lower),
      upper: Math.round(upper),
      effectiveCapacity: Math.round(effectiveCapacity),
      availability,
      load: round(load),
      loadLower: round(lower / effectiveCapacity),
      loadUpper: round(upper / effectiveCapacity),
      pOver: round(p),
      riskLevel: riskLevel(p, (main?.peakScore ?? 0) >= PEAK_CUTOFF),
      p95Ms: Math.round(l0 * latencyFactor(load)),
      techErrorRate: round(techErrorRate(load), 4),
    };
  });
}

export function summarize(curve: LoadPoint[]): LoadSummary {
  const peak = curve.reduce<LoadPoint | null>((best, pt) => (!best || pt.load > best.load ? pt : best), null);
  const high = curve.filter((pt) => pt.riskLevel === 'high').length;
  const medium = curve.filter((pt) => pt.riskLevel === 'medium').length;
  return {
    maxLoad: peak?.load ?? 0,
    peakHour: peak?.hour ?? null,
    maxPOver: curve.reduce((max, pt) => Math.max(max, pt.pOver), 0),
    highHours: high,
    mediumHours: medium,
    riskLevel: high > 0 ? 'high' : medium > 0 ? 'medium' : 'low',
    firstRiskyHour: curve.find((pt) => pt.riskLevel !== 'low')?.hour ?? null,
  };
}

export type SuggestionKind = 'move_maintenance' | 'defer_bill_payments' | 'scale_out';

export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  bankId: string;
  params: Record<string, string | number | null>;
  before: LoadSummary;
  after: LoadSummary;
  /** False when the option was simulated but does not lower the risk on its own. */
  effective: boolean;
}

/**
 * Candidate mitigations for one bank, each re-run through the simulator (before/after).
 * Every candidate is returned with `effective` (it lowers the risk level or the high-risk
 * hours), best first. Deterministic: the AI explains these, it never invents them.
 */
export function suggestMitigations(
  bankId: string,
  points: ChannelPoint[],
  capacity: number,
  windows: MaintenanceWindow[],
  externalCode: string | null,
): Suggestion[] {
  const baseCurve = bankLoadCurve(points, capacity, windows, externalCode);
  const before = summarize(baseCurve);
  if (before.riskLevel === 'low') return [];
  const risky = new Set(baseCurve.filter((pt) => pt.riskLevel !== 'low').map((pt) => Date.parse(pt.hour)));
  const hourly = new Map(baseCurve.map((pt) => [Date.parse(pt.hour), pt.volume]));
  const candidates: Suggestion[] = [];

  // 1. Move a maintenance window that overlaps risky hours to the quietest slot of the same
  // Algiers day (or of the horizon when that day has no free slot).
  for (const w of windows) {
    if (w.kind !== 'maintenance' || ![...risky].some((h) => h < w.end && h + 3_600_000 > w.start)) continue;
    const length = w.end - w.start;
    const slots = Math.ceil(length / 3_600_000);
    const day = (ms: number) => new Date(ms + 3_600_000).toISOString().slice(0, 10);
    const sameDay = [...hourly.keys()].filter((h) => day(h) === day(w.start));
    let bestStart: number | null = null;
    let bestVolume = Infinity;
    for (const start of sameDay.length > slots ? sameDay : [...hourly.keys()]) {
      if (start < w.end && start + length > w.start) continue;
      let sum = 0;
      let complete = true;
      for (let i = 0; i < slots; i += 1) {
        const v = hourly.get(start + i * 3_600_000);
        if (v === undefined) { complete = false; break; }
        sum += v;
      }
      if (complete && sum < bestVolume) { bestVolume = sum; bestStart = start; }
    }
    if (bestStart === null) continue;
    const moved = windows.map((x) => (x === w ? { ...x, start: bestStart!, end: bestStart! + length } : x));
    candidates.push({
      id: `move:${w.eventId}`,
      kind: 'move_maintenance',
      bankId,
      params: { eventId: w.eventId, title: w.title, from: new Date(w.start).toISOString(), to: new Date(bestStart).toISOString(), hours: slots },
      before,
      effective: false,
      after: summarize(bankLoadCurve(points, capacity, moved, externalCode)),
    });
  }

  // 2. Spread part of the bill payments (reminders, scheduled batches) to off-peak hours.
  if (BILL_PAYMENT_SHARE[externalCode ?? '']) {
    candidates.push({
      id: 'defer:50',
      kind: 'defer_bill_payments',
      bankId,
      params: { deferPct: 50 },
      before,
      effective: false,
      after: summarize(bankLoadCurve(points, capacity, windows, externalCode, { deferBillShare: 0.5 })),
    });
  }

  // 3. Temporary extra capacity (standby node / priority routing).
  candidates.push({
    id: 'scale:1.25',
    kind: 'scale_out',
    bankId,
    params: { capacityPct: 25 },
    before,
    effective: false,
    after: summarize(bankLoadCurve(points, capacity, windows, externalCode, { capacityMultiplier: 1.25 })),
  });

  const rank = { low: 0, medium: 1, high: 2 } as const;
  for (const c of candidates) {
    c.effective = rank[c.after.riskLevel] < rank[before.riskLevel] || c.after.highHours < before.highHours;
  }
  return candidates
    .sort((a, b) => Number(b.effective) - Number(a.effective)
      || rank[a.after.riskLevel] - rank[b.after.riskLevel]
      || a.after.highHours + a.after.mediumHours - (b.after.highHours + b.after.mediumHours)
      || a.after.maxPOver - b.after.maxPOver);
}
