import { Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { DatabaseReader } from '../../db/database.service';
import { alerts, events, forecastPoints, forecastRuns } from '../../db/schema';
import type { TenantScope } from '../auth/auth.types';
import { visibleEvent } from '../events/event-read.service';
import type { ReadContext } from '../read-context';

const severityOrder = sql`case ${alerts.severity} when 'high' then 1 when 'medium' then 2 else 3 end`;

@Injectable()
export class AlertReadService {
  listPeaks(db: DatabaseReader, scope: TenantScope, context: ReadContext, filters: {
    status?: 'active' | 'acknowledged';
    severity?: 'high' | 'medium' | 'low';
    eventId?: string;
    id?: string;
  } = {}) {
    const bankId = scope.effectiveBankId;
    const { asOf } = context;
    const acknowledged = lte(alerts.acknowledgedAt, asOf);
    const stillActive = or(isNull(alerts.acknowledgedAt), gt(alerts.acknowledgedAt, asOf));
    return db.select({
      id: alerts.id,
      bankId: alerts.bankId,
      channel: alerts.channel,
      horizon: alerts.horizon,
      peakAt: alerts.peakAt,
      severity: alerts.severity,
      status: sql<'active' | 'acknowledged'>`case when ${acknowledged} then 'acknowledged' else 'active' end`,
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
      forecastRunId: alerts.forecastRunId,
      lowerBound: forecastPoints.lowerBound,
      upperBound: forecastPoints.upperBound,
      usualVolume: forecastPoints.usualVolume,
      intervalLevel: forecastRuns.intervalLevel,
    }).from(alerts)
      .innerJoin(forecastRuns, eq(alerts.forecastRunId, forecastRuns.id))
      .innerJoin(forecastPoints, and(
        eq(alerts.forecastRunId, forecastPoints.runId),
        eq(alerts.peakAt, forecastPoints.hourStart),
      ))
      .leftJoin(events, eq(alerts.eventId, events.id))
      .where(and(
        eq(alerts.type, 'expected_volume_peak'),
        lte(alerts.createdAt, asOf),
        lte(forecastRuns.issuedAt, asOf),
        eq(forecastRuns.isReplay, Boolean(context.demoStep)),
        bankId ? eq(alerts.bankId, bankId) : undefined,
        filters.status === 'acknowledged' ? acknowledged : undefined,
        filters.status === 'active' ? stillActive : undefined,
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
