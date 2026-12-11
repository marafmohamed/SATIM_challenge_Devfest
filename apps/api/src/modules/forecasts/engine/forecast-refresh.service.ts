import { Injectable, Logger } from '@nestjs/common';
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
  type EventRecord,
} from '../../../db/schema';
import { AlertEvaluatorService } from './alert-evaluator.service';
import type {
  EligibleEngineEvent,
  EngineHistoryPoint,
  EnginePredictResponse,
} from './forecast-engine.port';
import { HttpMlForecastEngine } from './http-ml.engine';

const HOUR_MS = 3_600_000;

export interface RefreshScope {
  bankIds?: AppBankId[];
  channels?: AppChannelId[];
  horizonHours?: number;
  reason?: string;
}

export interface RefreshResult {
  issuedAt: string;
  forecastStart: string;
  refreshedRuns: number;
  bankIds: AppBankId[];
  channels: AppChannelId[];
}

@Injectable()
export class ForecastRefreshService {
  private readonly logger = new Logger(ForecastRefreshService.name);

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
          withoutByEvent.set(ev.id, withoutRun);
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

          await this.alertEvaluator.evaluateRun(tx, {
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
      withPoints: sortedKeys.map((k) => aggWith.get(k)!),
      withoutPoints: sortedKeys.map((k) => aggWithout.get(k)!),
    };
  }
}
