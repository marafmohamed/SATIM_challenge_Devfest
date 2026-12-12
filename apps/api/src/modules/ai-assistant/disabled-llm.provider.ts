import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type {
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmProvider,
} from './llm-provider.interface';

@Injectable()
export class DisabledLlmProvider implements LlmProvider {
  readonly providerName = 'disabled';

  isConfigured(): boolean {
    return false;
  }

  async complete(_request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    throw new ServiceUnavailableException(
      'AI assistant is disabled (set AI_ASSISTANT_ENABLED=true to enable).',
    );
  }

  async completeStream(_request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    return this.complete(_request);
  }
}
