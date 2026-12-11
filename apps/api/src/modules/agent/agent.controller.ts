import {
  Body,
  Controller,
  Get,
  HttpCode,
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
