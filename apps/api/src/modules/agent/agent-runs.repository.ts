import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service';
import { agentRuns, type AgentRunRecord, type AgentRunStatus, type UserRole } from '../../db/schema';

export interface StartAgentRun {
  skill: string;
  userEmail: string;
  userRole: UserRole;
  bankId: string | null;
  clientRequestId?: string;
  locale: string;
  input: string;
  context: Record<string, unknown>;
  provider?: string;
  model?: string;
  promptVersion: string;
}

export interface FinishAgentRun {
  status: Exclude<AgentRunStatus, 'running'>;
  steps: Record<string, unknown>[];
  result?: Record<string, unknown>;
  provider?: string;
  model?: string;
  error?: string;
  durationMs: number;
}

@Injectable()
export class AgentRunsRepository {
  constructor(private readonly database: DatabaseService) {}

  /** Returns null when a run with the same client request id already exists. */
  async start(values: StartAgentRun): Promise<AgentRunRecord | null> {
    const [row] = await this.database.db
      .insert(agentRuns)
      .values({ ...values, status: 'running' })
      .onConflictDoNothing({ target: [agentRuns.userEmail, agentRuns.clientRequestId] })
      .returning();
    return row ?? null;
  }

  async finish(id: string, values: FinishAgentRun): Promise<void> {
    await this.database.db
      .update(agentRuns)
      .set({ ...values, completedAt: new Date() })
      .where(eq(agentRuns.id, id));
  }

  async findById(id: string): Promise<AgentRunRecord | null> {
    const [row] = await this.database.db.select().from(agentRuns).where(eq(agentRuns.id, id)).limit(1);
    return row ?? null;
  }

  async findByClientRequest(userEmail: string, clientRequestId: string): Promise<AgentRunRecord | null> {
    const [row] = await this.database.db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.userEmail, userEmail), eq(agentRuns.clientRequestId, clientRequestId)))
      .limit(1);
    return row ?? null;
  }
}
