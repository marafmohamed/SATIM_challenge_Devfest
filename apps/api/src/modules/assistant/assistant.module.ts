import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import {
  AlertsActiveTool,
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
 * Inert unless the agent module is loaded and enabled.
 */
@Module({
  imports: [EventsModule],
  providers: [
    KnowledgeService,
    ForecastOverviewTool,
    AlertsActiveTool,
    EventImpactTool,
    ModelQualityTool,
    EventsSearchTool,
    KnowledgeSearchTool,
    AssistantChatSkill,
  ],
  exports: [KnowledgeService],
})
export class AssistantModule {}
