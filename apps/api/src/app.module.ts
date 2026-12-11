import { Module } from '@nestjs/common';
import { DatabaseModule } from './db/database.module';
import { AgentModule } from './modules/agent/agent.module';
import { AiAssistantModule } from './modules/ai-assistant/ai-assistant.module';
import { AssistantModule } from './modules/assistant/assistant.module';
import { AuthModule } from './modules/auth/auth.module';
import { EventsModule } from './modules/events/events.module';
import { HealthModule } from './modules/health/health.module';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    HealthModule,
    EventsModule,
    // Strictly decoupled: removing AiAssistantModule and AgentModule leaves all core routes intact.
    AiAssistantModule,
    AgentModule,
    AssistantModule,
  ],
})
export class AppModule {}
