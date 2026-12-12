import { Module } from '@nestjs/common';
import { DatabaseModule } from './db/database.module';
import { AgentModule } from './modules/agent/agent.module';
import { AiAssistantModule } from './modules/ai-assistant/ai-assistant.module';
import { AssistantModule } from './modules/assistant/assistant.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { DemoModule } from './modules/demo/demo.module';
import { EventsModule } from './modules/events/events.module';
import { HealthModule } from './modules/health/health.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { TranscriptionModule } from './modules/transcription/transcription.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    AuditModule,
    DashboardModule,
    DemoModule,
    HealthModule,
    EventsModule,
    NotificationsModule,
    UsersModule,
    // Strictly decoupled: removing AiAssistantModule and AgentModule leaves all core routes intact.
    AiAssistantModule,
    AgentModule,
    AssistantModule,
    TranscriptionModule,
  ],
})
export class AppModule {}
