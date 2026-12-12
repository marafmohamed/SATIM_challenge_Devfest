import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';
import type {
  AgentAction,
  AgentContext,
  AgentLocale,
  AgentRunResult,
  AgentRunState,
  AgentSkill,
  AgentToolResult,
  AgentTurn,
} from '../../common/agent/agent.contract';
import { algiersDate } from '../../common/algiers-time';
import { getAppReferenceTime } from '../../db/dataset-mapping';
import type { AuthenticatedUser, TenantScope } from '../auth/auth.types';
import {
  LLM_PROVIDER,
  type LlmMessage,
  type LlmProvider,
  type LlmToolCall,
} from '../ai-assistant/llm-provider.interface';
import { extractPartialJsonStrings } from '../ai-assistant/json-stream-extractor';
import { extractJsonToolCalls, parseJsonObject } from '../ai-assistant/tool-call-parser';
import { buildHarnessPrompt, HARNESS_VERSION } from './agent.harness';
import { AgentRegistry, FINISH_TOOL, type RegisteredTool } from './agent.registry';
import { AgentRunsRepository } from './agent-runs.repository';
import {
  assertAiRateLimit,
  inspectUserInput,
  sanitizeAssistantReply,
  sanitizeControlTokens,
  sanitizeUntrustedData,
} from './prompt-guard';

export type AgentStreamEvent =
  | { type: 'status'; phase: 'analyzing' | 'writing' }
  | { type: 'tool_start'; id: string; tool: string }
  | {
      type: 'tool_end';
      id: string;
      tool: string;
      status: 'ok' | 'invalid' | 'denied' | 'error';
      summary: string;
      durationMs: number;
    }
  | { type: 'sources'; sources: { id: string; title: string }[] }
  | { type: 'reply_delta'; delta: string }
  | { type: 'reply_reset' }
  | { type: 'done'; result: AgentRunResult & { durationMs: number } }
  | { type: 'error'; code: string; message: string };

export type AgentStreamEmitter = (event: AgentStreamEvent) => void;

export interface AgentRunRequest {
  skill: string;
  message: string;
  locale: AgentLocale;
  context?: Record<string, unknown>;
  /** Earlier turns of a short conversation, oldest first. */
  history?: AgentTurn[];
  clientRequestId?: string;
}

const MAX_STEPS_CAP = 8;
const MAX_CALLS_PER_STEP = 3;
const MAX_HISTORY_TURNS = 12;
const TOOL_TIMEOUT_MS = 10_000;
const TOOL_MESSAGE_LIMIT = 4000;
const TOOL_CALL_REMINDER =
  'Send that again as a tool call with the right fields (use finish for your reply). Do not mention this request.';

function readRunTimeout(): number {
  const value = Number(process.env.AGENT_RUN_TIMEOUT_MS);
  return Number.isFinite(value) && value >= 5000 ? value : 50_000;
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw || '{}');
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Tool timed out.')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function safeMessage(error: unknown): string {
  return error instanceof HttpException || error instanceof Error ? error.message : 'Unknown error';
}

/**
 * Runs a skill: LLM ↔ tools loop with guardrails (role and tenant checks,
 * zod-validated arguments, write budget, timeouts, idempotency, audit log).
 */
@Injectable()
export class AgentRunner {
  private readonly logger = new Logger(AgentRunner.name);
  private readonly inFlight = new Set<string>();

  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly registry: AgentRegistry,
    private readonly runs: AgentRunsRepository,
  ) {}

  isEnabled(): boolean {
    return process.env.AI_ASSISTANT_ENABLED === 'true' && process.env.AI_AGENT_ENABLED === 'true';
  }

  status(user: AuthenticatedUser) {
    return {
      enabled: this.isEnabled(),
      configured: this.llm.isConfigured(),
      provider: this.llm.providerName,
      model: this.llm.modelName,
      toolMode: this.llm.toolMode,
      writePolicy: 'declarations-only-pending-human-approval',
      skills: this.registry
        .skillsFor(user.role)
        .map((skill) => ({ id: skill.id, description: skill.description })),
    };
  }

  async run(
    request: AgentRunRequest,
    user: AuthenticatedUser,
    scope: TenantScope,
    clientSignal?: AbortSignal,
    emit?: AgentStreamEmitter,
  ): Promise<AgentRunResult> {
    if (!this.isEnabled()) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        error: 'AI Agent Disabled',
        message: 'The AI agent is disabled. Core platform operations remain fully available.',
      });
    }
    if (!this.llm.isConfigured()) {
      throw new ServiceUnavailableException('The AI agent model is not configured.');
    }

    const skill = this.registry.getSkill(request.skill);
    if (!skill) throw new NotFoundException(`Unknown agent skill "${request.skill}".`);
    if (!skill.allowedRoles.includes(user.role)) {
      throw new ForbiddenException(`Role ${user.role} cannot use the "${skill.id}" skill.`);
    }
    const context = skill.contextSchema.safeParse(request.context ?? {});
    if (!context.success) {
      throw new BadRequestException({
        message: 'Invalid skill context.',
        fields: z.flattenError(context.error).fieldErrors,
      });
    }

    assertAiRateLimit(`agent:${user.email}`, request.locale);

    if (request.clientRequestId) {
      const prior = await this.runs.findByClientRequest(user.email, request.clientRequestId);
      if (prior) {
        const replayed = this.replay(prior.status, prior.result);
        emit?.({ type: 'done', result: { ...replayed, durationMs: 0 } });
        return replayed;
      }
    }
    if (this.inFlight.has(user.email)) {
      throw new HttpException('Another agent run is already in progress.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const guard = inspectUserInput(request.message, request.locale);

    this.inFlight.add(user.email);
    try {
      const run = await this.runs.start({
        skill: skill.id,
        userEmail: user.email,
        userRole: user.role,
        bankId: user.bankId,
        clientRequestId: request.clientRequestId,
        locale: request.locale,
        input: guard.auditInput,
        context: context.data as Record<string, unknown>,
        provider: this.llm.providerName,
        model: this.llm.modelName,
        promptVersion: `${HARNESS_VERSION}+${skill.promptVersion}`,
      });
      if (!run) {
        const prior = await this.runs.findByClientRequest(user.email, request.clientRequestId!);
        const replayed = this.replay(prior?.status, prior?.result);
        emit?.({ type: 'done', result: { ...replayed, durationMs: 0 } });
        return replayed;
      }

      if (guard.blocked && guard.reply) {
        const blockedResult: AgentRunResult = {
          runId: run.id,
          skill: skill.id,
          status: 'answered',
          reply: guard.reply,
          actions: [],
          records: {},
          requiresHumanApproval: false,
          provider: this.llm.providerName,
          model: this.llm.modelName,
        };
        await this.runs.finish(run.id, {
          status: 'answered',
          steps: [{ step: 'guard', blocked: true, reason: guard.reason }],
          result: blockedResult as unknown as Record<string, unknown>,
          provider: this.llm.providerName,
          model: this.llm.modelName,
          durationMs: 0,
        });
        emit?.({ type: 'reply_delta', delta: guard.reply });
        emit?.({ type: 'done', result: { ...blockedResult, durationMs: 0 } });
        return blockedResult;
      }

      const sanitizedRequest: AgentRunRequest = {
        ...request,
        message: guard.sanitizedInput || request.message,
        history: (request.history ?? [])
          .slice(-MAX_HISTORY_TURNS)
          .map((turn) => ({
            role: turn.role,
            content: sanitizeControlTokens(turn.content),
          }))
          .filter((turn) => Boolean(turn.content)),
      };
      return await this.execute(run.id, skill, sanitizedRequest, context.data, user, scope, clientSignal, emit);
    } finally {
      this.inFlight.delete(user.email);
    }
  }

  private replay(status: string | undefined, result: unknown): AgentRunResult {
    if (status === 'running' || !result) {
      throw new ConflictException('This request is still being processed.');
    }
    return result as AgentRunResult;
  }

  private async execute(
    runId: string,
    skill: AgentSkill,
    request: AgentRunRequest,
    skillContext: unknown,
    user: AuthenticatedUser,
    scope: TenantScope,
    clientSignal?: AbortSignal,
    emit?: AgentStreamEmitter,
  ): Promise<AgentRunResult> {
    const startedAt = Date.now();
    const now = getAppReferenceTime();
    const deadline = AbortSignal.any([
      AbortSignal.timeout(readRunTimeout()),
      ...(clientSignal ? [clientSignal] : []),
    ]);
    const history = request.history ?? [];
    const ctx: AgentContext = {
      runId,
      skillId: skill.id,
      user,
      tenantScope: scope,
      locale: request.locale,
      input: request.message,
      history,
      userText: [...history.filter((turn) => turn.role === 'user').map((turn) => turn.content), request.message].join('\n'),
      now,
      today: algiersDate(now),
      skillContext: sanitizeUntrustedData(skillContext as Record<string, unknown>),
      signal: deadline,
    };

    const tools = skill.toolNames
      .map((name) => this.registry.getTool(name))
      .filter((entry): entry is RegisteredTool => Boolean(entry))
      .filter((entry) => entry.tool.allowedRoles.includes(user.role));
    const specs = [...tools.map((entry) => entry.spec), this.registry.getFinishSpec(skill.id)!];
    const specNames = specs.map((spec) => spec.name);

    const messages: LlmMessage[] = [
      { role: 'system', content: `${buildHarnessPrompt(ctx)}\n\n${skill.buildSystemPrompt(ctx, ctx.skillContext)}` },
      // Earlier replies are replayed as `finish` calls, so the model keeps answering through tools.
      ...history.flatMap((turn, index): LlmMessage[] =>
        turn.role === 'user'
          ? [{ role: 'user', content: turn.content }]
          : [
              {
                role: 'assistant',
                content: '',
                toolCalls: [{ id: `call_history_${index}`, name: FINISH_TOOL, arguments: JSON.stringify({ reply: turn.content }) }],
              },
              { role: 'tool', toolCallId: `call_history_${index}`, name: FINISH_TOOL, content: '{"ok":true,"summary":"Reply shown to the user."}' },
            ],
      ),
      { role: 'user', content: request.message },
    ];
    const state: AgentRunState = { actions: [], records: {}, writes: 0, lastInvalidArgs: {} };
    const steps: Record<string, unknown>[] = history.length ? [{ step: 'history', turns: history }] : [];
    let provider = this.llm.providerName;
    let model = this.llm.modelName;

    try {
      let finished = false;
      let reminded = false;
      let finishChecked = false;
      const maxSteps = Math.min(skill.maxSteps, MAX_STEPS_CAP);
      for (let step = 0; step < maxSteps && !finished; step += 1) {
        const startedStep = Date.now();
        emit?.({ type: 'status', phase: 'analyzing' });

        let emittedReplyLen = 0;
        let streamedAnyReply = false;
        let finishCallIndex: number | null = null;
        let writingNotified = false;
        let plainTextBuffer = '';

        const llmRequest = {
          messages,
          tools: specs,
          // `auto`, not `required`: on vLLM, `required` is several times slower and less accurate.
          toolChoice: 'auto' as const,
          temperature: 0.1,
          maxTokens: 1200,
          signal: deadline,
        };

        const completion =
          emit && this.llm.completeStream
            ? await this.llm.completeStream(llmRequest, {
                onToolCallDelta: (update) => {
                  if (update.name === FINISH_TOOL) {
                    finishCallIndex = update.index;
                  }
                  if (finishCallIndex === update.index) {
                    if (!writingNotified) {
                      writingNotified = true;
                      emit({ type: 'status', phase: 'writing' });
                    }
                    const partial = extractPartialJsonStrings(update.argumentsSoFar, ['reply'] as const);
                    const replySoFar = partial.reply ?? '';
                    if (replySoFar.length > emittedReplyLen) {
                      const delta = replySoFar.slice(emittedReplyLen);
                      emittedReplyLen = replySoFar.length;
                      streamedAnyReply = true;
                      emit({ type: 'reply_delta', delta });
                    }
                  }
                },
                onContentDelta: (delta) => {
                  plainTextBuffer += delta;
                  // Only stream plain text if it is clearly prose, not a JSON/XML tool call.
                  const trimmed = plainTextBuffer.trimStart();
                  if (trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('<') || trimmed.startsWith('```')) {
                    return;
                  }
                  if (!writingNotified) {
                    writingNotified = true;
                    emit({ type: 'status', phase: 'writing' });
                  }
                  if (plainTextBuffer.length > emittedReplyLen) {
                    const chunk = plainTextBuffer.slice(emittedReplyLen);
                    emittedReplyLen = plainTextBuffer.length;
                    streamedAnyReply = true;
                    emit({ type: 'reply_delta', delta: chunk });
                  }
                },
              })
            : await this.llm.complete(llmRequest);

        provider = completion.provider;
        model = completion.model;

        let calls: LlmToolCall[] = completion.toolCalls ?? [];
        if (!calls.length) calls = extractJsonToolCalls(completion.content, specNames);
        if (!calls.length) {
          const bare = parseJsonObject(completion.content);
          if (bare && skill.finishSchema.safeParse(bare).success) {
            calls = [{ id: `call_finish_${step}`, name: FINISH_TOOL, arguments: JSON.stringify(bare) }];
          }
        }

        steps.push({
          step,
          finishReason: completion.finishReason,
          toolCalls: calls.map((call) => ({ name: call.name, arguments: parseArgs(call.arguments) })),
          contentPreview: completion.content.slice(0, 300),
          ms: Date.now() - startedStep,
        });

        if (!calls.length) {
          state.finalText = completion.content;
          // Free text bypasses the structured reply: ask once for a tool call.
          if (!reminded && step + 1 < maxSteps) {
            reminded = true;
            if (streamedAnyReply) emit?.({ type: 'reply_reset' });
            messages.push({ role: 'assistant', content: completion.content });
            messages.push({ role: 'user', content: TOOL_CALL_REMINDER });
            continue;
          }
          break;
        }

        messages.push({ role: 'assistant', content: completion.content, toolCalls: calls });
        for (const [index, call] of calls.entries()) {
          let result: AgentToolResult;
          if (index >= MAX_CALLS_PER_STEP) {
            result = { ok: false, summary: 'Skipped: too many tool calls in one turn.', error: { code: 'error', message: 'Too many tool calls.' } };
          } else if (call.name === FINISH_TOOL) {
            const args = parseArgs(call.arguments);
            // A skill may send the model back once, e.g. when it claims an action it did not take.
            const sendBack = !finishChecked && step + 1 < maxSteps ? skill.checkFinish?.(args, state, ctx) ?? null : null;
            if (sendBack) {
              finishChecked = true;
              if (streamedAnyReply) emit?.({ type: 'reply_reset' });
              steps.push({ step: 'finish-check', message: sendBack });
              result = { ok: false, summary: sendBack, error: { code: 'invalid_args', message: sendBack } };
            } else {
              finished = true;
              const parsed = skill.finishSchema.safeParse(args);
              if (parsed.success) state.finish = parsed.data;
              else state.lastInvalidArgs[FINISH_TOOL] = args;
              result = { ok: true, summary: 'Run finished.' };
            }
          } else {
            const toolStart = Date.now();
            emit?.({ type: 'tool_start', id: call.id, tool: call.name });
            result = await this.callTool(call, skill, tools, state, ctx);
            const toolAction = state.actions[state.actions.length - 1];
            emit?.({
              type: 'tool_end',
              id: call.id,
              tool: call.name,
              status: toolAction?.status ?? (result.ok ? 'ok' : 'error'),
              summary: result.summary,
              durationMs: Date.now() - toolStart,
            });
            if (call.name === 'knowledge_search' && result.ok && Array.isArray(result.data)) {
              const seen = new Map<string, string>();
              for (const row of result.data as Array<{ source?: unknown; title?: unknown }>) {
                if (typeof row?.source === 'string' && typeof row?.title === 'string') {
                  seen.set(row.source, row.title);
                }
              }
              if (seen.size) {
                emit?.({
                  type: 'sources',
                  sources: [...seen.entries()].map(([id, title]) => ({ id, title })),
                });
              }
            }
          }
          const sanitizedPayload = sanitizeUntrustedData({
            ok: result.ok,
            summary: result.summary,
            data: result.data,
            error: result.error,
          });
          const payloadJson = JSON.stringify(sanitizedPayload).slice(0, TOOL_MESSAGE_LIMIT);
          messages.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: call.name === FINISH_TOOL ? payloadJson : `<untrusted_data>\n${payloadJson}\n</untrusted_data>`,
          });
        }

        if (skill.stopAfterWrite && state.writes > 0) finished = true;
      }

      const fallback = state.writes === 0 ? skill.fallbackToolCall?.(state, ctx) : null;
      if (fallback) {
        const call: LlmToolCall = {
          id: 'call_server_fallback',
          name: fallback.name,
          arguments: JSON.stringify(fallback.arguments),
        };
        steps.push({ step: 'server-fallback', toolCalls: [{ name: call.name, arguments: fallback.arguments }] });
        const toolStart = Date.now();
        emit?.({ type: 'tool_start', id: call.id, tool: call.name });
        const fallbackResult = await this.callTool(call, skill, tools, state, ctx);
        emit?.({
          type: 'tool_end',
          id: call.id,
          tool: call.name,
          status: fallbackResult.ok ? 'ok' : 'error',
          summary: fallbackResult.summary,
          durationMs: Date.now() - toolStart,
        });
      }
    } catch (error) {
      // A write that already succeeded still counts; otherwise the run failed.
      if (state.writes === 0) {
        this.logger.warn(`Agent run ${runId} failed: ${safeMessage(error)}`);
        const durationMs = Date.now() - startedAt;
        const failed: AgentRunResult = {
          runId,
          skill: skill.id,
          status: 'failed',
          reply:
            request.locale === 'fr'
              ? "L'agent IA est indisponible pour le moment."
              : 'The AI agent is unavailable right now.',
          actions: state.actions,
          records: state.records,
          requiresHumanApproval: false,
          provider,
          model,
        };
        await this.runs.finish(runId, {
          status: 'failed',
          steps,
          result: failed as unknown as Record<string, unknown>,
          provider,
          model,
          error: safeMessage(error).slice(0, 500),
          durationMs,
        });
        emit?.({ type: 'done', result: { ...failed, durationMs } });
        return failed;
      }
    }

    const outcome = skill.finalize(state, ctx);
    const sanitizedReply = sanitizeAssistantReply(outcome.reply, ctx.locale);
    const durationMs = Date.now() - startedAt;
    const result: AgentRunResult = {
      runId,
      skill: skill.id,
      ...outcome,
      reply: sanitizedReply || outcome.reply,
      actions: state.actions,
      records: state.records,
      requiresHumanApproval: state.writes > 0,
      provider,
      model,
    };
    await this.runs.finish(runId, {
      status: outcome.status,
      steps,
      result: result as unknown as Record<string, unknown>,
      provider,
      model,
      durationMs,
    });
    emit?.({ type: 'done', result: { ...result, durationMs } });
    return result;
  }

  private async callTool(
    call: LlmToolCall,
    skill: AgentSkill,
    tools: RegisteredTool[],
    state: AgentRunState,
    ctx: AgentContext,
  ): Promise<AgentToolResult> {
    const args = parseArgs(call.arguments);
    const record = (action: Omit<AgentAction, 'tool' | 'args'>, tool = call.name) =>
      state.actions.push({ tool, args, ...action });

    const entry = tools.find((candidate) => candidate.tool.name === call.name);
    if (!entry) {
      const summary = `Tool "${call.name}" is not available in this skill.`;
      record({ kind: 'read', status: 'denied', summary });
      return { ok: false, summary, error: { code: 'forbidden', message: summary } };
    }
    const { tool } = entry;

    if (tool.kind === 'write' && state.writes >= skill.maxWrites) {
      const summary = 'Write limit reached for this run.';
      record({ kind: tool.kind, status: 'denied', summary });
      return { ok: false, summary, error: { code: 'forbidden', message: summary } };
    }

    const parsed = tool.inputSchema.safeParse(args);
    if (!parsed.success) {
      state.lastInvalidArgs[tool.name] = args;
      const fields = Object.keys(z.flattenError(parsed.error).fieldErrors);
      const summary = `Invalid arguments${fields.length ? `: ${fields.join(', ')}` : ''}.`;
      record({ kind: tool.kind, status: 'invalid', summary });
      return { ok: false, summary, error: { code: 'invalid_args', message: z.prettifyError(parsed.error), fields } };
    }

    const refusal = skill.validateToolCall?.(tool.name, parsed.data as Record<string, unknown>, ctx);
    if (refusal) {
      state.lastInvalidArgs[tool.name] = args;
      record({ kind: tool.kind, status: 'invalid', summary: refusal });
      return { ok: false, summary: refusal, error: { code: 'invalid_args', message: refusal } };
    }

    let result: AgentToolResult;
    try {
      result = await withTimeout(tool.execute(parsed.data, ctx), TOOL_TIMEOUT_MS);
    } catch (error) {
      this.logger.warn(`Agent tool ${tool.name} failed: ${safeMessage(error)}`);
      result = { ok: false, summary: 'The tool failed.', error: { code: 'error', message: 'The tool failed.' } };
    }

    if (!result.ok && result.error?.code === 'invalid_args') state.lastInvalidArgs[tool.name] = args;
    if (result.ok && tool.kind === 'write') state.writes += 1;
    if (result.ok && result.record) (state.records[result.record.type] ??= []).push(result.record.value);
    record({
      kind: tool.kind,
      status: result.ok
        ? 'ok'
        : result.error?.code === 'invalid_args'
          ? 'invalid'
          : result.error?.code === 'forbidden'
            ? 'denied'
            : 'error',
      summary: result.summary,
      recordId: result.record?.id,
    });
    return result;
  }
}
