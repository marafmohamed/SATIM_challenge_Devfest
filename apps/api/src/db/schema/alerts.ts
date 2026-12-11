import { sql } from 'drizzle-orm';
import {
  check, doublePrecision, foreignKey, index, integer, pgTable, text,
  timestamp, unique, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core';
import { events } from './events';
import { forecastPoints, forecastRuns, type ForecastHorizon } from './forecasts';
import { banks, paymentChannels } from './identity';

export type AlertSeverity = 'high' | 'medium' | 'low';
export type AlertStatus = 'active' | 'acknowledged';
export type AlertTrigger = 'absolute' | 'surge' | 'both';

export const alerts = pgTable('alerts', {
  id: uuid('id').defaultRandom().primaryKey(),
  type: varchar('type', { length: 64 })
    .notNull()
    .default('expected_volume_peak'),
  severity: varchar('severity', { length: 16 }).$type<AlertSeverity>().notNull(),
  horizon: varchar('horizon', { length: 8 }).$type<ForecastHorizon>().notNull(),
  channel: varchar('channel', { length: 32 }).notNull().references(() => paymentChannels.code),
  bankId: varchar('bank_id', { length: 64 }).references(() => banks.id),
  eventId: uuid('event_id').references(() => events.id, {
    onDelete: 'set null',
  }),
  peakAt: timestamp('peak_at', { withTimezone: true }).notNull(),
  forecastVolume: integer('forecast_volume').notNull(),
  thresholdValue: integer('threshold_value').notNull(),
  forecastRunId: uuid('forecast_run_id'),
  trigger: varchar('trigger', { length: 16 }).$type<AlertTrigger>(),
  thresholdWindowHours: integer('threshold_window_hours'),
  absoluteThreshold: integer('absolute_threshold'),
  surgeThresholdPct: doublePrecision('surge_threshold_pct'),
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
}, (table) => [
  foreignKey({
    name: 'alerts_forecast_scope_fk',
    columns: [table.forecastRunId, table.bankId, table.channel],
    foreignColumns: [forecastRuns.id, forecastRuns.bankId, forecastRuns.channel],
  }),
  foreignKey({
    name: 'alerts_forecast_point_fk',
    columns: [table.forecastRunId, table.peakAt],
    foreignColumns: [forecastPoints.runId, forecastPoints.hourStart],
  }),
  uniqueIndex('alerts_forecast_peak_unique').on(table.bankId, table.channel, table.peakAt, table.type)
    .where(sql`${table.forecastRunId} IS NOT NULL`),
  index('alerts_bank_status_time_idx').on(table.bankId, table.status, table.createdAt.desc()),
  index('alerts_history_time_idx').on(table.createdAt.desc()),
  index('alerts_event_idx').on(table.eventId),
  check('alerts_values_check', sql`${table.forecastVolume} >= 0 AND ${table.thresholdValue} >= 0`),
  check('alerts_workflow_check', sql`
    (${table.status} = 'active' AND ${table.acknowledgedBy} IS NULL AND ${table.acknowledgedAt} IS NULL)
    OR (${table.status} = 'acknowledged' AND ${table.acknowledgedBy} IS NOT NULL AND ${table.acknowledgedAt} IS NOT NULL)
  `),
  check('alerts_forecast_evidence_check', sql`
    ${table.forecastRunId} IS NULL
    OR (
      ${table.bankId} IS NOT NULL AND ${table.thresholdWindowHours} IS NOT NULL
      AND ${table.thresholdWindowHours} = 1 AND ${table.trigger} IS NOT NULL
      AND ${table.trigger} IN ('absolute', 'surge', 'both')
      AND (${table.trigger} = 'surge' OR ${table.absoluteThreshold} IS NOT NULL)
      AND (${table.trigger} = 'absolute' OR ${table.surgeThresholdPct} IS NOT NULL)
      AND (${table.absoluteThreshold} IS NULL OR ${table.absoluteThreshold} >= 0)
      AND (${table.surgeThresholdPct} IS NULL OR (
        ${table.surgeThresholdPct} >= 0 AND ${table.surgeThresholdPct} < 'Infinity'::double precision
      ))
    )
  `),
]);

export const alertThresholds = pgTable('alert_thresholds', {
  id: uuid('id').defaultRandom().primaryKey(),
  channel: varchar('channel', { length: 32 }).notNull().references(() => paymentChannels.code),
  windowHours: integer('window_hours').notNull().default(24),
  absoluteVolume: integer('absolute_volume').notNull(),
  surgePct: doublePrecision('surge_pct').notNull(),
  updatedBy: varchar('updated_by', { length: 255 }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}, (table) => [
  unique('alert_thresholds_channel_window_unique').on(table.channel, table.windowHours),
  check('alert_thresholds_values_check', sql`
    ${table.windowHours} > 0 AND ${table.absoluteVolume} >= 0
    AND ${table.surgePct} >= 0 AND ${table.surgePct} < 'Infinity'::double precision
  `),
]);

export type AlertRecord = typeof alerts.$inferSelect;
export type AlertThresholdRecord = typeof alertThresholds.$inferSelect;
