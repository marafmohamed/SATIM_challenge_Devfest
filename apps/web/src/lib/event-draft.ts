import { parseISO } from "date-fns";
import { API_BASE_URL, requestDemoToken } from "@/lib/demo-accounts";
import { PAYMENT_TIME_OFFSET, paymentDate, paymentTime } from "@/lib/payment-time";
import type { ChannelId, EventCategory, EventConfidence, EventImpact } from "@/lib/data/types";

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

  return fields;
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
