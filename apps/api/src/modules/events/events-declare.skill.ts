import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type {
  AgentContext,
  AgentRunState,
  AgentSkill,
  AgentSkillOutcome,
} from '../../common/agent/agent.contract';
import { AgentSkillProvider } from '../../common/agent/agent.decorators';
import {
  buildEventProposal,
  missingReply,
  sanitizeEventDraft,
  shortNote,
} from './events-draft';
import { EVENT_VISIBILITIES, EventDraftPartialSchema } from './events.schemas';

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
  readonly allowedRoles = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN'] as const;
  /** No write tool: the user submits the reviewed form through `POST /api/events`. */
  readonly toolNames = [] as const;
  readonly maxSteps = 2;
  readonly maxWrites = 0;
  readonly stopAfterWrite = false;
  readonly contextSchema = ContextSchema;
  readonly finishSchema = FinishSchema;
  readonly finishDescription =
    'Always call this: propose the event draft for the user to review (proposal), ask for missing details (needs_input), or answer, explain or decline (reply).';
  readonly promptVersion = 'events.declare@12';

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
      '',
      'Examples (never copy example dates):',
      '- Input: "Campagne versement AADL confirmée le 15 novembre de 9h à 18h sur e-paiement et CIB, impact élevé" → finish({ outcome: "proposal", draft: { title: "Campagne versement AADL", category: "housing_deadline", startDate: "2026-11-15", startTime: "09:00", endDate: "2026-11-15", endTime: "18:00", channels: ["internet", "cards"], expectedImpact: "high", confidence: "confirmed", description: "Ouverture de la fenêtre de versement AADL sur e-paiement et cartes CIB." } }).',
      '- Input: "Concert ticket drop next Friday" → finish({ outcome: "needs_input", draft: { title: "Concert ticket drop", category: "ticket_drop", startDate: "<resolved-friday>" }, missing: ["channels"], reply: "I noted the ticket drop for next Friday. Which payment channels will it affect (internet, mobile, cards, POS, or ATM)?" }).',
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
    const proposal = buildEventProposal({
      current,
      proposed,
      userText: ctx.userText,
      today: ctx.today,
      locale,
      isOperator: ctx.user.role === 'OPERATOR' || ctx.user.role === 'SATIM_ADMIN',
      visibilityHint: context.visibility,
      note: finish.note,
    });
    if (proposal.kind === 'proposed') {
      return { status: 'proposed', reply: proposal.reply, missing: [], draft: proposal.draft as Record<string, unknown> };
    }
    const { draft, missing, problem } = proposal;

    let reply = problem || modelReply || textReply;
    if (!reply) {
      reply = missing.length
        ? missingReply(locale, missing)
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
