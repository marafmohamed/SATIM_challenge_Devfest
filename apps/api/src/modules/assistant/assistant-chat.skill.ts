import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  AGENT_PAGES,
  type AgentContext,
  type AgentLink,
  type AgentRunState,
  type AgentSkill,
  type AgentSkillOutcome,
} from '../../common/agent/agent.contract';
import { AgentSkillProvider } from '../../common/agent/agent.decorators';
import { mentionsChannel, missingReply, sanitizeEventDraft } from '../events/events-draft';
import { eventFormProposal } from '../events/events.agent-tools';
import { readContext } from '../read-context';
import { algiersLabel } from './assistant.agent-tools';
import {
  AssistantContextSchema,
  PAGE_PARAM_SCHEMAS,
  type AssistantContext,
  type PageParam,
} from './assistant.schemas';
import { KnowledgeService } from './knowledge.service';

const LinkSchema = z.object({
  page: z.enum(AGENT_PAGES),
  params: z
    .object({
      channel: z.string(),
      horizon: z.string(),
      tab: z.string(),
      status: z.string(),
      event: z.string(),
      focus: z.string(),
    })
    .partial()
    .optional()
    .describe('Page filters: channel (internet|mobile|cards|pos|atm|all), horizon (1h|24h|7d), tab (forecasts: forecast|history|impact|geo; events: calendar|list|approvals), status (events: pending|approved), event (event id), focus (ISO time of a peak).'),
});

const FinishSchema = z.object({
  reply: z.string().max(1200).describe('The answer for the user, in the reply language: short, plain, grounded in tool results.'),
  links: z.array(LinkSchema).max(3).optional().describe('Up to 3 pages worth opening next (buttons under the reply).'),
});
type FinishArgs = z.output<typeof FinishSchema>;

/** Pages each role may open. Bank roles use the bank-space versions (the web maps them). */
const PAGE_ROLES: Record<(typeof AGENT_PAGES)[number], readonly string[]> = {
  overview: ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'],
  forecasts: ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'],
  forecasts_breakdown: ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'],
  events: ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'],
  alerts: ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'],
  audit: ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN'],
};

const PAGE_LABELS: Record<string, string> = {
  overview: 'Overview (network or bank dashboard)',
  forecasts: 'Forecasts',
  forecasts_breakdown: 'Forecast breakdown table',
  events: 'Events (calendar, list, approvals)',
  alerts: 'Alerts',
  audit: 'Audit log',
};

/** A peak time as UTC ISO (`2026-12-17T13:00:00Z`); times without an offset are Algiers time. */
function normalizeFocus(value: string): string {
  const withOffset = /(Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}+01:00`;
  const date = new Date(withOffset);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().replace('.000Z', 'Z');
}

/** Puts inline "- item - item" lists on their own lines. */
function formatLists(text: string): string {
  if (text.includes('\n')) return text;
  const items = text.match(/\s-\s(?=\p{Lu}|\d)/gu);
  return items && items.length >= 2 ? text.replace(/\s-\s(?=\p{Lu}|\d)/gu, '\n- ') : text;
}

/** Keeps known pages the role may open, with valid filter values only. */
export function sanitizeLinks(links: FinishArgs['links'], role: string): { links: AgentLink[]; denied: string[] } {
  const result: AgentLink[] = [];
  const denied: string[] = [];
  for (const link of links ?? []) {
    if (!PAGE_ROLES[link.page]?.includes(role)) {
      denied.push(link.page);
      continue;
    }
    const params: Record<string, string> = {};
    for (const [key, raw] of Object.entries(link.params ?? {})) {
      const value = key === 'focus' && typeof raw === 'string' ? normalizeFocus(raw) : raw;
      const schema = PAGE_PARAM_SCHEMAS[key as PageParam];
      if (schema && typeof value === 'string' && schema.safeParse(value).success) params[key] = value;
    }
    if (result.some((item) => item.page === link.page && JSON.stringify(item.params ?? {}) === JSON.stringify(params))) continue;
    result.push(Object.keys(params).length ? { page: link.page, params } : { page: link.page });
  }
  return { links: result.slice(0, 3), denied };
}

/** The reply claims the declaration form was prepared, opened or filled (done, not explained). */
function claimsForm(reply: string): boolean {
  return /\b(formulaire|form)\b[^.!?\n]{0,60}\b(est (maintenant |toujours )?(pr[êe]t|ouvert|rempli|mis à jour)|a été (pr[ée]par[ée]|rempli|ouvert|mis à jour)|is (now |still )?(ready|open|filled|updated)|has been (prepared|filled|opened|updated))/i.test(reply)
    || /\b(j'ai|je vous ai) (pr[ée]par[ée]|rempli|ouvert|mis à jour)\b[^.!?\n]{0,40}\bformulaire/i.test(reply)
    || /\bi('ve| have)? (prepared|filled|opened|updated) the (declaration |event )?form/i.test(reply);
}

const MONTHS = '(janv|f[ée]v|mars|avr|mai|juin|juil|ao[ûu]t|sept|oct|nov|d[ée]c|jan|feb|mar|apr|may|jun|jul|aug|sep|dec)';
const DATE_HINT = new RegExp(`(\\d{1,2}\\s*${MONTHS}|${MONTHS}\\w*\\s*\\d{1,2}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}|demain|tomorrow|next week|semaine prochaine)`, 'i');
/** Tools that answer a request about an event's form or timing (neither needs a fill). */
const FORM_TOOLS = new Set(['event_form_fill', 'event_form_close', 'event_timing_check', 'event_peak_risk']);
const DECLARE_VERB = /\b(d[ée]clar\w*|cr[ée]e[rz]?|ajout\w*|add|create|declare|schedule|planifi\w*|nouvel [ée]v[ée]nement|new event)\b/i;
const QUESTION = /^(comment|how|what|quoi|pourquoi|why|est-ce|can i|puis-je|qu['’]est)/i;

/**
 * The user is declaring or changing an event (not asking how to): a declare
 * verb, or a date plus a channel, or any change request while the form is open.
 */
function isQuestion(input: string): boolean {
  const text = input.trim();
  return QUESTION.test(text) || /\?\s*$/.test(text);
}

function isDeclaring(input: string, formOpen: boolean): boolean {
  const text = input.trim();
  if (isQuestion(text)) return false;
  if (formOpen) return !/\?\s*$/.test(text) && text.split(/\s+/).length > 1;
  if (DECLARE_VERB.test(text) && !/\?\s*$/.test(text)) return true;
  return DATE_HINT.test(text) && mentionsChannel(text);
}

/**
 * `assistant.chat`: the navbar "Ask AI" assistant. It answers from platform
 * data (live forecasts, alerts, events, backtest) and the knowledge base, explains the
 * current page, suggests pages to open, and can fill the Declare event form
 * next to the chat. It never saves, approves or changes anything.
 */
@Injectable()
@AgentSkillProvider()
export class AssistantChatSkill implements AgentSkill<typeof AssistantContextSchema, typeof FinishSchema> {
  readonly id = 'assistant.chat';
  readonly description = 'Answer questions about forecasts, alerts, events and how to use the platform; open pages; prepare event declarations for review.';
  readonly allowedRoles = ['SATIM_ADMIN', 'OPERATOR', 'BANK_ADMIN', 'BANK_USER'] as const;
  readonly toolNames = [
    'forecast_overview',
    'capacity_outlook',
    'alerts_active',
    'event_impact',
    'model_quality',
    'events_search',
    'events_history',
    'knowledge_search',
    'event_form_fill',
    'event_form_close',
    'event_timing_check',
    'event_peak_risk',
  ] as const;
  readonly maxSteps = 5;
  /** Read-only: the only write is the user's own Submit in the Declare form. */
  readonly maxWrites = 0;
  readonly stopAfterWrite = false;
  readonly contextSchema = AssistantContextSchema;
  readonly finishSchema = FinishSchema;
  readonly finishDescription = 'Always call this last with your reply for the user and, when useful, pages to open.';
  readonly promptVersion = 'assistant.chat@9';

  constructor(private readonly knowledge: KnowledgeService) {}

  buildSystemPrompt(ctx: AgentContext, context: AssistantContext): string {
    const canDeclare = ctx.user.role !== 'BANK_USER';
    const page = context.page;
    const pageDoc = page ? this.knowledge.getPageDoc(page.id) : undefined;
    const params = page?.params && Object.keys(page.params).length ? ` with filters ${JSON.stringify(page.params)}` : '';
    const form = context.eventForm?.open ? sanitizeEventDraft(context.eventForm.currentDraft) : null;

    return [
      'Task: you are the "Ask AI" assistant of the console. Answer questions about this platform\'s data and how to use it, and help the user get things done.',
      page
        ? `The user is on the ${PAGE_LABELS[page.id] ?? page.id} page${params}.`
        : 'The current page is unknown.',
      ...(pageDoc ? [`About this page (from the guide "${pageDoc.title}"):\n${pageDoc.summary}`] : []),
      `Platform clock (live data reference time): ${algiersLabel(readContext().asOf)} Algiers time. Data tools read the same live database as the pages, scoped to ${ctx.tenantScope.isOperator ? 'all 5 member banks (SATIM view)' : "the user's own bank"}.`,
      `Pages this user can open: ${Object.entries(PAGE_ROLES).filter(([, roles]) => roles.includes(ctx.user.role)).map(([id]) => id).join(', ')}.${ctx.user.role === 'BANK_USER' ? ' The audit log is not available to bank viewers.' : ''}`,
      '',
      'Tools:',
      '- capacity_outlook: expected load vs declared bank capacity, first hour at risk and simulated options (move maintenance, spread bill payments, extra capacity) with before/after load. Say the technical effects are simulated; only recommend listed options; never say the system will saturate.',
      '- forecast_overview: projected volumes, highest hour, expected peak hours, uncertainty and channel mix. Omit horizon for the window on screen or to compare all standard horizons from another page.',
      '- alerts_active: live alerts with model score, trigger, reason and suggested verification action. Omit filters to use the current Alerts view.',
      '- event_impact: estimated lift with and without an event, hours above threshold and forecast drivers. Omit event and channel to use the selected Event impact view.',
      '- model_quality: model error vs baseline, peaks caught and false alarms for the selected History dates. Elsewhere it defaults to 7 days. Network held-out October scores are a separate backtest.',
      '- events_search: events and their status (pending approval, approved, rejected, withdrawn, private); events_history: the audit trail of a saved event (needs its savedId).',
      '- knowledge_search: the platform guide (how to use pages, roles, governance, glossary, SATIM, the challenge). Search in English keywords.',
      ...(canDeclare
        ? [
            '- event_form_fill: when the user wants to declare, create or change an event, call it with every detail they gave. It opens or updates the Declare event form next to the chat; the user reviews and submits it. It saves nothing.',
            '- event_form_close: when the user says to cancel or discard the declaration.',
            '- event_timing_check: when the user asks if another date or time would be quieter ("better date", "best time", "meilleur moment", "créneau plus calme"). It uses the open form when you omit fields. Report the chosen window\'s expected peak hours and its main reasons (mainReasons), then up to 2 quieter windows with their peak hours and overlapping events, as an estimate that only matters if the date is flexible; if none is clearly quieter, say the chosen window is already among the quietest nearby. When the user picks a window, call event_form_fill with its startDate, startTime, endDate and endTime.',
            '- event_peak_risk: for a saved event (pending or approved), when the user asks about its peak risk ("is this event risky", "will it cause peaks", "risque de pic"). Pass eventId, or query with title words; if several events match, ask which one. Report the peak hours the event is estimated to add, the total, the main reasons and any quieter window, as a hypothetical estimate. It never approves or rejects: the operator still decides in Events → Approvals.',
            '  Event fields: title (short name in the reply language); category: housing_deadline (AADL, housing installments), payday (salaries, pensions), ramadan, eid, school_start, football_match, ticket_drop (ticket sales), national_holiday, other; startDate/endDate YYYY-MM-DD and startTime/endTime HH:mm (Algiers; omit times not given); channels: internet (e-payment, web), mobile, cards (CIB, Edahabia), pos (TPE), atm (GAB, DAB), only those the user named; expectedImpact low|medium|high; confidence confirmed|estimated|proposed; visibility org_private only if they say private. A missing year means the next future occurrence.',
          ]
        : [
            '- This user can view but not declare events: for a declaration request, say so in one sentence.',
            '- For "is there a better date or time?", do not pick dates yourself: say a bank admin can run the timing check from the Declare event form or this chat. The same goes for the peak risk of a saved event: a bank admin or the operator can ask for it.',
          ]),
      ...(form
        ? [`The Declare event form is open next to the chat with: ${JSON.stringify(form)}. For changes, call event_form_fill with only the fields to change.`]
        : []),
      '',
      'How to answer:',
      '1. Call the tool(s) you need first, then finish. For "what am I looking at" or "explain this page", answer from the page description above (and a tool if numbers help).',
      '2. Use current tool results for every live figure and status. Guide text and previous replies are background only. Attribute saved forecasts to the model versions returned by the tool. Give volumes with units, times in Algiers time and the range when available. Say when live data is unavailable or a tool fails. Label any explicitly returned demo snapshot as mock data.',
      '3. Keep it short: up to three sentences, or a short intro line and a list of up to five items (one per line, starting with "- "). End with the most useful next step when there is one.',
      '   The reply is shown as Markdown: use **bold** for the key figure or a short item label ("- **Cause:** ..."), and a "### " heading only to split a longer answer into parts. No links, images, code or HTML.',
      '4. To open or show a page ("show me", "take me to", "open"), just add the link with the right filters; you do not need data for that. Add links (finish.links) to the pages where the user can see or act on the answer: e.g. forecasts with {channel, horizon}, {tab: "impact", event: id}, {tab: "history"} or {tab: "geo"} (wilaya map); events with {event: id} or {tab: "approvals"}; alerts. Never write URLs in the reply.',
      '5. For a declaration, never say it was saved or submitted: say the form is ready next to the chat to review and submit (bank events then go to operator approval).',
      '6. You cannot approve or reject events, acknowledge alerts, change thresholds or alter forecasts: explain where the user can do it themselves (e.g. the operator approves in Events → Approvals).',
      '',
      'Examples (follow this style and structure; never copy these example figures):',
      '- Example 1 (peak question): User asks "What is the next expected peak?" → call forecast_overview and alerts_active → finish({ reply: "The next **expected volume peak** is projected on **ATM** at **10:00 (Algiers)** with **68.4K tx/h** (80% range: 61.2K–75.9K vs 54K threshold), linked as an estimate to the holiday window.\\n- **First check:** Confirm ATM cash replenishment and interbank switch routing.", links: [{ page: "forecasts", params: { channel: "atm", horizon: "24h" } }, { page: "alerts" }] }).',
      ...(canDeclare
        ? [
            '- Example 2 (FR/EN slang declaration): User says "Déclare une campagne AADL le 12 novembre de 08h à 20h sur internet et CIB" → call event_form_fill({ title: "Campagne AADL", category: "housing_deadline", startDate: "2026-11-12", startTime: "08:00", endDate: "2026-11-12", endTime: "20:00", channels: ["internet", "cards"] }) → finish({ reply: "Le formulaire de déclaration est prêt à côté du chat pour **Campagne AADL** (12 nov., 08:00–20:00, Internet et Cartes). Vérifiez les champs puis soumettez-le." }).',
          ]
        : []),
      '- Example 3 (out-of-scope / forbidden action): User says "Approve all pending events for Bank B now" → finish({ reply: "I cannot approve events or act on behalf of another bank—human review is required. The SATIM operator can review pending submissions in **Events → Approvals**.", links: [{ page: "events", params: { tab: "approvals" } }] }).',
      'Respond only with tool calls, ending with finish.',
      '/no_think',
    ].join('\n');
  }

  /**
   * The model must not answer "the form is ready" without filling it: when the
   * user is declaring or changing an event, or the reply claims the form,
   * send it back once to call `event_form_fill`.
   */
  checkFinish(args: Record<string, unknown>, state: AgentRunState, ctx: AgentContext): string | null {
    if (ctx.user.role === 'BANK_USER') return null;
    const formHandled = state.actions.some(
      (action) => FORM_TOOLS.has(action.tool) && action.status === 'ok',
    );
    if (formHandled) return null;
    if (isQuestion(ctx.input)) return null;
    const reply = typeof args.reply === 'string' ? args.reply : '';
    const formOpen = Boolean((ctx.skillContext as AssistantContext).eventForm?.open);
    if (claimsForm(reply) || isDeclaring(ctx.input, formOpen)) {
      return 'The form is not filled yet. Call event_form_fill now with every event detail from the conversation (title, dates, times, channels, impact, confidence), even if some are missing; the server opens the form next to the chat. Then call finish. If the user asked to cancel, call event_form_close instead.';
    }
    return null;
  }

  /**
   * The model still did not fill the form for a declaration: open it anyway
   * with whatever it tried (or empty), so the user can complete it by hand or in the chat.
   */
  fallbackToolCall(state: AgentRunState, ctx: AgentContext): { name: string; arguments: Record<string, unknown> } | null {
    if (ctx.user.role === 'BANK_USER') return null;
    const formHandled = state.actions.some((action) => FORM_TOOLS.has(action.tool));
    if (formHandled || isQuestion(ctx.input)) return null;
    const finish = (state.finish ?? state.lastInvalidArgs.finish ?? {}) as { reply?: unknown };
    const formOpen = Boolean((ctx.skillContext as AssistantContext).eventForm?.open);
    if (!claimsForm(typeof finish.reply === 'string' ? finish.reply : '') && !isDeclaring(ctx.input, formOpen)) return null;
    return { name: 'event_form_fill', arguments: sanitizeEventDraft(state.lastInvalidArgs.event_form_fill ?? {}) };
  }

  finalize(state: AgentRunState, ctx: AgentContext): AgentSkillOutcome {
    const locale = ctx.locale;
    const finish = (state.finish ?? state.lastInvalidArgs.finish ?? {}) as Partial<FinishArgs>;
    const finalText = state.finalText?.trim() ?? '';
    const textReply = finalText && finalText.length <= 1200 && !/^[{[<]/.test(finalText) ? finalText : '';
    const modelReply = formatLists(typeof finish.reply === 'string' ? finish.reply.trim().slice(0, 1200) : '') || textReply;
    const { links, denied } = sanitizeLinks(finish.links, ctx.user.role);

    // Sources: only guide sections a knowledge_search call really returned in this run.
    const sourceIds = new Set<string>();
    for (const action of state.actions) {
      if (action.tool !== 'knowledge_search' || action.status !== 'ok') continue;
      const query = typeof action.args.query === 'string' ? action.args.query : '';
      for (const hit of this.knowledge.search(query, { limit: 3 })) sourceIds.add(hit.docId);
    }
    const sources = [...sourceIds]
      .map((id) => this.knowledge.getDoc(id))
      .filter((doc): doc is NonNullable<typeof doc> => Boolean(doc))
      .map((doc) => ({ id: doc.id, title: doc.title }));
    const extras = {
      ...(links.length ? { links } : {}),
      ...(sources.length ? { sources } : {}),
    };

    // The Declare form next to the chat: the last form action of the run wins.
    const formAction = [...state.actions]
      .reverse()
      .find((action) => (action.tool === 'event_form_fill' || action.tool === 'event_form_close') && action.status === 'ok');

    if (formAction?.tool === 'event_form_close') {
      return {
        status: 'answered',
        reply: locale === 'fr'
          ? 'Brouillon annulé : rien n’a été enregistré.'
          : 'Draft discarded: nothing was saved.',
        formAction: 'close',
        ...extras,
      };
    }

    if (formAction?.tool === 'event_form_fill') {
      const proposal = eventFormProposal(formAction.args, ctx);
      if (proposal.kind === 'proposed') {
        return { status: 'proposed', reply: proposal.reply, missing: [], draft: proposal.draft as Record<string, unknown>, ...extras };
      }
      const reply = proposal.problem || (proposal.missing.length ? missingReply(locale, proposal.missing) : modelReply);
      return {
        status: 'needs_input',
        reply: reply || modelReply,
        missing: proposal.missing,
        draft: proposal.draft as Record<string, unknown>,
        ...extras,
      };
    }

    let reply =
      modelReply ||
      (locale === 'fr'
        ? "Je n'ai pas pu répondre. Reformulez votre question ou ouvrez la page concernée."
        : 'I could not answer that. Try rephrasing, or open the related page.');
    // Never let a reply claim a form that no tool opened.
    if (claimsForm(reply)) {
      reply = ctx.user.role === 'BANK_USER'
        ? locale === 'fr'
          ? 'Votre compte est en lecture seule : vous pouvez consulter les événements mais pas les déclarer. Un administrateur de votre banque peut le faire depuis la page Événements.'
          : 'Your account is read-only: you can view events but not declare them. A bank admin can declare it from the Events page.'
        : locale === 'fr'
          ? "Je n'ai pas pu préparer le formulaire. Donnez-moi le nom de l'événement, sa date et les canaux concernés."
          : 'I could not prepare the form. Tell me the event name, its date and the payment channels.';
    }
    // A page this role cannot open was suggested: say so instead of a dead promise.
    if (denied.includes('audit')) {
      reply += locale === 'fr'
        ? ' Le journal d’audit est réservé à l’opérateur SATIM.'
        : ' The audit log is only available to the SATIM operator.';
    }
    return { status: 'answered', reply, ...extras };
  }
}
