import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { AiAssistantModule } from '../ai-assistant/ai-assistant.module';
import { AgentController } from './agent.controller';
import { AgentRegistry } from './agent.registry';
import { AgentRunner } from './agent.runner';
import { AgentRunsRepository } from './agent-runs.repository';

/**
 * Generic AI agent platform (gated by AI_AGENT_ENABLED). Tools and skills
 * live in feature modules and are discovered at boot. Removing this module
 * leaves every core route intact.
 */
@Module({
  imports: [DiscoveryModule, AiAssistantModule],
  controllers: [AgentController],
  providers: [AgentRegistry, AgentRunner, AgentRunsRepository],
})
export class AgentModule {}
