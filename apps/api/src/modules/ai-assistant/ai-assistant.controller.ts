import { Body, Controller, Get, HttpException, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import {
  AiAssistantService,
  type StructuredStreamEmitter,
  type SupportedLocale,
} from './ai-assistant.service';
import { algiersJsonReplacer } from '../../common/algiers-time';

@Controller('ai')
export class AiAssistantController {
  constructor(private readonly aiAssistant: AiAssistantService) {}

  @Get('status')
  status() {
    return this.aiAssistant.getStatus();
  }

  @Post('draft-event')
  @UseGuards(AuthGuard)
  draftEvent(@Body() body: { text?: string; locale?: SupportedLocale }) {
    return this.aiAssistant.draftEvent(body?.text ?? '', body?.locale ?? 'en');
  }

  @Post('summarize-alert')
  @UseGuards(AuthGuard)
  summarizeAlert(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.aiAssistant.summarizeAlert(body, request.tenantScope!, request.user?.email);
  }

  @Post('summarize-alert/stream')
  @UseGuards(AuthGuard)
  summarizeAlertStream(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ) {
    return this.pipeSse(response, (signal, emit) =>
      this.aiAssistant.summarizeAlert(body, request.tenantScope!, request.user?.email, signal, emit),
    );
  }

  @Post('analyze-alert-history')
  @UseGuards(AuthGuard)
  analyzeAlertHistory(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.aiAssistant.analyzeAlertHistory(body, request.tenantScope!, request.user?.email);
  }

  @Post('analyze-alert-history/stream')
  @UseGuards(AuthGuard)
  analyzeAlertHistoryStream(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ) {
    return this.pipeSse(response, (signal, emit) =>
      this.aiAssistant.analyzeAlertHistory(body, request.tenantScope!, request.user?.email, signal, emit),
    );
  }

  @Post('summarize-forecast')
  @UseGuards(AuthGuard)
  summarizeForecast(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.aiAssistant.summarizeForecast(body, request.tenantScope!, request.user?.email);
  }

  @Post('daily-brief')
  @UseGuards(AuthGuard)
  dailyBrief(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.aiAssistant.dailyBrief(body, request.tenantScope!);
  }

  @Post('ops-advice')
  @UseGuards(AuthGuard)
  opsAdvice(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.aiAssistant.opsAdvice(body, request.tenantScope!);
  }

  @Post('ask')
  @UseGuards(AuthGuard)
  ask(@Body() body: { question?: string; locale?: SupportedLocale }) {
    return this.aiAssistant.ask(body?.question ?? '', body?.locale ?? 'en');
  }

  private async pipeSse(
    response: Response,
    run: (signal: AbortSignal, emit: StructuredStreamEmitter) => Promise<unknown>,
  ) {
    const disconnect = new AbortController();
    response.on('close', () => {
      if (!response.writableEnded) disconnect.abort();
    });

    let headersSent = false;
    const ensureHeaders = () => {
      if (headersSent) return;
      headersSent = true;
      response.status(200);
      response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      response.setHeader('Cache-Control', 'no-cache, no-transform');
      response.setHeader('Connection', 'keep-alive');
      response.setHeader('X-Accel-Buffering', 'no');
      response.flushHeaders?.();
    };

    const emit: StructuredStreamEmitter = (event) => {
      if (response.writableEnded || disconnect.signal.aborted) return;
      ensureHeaders();
      response.write(`event: ${event.type}\ndata: ${JSON.stringify(event, algiersJsonReplacer)}\n\n`);
    };

    try {
      await run(disconnect.signal, emit);
    } catch (error) {
      if (!headersSent) {
        const status = error instanceof HttpException ? error.getStatus() : 500;
        const payload =
          error instanceof HttpException
            ? error.getResponse()
            : { statusCode: 500, message: 'AI stream failed.' };
        response.status(status).json(typeof payload === 'string' ? { statusCode: status, message: payload } : payload);
        return;
      }
      const message = error instanceof Error ? error.message : 'AI stream failed.';
      emit({ type: 'error', message });
    } finally {
      if (!response.writableEnded) response.end();
    }
  }
}
