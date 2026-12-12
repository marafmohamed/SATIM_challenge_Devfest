import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { EventsModule } from '../events/events.module';
import { ForecastsModule } from '../forecasts/forecasts.module';
import { AiAssistantController } from './ai-assistant.controller';
import { AiAssistantService } from './ai-assistant.service';
import { DisabledLlmProvider } from './disabled-llm.provider';
import { createLlmProviderFromEnv } from './llm-provider.factory';
import { LLM_PROVIDER } from './llm-provider.interface';

@Module({
  // Read-only access to stored alerts, forecasts and events for grounded summaries (AI depends on core, never the reverse).
  imports: [AlertsModule, ForecastsModule, EventsModule],
  controllers: [AiAssistantController],
  providers: [
    DisabledLlmProvider,
    {
      provide: LLM_PROVIDER,
      inject: [DisabledLlmProvider],
      // AI_PROVIDER selects AI Grid (default) or Featherless; both are OpenAI-compatible.
      useFactory: (disabled: DisabledLlmProvider) =>
        process.env.AI_ASSISTANT_ENABLED === 'true'
          ? createLlmProviderFromEnv()
          : disabled,
    },
    AiAssistantService,
  ],
  exports: [AiAssistantService, LLM_PROVIDER],
})
export class AiAssistantModule {}
