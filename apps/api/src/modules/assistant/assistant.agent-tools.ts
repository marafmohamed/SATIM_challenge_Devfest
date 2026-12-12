import { rankByTitle } from '../../common/title-match';
import { Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { AgentContext, AgentTool, AgentToolResult } from '../../common/agent/agent.contract';
import { AgentToolProvider } from '../../common/agent/agent.decorators';
import { algiersDate, algiersTime, algiersWeekday } from '../../common/algiers-time';
import { DatabaseService } from '../../db/database.service';
import { APP_BANKS, APP_CHANNELS, type AppBankId, type AppChannelId } from '../../db/dataset-mapping';
import { banks, events as eventsTable, forecastRuns, type ForecastHorizon } from '../../db/schema';
import { AlertReadService, PEAK_MODEL_CUTOFF } from '../alerts/alert-read.service';
import { EventReadService, visibleEvent } from '../events/event-read.service';
import { EVENT_CATEGORIES, EVENT_CHANNELS, EVENT_STATUSES } from '../events/events.schemas';
import { ForecastAnalyticsService } from '../forecasts/forecast-analytics.service';
import { ForecastReadService } from '../forecasts/forecast-read.service';
import { CapacityService } from '../forecasts/capacity.service';
import { HOUR_MS, readContext, type ReadContext } from '../read-context';
import type { AssistantContext, AssistantSnapshot } from './assistant.schemas';
import { KnowledgeService } from './knowledge.service';

/**
 * Read-only tools of the navbar assistant. Every data tool reads the live
 * database (forecast runs from the served ML model, alerts, events, backtest)
 * through the same domain services as the pages, with the caller's tenant
 * scope: SATIM roles see the 5 banks, bank roles only their own bank. The
 * client snapshot is only a fallback for the offline mock mode.
 */

const ALL_ROLES = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'] as const;
const DAY_MS = 24 * HOUR_MS;
const HORIZONS: ForecastHorizon[] = ['1h', '24h', '7d'];
const HORIZON_HOURS = { '1h': 1, '24h': 24, '7d': 168 };
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function pageParams(ctx: AgentContext, page: 'forecasts' | 'alerts') {
  const currentPage = (ctx.skillContext as AssistantContext).page;
  return currentPage?.id === page ? currentPage.params : undefined;
}

function selectedValues<T extends string>(value: string | undefined, options: readonly T[]): T[] {
  return options.filter((option) => value?.split(',').includes(option));
}

function selectedChannels(ctx: AgentContext, page: 'forecasts' | 'alerts') {
  const params = pageParams(ctx, page);
  const channels = selectedValues(params?.channels ?? params?.channel, APP_CHANNELS);
  return channels.length ? channels : undefined;
}

function snapshotOf(ctx: AgentContext): AssistantSnapshot {
  return ((ctx.skillContext as AssistantContext).snapshot ?? {}) as AssistantSnapshot;
}

/** Network-wide items, or the caller's own bank. The operator sees every bank. */
export function inScope(bankId: string | null | undefined, ctx: AgentContext): boolean {
  if (ctx.user.role === 'OPERATOR' || ctx.user.role === 'SATIM_ADMIN') return true;
  return !bankId || bankId === ctx.user.bankId;
}

const TIME_KEYS = new Set(['peakAt', 'nextPeakAt', 'startAt', 'endAt', 'asOf']);

/** "Thu 2026-12-17 14:00" in Algiers time, so the model never converts time zones itself. */
export function algiersLabel(iso: string | Date): string {
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return `${algiersWeekday(date).slice(0, 3)} ${algiersDate(date)} ${algiersTime(date)}`;
}

/** Drops the bank scope field and rewrites ISO times as Algiers local labels. */
function forModel<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === 'bankId' || value === undefined || value === null) continue;
    if (TIME_KEYS.has(key) && (typeof value === 'string' || value instanceof Date)) out[key] = algiersLabel(value);
    else if (value instanceof Date) out[key] = value.toISOString();
    else out[key] = value;
  }
  return out;
}

function noData(what: string): AgentToolResult {
  return { ok: true, summary: `No ${what} data available.`, data: [] };
}

function round1(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10) / 10 : undefined;
}

function whole(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined;
}

const isSatim = (ctx: AgentContext) => ctx.tenantScope.isOperator;

/**
 * Shared live-data access for the assistant tools: the reference clock, the
 * banks the caller may read, and bank display names.
 */
@Injectable()
export class AssistantDataAccess {
  constructor(readonly database: DatabaseService) {}

  get db() {
    return this.database.db;
  }

  /** The platform reference clock (same as the pages; no replay). */
  context(): ReadContext {
    return readContext();
  }

  /** Bank roles: their own bank only. SATIM roles: one requested bank or all 5. */
  scopedBanks(ctx: AgentContext, requested?: AppBankId, page?: 'forecasts' | 'alerts'): AppBankId[] {
    const scope = ctx.tenantScope;
    if (!scope.isOperator) {
      return scope.bankId && (!requested || requested === scope.bankId) ? [scope.bankId as AppBankId] : [];
    }
    if (requested) return [requested];
    const selected = page ? selectedValues(pageParams(ctx, page)?.banks, APP_BANKS) : [];
    if (selected.length) return selected;
    if (scope.effectiveBankId) return selectedValues(scope.effectiveBankId, APP_BANKS);
    return [...APP_BANKS];
  }

  async bankNames(): Promise<Map<string, string>> {
    const rows = await this.db.select({ id: banks.id, name: banks.name }).from(banks);
    return new Map(rows.map((row) => [row.id, row.name]));
  }
}

function bankLabel(names: Map<string, string>, bankId?: string | null) {
  if (!bankId) return 'Network';
  return names.get(bankId) ?? `Bank ${bankId.replace(/^bank_/, '').toUpperCase()}`;
}

const BankArg = z.enum(APP_BANKS).optional()
  .describe('One bank (bank_a..bank_e). Bank users may only request their own bank. Omit to use the current page scope.');

// ---------------------------------------------------------------------------

const ForecastArgsSchema = z.object({
  horizon: z.enum(['1h', '24h', '7d']).optional().describe('Explicit horizon. Omit to use the window on screen, or all three horizons elsewhere.'),
  channel: z.enum([...EVENT_CHANNELS, 'all']).optional().describe('Payment channel, or all.'),
  bank: BankArg,
});

@Injectable()
@AgentToolProvider()
export class ForecastOverviewTool implements AgentTool<typeof ForecastArgsSchema> {
  readonly name = 'forecast_overview';
  readonly description =
    'Current saved forecasts per horizon (1h, 24h, 7d): total projected transactions, change vs usual, highest hour, uncertainty, saved model versions, expected peaks and channel mix. Use for "next expected peak", "how much volume tomorrow".';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = ForecastArgsSchema;

  constructor(
    private readonly data: AssistantDataAccess,
    private readonly forecasts: ForecastReadService,
    private readonly alerts: AlertReadService,
  ) {}

  async execute(args: z.output<typeof ForecastArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const context = this.data.context();
    const bankIds = this.data.scopedBanks(ctx, args.bank, 'forecasts');
    if (!bankIds.length) return noData('forecast');
    const channels = args.channel
      ? args.channel === 'all' ? undefined : [args.channel]
      : selectedChannels(ctx, 'forecasts');
    const params = pageParams(ctx, 'forecasts');
    const from = Date.parse(params?.from ?? '');
    const to = Date.parse(params?.to ?? '');
    const useWindow = !args.horizon && params?.tab === 'forecast' && Number.isFinite(from) && to >= from;

    const names = await this.data.bankNames();
    return this.data.db.transaction(async (db) => {
      const active = await this.alerts.listActivePeaks(db, ctx.tenantScope, context);
      const peakKeys = new Set(active.map((alert) => `${alert.forecastRunId}:${+alert.peakAt}`));
      const bankAlerts = active.filter((alert) => !alert.bankId || bankIds.includes(alert.bankId as AppBankId));
      const scopedAlerts = bankAlerts.filter((alert) => !channels || channels.includes(alert.channel as AppChannelId));
      const nextAlert = useWindow
        ? scopedAlerts.find((alert) => +alert.peakAt >= from && +alert.peakAt <= to)
        : scopedAlerts[0];
      const peakChannels = new Set(bankAlerts.map((alert) => alert.channel));
      const snapshot = await this.forecasts.getSnapshot(db, bankIds, context, { horizon: '7d', channels });
      if (!snapshot.runIds.length) return noData('forecast');
      const runs = await db.select({ id: forecastRuns.id, modelVersion: forecastRuns.modelVersion })
        .from(forecastRuns).where(inArray(forecastRuns.id, snapshot.runIds));
      const versionByRun = new Map(runs.map((run) => [run.id, run.modelVersion]));

      const rows = [];
      const horizons = useWindow ? ['7d' as const] : HORIZONS.filter((horizon) => !args.horizon || horizon === args.horizon);
      for (const horizon of horizons) {
        const summary = snapshot.horizons.find((item) => item.horizon === horizon);
        const horizonEnd = +snapshot.forecastStart + HORIZON_HOURS[horizon] * HOUR_MS;
        const future = snapshot.timeline.filter((point) =>
          point.timestamp >= snapshot.forecastStart && +point.timestamp < horizonEnd && point.forecast !== null
          && (!useWindow || (+point.timestamp >= from && +point.timestamp <= to)));
        if (!future.length) continue;
        const isPeak = (pt: (typeof future)[number]) =>
          pt.runIds.some((id) => peakKeys.has(`${id}:${+pt.timestamp}`))
          || (snapshot.thresholdValue !== null && (pt.forecast ?? 0) >= snapshot.thresholdValue);
        const peak = future.reduce((best, pt) => ((pt.forecast ?? 0) > (best.forecast ?? 0) ? pt : best), future[0]);
        const unc = future
          .filter((pt) => pt.forecast && pt.lowerBound !== null && pt.upperBound !== null)
          .map((pt) => ((pt.upperBound! - pt.lowerBound!) / 2 / pt.forecast!) * 100);
        const mix = await this.forecasts.getChannelMix(db, bankIds, context, horizon, peakChannels);
        const windowTotal = future.reduce((sum, point) => sum + (point.forecast ?? 0), 0);
        const mixTotal = mix.reduce((sum, item) => sum + item.volume, 0);
        const modelVersions = [...new Set(future.flatMap((point) => point.runIds)
          .map((id) => versionByRun.get(id)).filter(Boolean))];

        rows.push(forModel({
          horizon: useWindow ? 'window on screen' : horizon,
          windowStart: useWindow ? algiersLabel(new Date(from)) : undefined,
          windowEnd: useWindow ? algiersLabel(new Date(to)) : undefined,
          channel: channels?.join(', ') ?? 'all',
          banks: bankIds.length === APP_BANKS.length ? 'All banks' : bankIds.map((id) => bankLabel(names, id)).join(', '),
          modelVersions,
          totalForecast: useWindow ? windowTotal : whole(summary?.totalForecast),
          deltaPctVsUsual: useWindow ? undefined : round1(summary?.deltaPct),
          highestHourAt: algiersLabel(peak.timestamp),
          highestHourVolume: whole(peak.forecast),
          lowerBound: whole(peak.lowerBound),
          upperBound: whole(peak.upperBound),
          intervalLevel: '80%',
          hourlyThreshold: whole(snapshot.thresholdValue),
          expectedPeakHours: future.filter(isPeak).length,
          activeAlertCount: useWindow ? undefined : scopedAlerts.length,
          avgUncertaintyPct: unc.length ? round1(unc.reduce((s, v) => s + v, 0) / unc.length) : undefined,
          nextPeakAt: nextAlert?.peakAt,
          nextPeakChannel: nextAlert?.channel,
          channels: mix.length
            ? mix.map((item) => ({
                channel: item.channel,
                volume: whole(useWindow && mixTotal > 0 ? item.volume / mixTotal * windowTotal : item.volume),
                sharePct: item.sharePct,
                deltaPctVsUsual: item.deltaPct,
                hasExpectedPeak: item.hasPeak,
              }))
            : undefined,
        }));
      }

      if (!rows.length) return noData('forecast');
      return {
        ok: true,
        summary: `${rows.length} live forecast summar${rows.length === 1 ? 'y' : 'ies'}. Times are Algiers local time.`,
        data: { asOf: algiersLabel(context.asOf), forecasts: rows },
      };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }
}

const AlertsArgsSchema = z.object({
  severity: z.enum(['high', 'medium', 'low']).optional(),
  channel: z.enum(EVENT_CHANNELS).optional(),
  bank: BankArg,
  alertId: z.string().regex(UUID).optional().describe('ID of a specific alert.'),
  includeAcknowledged: z.boolean().optional().describe('Also list alerts already acknowledged.'),
});

@Injectable()
@AgentToolProvider()
export class AlertsActiveTool implements AgentTool<typeof AlertsArgsSchema> {
  readonly name = 'alerts_active';
  readonly description =
    'Live expected volume peak alerts: priority, channel, bank, horizon, peak time, forecast vs threshold and usual volume, 80% range, peak model score, trigger rule, linked event, top estimated drivers, reason and the suggested verification check. Use for "what should I check", "explain this alert".';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = AlertsArgsSchema;

  constructor(
    private readonly data: AssistantDataAccess,
    private readonly alerts: AlertReadService,
  ) {}

  async execute(args: z.output<typeof AlertsArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const context = this.data.context();
    const bankIds = this.data.scopedBanks(ctx, args.bank, 'alerts');
    if (!bankIds.length) return noData('alert');
    const params = pageParams(ctx, 'alerts');
    const [severity] = selectedValues(params?.severity, ['high', 'medium', 'low'] as const);
    const [horizon] = selectedValues(params?.horizon, HORIZONS);
    const [category] = selectedValues(params?.category, EVENT_CATEGORIES);
    const alertId = args.alertId ?? (UUID.test(params?.alert ?? '') ? params?.alert : undefined);
    const acknowledgedTab = args.includeAcknowledged === undefined && params?.tab === 'acknowledged';
    const isActive = (row: { status: string; peakAt: Date }) =>
      row.status === 'active' && (isSatim(ctx) || +row.peakAt + HOUR_MS > +context.asOf);
    const rows = await this.alerts.listPeaks(this.data.db, ctx.tenantScope, context, {
      status: args.includeAcknowledged || alertId || acknowledgedTab ? undefined : 'active',
      id: alertId,
      severity: alertId ? undefined : args.severity ?? severity,
      horizon: alertId ? undefined : horizon,
      channels: alertId ? undefined : args.channel ? [args.channel] : selectedChannels(ctx, 'alerts'),
      bankIds: isSatim(ctx) && (args.bank || bankIds.length < APP_BANKS.length) ? bankIds : undefined,
    });
    const scoped = rows
      .filter((row) => !row.bankId || bankIds.includes(row.bankId as AppBankId))
      .filter((row) => alertId || (!category || row.eventCategory === category)
        && (acknowledgedTab ? !isActive(row) : args.includeAcknowledged || isActive(row)));
    if (acknowledgedTab) {
      scoped.sort((a, b) => +(b.acknowledgedAt ?? b.peakAt) - +(a.acknowledgedAt ?? a.peakAt));
    }
    if (!scoped.length) return { ok: true, summary: 'No matching alerts.', data: [] };

    const names = await this.data.bankNames();
    const data = scoped.slice(0, 12).map((row) => forModel({
      id: row.id,
      severity: row.severity,
      status: row.status,
      active: isActive(row),
      horizon: row.horizon,
      channel: row.channel,
      bank: bankLabel(names, row.bankId),
      peakAt: row.peakAt,
      forecastVolume: whole(row.forecastVolume),
      thresholdValue: whole(row.thresholdValue),
      absoluteThreshold: whole(row.absoluteThreshold),
      surgeThresholdPct: round1(row.surgeThresholdPct),
      thresholdWindowHours: row.thresholdWindowHours,
      usualVolume: whole(row.usualVolume),
      surgePctVsUsual: row.usualVolume && row.usualVolume > 0
        ? round1(((row.forecastVolume - row.usualVolume) / row.usualVolume) * 100)
        : undefined,
      lowerBound: whole(row.lowerBound),
      upperBound: whole(row.upperBound),
      intervalLevel: row.intervalLevel,
      peakScore: row.peakScore,
      peakModelCutoff: PEAK_MODEL_CUTOFF,
      trigger: row.trigger,
      eventId: row.eventId,
      eventTitle: row.eventTitle,
      topDrivers: (row.peakDrivers ?? []).slice(0, 3).map((driver) => driver.name),
      reason: row.reason,
      suggestedAction: row.suggestedAction,
    }));
    return {
      ok: true,
      summary: `${scoped.length} alert(s)${scoped.length > 12 ? ', first 12 listed' : ''}. Times are Algiers local time.`,
      data,
    };
  }
}

const ImpactArgsSchema = z.object({
  query: z.string().max(120).optional().describe('Event name or id to look for; omit for the main upcoming events.'),
  channel: z.enum(EVENT_CHANNELS).optional().describe('Channel to measure; defaults to the event\'s primary channel.'),
  bank: BankArg,
});

const IMPACT_PRIORITY = { high: 3, medium: 2, low: 1 };

@Injectable()
@AgentToolProvider()
export class EventImpactTool implements AgentTool<typeof ImpactArgsSchema> {
  readonly name = 'event_impact';
  readonly description =
    'Live estimated effect of a calendar event on the forecast (same as the Event impact tab): lift % with its range, peak hour with and without the event, hours above the threshold, per-channel lift and the drivers of the peak. Use for "why is volume high on…", "impact of the AADL campaign". Always an estimate, never proven causation.';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = ImpactArgsSchema;

  constructor(
    private readonly data: AssistantDataAccess,
    private readonly eventReads: EventReadService,
    private readonly analytics: ForecastAnalyticsService,
  ) {}

  async execute(args: z.output<typeof ImpactArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const context = this.data.context();
    const db = this.data.db;
    const params = pageParams(ctx, 'forecasts');
    const bankIds = this.data.scopedBanks(ctx, args.bank, 'forecasts');
    if (!bankIds.length) return noData('event impact');
    const query = args.query?.trim() || (params?.tab === 'impact' ? params.event : undefined);
    let eventId: string | undefined;
    if (query && UUID.test(query)) {
      eventId = query.toLowerCase();
    } else {
      const listed = await this.eventReads.list(db, ctx.tenantScope, context, { limit: 500 });
      const candidates = listed.filter((event) => !event.sharedOnly && event.status !== 'withdrawn'
        && (!event.bankId || bankIds.includes(event.bankId as AppBankId)));
      eventId = query
        ? rankByTitle(candidates, query)[0]?.row.id
        : candidates.filter((event) => +event.endAt > +context.asOf && event.status !== 'rejected')
          .sort((a, b) => IMPACT_PRIORITY[b.expectedImpact] - IMPACT_PRIORITY[a.expectedImpact] || +a.startAt - +b.startAt)[0]?.id;
    }
    if (!eventId) return noData('event impact');

    const [event] = await db.select().from(eventsTable)
      .where(and(eq(eventsTable.id, eventId), visibleEvent(ctx.tenantScope, context))).limit(1);
    // Shared calendar cards may be visible across banks, but their bank-specific impact is private.
    if (!event || event.status === 'withdrawn' || (event.bankId && !bankIds.includes(event.bankId as AppBankId))) {
      return noData('event impact');
    }

    const names = await this.data.bankNames();
    const [pageChannel] = selectedValues(params?.tab === 'impact' ? params.channel : undefined, APP_CHANNELS);
    const detail = await this.analytics.getRichEventImpact(db, ctx.tenantScope, bankIds, context, event,
      args.channel ?? pageChannel);
    const selected = detail.channelSummaries.find((item) => item.channel === detail.selectedChannel);
    return {
      ok: true,
      summary: 'Live event impact estimate. Times are Algiers local time. Pending events are hypothetical.',
      data: [forModel({
        eventId: event.id,
        eventTitle: event.title,
        category: event.category,
        status: event.status,
        bank: bankLabel(names, event.bankId),
        startAt: event.startAt,
        endAt: event.endAt,
        isHypothetical: detail.isHypothetical,
        channel: detail.selectedChannel,
        liftPct: round1(selected?.liftPct),
        liftLowPct: round1(selected?.liftRangeLowPct),
        liftHighPct: round1(selected?.liftRangeHighPct),
        peakAt: detail.peakComposition.peakTimestamp,
        peakWithEvent: whole(detail.peakComposition.forecastWithEvent),
        peakWithoutEvent: whole(detail.peakComposition.forecastWithoutEvent),
        usualVolume: whole(detail.peakComposition.usualVolume),
        hourlyThreshold: whole(detail.peakComposition.threshold),
        hoursAboveThreshold: detail.peakComposition.hoursAboveThreshold,
        channels: detail.channelSummaries.map((item) => ({
          channel: item.channel,
          liftPct: round1(item.liftPct),
          crossesThreshold: item.crossesThreshold,
        })),
        drivers: detail.factors.map((factor) => ({ driver: factor.id, sharePct: factor.contributionPct })),
      })],
    };
  }
}

const ModelArgsSchema = z.object({
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional()
    .describe('Explicit period ending yesterday. Omit to use dates on the History tab, or 7 days elsewhere.'),
  channel: z.enum(EVENT_CHANNELS).optional(),
  bank: BankArg,
});

@Injectable()
@AgentToolProvider()
export class ModelQualityTool implements AgentTool<typeof ModelArgsSchema> {
  readonly name = 'model_quality';
  readonly description =
    'Live forecast model quality (History tab): model error (MAPE) vs the same-hour-last-week baseline, peaks caught, false alarms over a recent window, plus held-out October 2026 error per horizon.';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = ModelArgsSchema;

  constructor(
    private readonly data: AssistantDataAccess,
    private readonly analytics: ForecastAnalyticsService,
  ) {}

  async execute(args: z.output<typeof ModelArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const context = this.data.context();
    const bankIds = this.data.scopedBanks(ctx, args.bank, 'forecasts');
    if (!bankIds.length) return noData('model quality');
    const days = args.days ?? 7;
    const end = new Date(+context.asOf - DAY_MS);
    const start = new Date(+end - (days - 1) * DAY_MS);
    const channels = args.channel ? [args.channel] : selectedChannels(ctx, 'forecasts') ?? [...APP_CHANNELS];
    const params = pageParams(ctx, 'forecasts');
    const range = {
      startDate: algiersDate(start),
      endDate: algiersDate(end),
    };
    if (!args.days && params?.tab === 'history' && params.startDate && params.endDate
      && DATE.test(params.startDate) && DATE.test(params.endDate) && params.startDate <= params.endDate) {
      range.startDate = params.startDate;
      range.endDate = params.endDate;
    }
    const metrics = await this.analytics.getModelMetrics(this.data.db, ctx.tenantScope, bankIds, channels, context, range);
    const observedDays = metrics.testSeries.length;
    const data = {
      ...range,
      observedDays,
      model: metrics.modelName,
      baseline: metrics.baselineName,
      ...(observedDays ? {
        mapePct: metrics.mape,
        baselineMapePct: metrics.baselineMape,
        peaksCaught: metrics.peaksCaught,
        peaksTotal: metrics.peaksTotal,
        peakDetectionRatePct: metrics.peaksTotal ? metrics.peakDetectionRate : undefined,
        falseAlarms: metrics.falseAlarms,
        falseAlarmRatePct: observedDays > metrics.peaksTotal ? metrics.falseAlarmRate : undefined,
      } : {}),
      networkHeldOutOctober2026ByHorizon: metrics.byHorizon,
    };
    const summary = observedDays
      ? `Model ${metrics.mape}% error vs baseline ${metrics.baselineMape}% for the selected dates.`
      : 'No observed volumes for the selected scope and dates. Network backtest figures only.';
    return { ok: true, summary, data };
  }
}

// ---------------------------------------------------------------------------

const EventsSearchArgsSchema = z.object({
  query: z.string().max(120).optional().describe('Words from the event title (e.g. "AADL"); omit to list.'),
  status: z.enum(EVENT_STATUSES).optional().describe('pending_approval for "waiting for review".'),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD'),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD'),
});

interface FoundEvent {
  id: string;
  title: string;
  category: string;
  startAt: string;
  endAt: string;
  channels: string[];
  status: string;
  bank: string;
  createdBy?: string;
  /** Saved in the database; its id works with events_history. */
  savedId?: string;
}

function eventVisible(row: { bankId?: string | null; visibility: string; status: string }, ctx: AgentContext): boolean {
  const scope = ctx.tenantScope;
  const shared = row.visibility === 'global' && row.status === 'approved';
  if (scope.isOperator) return row.visibility === 'global' && (!scope.effectiveBankId
    || !row.bankId || row.bankId === scope.effectiveBankId || shared);
  return shared || Boolean(row.bankId && row.bankId === scope.bankId);
}

@Injectable()
@AgentToolProvider()
export class EventsSearchTool implements AgentTool<typeof EventsSearchArgsSchema> {
  readonly name = 'events_search';
  readonly description =
    'Find payment-calendar events visible to the user (live database): title, dates, channels, status (pending_approval, approved, rejected, withdrawn, org_private) and bank. Use for "status of my event", "what is pending review", "events next week".';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = EventsSearchArgsSchema;

  constructor(
    private readonly events: EventReadService,
    private readonly data: AssistantDataAccess,
  ) {}

  async execute(args: z.output<typeof EventsSearchArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const matches = (row: { status: string; startAt: string }) => {
      const date = algiersDate(new Date(row.startAt));
      return (!args.status || row.status === args.status)
        && (!args.fromDate || date >= args.fromDate)
        && (!args.toDate || date <= args.toDate);
    };
    let found: FoundEvent[];
    let source = 'live database';
    try {
      const [names, saved] = await Promise.all([
        this.data.bankNames(),
        this.events.list(this.data.db, ctx.tenantScope, this.data.context(), { status: args.status, limit: 500 }),
      ]);
      found = saved
        .map((row) => ({ ...row, startAt: row.startAt.toISOString(), endAt: row.endAt.toISOString() }))
        .filter(matches)
        .map((row) => ({
          id: row.id,
          title: row.title,
          category: row.category,
          startAt: row.startAt,
          endAt: row.endAt,
          channels: row.channels,
          status: row.status,
          bank: bankLabel(names, row.bankId),
          createdBy: row.createdBy,
          savedId: row.sharedOnly ? undefined : row.id,
        }));
    } catch (error) {
      const mockEvents = snapshotOf(ctx).events;
      if (!mockEvents || await this.data.database.checkConnection()) throw error;
      source = 'offline demo snapshot';
      found = mockEvents
        .filter((row) => Number.isFinite(Date.parse(row.startAt)) && eventVisible(row, ctx) && matches(row))
        .map((row) => ({
          id: row.id,
          title: row.title,
          category: row.category,
          startAt: row.startAt,
          endAt: row.endAt,
          channels: row.channels,
          status: row.status,
          bank: bankLabel(new Map(), row.bankId),
          createdBy: !row.bankId || row.bankId === ctx.tenantScope.bankId || ctx.tenantScope.isOperator
            ? row.createdBy : undefined,
        }));
    }

    found.sort((a, b) => a.startAt.localeCompare(b.startAt));
    if (args.query?.trim()) found = rankByTitle(found, args.query).map((item) => item.row);
    if (!found.length) return { ok: true, summary: 'No matching events.', data: [] };
    return {
      ok: true,
      summary: `${found.length} event(s) found in the ${source}${found.length > 15 ? ', first 15 listed' : ''}. Times are Algiers local time.`,
      data: found.slice(0, 15).map((row) => forModel(row as unknown as Record<string, unknown>)),
    };
  }
}

// ---------------------------------------------------------------------------

const KnowledgeArgsSchema = z.object({
  query: z.string().min(2).max(200).describe('English keywords, even if the user wrote in French (e.g. "declare event approval status").'),
});

@Injectable()
@AgentToolProvider()
export class KnowledgeSearchTool implements AgentTool<typeof KnowledgeArgsSchema> {
  readonly name = 'knowledge_search';
  readonly description =
    'Search the platform guide: what each page shows and how to use it, roles and bank isolation, users management, event declaration and approval, forecasting model and metrics, geographic forecast, alerts and thresholds, the AI agent, TV wall, glossary, SATIM and the DevFest challenge. Use for "how do I…", "what is…", "what does … mean".';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = KnowledgeArgsSchema;

  constructor(private readonly knowledge: KnowledgeService) {}

  async execute(args: z.output<typeof KnowledgeArgsSchema>): Promise<AgentToolResult> {
    const hits = this.knowledge.search(args.query, { limit: 3 });
    if (!hits.length) return { ok: true, summary: 'Nothing found in the guide.', data: [] };
    return {
      ok: true,
      summary: `${hits.length} guide section(s): ${hits.map((hit) => hit.docId).join(', ')}.`,
      data: hits.map(({ docId, title, section, text }) => ({ source: docId, title, section, text })),
    };
  }
}

const CapacityArgsSchema = z.object({
  horizon: z.enum(['24h', '7d']).optional().describe('24h or 7d (default 7d).'),
  bank: BankArg,
});

@Injectable()
@AgentToolProvider()
export class CapacityOutlookTool implements AgentTool<typeof CapacityArgsSchema> {
  readonly name = 'capacity_outlook';
  readonly description =
    'Expected load vs each bank\'s declared capacity (maintenance windows at half capacity), risk of exceeding 85 %, first hour at risk, and simulated mitigation options with before/after load. Technical effects are SIMULATED (tech-sim-v1). Use for "is any bank at risk of overload", "load risk", "what should we do about the maintenance".';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = CapacityArgsSchema;

  constructor(
    private readonly data: AssistantDataAccess,
    private readonly capacity: CapacityService,
  ) {}

  async execute(args: z.output<typeof CapacityArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const bankIds = this.data.scopedBanks(ctx, args.bank, 'forecasts');
    if (!bankIds.length) return noData('load');
    const outlook = await this.data.db.transaction(
      (db) => this.capacity.getOutlook(db, ctx.tenantScope, bankIds, this.data.context(), args.horizon ?? '7d'),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    if (!outlook.banks.length) return noData('load');
    const pct = (value: number) => `${Math.round(value * 100)} %`;
    return {
      ok: true,
      summary: `Expected load for ${outlook.banks.length} bank(s) over ${outlook.horizon}; technical effects simulated (${outlook.simulatorVersion}).`,
      data: {
        riskThreshold: pct(outlook.theta),
        banks: outlook.banks.map((bank) => ({
          bank: bank.bankName,
          riskLevel: bank.riskLevel,
          highestExpectedLoad: pct(bank.maxLoad),
          at: bank.peakHour ? algiersLabel(bank.peakHour) : null,
          firstHourAtRisk: bank.firstRiskyHour ? algiersLabel(bank.firstRiskyHour) : null,
          hoursAtRisk: bank.highHours + bank.mediumHours,
          maintenanceWindows: bank.maintenance.map((w) => `${w.title} (${algiersLabel(w.start)} → ${algiersLabel(w.end)})`),
        })),
        simulatedOptions: outlook.suggestions.map((s) => ({
          option: s.kind,
          bank: s.bankName,
          detail: s.kind === 'move_maintenance' ? `move "${s.params.title}" to ${algiersLabel(String(s.params.to))}`
            : s.kind === 'defer_bill_payments' ? `spread ${s.params.deferPct} % of bill payments off-peak` : `+${s.params.capacityPct} % capacity`,
          load: `${pct(s.before.maxLoad)} → ${pct(s.after.maxLoad)}`,
          risk: `${s.before.riskLevel} → ${s.after.riskLevel}`,
          solvesItAlone: s.effective,
        })),
      },
    };
  }
}
