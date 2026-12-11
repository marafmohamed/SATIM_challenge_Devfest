import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { events } from './events';
import { banks } from './identity';

export type NotificationRecipientRole = 'OPERATOR' | 'BANK';
export type NotificationType =
  | 'event_submitted'
  | 'event_updated'
  | 'event_withdrawn'
  | 'event_approved'
  | 'event_rejected';

export const notifications = pgTable('notifications', {
  id: uuid('id').defaultRandom().primaryKey(),
  recipientRole: varchar('recipient_role', { length: 16 })
    .$type<NotificationRecipientRole>()
    .notNull(),
  recipientBankId: varchar('recipient_bank_id', { length: 64 }).references(() => banks.id),
  type: varchar('type', { length: 32 }).$type<NotificationType>().notNull(),
  title: varchar('title', { length: 240 }).notNull(),
  body: text('body').notNull().default(''),
  eventId: uuid('event_id').references(() => events.id, { onDelete: 'set null' }),
  actorEmail: varchar('actor_email', { length: 255 }).notNull(),
  href: varchar('href', { length: 240 }).notNull(),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('notifications_recipient_time_idx').on(
    table.recipientRole,
    table.recipientBankId,
    table.createdAt.desc(),
  ),
  check('notifications_scope_check', sql`
    (${table.recipientRole} = 'OPERATOR' AND ${table.recipientBankId} IS NULL)
    OR (${table.recipientRole} = 'BANK' AND ${table.recipientBankId} IS NOT NULL)
  `),
]);

export type NotificationRecord = typeof notifications.$inferSelect;
