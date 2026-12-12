import { Injectable } from '@nestjs/common';
import { and, desc, eq, gt, gte, ilike, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { DatabaseReader } from '../../db/database.service';
import type { AppBankId, AppChannelId } from '../../db/dataset-mapping';
import { banks, events, forecastPoints, forecastRuns } from '../../db/schema';
import type { TenantScope } from '../auth/auth.types';
import { visibleEvent } from '../events/event-read.service';
import { HOUR_MS, type ReadContext } from '../read-context';
import {
  RISK_THETA,
  SIMULATOR_VERSION,
  bankLoadCurve,
  suggestMitigations,
  summarize,
  type ChannelPoint,
  type MaintenanceWindow,
  type Suggestion,
} from './tech-sim';

export type CapacityHorizon = '24h' | '7d';

/**
 * Expected load against each bank's declared capacity (`banks.capacity_tx_per_hour`), from the
 * latest stored forecast of every channel. Maintenance / incident events lower availability.
 * Every technical number here is simulated (tech-sim-v1); volumes come from the forecast.
 */
@Injectable()
export class CapacityService {
  async getOutlook(db: DatabaseReader, scope: TenantScope, bankIds: AppBankId[], context: ReadContext, horizon: CapacityHorizon) {
    const replay = Boolean(context.demoStep);
    const windowStart = new Date(Math.ceil(context.asOf.getTime() / HOUR_MS) * HOUR_MS);
    const windowEnd = new Date(windowStart.getTime() + (horizon === '24h' ? 24 : 168) * HOUR_MS);

    const bankRows = bankIds.length
      ? await db.select({ id: banks.id, name: banks.name, externalCode: banks.externalCode, capacity: banks.capacityTxPerHour })
        .from(banks).where(inArray(banks.id, bankIds))
      : [];

    const runs = bankIds.length
      ? await db
        .selectDistinctOn([forecastRuns.bankId, forecastRuns.channel], {
          id: forecastRuns.id, bankId: forecastRuns.bankId, channel: forecastRuns.channel, modelVersion: forecastRuns.modelVersion,
        })
        .from(forecastRuns)
        .where(and(
          eq(forecastRuns.isReplay, replay),
          inArray(forecastRuns.bankId, bankIds),
          lte(forecastRuns.issuedAt, context.asOf),
          lte(forecastRuns.forecastStart, windowStart),
          gt(sql`${forecastRuns.forecastStart} + ${forecastRuns.horizonHours} * interval '1 hour'`, windowStart),
        ))
        .orderBy(forecastRuns.bankId, forecastRuns.channel, desc(forecastRuns.issuedAt), desc(forecastRuns.id))
      : [];
    const runById = new Map(runs.map((run) => [run.id, run]));
    const points = runs.length
      ? await db.select().from(forecastPoints).where(and(
        inArray(forecastPoints.runId, runs.map((run) => run.id)),
        gte(forecastPoints.hourStart, windowStart),
        lt(forecastPoints.hourStart, windowEnd),
      ))
      : [];

    const windowEvents = bankIds.length
      ? await db.select({
        id: events.id, title: events.title, bankId: events.bankId, mlEventType: events.mlEventType,
        startAt: events.startAt, endAt: events.endAt,
      }).from(events).where(and(
        visibleEvent(scope, context),
        eq(events.status, 'approved'),
        or(ilike(events.mlEventType, '%maintenance%'), ilike(events.mlEventType, '%incident%')),
        or(inArray(events.bankId, bankIds), isNull(events.bankId)),
        lt(events.startAt, windowEnd),
        gt(events.endAt, windowStart),
      ))
      : [];

    const pointsByBank = new Map<string, ChannelPoint[]>();
    for (const pt of points) {
      const run = runById.get(pt.runId);
      if (!run) continue;
      const list = pointsByBank.get(run.bankId) ?? [];
      list.push({
        hour: pt.hourStart.getTime(),
        channel: run.channel as AppChannelId,
        forecast: pt.forecastVolume,
        lower: pt.lowerBound,
        upper: pt.upperBound,
        peakScore: pt.peakScore === null ? null : Number(pt.peakScore),
      });
      pointsByBank.set(run.bankId, list);
    }

    const suggestions: Suggestion[] = [];
    const rank = { high: 0, medium: 1, low: 2 } as const;
    const bankOutlooks = bankRows
      .filter((bank) => bank.capacity && pointsByBank.has(bank.id))
      .map((bank) => {
        const windows: MaintenanceWindow[] = windowEvents
          .filter((ev) => !ev.bankId || ev.bankId === bank.id)
          .map((ev) => ({
            eventId: ev.id,
            title: ev.title,
            kind: (ev.mlEventType ?? '').toLowerCase().includes('incident') && !(ev.mlEventType ?? '').toLowerCase().includes('maintenance')
              ? 'incident' as const : 'maintenance' as const,
            start: ev.startAt.getTime(),
            end: ev.endAt.getTime(),
          }));
        const bankPoints = pointsByBank.get(bank.id)!;
        const curve = bankLoadCurve(bankPoints, bank.capacity!, windows, bank.externalCode);
        suggestions.push(...suggestMitigations(bank.id, bankPoints, bank.capacity!, windows, bank.externalCode));
        const summary = summarize(curve);
        return {
          bankId: bank.id,
          bankName: bank.name,
          capacity: bank.capacity!,
          ...summary,
          timeToActHours: summary.firstRiskyHour
            ? Math.max(0, Math.round((Date.parse(summary.firstRiskyHour) - context.asOf.getTime()) / HOUR_MS))
            : null,
          maintenance: windows.map((w) => ({
            eventId: w.eventId, title: w.title, kind: w.kind,
            start: new Date(w.start).toISOString(), end: new Date(w.end).toISOString(),
          })),
          points: curve,
        };
      })
      .sort((a, b) => rank[a.riskLevel] - rank[b.riskLevel] || b.maxLoad - a.maxLoad);

    const bankOrder = new Map(bankOutlooks.map((bank, index) => [bank.bankId, index]));
    suggestions.sort((a, b) => (bankOrder.get(a.bankId) ?? 0) - (bankOrder.get(b.bankId) ?? 0));

    return {
      asOf: context.asOf.toISOString(),
      horizon,
      windowStart: windowStart.toISOString(),
      windowEnd: windowEnd.toISOString(),
      theta: RISK_THETA,
      isSimulated: true,
      simulatorVersion: SIMULATOR_VERSION,
      modelVersions: [...new Set(runs.map((run) => run.modelVersion))],
      banks: bankOutlooks,
      suggestions: suggestions.slice(0, 4).map((s) => ({ ...s, bankName: bankRows.find((b) => b.id === s.bankId)?.name ?? s.bankId })),
    };
  }
}

export type CapacityOutlook = Awaited<ReturnType<CapacityService['getOutlook']>>;
