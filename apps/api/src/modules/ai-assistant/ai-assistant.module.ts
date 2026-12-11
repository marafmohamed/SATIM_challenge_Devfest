import { Module } from '@nestjs/common';
import { AiAssistantController } from './ai-assistant.controller';
import { AiAssistantService } from './ai-assistant.service';
import { DisabledLlmProvider } from './disabled-llm.provider';
import { FeatherlessLlmProvider } from './featherless-llm.provider';
import { LLM_PROVIDER } from './llm-provider.interface';

@Module({
  controllers: [AiAssistantController],
  providers: [
    FeatherlessLlmProvider,
    DisabledLlmProvider,
    {
      provide: LLM_PROVIDER,
      inject: [FeatherlessLlmProvider, DisabledLlmProvider],
      useFactory: (
        featherless: FeatherlessLlmProvider,
        disabled: DisabledLlmProvider,
      ) => {
        return process.env.AI_ASSISTANT_ENABLED === 'true'
          ? featherless
          : disabled;
      },
    },
    AiAssistantService,
  ],
  exports: [AiAssistantService],
})
export class AiAssistantModule {}
