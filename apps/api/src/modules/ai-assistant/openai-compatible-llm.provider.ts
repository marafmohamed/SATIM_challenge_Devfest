import { ServiceUnavailableException } from '@nestjs/common';
import type {
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmMessage,
  LlmProvider,
  LlmToolCall,
  LlmToolSpec,
} from './llm-provider.interface';
import { extractTaggedToolCalls, stripThinking } from './tool-call-parser';

export interface OpenAiCompatibleConfig {
  /** Name reported to callers, e.g. `ai-grid`. */
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  /** Ask Qwen-style templates to skip reasoning (`enable_thinking: false`). */
  disableThinking: boolean;
  toolMode: 'native' | 'prompted';
}

interface ChatResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | null;
      tool_calls?: Array<{
        id?: string;
        function?: { name?: string; arguments?: unknown };
      }>;
    };
  }>;
}

const MAX_ATTEMPTS = 4;

function toolsPrompt(tools: LlmToolSpec[]): string {
  const signatures = tools
    .map((tool) =>
      JSON.stringify({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }),
    )
    .join('\n');
  return [
    '# Tools',
    '',
    'You may call one or more functions to assist with the user query.',
    '',
    'You are provided with function signatures within <tools></tools> XML tags:',
    '<tools>',
    signatures,
    '</tools>',
    '',
    'For each function call, return a json object with function name and arguments within <tool_call></tool_call> XML tags:',
    '<tool_call>',
    '{"name": <function-name>, "arguments": <args-json-object>}',
    '</tool_call>',
  ].join('\n');
}

function toolCallText(call: LlmToolCall): string {
  let args: unknown = {};
  try {
    args = JSON.parse(call.arguments);
  } catch {
    args = {};
  }
  return `<tool_call>\n${JSON.stringify({ name: call.name, arguments: args })}\n</tool_call>`;
}

/**
 * Generic client for any OpenAI-compatible `/chat/completions` endpoint
 * (AI Grid, Featherless, vLLM…). Supports native and prompted tool calling.
 */
export class OpenAiCompatibleLlmProvider implements LlmProvider {
  private mode: 'native' | 'prompted';
  private sendThinkingKwargs: boolean;

  constructor(private readonly config: OpenAiCompatibleConfig) {
    this.mode = config.toolMode;
    this.sendThinkingKwargs = config.disableThinking;
  }

  get providerName(): string {
    return this.config.name;
  }

  get modelName(): string {
    return this.config.model;
  }

  get toolMode(): 'native' | 'prompted' {
    return this.mode;
  }

  isConfigured(): boolean {
    return Boolean(this.config.apiKey);
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        `${this.config.name} is enabled but its API key is not configured.`,
      );
    }

    const wantsTools = Boolean(request.tools?.length) && request.toolChoice !== 'none';
    let retriedTransient = false;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const prompted = wantsTools && this.mode === 'prompted';
      const response = await this.post(this.buildBody(request, wantsTools, prompted), request.signal);

      if (response.ok) {
        return this.readResponse((await response.json()) as ChatResponse, wantsTools);
      }

      const detail = await response.text().catch(() => '');
      if (response.status === 400 && this.sendThinkingKwargs && /chat_template_kwargs|enable_thinking/i.test(detail)) {
        this.sendThinkingKwargs = false;
        continue;
      }
      if (response.status === 400 && wantsTools && this.mode === 'native' && /tool/i.test(detail)) {
        // Deployment without a tool-call parser: describe tools in the prompt instead.
        this.mode = 'prompted';
        continue;
      }
      if ((response.status === 429 || response.status >= 500) && !retriedTransient) {
        retriedTransient = true;
        await new Promise((resolve) => setTimeout(resolve, 800));
        continue;
      }
      throw new ServiceUnavailableException(
        `${this.config.name} request failed with status ${response.status}.`,
      );
    }

    throw new ServiceUnavailableException(`${this.config.name} request could not be completed.`);
  }

  private async post(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(this.config.timeoutMs);
    try {
      return await fetch(`${this.config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      throw new ServiceUnavailableException(
        name === 'TimeoutError' || name === 'AbortError'
          ? `${this.config.name} request timed out.`
          : `${this.config.name} is unreachable.`,
      );
    }
  }

  private buildBody(
    request: LlmCompletionRequest,
    wantsTools: boolean,
    prompted: boolean,
  ): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: this.config.model,
      messages: prompted
        ? this.promptedMessages(request.messages, request.tools ?? [])
        : request.messages.map((message) => this.nativeMessage(message)),
      temperature: request.temperature ?? 0.2,
      max_tokens: request.maxTokens ?? 512,
    };
    if (wantsTools && !prompted) {
      body.tools = (request.tools ?? []).map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
      body.tool_choice = request.toolChoice ?? 'auto';
    }
    if (this.sendThinkingKwargs) {
      body.chat_template_kwargs = { enable_thinking: false };
    }
    return body;
  }

  private nativeMessage(message: LlmMessage): Record<string, unknown> {
    if (message.role === 'assistant' && message.toolCalls?.length) {
      return {
        role: 'assistant',
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }
    if (message.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: message.toolCallId,
        ...(message.name ? { name: message.name } : {}),
        content: message.content,
      };
    }
    return { role: message.role, content: message.content };
  }

  private promptedMessages(messages: LlmMessage[], tools: LlmToolSpec[]): Array<Record<string, unknown>> {
    const block = toolsPrompt(tools);
    const out: Array<Record<string, unknown>> = [];
    let systemSeen = false;
    for (const message of messages) {
      if (message.role === 'system' && !systemSeen) {
        systemSeen = true;
        out.push({ role: 'system', content: `${message.content}\n\n${block}` });
      } else if (message.role === 'assistant' && message.toolCalls?.length) {
        const calls = message.toolCalls.map(toolCallText).join('\n');
        out.push({ role: 'assistant', content: [message.content, calls].filter(Boolean).join('\n') });
      } else if (message.role === 'tool') {
        out.push({ role: 'user', content: `<tool_response>\n${message.content}\n</tool_response>` });
      } else {
        out.push({ role: message.role, content: message.content });
      }
    }
    if (!systemSeen) out.unshift({ role: 'system', content: block });
    return out;
  }

  private readResponse(data: ChatResponse, wantsTools: boolean): LlmCompletionResponse {
    const choice = data.choices?.[0];
    let content = stripThinking(choice?.message?.content ?? '');
    let toolCalls: LlmToolCall[] = (choice?.message?.tool_calls ?? [])
      .filter((call) => typeof call.function?.name === 'string')
      .map((call, index) => ({
        id: call.id || `call_${Date.now().toString(36)}_${index}`,
        name: call.function!.name!,
        arguments:
          typeof call.function?.arguments === 'string'
            ? call.function.arguments
            : JSON.stringify(call.function?.arguments ?? {}),
      }));

    if (wantsTools && !toolCalls.length && content.includes('<tool_call>')) {
      const tagged = extractTaggedToolCalls(content);
      toolCalls = tagged.calls;
      content = tagged.rest;
    }

    return {
      content,
      model: data.model ?? this.config.model,
      provider: this.config.name,
      toolCalls: toolCalls.length ? toolCalls : undefined,
      finishReason: choice?.finish_reason,
    };
  }
}
