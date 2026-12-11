import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type {
  AgentContext,
  AgentRunState,
  AgentSkill,
  AgentSkillOutcome,
} from '../../common/agent/agent.contract';
import { AgentSkillProvider } from '../../common/agent/agent.decorators';
import { algiersDate, algiersTime, isLocalDate } from '../../common/algiers-time';
import { resolveEventWindow } from './events.agent-tools';
import {
  EVENT_VISIBILITIES,
  EventDraftFieldsSchema,
  EventDraftPartialSchema,
  type EventDraftPartial,
} from './events.schemas';

const ContextSchema = z.object({
  visibility: z.enum(EVENT_VISIBILITIES).optional(),
  /** The form as it is now (the user may have edited it), sent once a proposal exists. */
  currentDraft: z.record(z.string(), z.unknown()).optional(),
});
type SkillContext = z.output<typeof ContextSchema>;

const FinishSchema = z.object({
  outcome: z
    .enum(['proposal', 'needs_input', 'reply'])
    .describe('proposal: the date and at least one channel are known. needs_input: the date or channels are missing. reply: answer a question, explain, decline, or the text is not an event.'),
  draft: EventDraftPartialSchema.optional().describe('Event fields from the conversation and the current form.'),
  missing: z.array(z.string()).optional().describe('Fields still needed, e.g. startDate, channels.'),
  reply: z.string().max(600).optional().describe('For needs_input and reply: plain-language reply in the reply language, at most three short sentences.'),
  note: z.string().max(600).optional().describe('For proposal only, one short sentence: what you changed since the previous proposal, or, only if the latest message asks for it, what you will not do (approve, publish, skip review). Omit otherwise.'),
});
type FinishArgs = z.output<typeof FinishSchema>;

/** Fields required before the agent proposes a complete declaration. */
const REQUIRED_FIELDS = ['title', 'startDate', 'channels'] as const;

const MISSING_LABELS: Record<'en' | 'fr', Record<string, string>> = {
  en: { title: 'an event name', startDate: 'the date', channels: 'the payment channels' },
  fr: { title: "un nom d'événement", startDate: 'la date', channels: 'les canaux de paiement' },
};

function listLabels(locale: 'en' | 'fr', fields: string[]): string {
  const labels = fields.map((field) => MISSING_LABELS[locale][field] ?? field);
  if (labels.length <= 1) return labels.join('');
  const last = labels.pop();
  return `${labels.join(', ')} ${locale === 'fr' ? 'et' : 'and'} ${last}`;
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

function missingFields(draft: EventDraftPartial): string[] {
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
function shortNote(value: unknown, max = 300): string {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

type FullDraft = Required<Omit<EventDraftPartial, 'description'>> & { description?: string };

/** Deterministic explanation of the proposal, so it always matches the form. */
function proposalReply(
  draft: FullDraft,
  window: { startAt: string; endAt: string },
  options: { timesDefaulted: boolean; isOperator: boolean; note: string; locale: 'en' | 'fr' },
): string {
  const { locale } = options;
  const fr = locale === 'fr';
  const when = formatWindow(window.startAt, window.endAt, locale);
  const channels = draft.channels.map((channel) => CHANNEL_LABELS[locale][channel] ?? channel).join(', ');
  const impact = IMPACT_LABELS[locale][draft.expectedImpact] ?? draft.expectedImpact;
  const isPrivate = draft.visibility === 'org_private';

  const summary = fr
    ? `J'ai préparé « ${draft.title} »${isPrivate ? ' comme événement privé de votre banque' : ''} : ${when}, ${channels}, impact attendu ${impact} (estimation).`
    : `I prepared "${draft.title}"${isPrivate ? ' as a private event for your bank' : ''}: ${when}, ${channels}, ${impact} expected impact (estimate).`;
  const next = options.isOperator
    ? fr ? 'Vérifiez le formulaire, modifiez ce qu’il faut, puis soumettez-le.' : 'Check the form, change anything you need, then submit it.'
    : isPrivate
      ? fr ? 'Vérifiez le formulaire, modifiez ce qu’il faut, puis soumettez-le ; il restera privé à votre banque.' : 'Check the form, change anything you need, then submit it; it stays private to your bank.'
      : fr ? 'Vérifiez le formulaire, modifiez ce qu’il faut, puis soumettez-le pour validation par l’opérateur.' : 'Check the form, change anything you need, then submit it for operator approval.';

  const sentences = [summary, next];
  if (options.timesDefaulted) {
    sentences.push(fr
      ? 'Aucun horaire indiqué : j’ai utilisé la plage standard 08:00–20:00.'
      : 'No time was given, so I used the standard 08:00–20:00 window.');
  }
  if (options.note) sentences.push(options.note);
  return sentences.join(' ');
}

/**
 * `events.declare`: turns a plain-language description (or a short
 * conversation) into a proposed event declaration that fills the Declare event
 * form. It never saves anything: the user reviews, edits and submits the form.
 */
@Injectable()
@AgentSkillProvider()
export class EventsDeclareSkill implements AgentSkill<typeof ContextSchema, typeof FinishSchema> {
  readonly id = 'events.declare';
  readonly description = 'Prepare a payment-calendar event declaration for the user to review, and answer questions about it.';
  readonly allowedRoles = ['OPERATOR', 'BANK_ADMIN'] as const;
  /** No write tool: the user submits the reviewed form through `POST /api/events`. */
  readonly toolNames = [] as const;
  readonly maxSteps = 2;
  readonly maxWrites = 0;
  readonly stopAfterWrite = false;
  readonly contextSchema = ContextSchema;
  readonly finishSchema = FinishSchema;
  readonly finishDescription =
    'Always call this: propose the event draft for the user to review (proposal), ask for missing details (needs_input), or answer, explain or decline (reply).';
  readonly promptVersion = 'events.declare@11';

  buildSystemPrompt(ctx: AgentContext, context: SkillContext): string {
    const language = ctx.locale === 'fr' ? 'French' : 'English';
    const current = sanitizeEventDraft(context.currentDraft);
    return [
      'Task: prepare a payment-calendar event declaration from the conversation. You never save anything: your draft fills a form that the user checks, edits and submits.',
      `Requested visibility: ${context.visibility ?? 'global'}.`,
      ...(Object.keys(current).length
        ? [`Current form (the user may have edited it): ${JSON.stringify(current)}. Keep these values unless the user asks to change them.`]
        : []),
      '',
      'Fields:',
      `- title: short event name in ${language}. Write one from the description if none is given.`,
      '- category: housing_deadline (AADL or housing installment deadlines), payday (salary or pension payouts), ramadan, eid, school_start, football_match, ticket_drop (ticket sales openings), national_holiday, or other.',
      '- startDate and endDate: YYYY-MM-DD, any date from today on (no upper limit). startTime and endTime: HH:mm, 24-hour, Algiers time. One date with a time range means endDate = startDate. If the year is missing, use the next future occurrence. Omit times that are not given; when only a start time is given, omit endTime.',
      '- channels: one or more of internet (e-payment, web, online), mobile (mobile app or wallet), cards (CIB, Edahabia, card payments), pos (TPE, POS, merchant terminals), atm (GAB, DAB, cash withdrawals). Any of these words or synonyms counts as naming the channel. Do not add channels the user did not mention.',
      '- expectedImpact: low, medium or high; use medium when not stated.',
      '- confidence: confirmed only if the text says confirmed or official; proposed if it is tentative; otherwise estimated.',
      '- description: one short operational sentence based on the user text.',
      '- visibility: org_private only if the text says private, internal or confidential.',
      '',
      'Steps:',
      '1. Read the whole conversation: details from earlier user messages still count, and later messages correct earlier ones. Resolve relative dates (demain, jeudi prochain, next week...) with the weekday list above; that is not inventing a date.',
      '2. If the date and at least one channel are known, call finish with outcome "proposal" and a draft with every field you can fill. Never ask about impact, confidence, times, title or description: use the defaults above. If the latest message also asks for something you cannot do (approve, publish, skip review), still propose and say in note, in one sentence, what you will not do; do not repeat this otherwise.',
      '3. When the user asks to change the proposal ("make it high impact", "ajoute les GAB"), call finish with outcome "proposal" and the updated draft, and say in note what you changed.',
      '4. If the user asks you to act for another bank or another user, call finish with outcome "reply" and explain that you act only for their own bank.',
      '5. If the date or the channels are missing, call finish with outcome "needs_input", the fields you found as draft, the missing fields, and a reply that says what you understood and asks for exactly what is missing.',
      '6. If the user asks a question, wants an explanation, or the text is not an event, call finish with outcome "reply" and answer in reply. Never say that an event was saved, declared or submitted.',
      '7. You cannot approve, reject or publish events, change alert thresholds, or modify forecasts. After the user submits the form, a bank declaration goes to operator review or stays private to the bank.',
      'Respond only with a finish tool call.',
      '/no_think',
    ].join('\n');
  }

  finalize(state: AgentRunState, ctx: AgentContext): AgentSkillOutcome {
    const locale = ctx.locale;
    const context = ctx.skillContext as SkillContext;
    const finish = (state.finish ?? state.lastInvalidArgs.finish ?? {}) as Partial<FinishArgs>;
    const modelReply = shortNote(finish.reply, 600);
    const finalText = state.finalText?.trim() ?? '';
    const textReply = finalText && finalText.length <= 400 && !/^[{[<]/.test(finalText) ? finalText : '';

    // Questions, explanations, refusals: answer without touching the form.
    if (finish.outcome === 'reply' && (modelReply || textReply)) {
      return { status: 'answered', reply: modelReply || textReply };
    }

    // The current form first, then what the model proposed on top of it.
    const current = sanitizeEventDraft(context.currentDraft);
    const proposed = sanitizeEventDraft(finish.draft);
    const draft: EventDraftPartial = { ...current, ...proposed };
    // Channels neither named by the user nor already in the form are guesses.
    if (!mentionsChannel(ctx.userText)) {
      const kept = (draft.channels ?? []).filter((channel) => current.channels?.includes(channel));
      if (kept.length) draft.channels = kept;
      else delete draft.channels;
    }
    const missing = missingFields(draft);

    let problem = '';
    if (!missing.length) {
      const window = resolveEventWindow({
        startDate: draft.startDate!,
        endDate: draft.endDate,
        startTime: draft.startTime,
        endTime: draft.endTime,
      });
      if ('error' in window) {
        problem = locale === 'fr' ? 'Les dates ne sont pas valides. Vérifiez-les.' : 'The dates are not valid. Please check them.';
      } else if (algiersDate(new Date(window.startAt)) < ctx.today) {
        problem = locale === 'fr'
          ? "L'événement ne peut pas commencer dans le passé. Indiquez une date à venir."
          : 'The event cannot start in the past. Give an upcoming date.';
      } else if (Date.parse(window.endAt) <= Date.parse(window.startAt)) {
        problem = locale === 'fr' ? 'La fin doit être après le début.' : 'The end must be after the start.';
      } else {
        const isOperator = ctx.user.role === 'OPERATOR';
        const full: FullDraft = {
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
            !isOperator && (context.visibility === 'org_private' || draft.visibility === 'org_private')
              ? 'org_private'
              : 'global',
          ...(draft.description ? { description: draft.description } : {}),
        };
        const reply = proposalReply(full, window, {
          timesDefaulted: !draft.startTime && !draft.endTime,
          isOperator,
          note: shortNote(finish.note),
          locale,
        });
        return { status: 'proposed', reply, missing: [], draft: full as Record<string, unknown> };
      }
    }

    let reply = problem || modelReply || textReply;
    if (!reply) {
      reply = missing.length
        ? locale === 'fr'
          ? `Il manque ${listLabels(locale, missing)} pour préparer l'événement.`
          : `Add ${listLabels(locale, missing)} to prepare the event.`
        : locale === 'fr'
          ? "Je n'ai pas pu préparer l'événement. Vérifiez les détails ci-dessous."
          : 'I could not prepare the event. Check the details below.';
    }
    // Nothing usable found (greeting, off-topic, refusal): a plain answer, not a partial draft.
    if (!Object.keys(proposed).length && !Object.keys(current).length && !problem) {
      return { status: 'answered', reply };
    }
    return { status: 'needs_input', reply, missing, draft: draft as Record<string, unknown> };
  }
}
