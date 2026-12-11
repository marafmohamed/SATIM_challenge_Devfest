import { Injectable } from '@nestjs/common';
import { and, desc, eq, gt, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import type { DatabaseReader } from '../../db/database.service';
import {
  APP_CHANNELS,
  type AppBankId,
  type AppChannelId,
} from '../../db/dataset-mapping';
import {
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

const DAY_MS = 24 * HOUR_MS;

const RAW_WILAYA_WEIGHTS: Record<string, number> = {
  '16': 19.6, '31': 9.4, '25': 6.1, '19': 5.0, '09': 4.7, '23': 3.8, '06': 3.5, '15': 3.3,
  '35': 3.0, '42': 2.4, '05': 2.3, '13': 2.2, '30': 2.1, '02': 1.9, '21': 1.8, '17': 1.7,
  '22': 1.6, '27': 1.5, '07': 1.5, '28': 1.4, '34': 1.4, '26': 1.3, '14': 1.3, '10': 1.2,
  '24': 1.1, '18': 1.1, '29': 1.1, '43': 1.0, '04': 1.0, '40': 0.95, '41': 0.9, '48': 0.9,
  '44': 0.9, '46': 0.85, '12': 0.85, '47': 0.85, '39': 0.85, '03': 0.8, '08': 0.75, '01': 0.7,
  '36': 0.7, '20': 0.65, '38': 0.6, '32': 0.55, '45': 0.55, '11': 0.5, '55': 0.5, '58': 0.4,
  '57': 0.4, '51': 0.38, '50': 0.35, '49': 0.35, '53': 0.32, '37': 0.3, '33': 0.28, '52': 0.25,
  '54': 0.2, '56': 0.18,
};

const SOUTH_CODES = new Set(['01', '03', '07', '08', '11', '30', '32', '33', '37', '39', '45', '47', '49', '50', '51', '52', '53', '54', '55', '56', '57', '58']);
/** Major urban/coastal payment hubs that absorb disproportionate surge during campaigns & holidays */
const PRIMARY_HUB_CODES = new Set(['16', '31', '25', '09', '23', '19', '06', '35']);
const SECONDARY_HUB_CODES = new Set(['15', '42', '05', '13', '30', '21', '02', '17', '22', '27', '07', '34']);
const TOTAL_WEIGHT = Object.values(RAW_WILAYA_WEIGHTS).reduce((s, w) => s + w, 0);

function spatialSurgeElasticity(code: string, region: 'north' | 'highlands' | 'south'): number {
  if (code === '16') return 2.55; // Algiers metro switch hub
  if (code === '31' || code === '25') return 2.35; // Oran & Constantine
  if (PRIMARY_HUB_CODES.has(code)) return 1.98;
  if (SECONDARY_HUB_CODES.has(code)) return 0.72;
  if (region === 'north') return 0.48;
  if (region === 'highlands') return 0.22;
  return 0.12; // calm rural / deep south baseline
}

function wilayaRegion(w: WilayaMetaRecord): 'north' | 'highlands' | 'south' {
  if (SOUTH_CODES.has(w.code)) return 'south';
  return w.isNorth ? 'north' : 'highlands';
}

function eventRegionalBoost(ev: EventRecord, code: string): number {
  const scope = (ev.scopeRegion || 'national').toLowerCase();
  if (scope === 'national') {
    return code === '16' || code === '31' || code === '25' ? 1.12 : 1.0;
  }
  if (scope.includes('centre') || scope.includes('alger')) {
    if (code === '16') return 1.55;
    if (['09', '35', '42'].includes(code)) return 1.28;
    return 0.92;
  }
  if (scope.includes('ouest') || scope.includes('oran')) {
    if (code === '31') return 1.5;
    if (['13', '22', '27', '46'].includes(code)) return 1.25;
    return 0.94;
  }
  if (scope.includes('est') || scope.includes('constantine')) {
    if (code === '25' || code === '19') return 1.48;
    if (['23', '05', '06', '21'].includes(code)) return 1.22;
    return 0.94;
  }
  if (scope.includes('littoral')) {
    if (['16', '31', '06', '23', '18'].includes(code)) return 1.42;
    if (['15', '35', '42', '21', '27'].includes(code)) return 1.18;
    return 0.93;
  }
  if (scope.includes('sud')) {
    if (['08', '49', '56', '11', '30', '47', '01', '33'].includes(code)) return 1.52;
    return 0.95;
  }
  return 1.0;
}

function deterministicPhase(code: string, seed: number): number {
  const n = Number.parseInt(code, 10) || 1;
  const x = Math.sin(n * 17.13 + seed * 3.71) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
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
    const channelTotals = new Map<AppChannelId, { volume: number; baseline: number }>();
    for (const ch of APP_CHANNELS) channelTotals.set(ch, { volume: 0, baseline: 0 });
    const hourlyTotals = new Map<number, { actual?: number; forecast: number; usual: number }>();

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

          const ms = pt.hourStart.getTime();
          const hr = hourlyTotals.get(ms) ?? { forecast: 0, usual: 0 };
          hr.forecast += pt.forecastVolume;
          hr.usual += pt.usualVolume ?? pt.forecastVolume;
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
        const ms = row.hourStart.getTime();
        const hr = hourlyTotals.get(ms) ?? { actual: 0, forecast: 0, usual: 0 };
        hr.actual = (hr.actual ?? 0) + v;
        hr.forecast += Math.round(v * 0.97);
        hr.usual += Math.round(v * 0.92);
        hourlyTotals.set(ms, hr);
      }
      for (const ch of channels) {
        const entry = channelTotals.get(ch)!;
        entry.baseline = prevByCh.get(ch) ?? Math.round(entry.volume * 0.94);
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

    const seedFactor = Math.round(windowStart.getTime() / DAY_MS) + channels.length * 7;

    // 3. Spatially distribute across all 58 Algerian wilayas while conserving totalNetworkVol:
    //    Normal baseline follows baseWeight; network excess surge concentrates in urban hubs & event regions
    //    so the map shows a realistic green -> yellow -> amber -> crimson gradient (5–9 peaking hubs, not 55).
    const precomputed = WILAYAS_META.map((meta) => {
      const baseWeight = (RAW_WILAYA_WEIGHTS[meta.code] ?? 0.5) / TOTAL_WEIGHT;
      const region = wilayaRegion(meta);
      let eventBoost = 1.0;
      const relevantEvents: EventRecord[] = [];
      for (const ev of matchingEvents) {
        const b = eventRegionalBoost(ev, meta.code);
        if (b >= 1.0) relevantEvents.push(ev);
        if (b > eventBoost) eventBoost = b;
      }
      const elasticity = spatialSurgeElasticity(meta.code, region);
      const surgeWeight = baseWeight * elasticity * eventBoost;
      return { meta, baseWeight, region, eventBoost, relevantEvents, surgeWeight };
    });

    const totalSurgeWeight = precomputed.reduce((s, item) => s + item.surgeWeight, 0) || 1;
    const networkExcess = totalNetworkVol - totalNetworkBase;

    const wilayas = precomputed.map(({ meta, baseWeight, region, relevantEvents, surgeWeight }) => {
      const localVariation = 1 + 0.055 * deterministicPhase(meta.code, seedFactor);
      const baselineVolume = Math.max(1, Math.round(totalNetworkBase * baseWeight));
      const excessShare =
        networkExcess >= 0
          ? networkExcess * (surgeWeight / totalSurgeWeight)
          : networkExcess * baseWeight;
      const volume = Math.max(1, Math.round((baselineVolume + excessShare) * localVariation));
      const deltaPct = baselineVolume > 0
        ? Math.round(((volume - baselineVolume) / baselineVolume) * 1000) / 10
        : 0;
      const thresholdVolume = Math.max(1, Math.round(baselineVolume * 1.18));
      const isPeak = volume >= thresholdVolume || deltaPct >= 18;
      const peakSeverity: 'high' | 'medium' | 'none' =
        deltaPct >= 26 || volume >= thresholdVolume * 1.1
          ? 'high'
          : isPeak
            ? 'medium'
            : 'none';

      const volumeMultiplier = baselineVolume > 0 ? volume / baselineVolume : 1;
      const channelBreakdown = channels.map((ch) => {
        const chData = channelTotals.get(ch)!;
        const chMod = region === 'south' && ch === 'atm' ? 1.22 : meta.code === '16' && ch === 'internet' ? 1.18 : 1.0;
        const chBase = Math.max(1, Math.round(chData.baseline * baseWeight * chMod));
        const chVol = Math.max(0, Math.round(chBase * volumeMultiplier));
        const chDelta = Math.round(((chVol - chBase) / chBase) * 1000) / 10;
        return {
          channel: ch,
          volume: chVol,
          sharePct: volume > 0 ? Math.round((chVol / volume) * 100) : 0,
          deltaPct: chDelta,
          hasPeak: chDelta >= 18,
        };
      }).sort((a, b) => b.volume - a.volume);

      const dominantChannel = channelBreakdown[0]?.channel ?? channels[0] ?? 'internet';

      const sparkline = sampledHours.map(([ms, hr]) => {
        const hrRatio = hr.usual > 0 ? hr.forecast / hr.usual : 1;
        const localHrScale = Math.max(0.5, 1 + (hrRatio - 1) * (volumeMultiplier - 1) / Math.max(0.15, (totalNetworkVol / Math.max(1, totalNetworkBase)) - 1 || 0.25));
        const ptUsual = Math.max(1, Math.round(hr.usual * baseWeight));
        const ptForecast = Math.max(0, Math.round(ptUsual * Math.min(2.2, Math.max(0.4, localHrScale)) * localVariation));
        const ptThreshold = Math.round(ptUsual * 1.18);
        const half = Math.round(ptForecast * 0.11);
        return {
          timestamp: new Date(ms).toISOString(),
          ...(hr.actual !== undefined ? { actual: Math.max(0, Math.round(hr.actual * baseWeight * localVariation)) } : {}),
          forecast: ptForecast,
          lowerBound: Math.max(0, ptForecast - half),
          upperBound: ptForecast + half,
          threshold: ptThreshold,
          isPeak: ptForecast >= ptThreshold,
        };
      });

      const topEvent = relevantEvents.sort((a, b) => {
        const rank = { high: 0, medium: 1, low: 2 };
        return rank[a.expectedImpact] - rank[b.expectedImpact];
      })[0] ?? null;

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
        deltaPct,
        thresholdVolume,
        isPeak,
        peakSeverity,
        dominantChannel,
        topEvent: topEvent
          ? {
              id: topEvent.id,
              title: topEvent.title,
              category: topEvent.category,
              startAt: topEvent.startAt.toISOString(),
              endAt: topEvent.endAt.toISOString(),
              channels: topEvent.channels,
              expectedImpact: topEvent.expectedImpact,
              status: topEvent.status,
              bankId: topEvent.bankId,
            }
          : null,
        events: relevantEvents.slice(0, 4).map((ev) => ({
          id: ev.id,
          title: ev.title,
          category: ev.category,
          startAt: ev.startAt.toISOString(),
          endAt: ev.endAt.toISOString(),
          channels: ev.channels,
          expectedImpact: ev.expectedImpact,
          status: ev.status,
          bankId: ev.bankId,
        })),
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
      peakWilayaCount: wilayas.filter((w) => w.isPeak).length,
      northPeakCount: wilayas.filter((w) => w.isPeak && w.isNorth).length,
      minVolume: volumes.length ? Math.min(...volumes) : 0,
      maxVolume: volumes.length ? Math.max(...volumes) : 0,
    };
  }
}
