import type { LlmToolCall } from './llm-provider.interface';

/**
 * Helpers for models that describe tool calls in text instead of the
 * OpenAI `tool_calls` field (prompted tool mode, or deployments without a
 * tool-call parser).
 */

const THINK_CLOSE = '</think>';

/** Removes reasoning blocks such as `<think>…</think>`, including unclosed ones. */
export function stripThinking(text: string): string {
  let out = text ?? '';
  const close = out.lastIndexOf(THINK_CLOSE);
  if (close !== -1) out = out.slice(close + THINK_CLOSE.length);
  return out.replace(/<think>[\s\S]*$/i, '').trim();
}

function stripFences(text: string): string {
  return text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1').trim();
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(stripFences(text));
  } catch {
    return undefined;
  }
}

let fallbackCounter = 0;
function nextCallId(): string {
  fallbackCounter = (fallbackCounter + 1) % 1_000_000;
  return `call_text_${Date.now().toString(36)}_${fallbackCounter}`;
}

function normalizeArguments(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim() ? value : '{}';
  }
  return JSON.stringify(value ?? {});
}

/** Reads `{name, arguments}`-like objects in the shapes models commonly emit. */
function readCallObject(value: unknown): LlmToolCall | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const fn = record.function;
  if (fn && typeof fn === 'object' && !Array.isArray(fn)) {
    return readCallObject(fn);
  }
  const name = record.name ?? record.tool ?? record.tool_name;
  if (typeof name !== 'string' || !name.trim()) return null;
  const args = record.arguments ?? record.args ?? record.parameters ?? record.input ?? {};
  return { id: nextCallId(), name: name.trim(), arguments: normalizeArguments(args) };
}

function readCalls(value: unknown): LlmToolCall[] {
  if (Array.isArray(value)) {
    return value.map(readCallObject).filter((call): call is LlmToolCall => call !== null);
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.tool_calls)) return readCalls(record.tool_calls);
    const call = readCallObject(value);
    return call ? [call] : [];
  }
  return [];
}

/** Extracts `<tool_call>{…}</tool_call>` blocks (Qwen / Hermes format). */
export function extractTaggedToolCalls(content: string): {
  calls: LlmToolCall[];
  rest: string;
} {
  const calls: LlmToolCall[] = [];
  const pattern = /<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/gi;
  const rest = content.replace(pattern, (_match, body: string) => {
    calls.push(...readCalls(parseJson(body)));
    return '';
  });
  return { calls, rest: rest.trim() };
}

/**
 * Last-resort parser: a JSON object (or array) in the assistant text that
 * names one of the allowed tools.
 */
export function extractJsonToolCalls(
  content: string,
  allowedNames: readonly string[],
): LlmToolCall[] {
  const text = stripFences(content);
  let parsed = parseJson(text);
  if (parsed === undefined) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end > start) parsed = parseJson(text.slice(start, end + 1));
  }
  return readCalls(parsed).filter((call) => allowedNames.includes(call.name));
}

/** Parses an object out of assistant text (code fences tolerated). */
export function parseJsonObject(content: string): Record<string, unknown> | null {
  const text = stripFences(content);
  let parsed = parseJson(text);
  if (parsed === undefined) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end > start) parsed = parseJson(text.slice(start, end + 1));
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}
