import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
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
  summarizeAlert(@Body() body: { alertId?: string; locale?: SupportedLocale }) {
    return this.aiAssistant.summarizeAlert(
      body?.alertId ?? '',
      body?.locale ?? 'en',
    );
  }

  @Post('ask')
  @UseGuards(AuthGuard)
  ask(@Body() body: { question?: string; locale?: SupportedLocale }) {
    return this.aiAssistant.ask(body?.question ?? '', body?.locale ?? 'en');
  }
}
