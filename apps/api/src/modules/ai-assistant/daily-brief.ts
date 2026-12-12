import { BadRequestException } from '@nestjs/common';
import { APP_BANKS, type AppBankId } from '../../db/dataset-mapping';
import type { TenantScope } from '../auth/auth.types';
import { readDemoStep, readLocale } from './alert-explanation';
import { screenLabels } from './forecast-summary';

export const DAILY_BRIEF_FIELDS = ['next24h', 'approvals', 'accuracy', 'firstCheck'] as const;

/** `{ locale, demoStep? }`: the brief always covers the caller's own scope. */
export function readDailyBriefRequest(input: unknown, scope: TenantScope) {
  if (typeof input !== 'object' || input === null) throw new BadRequestException('A locale is required.');
  const body = input as Record<string, unknown>;
  const bankIds: AppBankId[] = scope.isOperator
    ? scope.effectiveBankId ? [scope.effectiveBankId as AppBankId] : [...APP_BANKS]
    : scope.bankId ? [scope.bankId as AppBankId] : [];
  return { locale: readLocale(body.locale), demoStep: readDemoStep(body.demoStep), bankIds };
}

export type DailyBriefRequest = ReturnType<typeof readDailyBriefRequest>;

/** Raw numbers the web can also render on its own when the AI is unavailable. */
export interface DailyBriefFacts {
  next24h: {
    peakHours: number;
    alerts: number;
    channels: string[];
    highest: { at: string; volume: number } | null;
  };
  approvals: {
    count: number;
    items: Array<{ id: string; title: string; bankId: string | null; startAt: string }>;
  };
  accuracy: {
    date: string;
    hours: number;
    errorPct: number;
    baselineErrorPct: number;
  } | null;
  firstCheck: {
    alertId: string;
    channel: string;
    bankId: string | null;
    peakAt: string;
    suggestedActionKey: string;
    suggestedAction: string;
    eventTitle: string | null;
  } | null;
}

/** The same facts with labels written as the screen shows them, for the model. */
export function dailyBriefPromptFacts(facts: DailyBriefFacts, request: DailyBriefRequest, bankNames: Map<string, string>) {
  const { compact, at, day, channelName } = screenLabels(request.locale);
  const bank = (id: string | null) => (id ? bankNames.get(id) ?? id : 'network-wide');
  return {
    scope: request.bankIds.length === APP_BANKS.length ? 'all banks' : request.bankIds.map(bank),
    next24h: {
      expectedPeakHours: facts.next24h.peakHours,
      activeAlerts: facts.next24h.alerts,
      alertChannels: facts.next24h.channels.map(channelName),
      highestHour: facts.next24h.highest
        ? { at: at(new Date(facts.next24h.highest.at)), volume: compact.format(facts.next24h.highest.volume) }
        : null,
    },
    pendingApprovals: {
      count: facts.approvals.count,
      first: facts.approvals.items.map((item) => ({ title: item.title, bank: bank(item.bankId), starts: at(new Date(item.startAt)) })),
    },
    yesterdayAccuracy: facts.accuracy
      ? {
          day: day(new Date(`${facts.accuracy.date}T12:00:00+01:00`)),
          comparedHours: facts.accuracy.hours,
          forecastErrorPct: facts.accuracy.errorPct,
          baselineErrorPct: facts.accuracy.baselineErrorPct,
        }
      : null,
    firstCheck: facts.firstCheck
      ? {
          action: facts.firstCheck.suggestedAction,
          channel: channelName(facts.firstCheck.channel),
          bank: bank(facts.firstCheck.bankId),
          peakAt: at(new Date(facts.firstCheck.peakAt)),
          linkedEvent: facts.firstCheck.eventTitle,
        }
      : null,
  };
}
