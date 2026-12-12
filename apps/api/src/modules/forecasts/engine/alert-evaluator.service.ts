import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { DatabaseReader } from '../../../db/database.service';
import { DatabaseService } from '../../../db/database.service';
import { APP_BANKS, type AppBankId, type AppChannelId } from '../../../db/dataset-mapping';
import {
  alerts,
  alertThresholds,
  forecastPoints,
  forecastRuns,
  type AlertSeverity,
  type AlertTrigger,
  type ForecastHorizon,
} from '../../../db/schema';
import { pickSuggestedAction } from '../../alerts/suggested-action';
import { BANK_CHANNEL_HOURLY_CUTOFF } from './deterministic-fallback.engine';
import type { EligibleEngineEvent, EngineForecastPoint } from './forecast-engine.port';

const HOUR_MS = 3_600_000;

/** The channel's default verification action (no event type). */
export function suggestedActionForChannel(channel: string): string {
  return pickSuggestedAction({ channel }).text;
}

/**
 * Scales a network-wide channel threshold to a single bank proportionally to its
 * calibrated hourly capacity share so per-bank peak alerts stay realistic.
 */
export function bankHourlyThresholdFor(
  bankId: AppBankId,
  channel: AppChannelId,
  networkHourlyThreshold?: number | null,
): number {
  const defaultBankCutoff = BANK_CHANNEL_HOURLY_CUTOFF[bankId][channel];
  if (!networkHourlyThreshold || networkHourlyThreshold <= 0) return defaultBankCutoff;

  const networkDefaultSum = APP_BANKS.reduce(
    (sum, b) => sum + BANK_CHANNEL_HOURLY_CUTOFF[b][channel],
    0,
  );
  if (networkDefaultSum <= 0) return defaultBankCutoff;
  return Math.max(50, Math.round(networkHourlyThreshold * (defaultBankCutoff / networkDefaultSum)));
}

@Injectable()
export class AlertEvaluatorService {
  constructor(private readonly database: DatabaseService) {}

  /**
   * Evaluates a newly saved forecast run: an hour qualifies only when the peak model flags it
   * and it crosses the configured 1h volume or surge threshold,
   * upserting the highest-signal expected_volume_peak alert for the series without
   * duplicating or losing existing acknowledgement state.
   */
  async evaluateRun(
    tx: DatabaseReader & {
      insert: DatabaseService['db']['insert'];
      update: DatabaseService['db']['update'];
      delete: DatabaseService['db']['delete'];
    },
    params: {
      runId: string;
      bankId: AppBankId;
      channel: AppChannelId;
      forecastStart: Date;
      issuedAt: Date;
      points: EngineForecastPoint[];
      events: EligibleEngineEvent[];
    },
  ): Promise<void> {
    const [hourlyRule] = await tx
      .select()
      .from(alertThresholds)
      .where(and(eq(alertThresholds.channel, params.channel), eq(alertThresholds.windowHours, 1)))
      .limit(1);

    const cutoff = bankHourlyThresholdFor(params.bankId, params.channel, hourlyRule?.absoluteVolume);
    const surgeThresholdPct = hourlyRule?.surgePct ?? 28;
    const eventById = new Map(params.events.map((e) => [e.id, e]));

    // Pick peak points and select the single strongest peak per series/window so alerts stay crisp
    let best: {
      point: EngineForecastPoint;
      trigger: AlertTrigger;
      surgePct: number;
      event: EligibleEngineEvent | null;
    } | null = null;

    for (const point of params.points) {
      if (point.forecastVolume < 200) continue;
      const surgePct = point.usualVolume > 0
        ? ((point.forecastVolume - point.usualVolume) / point.usualVolume) * 100
        : 0;
      const crossesAbs = point.forecastVolume >= cutoff;
      const crossesSurge = point.usualVolume >= 80 && surgePct >= surgeThresholdPct;
      // An alert needs both signals: the peak model flags the hour (score at or above its
      // 0.30 cutoff) AND the volume or surge threshold is crossed. Thresholds alone fired on
      // routine busy hours the model scores near zero.
      if (!point.isPeak || (!crossesAbs && !crossesSurge)) continue;

      const trigger: AlertTrigger =
        crossesAbs && crossesSurge ? 'both' : crossesAbs ? 'absolute' : 'surge';
      const linkedEvent =
        (point.primaryEventId ? eventById.get(point.primaryEventId) : undefined)
        ?? params.events.find(
          (ev) =>
            ev.channels.includes(params.channel)
            && ev.startAt.getTime() <= point.hourStart.getTime()
            && ev.endAt.getTime() > point.hourStart.getTime(),
        )
        ?? null;

      if (
        !best
        || point.peakScore > best.point.peakScore
        || (point.peakScore === best.point.peakScore && point.forecastVolume > best.point.forecastVolume)
      ) {
        best = { point, trigger, surgePct: Math.round(surgePct * 10) / 10, event: linkedEvent };
      }
    }

    if (!best) return;

    const leadHours = Math.max(
      1,
      Math.round((best.point.hourStart.getTime() - params.forecastStart.getTime()) / HOUR_MS),
    );
    const horizon: ForecastHorizon = leadHours <= 1 ? '1h' : leadHours <= 24 ? '24h' : '7d';
    const severity: AlertSeverity =
      best.point.peakScore >= 0.75 || best.point.forecastVolume >= cutoff * 1.15
        ? 'high'
        : best.point.peakScore >= 0.45
          ? 'medium'
          : 'low';

    const eventLabel = best.event?.title ?? 'seasonal intraday demand';
    const surgeText = best.surgePct > 0 ? `+${best.surgePct}% vs usual` : 'above hourly threshold';
    const reason = `Expected volume peak (${surgeText}) associated with ${eventLabel}.`;

    // Check if an alert already exists for this exact (bankId, channel, peakAt, type)
    const [existing] = await tx
      .select()
      .from(alerts)
      .where(and(
        eq(alerts.bankId, params.bankId),
        eq(alerts.channel, params.channel),
        eq(alerts.peakAt, best.point.hourStart),
        eq(alerts.type, 'expected_volume_peak'),
      ))
      .limit(1);

    if (existing) {
      await tx
        .update(alerts)
        .set({
          forecastRunId: params.runId,
          forecastVolume: best.point.forecastVolume,
          thresholdValue: cutoff,
          absoluteThreshold: cutoff,
          surgeThresholdPct,
          trigger: best.trigger,
          severity,
          horizon,
          eventId: best.event?.id ?? existing.eventId,
          reason,
        })
        .where(eq(alerts.id, existing.id));
    } else {
      await tx.insert(alerts).values({
        type: 'expected_volume_peak',
        severity,
        horizon,
        channel: params.channel,
        bankId: params.bankId,
        eventId: best.event?.id ?? null,
        peakAt: best.point.hourStart,
        forecastVolume: best.point.forecastVolume,
        thresholdValue: cutoff,
        forecastRunId: params.runId,
        trigger: best.trigger,
        thresholdWindowHours: 1,
        absoluteThreshold: cutoff,
        surgeThresholdPct,
        reason,
        suggestedAction: pickSuggestedAction({
          channel: params.channel,
          category: best.event?.category,
          drivers: best.point.peakDrivers,
        }).text,
        status: 'active',
        createdAt: params.issuedAt,
      });
    }
  }

  /**
   * Read-only preview of how many expected_volume_peak alerts would fire across the
   * latest live 7-day forecast runs if the operator saves (absoluteVolume, surgePct).
   * Accepts daily (24h) absoluteVolume as shown in the Thresholds UI.
   */
  async estimateAlertsForThreshold(
    channel: AppChannelId,
    dailyAbsoluteVolume: number,
    surgePct: number,
    asOf: Date,
  ): Promise<number> {
    const db = this.database.db;
    const latestRuns = await db
      .selectDistinctOn([forecastRuns.bankId], {
        id: forecastRuns.id,
        bankId: forecastRuns.bankId,
        forecastStart: forecastRuns.forecastStart,
      })
      .from(forecastRuns)
      .where(and(
        eq(forecastRuns.channel, channel),
        eq(forecastRuns.isReplay, false),
        lte(forecastRuns.issuedAt, asOf),
        gte(forecastRuns.forecastStart, new Date(asOf.getTime() - 24 * HOUR_MS)),
      ))
      .orderBy(forecastRuns.bankId, desc(forecastRuns.issuedAt), desc(forecastRuns.id));

    if (latestRuns.length === 0) return 0;

    // Convert daily (24h) threshold to peak-hour equivalent (~7% of daily total in peak hour)
    const approxHourlyNetwork = Math.round(dailyAbsoluteVolume * 0.07);
    const runIds = latestRuns.map((r) => r.id);
    const runBankMap = new Map(latestRuns.map((r) => [r.id, r.bankId as AppBankId]));

    const points = await db
      .select()
      .from(forecastPoints)
      .where(inArray(forecastPoints.runId, runIds));

    // Count distinct (bankId, localDay) model-flagged peak hours that breach either proposed
    // rule (same two-signal rule as evaluateRun)
    const triggeredKeys = new Set<string>();
    for (const pt of points) {
      const bankId = runBankMap.get(pt.runId);
      if (!bankId || !pt.isPeak) continue;
      const bankCutoff = bankHourlyThresholdFor(bankId, channel, approxHourlyNetwork);
      const usual = pt.usualVolume ?? 0;
      const surge = usual > 0 ? ((pt.forecastVolume - usual) / usual) * 100 : 0;
      if (pt.forecastVolume >= bankCutoff || (usual >= 80 && surge >= surgePct)) {
        const dayKey = new Date(pt.hourStart.getTime() + HOUR_MS).toISOString().slice(0, 10);
        triggeredKeys.add(`${bankId}:${dayKey}`);
      }
    }

    return triggeredKeys.size;
  }
}
