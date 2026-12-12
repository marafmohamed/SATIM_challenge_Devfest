import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { DatabaseReader } from '../../db/database.service';
import {
  APP_BANKS,
  APP_CHANNELS,
  type AppBankId,
  type AppChannelId,
} from '../../db/dataset-mapping';
import {
  alertThresholds,
  events,
  forecastEvaluations,
  forecastPoints,
  forecastRuns,
  historicalPeakLabels,
  hourlyVolumes,
  type EventRecord,
} from '../../db/schema';
import type { TenantScope } from '../auth/auth.types';
import { visibleEvent } from '../events/event-read.service';
import { HOUR_MS, type ReadContext } from '../read-context';
import { bankHourlyThresholdFor } from './engine/alert-evaluator.service';
import { BANK_CHANNEL_HOURLY_CUTOFF } from './engine/deterministic-fallback.engine';
import { ForecastRefreshService } from './engine/forecast-refresh.service';
import { selectForecastRuns } from './forecast-selection';
import { ForecastReadService } from './forecast-read.service';

const DAY_MS = 24 * HOUR_MS;

function algiersDateKey(date: Date): string {
  return new Date(date.getTime() + HOUR_MS).toISOString().slice(0, 10);
}

@Injectable()
export class ForecastAnalyticsService {
  constructor(
    private readonly reads: ForecastReadService,
    private readonly refresh: ForecastRefreshService,
  ) {}

  /**
   * Daily timeline combining real hourly_volumes (grouped by Africa/Algiers local day),
   * saved forecast_points, same-weekday-last-week baseline, historical_peak_labels,
   * and visible events. Powers the History tab & Events Calendar peak overlays.
   */
  async getDailyTimeline(
    db: DatabaseReader,
    scope: TenantScope,
    bankIds: AppBankId[],
    channels: AppChannelId[],
    context: ReadContext,
    range: { from?: Date; to?: Date } = {},
  ) {
    // For the History & Model Quality views, always read the rich 22-month real hourly_volumes
    // (isReplay = false) so switching demo replay steps (D-7..D-6..Event Day) never collapses
    // History into a 2-point straight line.
    const replay = false;
    const historyAnchor = context.demoStep ? new Date('2026-11-01T00:00:00+01:00') : context.asOf;
    const defaultFrom = new Date(historyAnchor.getTime() - 90 * DAY_MS);
    const defaultTo = new Date(historyAnchor.getTime() + 8 * DAY_MS);
    const from = range.from ?? defaultFrom;
    const to = range.to ?? defaultTo;
    // Fetch 7 extra days before `from` so same-weekday-last-week baseline is available from day 1
    const obsFrom = new Date(from.getTime() - 7 * DAY_MS);

    // 1. Daily actual volumes grouped by Algiers date directly in SQL (fast even over 22 months!)
    const actualRows = await db
      .select({
        day: sql<string>`to_char(${hourlyVolumes.hourStart} AT TIME ZONE 'Africa/Algiers', 'YYYY-MM-DD')`,
        total: sql<number>`sum(${hourlyVolumes.volume})::int`,
      })
      .from(hourlyVolumes)
      .where(and(
        eq(hourlyVolumes.isReplay, replay),
        inArray(hourlyVolumes.bankId, bankIds),
        inArray(hourlyVolumes.channel, channels),
        gte(hourlyVolumes.hourStart, obsFrom),
        lt(hourlyVolumes.hourStart, to),
      ))
      .groupBy(sql`to_char(${hourlyVolumes.hourStart} AT TIME ZONE 'Africa/Algiers', 'YYYY-MM-DD')`)
      .orderBy(sql`1`);

    const actualByDay = new Map(actualRows.map((r) => [r.day, Number(r.total)]));

    // 2. Daily forecast sums from latest runs covering [from, to]
    const selected = await selectForecastRuns(db, bankIds, channels, { asOf: historyAnchor, demoStep: null });
    const latestRuns = await db
      .selectDistinctOn([forecastRuns.bankId, forecastRuns.channel, forecastRuns.forecastStart], {
        id: forecastRuns.id,
      })
      .from(forecastRuns)
      .where(and(
        eq(forecastRuns.isReplay, replay),
        sql`${forecastRuns.modelVersion} like 'nounou-jury-v2%'`,
        lt(forecastRuns.forecastStart, historyAnchor),
        inArray(forecastRuns.bankId, bankIds),
        inArray(forecastRuns.channel, channels),
        lte(forecastRuns.issuedAt, historyAnchor),
        lt(forecastRuns.forecastStart, to),
        gte(sql`${forecastRuns.forecastStart} + ${forecastRuns.horizonHours} * interval '1 hour'`, from),
      ))
      .orderBy(
        forecastRuns.bankId,
        forecastRuns.channel,
        forecastRuns.forecastStart,
        desc(forecastRuns.issuedAt),
        desc(forecastRuns.id),
      );

    const forecastByDay = new Map<string, { forecast: number; lower: number; upper: number; usual: number; isPeak: boolean }>();
    const timelineRunIds = [...new Set([...latestRuns.map((run) => run.id), ...selected.map((run) => run.id)])];
    if (timelineRunIds.length > 0) {
      const fRows = await db
        .select({
          day: sql<string>`to_char(${forecastPoints.hourStart} AT TIME ZONE 'Africa/Algiers', 'YYYY-MM-DD')`,
          forecast: sql<number>`sum(${forecastPoints.forecastVolume})::int`,
          lower: sql<number>`sum(${forecastPoints.lowerBound})::int`,
          upper: sql<number>`sum(${forecastPoints.upperBound})::int`,
          usual: sql<number>`sum(coalesce(${forecastPoints.usualVolume}, ${forecastPoints.forecastVolume}))::int`,
          hasPeak: sql<boolean>`bool_or(${forecastPoints.isPeak} and ${forecastRuns.modelVersion} like 'nounou-jury-v2%')`,
        })
        .from(forecastPoints)
        .innerJoin(forecastRuns, eq(forecastPoints.runId, forecastRuns.id))
        .where(and(
          inArray(forecastPoints.runId, timelineRunIds),
          gte(forecastPoints.hourStart, from),
          lt(forecastPoints.hourStart, to),
        ))
        .groupBy(sql`to_char(${forecastPoints.hourStart} AT TIME ZONE 'Africa/Algiers', 'YYYY-MM-DD')`);

      for (const row of fRows) {
        forecastByDay.set(row.day, {
          forecast: Number(row.forecast),
          lower: Number(row.lower),
          upper: Number(row.upper),
          usual: Number(row.usual),
          isPeak: Boolean(row.hasPeak),
        });
      }
    }

    // 3. Historical peak labels overlapping [from, to]
    const labels = await db
      .select()
      .from(historicalPeakLabels)
      .where(and(
        inArray(historicalPeakLabels.channel, channels),
        lt(historicalPeakLabels.startAt, to),
        gte(historicalPeakLabels.endAt, from),
        or(sql`${historicalPeakLabels.bankId} IS NULL`, inArray(historicalPeakLabels.bankId, bankIds)),
      ));

    const peakLabelDays = new Set<string>();
    for (const lbl of labels) {
      if (lbl.labelType === 'baisse_événement' || lbl.labelType === 'incident_baisse' || lbl.labelType === 'maintenance') {
        continue;
      }
      let cursor = new Date(lbl.startAt.getTime());
      while (cursor < lbl.endAt) {
        peakLabelDays.add(algiersDateKey(cursor));
        cursor = new Date(cursor.getTime() + DAY_MS);
      }
    }

    // 4. Visible events overlapping [from, to] — map each event to its SINGLE highest-volume day
    //    so multi-day events never clutter the chart with repeated labels on consecutive days.
    const historyContext: ReadContext = context.demoStep
      ? { asOf: historyAnchor, demoStep: null }
      : context;
    const evRows = await db
      .select({
        id: events.id,
        startAt: events.startAt,
        endAt: events.endAt,
        channels: events.channels,
        expectedImpact: events.expectedImpact,
        status: events.status,
      })
      .from(events)
      .where(and(
        visibleEvent(scope, historyContext),
        lt(events.startAt, to),
        gte(events.endAt, from),
      ));

    const matchingEvents = evRows.filter(
      (ev) =>
        ev.status !== 'rejected'
        && ev.status !== 'withdrawn'
        && ev.channels.some((c) => channels.includes(c as AppChannelId)),
    );
    const eventPeakDayMap = new Map<string, string>();
    const impactRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
    const sortedMatchingEvents = [...matchingEvents].sort(
      (a, b) => (impactRank[b.expectedImpact] ?? 0) - (impactRank[a.expectedImpact] ?? 0),
    );
    for (const ev of sortedMatchingEvents) {
      let bestDay: string | null = null;
      let bestVol = -1;
      const startDay = algiersDateKey(ev.startAt);
      const endDay = algiersDateKey(new Date(ev.endAt.getTime() - 1));
      let curMs = Date.parse(`${startDay}T00:00:00+01:00`);
      const stopMs = Date.parse(`${endDay}T00:00:00+01:00`);
      while (curMs <= stopMs) {
        const dKey = algiersDateKey(new Date(curMs));
        const vol = actualByDay.get(dKey) ?? forecastByDay.get(dKey)?.forecast ?? 0;
        if (vol > bestVol) {
          bestVol = vol;
          bestDay = dKey;
        }
        curMs += DAY_MS;
      }
      if (bestDay && !eventPeakDayMap.has(bestDay)) {
        eventPeakDayMap.set(bestDay, ev.id);
      }
    }

    // 5. Daily threshold for selected banks & channels
    const dailyRules = await db
      .select()
      .from(alertThresholds)
      .where(and(inArray(alertThresholds.channel, channels), eq(alertThresholds.windowHours, 24)));
    const dailyRuleMap = new Map(dailyRules.map((r) => [r.channel, r.absoluteVolume]));

    let dailyThreshold = 0;
    for (const ch of channels) {
      const fullNetworkDaily = dailyRuleMap.get(ch) ?? 120_000;
      const netWeight = APP_BANKS.reduce((s, b) => s + BANK_CHANNEL_HOURLY_CUTOFF[b][ch], 0);
      const selWeight = bankIds.reduce((s, b) => s + BANK_CHANNEL_HOURLY_CUTOFF[b][ch], 0);
      dailyThreshold += Math.round(fullNetworkDaily * (netWeight > 0 ? selWeight / netWeight : 1));
    }

    // 6. Emit contiguous daily timeline points in Africa/Algiers local dates
    const startDayStr = algiersDateKey(from);
    const endDayStr = algiersDateKey(to);
    const nowDayStr = algiersDateKey(historyAnchor);
    const startMidnight = Date.parse(`${startDayStr}T00:00:00+01:00`);
    const endMidnight = Date.parse(`${endDayStr}T00:00:00+01:00`);

    const timeline: Array<{
      date: string;
      timestamp: string;
      actual?: number;
      forecast: number;
      forecastAvailable?: boolean;
      lowerBound: number;
      upperBound: number;
      baseline: number;
      threshold: number;
      isPeak: boolean;
      peakDetected?: 'caught' | 'missed' | 'false_alarm';
      eventId?: string;
      thresholdCrossed?: boolean;
    }> = [];

    for (let ms = startMidnight; ms <= endMidnight; ms += DAY_MS) {
      const d = new Date(ms);
      const dateStr = algiersDateKey(d);
      const prevWeekStr = algiersDateKey(new Date(ms - 7 * DAY_MS));
      const actual = dateStr < nowDayStr ? actualByDay.get(dateStr) : undefined;
      const saved = forecastByDay.get(dateStr);
      const prevWeekActual = actualByDay.get(prevWeekStr);

      // Baseline = same weekday last week (matching ML handoff)
      const baseline = prevWeekActual ?? saved?.usual ?? actual ?? 0;

      if (actual === undefined && !saved) continue;
      const forecast = saved?.forecast ?? 0;
      const lowerBound = saved?.lower ?? 0;
      const upperBound = saved?.upper ?? 0;

      // Calibrated daily peak detection: require real aggregated daily threshold breach
      // (or strong surge >= +22% above baseline on high-volume days) rather than single-bank micro-blips.
      const highVolumeFloor = Math.round(dailyThreshold * 0.78);
      const actualSurgePeak =
        actual !== undefined && baseline > 0 && actual >= highVolumeFloor && actual >= baseline * 1.22;
      const labeledAndElevated =
        peakLabelDays.has(dateStr) && actual !== undefined && actual >= Math.round(dailyThreshold * 0.9);

      const predictedPeak = saved?.isPeak === true;
      const actualPeak = (actual !== undefined && actual >= dailyThreshold) || actualSurgePeak || labeledAndElevated;

      let peakDetected: 'caught' | 'missed' | 'false_alarm' | undefined;
      if (actual !== undefined && saved) {
        if (actualPeak && predictedPeak) {
          peakDetected = 'caught';
        } else if (actualPeak && !predictedPeak) {
          peakDetected = 'missed';
        } else if (!actualPeak && predictedPeak) {
          peakDetected = 'false_alarm';
        }
      }

      const linkedEventId = eventPeakDayMap.get(dateStr);

      timeline.push({
        date: dateStr,
        timestamp: new Date(ms + 12 * HOUR_MS).toISOString(),
        ...(actual !== undefined ? { actual } : {}),
        forecast,
        forecastAvailable: Boolean(saved),
        lowerBound,
        upperBound,
        baseline,
        threshold: dailyThreshold,
        isPeak: predictedPeak || actualPeak,
        ...(peakDetected ? { peakDetected } : {}),
        ...(linkedEventId ? { eventId: linkedEventId } : {}),
      });
    }

    return timeline;
  }

  /**
   * Dynamic Model Quality metrics reacting to the selected [startDate, endDate] scrubber
   * window + bank/channel filters, paired with held-out Oct 2026 byHorizon evaluations.
   */
  async getModelMetrics(
    db: DatabaseReader,
    scope: TenantScope,
    bankIds: AppBankId[],
    channels: AppChannelId[],
    context: ReadContext,
    range: { startDate?: string; endDate?: string } = {},
  ) {
    const historyAnchor = context.demoStep ? new Date('2026-11-01T00:00:00+01:00') : context.asOf;
    const endDate = range.endDate
      ? new Date(`${range.endDate}T23:59:59+01:00`)
      : new Date(historyAnchor.getTime() - HOUR_MS);
    const startDate = range.startDate
      ? new Date(`${range.startDate}T00:00:00+01:00`)
      : new Date(endDate.getTime() - 30 * DAY_MS);

    const series = await this.getDailyTimeline(db, scope, bankIds, channels, context, {
      from: startDate,
      to: endDate,
    });
    const observed = series.filter((pt) => pt.forecastAvailable && pt.actual !== undefined && pt.actual > 0);

    // Load held-out October 2026 evaluations from DB
    const evalRows = await db
      .select()
      .from(forecastEvaluations)
      .orderBy(asc(forecastEvaluations.horizon));

    const byHorizon = (['1h', '24h', '7d'] as const).map((h) => {
      const row = evalRows.find((r) => r.horizon === h);
      if (!row || row.mape == null || row.baselineMape == null
          || row.actualPeaks <= 0 || row.actualNonPeaks <= 0) {
        throw new ServiceUnavailableException('Held-out model evaluation is unavailable.');
      }
      const modelMape = Number(row.mape);
      const baselineMape = Number(row.baselineMape);
      const peakDetectionRate = Math.round((row.peakHits / row.actualPeaks) * 1000) / 10;
      const falseAlarmRate = Math.round((row.falseAlarms / row.actualNonPeaks) * 1000) / 10;
      return { horizon: h, modelMape, baselineMape, peakDetectionRate, falseAlarmRate };
    });

    const reference = byHorizon[1];
    const mape = reference.modelMape;
    const baselineMape = reference.baselineMape;
    const heldOut = evalRows.find((row) => row.horizon === '24h');
    return {
      modelName: evalRows[0]?.modelVersion ?? 'count-v2+peak-v2 (trained through 2026-10-31)',
      baselineName: evalRows[0]?.baselineName ?? 'Same hour last week',
      mape,
      baselineMape,
      improvementFactor: Math.round(baselineMape / mape * 10) / 10,
      peaksCaught: heldOut?.peakHits ?? 0,
      peaksTotal: heldOut?.actualPeaks ?? 0,
      peakDetectionRate: reference.peakDetectionRate,
      falseAlarms: heldOut?.falseAlarms ?? 0,
      falseAlarmRate: reference.falseAlarmRate,
      lastEvaluatedAt: (evalRows[0]?.evaluatedAt ?? context.asOf).toISOString(),
      byHorizon,
      testSeries: observed,
    };
  }

  /**
   * Full EventImpactDetail for the Event Impact tab & Event Sheet:
   * returns paired with/without-event hourly series, per-channel summaries,
   * peak composition, driver factors, and hypothetical flag for pending events.
   */
  async getRichEventImpact(
    db: DatabaseReader,
    scope: TenantScope,
    bankIds: AppBankId[],
    context: ReadContext,
    event: EventRecord,
    requestedChannel?: AppChannelId,
  ) {
    const affectedChannels = event.channels.filter((c): c is AppChannelId =>
      APP_CHANNELS.includes(c as AppChannelId),
    );
    const primaryChannel: AppChannelId = affectedChannels[0] ?? 'internet';
    const selectedChannel: AppChannelId =
      requestedChannel && affectedChannels.includes(requestedChannel)
        ? requestedChannel
        : primaryChannel;

    const isHypothetical = event.status === 'pending_approval' || event.status === 'rejected';
    // Fetch hourly threshold rules for all affected channels
    const hourlyRules = await db
      .select()
      .from(alertThresholds)
      .where(and(inArray(alertThresholds.channel, affectedChannels.length ? affectedChannels : [selectedChannel]), eq(alertThresholds.windowHours, 1)));
    const ruleMap = new Map(hourlyRules.map((r) => [r.channel, r.absoluteVolume]));

    const effectiveBanks = event.sourceType === 'declared' && event.bankId && bankIds.includes(event.bankId as AppBankId)
      ? [event.bankId as AppBankId]
      : bankIds;

    const chosen = isHypothetical || context.demoStep ? undefined
      : await selectForecastRuns(db, effectiveBanks, affectedChannels, context);
    const stored = await this.reads.getEventImpact(db, scope, context, event.id, undefined, chosen?.map((run) => run.id));
    const models = new Set<string>();

    const thresholdForChannel = (ch: AppChannelId) =>
      effectiveBanks.reduce(
        (sum, b) => sum + bankHourlyThresholdFor(b, ch, ruleMap.get(ch)),
        0,
      );

    // Build per-channel summaries and selectedChannel hourly series via simulation engine
    const channelSummaries = [];
    let selectedSeries: Array<{
      timestamp: string;
      actual?: number;
      forecast: number;
      withoutEvent: number;
      lowerBound: number;
      upperBound: number;
      baseline: number;
      threshold: number;
      isPeak: boolean;
      eventId?: string;
      thresholdCrossed?: boolean;
    }> = [];

    let peakWith = 0;
    let peakWithout = 0;
    let peakUsual = 0;
    let peakTimestamp = event.startAt.toISOString();
    let hoursAboveSelected = 0;

    for (const ch of (affectedChannels.length ? affectedChannels : [selectedChannel])) {
      let sim: Awaited<ReturnType<ForecastRefreshService['simulateEventImpact']>>;
      if (isHypothetical && !context.demoStep) {
        sim = await this.refresh.simulateEventImpact({ event, bankIds: effectiveBanks, channel: ch });
      } else {
        const items = stored.items.filter((row) => row.channel === ch && effectiveBanks.includes(row.bankId as AppBankId));
        const groups = new Map<number, typeof items>();
        for (const row of items) {
          const bucket = groups.get(+row.timestamp) ?? [];
          bucket.push(row);
          groups.set(+row.timestamp, bucket);
        }
        for (const row of items) models.add(row.modelVersion);
        const banksWithPairs = new Set(items.map((row) => row.bankId));
        const expected = context.demoStep ? banksWithPairs.size
          : chosen?.filter((run) => run.channel === ch).length ?? 0;
        const pairs = [...groups.values()].filter((bucket) => bucket.length === expected
          && (context.demoStep || expected === effectiveBanks.length))
          .sort((a, b) => +a[0].timestamp - +b[0].timestamp);
        const points = pairs.map((rows) => ({
          hourStart: rows[0].timestamp,
          forecastVolume: rows.reduce((sum, row) => sum + row.withEvent, 0),
          usualVolume: rows.reduce((sum, row) => sum + (row.usualVolume ?? row.withoutEvent), 0),
          lowerBound: rows.reduce((sum, row) => sum + row.lowerBound, 0),
          upperBound: rows.reduce((sum, row) => sum + row.upperBound, 0),
          leadHour: 0, intervalLevel: 0.8, peakScore: 0, peakThreshold: 0.3,
          isPeak: rows.some((row) => row.isPeak), peakDrivers: [], primaryEventId: event.id,
        }));
        sim = { modelVersion: items[0]?.modelVersion, withPoints: points, withoutPoints: points.map((point, index) => ({
          ...point, forecastVolume: pairs[index].reduce((sum, row) => sum + row.withoutEvent, 0),
        })) };
      }
      if (sim.modelVersion) models.add(sim.modelVersion);
      if (models.size > 1 || sim.withPoints.length === 0) continue;
      const chThreshold = thresholdForChannel(ch);

      let maxW = 0;
      let maxWo = 0;
      let maxUsual = 0;
      let maxTs = event.startAt.toISOString();
      let hoursAbove = 0;
      let sumW = 0;
      let sumWo = 0;

      // Also check real observed actuals if the event is in the past
      const startMs = sim.withPoints[0]?.hourStart.getTime() ?? event.startAt.getTime();
      const endMs = (sim.withPoints[sim.withPoints.length - 1]?.hourStart.getTime() ?? event.endAt.getTime()) + HOUR_MS;
      const obsRows = ch === selectedChannel
        ? await db
            .select({
              hourStart: hourlyVolumes.hourStart,
              total: sql<number>`sum(${hourlyVolumes.volume})::int`,
            })
            .from(hourlyVolumes)
            .where(and(
              eq(hourlyVolumes.isReplay, Boolean(context.demoStep)),
              inArray(hourlyVolumes.bankId, effectiveBanks),
              eq(hourlyVolumes.channel, ch),
              gte(hourlyVolumes.hourStart, new Date(startMs)),
              lt(hourlyVolumes.hourStart, new Date(endMs)),
              lte(sql`${hourlyVolumes.hourStart} + interval '1 hour'`, context.asOf),
            ))
            .groupBy(hourlyVolumes.hourStart)
        : [];
      const obsMap = new Map(obsRows.map((r) => [r.hourStart.getTime(), Number(r.total)]));

      const pointsForSelected: typeof selectedSeries = [];
      for (let i = 0; i < sim.withPoints.length; i += 1) {
        const pw = sim.withPoints[i];
        const pwo = sim.withoutPoints[i] ?? pw;
        const inEvent = pw.hourStart >= event.startAt && pw.hourStart < event.endAt;
        if (inEvent) {
          sumW += pw.forecastVolume;
          sumWo += pwo.forecastVolume;
          if (pw.forecastVolume > maxW) {
            maxW = pw.forecastVolume;
            maxWo = pwo.forecastVolume;
            maxUsual = pw.usualVolume;
            maxTs = pw.hourStart.toISOString();
          }
          if (pw.forecastVolume >= chThreshold) hoursAbove += 1;
        }
        if (ch === selectedChannel) {
          const obsVal = obsMap.get(pw.hourStart.getTime());
          pointsForSelected.push({
            timestamp: pw.hourStart.toISOString(),
            ...(obsVal !== undefined ? { actual: obsVal } : {}),
            forecast: pw.forecastVolume,
            withoutEvent: pwo.forecastVolume,
            lowerBound: pw.lowerBound,
            upperBound: pw.upperBound,
            baseline: pw.usualVolume,
            threshold: chThreshold,
            isPeak: pw.isPeak,
            thresholdCrossed: pw.forecastVolume >= chThreshold,
            ...(inEvent ? { eventId: event.id } : {}),
          });
        }
      }

      const liftPct = sumWo > 0 ? Math.round(((sumW - sumWo) / sumWo) * 1000) / 10 : null;

      channelSummaries.push({
        channel: ch,
        peakWithEvent: maxW,
        peakWithoutEvent: maxWo,
        threshold: chThreshold,
        hoursAboveThreshold: hoursAbove,
        crossesThreshold: maxW >= chThreshold,
        liftPct,
        liftRangeLowPct: null,
        liftRangeHighPct: null,
      });

      if (ch === selectedChannel) {
        selectedSeries = pointsForSelected;
        peakWith = maxW;
        peakWithout = maxWo;
        peakUsual = maxUsual;
        peakTimestamp = maxTs;
        hoursAboveSelected = hoursAbove;
      }
    }

    return {
      // Legacy API_CONTRACT §2 fields
      eventId: event.id,
      items: stored.items,
      largestIncrease: stored.largestIncrease,
      modelVersion: models.size === 1 ? [...models][0] : null,
      liftInterval: null,
      // Rich EventImpactDetail fields matching apps/web/src/lib/data/types.ts
      isHypothetical,
      primaryChannel,
      selectedChannel,
      series: models.size === 1 ? selectedSeries : [],
      channelSummaries: models.size === 1 ? channelSummaries : [],
      peakComposition: {
        peakTimestamp,
        usualVolume: peakUsual,
        otherCalendarEffect: Math.max(0, peakWithout - peakUsual),
        selectedEventLift: peakWith - peakWithout,
        forecastWithEvent: peakWith,
        forecastWithoutEvent: peakWithout,
        threshold: thresholdForChannel(selectedChannel),
        hoursAboveThreshold: hoursAboveSelected,
      },
      factors: [] as Array<{ id: string; contributionPct: number; isPrimaryEvent: boolean }>,
    };
  }
}
