import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type {
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmProvider,
} from './llm-provider.interface';

interface FeatherlessChatResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
}

@Injectable()
export class FeatherlessLlmProvider implements LlmProvider {
  readonly providerName = 'featherless-ai';

  private get apiKey(): string {
    return process.env.FEATHERLESS_API_KEY ?? '';
  }

  private get baseUrl(): string {
    return (
      process.env.FEATHERLESS_BASE_URL ?? 'https://api.featherless.ai/v1'
    ).replace(/\/$/, '');
  }

  private get model(): string {
    return (
      process.env.FEATHERLESS_MODEL ?? 'meta-llama/Meta-Llama-3.1-8B-Instruct'
    );
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Featherless AI is enabled but FEATHERLESS_API_KEY is not configured.',
      );
    }

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: request.messages,
        temperature: request.temperature ?? 0.2,
        max_tokens: request.maxTokens ?? 512,
      }),
    });

    if (!response.ok) {
      throw new ServiceUnavailableException(
        `Featherless AI request failed with status ${response.status}.`,
      );
    }

    const data = (await response.json()) as FeatherlessChatResponse;
    const content = data.choices?.[0]?.message?.content?.trim() ?? '';

    return {
      content,
      model: data.model ?? this.model,
      provider: this.providerName,
    };
  }
}
