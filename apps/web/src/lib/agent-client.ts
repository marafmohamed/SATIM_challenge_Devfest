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
