import { integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import type { UserRole } from './identity';

export type AgentRunStatus = 'running' | 'completed' | 'proposed' | 'needs_input' | 'answered' | 'failed';

/** Audit trail of AI agent runs: every tool call the agent made, per user. */
export const agentRuns = pgTable(
  'agent_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    skill: varchar('skill', { length: 64 }).notNull(),
    userEmail: varchar('user_email', { length: 255 }).notNull(),
    userRole: varchar('user_role', { length: 32 }).$type<UserRole>().notNull(),
    bankId: varchar('bank_id', { length: 64 }),
    clientRequestId: varchar('client_request_id', { length: 64 }),
    locale: varchar('locale', { length: 8 }).notNull(),
    input: text('input').notNull(),
    context: jsonb('context').$type<Record<string, unknown>>().notNull().default({}),
    status: varchar('status', { length: 24 }).$type<AgentRunStatus>().notNull(),
    steps: jsonb('steps').$type<Record<string, unknown>[]>().notNull().default([]),
    result: jsonb('result').$type<Record<string, unknown>>(),
    provider: varchar('provider', { length: 64 }),
    model: varchar('model', { length: 128 }),
    promptVersion: varchar('prompt_version', { length: 64 }),
    error: text('error'),
    durationMs: integer('duration_ms'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('agent_runs_user_request_idx').on(table.userEmail, table.clientRequestId),
  ],
);

export type AgentRunRecord = typeof agentRuns.$inferSelect;
