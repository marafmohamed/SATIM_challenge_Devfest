import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  LLM_PROVIDER,
  type LlmProvider,
} from './llm-provider.interface';
import { DatabaseService } from '../../db/database.service';
import { AlertReadService } from '../alerts/alert-read.service';
import type { TenantScope } from '../auth/auth.types';
import { readContext } from '../read-context';
import {
  EXPLANATION_FIELDS,
  HISTORY_FIELDS,
  isLiveAlertId,
  isLiveHistoryRequest,
  readAlertResponse,
  readDemoAlert,
  readDemoHistory,
  readLiveAlertFacts,
  readLiveAlertRequest,
  readLiveHistoryFacts,
  readLiveHistoryRequest,
} from './alert-explanation';

export type SupportedLocale = 'en' | 'fr';

const EVENT_DRAFT_FIELDS = [
  'title',
  'category',
  'startAt',
  'endAt',
  'channels',
  'expectedImpact',
  'confidence',
  'description',
] as const;

function parseDraft(content: string) {
  try {
    const value: unknown = JSON.parse(
      content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'),
    );
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      const fields = value as Record<string, unknown>;
      const draft: Partial<Record<(typeof EVENT_DRAFT_FIELDS)[number], string | string[]>> = {};
      for (const key of EVENT_DRAFT_FIELDS) {
        const field = fields[key];
        if (key === 'channels') {
          if (Array.isArray(field)) {
            draft.channels = field.filter((channel) => typeof channel === 'string');
          }
        } else if (typeof field === 'string' && field.trim()) {
          draft[key] = field.trim();
        }
      }
      return draft;
    }
  } catch {
    // A provider may respond with prose instead of the requested JSON.
  }
  throw new BadGatewayException('The assistant did not return an event draft.');
}

/**
 * Strictly decoupled, read-only AI assistant service.
 * Never writes events, alerts, or forecasts directly; returns drafts/summaries
 * for human-in-the-loop review only.
 */
@Injectable()
export class AiAssistantService {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llmProvider: LlmProvider,
    private readonly database: DatabaseService,
    private readonly alertReads: AlertReadService,
  ) {}

  isEnabled(): boolean {
    return process.env.AI_ASSISTANT_ENABLED === 'true';
  }

  getStatus() {
    return {
      enabled: this.isEnabled(),
      provider: this.llmProvider.providerName,
      configured: this.llmProvider.isConfigured(),
      mode: 'read-only-human-in-the-loop',
    };
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        error: 'AI Assistant Disabled',
        message:
          'AI assistant is currently disabled. Core platform operations remain fully available.',
      });
    }
  }

  async draftEvent(text: string, locale: SupportedLocale = 'en') {
    this.assertEnabled();
    if (typeof text !== 'string' || !text.trim() || text.length > 1200) {
      throw new BadRequestException('Describe the event in 1 to 1200 characters.');
    }

    if (!this.llmProvider.isConfigured()) {
      return {
        draft: {
          description: text,
        },
        requiresHumanApproval: true,
        provider: this.llmProvider.providerName,
        note:
          locale === 'fr'
            ? 'Le modèle est indisponible. Votre description a été copiée dans les notes.'
            : 'The model is unavailable. Your description was copied to the notes.',
      };
    }

    const completion = await this.llmProvider.complete({
      messages: [
        {
          role: 'system',
          content: [
            'Extract a payment event draft. Return only a JSON object, with only fields supported by the input. Write title and description in the requested locale.',
            'Allowed fields: title, description, startAt, endAt, category, channels, expectedImpact, confidence.',
            'Use complete ISO 8601 timestamps with offsets for startAt and endAt. Times supplied without a zone use Africa/Algiers (+01:00). Omit any boundary with an unknown date or time.',
            'Allowed categories: housing_deadline, payday, ramadan, eid, school_start, football_match, ticket_drop, national_holiday, other.',
            'Channels is an array of internet, mobile, cards, pos, or atm. Impact is low, medium, or high. Confidence is proposed, estimated, or confirmed. Use confirmed only if the description explicitly says it is confirmed.',
            'Omit uncertain fields. Return no visibility, bank, approval status, or action fields.',
          ].join(' '),
        },
        { role: 'user', content: `Locale: ${locale}\nInput: ${text}` },
      ],
    });

    return {
      draft: parseDraft(completion.content),
      requiresHumanApproval: true,
      provider: completion.provider,
      model: completion.model,
    };
  }

  async summarizeAlert(input: unknown, scope: TenantScope) {
    this.assertEnabled();
    if (typeof input === 'object' && input !== null && isLiveAlertId((input as { alertId?: unknown }).alertId)) {
      return this.summarizeLiveAlert(input, scope);
    }
    const { alertId, ...facts } = readDemoAlert(input, scope);
    const completion = await this.llmProvider.complete({
      messages: [
        {
          role: 'system',
          content: [
            'Explain one synthetic payment-volume alert in its requested locale. Return only a JSON object with four short strings: detection, trigger, uncertainty, firstCheck.',
            'Detection describes how the model forecast flagged the payment channel and uses the forecast horizon as lead time, not the volume measurement period. Describe the linked factor as an estimate.',
            'Trigger explains which configured rule was met (volume, surge, or both). Compare forecastVolume with absoluteThresholdValue only for the volume rule. For surge, use surgePct vs surgeThresholdPct and explain it is relative to usual volume. thresholdValue is the cutoff shown in the plot.',
            'Uncertainty explains the supplied 80% prediction range, its bounds, and where it sits relative to the plotted threshold. Do not imply a guarantee, capacity result, or an observed incident.',
            'FirstCheck gives one human verification step based on verificationContext. Never prescribe automatic changes. Use only supplied facts.',
          ].join(' '),
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
      temperature: 0.1,
      maxTokens: 450,
    });

    return {
      alertId,
      explanation: readAlertResponse(completion.content, EXPLANATION_FIELDS),
      provider: completion.provider,
      model: completion.model,
    };
  }

  /**
   * One database alert, scoped to the caller's bank. Every fact comes from the
   * stored alert and its forecast hour (peak score, drivers, usual volume, range).
   */
  private async summarizeLiveAlert(input: unknown, scope: TenantScope) {
    const request = readLiveAlertRequest(input);
    const context = readContext(request.demoStep);
    const alert = await this.alertReads.detail(this.database.db, scope, context, request.alertId);
    const facts = readLiveAlertFacts(alert, request.locale, context.asOf);
    const completion = await this.llmProvider.complete({
      messages: [
        {
          role: 'system',
          content: [
            'Explain one payment-volume alert (synthetic, aggregated data) in its requested locale. Return only a JSON object with four short strings: detection, trigger, uncertainty, firstCheck.',
            'Detection: the peak model scored this hour peakModel.score against an alert cutoff of peakModel.alertCutoff, leadTimeHours ahead, on this channel. Name the top mainDrivers as estimated contributors, not causes, and the linked event as an estimate when there is one.',
            'Trigger: which rule flagged it (trigger: the peak model, volume, surge or both). Compare forecastVolume with usualVolume (surgePctVsUsual) and, for the volume rule, with absoluteThresholdValue; plottedThreshold is the line shown on the chart.',
            'Uncertainty: the predictionRange bounds and coverage, and where they sit against plottedThreshold. Never imply a guarantee, an incident or a capacity limit: call it an expected volume peak.',
            'FirstCheck: one human verification step based on verificationContext. Never prescribe automatic changes. Use only the supplied facts.',
          ].join(' '),
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
      temperature: 0.1,
      maxTokens: 450,
    });
    return {
      alertId: request.alertId,
      explanation: readAlertResponse(completion.content, EXPLANATION_FIELDS),
      provider: completion.provider,
      model: completion.model,
    };
  }

  async analyzeAlertHistory(input: unknown, scope: TenantScope) {
    this.assertEnabled();
    if (isLiveHistoryRequest(input)) return this.analyzeLiveHistory(input, scope);
    const facts = readDemoHistory(input, scope);
    const completion = await this.llmProvider.complete({
      messages: [
        {
          role: 'system',
          content: [
            'Analyze the selected time window of a synthetic payment-volume alert history in the requested locale. The replay phase marks the end of the window. Limit the assessment to the supplied alert entries.',
            'Return only JSON with three short strings: assessment, drivers, nextCheck.',
            'Use the supplied count and priority distribution to assess alert pressure during the selected period. These forecasts do not establish availability, incidents, root causes, or infrastructure capacity.',
            'Describe estimated event factors and actual alert trigger rules separately. Give one human verification step based on the supplied context. Use only these facts and take no actions.',
          ].join(' '),
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
      maxTokens: 360,
    });
    return { analysis: readAlertResponse(completion.content, HISTORY_FIELDS), provider: completion.provider, model: completion.model };
  }

  /**
   * The alerts shown in the history panel, read from the database with the
   * caller's scope and the panel's filters; the client sends no alert data.
   */
  private async analyzeLiveHistory(input: unknown, scope: TenantScope) {
    const request = readLiveHistoryRequest(input, scope);
    const context = readContext(request.demoStep);
    const alerts = await this.alertReads.listPeaks(this.database.db, scope, context, {
      channels: request.channels,
      bankIds: request.bankIds,
    });
    const facts = readLiveHistoryFacts(alerts, request, context.asOf);
    const completion = await this.llmProvider.complete({
      messages: [
        {
          role: 'system',
          content: [
            'Analyze a list of payment-volume alerts (synthetic, aggregated data) in the requested locale, up to the "through" moment. Return only JSON with three short strings: assessment, drivers, nextCheck.',
            'Assessment: the alert pressure from total, byPriority, byStatus and the busiest day and channel. These are expected volume peaks; they do not show incidents, outages, root causes or capacity limits.',
            'Drivers: the topLinkedEvents and the strongest alerts (peak score against peakModelAlertCutoff, forecast against usual volume), described as estimated factors, separately from the trigger rules (byTrigger).',
            'NextCheck: one human verification step from the strongest alert\'s verificationContext. Use only these facts and take no actions.',
          ].join(' '),
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
      maxTokens: 360,
    });
    return {
      analysis: readAlertResponse(completion.content, HISTORY_FIELDS),
      total: facts.total,
      provider: completion.provider,
      model: completion.model,
    };
  }

  async ask(question: string, locale: SupportedLocale = 'en') {
    this.assertEnabled();

    return {
      answer:
        locale === 'fr'
          ? `Réponse en lecture seule (squelette) pour : "${question}".`
          : `Read-only grounded stub answer for: "${question}".`,
      groundedIn: ['platform-read-only-context'],
      provider: this.llmProvider.providerName,
    };
  }
}
