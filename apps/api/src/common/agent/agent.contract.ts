import type { z } from 'zod';
import type { UserRole } from '../../db/schema';
import type { AuthenticatedUser, TenantScope } from '../../modules/auth/auth.types';

/**
 * Agent contract shared by every feature module.
 *
 * A feature exposes capabilities to the AI agent by declaring tools
 * (`@AgentToolProvider()`) and skills (`@AgentSkillProvider()`) in its own
 * module. The agent module discovers them at boot, so adding a use case
 * never requires editing the agent core.
 */

export type AgentLocale = 'en' | 'fr';

/** One earlier turn of a short conversation, sent back by the client. Untrusted. */
export interface AgentTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentContext {
  runId: string;
  skillId: string;
  user: AuthenticatedUser;
  tenantScope: TenantScope;
  locale: AgentLocale;
  /** The user's message for this run. */
  input: string;
  /** Earlier turns of the conversation (oldest first), possibly empty. */
  history: AgentTurn[];
  /** Everything the user wrote in this conversation (earlier turns and `input`), for deterministic checks. */
  userText: string;
  now: Date;
  /** Today's date in Africa/Algiers, `YYYY-MM-DD`. */
  today: string;
  /** Caller-supplied context, validated by the skill's `contextSchema`. */
  skillContext: Record<string, unknown>;
  signal: AbortSignal;
}

export type AgentToolErrorCode =
  | 'invalid_args'
  | 'forbidden'
  | 'conflict'
  | 'not_found'
  | 'error';

export interface AgentToolResult {
  ok: boolean;
  /** Short, human-readable outcome; shown in run actions and sent to the model. */
  summary: string;
  /** Compact JSON for the model. */
  data?: unknown;
  /** A record created or changed by the tool; surfaced in `records[type]`. */
  record?: { type: string; id: string; value: unknown };
  error?: { code: AgentToolErrorCode; message: string; fields?: string[] };
}

export interface AgentTool<S extends z.ZodType = z.ZodType> {
  /** snake_case, no dots (OpenAI function-name rules). */
  readonly name: string;
  readonly description: string;
  /** Write tools count against the skill's write budget. */
  readonly kind: 'read' | 'write';
  readonly allowedRoles: readonly UserRole[];
  /** No transforms/preprocess: it is converted to JSON Schema for the model. */
  readonly inputSchema: S;
  execute(args: z.output<S>, ctx: AgentContext): Promise<AgentToolResult>;
}

export type AgentActionStatus = 'ok' | 'invalid' | 'denied' | 'error';

export interface AgentAction {
  tool: string;
  kind: 'read' | 'write';
  status: AgentActionStatus;
  args: Record<string, unknown>;
  summary: string;
  recordId?: string;
}

export interface AgentRunState {
  actions: AgentAction[];
  records: Record<string, unknown[]>;
  writes: number;
  /** Validated arguments of the built-in `finish` tool, if called. */
  finish?: unknown;
  /** Assistant text from the last turn without tool calls. */
  finalText?: string;
  /** Last rejected arguments per tool, useful to build a partial draft. */
  lastInvalidArgs: Record<string, Record<string, unknown>>;
}

/**
 * completed: the task was done. proposed: a complete draft is ready for the
 * user to review, edit and submit (nothing was saved). needs_input: details are
 * missing. answered: the agent replied (question, explanation, refusal) without acting.
 */
export type AgentRunStatus = 'completed' | 'proposed' | 'needs_input' | 'answered' | 'failed';

/** App pages a reply can link to. The web builds the URL (and the bank-space variant). */
export const AGENT_PAGES = ['overview', 'forecasts', 'forecasts_breakdown', 'events', 'alerts', 'audit'] as const;
export type AgentPage = (typeof AGENT_PAGES)[number];

export interface AgentLink {
  page: AgentPage;
  /** Page filters (`channel`, `horizon`, `tab`, `status`, `event`, `focus`), validated by the skill. */
  params?: Record<string, string>;
}

export interface AgentSkillOutcome {
  status: AgentRunStatus;
  reply: string;
  missing?: string[];
  draft?: Record<string, unknown>;
  /** Pages the reply suggests opening (buttons in the UI). */
  links?: AgentLink[];
  /** Knowledge-base documents the reply is based on. */
  sources?: { id: string; title: string }[];
  /** `close`: the user cancelled the draft open next to the chat. */
  formAction?: 'close';
}

export interface AgentSkill<
  C extends z.ZodType = z.ZodType,
  F extends z.ZodType = z.ZodType,
> {
  /** Dotted ids are fine (`events.declare`); never sent to the model. */
  readonly id: string;
  readonly description: string;
  readonly allowedRoles: readonly UserRole[];
  readonly toolNames: readonly string[];
  /** Maximum LLM turns. */
  readonly maxSteps: number;
  /** Maximum successful write-tool calls per run. */
  readonly maxWrites: number;
  /** End the run right after a successful write. */
  readonly stopAfterWrite: boolean;
  readonly contextSchema: C;
  /** Arguments of the built-in `finish` tool for this skill. */
  readonly finishSchema: F;
  readonly finishDescription: string;
  readonly promptVersion: string;
  /** Task-specific prompt; the runner puts the shared harness prompt before it. */
  buildSystemPrompt(ctx: AgentContext, context: z.output<C>): string;
  /**
   * Optional deterministic policy checked before each (validated) tool call.
   * Return a reason to refuse the call; the model sees it as an invalid_args error.
   */
  validateToolCall?(toolName: string, args: Record<string, unknown>, ctx: AgentContext): string | null;
  /**
   * Optional: when the model stops without a successful write, propose one
   * deterministic tool call. It goes through every runner guard (role, schema,
   * write budget, `validateToolCall`).
   */
  fallbackToolCall?(state: AgentRunState, ctx: AgentContext): { name: string; arguments: Record<string, unknown> } | null;
  /**
   * Optional: checked when the model calls `finish`. Return an instruction to
   * send the model back once (for example, it claims an action no tool
   * performed); return null to accept the reply.
   */
  checkFinish?(args: Record<string, unknown>, state: AgentRunState, ctx: AgentContext): string | null;
  /** Deterministic outcome from what actually happened in the run. */
  finalize(state: AgentRunState, ctx: AgentContext): AgentSkillOutcome;
}

export interface AgentRunResult extends AgentSkillOutcome {
  runId: string;
  skill: string;
  actions: AgentAction[];
  records: Record<string, unknown[]>;
  /** True when a write landed in a state that still needs human approval. */
  requiresHumanApproval: boolean;
  provider: string;
  model?: string;
}
