import { minTitleScore, titleScore, titleWords } from '../../common/title-match';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AgentContext, AgentTool, AgentToolResult } from '../../common/agent/agent.contract';
import { AgentToolProvider } from '../../common/agent/agent.decorators';
import { algiersDate, algiersTime, algiersWeekday } from '../../common/algiers-time';
import { EVENT_CHANNELS, EVENT_STATUSES } from '../events/events.schemas';
import { EventsService } from '../events/events.service';
import type { AssistantContext, AssistantSnapshot } from './assistant.schemas';
import { KnowledgeService } from './knowledge.service';

/**
 * Read-only tools of the navbar assistant. Data tools read the page snapshot
 * the web sends (see `assistant.schemas.ts`) and re-apply the bank scope;
 * `events_search` also reads Postgres through `EventsService`.
 */

const ALL_ROLES = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'] as const;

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
export function algiersLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${algiersWeekday(date).slice(0, 3)} ${algiersDate(date)} ${algiersTime(date)}`;
}

/** Drops the bank scope field and rewrites ISO times as Algiers local labels. */
function forModel<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === 'bankId') continue;
    out[key] = TIME_KEYS.has(key) && typeof value === 'string' ? algiersLabel(value) : value;
  }
  return out;
}

function noData(what: string): AgentToolResult {
  return { ok: true, summary: `No ${what} data on this screen.`, data: [] };
}

// ---------------------------------------------------------------------------

const ForecastArgsSchema = z.object({
  horizon: z.enum(['1h', '24h', '7d']).optional().describe('Forecast horizon; omit for all.'),
  channel: z.enum([...EVENT_CHANNELS, 'all']).optional().describe('Payment channel, or all.'),
});

@Injectable()
@AgentToolProvider()
export class ForecastOverviewTool implements AgentTool<typeof ForecastArgsSchema> {
  readonly name = 'forecast_overview';
  readonly description =
    'Forecast summary per horizon (1h, 24h, 7d): total projected transactions, change vs usual, the expected peak (time, volume, 80% range, threshold) the next peak and, per channel, volume, share and change vs usual. Use for "next expected peak", "how much volume tomorrow".';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = ForecastArgsSchema;

  async execute(args: z.output<typeof ForecastArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const snapshot = snapshotOf(ctx);
    const scoped = (snapshot.forecasts ?? [])
      .filter((row) => inScope(row.bankId, ctx))
      .filter((row) => !args.horizon || row.horizon === args.horizon);
    let rows = scoped.filter((row) => !args.channel || row.channel === args.channel);
    // No dedicated row for this channel: use the channel mix of the all-channel rows.
    if (!rows.length && args.channel && args.channel !== 'all') {
      rows = scoped
        .filter((row) => row.channels?.some((mix) => mix.channel === args.channel))
        .map((row) => ({ ...row, channels: row.channels?.filter((mix) => mix.channel === args.channel) }));
    }
    if (!rows.length) return noData('forecast');
    return {
      ok: true,
      summary: `${rows.length} forecast summar${rows.length === 1 ? 'y' : 'ies'}. Times are Algiers local time.`,
      data: { asOf: snapshot.asOf ? algiersLabel(snapshot.asOf) : undefined, forecasts: rows.map(forModel) },
    };
  }
}

const AlertsArgsSchema = z.object({
  severity: z.enum(['high', 'medium', 'low']).optional(),
  channel: z.enum(EVENT_CHANNELS).optional(),
  includeAcknowledged: z.boolean().optional().describe('Also list alerts already acknowledged.'),
});

@Injectable()
@AgentToolProvider()
export class AlertsActiveTool implements AgentTool<typeof AlertsArgsSchema> {
  readonly name = 'alerts_active';
  readonly description =
    'Expected volume peak alerts: channel, horizon, peak time, forecast vs threshold, 80% range, the linked event, the reason and the suggested verification action. Use for "what should I check", "explain this alert".';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = AlertsArgsSchema;

  async execute(args: z.output<typeof AlertsArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const rows = (snapshotOf(ctx).alerts ?? [])
      .filter((row) => inScope(row.bankId, ctx))
      .filter((row) => args.includeAcknowledged || row.status === 'active')
      .filter((row) => !args.severity || row.severity === args.severity)
      .filter((row) => !args.channel || row.channel === args.channel);
    if (!rows.length) return { ok: true, summary: 'No matching alerts.', data: [] };
    return {
      ok: true,
      summary: `${rows.length} alert(s). Times are Algiers local time.`,
      data: rows.map(forModel),
    };
  }
}

const ImpactArgsSchema = z.object({
  query: z.string().max(120).optional().describe('Event name or id to look for; omit for all events with an estimated impact.'),
});

@Injectable()
@AgentToolProvider()
export class EventImpactTool implements AgentTool<typeof ImpactArgsSchema> {
  readonly name = 'event_impact';
  readonly description =
    'Estimated effect of calendar events on the forecast: lift % with its range, peak with and without the event, and the drivers of the peak. Use for "why is volume high on…". Always an estimate, never proven causation.';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = ImpactArgsSchema;

  async execute(args: z.output<typeof ImpactArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const needle = args.query?.trim().toLowerCase();
    const rows = (snapshotOf(ctx).impacts ?? [])
      .filter((row) => inScope(row.bankId, ctx))
      .filter((row) => !needle || row.eventId.toLowerCase() === needle || row.eventTitle.toLowerCase().includes(needle) || needle.split(/\s+/).some((word) => word.length > 3 && row.eventTitle.toLowerCase().includes(word)));
    if (!rows.length) return noData('event impact');
    return { ok: true, summary: `${rows.length} event impact estimate(s). Times are Algiers local time.`, data: rows.map(forModel) };
  }
}

const NoArgsSchema = z.object({});

@Injectable()
@AgentToolProvider()
export class ModelQualityTool implements AgentTool<typeof NoArgsSchema> {
  readonly name = 'model_quality';
  readonly description =
    'Forecast model quality on the held-out test period: MAPE vs the seasonal baseline, peaks caught, false alarm rate.';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = NoArgsSchema;

  async execute(_args: unknown, ctx: AgentContext): Promise<AgentToolResult> {
    const model = snapshotOf(ctx).model;
    if (!model) return noData('model quality');
    return { ok: true, summary: `Model ${model.mape}% MAPE vs baseline ${model.baselineMape}%.`, data: model };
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
  if (ctx.user.role === 'OPERATOR' || ctx.user.role === 'SATIM_ADMIN') return row.status !== 'org_private' || !row.bankId;
  if (row.bankId && row.bankId === ctx.user.bankId) return true;
  return row.visibility === 'global' && row.status === 'approved';
}

@Injectable()
@AgentToolProvider()
export class EventsSearchTool implements AgentTool<typeof EventsSearchArgsSchema> {
  readonly name = 'events_search';
  readonly description =
    'Find payment-calendar events visible to the user (calendar on screen plus saved declarations): title, dates, channels, status (pending_approval, approved, rejected, org_private) and bank. Use for "status of my event", "what is pending review", "events next week".';
  readonly kind = 'read' as const;
  readonly allowedRoles = ALL_ROLES;
  readonly inputSchema = EventsSearchArgsSchema;

  constructor(private readonly events: EventsService) {}

  async execute(args: z.output<typeof EventsSearchArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    // Forgiving title match: accents, typos and extra words ("ouverture", "event") do not hide an event.
    const words = titleWords(args.query ?? '');
    const floor = minTitleScore(words);
    const matches = (row: { title: string; startAt: string; status: string }) =>
      (!words.length || titleScore(words, row.title) >= floor) &&
      (!args.status || row.status === args.status) &&
      (!args.fromDate || row.startAt.slice(0, 10) >= args.fromDate) &&
      (!args.toDate || row.startAt.slice(0, 10) <= args.toDate);
    const bankLabel = (bankId?: string | null) => (bankId ? `Bank ${bankId.replace(/^bank_/, '').toUpperCase()}` : 'Network');

    const found: FoundEvent[] = (snapshotOf(ctx).events ?? [])
      .filter((row) => eventVisible(row, ctx) && matches(row))
      .map((row) => ({
        id: row.id,
        title: row.title,
        category: row.category,
        startAt: row.startAt,
        endAt: row.endAt,
        channels: row.channels,
        status: row.status,
        bank: bankLabel(row.bankId),
        createdBy: row.createdBy,
      }));

    try {
      const saved = await this.events.list(ctx.user, ctx.tenantScope, { status: args.status, limit: 100 });
      for (const savedRow of saved) {
        // The events service returns Date objects; the snapshot and the model use ISO strings.
        const row = { ...savedRow, startAt: savedRow.startAt.toISOString(), endAt: savedRow.endAt.toISOString() };
        if (!matches(row)) continue;
        const same = found.find(
          (item) => item.id === row.id || (item.title.toLowerCase() === row.title.toLowerCase() && item.startAt.slice(0, 10) === row.startAt.slice(0, 10)),
        );
        if (same) {
          same.savedId = row.id;
          continue;
        }
        found.push({
          id: row.id,
          title: row.title,
          category: row.category,
          startAt: row.startAt,
          endAt: row.endAt,
          channels: row.channels,
          status: row.status,
          bank: bankLabel(row.bankId),
          createdBy: row.createdBy,
          savedId: row.id,
        });
      }
    } catch {
      // The database is optional for this read: the calendar on screen still answers.
    }

    found.sort((a, b) => a.startAt.localeCompare(b.startAt));
    if (!found.length) return { ok: true, summary: 'No matching events.', data: [] };
    return {
      ok: true,
      summary: `${found.length} event(s) found. Times are Algiers local time.`,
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
    'Search the platform guide: what each page shows and how to use it, roles and bank isolation, event declaration and approval, forecasting model and metrics, alerts and thresholds, the AI assistant, glossary, SATIM and the DevFest challenge. Use for "how do I…", "what is…", "what does … mean".';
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
