import { BadRequestException } from '@nestjs/common';
import { choice, HOUR_MS, isoDate } from '../read-context';

export const eventStatuses = ['pending_approval', 'approved', 'rejected', 'org_private', 'withdrawn'] as const;
const categories = [
  'payday', 'ramadan', 'eid', 'school_start', 'football_match', 'housing_deadline',
  'ticket_drop', 'national_holiday', 'bank_campaign', 'other',
] as const;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('Provide a JSON object.');
  }
  return value as Record<string, unknown>;
}

export function optionalText(value: unknown, field: string, max: number) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length > max) {
    throw new BadRequestException(`Invalid ${field}.`);
  }
  return value.trim();
}

export function declarationInput(value: unknown) {
  const body = object(value);
  const title = optionalText(body.title, 'title', 200);
  if (!title) throw new BadRequestException('Title is required.');
  const startAt = isoDate(body.startAt, 'startAt');
  const endAt = isoDate(body.endAt, 'endAt');
  if (endAt <= startAt) throw new BadRequestException('endAt must be after startAt.');
  const channels = body.channels;
  if (!Array.isArray(channels) || !channels.length || channels.length > 32 ||
      channels.some((channel) => typeof channel !== 'string' || !/^[a-z0-9_]{1,32}$/.test(channel))) {
    throw new BadRequestException('Provide at least one valid payment channel.');
  }
  return {
    title, startAt, endAt,
    channels: [...new Set<string>(channels)].sort(),
    description: optionalText(body.description, 'description', 5_000) ?? '',
    category: choice(body.category, categories, 'category'),
    expectedImpact: choice(body.expectedImpact, ['low', 'medium', 'high'] as const, 'expectedImpact'),
    confidence: choice(body.confidence, ['confirmed', 'estimated', 'proposed'] as const, 'confidence'),
    visibility: choice(body.visibility, ['global', 'org_private'] as const, 'visibility'),
  };
}

export function validateDeclarationStart(startAt: Date, now: Date) {
  const algiersDay = (instant: Date) => Math.floor((+instant + HOUR_MS) / (24 * HOUR_MS));
  if (algiersDay(startAt) < algiersDay(now)) {
    throw new BadRequestException('Event start date cannot be before today in Algiers.');
  }
}

export function decisionInput(value: unknown) {
  const body = object(value);
  const status = choice(body.status, ['approved', 'rejected'] as const, 'status');
  const comment = optionalText(body.comment, 'comment', 2_000) || null;
  if (status === 'rejected' && !comment) throw new BadRequestException('Rejection requires a reason.');
  const expectedVersion = body.expectedVersion;
  if (expectedVersion !== undefined && (typeof expectedVersion !== 'number'
      || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
    throw new BadRequestException('Provide a positive expectedVersion.');
  }
  return { status, comment, expectedVersion };
}
