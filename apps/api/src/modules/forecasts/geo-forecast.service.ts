import { Injectable } from '@nestjs/common';
import { and, desc, eq, gt, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import type { DatabaseReader } from '../../db/database.service';
import {
  APP_CHANNELS,
  type AppBankId,
  type AppChannelId,
} from '../../db/dataset-mapping';
import {
  banks,
  events,
  forecastPoints,
  forecastRuns,
  hourlyVolumes,
  type EventRecord,
  type ForecastHorizon,
} from '../../db/schema';
import type { TenantScope } from '../auth/auth.types';
import { visibleEvent } from '../events/event-read.service';
import { HOUR_MS, type ReadContext } from '../read-context';
import { suggestedActionForChannel } from './engine/alert-evaluator.service';
import { WILAYAS_META, type WilayaMetaRecord } from './wilayas-meta';
import { WILAYA_SHARES } from './wilaya-shares';

const DAY_MS = 24 * HOUR_MS;

const SOUTH_CODES = new Set(['01', '03', '07', '08', '11', '30', '32', '33', '37', '39', '45', '47', '49', '50', '51', '52', '53', '54', '55', '56', '57', '58']);
const HUB_CODES = new Set(['16', '31', '25', '19', '09', '15', '06', '23']);

/**
 * Estimated wilaya split (the pack has no geography): wilaya volume = national forecast x an
 * estimated share. Shares = base weight (wilaya-shares.ts) x bank presence x small channel skew,
 * moved toward the wilayas of active regional events. Totals are conserved, no random jitter.
 */
const ALLOCATION_VERSION = 'geo-alloc-v1';
/** Share kept outside a bank's regions: branch/ATM channels need the bank's own network. */
const PRESENCE_OUTSIDE: Record<AppChannelId, number> = { atm: 0.1, cards: 0.1, pos: 0.25, mobile: 0.5, internet: 0.5 };
const EVENT_UPLIFT: Record<string, number> = { low: 0.15, medium: 0.3, high: 0.5 };
const PEAK_DELTA_PCT = 25;
const LITTORAL_CODES = ['16', '31', '06', '23', '18'];

function wilayaRegion(w: WilayaMetaRecord): 'north' | 'highlands' | 'south' {
  if (SOUTH_CODES.has(w.code)) return 'south';
  return w.isNorth ? 'north' : 'highlands';
}

const normalize = (text: string) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const CODE_BY_NAME = new Map<string, string>([
  ...WILAYAS_META.map((w) => [normalize(w.nameFr), w.code] as [string, string]),
  ...WILAYAS_META.map((w) => [normalize(w.nameEn), w.code] as [string, string]),
  ['taghit', '08'], // district of Béchar
]);
const REGION_CODES = (region: string) =>
  Object.entries(WILAYA_SHARES.regionOfWilaya).filter(([, r]) => r.toLowerCase() === region).map(([code]) => code);

/**
 * Wilayas a regional event covers, from explicit names in its scope ("Littoral (Alger, Oran, …)",
 * "Grand Sud (Taghit, Timimoun, …)"), else whole-word regions. null = national (no geographic shift).
 */
export function eventWilayaCodes(scopeRegion: string | null | undefined): string[] | null {
  const scope = (scopeRegion || 'national').trim();
  if (!scope || scope.toLowerCase() === 'national') return null;
  const inside = /\(([^)]*)\)/.exec(scope)?.[1];
  if (inside) {
    const codes = inside.split(/[,;]/).map((part) => CODE_BY_NAME.get(normalize(part))).filter((c): c is string => Boolean(c));
    if (codes.length) return [...new Set(codes)];
  }
  const words = new Set(scope.toLowerCase().split(/[^\p{L}]+/u));
  if (words.has('littoral')) return LITTORAL_CODES;
  const codes = ['centre', 'est', 'ouest', 'sud'].filter((r) => words.has(r)).flatMap(REGION_CODES);
  return codes.length ? codes : null;
}

/** Integer split of `total` proportional to `weights` whose integers add up exactly (largest remainder). */
function largestRemainder(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let left = Math.round(total) - out.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    out[i] += 1;
    left -= 1;
  }
  return out;
}

@Injectable()
export class GeoForecastService {
  async getGeoSnapshot(
    db: DatabaseReader,
    scope: TenantScope,
    bankIds: AppBankId[],
    channels: AppChannelId[],
    context: ReadContext,
    options: {
      mode: 'forecast' | 'historical';
      horizon: ForecastHorizon | 'custom';
      from?: string;
      to?: string;
    },
  ) {
    const replay = Boolean(context.demoStep);
    const asOf = context.asOf;
    const forecastStartMs = Math.ceil(asOf.getTime() / HOUR_MS) * HOUR_MS;

    const horizonHours = options.horizon === '1h' ? 1 : options.horizon === '24h' ? 24 : 168;
    let windowStart: Date;
    let windowEnd: Date;

    if (options.mode === 'forecast') {
      windowStart = new Date(forecastStartMs);
      windowEnd = new Date(forecastStartMs + horizonHours * HOUR_MS);
    } else if (options.horizon === 'custom' && options.from && options.to) {
      windowStart = new Date(`${options.from}T00:00:00+01:00`);
      windowEnd = new Date(`${options.to}T23:59:59+01:00`);
    } else {
      windowEnd = asOf;
      windowStart = new Date(asOf.getTime() - horizonHours * HOUR_MS);
    }

    // 1. Load channel totals & hourly timeline from real DB forecasts or historical observations
    const channelTotals = new Map<AppChannelId, { volume: number; baseline: number; lower: number; upper: number }>();
    for (const ch of APP_CHANNELS) channelTotals.set(ch, { volume: 0, baseline: 0, lower: 0, upper: 0 });
    const hourlyTotals = new Map<number, { actual?: number; forecast: number; usual: number; lower: number; upper: number }>();
    let nationalPeakHours = 0;
    let peakScoreMax: number | null = null;

    if (options.mode === 'forecast') {
      const runs = await db
        .selectDistinctOn([forecastRuns.bankId, forecastRuns.channel], {
          id: forecastRuns.id,
          channel: forecastRuns.channel,
        })
        .from(forecastRuns)
        .where(and(
          eq(forecastRuns.isReplay, replay),
          inArray(forecastRuns.bankId, bankIds),
          inArray(forecastRuns.channel, channels),
          lte(forecastRuns.issuedAt, asOf),
          lte(forecastRuns.forecastStart, windowStart),
          gt(sql`${forecastRuns.forecastStart} + ${forecastRuns.horizonHours} * interval '1 hour'`, windowStart),
        ))
        .orderBy(forecastRuns.bankId, forecastRuns.channel, desc(forecastRuns.issuedAt), desc(forecastRuns.id));

      if (runs.length > 0) {
        const runChannel = new Map(runs.map((r) => [r.id, r.channel as AppChannelId]));
        const pts = await db
          .select()
          .from(forecastPoints)
          .where(and(
            inArray(forecastPoints.runId, runs.map((r) => r.id)),
            gte(forecastPoints.hourStart, windowStart),
            lt(forecastPoints.hourStart, windowEnd),
          ));

        for (const pt of pts) {
          const ch = runChannel.get(pt.runId);
          if (!ch) continue;
          const entry = channelTotals.get(ch)!;
          entry.volume += pt.forecastVolume;
          entry.baseline += pt.usualVolume ?? pt.forecastVolume;
          entry.lower += pt.lowerBound;
          entry.upper += pt.upperBound;
          if (pt.isPeak) nationalPeakHours += 1;
          if (pt.peakScore !== null) peakScoreMax = Math.max(peakScoreMax ?? 0, Number(pt.peakScore));

          const ms = pt.hourStart.getTime();
          const hr = hourlyTotals.get(ms) ?? { forecast: 0, usual: 0, lower: 0, upper: 0 };
          hr.forecast += pt.forecastVolume;
          hr.usual += pt.usualVolume ?? pt.forecastVolume;
          hr.lower += pt.lowerBound;
          hr.upper += pt.upperBound;
          hourlyTotals.set(ms, hr);
        }
      }
    } else {
      // Historical mode: aggregate real hourly_volumes (and prior-week baseline)
      const obsRows = await db
        .select({
          channel: hourlyVolumes.channel,
          hourStart: hourlyVolumes.hourStart,
          volume: sql<number>`sum(${hourlyVolumes.volume})::int`,
        })
        .from(hourlyVolumes)
        .where(and(
          eq(hourlyVolumes.isReplay, replay),
          inArray(hourlyVolumes.bankId, bankIds),
          inArray(hourlyVolumes.channel, channels),
          gte(hourlyVolumes.hourStart, windowStart),
          lt(hourlyVolumes.hourStart, windowEnd),
        ))
        .groupBy(hourlyVolumes.channel, hourlyVolumes.hourStart);

      const prevObsRows = await db
        .select({
          channel: hourlyVolumes.channel,
          total: sql<number>`sum(${hourlyVolumes.volume})::int`,
        })
        .from(hourlyVolumes)
        .where(and(
          eq(hourlyVolumes.isReplay, replay),
          inArray(hourlyVolumes.bankId, bankIds),
          inArray(hourlyVolumes.channel, channels),
          gte(hourlyVolumes.hourStart, new Date(windowStart.getTime() - 7 * DAY_MS)),
          lt(hourlyVolumes.hourStart, new Date(windowEnd.getTime() - 7 * DAY_MS)),
        ))
        .groupBy(hourlyVolumes.channel);
      const prevByCh = new Map(prevObsRows.map((r) => [r.channel as AppChannelId, Number(r.total)]));

      for (const row of obsRows) {
        const ch = row.channel as AppChannelId;
        const v = Number(row.volume);
        const entry = channelTotals.get(ch)!;
        entry.volume += v;
        entry.lower += v;
        entry.upper += v;
        // Historical mode shows observed volumes only: no invented forecast or usual values.
        const ms = row.hourStart.getTime();
        const hr = hourlyTotals.get(ms) ?? { actual: 0, forecast: 0, usual: 0, lower: 0, upper: 0 };
        hr.actual = (hr.actual ?? 0) + v;
        hr.forecast += v;
        hr.usual += v;
        hr.lower += v;
        hr.upper += v;
        hourlyTotals.set(ms, hr);
      }
      for (const ch of channels) {
        const entry = channelTotals.get(ch)!;
        entry.baseline = prevByCh.get(ch) ?? entry.volume;
      }
    }

    // 2. Load visible events intersecting the geo window
    const windowEvents = await db
      .select()
      .from(events)
      .where(and(
        visibleEvent(scope, context),
        lt(events.startAt, windowEnd),
        gte(events.endAt, windowStart),
      ));

    const matchingEvents = windowEvents.filter((ev) =>
      ev.channels.some((c) => channels.includes(c as AppChannelId)),
    );

    const totalNetworkVol = channels.reduce((s, ch) => s + channelTotals.get(ch)!.volume, 0);
    const totalNetworkBase = channels.reduce((s, ch) => s + channelTotals.get(ch)!.baseline, 0);

    // Compact sparkline buckets (max 24 evenly spaced buckets)
    const sortedHours = Array.from(hourlyTotals.entries()).sort((a, b) => a[0] - b[0]);
    const step = Math.max(1, Math.ceil(sortedHours.length / 24));
    const sampledHours = sortedHours.filter((_, idx) => idx % step === 0);

    // 3. Estimated split over the 58 wilayas (see the helpers above).
    const bankRows = await db.select({ id: banks.id, primaryRegions: banks.primaryRegions }).from(banks)
      .where(inArray(banks.id, bankIds));
    const bankRegions = new Set(bankRows.flatMap((b) => (b.primaryRegions ?? []).map((r) => r.toLowerCase())));
    const regionOf = WILAYA_SHARES.regionOfWilaya as Record<string, string>;
    const weightOf = WILAYA_SHARES.weights as Record<string, number>;
    const eventCodes = matchingEvents.map((ev) => ({ ev, codes: eventWilayaCodes(ev.scopeRegion) }));
    const impactRank = (ev: EventRecord) => ({ high: 0, medium: 1, low: 2 } as Record<string, number>)[ev.expectedImpact] ?? 3;

    const metas = WILAYAS_META.slice().sort((a, b) => a.code.localeCompare(b.code));
    const n = metas.length;
    const vol = new Array<number>(n).fill(0);
    const base = new Array<number>(n).fill(0);
    const low = new Array<number>(n).fill(0);
    const high = new Array<number>(n).fill(0);
    const lifted = new Array<boolean>(n).fill(false);
    const byChannel = new Map<AppChannelId, { vol: number[]; base: number[] }>();

    for (const ch of channels) {
      const totals = channelTotals.get(ch)!;
      const s0 = metas.map((m) => {
        const presence = bankRegions.size === 0 || bankRegions.has((regionOf[m.code] ?? '').toLowerCase()) ? 1 : PRESENCE_OUTSIDE[ch];
        const affinity = (HUB_CODES.has(m.code) && (ch === 'internet' || ch === 'mobile') ? 1.15 : 1)
          * (regionOf[m.code] === 'Sud' && ch === 'atm' ? 1.1 : 1);
        return (weightOf[m.code] ?? 0) * presence * affinity;
      });
      const lift = metas.map((m) => {
        let best = 1;
        for (const { ev, codes } of eventCodes) {
          if (!codes?.includes(m.code) || !ev.channels.includes(ch)) continue;
          best = Math.max(best, 1 + (EVENT_UPLIFT[ev.expectedImpact] ?? 0));
        }
        return best;
      });
      const shifted = s0.map((w, i) => w * lift[i]);
      const sumS0 = s0.reduce((x, y) => x + y, 0) || 1;
      const sumShifted = shifted.reduce((x, y) => x + y, 0) || 1;
      const chVol = shifted.map((w) => (totals.volume * w) / sumShifted);
      const chBase = s0.map((w) => (totals.baseline * w) / sumS0);
      byChannel.set(ch, { vol: chVol, base: chBase });
      for (let i = 0; i < n; i += 1) {
        vol[i] += chVol[i];
        base[i] += chBase[i];
        low[i] += (totals.lower * shifted[i]) / sumShifted;
        high[i] += (totals.upper * shifted[i]) / sumShifted;
        if (lift[i] > 1) lifted[i] = true;
      }
    }
    const volInt = largestRemainder(totalNetworkVol, vol);
    const baseInt = largestRemainder(totalNetworkBase, base);

    const wilayas = metas.map((meta, i) => {
      const region = wilayaRegion(meta);
      const volume = volInt[i];
      const baselineVolume = Math.max(1, baseInt[i]);
      const deltaPct = Math.round(((vol[i] - base[i]) / Math.max(1e-9, base[i])) * 1000) / 10;
      const thresholdVolume = Math.max(1, Math.round(base[i] * (1 + PEAK_DELTA_PCT / 100)));
      const isPeak = deltaPct >= PEAK_DELTA_PCT;
      const peakSeverity: 'high' | 'medium' | 'none' = deltaPct >= 40 ? 'high' : isPeak ? 'medium' : 'none';
      const nationalPeak = nationalPeakHours > 0;
      const peakSource = !isPeak ? null : lifted[i] && nationalPeak ? 'both' : lifted[i] ? 'regional_event' : 'national_model';

      const channelBreakdown = channels.map((ch) => {
        const c = byChannel.get(ch)!;
        const chVol = Math.round(c.vol[i]);
        const chDelta = c.base[i] > 0 ? Math.round(((c.vol[i] - c.base[i]) / c.base[i]) * 1000) / 10 : 0;
        return {
          channel: ch,
          volume: chVol,
          sharePct: volume > 0 ? Math.round((chVol / volume) * 100) : 0,
          deltaPct: chDelta,
          hasPeak: chDelta >= PEAK_DELTA_PCT,
        };
      }).sort((a, b) => b.volume - a.volume);
      const dominantChannel = channelBreakdown[0]?.channel ?? channels[0] ?? 'internet';

      // Same share applied to every hour: the wilaya curve follows the national one.
      const share = totalNetworkVol > 0 ? vol[i] / totalNetworkVol : 0;
      const baseShare = totalNetworkBase > 0 ? base[i] / totalNetworkBase : 0;
      const sparkline = sampledHours.map(([ms, hr]) => {
        const forecast = Math.round(hr.forecast * share);
        const threshold = Math.round(hr.usual * baseShare * (1 + PEAK_DELTA_PCT / 100));
        return {
          timestamp: new Date(ms).toISOString(),
          ...(hr.actual !== undefined ? { actual: Math.round(hr.actual * share) } : {}),
          forecast,
          lowerBound: Math.round(hr.lower * share),
          upperBound: Math.round(hr.upper * share),
          threshold,
          isPeak: forecast >= threshold,
        };
      });

      const regional = eventCodes.filter(({ codes }) => codes?.includes(meta.code)).map(({ ev }) => ev);
      const national = eventCodes.filter(({ codes }) => codes === null).map(({ ev }) => ev);
      const relevantEvents = [...regional.sort((a, b) => impactRank(a) - impactRank(b)),
        ...national.sort((a, b) => impactRank(a) - impactRank(b))];
      const topEvent = relevantEvents[0] ?? null;
      const eventDto = (ev: EventRecord) => ({
        id: ev.id,
        title: ev.title,
        category: ev.category,
        startAt: ev.startAt.toISOString(),
        endAt: ev.endAt.toISOString(),
        channels: ev.channels,
        expectedImpact: ev.expectedImpact,
        status: ev.status,
        bankId: ev.bankId,
      });

      return {
        code: meta.code,
        nameEn: meta.nameEn,
        nameFr: meta.nameFr,
        nameAr: meta.nameAr,
        lng: meta.lng,
        lat: meta.lat,
        isNorth: meta.isNorth,
        region,
        volume,
        baselineVolume,
        lowerVolume: Math.round(low[i]),
        upperVolume: Math.round(high[i]),
        deltaPct,
        thresholdVolume,
        isPeak,
        peakSeverity,
        peakSource,
        peakScoreMax,
        dominantChannel,
        topEvent: topEvent ? eventDto(topEvent) : null,
        events: relevantEvents.slice(0, 4).map(eventDto),
        suggestedAction: suggestedActionForChannel(dominantChannel),
        channelBreakdown,
        sparkline,
      };
    });

    const topSurging = [...wilayas]
      .sort((a, b) => b.deltaPct - a.deltaPct || b.volume - a.volume)
      .slice(0, 5);

    const volumes = wilayas.map((w) => w.volume);

    return {
      mode: options.mode,
      horizon: options.horizon,
      ...(options.from && options.to ? { customRange: { from: options.from, to: options.to } } : {}),
      nowIso: asOf.toISOString(),
      wilayas,
      topSurging,
      totalVolume: wilayas.reduce((s, w) => s + w.volume, 0),
      nationalTotalCheck: Math.abs(wilayas.reduce((s, w) => s + w.volume, 0) - Math.round(totalNetworkVol)),
      isEstimated: true,
      allocationVersion: ALLOCATION_VERSION,
      sharesVersion: WILAYA_SHARES.version,
      wilayaSet: WILAYA_SHARES.wilayaSet,
      peakWilayaCount: wilayas.filter((w) => w.isPeak).length,
      northPeakCount: wilayas.filter((w) => w.isPeak && w.isNorth).length,
      minVolume: volumes.length ? Math.min(...volumes) : 0,
      maxVolume: volumes.length ? Math.max(...volumes) : 0,
    };
  }
}
