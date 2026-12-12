import { BadRequestException, NotFoundException } from '@nestjs/common';
import { APP_BANKS, APP_CHANNELS, type AppBankId } from '../../db/dataset-mapping';
import type { PeakDriver } from '../../db/schema';
import type { TenantScope } from '../auth/auth.types';
import { PEAK_REASON_LABELS, topReasons } from '../forecasts/engine/peak-drivers';
import { PEAK_ALERT_CUTOFF, readDemoStep, readLocale } from './alert-explanation';

/** The channel names the web shows (messages common.channels), so the text matches the screen. */
const CHANNEL_LABELS: Record<'en' | 'fr', Record<string, string>> = {
  en: { cards: 'Cards', mobile: 'Mobile', internet: 'Internet', pos: 'POS', atm: 'ATM' },
  fr: { cards: 'Cartes', mobile: 'Mobile', internet: 'Internet', pos: 'TPE', atm: 'GAB' },
};

const HOUR_MS = 3_600_000;
const HORIZONS = ['1h', '24h', '7d', 'custom'] as const;
const MAX_WINDOW_HOURS = 168;

export const FORECAST_SUMMARY_FIELDS = ['summary'] as const;

/**
 * `{ locale, horizon, from?, to?, channels?, bankIds?, demoStep? }`: only the
 * scope and window shown on the Forecasts page; the server reads every number.
 */
export function readForecastSummaryRequest(input: unknown, scope: TenantScope) {
  if (typeof input !== 'object' || input === null) throw new BadRequestException('A forecast scope is required.');
  const body = input as Record<string, unknown>;
  const horizon = body.horizon ?? '7d';
  if (!HORIZONS.includes(horizon as (typeof HORIZONS)[number])) throw new BadRequestException('Invalid horizon.');
  const list = <T extends string>(value: unknown, allowed: readonly T[]) => {
    if (value === undefined || value === null) return undefined;
    if (!Array.isArray(value) || value.length > 10 || value.some((item) => !allowed.includes(item as T))) {
      throw new BadRequestException('Invalid filter.');
    }
    return value.length ? [...new Set(value as T[])] : undefined;
  };
  const date = (value: unknown) => {
    if (value === undefined || value === null || value === '') return undefined;
    const parsed = typeof value === 'string' ? new Date(value) : new Date(NaN);
    if (!Number.isFinite(parsed.getTime())) throw new BadRequestException('Invalid window.');
    return parsed;
  };
  const channels = list(body.channels, APP_CHANNELS);
  const requestedBanks = list(body.bankIds, APP_BANKS);
  // A bank only ever sees its own forecast.
  if (!scope.isOperator && requestedBanks?.some((id) => id !== scope.bankId)) {
    throw new NotFoundException('Forecast unavailable.');
  }
  const bankIds: AppBankId[] = scope.isOperator
    ? requestedBanks ?? (scope.effectiveBankId ? [scope.effectiveBankId as AppBankId] : [...APP_BANKS])
    : scope.bankId ? [scope.bankId as AppBankId] : [];
  if (!bankIds.length) throw new NotFoundException('Forecast unavailable.');
  const from = date(body.from);
  const to = date(body.to);
  if (from && to && (to <= from || to.getTime() - from.getTime() > MAX_WINDOW_HOURS * HOUR_MS)) {
    throw new BadRequestException('Invalid window.');
  }
  return {
    locale: readLocale(body.locale),
    horizon: horizon as (typeof HORIZONS)[number],
    from,
    to,
    channels,
    bankIds,
    demoStep: readDemoStep(body.demoStep),
  };
}

export type ForecastSummaryRequest = ReturnType<typeof readForecastSummaryRequest>;

export interface SummaryPoint {
  timestamp: Date;
  forecast: number;
  lowerBound: number | null;
  upperBound: number | null;
  usualVolume: number | null;
  isPeak: boolean;
}

export interface ModelPeakRow {
  channel: string;
  hourStart: Date;
  peakScore: number | null;
  peakDrivers: PeakDriver[] | null;
}

export interface ChannelVolumeRow {
  channel: string;
  volume: number;
}

export interface SummaryEvent {
  title: string;
  startAt: Date;
  endAt: Date;
  channels: string[];
  status: string;
  expectedImpact: string;
}

/** Numbers, Algiers dates and channel names written the way the web shows them. */
export function screenLabels(locale: 'en' | 'fr') {
  const intlLocale = locale === 'fr' ? 'fr-FR' : 'en-US';
  const compact = new Intl.NumberFormat(intlLocale, { notation: 'compact', maximumFractionDigits: 1 });
  const when = new Intl.DateTimeFormat(intlLocale, {
    timeZone: 'Africa/Algiers', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
  const day = new Intl.DateTimeFormat(intlLocale, { timeZone: 'Africa/Algiers', weekday: 'long', day: 'numeric', month: 'long' });
  return {
    compact,
    at: (date: Date) => when.format(date),
    day: (date: Date) => day.format(date),
    channelName: (code: string) => CHANNEL_LABELS[locale][code] ?? code,
  };
}

/** Facts for the Forecasts page summary, all read on the server for the window on screen. */
export function readForecastSummaryFacts(input: {
  request: ForecastSummaryRequest;
  bankNames: string[];
  points: SummaryPoint[];
  thresholdValue: number | null;
  modelPeaks: ModelPeakRow[];
  channelVolumes: ChannelVolumeRow[];
  events: SummaryEvent[];
}) {
  const { request, points } = input;
  const { compact, at, channelName } = screenLabels(request.locale);
  const highest = points.reduce<SummaryPoint | null>((best, point) => (!best || point.forecast > best.forecast ? point : best), null);
  const total = points.reduce((sum, point) => sum + point.forecast, 0);
  const usual = points.reduce((sum, point) => sum + (point.usualVolume ?? 0), 0);
  const peakHours = points.filter((point) => point.isPeak);

  const modelPeakHoursByChannel = new Map<string, number>();
  for (const row of input.modelPeaks) {
    modelPeakHoursByChannel.set(row.channel, (modelPeakHoursByChannel.get(row.channel) ?? 0) + 1);
  }
  const channelTotal = input.channelVolumes.reduce((sum, row) => sum + row.volume, 0);
  const busiest = [...input.channelVolumes].sort((a, b) => b.volume - a.volume)[0];
  const isPeakHour = (start: Date, end: Date) =>
    peakHours.some((point) => point.timestamp < end && point.timestamp.getTime() + HOUR_MS > start.getTime());

  const impactRank = (impact: string) => (impact === 'high' ? 2 : impact === 'medium' ? 1 : 0);
  return {
    scope: {
      channels: request.channels?.map(channelName) ?? 'all',
      banks: input.bankNames.length === APP_BANKS.length ? 'all banks' : input.bankNames,
      horizon: request.horizon,
    },
    window: points.length
      ? { from: at(points[0].timestamp), to: at(new Date(points[points.length - 1].timestamp.getTime() + HOUR_MS)), hours: points.length }
      : null,
    totalForecast: compact.format(Math.round(total)),
    vsUsualPct: usual > 0 ? Math.round(((total - usual) / usual) * 100) : null,
    highestHour: highest
      ? {
          at: at(highest.timestamp),
          forecast: compact.format(Math.round(highest.forecast)),
          range80: highest.lowerBound !== null && highest.upperBound !== null
            ? [compact.format(Math.round(highest.lowerBound)), compact.format(Math.round(highest.upperBound))]
            : null,
        }
      : null,
    chartThreshold: input.thresholdValue === null ? null : compact.format(input.thresholdValue),
    expectedPeakHoursOnChart: peakHours.length,
    peakModel: {
      alertCutoff: PEAK_ALERT_CUTOFF,
      flaggedChannels: [...modelPeakHoursByChannel]
        .sort((a, b) => b[1] - a[1])
        .map(([channel, hours]) => ({ channel: channelName(channel), hours })),
      maxScore: input.modelPeaks.reduce((max, row) => Math.max(max, row.peakScore ?? 0), 0) || null,
      mainReasons: topReasons(input.modelPeaks.map((row) => row.peakDrivers), 3).map((key) => PEAK_REASON_LABELS[key]),
    },
    busiestChannelByVolume: busiest && channelTotal > 0
      ? { channel: channelName(busiest.channel), sharePct: Math.round((busiest.volume / channelTotal) * 100) }
      : null,
    events: [...input.events]
      .sort((a, b) => impactRank(b.expectedImpact) - impactRank(a.expectedImpact))
      .slice(0, 3)
      .map((event) => ({
        title: event.title,
        from: at(event.startAt),
        to: at(event.endAt),
        channels: event.channels.map(channelName),
        status: event.status,
        expectedImpact: event.expectedImpact,
        overlapsExpectedPeak: isPeakHour(event.startAt, event.endAt),
      })),
  };
}

export const WINDOW_HOURS: Record<(typeof HORIZONS)[number], number> = { '1h': 1, '24h': 24, '7d': 168, custom: 168 };
