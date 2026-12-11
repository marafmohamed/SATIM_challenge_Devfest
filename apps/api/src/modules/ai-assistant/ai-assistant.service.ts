import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  LLM_PROVIDER,
  type LlmProvider,
} from './llm-provider.interface';

export type SupportedLocale = 'en' | 'fr';

/**
 * Strictly decoupled, read-only AI assistant service.
 * Never writes events, alerts, or forecasts directly; returns drafts/summaries
 * for human-in-the-loop review only.
 */
@Injectable()
export class AiAssistantService {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llmProvider: LlmProvider,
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

    if (!this.llmProvider.isConfigured()) {
      return {
        draft: {
          title: text.slice(0, 80) || 'Upcoming Payment Event Draft',
          category: 'bank_campaign',
          channels: ['internet', 'mobile'],
          expectedImpact: 'medium',
          confidence: 'proposed',
          visibility: 'global',
          description: text,
        },
        requiresHumanApproval: true,
        provider: this.llmProvider.providerName,
        note:
          locale === 'fr'
            ? 'Brouillon généré en mode secours (clé Featherless non configurée). Vérifiez avant soumission.'
            : 'Fallback draft generated (Featherless API key not set). Review before submitting.',
      };
    }

    const completion = await this.llmProvider.complete({
      messages: [
        {
          role: 'system',
          content:
            'Extract a structured payment event draft in concise JSON with title, category, channels, expectedImpact, and description. Never auto-publish.',
        },
        { role: 'user', content: `Locale: ${locale}\nInput: ${text}` },
      ],
    });

    return {
      draft: {
        title: text.slice(0, 80),
        description: completion.content || text,
        confidence: 'proposed',
        visibility: 'global',
      },
      requiresHumanApproval: true,
      provider: completion.provider,
      model: completion.model,
    };
  }

  async summarizeAlert(alertId: string, locale: SupportedLocale = 'en') {
    this.assertEnabled();

    return {
      alertId,
      summary:
        locale === 'fr'
          ? `Résumé en lecture seule pour l'alerte ${alertId} (connecter le contexte alerte lors de l'implémentation métier).`
          : `Read-only summary stub for alert ${alertId} (wire alert context during feature implementation).`,
      keyFactors: [
        'Expected volume peak estimate with uncertainty band',
        'Human verification required before operational changes',
      ],
      provider: this.llmProvider.providerName,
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
