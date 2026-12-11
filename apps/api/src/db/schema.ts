import {
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export type UserRole = 'OPERATOR' | 'BANK_ADMIN' | 'BANK_USER';
export type EventImpact = 'low' | 'medium' | 'high';
export type EventConfidence = 'confirmed' | 'estimated' | 'proposed';
export type EventVisibility = 'global' | 'org_private';
export type EventStatus =
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'org_private';
export type EventHistoryAction = 'created' | 'updated' | 'approved' | 'rejected';
export type AlertSeverity = 'high' | 'medium' | 'low';
export type AlertStatus = 'active' | 'acknowledged';
export type ForecastHorizon = '1h' | '24h' | '7d';

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  role: varchar('role', { length: 32 }).$type<UserRole>().notNull(),
  bankId: varchar('bank_id', { length: 64 }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const events = pgTable('events', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: varchar('title', { length: 200 }).notNull(),
  category: varchar('category', { length: 64 }).notNull(),
  startAt: timestamp('start_at', { withTimezone: true }).notNull(),
  endAt: timestamp('end_at', { withTimezone: true }).notNull(),
  channels: jsonb('channels').$type<string[]>().notNull(),
  expectedImpact: varchar('expected_impact', { length: 16 })
    .$type<EventImpact>()
    .notNull(),
  confidence: varchar('confidence', { length: 16 })
    .$type<EventConfidence>()
    .notNull(),
  visibility: varchar('visibility', { length: 24 })
    .$type<EventVisibility>()
    .notNull(),
  status: varchar('status', { length: 32 }).$type<EventStatus>().notNull(),
  bankId: varchar('bank_id', { length: 64 }),
  description: text('description').notNull().default(''),
  createdBy: varchar('created_by', { length: 255 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const eventHistory = pgTable('event_history', {
  id: uuid('id').defaultRandom().primaryKey(),
  eventId: uuid('event_id')
    .notNull()
    .references(() => events.id, { onDelete: 'cascade' }),
  action: varchar('action', { length: 32 })
    .$type<EventHistoryAction>()
    .notNull(),
  actorEmail: varchar('actor_email', { length: 255 }).notNull(),
  actorRole: varchar('actor_role', { length: 32 }).$type<UserRole>().notNull(),
  previousStatus: varchar('previous_status', { length: 32 }).$type<EventStatus>(),
  newStatus: varchar('new_status', { length: 32 }).$type<EventStatus>().notNull(),
  comment: text('comment'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const alerts = pgTable('alerts', {
  id: uuid('id').defaultRandom().primaryKey(),
  type: varchar('type', { length: 64 })
    .notNull()
    .default('expected_volume_peak'),
  severity: varchar('severity', { length: 16 }).$type<AlertSeverity>().notNull(),
  horizon: varchar('horizon', { length: 8 }).$type<ForecastHorizon>().notNull(),
  channel: varchar('channel', { length: 32 }).notNull(),
  bankId: varchar('bank_id', { length: 64 }),
  eventId: uuid('event_id').references(() => events.id, {
    onDelete: 'set null',
  }),
  peakAt: timestamp('peak_at', { withTimezone: true }).notNull(),
  forecastVolume: integer('forecast_volume').notNull(),
  thresholdValue: integer('threshold_value').notNull(),
  reason: text('reason').notNull(),
  suggestedAction: text('suggested_action').notNull(),
  status: varchar('status', { length: 24 })
    .$type<AlertStatus>()
    .notNull()
    .default('active'),
  acknowledgedBy: varchar('acknowledged_by', { length: 255 }),
  acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const alertThresholds = pgTable('alert_thresholds', {
  id: uuid('id').defaultRandom().primaryKey(),
  channel: varchar('channel', { length: 32 }).notNull().unique(),
  absoluteVolume: integer('absolute_volume').notNull(),
  surgePct: doublePrecision('surge_pct').notNull(),
  updatedBy: varchar('updated_by', { length: 255 }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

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

export type UserRecord = typeof users.$inferSelect;
export type EventRecord = typeof events.$inferSelect;
export type EventHistoryRecord = typeof eventHistory.$inferSelect;
export type AlertRecord = typeof alerts.$inferSelect;
export type AlertThresholdRecord = typeof alertThresholds.$inferSelect;
export type AgentRunRecord = typeof agentRuns.$inferSelect;
