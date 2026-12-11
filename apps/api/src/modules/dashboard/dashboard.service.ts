import { Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { banks } from '../../db/schema';
import { AlertReadService } from '../alerts/alert-read.service';
import type { TenantScope } from '../auth/auth.types';
import { EventReadService } from '../events/event-read.service';
import { ForecastReadService } from '../forecasts/forecast-read.service';
import { HOUR_MS, type ReadContext } from '../read-context';

function currentAlgiersMonth(asOf: Date) {
  const algiers = new Date(asOf.getTime() + HOUR_MS);
  const year = algiers.getUTCFullYear();
  const month = algiers.getUTCMonth();
  return {
    from: new Date(Date.UTC(year, month, 1) - HOUR_MS),
    to: new Date(Date.UTC(year, month + 1, 1) - HOUR_MS),
  };
}

function eventDayComparison(timeline: Awaited<ReturnType<ForecastReadService['getSnapshot']>>['timeline'], asOf: Date) {
  const algiers = new Date(+asOf + HOUR_MS);
  const localDate = algiers.toISOString().slice(0, 10);
  const midnight = Date.parse(`${localDate}T00:00:00+01:00`);
  const completed = timeline.filter(({ timestamp }) => +timestamp >= midnight && +timestamp + HOUR_MS <= +asOf);
  let matchedHours = 0;
  let actualTotal = 0;
  let absoluteError = 0;
  for (const { actual, forecast } of completed) {
    if (actual === null || forecast === null) continue;
    matchedHours += 1;
    actualTotal += actual;
    absoluteError += Math.abs(actual - forecast);
  }
  return {
    localDate, metric: 'wape', matchedHours, expectedHours: Math.floor((+asOf - midnight) / HOUR_MS),
    errorPct: actualTotal > 0 ? Math.round(10_000 * absoluteError / actualTotal) / 100 : null,
  };
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly database: DatabaseService,
    private readonly forecasts: ForecastReadService,
    private readonly alerts: AlertReadService,
    private readonly events: EventReadService,
  ) {}

  getOverview(scope: TenantScope, context: ReadContext) {
    const { asOf, demoStep } = context;
    return this.database.db.transaction(async (db) => {
      const bankId = scope.effectiveBankId;
      const bankRows = await db.select().from(banks)
        .where(bankId ? eq(banks.id, bankId) : undefined).orderBy(asc(banks.id));
      if (bankId && bankRows.length === 0) throw new NotFoundException('Bank not found.');

      const forecast = await this.forecasts.getSnapshot(db, bankRows.map(({ id }) => id), context);
      const activeAlerts = await this.alerts.listActivePeaks(db, scope, context);
      const eventOverview = await this.events.getOverview(
        db, scope, context, new Date(asOf.getTime() + 7 * 24 * HOUR_MS),
      );

      const calendar = currentAlgiersMonth(asOf);
      const firstChartHour = forecast.timeline[0].timestamp;
      const lastChartHour = forecast.timeline[forecast.timeline.length - 1].timestamp;
      const visibleEvents = await this.events.list(db, scope, context, {
        from: new Date(Math.min(+calendar.from, +firstChartHour)),
        to: new Date(Math.max(+calendar.to, +lastChartHour + HOUR_MS)),
      });
      // Recommended check: most severe first, then the hour the peak model scores highest.
      const severityRank = { high: 0, medium: 1, low: 2 } as const;
      const featured = [...activeAlerts].sort((a, b) =>
        severityRank[a.severity] - severityRank[b.severity]
        || (Number(b.peakScore) || 0) - (Number(a.peakScore) || 0)
        || a.peakAt.getTime() - b.peakAt.getTime()
      )[0] ?? null;
      let featuredAlert = null;
      if (featured) {
        const params = new URLSearchParams({
          channel: featured.channel,
          horizon: featured.horizon,
          focus: featured.peakAt.toISOString(),
        });
        if (featured.forecastRunId) params.set('runId', featured.forecastRunId);
        if (demoStep) params.set('demoStep', demoStep);
        if (scope.isOperator && featured.bankId) params.set('banks', featured.bankId);
        const path = scope.isOperator ? '/forecasts' : '/bank-space/forecasts';
        featuredAlert = {
          ...featured,
          forecastRef: {
            runId: featured.forecastRunId,
            bankId: featured.bankId,
            channel: featured.channel,
            timestamp: featured.peakAt,
            horizon: featured.horizon,
            href: `${path}?${params}`,
          },
        };
      }
      let associatedEvent = null;
      if (featured?.eventId) {
        associatedEvent = visibleEvents.find((event) => event.id === featured.eventId)
          ?? await this.events.findPreview(db, scope, context, featured.eventId);
      }
      const defaultEvent = associatedEvent ?? eventOverview.topPending
        ?? eventOverview.latestOwnUpdate?.event ?? eventOverview.nextUpcoming;
      const alertBuckets = new Set(
        activeAlerts.map((alert) => `${alert.forecastRunId}:${alert.peakAt.getTime()}`),
      );
      const timeline = forecast.timeline.map((point) => ({
        ...point,
        isPeak: point.runIds.some((runId) => alertBuckets.has(`${runId}:${point.timestamp.getTime()}`)),
        eventIds: visibleEvents.filter((event) =>
          +event.startAt < +point.timestamp + HOUR_MS && event.endAt > point.timestamp
        ).map((event) => event.id),
      }));

      return {
        scope: {
          type: bankId ? 'bank' : 'network',
          bankId,
          bankName: bankId ? bankRows[0].name : null,
          canDeclareEvents: scope.canDeclareEvents && !demoStep,
          canApproveEvents: scope.canApproveEvents && !demoStep,
        },
        asOf,
        demoStep,
        forecast: { ...forecast, timeline },
        alerts: {
          activeCount: activeAlerts.length,
          highCount: activeAlerts.filter(({ severity }) => severity === 'high').length,
          featured: featuredAlert,
        },
        events: {
          ...eventOverview,
          defaultEvent,
          chartItems: visibleEvents.filter((event) => event.startAt < new Date(+lastChartHour + HOUR_MS)
            && event.endAt > firstChartHour),
          calendar: {
            ...calendar,
            items: visibleEvents.filter((event) => event.startAt < calendar.to && event.endAt > calendar.from),
          },
        },
        recommendedCheck: featured
          ? { kind: 'alert', alertId: featured.id, eventId: featured.eventId }
          : eventOverview.topPending
            ? { kind: 'pending_review', alertId: null, eventId: eventOverview.topPending.id }
            : { kind: 'none', alertId: null, eventId: null },
        eventDayComparison: demoStep === 'event_day' ? eventDayComparison(timeline, asOf) : null,
      };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }
}
