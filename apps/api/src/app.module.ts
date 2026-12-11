import { Module } from '@nestjs/common';
import { DatabaseModule } from './db/database.module';
import { AiAssistantModule } from './modules/ai-assistant/ai-assistant.module';
import { AuthModule } from './modules/auth/auth.module';
import { HealthModule } from './modules/health/health.module';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    HealthModule,
    // Strictly decoupled: removing AiAssistantModule leaves all core routes intact.
    AiAssistantModule,
  ],
})
export class AppModule {}
