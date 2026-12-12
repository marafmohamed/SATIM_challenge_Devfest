import { Injectable } from '@nestjs/common';
import {
  estimatedLiftForEvent,
  type AppBankId,
  type AppChannelId,
} from '../../../db/dataset-mapping';
import type { PeakDriver } from '../../../db/schema';
import type {
  EligibleEngineEvent,
  EngineForecastPoint,
  EnginePredictRequest,
  EnginePredictResponse,
  ForecastEnginePort,
} from './forecast-engine.port';

const HOUR_MS = 3_600_000;

export const BANK_CHANNEL_HOURLY_CUTOFF: Record<AppBankId, Record<AppChannelId, number>> = {
  bank_a: { atm: 7_850, mobile: 1_850, internet: 1_380, pos: 670, cards: 630 },
  bank_b: { atm: 1_820, mobile: 1_900, internet: 1_580, pos: 670, cards: 110 },
  bank_c: { atm: 16_300, mobile: 7_680, internet: 3_600, pos: 290, cards: 205 },
  bank_d: { atm: 4_620, mobile: 960, internet: 780, pos: 475, cards: 380 },
  bank_e: { atm: 980, mobile: 715, internet: 915, pos: 355, cards: 65 },
};

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

function deterministicJitter(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export function regionMatchesBank(scopeRegion: string, bankRegions: string[]): boolean {
  const lower = (scopeRegion || 'national').toLowerCase();
  // Whole words: 'ouest' must not match 'est'.
  const words = new Set(lower.split(/[^\p{L}]+/u));
  if (!lower || lower === 'national') return true;
  const regions = bankRegions.map((r) => r.toLowerCase());
  if (words.has('centre') && regions.includes('centre')) return true;
  if (words.has('ouest') && regions.includes('ouest')) return true;
  if (words.has('est') && regions.includes('est')) return true;
  if (words.has('sud') && regions.includes('sud')) return true;
  if (lower.includes('littoral')) return regions.some((r) => r === 'centre' || r === 'ouest' || r === 'est');
  return true;
}

export function eventMultiplierForHour(event: EligibleEngineEvent, hourStartMs: number): number {
  const startMs = event.startAt.getTime();
  const endMs = event.endAt.getTime();
  const hourEndMs = hourStartMs + HOUR_MS;
  const overlapMs = Math.max(0, Math.min(endMs, hourEndMs) - Math.max(startMs, hourStartMs));

  // Include soft ±1h shoulder around high-impact events for realistic ramp-up/down
  if (overlapMs <= 0) {
    if (event.expectedImpact === 'high') {
      const distBefore = startMs - hourEndMs;
      const distAfter = hourStartMs - endMs;
      if ((distBefore >= 0 && distBefore < HOUR_MS) || (distAfter >= 0 && distAfter < HOUR_MS)) {
        const baseLift = estimatedLiftForEvent(event.expectedImpact, event.mlEventType) / 100;
        return baseLift * 0.25;
      }
    }
    return 0;
  }

  const fraction = overlapMs / HOUR_MS;
  const baseLift = estimatedLiftForEvent(event.expectedImpact, event.mlEventType) / 100;
  const duration = Math.max(HOUR_MS, endMs - startMs);
  const relPos = Math.min(1, Math.max(0, (hourStartMs + HOUR_MS / 2 - startMs) / duration));
  const shape = 0.72 + 0.45 * Math.sin(Math.PI * relPos);
  const calendarFactor = event.sourceType === 'calendar' ? 0.85 : 1.0;
  return baseLift * fraction * shape * calendarFactor;
}

@Injectable()
export class DeterministicFallbackEngine implements ForecastEnginePort {
  async predictSeries(request: EnginePredictRequest): Promise<EnginePredictResponse> {
    const { bankId, channel, bankRegions, issuedAt, forecastStart, horizonHours, eligibleEvents, history } = request;

    const slotHistory = new Map<string, number[]>();
    for (const row of history) {
      const algiers = new Date(row.hourStart.getTime() + HOUR_MS);
      const key = `${algiers.getUTCDay()}|${algiers.getUTCHours()}`;
      const list = slotHistory.get(key) ?? [];
      list.push(row.volume);
      slotHistory.set(key, list);
    }

    const applicableEvents = eligibleEvents.filter((ev) => {
      if (!ev.channels.includes(channel)) return false;
      if (ev.sourceType === 'declared') return ev.bankId === bankId;
      return regionMatchesBank(ev.scopeRegion, bankRegions);
    });

    const cutoff = BANK_CHANNEL_HOURLY_CUTOFF[bankId][channel];
    const startMs = forecastStart.getTime();
    const points: EngineForecastPoint[] = [];

    for (let offset = 0; offset < horizonHours; offset += 1) {
      const hourMs = startMs + offset * HOUR_MS;
      const hourStart = new Date(hourMs);
      const algiers = new Date(hourMs + HOUR_MS);
      const slotKey = `${algiers.getUTCDay()}|${algiers.getUTCHours()}`;
      const samples = slotHistory.get(slotKey);
      let usualVolume: number;
      if (samples && samples.length > 0) {
        usualVolume = median(samples.slice(-4));
      } else {
        const h = algiers.getUTCHours();
        const diurnal = h >= 8 && h <= 20 ? 0.55 + 0.25 * Math.sin(((h - 8) / 12) * Math.PI) : 0.14;
        usualVolume = Math.round(cutoff * diurnal);
      }

      let totalMult = 0;
      const activeHere: Array<{ ev: EligibleEngineEvent; mult: number }> = [];
      for (const ev of applicableEvents) {
        const mult = eventMultiplierForHour(ev, hourMs);
        if (mult !== 0) {
          totalMult += mult;
          activeHere.push({ ev, mult });
        }
      }

      const jitter = 1 + 0.025 * deterministicJitter(hourMs / HOUR_MS + bankId.charCodeAt(5) * 13);
      const forecastVolume = Math.max(0, Math.round(usualVolume * (1 + totalMult) * jitter));
      const spreadPct = 0.095 + Math.min(0.06, (offset / Math.max(1, horizonHours)) * 0.055);
      const halfWidth = Math.max(10, Math.round(forecastVolume * spreadPct));
      const lowerBound = Math.max(0, forecastVolume - halfWidth);
      const upperBound = forecastVolume + halfWidth;

      const surgePct = usualVolume > 0 ? ((forecastVolume - usualVolume) / usualVolume) * 100 : 0;
      const ratioToCutoff = cutoff > 0 ? forecastVolume / cutoff : 0;
      const rawScore = Math.max(
        0,
        Math.min(
          0.99,
          (ratioToCutoff >= 1 ? 0.55 + (ratioToCutoff - 1) * 1.1 : ratioToCutoff * 0.25)
            + (surgePct >= 25 ? 0.35 : Math.max(0, surgePct / 100)),
        ),
      );
      const peakScore = Math.round(rawScore * 1000) / 1000;
      const crossesAbs = forecastVolume >= cutoff;
      const crossesSurge = usualVolume >= 80 && surgePct >= 28;
      const isPeak = (peakScore >= 0.3 && (crossesAbs || crossesSurge)) || ratioToCutoff >= 1.05;

      activeHere.sort((a, b) => Math.abs(b.mult) - Math.abs(a.mult));
      const primary = activeHere[0]?.ev ?? null;

      const peakDrivers: PeakDriver[] = primary
        ? [
            { name: `Active event: ${primary.mlEventType ?? primary.category}`, points: 64.5 },
            { name: 'Event impact & window overlap', points: 24.1 },
            { name: 'Intraday weekday baseline pattern', points: 11.4 },
          ]
        : [
            { name: 'Weekly & intraday seasonal peak', points: 62.0 },
            { name: 'Recent 4-week trend level', points: 38.0 },
          ];

      points.push({
        hourStart,
        leadHour: offset + 1,
        forecastVolume,
        lowerBound,
        upperBound,
        intervalLevel: 0.8,
        usualVolume,
        peakScore,
        peakThreshold: 0.3,
        isPeak,
        peakDrivers,
        primaryEventId: primary?.id ?? null,
      });
    }

    return {
      bankId,
      channel,
      issuedAt,
      forecastStart,
      horizonHours,
      modelVersion: 'fallback-v1 (student-pack calibrated)',
      intervalLevel: 0.8,
      points,
    };
  }
}
