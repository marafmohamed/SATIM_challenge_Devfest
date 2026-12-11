import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

export type UserRole = 'SATIM_ADMIN' | 'OPERATOR' | 'BANK_ADMIN' | 'BANK_USER';
export type UserStatus = 'active' | 'disabled';

export const banks = pgTable('banks', {
  id: varchar('id', { length: 64 }).primaryKey(),
  name: varchar('name', { length: 120 }).notNull(),
  externalCode: varchar('external_code', { length: 32 }).unique(),
  bankType: varchar('bank_type', { length: 48 }),
  cardNetwork: varchar('card_network', { length: 24 }),
  capacityTxPerHour: integer('capacity_tx_per_hour'),
  primaryRegions: jsonb('primary_regions').$type<string[]>(),
});

export const paymentChannels = pgTable('payment_channels', {
  code: varchar('code', { length: 32 }).primaryKey(),
});

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  role: varchar('role', { length: 32 }).$type<UserRole>().notNull(),
  status: varchar('status', { length: 16 }).$type<UserStatus>().default('active').notNull(),
  bankId: varchar('bank_id', { length: 64 }).references(() => banks.id),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}, (table) => [
  index('users_bank_idx').on(table.bankId),
  check('users_role_scope_check', sql`
    (${table.role} IN ('SATIM_ADMIN', 'OPERATOR') AND ${table.bankId} IS NULL)
    OR (${table.role} IN ('BANK_ADMIN', 'BANK_USER') AND ${table.bankId} IS NOT NULL)
  `),
]);

export type UserRecord = typeof users.$inferSelect;

export const authSessions = pgTable('auth_sessions', {
  tokenHash: varchar('token_hash', { length: 64 }).primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (table) => [
  index('auth_sessions_expiry_idx').on(table.expiresAt),
  index('auth_sessions_user_idx').on(table.userId),
]);
