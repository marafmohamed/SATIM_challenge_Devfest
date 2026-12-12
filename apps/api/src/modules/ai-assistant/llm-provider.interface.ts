export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

/** A function call requested by the model. `arguments` is the raw JSON string. */
export interface LlmToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface LlmMessage {
  role: LlmRole;
  content: string;
  /** Assistant turns only: the tool calls the model requested. */
  toolCalls?: LlmToolCall[];
  /** Tool turns only: the call this message answers. */
  toolCallId?: string;
  /** Tool turns only: the tool name. */
  name?: string;
}

/** A tool the model may call; `parameters` is a JSON Schema object. */
export interface LlmToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmCompletionRequest {
  messages: LlmMessage[];
  temperature?: number;
  maxTokens?: number;
  tools?: LlmToolSpec[];
  toolChoice?: 'auto' | 'none';
  signal?: AbortSignal;
}

export interface LlmCompletionResponse {
  /** Assistant text with any reasoning (<think>) blocks removed. */
  content: string;
  model: string;
  provider: string;
  toolCalls?: LlmToolCall[];
  finishReason?: string;
}

export interface LlmStreamToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  argumentsDelta: string;
  argumentsSoFar: string;
}

export interface LlmStreamCallbacks {
  onContentDelta?: (delta: string) => void;
  onToolCallDelta?: (update: LlmStreamToolCallDelta) => void;
}

export interface LlmProvider {
  readonly providerName: string;
  readonly modelName?: string;
  /** native: OpenAI `tools` field; prompted: tools described in the prompt. */
  readonly toolMode?: 'native' | 'prompted';
  isConfigured(): boolean;
  complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse>;
  completeStream?(
    request: LlmCompletionRequest,
    callbacks?: LlmStreamCallbacks,
  ): Promise<LlmCompletionResponse>;
}
