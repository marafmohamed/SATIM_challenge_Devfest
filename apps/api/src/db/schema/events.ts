import { sql } from 'drizzle-orm';
import {
  boolean, check, doublePrecision, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core';
import { banks, users, type UserRole } from './identity';

export type EventImpact = 'low' | 'medium' | 'high';
export type EventConfidence = 'confirmed' | 'estimated' | 'proposed';
export type EventVisibility = 'global' | 'org_private';
export type EventStatus = 'pending_approval' | 'approved' | 'rejected' | 'org_private' | 'withdrawn';
export type EventSourceType = 'calendar' | 'declared';
export type EventHistoryAction = 'created' | 'updated' | 'approved' | 'rejected' | 'withdrawn';

export const events = pgTable('events', {
  id: uuid('id').defaultRandom().primaryKey(),
  isReplay: boolean('is_replay').default(false).notNull(),
  externalId: varchar('external_id', { length: 32 }),
  sourceType: varchar('source_type', { length: 16 })
    .$type<EventSourceType>()
    .default('declared')
    .notNull(),
  mlEventType: varchar('ml_event_type', { length: 80 }),
  scopeRegion: varchar('scope_region', { length: 120 }).default('national').notNull(),
  estimatedLiftPct: doublePrecision('estimated_lift_pct'),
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
  bankId: varchar('bank_id', { length: 64 }).references(() => banks.id),
  description: text('description').notNull().default(''),
  createdBy: varchar('created_by', { length: 255 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}, (table) => [
  index('events_calendar_idx').on(table.startAt, table.endAt),
  index('events_bank_calendar_idx').on(table.bankId, table.startAt),
  index('events_review_queue_idx').on(table.createdAt)
    .where(sql`${table.status} = 'pending_approval'`),
  uniqueIndex('events_external_id_unique').on(table.externalId)
    .where(sql`${table.externalId} IS NOT NULL AND ${table.isReplay} = false`),
  check('events_time_order_check', sql`${table.endAt} > ${table.startAt}`),
  check('events_channels_check', sql`
    CASE WHEN jsonb_typeof(${table.channels}) = 'array'
      THEN jsonb_array_length(${table.channels}) > 0
      ELSE false
    END
  `),
  check('events_visibility_scope_check', sql`
    (${table.visibility} = 'org_private' AND ${table.status} IN ('org_private', 'withdrawn') AND ${table.bankId} IS NOT NULL)
    OR (${table.visibility} = 'global' AND ${table.status} IN ('pending_approval', 'approved', 'rejected', 'withdrawn'))
  `),
]);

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
}, (table) => [
  index('event_history_event_time_idx').on(table.eventId, table.createdAt),
]);

export type EventRecord = typeof events.$inferSelect;
export type EventHistoryRecord = typeof eventHistory.$inferSelect;

export type EventVersionSnapshot = {
  title: string;
  category: string;
  start_at: string;
  end_at: string;
  channels: string[];
  expected_impact: EventImpact;
  confidence: EventConfidence;
  visibility: EventVisibility;
  status: EventStatus;
  bank_id: string | null;
  description: string;
};

export const eventVersions = pgTable('event_versions', {
  eventId: uuid('event_id').notNull().references(() => events.id),
  version: integer('version').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow().notNull(),
  eligibleAt: timestamp('eligible_at', { withTimezone: true }),
  snapshot: jsonb('snapshot').$type<EventVersionSnapshot>().notNull(),
}, (table) => [
  primaryKey({ columns: [table.eventId, table.version] }),
  check('event_versions_number_check', sql`${table.version} > 0`),
  check('event_versions_eligibility_check', sql`${table.eligibleAt} >= ${table.recordedAt}`),
]);

export const eventDeclarationRequests = pgTable('event_declaration_requests', {
  actorId: uuid('actor_id').notNull().references(() => users.id),
  key: varchar('key', { length: 128 }).notNull(),
  fingerprint: varchar('fingerprint', { length: 64 }).notNull(),
  eventId: uuid('event_id').references(() => events.id),
}, (table) => [
  primaryKey({ columns: [table.actorId, table.key] }),
]);

export const eventForecastRefreshes = pgTable('event_forecast_refreshes', {
  eventId: uuid('event_id').notNull(),
  version: integer('version').notNull(),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.eventId, table.version] }),
  foreignKey({
    name: 'event_forecast_refreshes_version_fk',
    columns: [table.eventId, table.version],
    foreignColumns: [eventVersions.eventId, eventVersions.version],
  }),
]);
