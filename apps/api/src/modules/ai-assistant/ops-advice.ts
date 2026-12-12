import type { CapacityOutlook } from '../forecasts/capacity.service';
import { readDailyBriefRequest } from './daily-brief';
import { screenLabels } from './forecast-summary';

/** AI wording on top of the simulated options: the numbers always come from the simulator. */
export const OPS_ADVICE_FIELDS = ['headline', 'reasoning', 'firstCheck'] as const;

/** `{ locale, demoStep? }`, scoped like the daily brief (own bank, or the operator's selection). */
export const readOpsAdviceRequest = readDailyBriefRequest;

const pct = (value: number) => `${Math.round(value * 100)} %`;

export function opsAdvicePromptFacts(outlook: CapacityOutlook, locale: 'en' | 'fr') {
  const { at } = screenLabels(locale);
  return {
    locale,
    riskThreshold: pct(outlook.theta),
    horizon: outlook.horizon,
    banks: outlook.banks.map((bank) => ({
      bank: bank.bankName,
      riskLevel: bank.riskLevel,
      highestExpectedLoad: pct(bank.maxLoad),
      at: bank.peakHour ? at(new Date(bank.peakHour)) : null,
      hoursAtRisk: bank.highHours + bank.mediumHours,
      maintenanceWindows: bank.maintenance.map((w) => ({ title: w.title, from: at(new Date(w.start)), to: at(new Date(w.end)) })),
    })),
    simulatedOptions: outlook.suggestions.map((s) => ({
      option: s.kind,
      bank: s.bankName,
      ...(s.kind === 'move_maintenance'
        ? { maintenance: s.params.title, movedFrom: at(new Date(String(s.params.from))), movedTo: at(new Date(String(s.params.to))) }
        : s.kind === 'defer_bill_payments'
          ? { billPaymentsDeferred: `${s.params.deferPct} %` }
          : { extraCapacity: `${s.params.capacityPct} %` }),
      loadBefore: pct(s.before.maxLoad),
      loadAfter: pct(s.after.maxLoad),
      riskBefore: s.before.riskLevel,
      riskAfter: s.after.riskLevel,
      hoursAtRiskBefore: s.before.highHours + s.before.mediumHours,
      hoursAtRiskAfter: s.after.highHours + s.after.mediumHours,
      solvesItAlone: s.effective,
    })),
  };
}

export const OPS_ADVICE_SYSTEM_PROMPT = [
  'You advise a payment-network operator (synthetic, aggregated data). Expected load = forecast volume / the bank\'s declared capacity; latency and error effects are simulated, not measured.',
  'Return only a JSON object with three strings in the requested locale: headline, reasoning, firstCheck.',
  'headline: one sentence of at most 20 words naming the bank, the hour and the recommended option. With no bank at risk, say no expected load above the threshold in the horizon.',
  'reasoning: at most 3 short sentences: why the hour is at risk (load and any maintenance window), why the recommended option works (before and after numbers), and why options with solvesItAlone false are not enough on their own.',
  'firstCheck: one sentence, the first human verification before acting (for example confirming the maintenance can move with the bank\'s team).',
  'Recommend only options from simulatedOptions, preferring solvesItAlone true. Copy numbers, banks, titles and times exactly. Say "expected" and "simulated"; never say the system will saturate or fail. Never claim anything was applied: the operator decides.',
].join(' ');
