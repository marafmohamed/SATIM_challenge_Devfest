import { BadGatewayException, BadRequestException, NotFoundException } from '@nestjs/common';
import type { TenantScope } from '../auth/auth.types';

const PAYDAY_CARDS = {
  channel: 'Card payments',
  factor: 'Monthly salary payout window',
  verification: 'Check card authorization queue depth and decline rates around the projected payday peak.',
};

const UTILITY_INTERNET = {
  channel: 'Internet payments',
  factor: 'Utility billing cycle',
  verification: 'Check gateway latency and biller callback success during the projected billing peak.',
};

const DEMO_ALERTS = {
  'alert-aadl-internet': {
    bankId: 'bank_a',
    channel: 'Internet payments',
    factor: 'Approved AADL housing installment campaign',
    verification: 'Confirm that the payment gateway and 3DS/OTP authentication are ready for the campaign window.',
  },
  'alert-payday-mobile': {
    bankId: null,
    channel: 'Mobile payments',
    factor: 'Monthly salary payout window',
    verification: 'Check the mobile payment gateway queue depth ahead of the payout window.',
  },
  'alert-payday-cards-bank_a': { ...PAYDAY_CARDS, bankId: 'bank_a' },
  'alert-payday-cards-bank_b': { ...PAYDAY_CARDS, bankId: 'bank_b' },
  'alert-utility-internet-bank_a': { ...UTILITY_INTERNET, bankId: 'bank_a' },
  'alert-utility-internet-bank_b': { ...UTILITY_INTERNET, bankId: 'bank_b' },
} as const;

const FACTS = [
  'forecastVolume', 'thresholdValue', 'absoluteThresholdValue',
  'surgePct', 'surgeThresholdPct', 'lowerBound', 'upperBound',
] as const;

export const EXPLANATION_FIELDS = ['detection', 'trigger', 'uncertainty', 'firstCheck'] as const;
export const HISTORY_FIELDS = ['assessment', 'drivers', 'nextCheck'] as const;
const DEMO_PHASES = ['day_m7', 'day_m6', 'day_m5', 'day_m1', 'event_day'];

function getScopedAlert(alertId: unknown, bankId: unknown, scope: TenantScope) {
  if (typeof alertId !== 'string' || !Object.hasOwn(DEMO_ALERTS, alertId)) {
    throw new NotFoundException('Alert unavailable.');
  }
  const alert = DEMO_ALERTS[alertId as keyof typeof DEMO_ALERTS];
  if (!scope.isOperator && (!scope.bankId || bankId !== scope.bankId ||
    (alert.bankId !== null && alert.bankId !== scope.bankId))) {
    throw new NotFoundException('Alert unavailable.');
  }
  if (scope.isOperator && bankId !== alert.bankId) throw new NotFoundException('Alert unavailable.');
  return { alert, alertId };
}

export function readDemoAlert(input: unknown, scope: TenantScope) {
  if (typeof input !== 'object' || input === null) {
    throw new BadRequestException('An alert snapshot is required.');
  }
  const snapshot = input as Record<string, unknown>;
  const { alert, alertId } = getScopedAlert(snapshot.alertId, snapshot.bankId, scope);
  const { horizon, trigger, locale } = snapshot;
  if ((horizon !== '1h' && horizon !== '24h' && horizon !== '7d') ||
    (trigger !== 'volume' && trigger !== 'surge' && trigger !== 'both') ||
    (locale !== 'fr' && locale !== 'en')) {
    throw new BadRequestException('Invalid alert context.');
  }

  const numbers = {} as Record<(typeof FACTS)[number], number>;
  for (const field of FACTS) {
    const value = snapshot[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1_000_000_000 ||
      (field !== 'surgePct' && value < 0)) {
      throw new BadRequestException('Invalid alert measurements.');
    }
    numbers[field] = value;
  }
  if (numbers.lowerBound > numbers.forecastVolume || numbers.forecastVolume > numbers.upperBound) {
    throw new BadRequestException('Invalid prediction range.');
  }

  return {
    alertId, locale, horizon, trigger, ...numbers,
    intervalCoveragePct: 80,
    channel: alert.channel,
    estimatedFactor: alert.factor,
    verificationContext: alert.verification,
  };
}

export function readDemoHistory(input: unknown, scope: TenantScope) {
  if (typeof input !== 'object' || input === null) {
    throw new BadRequestException('An alert history is required.');
  }
  const { locale, through, period, alerts } = input as Record<string, unknown>;
  if ((locale !== 'en' && locale !== 'fr') || typeof through !== 'string' ||
    !DEMO_PHASES.includes(through) || !Array.isArray(alerts) || alerts.length < 1 ||
    (period !== undefined && period !== '24h' && period !== '7d' && period !== '30d') ||
    alerts.length > Object.keys(DEMO_ALERTS).length) {
    throw new BadRequestException('Invalid alert history.');
  }
  const seen = new Set<string>();
  const entries = alerts.map((row: unknown) => {
    if (typeof row !== 'object' || row === null) throw new BadRequestException('Invalid history entry.');
    const record = row as Record<string, unknown>;
    const { alert, alertId } = getScopedAlert(record.alertId, record.bankId, scope);
    const { severity, trigger, firstSeen } = record;
    if (seen.has(alertId) || (severity !== 'high' && severity !== 'medium' && severity !== 'low') ||
      (trigger !== 'volume' && trigger !== 'surge' && trigger !== 'both') ||
      typeof firstSeen !== 'string' || !DEMO_PHASES.includes(firstSeen) ||
      DEMO_PHASES.indexOf(firstSeen) > DEMO_PHASES.indexOf(through)) {
      throw new BadRequestException('Invalid history entry.');
    }
    seen.add(alertId);
    return { severity, trigger, firstSeen, channel: alert.channel, estimatedFactor: alert.factor, verificationContext: alert.verification } as const;
  });
  const counts = { high: 0, medium: 0, low: 0 };
  for (const entry of entries) counts[entry.severity]++;
  return { locale, through, period, total: entries.length, counts, entries };
}

export function readAlertResponse<T extends string>(content: string, fields: readonly T[]) {
  try {
    const parsed: unknown = JSON.parse(content.trim().replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i, '$1'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error();
    }
    const response = parsed as Record<string, unknown>;
    const explanation = {} as Record<T, string>;
    for (const field of fields) {
      const value = response[field];
      if (typeof value !== 'string' || !value.trim() || value.length > 600) {
        throw new Error();
      }
      explanation[field] = value.trim();
    }
    return explanation;
  } catch {
    throw new BadGatewayException('The model did not return an alert explanation.');
  }
}
