import { DiscoveryService } from '@nestjs/core';

/**
 * Marks an injectable class implementing `AgentTool` so the agent module can
 * discover it. List the class in your feature module's `providers`.
 */
export const AgentToolProvider = DiscoveryService.createDecorator<void>();

/** Marks an injectable class implementing `AgentSkill`. */
export const AgentSkillProvider = DiscoveryService.createDecorator<void>();
