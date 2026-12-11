import { index, jsonb, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { banks, users, type UserRole } from './identity';

export const auditEntries = pgTable('audit_entries', {
  id: uuid('id').defaultRandom().primaryKey(),
  action: varchar('action', { length: 64 }).notNull(),
  targetType: varchar('target_type', { length: 64 }).notNull(),
  targetId: text('target_id').notNull(),
  bankId: varchar('bank_id', { length: 64 }).references(() => banks.id),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  actorEmail: varchar('actor_email', { length: 255 }),
  actorRole: varchar('actor_role', { length: 32 }).$type<UserRole>(),
  before: jsonb('before').$type<Record<string, unknown>>(),
  after: jsonb('after').$type<Record<string, unknown>>(),
  comment: text('comment'),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('audit_entries_time_idx').on(table.occurredAt.desc(), table.id.desc()),
  index('audit_entries_action_time_idx').on(table.action, table.occurredAt.desc(), table.id.desc()),
  index('audit_entries_target_idx').on(table.targetType, table.targetId, table.occurredAt.desc()),
]);
