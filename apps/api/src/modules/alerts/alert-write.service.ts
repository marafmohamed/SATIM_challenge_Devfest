import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lte, ne } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { APP_CHANNELS, getAppReferenceTime, type AppChannelId } from '../../db/dataset-mapping';
import { alerts, alertThresholds, auditEntries, events, forecastRuns, historicalPeakLabels } from '../../db/schema';
import type { AuthenticatedUser, TenantScope } from '../auth/auth.types';
import { AlertEvaluatorService } from '../forecasts/engine/alert-evaluator.service';
import { HOUR_MS, type ReadContext } from '../read-context';
import { AlertReadService } from './alert-read.service';

@Injectable()
export class AlertWriteService {
  constructor(
    private readonly database: DatabaseService,
    private readonly reads: AlertReadService,
    private readonly evaluator: AlertEvaluatorService,
  ) {}

  async acknowledge(user: AuthenticatedUser, id: string) {
    return this.database.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(alerts).where(eq(alerts.id, id)).for('update');
      if (!existing) throw new NotFoundException('Alert not found.');
      if (existing.forecastRunId) {
        const [run] = await tx.select({ isReplay: forecastRuns.isReplay })
          .from(forecastRuns)
          .where(eq(forecastRuns.id, existing.forecastRunId))
          .limit(1);
        if (run?.isReplay) throw new NotFoundException('Alert not found.');
      }

      // Idempotent if already acknowledged
      if (existing.status === 'acknowledged') {
        return existing;
      }

      const now = new Date();
      const [updated] = await tx
        .update(alerts)
        .set({
          status: 'acknowledged',
          acknowledgedBy: user.email,
          acknowledgedAt: now,
        })
        .where(eq(alerts.id, id))
        .returning();

      await tx.insert(auditEntries).values({
        action: 'alert_acknowledged',
        targetType: 'alert',
        targetId: updated.id,
        bankId: updated.bankId,
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        before: { status: 'active' },
        after: { status: 'acknowledged', channel: updated.channel, peakAt: updated.peakAt.toISOString() },
        comment: `Acknowledged ${updated.severity} ${updated.channel} peak alert.`,
        occurredAt: now,
      });

      return updated;
    });
  }

  async listThresholds() {
    const rows = await this.database.db
      .select()
      .from(alertThresholds)
      .where(and(eq(alertThresholds.windowHours, 24), ne(alertThresholds.channel, 'all')))
      .orderBy(asc(alertThresholds.channel));

    // Order cleanly to match UI channel order
    const order = new Map<string, number>(APP_CHANNELS.map((c, idx) => [c, idx]));
    return rows
      .sort((a, b) => (order.get(a.channel) ?? 99) - (order.get(b.channel) ?? 99))
      .map((row) => ({
        channel: row.channel,
        absoluteVolume: row.absoluteVolume,
        surgePct: row.surgePct,
        updatedBy: row.updatedBy,
        updatedAt: row.updatedAt.toISOString(),
      }));
  }

  async updateThreshold(
    user: AuthenticatedUser,
    channel: AppChannelId,
    input: { absoluteVolume: number; surgePct: number },
  ) {
    if (!Number.isFinite(input.absoluteVolume) || input.absoluteVolume < 0) {
      throw new BadRequestException('absoluteVolume must be a non-negative number.');
    }
    if (!Number.isFinite(input.surgePct) || input.surgePct < 0 || input.surgePct > 500) {
      throw new BadRequestException('surgePct must be between 0 and 500.');
    }

    const absVol = Math.round(input.absoluteVolume);
    const surgePct = Math.round(input.surgePct * 10) / 10;
    const now = new Date();

    return this.database.db.transaction(async (tx) => {
      const [prev] = await tx
        .select()
        .from(alertThresholds)
        .where(and(eq(alertThresholds.channel, channel), eq(alertThresholds.windowHours, 24)))
        .limit(1);

      const [updated] = await tx
        .insert(alertThresholds)
        .values({
          channel,
          windowHours: 24,
          absoluteVolume: absVol,
          surgePct,
          updatedBy: user.email,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [alertThresholds.channel, alertThresholds.windowHours],
          set: {
            absoluteVolume: absVol,
            surgePct,
            updatedBy: user.email,
            updatedAt: now,
          },
        })
        .returning();

      // Keep the 1h threshold rule aligned proportionally (~7% peak hour share)
      const hourlyEquivalent = Math.max(100, Math.round(absVol * 0.07));
      await tx
        .insert(alertThresholds)
        .values({
          channel,
          windowHours: 1,
          absoluteVolume: hourlyEquivalent,
          surgePct,
          updatedBy: user.email,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [alertThresholds.channel, alertThresholds.windowHours],
          set: {
            absoluteVolume: hourlyEquivalent,
            surgePct,
            updatedBy: user.email,
            updatedAt: now,
          },
        });

      await tx.insert(auditEntries).values({
        action: 'threshold_updated',
        targetType: 'threshold',
        targetId: channel,
        bankId: null,
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        before: prev ? { absoluteVolume: prev.absoluteVolume, surgePct: prev.surgePct } : null,
        after: { absoluteVolume: absVol, surgePct },
        comment: `Updated ${channel} threshold to ${absVol.toLocaleString()} / 24h (+${surgePct}% surge).`,
        occurredAt: now,
      });

      return {
        channel: updated.channel,
        absoluteVolume: updated.absoluteVolume,
        surgePct: updated.surgePct,
        updatedBy: updated.updatedBy,
        updatedAt: updated.updatedAt.toISOString(),
      };
    });
  }

  async previewThreshold(channel: AppChannelId, absoluteVolume: number, surgePct: number) {
    if (!Number.isFinite(absoluteVolume) || absoluteVolume < 0) {
      throw new BadRequestException('Invalid absoluteVolume.');
    }
    if (!Number.isFinite(surgePct) || surgePct < 0) {
      throw new BadRequestException('Invalid surgePct.');
    }
    const estimatedAlerts = await this.evaluator.estimateAlertsForThreshold(
      channel,
      absoluteVolume,
      surgePct,
      getAppReferenceTime(),
    );
    return { channel, absoluteVolume, surgePct, estimatedAlerts };
  }

  async getHistory(
    scope: TenantScope,
    context: ReadContext,
    filters: { period: '24h' | '7d' | '30d'; channels?: string[]; bankIds?: string[] },
  ) {
    const days = filters.period === '24h' ? 1 : filters.period === '7d' ? 7 : 30;
    const from = new Date(context.asOf.getTime() - days * 24 * HOUR_MS);

    const liveAlerts = await this.reads.listPeaks(this.database.db, scope, context, {
      channels: filters.channels,
      bankIds: filters.bankIds,
    });

    // Also include historical labeled peaks within the requested lookback window
    const histLabels = await this.database.db
      .select({
        id: historicalPeakLabels.id,
        startAt: historicalPeakLabels.startAt,
        bankId: historicalPeakLabels.bankId,
        channel: historicalPeakLabels.channel,
        labelType: historicalPeakLabels.labelType,
        linkedEventId: historicalPeakLabels.linkedEventId,
        eventTitle: events.title,
      })
      .from(historicalPeakLabels)
      .leftJoin(events, eq(historicalPeakLabels.linkedEventId, events.id))
      .where(and(
        gte(historicalPeakLabels.startAt, from),
        lte(historicalPeakLabels.startAt, context.asOf),
        filters.channels?.length ? inArray(historicalPeakLabels.channel, filters.channels) : undefined,
        !scope.isOperator && scope.bankId
          ? eq(historicalPeakLabels.bankId, scope.bankId)
          : filters.bankIds?.length
            ? inArray(historicalPeakLabels.bankId, filters.bankIds)
            : undefined,
      ))
      .orderBy(desc(historicalPeakLabels.startAt))
      .limit(60);

    const items = [
      ...liveAlerts.map((a) => ({
        alertId: a.id,
        bankId: a.bankId,
        channel: a.channel,
        severity: a.severity,
        trigger: a.trigger === 'absolute' ? 'volume' : (a.trigger ?? 'both'),
        status: a.status,
        firstSeen: a.createdAt.toISOString(),
        peakAt: a.peakAt.toISOString(),
        eventId: a.eventId,
        eventTitle: a.eventTitle,
      })),
      ...histLabels
        .filter((h) => h.labelType === 'pic_événement' || h.labelType === 'pic_inexpliqué')
        .map((h) => ({
          alertId: h.id,
          bankId: h.bankId,
          channel: h.channel,
          severity: h.labelType === 'pic_événement' ? ('high' as const) : ('medium' as const),
          trigger: h.labelType === 'pic_événement' ? ('both' as const) : ('surge' as const),
          status: 'acknowledged' as const,
          firstSeen: h.startAt.toISOString(),
          peakAt: h.startAt.toISOString(),
          eventId: h.linkedEventId,
          eventTitle: h.eventTitle,
        })),
    ];

    return { period: filters.period, through: context.asOf.toISOString(), items };
  }
}
