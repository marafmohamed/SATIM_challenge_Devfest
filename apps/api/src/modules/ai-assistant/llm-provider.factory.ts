import type { LlmProvider } from './llm-provider.interface';
import { OpenAiCompatibleLlmProvider } from './openai-compatible-llm.provider';

export type AiProviderId = 'aigrid' | 'featherless';

function readToolMode(value: string | undefined): 'native' | 'prompted' {
  return value === 'prompted' ? 'prompted' : 'native';
}

function readTimeout(): number {
  const value = Number(process.env.AI_REQUEST_TIMEOUT_MS);
  return Number.isFinite(value) && value >= 1000 ? value : 25_000;
}

/**
 * Builds the configured LLM provider. Env is read here (not at import time)
 * because `main.ts` loads `.env` after module imports are evaluated.
 */
export function createLlmProviderFromEnv(): LlmProvider {
  const provider: AiProviderId =
    process.env.AI_PROVIDER === 'featherless' ? 'featherless' : 'aigrid';

  if (provider === 'featherless') {
    return new OpenAiCompatibleLlmProvider({
      name: 'featherless-ai',
      apiKey: process.env.FEATHERLESS_API_KEY ?? '',
      baseUrl: (process.env.FEATHERLESS_BASE_URL || 'https://api.featherless.ai/v1').replace(/\/$/, ''),
      model: process.env.FEATHERLESS_MODEL || 'meta-llama/Meta-Llama-3.1-8B-Instruct',
      timeoutMs: readTimeout(),
      disableThinking: false,
      toolMode: readToolMode(process.env.FEATHERLESS_TOOL_MODE),
    });
  }

  return new OpenAiCompatibleLlmProvider({
    name: 'ai-grid',
    apiKey: process.env.AIGRID_API_KEY ?? '',
    baseUrl: (process.env.AIGRID_BASE_URL || 'https://app.ai-grid.io/v1').replace(/\/$/, ''),
    model: process.env.AIGRID_MODEL || 'Qwen/Qwen3.8-27B',
    timeoutMs: readTimeout(),
    disableThinking: process.env.AIGRID_DISABLE_THINKING !== 'false',
    toolMode: readToolMode(process.env.AIGRID_TOOL_MODE),
  });
}
