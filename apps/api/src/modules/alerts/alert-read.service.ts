import { Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, gt, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { DatabaseReader } from '../../db/database.service';
import { APP_BANKS, APP_CHANNELS } from '../../db/dataset-mapping';
import { runSource, selectForecastRuns } from '../forecasts/forecast-selection';
import { alerts, events, forecastPoints, forecastRuns, type ForecastHorizon } from '../../db/schema';
import type { TenantScope } from '../auth/auth.types';
import { visibleEvent } from '../events/event-read.service';
import type { ReadContext } from '../read-context';

/** The peak model's alert cutoff: an hour scored below it is not an expected volume peak. */
export const PEAK_MODEL_CUTOFF = 0.3;
import { pickSuggestedAction } from './suggested-action';

const severityOrder = sql`case ${alerts.severity} when 'high' then 1 when 'medium' then 2 else 3 end`;

@Injectable()
export class AlertReadService {
  async listPeaks(db: DatabaseReader, scope: TenantScope, context: ReadContext, filters: {
    status?: 'active' | 'acknowledged';
    severity?: 'high' | 'medium' | 'low';
    horizon?: ForecastHorizon;
    channels?: string[];
    bankIds?: string[];
    eventId?: string;
    id?: string;
  } = {}) {
    const isReplay = Boolean(context.demoStep);
    const bankId = scope.effectiveBankId;
    const { asOf } = context;

    const acknowledgedCond = isReplay
      ? lte(alerts.acknowledgedAt, asOf)
      : eq(alerts.status, 'acknowledged');
    const activeCond = isReplay
      ? or(isNull(alerts.acknowledgedAt), gt(alerts.acknowledgedAt, asOf))
      : eq(alerts.status, 'active');

    const bankFilterCond = !scope.isOperator
      ? (bankId ? eq(alerts.bankId, bankId) : undefined)
      : filters.bankIds?.length
        ? inArray(alerts.bankId, filters.bankIds)
        : bankId
          ? eq(alerts.bankId, bankId)
          : undefined;

    const selectedRunIds = filters.status === 'acknowledged' ? [] : (
      await selectForecastRuns(db, bankId ? [bankId] : filters.bankIds ?? [...APP_BANKS],
        filters.channels ?? [...APP_CHANNELS], context)
    ).filter((run) => ['model', 'replay'].includes(runSource(run))).map((run) => run.id);
    const rows = await db.select({
      id: alerts.id,
      type: alerts.type,
      bankId: alerts.bankId,
      channel: alerts.channel,
      horizon: alerts.horizon,
      peakAt: alerts.peakAt,
      severity: alerts.severity,
      status: sql<'active' | 'acknowledged'>`case when ${acknowledgedCond} then 'acknowledged' else 'active' end`,
      createdAt: alerts.createdAt,
      forecastVolume: alerts.forecastVolume,
      thresholdValue: alerts.thresholdValue,
      thresholdWindowHours: alerts.thresholdWindowHours,
      absoluteThreshold: alerts.absoluteThreshold,
      surgeThresholdPct: alerts.surgeThresholdPct,
      trigger: alerts.trigger,
      reason: alerts.reason,
      suggestedAction: alerts.suggestedAction,
      eventId: alerts.eventId,
      eventTitle: events.title,
      eventCategory: events.category,
      forecastRunId: alerts.forecastRunId,
      lowerBound: forecastPoints.lowerBound,
      upperBound: forecastPoints.upperBound,
      usualVolume: forecastPoints.usualVolume,
      peakScore: forecastPoints.peakScore,
      peakDrivers: forecastPoints.peakDrivers,
      intervalLevel: forecastRuns.intervalLevel,
      acknowledgedBy: alerts.acknowledgedBy,
      acknowledgedAt: alerts.acknowledgedAt,
    }).from(alerts)
      .innerJoin(forecastRuns, eq(alerts.forecastRunId, forecastRuns.id))
      .innerJoin(forecastPoints, and(
        eq(alerts.forecastRunId, forecastPoints.runId),
        eq(alerts.peakAt, forecastPoints.hourStart),
      ))
      .leftJoin(events, eq(alerts.eventId, events.id))
      .where(and(
        eq(alerts.type, 'expected_volume_peak'),
        eq(forecastRuns.isReplay, isReplay),
        isReplay ? lte(alerts.createdAt, asOf) : undefined,
        isReplay ? lte(forecastRuns.issuedAt, asOf) : undefined,
        bankFilterCond,
        filters.channels?.length ? inArray(alerts.channel, filters.channels) : undefined,
        filters.horizon ? eq(alerts.horizon, filters.horizon) : undefined,
        filters.status === 'acknowledged' ? acknowledgedCond : undefined,
        filters.status === 'active' ? activeCond : undefined,
        or(acknowledgedCond, and(inArray(alerts.forecastRunId, selectedRunIds),
          gte(alerts.peakAt, asOf))),
        // Hide unacknowledged alerts on hours the peak model scored below its cutoff (fired by
        // thresholds alone before the rule required both). Acknowledged ones stay as history;
        // alerts without a score (demo replay) are kept.
        or(acknowledgedCond, isNull(forecastPoints.peakScore), gte(forecastPoints.peakScore, PEAK_MODEL_CUTOFF)),
        filters.status === 'active' && !scope.isOperator
          ? gt(sql`${alerts.peakAt} + interval '1 hour'`, asOf) : undefined,
        filters.id ? eq(alerts.id, filters.id) : undefined,
        filters.eventId ? eq(alerts.eventId, filters.eventId) : undefined,
        filters.severity ? eq(alerts.severity, filters.severity) : undefined,
        or(isNull(alerts.eventId), and(
          visibleEvent(scope, context),
          or(eq(events.status, 'approved'), eq(events.bankId, alerts.bankId)),
        )),
      ))
      .orderBy(severityOrder, asc(alerts.peakAt), asc(alerts.id));

    // Suggested check from channel + event type (or the model's top reason), also for seeded alerts.
    return rows.map((row) => {
      const action = pickSuggestedAction({
        channel: row.channel,
        category: row.eventCategory,
        drivers: row.peakDrivers,
      });
      return {
        ...row,
        suggestedAction: action.fromEventType ? action.text : row.suggestedAction,
        suggestedActionKey: action.key,
      };
    });
  }

  listActivePeaks(db: DatabaseReader, scope: TenantScope, context: ReadContext) {
    return this.listPeaks(db, scope, context, { status: 'active' });
  }

  async detail(db: DatabaseReader, scope: TenantScope, context: ReadContext, id: string) {
    const [alert] = await this.listPeaks(db, scope, context, { id });
    if (!alert) throw new NotFoundException('Alert not found.');
    return alert;
  }
}
