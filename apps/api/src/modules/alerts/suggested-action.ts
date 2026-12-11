import type { PeakDriver } from '../../db/schema';
import { topReasons } from '../forecasts/engine/peak-drivers';

/**
 * Suggested verification action for an expected volume peak:
 * channel + event type (or the model's top reason when no event is linked).
 * `key` names the web message (`alertsData.<key>`, EN/FR); `text` is the
 * English wording stored on the alert and read by the assistant.
 */

type Family = 'payday' | 'deadline' | 'match' | 'holiday' | 'school';

const CHANNEL_ACTIONS: Record<string, { key: string; text: string }> = {
  internet: {
    key: 'internetAction',
    text: 'Freeze gateway deployments and verify 3DS/OTP capacity with acquiring bank.',
  },
  atm: {
    key: 'atmAction',
    text: 'Confirm ATM cash replenishment and switch routing readiness for peak window.',
  },
  mobile: {
    key: 'mobileAction',
    text: 'Verify mobile switch throughput and push/OTP latency ahead of peak hour.',
  },
  pos: {
    key: 'posAction',
    text: 'Monitor acquiring authorization latency and merchant batching during peak window.',
  },
  cards: {
    key: 'cardsAction',
    text: 'Monitor acquiring authorization latency and merchant batching during peak window.',
  },
};

/** Only the pairs where the event type changes what to check; others keep the channel action. */
const FAMILY_ACTIONS: Partial<Record<`${Family}:${string}`, { key: string; text: string }>> = {
  'payday:atm': {
    key: 'paydayAtmAction',
    text: 'Load ATM cash ahead of the payday morning withdrawal rush and confirm switch routing readiness.',
  },
  'payday:mobile': {
    key: 'paydayMobileAction',
    text: 'Check mobile gateway queue depth ahead of morning payout opening.',
  },
  'payday:cards': {
    key: 'paydayCardsAction',
    text: 'Check card authorization queue depth and decline rates around the projected payday peak.',
  },
  'deadline:internet': {
    key: 'deadlineInternetAction',
    text: 'Verify 3DS/OTP capacity and gateway headroom before the deadline rush, and freeze gateway deployments.',
  },
  'deadline:mobile': {
    key: 'deadlineMobileAction',
    text: 'Check mobile payment throughput and OTP delivery ahead of the deadline rush.',
  },
  'match:mobile': {
    key: 'matchMobileAction',
    text: 'Watch mobile switch throughput and push/OTP latency in the hours right after the match ends.',
  },
  'match:internet': {
    key: 'matchInternetAction',
    text: 'Verify ticketing gateway capacity and 3DS/OTP throughput when ticket sales open.',
  },
  'holiday:atm': {
    key: 'holidayAtmAction',
    text: 'Confirm ATM cash replenishment before the holiday and cover branch closures.',
  },
  'holiday:pos': {
    key: 'holidayPosAction',
    text: 'Monitor POS authorization latency and merchant batching during holiday evening shopping.',
  },
  'school:pos': {
    key: 'schoolPosAction',
    text: 'Monitor POS authorization latency at school-supply merchants during the back-to-school rush.',
  },
  'school:internet': {
    key: 'schoolInternetAction',
    text: 'Check e-payment gateway capacity for school fee and enrolment payments.',
  },
};

const CATEGORY_FAMILY: Record<string, Family> = {
  payday: 'payday',
  housing_deadline: 'deadline',
  ticket_drop: 'deadline',
  football_match: 'match',
  ramadan: 'holiday',
  eid: 'holiday',
  national_holiday: 'holiday',
  school_start: 'school',
};

function familyOf(category: string | null | undefined, drivers: PeakDriver[] | null | undefined): Family | null {
  if (category && CATEGORY_FAMILY[category]) return CATEGORY_FAMILY[category];
  if (category) return null;
  // No linked event: let the model's strongest reason point to the event type.
  const [top] = topReasons([drivers], 1);
  if (top === 'payday') return 'payday';
  if (top === 'after_event') return 'match';
  return null;
}

export function pickSuggestedAction(input: {
  channel: string;
  category?: string | null;
  drivers?: PeakDriver[] | null;
}): { key: string; text: string; fromEventType: boolean } {
  const family = familyOf(input.category, input.drivers);
  const specific = family ? FAMILY_ACTIONS[`${family}:${input.channel}`] : undefined;
  if (specific) return { ...specific, fromEventType: true };
  return { ...(CHANNEL_ACTIONS[input.channel] ?? CHANNEL_ACTIONS.pos), fromEventType: false };
}
