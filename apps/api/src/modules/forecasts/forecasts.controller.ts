import { BadRequestException, Controller, Get, NotFoundException, Query, Req, UseGuards } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { banks } from '../../db/schema';
import { AlertReadService } from '../alerts/alert-read.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { EventReadService } from '../events/event-read.service';
import { choice, isoDate, readContext, tenant, uuid } from '../read-context';
import { ForecastReadService, forecastHorizons } from './forecast-read.service';

function channelFilter(value: unknown) {
  if (value === undefined || value === 'all') return undefined;
  if (typeof value !== 'string' || !/^[a-z0-9_]{1,32}$/.test(value)) {
    throw new BadRequestException('Invalid channel.');
  }
  return value;
}

@Controller('forecasts')
@UseGuards(AuthGuard, TenantIsolationGuard)
export class ForecastsController {
  constructor(
    private readonly database: DatabaseService,
    private readonly reads: ForecastReadService,
    private readonly events: EventReadService,
    private readonly alerts: AlertReadService,
  ) {}

  @Get()
  forecast(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    const context = readContext(query.demoStep);
    const horizon = choice(query.horizon ?? '24h', forecastHorizons, 'horizon');
    const channel = channelFilter(query.channel);
    return this.database.db.transaction(async (db) => {
      const active = await this.alerts.listActivePeaks(db, scope, context);
      const peakKeys = new Set(active.map((alert) => `${alert.forecastRunId}:${+alert.peakAt}`));
      if (query.runId !== undefined || query.focus !== undefined) {
        const runId = uuid(query.runId, 'runId');
        const pinned = await this.reads.getPinnedRun(db, scope, context, runId, isoDate(query.focus, 'focus'), horizon);
        if (channel && channel !== pinned.channel) throw new BadRequestException('Channel does not match the forecast run.');
        const markPeak = <T extends { timestamp: Date }>(point: T) =>
          ({ ...point, isPeak: peakKeys.has(`${runId}:${+point.timestamp}`) });
        return { ...pinned, series: pinned.series.map(markPeak), focusPoint: markPeak(pinned.focusPoint) };
      }

      const rows = await db.select({ id: banks.id }).from(banks)
        .where(scope.effectiveBankId ? eq(banks.id, scope.effectiveBankId) : undefined);
      if (scope.effectiveBankId && !rows.length) throw new NotFoundException('Bank not found.');
      const snapshot = await this.reads.getSnapshot(db, rows.map(({ id }) => id), context, { horizon, channel });
      const series = snapshot.timeline.map((point) => ({
        ...point, isPeak: point.runIds.some((id) => peakKeys.has(`${id}:${+point.timestamp}`)),
      }));
      const peak = series.reduce<(typeof series)[number] | null>((best, point) =>
        point.timestamp >= snapshot.forecastStart && point.forecast !== null
          && (best?.forecast == null || point.forecast > best.forecast) ? point : best, null);
      const summary = snapshot.horizons.find((item) => item.horizon === horizon);
      return {
        horizon, asOf: context.asOf, forecastStart: snapshot.forecastStart,
        availability: summary?.totalForecast != null ? 'available' : snapshot.availability,
        runIds: snapshot.runIds, thresholdValue: snapshot.thresholdValue, series,
        summary: { ...summary, peakTimestamp: peak?.timestamp ?? null, peakVolume: peak?.forecast ?? null },
      };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  @Get('event-impact')
  eventImpact(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    const context = readContext(query.demoStep);
    const eventId = uuid(query.eventId, 'eventId');
    const channel = channelFilter(query.channel);
    return this.database.db.transaction(async (db) => {
      const event = await this.events.detail(db, scope, context, eventId);
      if (event.sharedOnly) throw new NotFoundException('Event impact not found.');
      return this.reads.getEventImpact(db, scope, context, eventId, channel);
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }
}
