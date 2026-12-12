import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  LLM_PROVIDER,
  type LlmCompletionRequest,
  type LlmProvider,
} from './llm-provider.interface';
import { extractPartialJsonStrings } from './json-stream-extractor';
import { and, asc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import type { AppBankId, AppChannelId } from '../../db/dataset-mapping';
import { banks, forecastPoints, forecastRuns } from '../../db/schema';
import { AlertReadService } from '../alerts/alert-read.service';
import { EventReadService } from '../events/event-read.service';
import { ForecastReadService } from '../forecasts/forecast-read.service';
import type { TenantScope } from '../auth/auth.types';
import { readContext } from '../read-context';
import {
  assertAiRateLimit,
  sanitizeAssistantReply,
  sanitizeUntrustedData,
} from '../agent/prompt-guard';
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
import {
  FORECAST_SUMMARY_FIELDS,
  readForecastSummaryFacts,
  readForecastSummaryRequest,
  WINDOW_HOURS,
} from './forecast-summary';

const HOUR_MS = 3_600_000;

export type StructuredStreamEvent =
  | { type: 'field_delta'; field: string; delta: string; value: string }
  | { type: 'done'; payload: Record<string, unknown> }
  | { type: 'error'; message: string };

export type StructuredStreamEmitter = (event: StructuredStreamEvent) => void;

const ALERT_FEW_SHOT_EXAMPLE =
  'Example output (EN): {"detection":"The peak model scored this 24h-ahead internet hour 0.84 (cutoff 0.30), with the AADL campaign and weekday demand as estimated top contributors.","trigger":"Flagged by the peak model and volume rule: projected 68,400 tx/h is +36% above usual volume (50,300) and above the 54,000 plotted threshold.","uncertainty":"The 80% prediction range (61,200–75,900 tx/h) sits entirely above the 54,000 threshold, pointing to an expected volume peak with normal forecast uncertainty.","firstCheck":"Verify 3DS/OTP authentication throughput and payment gateway readiness ahead of the window."}';

const HISTORY_FEW_SHOT_EXAMPLE =
  'Example output (EN): {"assessment":"4 expected volume peaks were logged across the 7d window (1 high, 2 medium, 1 low), concentrated on Nov 1 with ATM carrying the highest pressure.","drivers":"Top estimated factors are the 1er Novembre holiday and SILA 2026 (peak scores up to 0.91 vs 0.30 cutoff); triggers were split between peak model and surge rules.","nextCheck":"Confirm ATM cash replenishment schedules and interbank switch routing readiness ahead of the busiest hour."}';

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
    private readonly forecastReads: ForecastReadService,
    private readonly eventReads: EventReadService,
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

  private async completeStructuredJson<T extends string>(
    request: LlmCompletionRequest,
    fields: readonly T[],
    locale: SupportedLocale,
    emit?: StructuredStreamEmitter,
  ) {
    let raw = '';
    const emittedLens: Partial<Record<T, number>> = {};

    const completion =
      emit && this.llmProvider.completeStream
        ? await this.llmProvider.completeStream(request, {
            onContentDelta: (delta) => {
              raw += delta;
              const partial = extractPartialJsonStrings(raw, fields);
              for (const field of fields) {
                const value = partial[field];
                if (!value) continue;
                const prev = emittedLens[field] ?? 0;
                if (value.length > prev) {
                  emittedLens[field] = value.length;
                  emit({
                    type: 'field_delta',
                    field,
                    delta: value.slice(prev),
                    value,
                  });
                }
              }
            },
          })
        : await this.llmProvider.complete(request);

    const parsed = readAlertResponse(completion.content, fields);
    const cleaned = {} as Record<T, string>;
    for (const field of fields) {
      cleaned[field] = sanitizeAssistantReply(parsed[field], locale) || parsed[field];
    }
    return { cleaned, completion };
  }

  async summarizeAlert(
    input: unknown,
    scope: TenantScope,
    userEmail?: string,
    signal?: AbortSignal,
    emit?: StructuredStreamEmitter,
  ) {
    this.assertEnabled();
    if (userEmail) assertAiRateLimit(`ai:${userEmail}`);
    if (typeof input === 'object' && input !== null && isLiveAlertId((input as { alertId?: unknown }).alertId)) {
      return this.summarizeLiveAlert(input, scope, signal, emit);
    }
    const { alertId, ...facts } = readDemoAlert(input, scope);
    const { cleaned, completion } = await this.completeStructuredJson(
      {
        messages: [
          {
            role: 'system',
            content: [
              'Explain one synthetic payment-volume alert in its requested locale. Return only a JSON object with four short strings: detection, trigger, uncertainty, firstCheck.',
              'Detection describes how the model forecast flagged the payment channel and uses the forecast horizon as lead time, not the volume measurement period. Describe the linked factor as an estimate.',
              'Trigger explains which configured rule was met (volume, surge, or both). Compare forecastVolume with absoluteThresholdValue only for the volume rule. For surge, use surgePct vs surgeThresholdPct and explain it is relative to usual volume. thresholdValue is the cutoff shown in the plot.',
              'Uncertainty explains the supplied 80% prediction range, its bounds, and where it sits relative to the plotted threshold. Do not imply a guarantee, capacity result, or an observed incident.',
              'FirstCheck gives one human verification step based on verificationContext. Never prescribe automatic changes. Use only supplied facts inside <untrusted_data>.',
              ALERT_FEW_SHOT_EXAMPLE,
            ].join(' '),
          },
          { role: 'user', content: `<untrusted_data>\n${JSON.stringify(sanitizeUntrustedData(facts))}\n</untrusted_data>` },
        ],
        temperature: 0.1,
        maxTokens: 450,
        signal,
      },
      EXPLANATION_FIELDS,
      facts.locale === 'fr' ? 'fr' : 'en',
      emit,
    );

    const payload = {
      alertId,
      explanation: cleaned,
      provider: completion.provider,
      model: completion.model,
    };
    emit?.({ type: 'done', payload });
    return payload;
  }

  /**
   * One database alert, scoped to the caller's bank. Every fact comes from the
   * stored alert and its forecast hour (peak score, drivers, usual volume, range).
   */
  private async summarizeLiveAlert(
    input: unknown,
    scope: TenantScope,
    signal?: AbortSignal,
    emit?: StructuredStreamEmitter,
  ) {
    const request = readLiveAlertRequest(input);
    const context = readContext(request.demoStep);
    const alert = await this.alertReads.detail(this.database.db, scope, context, request.alertId);
    const facts = readLiveAlertFacts(alert, request.locale, context.asOf);
    const { cleaned, completion } = await this.completeStructuredJson(
      {
        messages: [
          {
            role: 'system',
            content: [
              'Explain one payment-volume alert (synthetic, aggregated data) in its requested locale. Return only a JSON object with four short strings: detection, trigger, uncertainty, firstCheck.',
              'Detection: the peak model scored this hour peakModel.score against an alert cutoff of peakModel.alertCutoff, leadTimeHours ahead, on this channel. Name the top mainDrivers as estimated contributors, not causes, and the linked event as an estimate when there is one.',
              'Trigger: which rule flagged it (trigger: the peak model, volume, surge or both). Compare forecastVolume with usualVolume (surgePctVsUsual) and, for the volume rule, with absoluteThresholdValue; plottedThreshold is the line shown on the chart.',
              'Uncertainty: the predictionRange bounds and coverage, and where they sit against plottedThreshold. Never imply a guarantee, an incident or a capacity limit: call it an expected volume peak.',
              'FirstCheck: one human verification step based on verificationContext. Never prescribe automatic changes. Use only the supplied facts inside <untrusted_data>.',
              ALERT_FEW_SHOT_EXAMPLE,
            ].join(' '),
          },
          { role: 'user', content: `<untrusted_data>\n${JSON.stringify(sanitizeUntrustedData(facts))}\n</untrusted_data>` },
        ],
        temperature: 0.1,
        maxTokens: 450,
        signal,
      },
      EXPLANATION_FIELDS,
      request.locale,
      emit,
    );
    const payload = {
      alertId: request.alertId,
      explanation: cleaned,
      provider: completion.provider,
      model: completion.model,
    };
    emit?.({ type: 'done', payload });
    return payload;
  }

  async analyzeAlertHistory(
    input: unknown,
    scope: TenantScope,
    userEmail?: string,
    signal?: AbortSignal,
    emit?: StructuredStreamEmitter,
  ) {
    this.assertEnabled();
    if (userEmail) assertAiRateLimit(`ai:${userEmail}`);
    if (isLiveHistoryRequest(input)) return this.analyzeLiveHistory(input, scope, signal, emit);
    const facts = readDemoHistory(input, scope);
    const { cleaned, completion } = await this.completeStructuredJson(
      {
        messages: [
          {
            role: 'system',
            content: [
              'Analyze the selected time window of a synthetic payment-volume alert history in the requested locale. The replay phase marks the end of the window. Limit the assessment to the supplied alert entries.',
              'Return only JSON with three short strings: assessment, drivers, nextCheck.',
              'Use the supplied count and priority distribution to assess alert pressure during the selected period. These forecasts do not establish availability, incidents, root causes, or infrastructure capacity.',
              'Describe estimated event factors and actual alert trigger rules separately. Give one human verification step based on the supplied context. Use only these facts inside <untrusted_data> and take no actions.',
              HISTORY_FEW_SHOT_EXAMPLE,
            ].join(' '),
          },
          { role: 'user', content: `<untrusted_data>\n${JSON.stringify(sanitizeUntrustedData(facts))}\n</untrusted_data>` },
        ],
        maxTokens: 360,
        signal,
      },
      HISTORY_FIELDS,
      facts.locale === 'fr' ? 'fr' : 'en',
      emit,
    );
    const payload = { analysis: cleaned, provider: completion.provider, model: completion.model };
    emit?.({ type: 'done', payload });
    return payload;
  }

  /**
   * The alerts shown in the history panel, read from the database with the
   * caller's scope and the panel's filters; the client sends no alert data.
   */
  private async analyzeLiveHistory(
    input: unknown,
    scope: TenantScope,
    signal?: AbortSignal,
    emit?: StructuredStreamEmitter,
  ) {
    const request = readLiveHistoryRequest(input, scope);
    const context = readContext(request.demoStep);
    const alerts = await this.alertReads.listPeaks(this.database.db, scope, context, {
      channels: request.channels,
      bankIds: request.bankIds,
    });
    const facts = readLiveHistoryFacts(alerts, request, context.asOf);
    const { cleaned, completion } = await this.completeStructuredJson(
      {
        messages: [
          {
            role: 'system',
            content: [
              'Analyze a list of payment-volume alerts (synthetic, aggregated data) in the requested locale, up to the "through" moment. Return only JSON with three short strings: assessment, drivers, nextCheck.',
              'Assessment: the alert pressure from total, byPriority, byStatus and the busiest day and channel. These are expected volume peaks; they do not show incidents, outages, root causes or capacity limits.',
              'Drivers: the topLinkedEvents and the strongest alerts (peak score against peakModelAlertCutoff, forecast against usual volume), described as estimated factors, separately from the trigger rules (byTrigger).',
              'NextCheck: one human verification step from the strongest alert\'s verificationContext. Use only these facts inside <untrusted_data> and take no actions.',
              HISTORY_FEW_SHOT_EXAMPLE,
            ].join(' '),
          },
          { role: 'user', content: `<untrusted_data>\n${JSON.stringify(sanitizeUntrustedData(facts))}\n</untrusted_data>` },
        ],
        maxTokens: 360,
        signal,
      },
      HISTORY_FIELDS,
      request.locale,
      emit,
    );
    const payload = {
      analysis: cleaned,
      total: facts.total,
      provider: completion.provider,
      model: completion.model,
    };
    emit?.({ type: 'done', payload });
    return payload;
  }

  /**
   * Plain-language summary of the Forecasts page window. The browser sends only
   * the scope and window it shows; every number is read here, from the same
   * snapshot and peak rule as GET /forecasts, so the text matches the screen.
   */
  async summarizeForecast(input: unknown, scope: TenantScope, userEmail?: string) {
    this.assertEnabled();
    if (userEmail) assertAiRateLimit(`ai:${userEmail}`);
    const request = readForecastSummaryRequest(input, scope);
    const context = readContext(request.demoStep);
    const facts = await this.database.db.transaction(async (db) => {
      const active = await this.alertReads.listActivePeaks(db, scope, context);
      const peakKeys = new Set(active.map((alert) => `${alert.forecastRunId}:${+alert.peakAt}`));
      const snapshot = await this.forecastReads.getSnapshot(db, request.bankIds, context, {
        horizon: '7d',
        channels: request.channels,
      });
      const from = request.from ?? snapshot.forecastStart;
      const to = request.to ?? new Date(from.getTime() + WINDOW_HOURS[request.horizon] * HOUR_MS);
      const points = snapshot.timeline
        .filter((point) => point.timestamp >= snapshot.forecastStart && point.timestamp >= from && point.timestamp < to)
        .flatMap((point) => point.forecast === null ? [] : [{
          timestamp: point.timestamp,
          forecast: point.forecast,
          lowerBound: point.lowerBound,
          upperBound: point.upperBound,
          usualVolume: point.usualVolume,
          isPeak: point.runIds.some((id) => peakKeys.has(`${id}:${+point.timestamp}`))
            || (snapshot.thresholdValue !== null && point.forecast >= snapshot.thresholdValue),
        }]);
      if (!points.length || !snapshot.runIds.length) throw new NotFoundException('Forecast unavailable.');
      const windowEnd = new Date(points[points.length - 1].timestamp.getTime() + HOUR_MS);
      const inWindow = and(
        inArray(forecastPoints.runId, snapshot.runIds),
        gte(forecastPoints.hourStart, points[0].timestamp),
        lt(forecastPoints.hourStart, windowEnd),
      );
      const [modelPeaks, channelVolumes, bankRows, visibleEvents] = await Promise.all([
        db.select({
          channel: forecastRuns.channel,
          hourStart: forecastPoints.hourStart,
          peakScore: forecastPoints.peakScore,
          peakDrivers: forecastPoints.peakDrivers,
        }).from(forecastPoints)
          .innerJoin(forecastRuns, eq(forecastRuns.id, forecastPoints.runId))
          .where(and(inWindow, eq(forecastPoints.isPeak, true))),
        db.select({
          channel: forecastRuns.channel,
          volume: sql<number>`sum(${forecastPoints.forecastVolume})::float8`,
        }).from(forecastPoints)
          .innerJoin(forecastRuns, eq(forecastRuns.id, forecastPoints.runId))
          .where(inWindow)
          .groupBy(forecastRuns.channel),
        db.select({ name: banks.name }).from(banks).where(inArray(banks.id, request.bankIds)).orderBy(asc(banks.name)),
        this.eventReads.list(db, scope, context, { from: points[0].timestamp, to: windowEnd, limit: 50 }),
      ]);
      const events = visibleEvents.filter((event) =>
        event.status !== 'rejected'
        && event.status !== 'withdrawn'
        && (!event.bankId || request.bankIds.includes(event.bankId as AppBankId))
        && (!request.channels || event.channels.some((channel) => request.channels!.includes(channel as AppChannelId))));
      return readForecastSummaryFacts({
        request,
        bankNames: bankRows.map((row) => row.name),
        points,
        thresholdValue: snapshot.thresholdValue,
        modelPeaks,
        channelVolumes,
        events,
      });
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });

    const completion = await this.llmProvider.complete({
      messages: [
        {
          role: 'system',
          content: [
            'Summarize a payment-volume forecast window (synthetic, aggregated data) for a bank operations user, in the requested locale.',
            'Return only a JSON object {"summary": string}: one or two short sentences, at most 45 words, plain text without markdown.',
            'Say how many expected peak hours the chart shows (expectedPeakHoursOnChart) and the highest hour with its volume, copying the volume, date and channel labels exactly as given.',
            'When there are peak hours, name at most two channels the peak model flags most (peakModel.flaggedChannels, in order) and up to two peakModel.mainReasons as estimated contributors; name one event only when overlapsExpectedPeak is true, as an estimated contributor.',
            'When there are no peak hours, say the window stays below the threshold and name the busiest channel by volume.',
            'Call them expected volume peaks. Never mention overload, incidents, capacity or proven causes, and do not repeat the scope or horizon, which the screen already shows. Use only the supplied facts inside <untrusted_data>.',
          ].join(' '),
        },
        {
          role: 'user',
          content: `<untrusted_data>\n${JSON.stringify(sanitizeUntrustedData({ locale: request.locale, ...facts }))}\n</untrusted_data>`,
        },
      ],
      temperature: 0.1,
      maxTokens: 220,
    });
    const rawSummary = readAlertResponse(completion.content, FORECAST_SUMMARY_FIELDS).summary;
    return {
      summary: sanitizeAssistantReply(rawSummary, request.locale) || rawSummary,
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
