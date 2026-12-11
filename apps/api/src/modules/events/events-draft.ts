import { algiersDate, algiersTime, isLocalDate, toAlgiersIso } from '../../common/algiers-time';
import {
  EventDraftFieldsSchema,
  type EventDraftPartial,
  type EventsCreateArgs,
} from './events.schemas';

/**
 * Event draft rules shared by every agent flow that fills the Declare event
 * form (the `events.declare` skill and the navbar assistant). Nothing here
 * saves anything: the user reviews and submits the form.
 */

/** Same default window as the Declare event form. */
export const DEFAULT_START_TIME = '08:00';
export const DEFAULT_END_TIME = '20:00';

/** Fields required before the agent proposes a complete declaration. */
const REQUIRED_FIELDS = ['title', 'startDate', 'channels'] as const;

const MISSING_LABELS: Record<'en' | 'fr', Record<string, string>> = {
  en: { title: 'an event name', startDate: 'the date', channels: 'the payment channels' },
  fr: { title: "un nom d'événement", startDate: 'la date', channels: 'les canaux de paiement' },
};

export function listLabels(locale: 'en' | 'fr', fields: string[]): string {
  const labels = fields.map((field) => MISSING_LABELS[locale][field] ?? field);
  if (labels.length <= 1) return labels.join('');
  const last = labels.pop();
  return `${labels.join(', ')} ${locale === 'fr' ? 'et' : 'and'} ${last}`;
}

/** "Add the date and the payment channels to prepare the event." */
export function missingReply(locale: 'en' | 'fr', missing: string[]): string {
  return locale === 'fr'
    ? `Il manque ${listLabels(locale, missing)} pour préparer l'événement.`
    : `Add ${listLabels(locale, missing)} to prepare the event.`;
}

/** Builds ISO timestamps from Algiers local values, filling the form's default times. */
export function resolveEventWindow(
  args: Pick<EventsCreateArgs, 'startDate' | 'startTime' | 'endDate' | 'endTime'>,
): { startAt: string; endAt: string } | { error: string; fields: string[] } {
  const startDate = args.startDate;
  const endDate = args.endDate ?? startDate;
  if (!isLocalDate(startDate)) return { error: 'startDate is not a valid calendar date.', fields: ['startDate'] };
  if (!isLocalDate(endDate)) return { error: 'endDate is not a valid calendar date.', fields: ['endDate'] };

  const sameDay = endDate === startDate;
  const startTime =
    args.startTime ?? (sameDay && args.endTime && args.endTime <= DEFAULT_START_TIME ? '00:00' : DEFAULT_START_TIME);
  const endTime = args.endTime ?? (sameDay && startTime >= DEFAULT_END_TIME ? '23:59' : DEFAULT_END_TIME);
  return { startAt: toAlgiersIso(startDate, startTime), endAt: toAlgiersIso(endDate, endTime) };
}

/** Keeps only valid draft fields, one by one, so a single bad value never drops the rest. */
export function sanitizeEventDraft(value: unknown): EventDraftPartial {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const shape = EventDraftFieldsSchema.shape;
  const draft: Record<string, unknown> = {};

  for (const key of Object.keys(shape) as Array<keyof typeof shape>) {
    if (key === 'channels') {
      if (Array.isArray(raw.channels)) {
        const channels = raw.channels.filter((channel) => shape.channels.element.safeParse(channel).success);
        if (channels.length) draft.channels = [...new Set(channels)];
      }
      continue;
    }
    const parsed = shape[key].safeParse(typeof raw[key] === 'string' ? (raw[key] as string).trim() : raw[key]);
    if (!parsed.success) continue;
    if ((key === 'startDate' || key === 'endDate') && !isLocalDate(parsed.data as string)) continue;
    draft[key] = parsed.data;
  }
  return draft as EventDraftPartial;
}

export function missingFields(draft: EventDraftPartial): string[] {
  return REQUIRED_FIELDS.filter((field) =>
    field === 'channels' ? !draft.channels?.length : !draft[field],
  );
}

/** EN/FR words that name a payment channel (or all of them). */
const CHANNEL_WORDS = [
  'internet', 'online', 'en ligne', 'web', 'e-?paiements?', 'e-?payments?', 'e-?commerce',
  'mobiles?', 'apps?', 'applications?', 'applis?', 'wallets?', 'portefeuilles?', 'baridimob',
  'cards?', 'cartes?', 'cib', 'edahabia', 'visa', 'mastercard',
  'pos', 'tpe', 'terminals?', 'terminaux', 'atms?', 'gab', 'dab', 'cash', 'withdrawals?', 'retraits?',
  'all channels', 'every channel', 'tous les canaux',
];
const CHANNEL_PATTERN = new RegExp(`(^|[^\\p{L}\\p{N}])(${CHANNEL_WORDS.join('|')})(?=$|[^\\p{L}\\p{N}])`, 'iu');

/** True when the user's text names at least one payment channel. */
export function mentionsChannel(text: string): boolean {
  return CHANNEL_PATTERN.test(text);
}

const CHANNEL_LABELS: Record<'en' | 'fr', Record<string, string>> = {
  en: { internet: 'Internet', mobile: 'Mobile', cards: 'Cards', pos: 'POS', atm: 'ATM' },
  fr: { internet: 'Internet', mobile: 'Mobile', cards: 'Cartes', pos: 'TPE', atm: 'GAB' },
};
const IMPACT_LABELS: Record<'en' | 'fr', Record<string, string>> = {
  en: { low: 'low', medium: 'medium', high: 'high' },
  fr: { low: 'faible', medium: 'moyen', high: 'élevé' },
};

function formatDay(iso: string, locale: 'en' | 'fr'): string {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Algiers',
  }).format(new Date(iso));
}

/** "19 December 2026, 08:00–20:00", or a start and end for multi-day events. */
function formatWindow(startAt: string, endAt: string, locale: 'en' | 'fr'): string {
  const start = new Date(startAt);
  const end = new Date(endAt);
  if (algiersDate(start) === algiersDate(end)) {
    return `${formatDay(startAt, locale)}, ${algiersTime(start)}–${algiersTime(end)}`;
  }
  return `${formatDay(startAt, locale)} ${algiersTime(start)} – ${formatDay(endAt, locale)} ${algiersTime(end)}`;
}

/** One line of model text, trimmed to a short sentence. */
export function shortNote(value: unknown, max = 300): string {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export type FullEventDraft = Required<Omit<EventDraftPartial, 'description'>> & { description?: string };

/** Where the form sits, so the reply tells the user where to look. */
export type FormPlacement = 'sheet' | 'beside_chat';

/** Deterministic explanation of the proposal, so it always matches the form. */
function proposalReply(
  draft: FullEventDraft,
  window: { startAt: string; endAt: string },
  options: { timesDefaulted: boolean; isOperator: boolean; note: string; locale: 'en' | 'fr'; placement: FormPlacement },
): string {
  const { locale } = options;
  const fr = locale === 'fr';
  const when = formatWindow(window.startAt, window.endAt, locale);
  const channels = draft.channels.map((channel) => CHANNEL_LABELS[locale][channel] ?? channel).join(', ');
  const impact = IMPACT_LABELS[locale][draft.expectedImpact] ?? draft.expectedImpact;
  const isPrivate = draft.visibility === 'org_private';
  const beside = options.placement === 'beside_chat';
  const form = fr
    ? beside ? 'le formulaire à côté du chat' : 'le formulaire'
    : beside ? 'the form next to the chat' : 'the form';

  const summary = fr
    ? `J'ai préparé « ${draft.title} »${isPrivate ? ' comme événement privé de votre banque' : ''} : ${when}, ${channels}, impact attendu ${impact} (estimation).`
    : `I prepared "${draft.title}"${isPrivate ? ' as a private event for your bank' : ''}: ${when}, ${channels}, ${impact} expected impact (estimate).`;
  const next = options.isOperator
    ? fr ? `Vérifiez ${form}, modifiez ce qu’il faut, puis soumettez-le.` : `Check ${form}, change anything you need, then submit it.`
    : isPrivate
      ? fr ? `Vérifiez ${form}, modifiez ce qu’il faut, puis soumettez-le ; il restera privé à votre banque.` : `Check ${form}, change anything you need, then submit it; it stays private to your bank.`
      : fr ? `Vérifiez ${form}, modifiez ce qu’il faut, puis soumettez-le pour validation par l’opérateur.` : `Check ${form}, change anything you need, then submit it for operator approval.`;

  const sentences = [summary, next];
  if (options.timesDefaulted) {
    sentences.push(fr
      ? 'Aucun horaire indiqué : j’ai utilisé la plage standard 08:00–20:00.'
      : 'No time was given, so I used the standard 08:00–20:00 window.');
  }
  if (options.note) sentences.push(options.note);
  return sentences.join(' ');
}

export type EventProposal =
  | { kind: 'proposed'; draft: FullEventDraft; reply: string }
  | { kind: 'incomplete'; draft: EventDraftPartial; missing: string[]; problem: string };

/**
 * Merges what the model proposed over the form as the user left it, drops
 * guessed channels, fills defaults and checks the window. Deterministic.
 */
export function buildEventProposal(input: {
  current: EventDraftPartial;
  proposed: EventDraftPartial;
  /** Everything the user wrote in the conversation. */
  userText: string;
  today: string;
  locale: 'en' | 'fr';
  isOperator: boolean;
  /** Visibility chosen outside the draft (e.g. the form toggle). */
  visibilityHint?: 'global' | 'org_private';
  note?: string;
  placement?: FormPlacement;
}): EventProposal {
  const { current, proposed, locale, isOperator } = input;
  const draft: EventDraftPartial = { ...current, ...proposed };
  // Channels neither named by the user nor already in the form are guesses.
  if (!mentionsChannel(input.userText)) {
    const kept = (draft.channels ?? []).filter((channel) => current.channels?.includes(channel));
    if (kept.length) draft.channels = kept;
    else delete draft.channels;
  }
  const missing = missingFields(draft);
  if (missing.length) return { kind: 'incomplete', draft, missing, problem: '' };

  const window = resolveEventWindow({
    startDate: draft.startDate!,
    endDate: draft.endDate,
    startTime: draft.startTime,
    endTime: draft.endTime,
  });
  const fail = (problem: string): EventProposal => ({ kind: 'incomplete', draft, missing: [], problem });
  if ('error' in window) {
    return fail(locale === 'fr' ? 'Les dates ne sont pas valides. Vérifiez-les.' : 'The dates are not valid. Please check them.');
  }
  if (algiersDate(new Date(window.startAt)) < input.today) {
    return fail(locale === 'fr'
      ? "L'événement ne peut pas commencer dans le passé. Indiquez une date à venir."
      : 'The event cannot start in the past. Give an upcoming date.');
  }
  if (Date.parse(window.endAt) <= Date.parse(window.startAt)) {
    return fail(locale === 'fr' ? 'La fin doit être après le début.' : 'The end must be after the start.');
  }

  const full: FullEventDraft = {
    title: draft.title!,
    category: draft.category ?? 'other',
    startDate: algiersDate(new Date(window.startAt)),
    startTime: algiersTime(new Date(window.startAt)),
    endDate: algiersDate(new Date(window.endAt)),
    endTime: algiersTime(new Date(window.endAt)),
    channels: draft.channels!,
    expectedImpact: draft.expectedImpact ?? 'medium',
    confidence: draft.confidence ?? 'estimated',
    visibility:
      !isOperator && (input.visibilityHint === 'org_private' || draft.visibility === 'org_private')
        ? 'org_private'
        : 'global',
    ...(draft.description ? { description: draft.description } : {}),
  };
  const reply = proposalReply(full, window, {
    timesDefaulted: !draft.startTime && !draft.endTime,
    isOperator,
    note: shortNote(input.note),
    locale,
    placement: input.placement ?? 'sheet',
  });
  return { kind: 'proposed', draft: full, reply };
}
