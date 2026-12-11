import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { getAppReferenceTime } from '../db/dataset-mapping';
import type { AuthenticatedRequest } from './auth/auth.types';

export const HOUR_MS = 3_600_000;
export const REPLAY_BANKS = ['bank_a', 'bank_b'];
export const REPLAY_CHANNELS = ['internet', 'mobile', 'pos', 'atm', 'cards'];

export const DEMO_PHASES = {
  day_m7: '2026-12-10T10:00:00Z',
  day_m6: '2026-12-11T10:00:00Z',
  day_m5: '2026-12-12T10:00:00Z',
  day_m1: '2026-12-16T14:00:00Z',
  event_day: '2026-12-17T17:00:00Z',
} as const;

export type DemoStep = keyof typeof DEMO_PHASES;
export type ReadContext = { asOf: Date; demoStep: DemoStep | null };

export function readContext(value?: unknown): ReadContext {
  if (value === undefined) return { asOf: getAppReferenceTime(), demoStep: null };
  if (typeof value !== 'string' || !Object.hasOwn(DEMO_PHASES, value)) {
    throw new BadRequestException('Invalid demoStep.');
  }
  const demoStep = value as DemoStep;
  return { asOf: new Date(DEMO_PHASES[demoStep]), demoStep };
}

export function tenant(request: AuthenticatedRequest) {
  if (!request.tenantScope || !request.user) throw new UnauthorizedException();
  return { scope: request.tenantScope, user: request.user };
}

export function choice<T extends string>(value: unknown, values: readonly T[], field: string): T {
  if (typeof value !== 'string' || !values.some((option) => option === value)) {
    throw new BadRequestException(`Invalid ${field}.`);
  }
  return value as T;
}

export function isoDate(value: unknown, field: string) {
  if (typeof value === 'string') {
    const parts = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
    const date = new Date(value);
    if (parts && Number.isFinite(+date)) {
      const calendarDate = new Date(`${parts[1]}-${parts[2]}-${parts[3]}T00:00:00Z`);
      if (calendarDate.getUTCDate() === Number(parts[3]) && !value.includes('T24:')) return date;
    }
  }
  throw new BadRequestException(`Provide an ISO timestamp with offset for ${field}.`);
}

export function uuid(value: unknown, field: string) {
  if (typeof value !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) {
    throw new BadRequestException(`Invalid ${field}.`);
  }
  return value.toLowerCase();
}
