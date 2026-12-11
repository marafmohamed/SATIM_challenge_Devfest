import { parseISO } from "date-fns";
import { API_BASE_URL, requestDemoToken } from "@/lib/demo-accounts";
import { PAYMENT_TIME_OFFSET, paymentDate, paymentTime } from "@/lib/payment-time";
import type {
  ChannelId,
  EventCategory,
  EventConfidence,
  EventImpact,
  EventStatus,
  EventVisibility,
} from "@/lib/data/types";

export const EVENT_CATEGORIES = [
  "housing_deadline", "payday", "ramadan", "eid", "school_start",
  "football_match", "ticket_drop", "national_holiday", "other",
] as const satisfies readonly EventCategory[];

export const EVENT_CHANNELS = ["internet", "mobile", "cards", "pos", "atm"] as const satisfies readonly ChannelId[];
export const EVENT_IMPACTS = ["low", "medium", "high"] as const satisfies readonly EventImpact[];
export const EVENT_CONFIDENCES = ["confirmed", "estimated", "proposed"] as const satisfies readonly EventConfidence[];
export const DRAFT_TEXT_LIMIT = 1200;

export interface EventDraftFields {
  title: string;
  category: EventCategory;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  channels: ChannelId[];
  expectedImpact: EventImpact;
  confidence: EventConfidence;
  description: string;
}

export function readDraftFields(value: unknown): Partial<EventDraftFields> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const data = value as Record<string, unknown>;
  const fields: Partial<EventDraftFields> = {};

  if (typeof data.title === "string" && data.title.trim()) fields.title = data.title.trim();
  if (typeof data.description === "string" && data.description.trim()) fields.description = data.description.trim();

  const category = EVENT_CATEGORIES.find((item) => item === data.category);
  const impact = EVENT_IMPACTS.find((item) => item === data.expectedImpact);
  const confidence = EVENT_CONFIDENCES.find((item) => item === data.confidence);
  if (category) fields.category = category;
  if (impact) fields.expectedImpact = impact;
  if (confidence) fields.confidence = confidence;
  const draftChannels = data.channels;
  if (Array.isArray(draftChannels)) {
    const channels = EVENT_CHANNELS.filter((channel) => draftChannels.includes(channel));
    if (channels.length) fields.channels = channels;
  }

  for (const [key, dateField, timeField] of [
    ["startAt", "startDate", "startTime"],
    ["endAt", "endDate", "endTime"],
  ] as const) {
    const raw = data[key];
    if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(raw)) continue;
    const timestamp = parseISO(/(?:Z|[+-]\d{2}:\d{2})$/.test(raw) ? raw : `${raw}${PAYMENT_TIME_OFFSET}`);
    if (Number.isNaN(timestamp.getTime())) continue;
    fields[dateField] = paymentDate(timestamp);
    fields[timeField] = paymentTime(timestamp);
  }

  // Agent drafts use local Algiers values (YYYY-MM-DD, HH:mm) instead of ISO timestamps.
  for (const key of ["startDate", "endDate"] as const) {
    const raw = data[key];
    if (!fields[key] && typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)) fields[key] = raw;
  }
  for (const key of ["startTime", "endTime"] as const) {
    const raw = data[key];
    if (!fields[key] && typeof raw === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) fields[key] = raw;
  }
  if (fields.startDate && !fields.endDate) fields.endDate = fields.startDate;

  return fields;
}

/** Event as returned by the API (API_CONTRACT §3 `EventDto`). */
export interface ServerEventDto {
  id: string;
  title: string;
  category: EventCategory;
  startAt: string;
  endAt: string;
  channels: ChannelId[];
  expectedImpact: EventImpact;
  confidence: EventConfidence;
  visibility: EventVisibility;
  status: EventStatus;
  bankId: "bank_a" | "bank_b" | null;
  description: string;
  createdBy: string;
  createdAt: string;
}

const EVENT_STATUSES = ["pending_approval", "approved", "rejected", "org_private"] as const satisfies readonly EventStatus[];

export function readServerEvent(value: unknown): ServerEventDto | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const category = EVENT_CATEGORIES.find((item) => item === data.category) ?? "other";
  const impact = EVENT_IMPACTS.find((item) => item === data.expectedImpact);
  const confidence = EVENT_CONFIDENCES.find((item) => item === data.confidence);
  const status = EVENT_STATUSES.find((item) => item === data.status);
  const visibility = data.visibility === "org_private" ? "org_private" : "global";
  const bankId = data.bankId === "bank_a" || data.bankId === "bank_b" ? data.bankId : null;
  const channels = Array.isArray(data.channels)
    ? EVENT_CHANNELS.filter((channel) => (data.channels as unknown[]).includes(channel))
    : [];
  if (
    typeof data.id !== "string" || typeof data.title !== "string" ||
    typeof data.startAt !== "string" || typeof data.endAt !== "string" ||
    !impact || !confidence || !status || !channels.length
  ) return null;

  return {
    id: data.id,
    title: data.title,
    category,
    startAt: data.startAt,
    endAt: data.endAt,
    channels,
    expectedImpact: impact,
    confidence,
    visibility,
    status,
    bankId,
    description: typeof data.description === "string" ? data.description : "",
    createdBy: typeof data.createdBy === "string" ? data.createdBy : "",
    createdAt: typeof data.createdAt === "string" ? data.createdAt : new Date().toISOString(),
  };
}

/** The events API cannot be reached (down, not deployed): callers may fall back to the local save. */
export class EventsApiUnavailableError extends Error {
  constructor() {
    super("The events API is unavailable");
    this.name = "EventsApiUnavailableError";
  }
}

/** Saves a reviewed declaration in Postgres (`POST /api/events`, API_CONTRACT §3). */
export async function createServerEvent({ input, email, token }: {
  input: {
    title: string;
    description: string;
    category: EventCategory;
    channels: ChannelId[];
    expectedImpact: EventImpact;
    confidence: EventConfidence;
    startAt: string;
    endAt: string;
    visibility: EventVisibility;
  };
  email: string;
  token: string | null;
}): Promise<ServerEventDto> {
  let response: Response;
  try {
    const accessToken = token ?? await requestDemoToken(email);
    response = await fetch(`${API_BASE_URL}/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new EventsApiUnavailableError();
  }
  if (response.status === 404 || response.status >= 500) throw new EventsApiUnavailableError();
  if (!response.ok) throw new Error(`Event creation failed with status ${response.status}`);
  const event = readServerEvent(await response.json());
  if (!event) throw new Error("The API returned an invalid event");
  return event;
}

/** Best-effort sync of an operator decision on a server-backed event. */
export async function updateServerEventStatus({ id, status, comment, email, token }: {
  id: string;
  status: "approved" | "rejected";
  comment?: string;
  email: string;
  token: string | null;
}) {
  const accessToken = token ?? await requestDemoToken(email);
  const response = await fetch(`${API_BASE_URL}/events/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ status, comment }),
  });
  if (!response.ok) throw new Error(`Event status sync failed with status ${response.status}`);
}

export async function requestEventDraft({ email, token, text, locale, signal }: {
  email: string;
  token: string | null;
  text: string;
  locale: string;
  signal: AbortSignal;
}) {
  const accessToken = token ?? await requestDemoToken(email, signal);
  const response = await fetch(`${API_BASE_URL}/ai/draft-event`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ text, locale }),
    signal,
  });

  if (!response.ok) throw new Error("Event draft is unavailable");
  const result = await response.json() as { draft?: unknown; note?: unknown };
  return {
    fields: readDraftFields(result.draft),
    note: typeof result.note === "string" ? result.note : undefined,
  };
}
