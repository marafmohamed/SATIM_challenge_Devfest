import { BadGatewayException, BadRequestException, NotFoundException } from '@nestjs/common';
import { algiersDate, algiersTime, algiersWeekday } from '../../common/algiers-time';
import { PEAK_MODEL_CUTOFF, type AlertReadService } from '../alerts/alert-read.service';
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

// ---------------------------------------------------------------------------
// Live alerts (database). Facts are read on the server; the client only names
// the alert or the period, so the model never sees client-supplied numbers.
// ---------------------------------------------------------------------------

/** The peak model's fixed alert cutoff (see docs/BACKEND_DASHBOARD_HANDOFF.md). */
export const PEAK_ALERT_CUTOFF = PEAK_MODEL_CUTOFF;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HISTORY_PERIODS = ['24h', '7d', '30d'] as const;
const CHANNELS = ['internet', 'mobile', 'cards', 'pos', 'atm'] as const;

export type LiveAlert = Awaited<ReturnType<AlertReadService['listPeaks']>>[number];

export function isLiveAlertId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function algiersLabel(date: Date) {
  return `${algiersWeekday(date)} ${algiersDate(date)} ${algiersTime(date)} (Algiers)`;
}

export function readLocale(value: unknown): 'en' | 'fr' {
  if (value !== 'en' && value !== 'fr') throw new BadRequestException('Invalid locale.');
  return value;
}

export function readDemoStep(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 32) throw new BadRequestException('Invalid demoStep.');
  return value;
}

/** `{ alertId, locale, demoStep? }` for one database alert. */
export function readLiveAlertRequest(input: unknown) {
  if (typeof input !== 'object' || input === null) throw new BadRequestException('An alert is required.');
  const body = input as Record<string, unknown>;
  if (!isLiveAlertId(body.alertId)) throw new NotFoundException('Alert unavailable.');
  return { alertId: body.alertId, locale: readLocale(body.locale), demoStep: readDemoStep(body.demoStep) };
}

/** The live history request: no alert list, only the period and the filters shown on screen. */
export function isLiveHistoryRequest(input: unknown) {
  return typeof input === 'object' && input !== null && !Array.isArray((input as Record<string, unknown>).alerts);
}

export function readLiveHistoryRequest(input: unknown, scope: TenantScope) {
  const body = (input ?? {}) as Record<string, unknown>;
  const period = body.period ?? '7d';
  if (!HISTORY_PERIODS.includes(period as (typeof HISTORY_PERIODS)[number])) {
    throw new BadRequestException('Invalid period.');
  }
  const list = (value: unknown, allowed?: readonly string[]) => {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > 10 || value.some((item) => typeof item !== 'string' || item.length > 64 ||
      (allowed && !allowed.includes(item)))) {
      throw new BadRequestException('Invalid filter.');
    }
    return value.length ? (value as string[]) : undefined;
  };
  const channels = list(body.channels, CHANNELS);
  const bankIds = list(body.bankIds);
  // A bank only ever analyzes its own alerts; the read service pins it too.
  if (!scope.isOperator && bankIds?.some((id) => id !== scope.bankId)) {
    throw new NotFoundException('Alert history unavailable.');
  }
  return {
    locale: readLocale(body.locale),
    period: period as (typeof HISTORY_PERIODS)[number],
    demoStep: readDemoStep(body.demoStep),
    channels,
    bankIds,
  };
}

function surgePct(forecast: number, usual: number | null) {
  return usual && usual > 0 ? Math.round(((forecast - usual) / usual) * 100) : null;
}

function topDrivers(alert: LiveAlert) {
  return (alert.peakDrivers ?? [])
    .slice()
    .sort((a, b) => b.points - a.points)
    .slice(0, 3)
    .map((driver) => ({ factor: driver.name, weightPct: Math.round(driver.points) }));
}

/** Facts for one alert, all from the stored alert and its forecast hour. */
export function readLiveAlertFacts(alert: LiveAlert, locale: 'en' | 'fr', asOf: Date) {
  const leadHours = Math.max(0, Math.round((alert.peakAt.getTime() - asOf.getTime()) / 3_600_000));
  return {
    locale,
    status: alert.status,
    horizon: alert.horizon,
    leadTimeHours: leadHours,
    channel: alert.channel,
    bankId: alert.bankId,
    peakHour: algiersLabel(alert.peakAt),
    forecastVolume: alert.forecastVolume,
    usualVolume: alert.usualVolume,
    surgePctVsUsual: surgePct(alert.forecastVolume, alert.usualVolume),
    predictionRange: { lowerBound: alert.lowerBound, upperBound: alert.upperBound, coveragePct: Math.round((Number(alert.intervalLevel) || 0.8) * 100) },
    trigger: alert.trigger,
    plottedThreshold: alert.thresholdValue,
    absoluteThresholdValue: alert.absoluteThreshold,
    surgeThresholdPct: alert.surgeThresholdPct,
    peakModel: {
      score: alert.peakScore === null ? null : Math.round(alert.peakScore * 100) / 100,
      alertCutoff: PEAK_ALERT_CUTOFF,
      mainDrivers: topDrivers(alert),
    },
    linkedEvent: alert.eventTitle ?? null,
    reason: alert.reason,
    verificationContext: alert.suggestedAction,
  };
}

/** Facts for the alerts listed in the history panel: counts, busiest day, top events, strongest alerts. */
export function readLiveHistoryFacts(
  alerts: LiveAlert[],
  request: { locale: 'en' | 'fr'; period: string },
  asOf: Date,
) {
  const count = <K extends string>(keys: K[]) =>
    keys.reduce<Record<string, number>>((acc, key) => ({ ...acc, [key]: (acc[key] ?? 0) + 1 }), {});
  const byDay = count(alerts.map((alert) => algiersDate(alert.peakAt)));
  const busiestDay = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
  const events = Object.entries(count(alerts.map((alert) => alert.eventTitle ?? 'No linked event')))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([title, alertCount]) => ({ title, alertCount }));
  const strongest = alerts
    .slice()
    .sort((a, b) => (b.peakScore ?? 0) - (a.peakScore ?? 0) || b.forecastVolume - a.forecastVolume)
    .slice(0, 5)
    .map((alert) => ({
      channel: alert.channel,
      bankId: alert.bankId,
      peakHour: algiersLabel(alert.peakAt),
      severity: alert.severity,
      peakScore: alert.peakScore === null ? null : Math.round(alert.peakScore * 100) / 100,
      forecastVolume: alert.forecastVolume,
      usualVolume: alert.usualVolume,
      linkedEvent: alert.eventTitle ?? null,
      verificationContext: alert.suggestedAction,
    }));
  return {
    locale: request.locale,
    period: request.period,
    through: algiersLabel(asOf),
    total: alerts.length,
    byPriority: count(alerts.map((alert) => alert.severity)),
    byChannel: count(alerts.map((alert) => alert.channel)),
    byTrigger: count(alerts.map((alert) => alert.trigger ?? 'peak_model')),
    byStatus: count(alerts.map((alert) => alert.status)),
    busiestDay: busiestDay ? { date: busiestDay[0], alertCount: busiestDay[1] } : null,
    topLinkedEvents: events,
    strongestAlerts: strongest,
    peakModelAlertCutoff: PEAK_ALERT_CUTOFF,
  };
}
