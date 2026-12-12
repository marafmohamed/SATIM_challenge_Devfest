import { BadRequestException, Injectable, Logger, ServiceUnavailableException, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lt, or } from 'drizzle-orm';
import { DatabaseService } from '../../../db/database.service';
import {
  APP_BANKS,
  APP_CHANNELS,
  getAppReferenceTime,
  type AppBankId,
  type AppChannelId,
} from '../../../db/dataset-mapping';
import {
  banks,
  events,
  eventVersions,
  forecastEventComparisons,
  forecastPoints,
  forecastRunEvents,
  forecastRuns,
  hourlyVolumes,
  type EventImpact,
  type EventRecord,
  type EventSourceType,
} from '../../../db/schema';
import { AlertEvaluatorService } from './alert-evaluator.service';
import type {
  EligibleEngineEvent,
  EngineHistoryPoint,
  EnginePredictResponse,
} from './forecast-engine.port';
import {
  TIMING_BUDGET_MS,
  TIMING_CONCURRENCY,
  TIMING_MAX_DURATION_MS,
  TIMING_MAX_SPAN_HOURS,
  TIMING_PAD_HOURS,
  TimingBudgetExceeded,
  pickSuggestions,
  runWithinBudget,
  timingCandidates,
  type TimingCheckResult,
  type TimingWindow,
  type TimingWindowScore,
} from './event-timing';
import { HttpMlForecastEngine } from './http-ml.engine';
import { topReasons } from './peak-drivers';
import { runSource, selectForecastRuns } from '../forecast-selection';

const HOUR_MS = 3_600_000;

export interface RefreshScope {
  bankIds?: AppBankId[];
  channels?: AppChannelId[];
  horizonHours?: number;
  reason?: string;
}

/** An event draft from the Declare form or the chat; never stored. */
export interface TimingDraft {
  startAt: Date;
  endAt: Date;
  channels: AppChannelId[];
  category: string;
  expectedImpact: EventImpact;
  confidence: string;
}

export interface RefreshResult {
  issuedAt: string;
  forecastStart: string;
  refreshedRuns: number;
  bankIds: AppBankId[];
  channels: AppChannelId[];
}

@Injectable()
export class ForecastRefreshService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ForecastRefreshService.name);

  private warmTimer?: NodeJS.Timeout;
  private warming = false;

  onApplicationBootstrap() {
    if (process.env.ML_ENGINE_MODE?.trim().toLowerCase() !== 'http') return;
    void this.warmForecasts();
    this.warmTimer = setInterval(() => void this.warmForecasts(), 30_000).unref();
  }

  onApplicationShutdown() {
    clearInterval(this.warmTimer);
  }

  private async warmForecasts() {
    if (this.warming) return;
    this.warming = true;
    try {
      const available = await this.engine.checkAvailability();
      const asOf = getAppReferenceTime();
      const runs = await selectForecastRuns(this.database.db, [...APP_BANKS], [...APP_CHANNELS], { asOf, demoStep: null });
      const nextHour = Math.ceil(+asOf / HOUR_MS) * HOUR_MS;
      for (const bankId of APP_BANKS) {
        const channels = APP_CHANNELS.filter((channel) => {
          const run = runs.find((item) => item.bankId === bankId && item.channel === channel);
          return !run || +run.forecastStart !== nextHour || (available && runSource(run) !== 'model');
        });
        if (channels.length) await this.refreshScope({ bankIds: [bankId], channels, reason: 'Forecast warm-up' });
      }
    } catch (error) {
      this.logger.warn(`Forecast warm-up failed: ${(error as Error).message}`);
    } finally {
      this.warming = false;
    }
  }

  constructor(
    private readonly database: DatabaseService,
    private readonly engine: HttpMlForecastEngine,
    private readonly alertEvaluator: AlertEvaluatorService,
  ) {}

  private async loadHistoryBySeries(
    bankIds: AppBankId[],
    channels: AppChannelId[],
    asOf: Date,
  ): Promise<Map<string, EngineHistoryPoint[]>> {
    const historyStart = new Date(asOf.getTime() - 84 * 24 * HOUR_MS);
    const rows = await this.database.db
      .select({
        bankId: hourlyVolumes.bankId,
        channel: hourlyVolumes.channel,
        hourStart: hourlyVolumes.hourStart,
        volume: hourlyVolumes.volume,
      })
      .from(hourlyVolumes)
      .where(and(
        eq(hourlyVolumes.isReplay, false),
        inArray(hourlyVolumes.bankId, bankIds),
        inArray(hourlyVolumes.channel, channels),
        gte(hourlyVolumes.hourStart, historyStart),
        lt(hourlyVolumes.hourStart, asOf),
      ));

    const map = new Map<string, EngineHistoryPoint[]>();
    for (const row of rows) {
      const key = `${row.bankId}|${row.channel}`;
      const list = map.get(key) ?? [];
      list.push({ hourStart: row.hourStart, volume: row.volume });
      map.set(key, list);
    }
    return map;
  }

  private async loadEligibleEvents(windowStart: Date, windowEnd: Date): Promise<EligibleEngineEvent[]> {
    const rows = await this.database.db
      .select()
      .from(events)
      .where(and(
        eq(events.isReplay, false),
        lt(events.startAt, windowEnd),
        gte(events.endAt, windowStart),
        or(eq(events.status, 'approved'), eq(events.status, 'org_private')),
      ));

    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const latestVersions = await this.database.db
      .selectDistinctOn([eventVersions.eventId], {
        eventId: eventVersions.eventId,
        version: eventVersions.version,
        eligibleAt: eventVersions.eligibleAt,
      })
      .from(eventVersions)
      .where(inArray(eventVersions.eventId, ids))
      .orderBy(eventVersions.eventId, desc(eventVersions.version));

    const verMap = new Map(latestVersions.map((v) => [v.eventId, v]));

    return rows
      .filter((ev) => !(ev.sourceType === 'calendar' && ev.confidence === 'proposed'))
      .map((ev) => {
        const ver = verMap.get(ev.id);
        return {
          id: ev.id,
          version: ver?.version ?? 1,
          title: ev.title,
          sourceType: ev.sourceType,
          mlEventType: ev.mlEventType,
          category: ev.category,
          startAt: ev.startAt,
          endAt: ev.endAt,
          channels: ev.channels,
          scopeRegion: ev.scopeRegion,
          bankId: ev.bankId,
          expectedImpact: ev.expectedImpact,
          confidence: ev.confidence,
          status: ev.status,
          eligibleAt: ver?.eligibleAt ?? ev.updatedAt,
        };
      });
  }

  /**
   * Executes the 2-pass with-event vs. without-event recalculation for the requested scope,
   * persists forecast_runs, forecast_points, forecast_run_events, forecast_event_comparisons,
   * and evaluates expected_volume_peak alerts.
   */
  async refreshScope(scope: RefreshScope = {}): Promise<RefreshResult> {
    const asOf = getAppReferenceTime();
    const forecastStartMs = Math.ceil(asOf.getTime() / HOUR_MS) * HOUR_MS;
    const forecastStart = new Date(forecastStartMs);
    const horizonHours = scope.horizonHours ?? 168;
    const windowEnd = new Date(forecastStartMs + horizonHours * HOUR_MS);

    const bankIds: AppBankId[] = scope.bankIds?.length ? scope.bankIds : [...APP_BANKS];
    const channels: AppChannelId[] = scope.channels?.length ? scope.channels : [...APP_CHANNELS];

    const bankRows = await this.database.db
      .select()
      .from(banks)
      .where(inArray(banks.id, bankIds));
    const bankRegionsMap = new Map(bankRows.map((b) => [b.id, b.primaryRegions ?? []]));

    const [historyMap, eligibleEvents] = await Promise.all([
      this.loadHistoryBySeries(bankIds, channels, asOf),
      this.loadEligibleEvents(forecastStart, windowEnd),
    ]);

    const runStamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    // Keep issuedAt <= forecastStart to satisfy forecast_runs_window_check
    const issuedAt = asOf;
    let refreshedRuns = 0;

    for (const bankId of bankIds) {
      const bankRegions = bankRegionsMap.get(bankId) ?? [];
      for (const channel of channels) {
        const history = historyMap.get(`${bankId}|${channel}`) ?? [];

        const seriesEvents = eligibleEvents.filter((ev) => {
          if (!ev.channels.includes(channel)) return false;
          if (ev.sourceType === 'declared') return ev.bankId === bankId;
          return true;
        });

        // Pass 1: With all eligible events E
        const withRun = await this.engine.predictSeries({
          bankId,
          channel,
          bankRegions,
          issuedAt,
          forecastStart,
          horizonHours,
          eligibleEvents: seriesEvents,
          history,
        });

        // Pass 2: Without each individual event (E \ {e}) for paired comparisons
        const withoutByEvent = new Map<string, EnginePredictResponse>();
        for (const ev of seriesEvents) {
          const withoutEvents = seriesEvents.filter((other) => other.id !== ev.id);
          const withoutRun = await this.engine.predictSeries({
            bankId,
            channel,
            bankRegions,
            issuedAt,
            forecastStart,
            horizonHours,
            eligibleEvents: withoutEvents,
            history,
          });
          if (withoutRun.modelVersion === withRun.modelVersion) withoutByEvent.set(ev.id, withoutRun);
        }

        await this.database.db.transaction(async (tx) => {
          const [savedRun] = await tx
            .insert(forecastRuns)
            .values({
              isReplay: false,
              requestKey: `live-refresh:${runStamp}:${bankId}:${channel}`,
              bankId,
              channel,
              issuedAt,
              forecastStart,
              horizonHours,
              modelVersion: withRun.modelVersion,
              intervalLevel: withRun.intervalLevel.toFixed(4),
            })
            .returning({ id: forecastRuns.id });

          await tx.insert(forecastPoints).values(
            withRun.points.map((pt) => ({
              runId: savedRun.id,
              hourStart: pt.hourStart,
              forecastVolume: pt.forecastVolume,
              lowerBound: pt.lowerBound,
              upperBound: pt.upperBound,
              usualVolume: pt.usualVolume,
              peakScore: pt.peakScore,
              isPeak: pt.isPeak,
              peakDrivers: pt.isPeak ? pt.peakDrivers : null,
            })),
          );

          if (seriesEvents.length > 0) {
            await tx.insert(forecastRunEvents).values(
              seriesEvents.map((ev) => ({
                runId: savedRun.id,
                eventId: ev.id,
                version: ev.version,
              })),
            );

            const comparisonRows: Array<typeof forecastEventComparisons.$inferInsert> = [];
            for (const ev of seriesEvents) {
              const withoutRun = withoutByEvent.get(ev.id);
              if (!withoutRun) continue;
              const startMs = ev.startAt.getTime() - 2 * HOUR_MS;
              const endMs = ev.endAt.getTime() + 2 * HOUR_MS;
              for (const pt of withoutRun.points) {
                const ms = pt.hourStart.getTime();
                if (ms >= startMs && ms <= endMs) {
                  comparisonRows.push({
                    runId: savedRun.id,
                    eventId: ev.id,
                    hourStart: pt.hourStart,
                    forecastWithoutEvent: pt.forecastVolume,
                  });
                }
              }
            }
            if (comparisonRows.length > 0) {
              await tx.insert(forecastEventComparisons).values(comparisonRows).onConflictDoNothing();
            }
          }

          if (!withRun.modelVersion.startsWith('fallback')) await this.alertEvaluator.evaluateRun(tx, {
            runId: savedRun.id,
            bankId,
            channel,
            forecastStart,
            issuedAt,
            points: withRun.points,
            events: seriesEvents,
          });
        });

        refreshedRuns += 1;
      }
    }

    return {
      issuedAt: issuedAt.toISOString(),
      forecastStart: forecastStart.toISOString(),
      refreshedRuns,
      bankIds,
      channels,
    };
  }

  /**
   * Convenience trigger invoked right after an event is declared/approved/rejected.
   */
  async refreshForEvent(event: Pick<EventRecord, 'bankId' | 'channels' | 'title'>): Promise<void> {
    try {
      const bankIds = event.bankId && APP_BANKS.includes(event.bankId as AppBankId)
        ? [event.bankId as AppBankId]
        : [...APP_BANKS];
      const channels = event.channels.filter((c): c is AppChannelId =>
        APP_CHANNELS.includes(c as AppChannelId),
      );
      if (channels.length === 0) return;

      await this.refreshScope({
        bankIds,
        channels,
        reason: `Event update: ${event.title}`,
      });
    } catch (err) {
      // Never roll back a committed governance decision if refresh fails
      this.logger.error(`Forecast refresh after event "${event.title}" failed: ${(err as Error).message}`);
    }
  }

  /**
   * Read-only hypothetical what-if simulation for a pending_approval (or any uncompared) event.
   * Never persists runs or raises official alerts.
   */
  async simulateEventImpact(params: {
    event: EventRecord;
    bankIds: AppBankId[];
    channel: AppChannelId;
  }): Promise<{
    withPoints: EnginePredictResponse['points'];
    withoutPoints: EnginePredictResponse['points'];
    modelVersion: string;
  }> {
    const { event, bankIds, channel } = params;
    const asOf = getAppReferenceTime();
    // Window centered around the event (±6h padding, capped to max 96h for crisp charts)
    const padBefore = 6 * HOUR_MS;
    const padAfter = 6 * HOUR_MS;
    const rawStart = Math.floor((event.startAt.getTime() - padBefore) / HOUR_MS) * HOUR_MS;
    const rawEnd = Math.ceil((event.endAt.getTime() + padAfter) / HOUR_MS) * HOUR_MS;
    const horizonHours = Math.max(24, Math.min(96, Math.round((rawEnd - rawStart) / HOUR_MS)));
    const forecastStart = new Date(rawStart);
    const windowEnd = new Date(rawStart + horizonHours * HOUR_MS);

    const scopedBanks = event.sourceType === 'declared' && event.bankId
      ? bankIds.filter((b) => b === event.bankId)
      : bankIds;
    const effectiveBanks: AppBankId[] = scopedBanks.length > 0 ? scopedBanks : ['bank_a'];

    const bankRows = await this.database.db
      .select()
      .from(banks)
      .where(inArray(banks.id, effectiveBanks));
    const bankRegionsMap = new Map(bankRows.map((b) => [b.id, b.primaryRegions ?? []]));

    const [historyMap, existingEligible] = await Promise.all([
      this.loadHistoryBySeries(effectiveBanks, [channel], asOf),
      this.loadEligibleEvents(forecastStart, windowEnd),
    ]);

    const syntheticEvent: EligibleEngineEvent = {
      id: event.id,
      version: 1,
      title: event.title,
      sourceType: event.sourceType,
      mlEventType: event.mlEventType,
      category: event.category,
      startAt: event.startAt,
      endAt: event.endAt,
      channels: event.channels,
      scopeRegion: event.scopeRegion,
      bankId: event.bankId,
      expectedImpact: event.expectedImpact,
      confidence: event.confidence,
      status: event.status,
      eligibleAt: asOf,
    };

    const withoutBase = existingEligible.filter((e) => e.id !== event.id);
    const withAll = [...withoutBase, syntheticEvent];

    const aggWith = new Map<number, EnginePredictResponse['points'][number]>();
    const aggWithout = new Map<number, EnginePredictResponse['points'][number]>();

    const versions = new Set<string>();
    for (const bankId of effectiveBanks) {
      const bankRegions = bankRegionsMap.get(bankId) ?? [];
      const history = historyMap.get(`${bankId}|${channel}`) ?? [];

      const [rWith, rWithout] = await Promise.all([
        this.engine.predictSeries({
          bankId,
          channel,
          bankRegions,
          issuedAt: asOf,
          forecastStart,
          horizonHours,
          eligibleEvents: withAll,
          history,
        }),
        this.engine.predictSeries({
          bankId,
          channel,
          bankRegions,
          issuedAt: asOf,
          forecastStart,
          horizonHours,
          eligibleEvents: withoutBase,
          history,
        }),
      ]);

      if (rWith.modelVersion !== rWithout.modelVersion) {
        throw new ServiceUnavailableException('Matching forecast runs are unavailable.');
      }
      versions.add(rWith.modelVersion);
      if (versions.size > 1) throw new ServiceUnavailableException('Matching forecast runs are unavailable.');

      for (let i = 0; i < rWith.points.length; i += 1) {
        const pw = rWith.points[i];
        const pwo = rWithout.points[i];
        const ms = pw.hourStart.getTime();

        const curW = aggWith.get(ms);
        if (!curW) {
          aggWith.set(ms, { ...pw });
        } else {
          const halfA = (curW.upperBound - curW.lowerBound) / 2;
          const halfB = (pw.upperBound - pw.lowerBound) / 2;
          const combinedHalf = Math.round(Math.hypot(halfA, halfB));
          const sumForecast = curW.forecastVolume + pw.forecastVolume;
          aggWith.set(ms, {
            ...curW,
            forecastVolume: sumForecast,
            usualVolume: curW.usualVolume + pw.usualVolume,
            lowerBound: Math.max(0, sumForecast - combinedHalf),
            upperBound: sumForecast + combinedHalf,
            peakScore: Math.max(curW.peakScore, pw.peakScore),
            isPeak: curW.isPeak || pw.isPeak,
          });
        }

        const curWo = aggWithout.get(ms);
        if (!curWo) {
          aggWithout.set(ms, { ...pwo });
        } else {
          const sumForecast = curWo.forecastVolume + pwo.forecastVolume;
          aggWithout.set(ms, {
            ...curWo,
            forecastVolume: sumForecast,
            usualVolume: curWo.usualVolume + pwo.usualVolume,
            peakScore: Math.max(curWo.peakScore, pwo.peakScore),
            isPeak: curWo.isPeak || pwo.isPeak,
          });
        }
      }
    }

    const sortedKeys = Array.from(aggWith.keys()).sort((a, b) => a - b);
    return {
      modelVersion: [...versions][0],
      withPoints: sortedKeys.map((k) => aggWith.get(k)!),
      withoutPoints: sortedKeys.map((k) => aggWithout.get(k)!),
    };
  }

  /**
   * Timing check for an event draft: hypothetical what-if runs for the chosen
   * window and nearby alternatives, scored by expected volume peaks.
   * Read-only: never persists runs and never raises alerts.
   */
  async checkEventTiming(
    draft: TimingDraft,
    caller: { bankId: string | null; isOperator: boolean },
  ): Promise<TimingCheckResult> {
    // A bank checks its own series; an operator (network) event applies to every bank.
    const bankIds: AppBankId[] = caller.isOperator || !caller.bankId
      ? [...APP_BANKS]
      : APP_BANKS.filter((id) => id === caller.bankId);
    if (bankIds.length === 0) throw new BadRequestException('Unknown bank.');
    return this.scoreTiming(draft, {
      bankIds,
      visibleBankIds: bankIds,
      sourceType: caller.isOperator ? 'calendar' : 'declared',
      ownerBankId: caller.isOperator ? null : caller.bankId,
      allowPast: false,
    });
  }

  /**
   * Peak risk of a stored event (pending or approved): the same what-if scoring
   * as the timing check, on the event's own banks, with the event itself left
   * out of the baseline so it is not counted twice.
   */
  async checkStoredEventTiming(
    event: EventRecord,
    viewer: { bankId: string | null; isOperator: boolean },
  ): Promise<TimingCheckResult> {
    // The operator scores the banks the event touches; a bank only ever its own series.
    const bankIds: AppBankId[] = !viewer.isOperator && viewer.bankId
      ? APP_BANKS.filter((id) => id === viewer.bankId)
      : event.sourceType === 'declared' && event.bankId
        ? APP_BANKS.filter((id) => id === event.bankId)
        : [...APP_BANKS];
    if (bankIds.length === 0) throw new BadRequestException('Unknown bank.');
    return this.scoreTiming({
      startAt: event.startAt,
      endAt: event.endAt,
      channels: event.channels.filter((ch): ch is AppChannelId => (APP_CHANNELS as readonly string[]).includes(ch)),
      category: event.category,
      expectedImpact: event.expectedImpact,
      confidence: event.confidence,
    }, {
      bankIds,
      visibleBankIds: viewer.isOperator || !viewer.bankId
        ? [...APP_BANKS]
        : APP_BANKS.filter((id) => id === viewer.bankId),
      sourceType: event.sourceType,
      ownerBankId: event.bankId,
      excludeEventId: event.id,
      allowPast: true,
    });
  }

  private async scoreTiming(
    draft: TimingDraft,
    scope: {
      bankIds: AppBankId[];
      /** Banks whose declared events may be named as overlaps. */
      visibleBankIds: AppBankId[];
      sourceType: EventSourceType;
      ownerBankId: string | null;
      excludeEventId?: string;
      /** Stored events may already have started: score them, suggest nothing. */
      allowPast: boolean;
    },
  ): Promise<TimingCheckResult> {
    const duration = draft.endAt.getTime() - draft.startAt.getTime();
    if (!(duration > 0) || duration > TIMING_MAX_DURATION_MS) {
      throw new BadRequestException('The event must end after it starts and last at most 7 days.');
    }
    const channels = [...new Set(draft.channels)];
    if (channels.length === 0) throw new BadRequestException('The event has no forecast channel.');
    // "Now" is the app's reference clock (APP_REFERENCE_TIME), the same date the Declare form treats as today.
    const asOf = getAppReferenceTime();
    const earliestStart = asOf.getTime();
    const isPast = draft.startAt.getTime() < earliestStart;
    if (isPast && !scope.allowPast) {
      throw new BadRequestException('The event window is in the past.');
    }
    const { bankIds } = scope;

    const original: TimingWindow = { startAt: draft.startAt, endAt: draft.endAt };
    const candidates = isPast ? [] : timingCandidates(original, earliestStart + HOUR_MS);
    const windows = [original, ...candidates];
    const pad = TIMING_PAD_HOURS * HOUR_MS;
    const floorHour = (ms: number) => Math.floor(ms / HOUR_MS) * HOUR_MS;
    const spanStart = new Date(floorHour(Math.min(...windows.map((w) => w.startAt.getTime())) - pad));
    const spanEnd = new Date(Math.max(...windows.map((w) => w.endAt.getTime())) + pad);
    const spanHours = Math.min(
      TIMING_MAX_SPAN_HOURS,
      Math.ceil((spanEnd.getTime() - spanStart.getTime()) / HOUR_MS),
    );

    const [historyMap, allEligible, bankRows] = await Promise.all([
      this.loadHistoryBySeries(bankIds, channels, asOf),
      this.loadEligibleEvents(spanStart, spanEnd),
      this.database.db.select().from(banks).where(inArray(banks.id, bankIds)),
    ]);
    const eligible = scope.excludeEventId
      ? allEligible.filter((ev) => ev.id !== scope.excludeEventId)
      : allEligible;
    const bankRegions = new Map(bankRows.map((b) => [b.id, b.primaryRegions ?? []]));

    const draftEvent = (window: TimingWindow): EligibleEngineEvent => ({
      id: scope.excludeEventId ?? 'timing-check-draft',
      version: 1,
      title: 'Draft event',
      sourceType: scope.sourceType,
      mlEventType: null,
      category: draft.category,
      startAt: window.startAt,
      endAt: window.endAt,
      channels,
      scopeRegion: 'national',
      bankId: scope.ownerBankId,
      expectedImpact: draft.expectedImpact,
      confidence: draft.confidence,
      status: 'approved',
      eligibleAt: asOf,
    });

    // Only events this caller may see are named (other banks' declarations stay private).
    const visibleTitles = (window: TimingWindow) => [...new Set(eligible
      .filter((ev) =>
        ev.startAt < window.endAt && ev.endAt > window.startAt &&
        ev.channels.some((ch) => channels.includes(ch as AppChannelId)) &&
        (ev.sourceType !== 'declared' || (ev.bankId !== null && scope.visibleBankIds.includes(ev.bankId as AppBankId))))
      .map((ev) => ev.title))].slice(0, 3);

    const series = bankIds.flatMap((bankId) => channels.map((channel) => ({ bankId, channel })));
    const request = (
      s: { bankId: AppBankId; channel: AppChannelId },
      forecastStart: Date,
      horizonHours: number,
      eligibleEvents: EligibleEngineEvent[],
    ) => ({
      bankId: s.bankId,
      channel: s.channel,
      bankRegions: bankRegions.get(s.bankId) ?? [],
      issuedAt: asOf,
      forecastStart,
      horizonHours,
      eligibleEvents,
      history: historyMap.get(`${s.bankId}|${s.channel}`) ?? [],
    });

    // One baseline run per series over the whole span, then one run per window with the draft:
    // series × (1 + windows) calls instead of series × 2 × windows.
    const windowRange = (window: TimingWindow) => {
      const forecastStart = new Date(floorHour(window.startAt.getTime() - pad));
      const horizonHours = Math.ceil((window.endAt.getTime() + pad - forecastStart.getTime()) / HOUR_MS);
      return { forecastStart, horizonHours };
    };
    const tasks: Array<() => Promise<EnginePredictResponse>> = [
      ...series.map((s) => () => this.engine.predictSeries(request(s, spanStart, spanHours, eligible))),
      ...windows.flatMap((window) => {
        const { forecastStart, horizonHours } = windowRange(window);
        const withEvents = [...eligible, draftEvent(window)];
        return series.map((s) => () => this.engine.predictSeries(request(s, forecastStart, horizonHours, withEvents)));
      }),
    ];

    const startedAt = Date.now();
    let runs: EnginePredictResponse[];
    try {
      runs = await runWithinBudget(tasks, TIMING_CONCURRENCY, startedAt + TIMING_BUDGET_MS);
    } catch (error) {
      if (error instanceof TimingBudgetExceeded) {
        this.logger.warn(`Timing check over budget (${tasks.length} engine calls, ${TIMING_BUDGET_MS} ms)`);
        throw new ServiceUnavailableException('timing_check_unavailable');
      }
      throw error;
    }

    // Never compare a model score with a fallback score inside one check.
    const versions = new Set(runs.map((run) => run.modelVersion));
    if (versions.size !== 1) {
      this.logger.warn(`Timing check mixed engines: ${[...versions].join(', ')}`);
      throw new ServiceUnavailableException('timing_check_unavailable');
    }
    const modelVersion = runs[0].modelVersion;
    this.logger.log(
      `Timing check scored ${windows.length} window(s) on ${series.length} series with ${modelVersion} ` +
      `in ${Date.now() - startedAt} ms (${tasks.length} engine calls)`,
    );

    const baselinePeak = new Set<string>();
    runs.slice(0, series.length).forEach((run, index) => {
      const { bankId, channel } = series[index];
      for (const point of run.points) {
        if (point.isPeak) baselinePeak.add(`${bankId}|${channel}|${point.hourStart.getTime()}`);
      }
    });

    const scores: TimingWindowScore[] = windows.map((window, windowIndex) => {
      const peaks = new Set<string>();
      const newPeaks = new Set<string>();
      const drivers: EnginePredictResponse['points'][number]['peakDrivers'][] = [];
      let maxPeakScore = 0;
      series.forEach(({ bankId, channel }, seriesIndex) => {
        const run = runs[series.length * (1 + windowIndex) + seriesIndex];
        for (const point of run.points) {
          maxPeakScore = Math.max(maxPeakScore, point.peakScore);
          if (!point.isPeak) continue;
          const hour = point.hourStart.getTime();
          const key = `${channel}|${hour}`;
          peaks.add(key);
          drivers.push(point.peakDrivers);
          if (!baselinePeak.has(`${bankId}|${channel}|${hour}`)) newPeaks.add(key);
        }
      });
      const peakHoursByChannel: Record<string, number> = {};
      for (const key of peaks) {
        const channel = key.split('|')[0];
        peakHoursByChannel[channel] = (peakHoursByChannel[channel] ?? 0) + 1;
      }
      return {
        startAt: window.startAt.toISOString(),
        endAt: window.endAt.toISOString(),
        peakHours: peaks.size,
        newPeakHours: newPeaks.size,
        peakHoursByChannel,
        maxPeakScore: Math.round(maxPeakScore * 100) / 100,
        overlapping: visibleTitles(window),
        reasons: topReasons(drivers),
      };
    });
    const [originalScore, ...candidateScores] = scores;

    return {
      original: originalScore,
      suggestions: pickSuggestions(originalScore, candidateScores),
      candidatesChecked: candidateScores.length,
      bankIds,
      channels,
      modelVersion,
      engine: modelVersion.startsWith('fallback') ? 'fallback' : 'model',
      hypothetical: true,
    };
  }
}
