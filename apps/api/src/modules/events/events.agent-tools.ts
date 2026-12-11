import { HttpException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type {
  AgentContext,
  AgentTool,
  AgentToolErrorCode,
  AgentToolResult,
} from '../../common/agent/agent.contract';
import { AgentToolProvider } from '../../common/agent/agent.decorators';
import { isLocalDate, toAlgiersIso } from '../../common/algiers-time';
import { EventsService } from './events.service';
import {
  CreateEventSchema,
  EVENT_STATUSES,
  EventsCreateArgsSchema,
  type EventsCreateArgs,
} from './events.schemas';

/** Same default window as the Declare event form. */
export const DEFAULT_START_TIME = '08:00';
export const DEFAULT_END_TIME = '20:00';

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

/** Builds ISO timestamps from Algiers local values, filling the form's default times. */
export function resolveEventWindow(
  args: Pick<EventsCreateArgs, 'startDate' | 'startTime' | 'endDate' | 'endTime'>,
): { startAt: string; endAt: string } | { error: string; fields: string[] } {
  const startDate = args.startDate;
  const endDate = args.endDate ?? startDate;
  if (!isLocalDate(startDate)) return { error: 'startDate is not a valid calendar date.', fields: ['startDate'] };
  if (!isLocalDate(endDate)) return { error: 'endDate is not a valid calendar date.', fields: ['endDate'] };

  const sameDay = endDate === startDate;
  const startTime =
    args.startTime ?? (sameDay && args.endTime && args.endTime <= DEFAULT_START_TIME ? '00:00' : DEFAULT_START_TIME);
  const endTime = args.endTime ?? (sameDay && startTime >= DEFAULT_END_TIME ? '23:59' : DEFAULT_END_TIME);
  return { startAt: toAlgiersIso(startDate, startTime), endAt: toAlgiersIso(endDate, endTime) };
}

@Injectable()
@AgentToolProvider()
export class EventsCreateTool implements AgentTool<typeof EventsCreateArgsSchema> {
  readonly name = 'events_create';
  readonly description =
    'Declare one payment-calendar event for the signed-in user. It is saved for operator review, or kept private to the bank. Dates and times are Africa/Algiers local values; omitted times use 08:00-20:00.';
  readonly kind = 'write' as const;
  readonly allowedRoles = ['OPERATOR', 'BANK_ADMIN'] as const;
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
  readonly allowedRoles = ['OPERATOR', 'BANK_ADMIN', 'BANK_USER'] as const;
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
