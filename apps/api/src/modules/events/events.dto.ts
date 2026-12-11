import type {
  EventConfidence,
  EventHistoryRecord,
  EventImpact,
  EventRecord,
  EventStatus,
  EventVisibility,
} from '../../db/schema';

/** EventDto from API_CONTRACT §3. */
export interface EventDto {
  id: string;
  title: string;
  category: string;
  startAt: string;
  endAt: string;
  channels: string[];
  expectedImpact: EventImpact;
  confidence: EventConfidence;
  visibility: EventVisibility;
  status: EventStatus;
  bankId: string | null;
  description: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface EventHistoryDto {
  id: string;
  eventId: string;
  action: string;
  actorEmail: string;
  actorRole: string;
  previousStatus: EventStatus | null;
  newStatus: EventStatus;
  comment: string | null;
  createdAt: string;
}

export function toEventDto(record: EventRecord): EventDto {
  return {
    id: record.id,
    title: record.title,
    category: record.category,
    startAt: record.startAt.toISOString(),
    endAt: record.endAt.toISOString(),
    channels: record.channels,
    expectedImpact: record.expectedImpact,
    confidence: record.confidence,
    visibility: record.visibility,
    status: record.status,
    bankId: record.bankId ?? null,
    description: record.description,
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function toEventHistoryDto(record: EventHistoryRecord): EventHistoryDto {
  return {
    id: record.id,
    eventId: record.eventId,
    action: record.action,
    actorEmail: record.actorEmail,
    actorRole: record.actorRole,
    previousStatus: record.previousStatus ?? null,
    newStatus: record.newStatus,
    comment: record.comment ?? null,
    createdAt: record.createdAt.toISOString(),
  };
}
