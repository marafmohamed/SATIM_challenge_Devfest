import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { AgentRunner } from './agent.runner';
import { AgentRunsRepository } from './agent-runs.repository';
import { algiersJsonReplacer } from '../../common/algiers-time';

const RunAgentSchema = z.object({
  skill: z.string().min(1).max(64),
  message: z.string().trim().min(1).max(1200),
  locale: z.enum(['en', 'fr']).default('en'),
  context: z.record(z.string(), z.unknown()).optional(),
  /** Short conversation so far (oldest first); lets the user answer the agent's question. */
  history: z
    .array(z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string().trim().min(1).max(1200),
    }))
    .max(20)
    .optional(),
  clientRequestId: z.string().min(8).max(64).optional(),
});
type RunAgentBody = z.output<typeof RunAgentSchema>;

const uuid = z.uuid();

/** Generic agent endpoint: every page runs its own skill through `POST /api/agent/runs`. */
@Controller('agent')
@UseGuards(AuthGuard)
export class AgentController {
  constructor(
    private readonly runner: AgentRunner,
    private readonly runs: AgentRunsRepository,
  ) {}

  @Get('status')
  status(@Req() request: AuthenticatedRequest) {
    return this.runner.status(request.user!);
  }

  @Post('runs')
  @HttpCode(200)
  run(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Body(new ZodValidationPipe(RunAgentSchema)) body: RunAgentBody,
  ) {
    // Stop the run (before any further write) if the caller disconnects.
    const disconnect = new AbortController();
    response.on('close', () => {
      if (!response.writableEnded) disconnect.abort();
    });
    return this.runner.run(body, request.user!, request.tenantScope!, disconnect.signal);
  }

  /**
   * Server-Sent Events stream of an agent run: emits live tool steps,
   * knowledge sources, token-by-token reply deltas, and the final `done` payload.
   */
  @Post('runs/stream')
  async runStream(
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
    @Body(new ZodValidationPipe(RunAgentSchema)) body: RunAgentBody,
  ) {
    const disconnect = new AbortController();
    response.on('close', () => {
      if (!response.writableEnded) disconnect.abort();
    });

    let headersSent = false;
    const ensureSseHeaders = () => {
      if (headersSent) return;
      headersSent = true;
      response.status(200);
      response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      response.setHeader('Cache-Control', 'no-cache, no-transform');
      response.setHeader('Connection', 'keep-alive');
      response.setHeader('X-Accel-Buffering', 'no');
      response.flushHeaders?.();
    };

    const writeEvent = (event: string, data: unknown) => {
      if (response.writableEnded || disconnect.signal.aborted) return;
      ensureSseHeaders();
      response.write(`event: ${event}\ndata: ${JSON.stringify(data, algiersJsonReplacer)}\n\n`);
    };

    try {
      await this.runner.run(body, request.user!, request.tenantScope!, disconnect.signal, (ev) => {
        writeEvent(ev.type, ev);
      });
    } catch (error) {
      if (!headersSent) {
        const status = error instanceof HttpException ? error.getStatus() : 500;
        const payload =
          error instanceof HttpException
            ? error.getResponse()
            : { statusCode: 500, message: 'Agent stream failed.' };
        response.status(status).json(typeof payload === 'string' ? { statusCode: status, message: payload } : payload);
        return;
      }
      const message = error instanceof Error ? error.message : 'Agent stream failed.';
      writeEvent('error', { type: 'error', code: 'stream_error', message });
    } finally {
      if (!response.writableEnded) response.end();
    }
  }

  @Get('runs/:id')
  async getRun(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    const user = request.user!;
    const run = uuid.safeParse(id).success ? await this.runs.findById(id) : null;
    if (!run || (run.userEmail !== user.email && user.role !== 'OPERATOR' && user.role !== 'SATIM_ADMIN')) {
      throw new NotFoundException('Agent run not found.');
    }
    return run;
  }
}
