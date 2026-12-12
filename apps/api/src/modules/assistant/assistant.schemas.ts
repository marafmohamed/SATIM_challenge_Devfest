import { z } from 'zod';
import { AGENT_PAGES } from '../../common/agent/agent.contract';
import { EVENT_CHANNELS, EVENT_STATUSES } from '../events/events.schemas';

/**
 * Context sent by the navbar assistant with every message: the page the user
 * is on and the Declare form open next to the chat (if any). The data tools
 * read the live database; the optional `snapshot` is only sent by the offline
 * mock mode (no API) and is used as a fallback for the events search.
 */

const text = (max: number) => z.string().max(max);
const bankId = z.string().max(32).nullable().optional();
const horizon = z.enum(['1h', '24h', '7d']);
const channel = z.enum(EVENT_CHANNELS);
const channelOrAll = z.union([channel, z.literal('all')]);

export const PAGE_PARAM_SCHEMAS = {
  channel: channelOrAll,
  horizon,
  tab: z.enum(['forecast', 'history', 'quality', 'impact', 'geo', 'geographic', 'calendar', 'list', 'approvals']),
  status: z.enum(['pending', 'pending_approval', 'approved', 'rejected', 'org_private', 'all']),
  event: z.string().max(80).regex(/^[\w-]+$/),
  focus: z.string().max(40).regex(/^[\d:TZ.+-]+$/),
} as const;
export type PageParam = keyof typeof PAGE_PARAM_SCHEMAS;

const PageParamsSchema = z
  .object({
    channel: z.string().max(20),
    channels: z.string().max(80),
    banks: z.string().max(80),
    horizon: z.string().max(8),
    tab: z.string().max(20),
    status: z.string().max(24),
    severity: z.string().max(10),
    category: z.string().max(40),
    alert: z.string().max(80),
    event: z.string().max(80),
    focus: z.string().max(40),
    from: z.string().max(40),
    to: z.string().max(40),
    startDate: z.string().max(10),
    endDate: z.string().max(10),
  })
  .partial();

export const ForecastSnapshotSchema = z.object({
  horizon,
  channel: channelOrAll,
  bankId,
  totalForecast: z.number(),
  deltaPct: z.number(),
  peakAt: text(40),
  peakVolume: z.number(),
  lowerBound: z.number().optional(),
  upperBound: z.number().optional(),
  threshold: z.number().optional(),
  peakCount: z.number().optional(),
  nextPeakAt: text(40).optional(),
  nextPeakChannel: channel.optional(),
  avgUncertaintyPct: z.number().optional(),
  /** Channel mix for this horizon. */
  channels: z
    .array(z.object({ channel, volume: z.number(), sharePct: z.number(), deltaPct: z.number(), hasPeak: z.boolean().optional() }))
    .max(5)
    .optional(),
});

export const AlertSnapshotSchema = z.object({
  id: text(80),
  severity: z.enum(['high', 'medium', 'low']),
  status: z.enum(['active', 'acknowledged']),
  horizon,
  channel,
  bankId,
  peakAt: text(40),
  forecastVolume: z.number(),
  thresholdValue: z.number(),
  surgePct: z.number().optional(),
  lowerBound: z.number().optional(),
  upperBound: z.number().optional(),
  trigger: z.enum(['volume', 'surge', 'both']).optional(),
  eventId: text(80).optional(),
  eventTitle: text(200).optional(),
  reason: text(400).optional(),
  suggestedAction: text(400).optional(),
});

export const ImpactSnapshotSchema = z.object({
  eventId: text(80),
  eventTitle: text(200),
  bankId,
  liftPct: z.number(),
  liftLowPct: z.number(),
  liftHighPct: z.number(),
  primaryChannel: channel.optional(),
  peakAt: text(40).optional(),
  peakWithEvent: z.number().optional(),
  peakWithoutEvent: z.number().optional(),
  drivers: z.array(z.object({ label: text(80), sharePct: z.number() })).max(6).optional(),
});

export const CalendarEventSnapshotSchema = z.object({
  id: text(80),
  title: text(200),
  category: text(40),
  startAt: text(40),
  endAt: text(40),
  channels: z.array(channel).max(5),
  status: z.enum(EVENT_STATUSES),
  visibility: z.enum(['global', 'org_private']),
  bankId,
  expectedImpact: z.enum(['low', 'medium', 'high']).optional(),
  confidence: z.enum(['confirmed', 'estimated', 'proposed']).optional(),
  createdBy: text(120).optional(),
});

export const ModelSnapshotSchema = z.object({
  modelName: text(80),
  baselineName: text(80),
  mape: z.number(),
  baselineMape: z.number(),
  peaksCaught: z.number().optional(),
  peaksTotal: z.number().optional(),
  peakDetectionRate: z.number().optional(),
  falseAlarmRate: z.number().optional(),
  lastEvaluatedAt: text(40).optional(),
});

export const AssistantContextSchema = z.object({
  page: z
    .object({ id: z.enum(AGENT_PAGES), params: PageParamsSchema.optional() })
    .optional(),
  eventForm: z
    .object({ open: z.boolean(), currentDraft: z.record(z.string(), z.unknown()).optional() })
    .optional(),
  snapshot: z
    .object({
      /** Demo replay clock (ISO) and step label. */
      asOf: text(40).optional(),
      step: text(80).optional(),
      forecasts: z.array(ForecastSnapshotSchema).max(12).optional(),
      alerts: z.array(AlertSnapshotSchema).max(12).optional(),
      impacts: z.array(ImpactSnapshotSchema).max(6).optional(),
      events: z.array(CalendarEventSnapshotSchema).max(20).optional(),
      model: ModelSnapshotSchema.optional(),
    })
    .optional(),
});
export type AssistantContext = z.output<typeof AssistantContextSchema>;
export type AssistantSnapshot = NonNullable<AssistantContext['snapshot']>;
