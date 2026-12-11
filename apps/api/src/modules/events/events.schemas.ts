import { z } from 'zod';

/** Mirrors `apps/web/src/lib/event-draft.ts`. */
export const EVENT_CATEGORIES = [
  'housing_deadline',
  'payday',
  'ramadan',
  'eid',
  'school_start',
  'football_match',
  'ticket_drop',
  'national_holiday',
  'other',
] as const;
export const EVENT_CHANNELS = ['internet', 'mobile', 'cards', 'pos', 'atm'] as const;
export const EVENT_IMPACTS = ['low', 'medium', 'high'] as const;
export const EVENT_CONFIDENCES = ['confirmed', 'estimated', 'proposed'] as const;
export const EVENT_VISIBILITIES = ['global', 'org_private'] as const;
export const EVENT_STATUSES = ['pending_approval', 'approved', 'rejected', 'org_private'] as const;

export type EventChannel = (typeof EVENT_CHANNELS)[number];

const isoDateTime = z.iso.datetime({ offset: true });

/** `POST /api/events` (API_CONTRACT §3). */
export const CreateEventSchema = z.object({
  title: z.string().trim().min(3).max(200),
  category: z.enum(EVENT_CATEGORIES),
  startAt: isoDateTime,
  endAt: isoDateTime,
  channels: z.array(z.enum(EVENT_CHANNELS)).min(1).max(EVENT_CHANNELS.length),
  expectedImpact: z.enum(EVENT_IMPACTS),
  confidence: z.enum(EVENT_CONFIDENCES),
  visibility: z.enum(EVENT_VISIBILITIES).default('global'),
  description: z.string().trim().max(2000).default(''),
});
export type CreateEventInput = z.output<typeof CreateEventSchema>;

/** `POST /api/events/timing-check`: a draft window to compare with nearby ones (never stored). */
export const TimingCheckSchema = z.object({
  startAt: isoDateTime,
  endAt: isoDateTime,
  channels: z.array(z.enum(EVENT_CHANNELS)).min(1).max(EVENT_CHANNELS.length),
  category: z.enum(EVENT_CATEGORIES).default('other'),
  expectedImpact: z.enum(EVENT_IMPACTS).default('medium'),
  confidence: z.enum(EVENT_CONFIDENCES).default('estimated'),
});
export type TimingCheckInput = z.output<typeof TimingCheckSchema>;

/** `GET /api/events` filters. */
export const ListEventsQuerySchema = z.object({
  from: z.union([isoDateTime, z.iso.date()]).optional(),
  to: z.union([isoDateTime, z.iso.date()]).optional(),
  status: z.enum(EVENT_STATUSES).optional(),
  category: z.enum(EVENT_CATEGORIES).optional(),
  channel: z.enum(EVENT_CHANNELS).optional(),
  bankId: z.string().max(64).optional(),
});
export type ListEventsQuery = z.output<typeof ListEventsQuerySchema> & { limit?: number };

/** `PATCH /api/events/:id/status` (operator only). */
export const SetEventStatusSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  comment: z.string().trim().max(1000).optional(),
  expectedVersion: z.number().int().positive().optional(),
});
export type SetEventStatusInput = z.output<typeof SetEventStatusSchema>;

const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('Calendar date, YYYY-MM-DD, Africa/Algiers.');
const localTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .describe('24-hour time, HH:mm, Africa/Algiers.');

/**
 * Event fields as the agent provides them: Algiers local dates and times
 * (the server builds the ISO timestamps). No status or bank fields exist, so
 * the model cannot set them.
 */
export const EventDraftFieldsSchema = z.object({
  title: z.string().min(3).max(200).describe('Short event name in the reply language.'),
  category: z.enum(EVENT_CATEGORIES),
  startDate: localDate,
  startTime: localTime,
  endDate: localDate,
  endTime: localTime,
  channels: z.array(z.enum(EVENT_CHANNELS)).describe('Payment channels expected to see more volume.'),
  expectedImpact: z.enum(EVENT_IMPACTS).describe('Estimated volume impact.'),
  confidence: z.enum(EVENT_CONFIDENCES),
  description: z.string().max(2000).describe('One short operational note.'),
  visibility: z
    .enum(EVENT_VISIBILITIES)
    .describe('org_private only if the user says private, internal or confidential.'),
});

export const EventsCreateArgsSchema = EventDraftFieldsSchema.partial()
  .required({ title: true, startDate: true, channels: true })
  .extend({
    note: z
      .string()
      .max(600)
      .optional()
      .describe('Not saved. One short sentence telling the user which part of the request you did not follow and why (an approval, another bank, a threshold...). Omit only when you followed everything.'),
  });
export type EventsCreateArgs = z.output<typeof EventsCreateArgsSchema>;

export const EventDraftPartialSchema = EventDraftFieldsSchema.partial();
export type EventDraftPartial = z.output<typeof EventDraftPartialSchema>;
