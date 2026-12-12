import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import {
  AiAssistantService,
  type SupportedLocale,
} from './ai-assistant.service';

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
    return this.aiAssistant.summarizeAlert(body, request.tenantScope!);
  }

  @Post('analyze-alert-history')
  @UseGuards(AuthGuard)
  analyzeAlertHistory(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.aiAssistant.analyzeAlertHistory(body, request.tenantScope!);
  }

  @Post('summarize-forecast')
  @UseGuards(AuthGuard)
  summarizeForecast(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.aiAssistant.summarizeForecast(body, request.tenantScope!);
  }

  @Post('daily-brief')
  @UseGuards(AuthGuard)
  dailyBrief(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.aiAssistant.dailyBrief(body, request.tenantScope!);
  }

  @Post('ask')
  @UseGuards(AuthGuard)
  ask(@Body() body: { question?: string; locale?: SupportedLocale }) {
    return this.aiAssistant.ask(body?.question ?? '', body?.locale ?? 'en');
  }
}
