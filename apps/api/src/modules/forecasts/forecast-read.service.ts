import { Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, ne, sql } from 'drizzle-orm';
import type { DatabaseReader } from '../../db/database.service';
import {
  alertThresholds, forecastEventComparisons, forecastPoints, forecastRunEvents,
  forecastRuns, hourlyVolumes, paymentChannels, type ForecastHorizon,
} from '../../db/schema';
import type { ReadContext } from '../read-context';
import { HOUR_MS, REPLAY_BANKS, REPLAY_CHANNELS } from '../read-context';
import type { TenantScope } from '../auth/auth.types';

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

@Injectable()
export class ForecastReadService {
  async getSnapshot(db: DatabaseReader, scopedBanks: string[], context: ReadContext, filters: {
    channel?: string; horizon?: ForecastHorizon;
  } = {}) {
    const { asOf } = context;
    const replay = Boolean(context.demoStep);
    const bankIds = replay ? scopedBanks.filter((bank) => REPLAY_BANKS.includes(bank)) : scopedBanks;
    const historyEnd = Math.floor(asOf.getTime() / HOUR_MS) * HOUR_MS;
    const forecastStart = Math.ceil(asOf.getTime() / HOUR_MS) * HOUR_MS;
    const historyStart = historyEnd - HISTORY_HOURS * HOUR_MS;
    const forecastEnd = forecastStart + horizons[2].hours * HOUR_MS;
    const channels = await db.select({ code: paymentChannels.code }).from(paymentChannels)
      .where(filters.channel ? eq(paymentChannels.code, filters.channel) : ne(paymentChannels.code, 'all'));
    if (filters.channel && !channels.length) throw new NotFoundException('Payment channel not found.');
    const channelCodes = channels.map(({ code }) => code)
      .filter((code) => !replay || REPLAY_CHANNELS.includes(code));
    const expectedSeries = bankIds.length * channelCodes.length;

    const runs = await db.selectDistinctOn([forecastRuns.bankId, forecastRuns.channel], {
      id: forecastRuns.id,
    }).from(forecastRuns)
      .where(and(
        inArray(forecastRuns.bankId, bankIds),
        inArray(forecastRuns.channel, channelCodes),
        eq(forecastRuns.isReplay, replay),
        lte(forecastRuns.issuedAt, asOf),
        lte(forecastRuns.forecastStart, new Date(forecastStart)),
        gt(
          sql`${forecastRuns.forecastStart} + ${forecastRuns.horizonHours} * interval '1 hour'`,
          new Date(forecastStart),
        ),
      ))
      .orderBy(
        asc(forecastRuns.bankId),
        asc(forecastRuns.channel),
        desc(forecastRuns.issuedAt),
        desc(forecastRuns.id),
      );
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
        gte(forecastPoints.hourStart, new Date(historyStart)),
        lt(forecastPoints.hourStart, new Date(historyEnd)),
      ))
      .orderBy(forecastRuns.bankId, forecastRuns.channel, forecastPoints.hourStart,
        desc(forecastRuns.issuedAt), desc(forecastRuns.id));

    const forecastsByHour = new Map<number, Point[]>();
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

    const future = Array.from({ length: horizons[2].hours }, (_, offset) => {
      const hour = forecastStart + offset * HOUR_MS;
      const points = forecastsByHour.get(hour) ?? [];
      const singleSeries = expectedSeries === 1 ? points[0] : undefined;
      return {
        timestamp: new Date(hour),
        forecast: sumComplete(points.map((point) => point.forecastVolume), expectedSeries),
        usualVolume: sumComplete(points.map((point) => point.usualVolume), expectedSeries),
        lowerBound: singleSeries?.lowerBound ?? null,
        upperBound: singleSeries?.upperBound ?? null,
        runIds: points.map((point) => point.runId).sort(),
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
      const singleSeries = expectedSeries === 1 ? points[0] : undefined;
      return {
        timestamp: new Date(hour),
        actual: sumComplete(actualsByHour.get(hour) ?? [], expectedSeries),
        forecast: sumComplete(points.map((point) => point.forecastVolume), expectedSeries),
        lowerBound: singleSeries?.lowerBound ?? null,
        upperBound: singleSeries?.upperBound ?? null,
        runIds: points.map((point) => point.runId).sort(),
      };
    });
    const selectedHours = filters.horizon ? horizonHours[filters.horizon] : CHART_HOURS;
    const displayedFuture = future.slice(0, selectedHours);
    const futureTimeline = displayedFuture.map((point) => ({
      timestamp: point.timestamp,
      actual: null,
      forecast: point.forecast,
      lowerBound: point.lowerBound,
      upperBound: point.upperBound,
      runIds: point.runIds,
    }));
    const availability = summaries[2].totalForecast !== null
      ? 'available'
      : forecastRows.length ? 'partial' : 'unavailable';

    const [threshold] = expectedSeries === 1 && !replay
      ? await db.select().from(alertThresholds).where(and(
        eq(alertThresholds.channel, channelCodes[0]), eq(alertThresholds.windowHours, 1),
      ))
      : [];
    const cutoffs = threshold ? displayedFuture.map(({ usualVolume }) =>
      usualVolume && usualVolume > 0
        ? Math.min(threshold.absoluteVolume, usualVolume * (1 + threshold.surgePct / 100))
        : threshold.absoluteVolume,
    ) : [];

    return {
      availability,
      forecastStart: new Date(forecastStart),
      runIds,
      horizons: summaries,
      timeline: [...history, ...futureTimeline],
      thresholdValue: cutoffs.length && cutoffs.every((cutoff) => cutoff === cutoffs[0]) ? cutoffs[0] : null,
    };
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
      usualVolume: forecastPoints.usualVolume, actual: hourlyVolumes.volume,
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
    return { runId, bankId: run.bankId, channel: run.channel, issuedAt: run.issuedAt, horizon, series, focusPoint };
  }

  async getEventImpact(db: DatabaseReader, scope: TenantScope, context: ReadContext, eventId: string, channel?: string) {
    const rows = await db.selectDistinctOn([forecastRuns.bankId, forecastRuns.channel, forecastPoints.hourStart], {
      bankId: forecastRuns.bankId, channel: forecastRuns.channel, runId: forecastRuns.id,
      eventVersion: forecastRunEvents.version, timestamp: forecastPoints.hourStart,
      withEvent: forecastPoints.forecastVolume, withoutEvent: forecastEventComparisons.forecastWithoutEvent,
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
