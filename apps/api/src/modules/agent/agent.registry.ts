import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { z } from 'zod';
import type { AgentSkill, AgentTool } from '../../common/agent/agent.contract';
import { AgentSkillProvider, AgentToolProvider } from '../../common/agent/agent.decorators';
import type { UserRole } from '../../db/schema';
import type { LlmToolSpec } from '../ai-assistant/llm-provider.interface';

/** Name of the built-in tool every skill uses to end a run without a write. */
export const FINISH_TOOL = 'finish';
const TOOL_NAME = /^[a-z][a-z0-9_]{2,63}$/;

export function toToolSpec(name: string, description: string, schema: z.ZodType): LlmToolSpec {
  const parameters = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>;
  delete parameters.$schema;
  return { name, description, parameters };
}

export interface RegisteredTool {
  tool: AgentTool;
  spec: LlmToolSpec;
}

/**
 * Discovers agent tools and skills declared by feature modules with
 * `@AgentToolProvider()` / `@AgentSkillProvider()`. Feature modules never
 * import the agent module.
 */
@Injectable()
export class AgentRegistry implements OnApplicationBootstrap {
  private readonly logger = new Logger(AgentRegistry.name);
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly skills = new Map<string, { skill: AgentSkill; finishSpec: LlmToolSpec }>();

  constructor(private readonly discovery: DiscoveryService) {}

  onApplicationBootstrap(): void {
    for (const wrapper of this.discovery.getProviders({ metadataKey: AgentToolProvider.KEY })) {
      const tool = wrapper.instance as AgentTool | undefined;
      if (!tool) continue;
      if (!TOOL_NAME.test(tool.name) || tool.name === FINISH_TOOL) {
        throw new Error(`Invalid agent tool name "${tool.name}".`);
      }
      if (this.tools.has(tool.name)) throw new Error(`Duplicate agent tool "${tool.name}".`);
      this.tools.set(tool.name, {
        tool,
        spec: toToolSpec(tool.name, tool.description, tool.inputSchema),
      });
    }

    for (const wrapper of this.discovery.getProviders({ metadataKey: AgentSkillProvider.KEY })) {
      const skill = wrapper.instance as AgentSkill | undefined;
      if (!skill) continue;
      if (this.skills.has(skill.id)) throw new Error(`Duplicate agent skill "${skill.id}".`);
      const unknown = skill.toolNames.filter((name) => !this.tools.has(name));
      if (unknown.length) {
        throw new Error(`Agent skill "${skill.id}" references unknown tools: ${unknown.join(', ')}.`);
      }
      this.skills.set(skill.id, {
        skill,
        finishSpec: toToolSpec(FINISH_TOOL, skill.finishDescription, skill.finishSchema),
      });
    }

    this.logger.log(`Agent registry ready: ${this.tools.size} tool(s), ${this.skills.size} skill(s).`);
  }

  getSkill(id: string): AgentSkill | undefined {
    return this.skills.get(id)?.skill;
  }

  getFinishSpec(id: string): LlmToolSpec | undefined {
    return this.skills.get(id)?.finishSpec;
  }

  getTool(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  skillsFor(role: UserRole): AgentSkill[] {
    return [...this.skills.values()]
      .map((entry) => entry.skill)
      .filter((skill) => skill.allowedRoles.includes(role));
  }
}
