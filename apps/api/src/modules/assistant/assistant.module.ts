import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { EventsModule } from '../events/events.module';
import { ForecastsModule } from '../forecasts/forecasts.module';
import {
  AlertsActiveTool,
  AssistantDataAccess,
  CapacityOutlookTool,
  EventImpactTool,
  EventsSearchTool,
  ForecastOverviewTool,
  KnowledgeSearchTool,
  ModelQualityTool,
} from './assistant.agent-tools';
import { AssistantChatSkill } from './assistant-chat.skill';
import { KnowledgeService } from './knowledge.service';

/**
 * The navbar "Ask AI" assistant: one agent skill (`assistant.chat`), its
 * read-only tools and the knowledge base (`apps/api/knowledge/*.md`).
 * Tools read live forecasts, alerts, events and backtest metrics through the
 * core read services (the assistant depends on core, never the reverse).
 * Inert unless the agent module is loaded and enabled.
 */
@Module({
  imports: [EventsModule, ForecastsModule, AlertsModule],
  providers: [
    KnowledgeService,
    AssistantDataAccess,
    ForecastOverviewTool,
    AlertsActiveTool,
    EventImpactTool,
    ModelQualityTool,
    CapacityOutlookTool,
    EventsSearchTool,
    KnowledgeSearchTool,
    AssistantChatSkill,
  ],
  exports: [KnowledgeService],
})
export class AssistantModule {}
