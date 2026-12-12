import { API_BASE_URL, requestDemoToken } from "@/lib/demo-accounts";

/**
 * Generic client for the backend AI agent (`POST /api/agent/runs`).
 * Every page reuses this with its own skill id; see docs/API_CONTRACT.md §5b.
 */

/**
 * `proposed`: a complete draft for the user to review, edit and submit (nothing saved).
 * `answered`: the agent replied (question, explanation, refusal) without acting.
 */
export type AgentRunStatus = "completed" | "proposed" | "needs_input" | "answered" | "failed";

/** One earlier turn of the conversation, oldest first. */
export interface AgentTurn {
  role: "user" | "assistant";
  content: string;
}

/** The server accepts at most 20 earlier turns (10 rounds); older turns are dropped, the form keeps the details. */
export const AGENT_HISTORY_LIMIT = 20;

export interface AgentAction {
  tool: string;
  kind: "read" | "write";
  status: "ok" | "invalid" | "denied" | "error";
  summary: string;
  recordId?: string;
}

/** App pages a reply can link to; `linkToHref` in `assistant-snapshot.ts` builds the URL. */
export type AgentPage = "overview" | "forecasts" | "forecasts_breakdown" | "events" | "alerts" | "audit";

export interface AgentLink {
  page: AgentPage;
  params?: Partial<Record<"channel" | "horizon" | "tab" | "status" | "event" | "focus", string>>;
}

export interface AgentRunResult<TDraft = Record<string, unknown>> {
  runId: string;
  skill: string;
  status: AgentRunStatus;
  /** Localized one- or two-sentence reply. */
  reply: string;
  missing?: string[];
  draft?: TDraft;
  actions: AgentAction[];
  /** Records the agent created or changed, keyed by type (e.g. `events`). */
  records: Record<string, unknown[]>;
  requiresHumanApproval: boolean;
  /** Pages worth opening next (buttons under the reply). */
  links?: AgentLink[];
  /** Knowledge-base documents the reply is based on. */
  sources?: { id: string; title: string }[];
  /** `close`: the user cancelled the draft open next to the chat. */
  formAction?: "close";
  provider: string;
  model?: string;
  durationMs?: number;
}

export type AgentStreamEvent<TDraft = Record<string, unknown>> =
  | { type: "status"; phase: "analyzing" | "writing" }
  | { type: "tool_start"; id: string; tool: string }
  | {
      type: "tool_end";
      id: string;
      tool: string;
      status: "ok" | "invalid" | "denied" | "error";
      summary: string;
      durationMs: number;
    }
  | { type: "sources"; sources: { id: string; title: string }[] }
  | { type: "reply_delta"; delta: string }
  | { type: "reply_reset" }
  | { type: "done"; result: AgentRunResult<TDraft> }
  | { type: "error"; code?: string; message: string };

/** Raised when the per-user AI rate limit is exceeded (HTTP 429). */
export class AgentRateLimitError extends Error {
  constructor(message = "Too many AI requests") {
    super(message);
    this.name = "AgentRateLimitError";
  }
}

/** The agent is disabled, unconfigured, or the skill does not exist. */
export class AgentUnavailableError extends Error {
  constructor(message = "The AI agent is unavailable") {
    super(message);
    this.name = "AgentUnavailableError";
  }
}

export async function runAgent<TDraft = Record<string, unknown>>({
  skill,
  message,
  locale,
  context,
  history,
  email,
  token,
  clientRequestId,
  signal,
}: {
  skill: string;
  message: string;
  locale: string;
  context?: Record<string, unknown>;
  /** Earlier turns, so the user can answer the agent's question or ask why. */
  history?: AgentTurn[];
  email: string;
  token: string | null;
  clientRequestId?: string;
  signal?: AbortSignal;
}): Promise<AgentRunResult<TDraft>> {
  const accessToken = token ?? await requestDemoToken(email, signal);
  const response = await fetch(`${API_BASE_URL}/agent/runs`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      skill,
      message,
      locale: locale === "fr" ? "fr" : "en",
      context,
      history: history?.length
        ? history
          .filter((turn) => turn.content.trim())
          .slice(-AGENT_HISTORY_LIMIT)
          .map((turn) => ({ role: turn.role, content: turn.content.trim().slice(0, 1200) }))
        : undefined,
      clientRequestId,
    }),
    signal,
  });

  if (response.status === 404 || response.status === 503) throw new AgentUnavailableError();
  if (response.status === 429) {
    const errBody = await response.json().catch(() => null) as { message?: string } | null;
    throw new AgentRateLimitError(errBody?.message);
  }
  if (!response.ok) throw new Error(`Agent run failed with status ${response.status}`);

  const data = await response.json() as Partial<AgentRunResult<TDraft>>;
  if (!data || typeof data.status !== "string" || typeof data.runId !== "string") {
    throw new Error("The agent returned an invalid response");
  }
  return {
    ...data,
    reply: typeof data.reply === "string" ? data.reply : "",
    actions: Array.isArray(data.actions) ? data.actions : [],
    records: data.records && typeof data.records === "object" ? data.records : {},
  } as AgentRunResult<TDraft>;
}

/** Shared SSE frame parser for `POST .../stream` endpoints. */
async function readSseStream(
  response: Response,
  onEvent: (eventName: string, data: unknown) => void,
): Promise<void> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const flushBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (!dataLines.length) return;
    try {
      const parsed: unknown = JSON.parse(dataLines.join("\n"));
      onEvent(eventName, parsed);
    } catch {
      // Ignore malformed keep-alive or partial frames.
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep = buffer.indexOf("\n\n");
      while (sep !== -1) {
        flushBlock(buffer.slice(0, sep));
        buffer = buffer.slice(sep + 2);
        sep = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) flushBlock(buffer);
  } finally {
    reader.releaseLock();
  }
}

/**
 * Streams an agent run over SSE (`POST /api/agent/runs/stream`), emitting live
 * tool steps, knowledge sources, and reply tokens before resolving with the
 * final `AgentRunResult`.
 */
export async function streamAgent<TDraft = Record<string, unknown>>({
  skill,
  message,
  locale,
  context,
  history,
  email,
  token,
  clientRequestId,
  signal,
  onEvent,
}: {
  skill: string;
  message: string;
  locale: string;
  context?: Record<string, unknown>;
  history?: AgentTurn[];
  email: string;
  token: string | null;
  clientRequestId?: string;
  signal?: AbortSignal;
  onEvent?: (event: AgentStreamEvent<TDraft>) => void;
}): Promise<AgentRunResult<TDraft>> {
  const accessToken = token ?? await requestDemoToken(email, signal);
  const response = await fetch(`${API_BASE_URL}/agent/runs/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      skill,
      message,
      locale: locale === "fr" ? "fr" : "en",
      context,
      history: history?.length
        ? history
            .filter((turn) => turn.content.trim())
            .slice(-AGENT_HISTORY_LIMIT)
            .map((turn) => ({ role: turn.role, content: turn.content.trim().slice(0, 1200) }))
        : undefined,
      clientRequestId,
    }),
    signal,
  });

  if (response.status === 404 || response.status === 503) throw new AgentUnavailableError();
  if (response.status === 429) {
    const errBody = await response.json().catch(() => null) as { message?: string } | null;
    throw new AgentRateLimitError(errBody?.message);
  }
  if (!response.ok) throw new Error(`Agent stream failed with status ${response.status}`);

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream")) {
    const data = await response.json() as AgentRunResult<TDraft>;
    onEvent?.({ type: "done", result: data });
    return data;
  }

  let finalResult: AgentRunResult<TDraft> | null = null;
  let streamError: string | null = null;

  await readSseStream(response, (_eventName, raw) => {
    const ev = raw as AgentStreamEvent<TDraft>;
    if (!ev || typeof ev !== "object" || typeof ev.type !== "string") return;
    onEvent?.(ev);
    if (ev.type === "done" && ev.result) {
      finalResult = {
        ...ev.result,
        reply: typeof ev.result.reply === "string" ? ev.result.reply : "",
        actions: Array.isArray(ev.result.actions) ? ev.result.actions : [],
        records: ev.result.records && typeof ev.result.records === "object" ? ev.result.records : {},
      };
    } else if (ev.type === "error") {
      streamError = ev.message || "Agent stream failed";
    }
  });

  if (streamError) throw new Error(streamError);
  if (!finalResult) throw new Error("Agent stream ended without a final response");
  return finalResult;
}

/**
 * Streams a structured JSON AI endpoint (`summarize-alert/stream` or
 * `analyze-alert-history/stream`), emitting partial field values as tokens arrive.
 */
export async function streamStructuredAi<TPayload extends Record<string, unknown>>({
  path,
  body,
  email,
  token,
  signal,
  onFieldDelta,
}: {
  path: string;
  body: Record<string, unknown>;
  email: string;
  token: string | null;
  signal?: AbortSignal;
  onFieldDelta?: (field: string, value: string) => void;
}): Promise<TPayload> {
  const accessToken = token ?? await requestDemoToken(email, signal);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
    signal,
  });
  if (response.status === 429) {
    const errBody = await response.json().catch(() => null) as { message?: string } | null;
    throw new AgentRateLimitError(errBody?.message);
  }
  if (!response.ok) throw new Error(`AI stream failed with status ${response.status}`);

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream")) {
    return (await response.json()) as TPayload;
  }

  let donePayload: TPayload | null = null;
  let streamError: string | null = null;

  await readSseStream(response, (_eventName, raw) => {
    const ev = raw as { type?: string; field?: string; value?: string; payload?: TPayload; message?: string };
    if (ev?.type === "field_delta" && typeof ev.field === "string" && typeof ev.value === "string") {
      onFieldDelta?.(ev.field, ev.value);
    } else if (ev?.type === "done" && ev.payload) {
      donePayload = ev.payload;
    } else if (ev?.type === "error") {
      streamError = ev.message || "AI stream failed";
    }
  });

  if (streamError) throw new Error(streamError);
  if (!donePayload) throw new Error("AI stream ended without a result");
  return donePayload;
}

/** One window scored by the timing check (`POST /api/events/timing-check`). */
export interface TimingWindowScore {
  startAt: string;
  endAt: string;
  /** Channel-hours flagged as expected volume peaks with the event in this window. */
  peakHours: number;
  /** Of those, the peaks the event itself would add. */
  newPeakHours: number;
  peakHoursByChannel: Record<string, number>;
  maxPeakScore: number;
  overlapping: string[];
  /** Strongest model reasons behind the window's peak hours (keys under `timing.reasons`). */
  reasons?: string[];
}

export interface TimingCheckResult {
  original: TimingWindowScore;
  suggestions: TimingWindowScore[];
  candidatesChecked: number;
  modelVersion: string;
  /** The served forecast model, or the built-in fallback when it is offline. */
  engine?: "model" | "fallback";
  hypothetical: true;
}

/**
 * Hypothetical what-if: would a nearby window carry fewer expected volume peaks?
 * Read-only on the server: nothing is stored and no alert is raised.
 */
export async function checkEventTiming({
  draft,
  email,
  token,
  signal,
}: {
  draft: {
    startAt: string;
    endAt: string;
    channels: string[];
    category: string;
    expectedImpact: string;
    confidence: string;
  };
  email: string;
  token: string | null;
  signal?: AbortSignal;
}): Promise<TimingCheckResult> {
  const accessToken = token ?? await requestDemoToken(email, signal);
  const response = await fetch(`${API_BASE_URL}/events/timing-check`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(draft),
    signal,
  });
  if (!response.ok) throw new Error(`Timing check failed with status ${response.status}`);
  const data = await response.json() as Partial<TimingCheckResult>;
  if (!data?.original || !Array.isArray(data.suggestions)) throw new Error("Invalid timing check response");
  return data as TimingCheckResult;
}
