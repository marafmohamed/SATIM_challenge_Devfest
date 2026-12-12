import { Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, lte, ne, sql } from 'drizzle-orm';
import type { DatabaseReader } from '../../db/database.service';
import { APP_BANKS, APP_CHANNELS, type AppBankId, type AppChannelId } from '../../db/dataset-mapping';
import {
  alertThresholds, forecastEventComparisons, forecastPoints, forecastRunEvents,
  forecastRuns, hourlyVolumes, paymentChannels, type ForecastHorizon,
} from '../../db/schema';
import type { ReadContext } from '../read-context';
import { HOUR_MS, REPLAY_BANKS, REPLAY_CHANNELS } from '../read-context';
import type { TenantScope } from '../auth/auth.types';
import { bankHourlyThresholdFor } from './engine/alert-evaluator.service';

import { runSource, selectForecastRuns } from './forecast-selection';

const HISTORY_HOURS = 24;
const CHART_HOURS = 24;
const horizons = [
  { horizon: '1h', hours: 1 },
  { horizon: '24h', hours: 24 },
  { horizon: '7d', hours: 168 },
] as const;
export const forecastHorizons = ['1h', '24h', '7d'] as const;
const horizonHours = { '1h': 1, '24h': 24, '7d': 168 };

type Point = Pick<typeof forecastPoints.$inferSelect,
  'runId' | 'forecastVolume' | 'lowerBound' | 'upperBound' | 'usualVolume'>;

function sumComplete(points: ReadonlyArray<number | null>, expectedCount: number) {
  if (expectedCount === 0 || points.length !== expectedCount) return null;
  let sum = 0;
  for (const point of points) {
    if (point === null) return null;
    sum += point;
  }
  return sum;
}

function deltaFromUsual(total: number | null, usual: number | null) {
  if (total === null || usual === null || usual === 0) return null;
  return Math.round(((total - usual) / usual) * 1_000) / 10;
}

function combineBounds(points: ReadonlyArray<Point>, expectedCount: number): {
  lowerBound: number | null;
  upperBound: number | null;
} {
  if (expectedCount === 0 || points.length !== expectedCount) {
    return { lowerBound: null, upperBound: null };
  }
  if (expectedCount === 1) {
    return { lowerBound: points[0].lowerBound, upperBound: points[0].upperBound };
  }
  let sumForecast = 0;
  let sumSqLow = 0;
  let sumSqHigh = 0;
  for (const pt of points) {
    sumForecast += pt.forecastVolume;
    const dLow = Math.max(0, pt.forecastVolume - pt.lowerBound);
    const dHigh = Math.max(0, pt.upperBound - pt.forecastVolume);
    sumSqLow += dLow * dLow;
    sumSqHigh += dHigh * dHigh;
  }
  return {
    lowerBound: Math.max(0, Math.round(sumForecast - Math.sqrt(sumSqLow))),
    upperBound: Math.round(sumForecast + Math.sqrt(sumSqHigh)),
  };
}

@Injectable()
export class ForecastReadService {
  async getSnapshot(db: DatabaseReader, scopedBanks: string[], context: ReadContext, filters: {
    channel?: string; channels?: string[]; horizon?: ForecastHorizon;
  } = {}) {
    const { asOf } = context;
    const replay = Boolean(context.demoStep);
    const bankIds = replay ? scopedBanks.filter((bank) => REPLAY_BANKS.includes(bank)) : scopedBanks;
    const historyEnd = Math.floor(asOf.getTime() / HOUR_MS) * HOUR_MS;
    const forecastStart = Math.ceil(asOf.getTime() / HOUR_MS) * HOUR_MS;
    const historyStart = historyEnd - HISTORY_HOURS * HOUR_MS;
    const forecastEnd = forecastStart + horizons[2].hours * HOUR_MS;
    const requestedChannels = filters.channels?.length
      ? filters.channels
      : filters.channel
        ? [filters.channel]
        : undefined;
    const channels = await db.select({ code: paymentChannels.code }).from(paymentChannels)
      .where(requestedChannels ? inArray(paymentChannels.code, requestedChannels) : ne(paymentChannels.code, 'all'));
    if (requestedChannels && !channels.length) throw new NotFoundException('Payment channel not found.');
    const channelCodes = channels.map(({ code }) => code)
      .filter((code) => code !== 'all' && (!replay || REPLAY_CHANNELS.includes(code)));
    const expectedSeries = bankIds.length * channelCodes.length;
    if (expectedSeries === 0) {
      return {
        availability: 'unavailable' as const,
        provenance: { source: 'unavailable' as const, issuedAt: null, modelVersions: [], intervalLevel: null },
        forecastStart: new Date(forecastStart),
        runIds: [] as string[],
        horizons: horizons.map(({ horizon, hours }) => ({
          horizon, totalForecast: null, deltaPct: null, coveredHours: 0, targetHours: hours,
        })),
        timeline: [],
        thresholdValue: null,
      };
    }

    const runs = await selectForecastRuns(db, bankIds, channelCodes, context);
    const sources = new Set(runs.map(runSource));
    const source = sources.size > 1 ? 'mixed' : sources.values().next().value ?? 'unavailable';
    const provenance = {
      source,
      issuedAt: runs.length ? new Date(Math.min(...runs.map((run) => +run.issuedAt))) : null,
      modelVersions: [...new Set(runs.map((run) => run.modelVersion))],
      intervalLevel: runs.length && runs.every((run) => run.intervalLevel === runs[0].intervalLevel)
        ? Number(runs[0].intervalLevel) : null,
    };
    const runIds = runs.map(({ id }) => id);

    const forecastRows = await db.select().from(forecastPoints)
      .where(and(
        inArray(forecastPoints.runId, runIds),
        gte(forecastPoints.hourStart, new Date(forecastStart)),
        lt(forecastPoints.hourStart, new Date(forecastEnd)),
      ));
    const actualRows = await db.select({
      hourStart: hourlyVolumes.hourStart,
      volume: hourlyVolumes.volume,
    }).from(hourlyVolumes)
      .where(and(
        inArray(hourlyVolumes.bankId, bankIds),
        inArray(hourlyVolumes.channel, channelCodes),
        eq(hourlyVolumes.isReplay, replay),
        gte(hourlyVolumes.hourStart, new Date(historyStart)),
        lt(hourlyVolumes.hourStart, new Date(historyEnd)),
      ));
    const historicalForecasts = await db.selectDistinctOn([
      forecastRuns.bankId, forecastRuns.channel, forecastPoints.hourStart,
    ], {
      hourStart: forecastPoints.hourStart, runId: forecastRuns.id,
      forecastVolume: forecastPoints.forecastVolume, lowerBound: forecastPoints.lowerBound,
      upperBound: forecastPoints.upperBound,
    }).from(forecastPoints).innerJoin(forecastRuns, eq(forecastPoints.runId, forecastRuns.id))
      .where(and(
        inArray(forecastRuns.bankId, bankIds), inArray(forecastRuns.channel, channelCodes),
        eq(forecastRuns.isReplay, replay), lt(forecastRuns.issuedAt, forecastPoints.hourStart),
        replay ? undefined : sql`${forecastRuns.modelVersion} like 'nounou-jury-v2%'`,
        gte(forecastPoints.hourStart, new Date(historyStart)),
        lt(forecastPoints.hourStart, new Date(historyEnd)),
      ))
      .orderBy(forecastRuns.bankId, forecastRuns.channel, forecastPoints.hourStart,
        desc(forecastRuns.issuedAt), desc(forecastRuns.id));

    const forecastsByHour = new Map<number, typeof forecastRows>();
    for (const row of forecastRows) {
      const hour = row.hourStart.getTime();
      const points = forecastsByHour.get(hour) ?? [];
      points.push(row);
      forecastsByHour.set(hour, points);
    }
    const actualsByHour = new Map<number, number[]>();
    for (const row of actualRows) {
      const hour = row.hourStart.getTime();
      const volumes = actualsByHour.get(hour) ?? [];
      volumes.push(row.volume);
      actualsByHour.set(hour, volumes);
    }

    const runChannel = new Map(runs.map((run) => [run.id, run.channel]));
    const modelRunIds = new Set(runs.filter((run) => runSource(run) === 'model').map((run) => run.id));
    const future = Array.from({ length: horizons[2].hours }, (_, offset) => {
      const hour = forecastStart + offset * HOUR_MS;
      const points = forecastsByHour.get(hour) ?? [];
      const bounds = combineBounds(points, expectedSeries);
      const channels: Record<string, { forecast: number; usual: number; isPeak: boolean }> = {};
      for (const point of points) {
        const channel = runChannel.get(point.runId)!;
        const entry = channels[channel] ??= { forecast: 0, usual: 0, isPeak: false };
        entry.forecast += point.forecastVolume;
        entry.usual += point.usualVolume ?? point.forecastVolume;
        entry.isPeak ||= point.isPeak && modelRunIds.has(point.runId);
      }
      return {
        channels,
        timestamp: new Date(hour),
        forecast: sumComplete(points.map((point) => point.forecastVolume), expectedSeries),
        usualVolume: sumComplete(points.map((point) => point.usualVolume), expectedSeries),
        lowerBound: bounds.lowerBound,
        upperBound: bounds.upperBound,
        runIds: points.map((point) => point.runId).sort(),
        isModelPeak: points.some((point) => point.isPeak && modelRunIds.has(point.runId)),
      };
    });
    const summaries = horizons.map(({ horizon, hours }) => {
      const points = future.slice(0, hours);
      const totalForecast = sumComplete(points.map((point) => point.forecast), hours);
      const usual = sumComplete(points.map((point) => point.usualVolume), hours);
      return {
        horizon,
        totalForecast,
        deltaPct: deltaFromUsual(totalForecast, usual),
        coveredHours: points.filter((point) => point.forecast !== null).length,
        targetHours: hours,
      };
    });
    const history = Array.from({ length: HISTORY_HOURS }, (_, offset) => {
      const hour = historyStart + offset * HOUR_MS;
      const points = historicalForecasts.filter((point) => +point.hourStart === hour);
      const bounds = combineBounds(
        points.map((p) => ({
          runId: p.runId,
          forecastVolume: p.forecastVolume,
          lowerBound: p.lowerBound,
          upperBound: p.upperBound,
          usualVolume: null,
        })),
        expectedSeries,
      );
      return {
        timestamp: new Date(hour),
        actual: sumComplete(actualsByHour.get(hour) ?? [], expectedSeries),
        forecast: sumComplete(points.map((point) => point.forecastVolume), expectedSeries),
        usualVolume: null as number | null,
        lowerBound: bounds.lowerBound,
        upperBound: bounds.upperBound,
        runIds: points.map((point) => point.runId).sort(),
        isModelPeak: false,
        channels: undefined,
      };
    });
    const selectedHours = filters.horizon ? horizonHours[filters.horizon] : CHART_HOURS;
    const displayedFuture = future.slice(0, selectedHours);
    const futureTimeline = displayedFuture.map((point) => ({
      timestamp: point.timestamp,
      actual: null,
      forecast: point.forecast,
      usualVolume: point.usualVolume,
      lowerBound: point.lowerBound,
      upperBound: point.upperBound,
      runIds: point.runIds,
      isModelPeak: point.isModelPeak,
      channels: point.channels,
    }));
    const availability = summaries[2].totalForecast !== null
      ? 'available'
      : forecastRows.length ? 'partial' : 'unavailable';

    // Compute effective hourly threshold across selected banks & channels
    let thresholdValue: number | null = null;
    if (!replay) {
      const hourlyRules = await db.select().from(alertThresholds)
        .where(and(inArray(alertThresholds.channel, channelCodes), eq(alertThresholds.windowHours, 1)));
      const ruleByChannel = new Map(hourlyRules.map((r) => [r.channel, r.absoluteVolume]));
      let sumThreshold = 0;
      for (const b of bankIds) {
        if (!APP_BANKS.includes(b as AppBankId)) continue;
        for (const ch of channelCodes) {
          if (!APP_CHANNELS.includes(ch as AppChannelId)) continue;
          sumThreshold += bankHourlyThresholdFor(b as AppBankId, ch as AppChannelId, ruleByChannel.get(ch));
        }
      }
      thresholdValue = sumThreshold > 0 ? sumThreshold : null;
    }

    return {
      availability,
      provenance,
      forecastStart: new Date(forecastStart),
      runIds,
      horizons: summaries,
      timeline: [...history, ...futureTimeline],
      thresholdValue,
    };
  }

  async getChannelMix(
    db: DatabaseReader,
    scopedBanks: string[],
    context: ReadContext,
    horizon: ForecastHorizon,
    activePeakChannels: Set<string>,
    channels: string[] = [...APP_CHANNELS],
  ) {
    const replay = Boolean(context.demoStep);
    const bankIds = replay ? scopedBanks.filter((bank) => REPLAY_BANKS.includes(bank)) : scopedBanks;
    const forecastStart = Math.ceil(context.asOf.getTime() / HOUR_MS) * HOUR_MS;
    const hours = horizonHours[horizon];
    const forecastEnd = forecastStart + hours * HOUR_MS;

    const runs = await selectForecastRuns(db, bankIds, channels, context);

    const runChannel = new Map(runs.map((r) => [r.id, r.channel]));
    const runIds = runs.map((r) => r.id);
    const volByChannel = new Map<string, { forecast: number; usual: number }>();
    for (const ch of APP_CHANNELS) volByChannel.set(ch, { forecast: 0, usual: 0 });

    if (runIds.length > 0) {
      const pts = await db.select({
        runId: forecastPoints.runId,
        forecastVolume: forecastPoints.forecastVolume,
        usualVolume: forecastPoints.usualVolume,
      }).from(forecastPoints)
        .where(and(
          inArray(forecastPoints.runId, runIds),
          gte(forecastPoints.hourStart, new Date(forecastStart)),
          lt(forecastPoints.hourStart, new Date(forecastEnd)),
        ));
      for (const pt of pts) {
        const ch = runChannel.get(pt.runId);
        if (!ch) continue;
        const entry = volByChannel.get(ch)!;
        entry.forecast += pt.forecastVolume;
        entry.usual += pt.usualVolume ?? pt.forecastVolume;
      }
    }

    const total = Array.from(volByChannel.values()).reduce((sum, v) => sum + v.forecast, 0);
    return APP_CHANNELS.filter((channel) => channels.includes(channel)).map((channel) => {
      const { forecast, usual } = volByChannel.get(channel)!;
      const sharePct = total > 0 ? Math.round((forecast / total) * 100) : 0;
      const deltaPct = usual > 0 ? Math.round(((forecast - usual) / usual) * 1000) / 10 : 0;
      return {
        channel,
        volume: forecast,
        sharePct,
        deltaPct,
        hasPeak: activePeakChannels.has(channel),
      };
    }).sort((a, b) => b.volume - a.volume);
  }

  async getPinnedRun(
    db: DatabaseReader, scope: TenantScope, context: ReadContext,
    runId: string, focus: Date, horizon: ForecastHorizon,
  ) {
    const [run] = await db.select().from(forecastRuns).where(and(
      eq(forecastRuns.id, runId), eq(forecastRuns.isReplay, Boolean(context.demoStep)),
      lte(forecastRuns.issuedAt, context.asOf),
      scope.effectiveBankId ? eq(forecastRuns.bankId, scope.effectiveBankId) : undefined,
    ));
    if (!run) throw new NotFoundException('Forecast run or bucket not found.');
    const length = Math.min(horizonHours[horizon], run.horizonHours);
    const runEnd = +run.forecastStart + run.horizonHours * HOUR_MS;
    const start = new Date(Math.min(Math.max(+run.forecastStart, +focus), runEnd - length * HOUR_MS));
    const end = new Date(+start + length * HOUR_MS);
    const series = await db.select({
      timestamp: forecastPoints.hourStart, forecast: forecastPoints.forecastVolume,
      lowerBound: forecastPoints.lowerBound, upperBound: forecastPoints.upperBound,
      usualVolume: forecastPoints.usualVolume, actual: hourlyVolumes.volume, isModelPeak: forecastPoints.isPeak,
    }).from(forecastPoints)
      .leftJoin(hourlyVolumes, and(
        eq(hourlyVolumes.bankId, run.bankId), eq(hourlyVolumes.channel, run.channel),
        eq(hourlyVolumes.hourStart, forecastPoints.hourStart), eq(hourlyVolumes.isReplay, run.isReplay),
        lte(sql`${hourlyVolumes.hourStart} + interval '1 hour'`, context.asOf),
      ))
      .where(and(eq(forecastPoints.runId, runId), gte(forecastPoints.hourStart, start), lt(forecastPoints.hourStart, end)))
      .orderBy(forecastPoints.hourStart);
    const focusPoint = series.find((point) => +point.timestamp === +focus);
    if (!focusPoint) throw new NotFoundException('Forecast run or bucket not found.');
    return { runId, bankId: run.bankId, channel: run.channel, issuedAt: run.issuedAt, horizon, series, focusPoint,
      provenance: { source: runSource(run), issuedAt: run.issuedAt,
        modelVersions: [run.modelVersion], intervalLevel: Number(run.intervalLevel) } };
  }

  async getEventImpact(db: DatabaseReader, scope: TenantScope, context: ReadContext, eventId: string, channel?: string, selectedRunIds?: string[]) {
    const rows = await db.selectDistinctOn([forecastRuns.bankId, forecastRuns.channel, forecastPoints.hourStart], {
      bankId: forecastRuns.bankId, channel: forecastRuns.channel, runId: forecastRuns.id,
      eventVersion: forecastRunEvents.version, timestamp: forecastPoints.hourStart,
      withEvent: forecastPoints.forecastVolume, withoutEvent: forecastEventComparisons.forecastWithoutEvent,
      usualVolume: forecastPoints.usualVolume, lowerBound: forecastPoints.lowerBound, upperBound: forecastPoints.upperBound,
      isPeak: forecastPoints.isPeak, modelVersion: forecastRuns.modelVersion,
    }).from(forecastEventComparisons)
      .innerJoin(forecastPoints, and(eq(forecastPoints.runId, forecastEventComparisons.runId),
        eq(forecastPoints.hourStart, forecastEventComparisons.hourStart)))
      .innerJoin(forecastRuns, eq(forecastRuns.id, forecastPoints.runId))
      .innerJoin(forecastRunEvents, and(eq(forecastRunEvents.runId, forecastRuns.id),
        eq(forecastRunEvents.eventId, forecastEventComparisons.eventId)))
      .where(and(
        eq(forecastEventComparisons.eventId, eventId), eq(forecastRuns.isReplay, Boolean(context.demoStep)),
        lte(forecastRuns.issuedAt, context.asOf),
        scope.effectiveBankId ? eq(forecastRuns.bankId, scope.effectiveBankId) : undefined,
        channel ? eq(forecastRuns.channel, channel) : undefined,
        selectedRunIds ? inArray(forecastRuns.id, selectedRunIds) : undefined,
      ))
      .orderBy(forecastRuns.bankId, forecastRuns.channel, forecastPoints.hourStart,
        desc(forecastRuns.issuedAt), desc(forecastRuns.id));
    const items = rows.map((row) => ({
      ...row, difference: row.withEvent - row.withoutEvent,
      liftPct: deltaFromUsual(row.withEvent, row.withoutEvent),
    }));
    const largestIncrease = items.reduce<(typeof items)[number] | null>((largest, row) =>
      row.difference > (largest?.difference ?? 0) ? row : largest, null);
    return { eventId, items, largestIncrease, liftInterval: null };
  }
}
