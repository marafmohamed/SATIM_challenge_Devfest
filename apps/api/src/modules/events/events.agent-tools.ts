import { HttpException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type {
  AgentContext,
  AgentTool,
  AgentToolErrorCode,
  AgentToolResult,
} from '../../common/agent/agent.contract';
import { AgentToolProvider } from '../../common/agent/agent.decorators';
import { algiersDate, algiersTime, algiersWeekday, isLocalDate, toAlgiersIso } from '../../common/algiers-time';
import {
  buildEventProposal,
  resolveEventWindow,
  sanitizeEventDraft,
} from './events-draft';
import { rankByTitle, titleWords } from '../../common/title-match';
import { PEAK_REASON_LABELS, type PeakReasonKey } from '../forecasts/engine/peak-drivers';
import { EventsService } from './events.service';
import {
  CreateEventSchema,
  EVENT_STATUSES,
  EventDraftPartialSchema,
  EventsCreateArgsSchema,
  type EventsCreateArgs,
} from './events.schemas';

export { DEFAULT_END_TIME, DEFAULT_START_TIME, resolveEventWindow } from './events-draft';

function invalid(message: string, fields: string[] = []): AgentToolResult {
  return { ok: false, summary: message, error: { code: 'invalid_args', message, fields } };
}

function fromHttpError(error: unknown): AgentToolResult {
  if (!(error instanceof HttpException)) throw error;
  const status = error.getStatus();
  const code: AgentToolErrorCode =
    status === 400 ? 'invalid_args'
      : status === 403 ? 'forbidden'
        : status === 404 ? 'not_found'
          : status === 409 ? 'conflict'
            : 'error';
  return { ok: false, summary: error.message, error: { code, message: error.message } };
}

@Injectable()
@AgentToolProvider()
export class EventsCreateTool implements AgentTool<typeof EventsCreateArgsSchema> {
  readonly name = 'events_create';
  readonly description =
    'Declare one payment-calendar event for the signed-in user. It is saved for operator review, or kept private to the bank. Dates and times are Africa/Algiers local values; omitted times use 08:00-20:00.';
  readonly kind = 'write' as const;
  readonly allowedRoles = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN'] as const;
  readonly inputSchema = EventsCreateArgsSchema;

  constructor(private readonly events: EventsService) {}

  async execute(args: EventsCreateArgs, ctx: AgentContext): Promise<AgentToolResult> {
    const window = resolveEventWindow(args);
    if ('error' in window) return invalid(window.error, window.fields);

    const visibility =
      ctx.skillContext.visibility === 'org_private' || args.visibility === 'org_private'
        ? 'org_private'
        : 'global';
    const parsed = CreateEventSchema.safeParse({
      title: args.title,
      category: args.category ?? 'other',
      startAt: window.startAt,
      endAt: window.endAt,
      channels: args.channels,
      expectedImpact: args.expectedImpact ?? 'medium',
      confidence: args.confidence ?? 'estimated',
      visibility,
      description: args.description ?? '',
    });
    if (!parsed.success) {
      const fields = Object.keys(z.flattenError(parsed.error).fieldErrors);
      return invalid(`Invalid event fields: ${fields.join(', ')}.`, fields);
    }

    try {
      const { event, deduplicated } = await this.events.create(ctx.user, parsed.data, {
        origin: 'agent',
        runId: ctx.runId,
      });
      return {
        ok: true,
        summary: `${deduplicated ? 'Already declared' : 'Declared'} "${event.title}" (${event.status}).`,
        data: { id: event.id, title: event.title, status: event.status, startAt: event.startAt, endAt: event.endAt },
        record: { type: 'events', id: event.id, value: event },
      };
    } catch (error) {
      return fromHttpError(error);
    }
  }
}

const EventsListArgsSchema = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('First day, YYYY-MM-DD (Algiers).'),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Last day, YYYY-MM-DD (Algiers).'),
  status: z.enum(EVENT_STATUSES).optional(),
});

@Injectable()
@AgentToolProvider()
export class EventsListTool implements AgentTool<typeof EventsListArgsSchema> {
  readonly name = 'events_list';
  readonly description =
    'List the payment-calendar events visible to the signed-in user (tenant-scoped), optionally within a date range.';
  readonly kind = 'read' as const;
  readonly allowedRoles = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'] as const;
  readonly inputSchema = EventsListArgsSchema;

  constructor(private readonly events: EventsService) {}

  async execute(args: z.output<typeof EventsListArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    if ((args.fromDate && !isLocalDate(args.fromDate)) || (args.toDate && !isLocalDate(args.toDate))) {
      return invalid('Dates must be valid YYYY-MM-DD values.', ['fromDate', 'toDate']);
    }
    try {
      const rows = await this.events.list(ctx.user, ctx.tenantScope, {
        from: args.fromDate ? toAlgiersIso(args.fromDate, '00:00') : undefined,
        to: args.toDate ? toAlgiersIso(args.toDate, '23:59') : undefined,
        status: args.status,
        limit: 25,
      });
      return {
        ok: true,
        summary: `${rows.length} event(s) found.`,
        data: rows.map(({ id, title, category, startAt, endAt, channels, status, bankId }) => ({
          id, title, category, startAt, endAt, channels, status, bankId,
        })),
      };
    } catch (error) {
      return fromHttpError(error);
    }
  }
}

const EventsHistoryArgsSchema = z.object({
  eventId: z.string().describe('The event id (uuid) from events_search or events_list.'),
});

@Injectable()
@AgentToolProvider()
export class EventsHistoryTool implements AgentTool<typeof EventsHistoryArgsSchema> {
  readonly name = 'events_history';
  readonly description =
    'Audit trail of one saved event (created, approved, rejected, with who, when and the comment). Same visibility rules as the events list.';
  readonly kind = 'read' as const;
  readonly allowedRoles = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'] as const;
  readonly inputSchema = EventsHistoryArgsSchema;

  constructor(private readonly events: EventsService) {}

  async execute(args: z.output<typeof EventsHistoryArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    try {
      const rows = await this.events.history(ctx.user, ctx.tenantScope, args.eventId.trim());
      return {
        ok: true,
        summary: `${rows.length} history entr${rows.length === 1 ? 'y' : 'ies'}.`,
        // Oldest first, so the model reads the story in order.
        data: [...rows].reverse().map(({ action, actorEmail, actorRole, previousStatus, newStatus, comment, createdAt }) => ({
          action, actorEmail, actorRole, previousStatus, newStatus, comment, createdAt: createdAt.toISOString(),
        })),
      };
    } catch (error) {
      return fromHttpError(error);
    }
  }
}

/**
 * The Declare event form opened next to a chat, as the user left it
 * (`context.eventForm.currentDraft`). Hand edits win over earlier proposals.
 */
export function readEventFormDraft(ctx: AgentContext) {
  const form = ctx.skillContext.eventForm as { currentDraft?: unknown } | undefined;
  return sanitizeEventDraft(form?.currentDraft);
}

export const EventFormFillArgsSchema = EventDraftPartialSchema.extend({
  note: z
    .string()
    .max(300)
    .optional()
    .describe('Only when updating an open form: one short sentence in the reply language saying what you changed. Omit for a first draft.'),
});

const RENAME_PATTERN = /\b(title|name|rename|call it|titre|nom|renomm\w*|appel\w*|intitul\w*)\b/i;
const DESCRIBE_PATTERN = /\b(description|describe|décri\w*|decri\w*|note|détail\w*|detail\w*)\b/i;

/** The deterministic proposal for one `event_form_fill` call (also rebuilt by skills in `finalize`). */
export function eventFormProposal(args: Record<string, unknown>, ctx: AgentContext) {
  const current = readEventFormDraft(ctx);
  const proposed = sanitizeEventDraft(args);
  const formOpen = Object.keys(current).length > 0;
  // The user's own words in the open form (title, description) change only when they ask.
  if (formOpen && current.title && !RENAME_PATTERN.test(ctx.input)) delete proposed.title;
  if (formOpen && current.description && !DESCRIBE_PATTERN.test(ctx.input)) delete proposed.description;
  return buildEventProposal({
    current,
    proposed,
    userText: ctx.userText,
    today: ctx.today,
    locale: ctx.locale,
    isOperator: ctx.user.role === 'OPERATOR' || ctx.user.role === 'SATIM_ADMIN',
    // A note explains a change to an existing draft; the first proposal speaks for itself.
    note: formOpen && typeof args.note === 'string' ? args.note : undefined,
    placement: 'beside_chat',
  });
}

@Injectable()
@AgentToolProvider()
export class EventFormFillTool implements AgentTool<typeof EventFormFillArgsSchema> {
  readonly name = 'event_form_fill';
  readonly description =
    'Open or update the Declare event form next to the chat with the event the user describes. It saves nothing: the user reviews, edits and submits the form. Pass every field the user gave (and keep the current form values unless asked to change them). Dates and times are Africa/Algiers local values; omitted times use 08:00-20:00.';
  /** Read-kind: it only prepares a draft for the user's form. */
  readonly kind = 'read' as const;
  readonly allowedRoles = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN'] as const;
  readonly inputSchema = EventFormFillArgsSchema;

  async execute(args: z.output<typeof EventFormFillArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const proposal = eventFormProposal(args as Record<string, unknown>, ctx);
    if (proposal.kind === 'proposed') {
      return {
        ok: true,
        summary: 'Draft shown in the form next to the chat. Not saved.',
        data: { complete: true, draft: proposal.draft },
      };
    }
    return {
      ok: true,
      summary: proposal.problem || `Draft shown in the form; still missing: ${proposal.missing.join(', ')}.`,
      data: { complete: false, draft: proposal.draft, missing: proposal.missing, problem: proposal.problem || undefined },
    };
  }
}

const EventFormCloseArgsSchema = z.object({});

@Injectable()
@AgentToolProvider()
export class EventFormCloseTool implements AgentTool<typeof EventFormCloseArgsSchema> {
  readonly name = 'event_form_close';
  readonly description =
    'Close the Declare event form next to the chat and discard the draft, when the user says to cancel, discard or stop the declaration. Nothing was saved.';
  readonly kind = 'read' as const;
  readonly allowedRoles = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN'] as const;
  readonly inputSchema = EventFormCloseArgsSchema;

  async execute(): Promise<AgentToolResult> {
    return { ok: true, summary: 'Form closed, draft discarded. Nothing was saved.' };
  }
}

const EventTimingCheckArgsSchema = EventDraftPartialSchema.pick({
  startDate: true,
  startTime: true,
  endDate: true,
  endTime: true,
  channels: true,
  category: true,
  expectedImpact: true,
});

/** Algiers local fields, so a chosen suggestion can go straight into event_form_fill. */
function timingWindowForModel(score: {
  startAt: string;
  endAt: string;
  peakHours: number;
  newPeakHours: number;
  peakHoursByChannel: Record<string, number>;
  overlapping: string[];
  reasons: PeakReasonKey[];
}) {
  const start = new Date(score.startAt);
  const end = new Date(score.endAt);
  return {
    window: `${algiersWeekday(start)} ${algiersDate(start)} ${algiersTime(start)} to ${algiersWeekday(end)} ${algiersDate(end)} ${algiersTime(end)} (Algiers)`,
    startDate: algiersDate(start),
    startTime: algiersTime(start),
    endDate: algiersDate(end),
    endTime: algiersTime(end),
    expectedPeakHours: score.peakHours,
    peakHoursAddedByEvent: score.newPeakHours,
    peakHoursByChannel: score.peakHoursByChannel,
    overlappingEvents: score.overlapping,
    mainReasons: score.reasons.map((key) => PEAK_REASON_LABELS[key]),
  };
}

function engineNote(engine: 'model' | 'fallback') {
  return engine === 'model'
    ? 'Scored by the forecast model (peak cutoff 0.30).'
    : 'Scored by the built-in fallback engine because the forecast model is not running.';
}

@Injectable()
@AgentToolProvider()
export class EventTimingCheckTool implements AgentTool<typeof EventTimingCheckArgsSchema> {
  readonly name = 'event_timing_check';
  readonly description =
    'Hypothetical timing check for an event being declared: compares its window with nearby days and times using the forecast model and returns up to 2 clearly quieter windows (fewer expected volume peak hours). Uses the open Declare form when fields are omitted. Saves nothing; an estimate, useful only if the date is flexible.';
  readonly kind = 'read' as const;
  readonly allowedRoles = ['OPERATOR', 'BANK_ADMIN'] as const;
  readonly inputSchema = EventTimingCheckArgsSchema;

  constructor(private readonly events: EventsService) {}

  async execute(args: z.output<typeof EventTimingCheckArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    const draft = { ...readEventFormDraft(ctx), ...sanitizeEventDraft(args) };
    const missing = [!draft.startDate && 'startDate', !draft.channels?.length && 'channels'].filter(Boolean) as string[];
    if (missing.length) return invalid('The date and the payment channels are needed to check the timing.', missing);
    const window = resolveEventWindow({
      startDate: draft.startDate!,
      startTime: draft.startTime,
      endDate: draft.endDate,
      endTime: draft.endTime,
    });
    if ('error' in window) return invalid(window.error, window.fields);

    try {
      const result = await this.events.timingCheck(ctx.user, ctx.tenantScope, {
        startAt: new Date(window.startAt),
        endAt: new Date(window.endAt),
        channels: draft.channels!,
        category: draft.category ?? 'other',
        expectedImpact: draft.expectedImpact ?? 'medium',
        confidence: draft.confidence ?? 'estimated',
      });
      return {
        ok: true,
        summary: result.suggestions.length
          ? `${result.suggestions.length} clearly quieter window(s) found among ${result.candidatesChecked} checked.`
          : `No clearly quieter window among ${result.candidatesChecked} nearby ones.`,
        data: {
          chosen: timingWindowForModel(result.original),
          quieterWindows: result.suggestions.map(timingWindowForModel),
          windowsChecked: result.candidatesChecked,
          engine: engineNote(result.engine),
          note: 'Hypothetical estimate, not a guarantee. Nothing was saved and no alert was raised. Only useful if the date is flexible.',
        },
      };
    } catch (error) {
      return fromHttpError(error);
    }
  }
}

const EventPeakRiskArgsSchema = z.object({
  eventId: z.string().max(64).optional().describe('The saved event id (uuid) from events_search or events_list.'),
  query: z.string().max(120).optional().describe('Words from the event title when the id is unknown (e.g. "AADL").'),
});

@Injectable()
@AgentToolProvider()
export class EventPeakRiskTool implements AgentTool<typeof EventPeakRiskArgsSchema> {
  readonly name = 'event_peak_risk';
  readonly description =
    'Peak risk of a saved event (pending review or approved): how many expected volume peak hours it is estimated to add on its channels, the main reasons from the forecast model, and up to 2 clearly quieter nearby windows. Hypothetical what-if: saves nothing, changes nothing, never approves or rejects.';
  readonly kind = 'read' as const;
  readonly allowedRoles = ['OPERATOR', 'BANK_ADMIN'] as const;
  readonly inputSchema = EventPeakRiskArgsSchema;

  constructor(private readonly events: EventsService) {}

  async execute(args: z.output<typeof EventPeakRiskArgsSchema>, ctx: AgentContext): Promise<AgentToolResult> {
    let eventId = args.eventId?.trim();
    if (!eventId) {
      if (!titleWords(args.query ?? '').length) {
        return invalid('Name the event (its title or id) to check its peak risk.', ['eventId', 'query']);
      }
      const rows = await this.events.list(ctx.user, ctx.tenantScope, { limit: 300 });
      const ranked = rankByTitle(rows, args.query ?? '');
      if (ranked.length === 0) {
        return { ok: false, summary: 'No visible event matches that name.', error: { code: 'not_found', message: 'Event not found.' } };
      }
      // One clear best match is used directly; a tie at the top goes back to the user.
      const best = ranked.filter((item) => item.score === ranked[0].score);
      if (best.length > 1) {
        return {
          ok: true,
          summary: `${best.length} events match equally; ask the user which one, then call again with its eventId.`,
          data: best.slice(0, 8).map(({ row: { id, title, startAt, status } }) => ({ id, title, startAt, status })),
        };
      }
      eventId = ranked[0].row.id;
    }

    try {
      const { event, result } = await this.events.peakRisk(ctx.user, ctx.tenantScope, eventId);
      const original = timingWindowForModel(result.original);
      return {
        ok: true,
        summary: `"${event.title}" (${event.status}): an estimated ${result.original.newPeakHours} expected peak hour(s) added by the event, ${result.original.peakHours} in total on its channels.`,
        data: {
          event: event.title,
          status: event.status,
          window: original.window,
          peakHoursAddedByEvent: original.peakHoursAddedByEvent,
          expectedPeakHours: original.expectedPeakHours,
          peakHoursByChannel: original.peakHoursByChannel,
          mainReasons: original.mainReasons,
          overlappingEvents: original.overlappingEvents,
          quieterWindows: result.suggestions.map(timingWindowForModel),
          windowsChecked: result.candidatesChecked,
          ...(result.candidatesChecked === 0
            ? { alternatives: 'No other window was checked because the event has already started or is too close: do not say it is among the quietest.' }
            : {}),
          banksScored: result.bankIds.length,
          engine: engineNote(result.engine),
          note: 'Hypothetical estimate, not proven causation. Nothing was saved. Approval stays a human decision; quieter windows are information to share with the declaring bank.',
        },
      };
    } catch (error) {
      return fromHttpError(error);
    }
  }
}
