import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { APP_BANKS, APP_CHANNELS, type AppBankId, type AppChannelId } from '../../db/dataset-mapping';
import { auditEntries, banks, events } from '../../db/schema';
import { AlertReadService } from '../alerts/alert-read.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest, TenantScope } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { TenantIsolationGuard } from '../auth/tenant-isolation.guard';
import { EventReadService } from '../events/event-read.service';
import { choice, isoDate, readContext, tenant, uuid } from '../read-context';
import { HttpMlForecastEngine } from './engine/http-ml.engine';
import { ForecastRefreshService } from './engine/forecast-refresh.service';
import { ForecastAnalyticsService } from './forecast-analytics.service';
import { ForecastReadService, forecastHorizons } from './forecast-read.service';
import { GeoForecastService } from './geo-forecast.service';
import { CapacityService } from './capacity.service';

function parseChannelsParam(channelsRaw: unknown, singleRaw?: unknown): AppChannelId[] | undefined {
  const combined = channelsRaw ?? singleRaw;
  if (combined === undefined || combined === '' || combined === 'all') return undefined;
  const list = Array.isArray(combined)
    ? combined.flatMap((v) => String(v).split(','))
    : String(combined).split(',');
  const cleaned = [...new Set(list.map((v) => v.trim().toLowerCase()).filter((v) => v && v !== 'all'))];
  if (cleaned.length === 0) return undefined;
  for (const ch of cleaned) {
    if (!APP_CHANNELS.includes(ch as AppChannelId)) {
      throw new BadRequestException(`Invalid channel: ${ch}`);
    }
  }
  return cleaned as AppChannelId[];
}

function parseDateOrIso(value: unknown, field: string, endOfDay = false): Date | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw new BadRequestException(`Invalid ${field}.`);
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = endOfDay ? 'T23:59:59+01:00' : 'T00:00:00+01:00';
    const d = new Date(`${trimmed}${suffix}`);
    if (Number.isFinite(d.getTime())) return d;
  }
  return isoDate(trimmed, field);
}

@Controller('forecasts')
@UseGuards(AuthGuard, TenantIsolationGuard)
export class ForecastsController {
  constructor(
    private readonly database: DatabaseService,
    private readonly reads: ForecastReadService,
    private readonly analytics: ForecastAnalyticsService,
    private readonly geo: GeoForecastService,
    private readonly capacity: CapacityService,
    private readonly refresh: ForecastRefreshService,
    private readonly engine: HttpMlForecastEngine,
    private readonly events: EventReadService,
    private readonly alerts: AlertReadService,
  ) {}

  private async resolveScopedBanks(
    db: Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0],
    scope: TenantScope,
    bankIdsRaw: unknown,
  ): Promise<AppBankId[]> {
    // Non-operators are ALWAYS locked to their own tenant bank
    if (!scope.isOperator) {
      if (bankIdsRaw !== undefined && bankIdsRaw !== '' && bankIdsRaw !== 'all') {
        const requested = String(bankIdsRaw).split(',').map((s) => s.trim()).filter(Boolean);
        if (requested.some((id) => id !== scope.bankId)) {
          throw new ForbiddenException('Cross-tenant bank access is forbidden.');
        }
      }
      return scope.bankId ? [scope.bankId as AppBankId] : [];
    }

    // Operator: check bankIds param first, then TenantIsolationGuard's single bankId
    let requested: string[] | undefined;
    if (bankIdsRaw !== undefined && bankIdsRaw !== '' && bankIdsRaw !== 'all') {
      requested = [...new Set(String(bankIdsRaw).split(',').map((s) => s.trim()).filter((s) => s && s !== 'all'))];
    } else if (scope.effectiveBankId) {
      requested = [scope.effectiveBankId];
    }

    const rows = await db
      .select({ id: banks.id })
      .from(banks)
      .where(requested?.length ? inArray(banks.id, requested) : undefined);

    if (requested?.length && rows.length !== requested.length) {
      throw new NotFoundException('Bank not found.');
    }
    return rows.map((r) => r.id as AppBankId);
  }

  @Get()
  forecast(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    const context = readContext(query.demoStep);
    const horizon = choice(query.horizon ?? '24h', forecastHorizons, 'horizon');
    const channels = parseChannelsParam(query.channels, query.channel);

    return this.database.db.transaction(async (db) => {
      const active = await this.alerts.listActivePeaks(db, scope, context);
      const peakKeys = new Set(active.map((alert) => `${alert.forecastRunId}:${+alert.peakAt}`));

      if (query.runId !== undefined || query.focus !== undefined) {
        const runId = uuid(query.runId, 'runId');
        const pinned = await this.reads.getPinnedRun(db, scope, context, runId, isoDate(query.focus, 'focus'), horizon);
        if (channels && !channels.includes(pinned.channel as AppChannelId)) {
          throw new BadRequestException('Channel does not match the forecast run.');
        }
        const markPeak = <T extends { timestamp: Date; isModelPeak: boolean }>(point: T) =>
          ({ ...point, isPeak: (pinned.provenance.source === 'model' && point.isModelPeak)
            || peakKeys.has(`${runId}:${+point.timestamp}`) });
        return { ...pinned, series: pinned.series.map(markPeak), focusPoint: markPeak(pinned.focusPoint) };
      }

      const bankIds = await this.resolveScopedBanks(db, scope, query.bankIds);
      const snapshot = await this.reads.getSnapshot(db, bankIds, context, { horizon, channels });
      const windowEnd = +snapshot.forecastStart + ({ '1h': 1, '24h': 24, '7d': 168 }[horizon]) * 3_600_000;
      const scopedAlerts = active.filter(
        (a) =>
          (!a.bankId || bankIds.includes(a.bankId as AppBankId))
          && (!channels || channels.includes(a.channel as AppChannelId))
          && a.forecastRunId !== null && snapshot.runIds.includes(a.forecastRunId) && +a.peakAt < windowEnd,
      );
      const activePeakChannels = new Set(
        scopedAlerts
          .filter((a) => !a.bankId || bankIds.includes(a.bankId as AppBankId))
          .map((a) => a.channel),
      );
      const channelMix = await this.reads.getChannelMix(db, bankIds, context, horizon, activePeakChannels, channels);

      const series = snapshot.timeline.map((point) => {
        const crossed = point.timestamp >= snapshot.forecastStart && snapshot.thresholdValue !== null
          && point.forecast !== null
          && point.forecast >= snapshot.thresholdValue;
        const flagged = point.runIds.some((id) => peakKeys.has(`${id}:${+point.timestamp}`));
        return {
          ...point,
          baseline: point.usualVolume ?? undefined,
          threshold: snapshot.thresholdValue ?? undefined,
          isPeak: flagged || point.isModelPeak,
          thresholdCrossed: crossed,
          eventId: undefined as string | undefined,
        };
      });

      // Attach each visible overlapping event to its single highest-volume hour on the chart
      if (series.length > 0) {
        const winStart = series[0].timestamp;
        const winEnd = new Date(series[series.length - 1].timestamp.getTime() + 3_600_000);
        const visibleEvents = await this.events.list(db, scope, context, {
          from: winStart,
          to: winEnd,
          limit: 50,
        });
        const scopedEvents = visibleEvents.filter(
          (ev) =>
            ev.status !== 'rejected'
            && ev.status !== 'withdrawn'
            && (!ev.bankId || bankIds.includes(ev.bankId as AppBankId))
            && (!channels || ev.channels.some((ch) => channels.includes(ch as AppChannelId))),
        );
        const rankEv = (ev: (typeof scopedEvents)[number]) =>
          (ev.status === 'pending_approval' ? 4 : 0)
          + (ev.expectedImpact === 'high' ? 2 : ev.expectedImpact === 'medium' ? 1 : 0);
        const sortedEvents = [...scopedEvents].sort((a, b) => rankEv(b) - rankEv(a));

        for (const ev of sortedEvents) {
          const evStart = +ev.startAt;
          const evEnd = +ev.endAt;
          let bestIdx = -1;
          let bestVal = -1;
          for (let i = 0; i < series.length; i += 1) {
            const pt = series[i];
            const ms = +pt.timestamp;
            if (ms + 3_600_000 <= evStart || ms >= evEnd) continue;
            if (pt.eventId) continue;
            const val = pt.forecast ?? pt.actual ?? 0;
            if (val > bestVal) {
              bestVal = val;
              bestIdx = i;
            }
          }
          if (bestIdx >= 0) {
            series[bestIdx].eventId = ev.id;
          }
        }
      }

      const futureSeries = series.filter((pt) => pt.timestamp >= snapshot.forecastStart && pt.forecast !== null);
      const peak = futureSeries.reduce<(typeof series)[number] | null>(
        (best, point) => (best?.forecast == null || (point.forecast ?? 0) > best.forecast ? point : best),
        null,
      );
      const peakCount = futureSeries.filter((pt) => pt.isPeak).length;
      const uncPcts = futureSeries
        .filter((pt) => pt.forecast && pt.forecast > 0 && pt.lowerBound !== null && pt.upperBound !== null)
        .map((pt) => (((pt.upperBound! - pt.lowerBound!) / 2) / pt.forecast!) * 100);
      const avgUncertaintyPct = uncPcts.length
        ? Math.round((uncPcts.reduce((s, v) => s + v, 0) / uncPcts.length) * 10) / 10
        : null;

      const nextAlert = scopedAlerts[0];
      const baseSummary = snapshot.horizons.find((item) => item.horizon === horizon);

      return {
        horizon,
        asOf: context.asOf,
        nowIso: context.asOf.toISOString(),
        forecastStart: snapshot.forecastStart,
        availability: baseSummary?.totalForecast != null ? 'available' : snapshot.availability,
        runIds: snapshot.runIds,
        provenance: {
          ...snapshot.provenance,
          source: snapshot.provenance.source === 'model' && this.engine.modelAvailable === false
            ? 'saved_model' : snapshot.provenance.source,
        },
        thresholdValue: snapshot.thresholdValue,
        series,
        channelMix,
        summary: {
          ...baseSummary,
          peakTimestamp: peak?.timestamp ?? null,
          peakVolume: peak?.forecast ?? null,
          peakCount,
          highPeakCount: scopedAlerts.filter((a) => a.severity === 'high').length,
          avgUncertaintyPct,
          nextPeakAt: nextAlert?.peakAt.toISOString(),
          nextPeakChannel: nextAlert?.channel,
          nextPeakDeltaPct: nextAlert?.usualVolume && nextAlert.usualVolume > 0
            ? Math.round(((nextAlert.forecastVolume - nextAlert.usualVolume) / nextAlert.usualVolume) * 1000) / 10
            : undefined,
        },
      };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  @Get('timeline')
  timeline(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    const context = readContext(query.demoStep);
    const channels = parseChannelsParam(query.channels, query.channel) ?? [...APP_CHANNELS];
    const from = parseDateOrIso(query.from, 'from', false);
    const to = parseDateOrIso(query.to, 'to', true);

    return this.database.db.transaction(async (db) => {
      const bankIds = await this.resolveScopedBanks(db, scope, query.bankIds);
      const items = await this.analytics.getDailyTimeline(db, scope, bankIds, channels, context, { from, to });
      return { asOf: context.asOf.toISOString(), items };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  @Get('metrics')
  metrics(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    const context = readContext(query.demoStep);
    const channels = parseChannelsParam(query.channels, query.channel) ?? [...APP_CHANNELS];
    const startDate = typeof query.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.startDate)
      ? query.startDate
      : undefined;
    const endDate = typeof query.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.endDate)
      ? query.endDate
      : undefined;

    return this.database.db.transaction(async (db) => {
      const bankIds = await this.resolveScopedBanks(db, scope, query.bankIds);
      return this.analytics.getModelMetrics(db, scope, bankIds, channels, context, { startDate, endDate });
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  @Get('event-impact')
  eventImpact(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    const context = readContext(query.demoStep);
    const eventId = uuid(query.eventId, 'eventId');
    const requestedChannels = parseChannelsParam(undefined, query.channel);
    const selectedChannel = requestedChannels?.[0];

    return this.database.db.transaction(async (db) => {
      const detail = await this.events.detail(db, scope, context, eventId);
      if (detail.sharedOnly) throw new NotFoundException('Event impact not found.');
      const [eventRecord] = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
      if (!eventRecord) throw new NotFoundException('Event not found.');
      const bankIds = await this.resolveScopedBanks(db, scope, query.bankIds);
      return this.analytics.getRichEventImpact(db, scope, bankIds, context, eventRecord, selectedChannel);
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  @Get('geo')
  geoForecast(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    const context = readContext(query.demoStep);
    const mode = choice(query.mode ?? 'forecast', ['forecast', 'historical'] as const, 'mode');
    const horizon = choice(query.horizon ?? '7d', ['1h', '24h', '7d', 'custom'] as const, 'horizon');
    const channels = parseChannelsParam(query.channels, query.channel) ?? [...APP_CHANNELS];
    const from = typeof query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.from) ? query.from : undefined;
    const to = typeof query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.to) ? query.to : undefined;

    return this.database.db.transaction(async (db) => {
      const bankIds = await this.resolveScopedBanks(db, scope, query.bankIds);
      return this.geo.getGeoSnapshot(db, scope, bankIds, channels, context, { mode, horizon, from, to });
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  @Get('capacity')
  capacityOutlook(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    const { scope } = tenant(request);
    const context = readContext(query.demoStep);
    const horizon = choice(query.horizon ?? '24h', ['24h', '7d'] as const, 'horizon');
    return this.database.db.transaction(async (db) => {
      const bankIds = await this.resolveScopedBanks(db, scope, query.bankIds);
      return this.capacity.getOutlook(db, scope, bankIds, context, horizon);
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  @Get('network-trend')
  networkTrend(@Query() query: Record<string, unknown>) {
    const context = readContext(query.demoStep);
    const horizon = choice(query.horizon ?? '24h', forecastHorizons, 'horizon');
    const channels = parseChannelsParam(query.channels, query.channel);

    return this.database.db.transaction(async (db) => {
      const bankRows = await db.select({ id: banks.id }).from(banks);
      const bankIds = bankRows.map((b) => b.id);
      const snapshot = await this.reads.getSnapshot(db, bankIds, context, { horizon, channels });
      const selected = snapshot.horizons.find((h) => h.horizon === horizon);

      const series = snapshot.timeline
        .filter((pt) => pt.forecast !== null)
        .map((pt) => {
          const usual = pt.usualVolume && pt.usualVolume > 0 ? pt.usualVolume : pt.forecast!;
          const indexPct = usual > 0 ? Math.round((pt.forecast! / usual) * 1000) / 10 : 100;
          const deltaPct = usual > 0 ? Math.round(((pt.forecast! - usual) / usual) * 1000) / 10 : 0;
          return {
            timestamp: pt.timestamp.toISOString(),
            indexPct,
            deltaPct,
          };
        });

      return {
        horizon,
        nowIso: context.asOf.toISOString(),
        deltaPct: selected?.deltaPct ?? 0,
        horizons: snapshot.horizons.map((h) => ({
          horizon: h.horizon,
          deltaPct: h.deltaPct ?? 0,
        })),
        series,
      };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  @Post('recalculate')
  @UseGuards(RolesGuard)
  @Roles('OPERATOR')
  async recalculate(
    @Req() request: AuthenticatedRequest,
    @Body() body: { bankIds?: string[]; channels?: string[]; reason?: string } = {},
  ) {
    const { user } = tenant(request);
    const bankIds = body.bankIds?.filter((b): b is AppBankId => APP_BANKS.includes(b as AppBankId));
    const channels = body.channels?.filter((c): c is AppChannelId => APP_CHANNELS.includes(c as AppChannelId));
    const result = await this.refresh.refreshScope({
      bankIds: bankIds?.length ? bankIds : undefined,
      channels: channels?.length ? channels : undefined,
      reason: body.reason ?? 'Manual operator recalculation',
    });

    await this.database.db.insert(auditEntries).values({
      action: 'forecast_recalculated',
      targetType: 'forecast',
      targetId: result.forecastStart,
      bankId: null,
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      after: { refreshedRuns: result.refreshedRuns, bankIds: result.bankIds, channels: result.channels },
      comment: body.reason ?? 'Manual operator forecast recalculation.',
      occurredAt: new Date(),
    });

    return result;
  }
}
