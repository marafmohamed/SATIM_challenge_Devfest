import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { events, eventVersions } from './events';
import { banks, paymentChannels } from './identity';

export type ForecastHorizon = '1h' | '24h' | '7d';
export type PeakDriver = { name: string; points: number };

export const hourlyVolumes = pgTable('hourly_volumes', {
  isReplay: boolean('is_replay').default(false).notNull(),
  bankId: varchar('bank_id', { length: 64 }).notNull().references(() => banks.id),
  channel: varchar('channel', { length: 32 }).notNull().references(() => paymentChannels.code),
  hourStart: timestamp('hour_start', { withTimezone: true }).notNull(),
  volume: integer('volume').notNull(),
}, (table) => [
  primaryKey({ columns: [table.bankId, table.channel, table.isReplay, table.hourStart] }),
  check('hourly_volumes_value_check', sql`${table.channel} <> 'all' AND ${table.volume} >= 0`),
  check('hourly_volumes_bucket_check', sql`date_trunc('hour', ${table.hourStart}, 'UTC') = ${table.hourStart}`),
]);

export const forecastRuns = pgTable('forecast_runs', {
  isReplay: boolean('is_replay').default(false).notNull(),
  id: uuid('id').defaultRandom().primaryKey(),
  requestKey: varchar('request_key', { length: 160 }).notNull().unique(),
  bankId: varchar('bank_id', { length: 64 }).notNull().references(() => banks.id),
  channel: varchar('channel', { length: 32 }).notNull().references(() => paymentChannels.code),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
  forecastStart: timestamp('forecast_start', { withTimezone: true }).notNull(),
  horizonHours: integer('horizon_hours').notNull(),
  modelVersion: varchar('model_version', { length: 120 }).notNull(),
  intervalLevel: numeric('interval_level', { precision: 5, scale: 4 }).notNull(),
}, (table) => [
  unique('forecast_runs_id_scope_unique').on(table.id, table.bankId, table.channel),
  index('forecast_runs_scope_issued_idx').on(table.bankId, table.channel, table.isReplay, table.issuedAt.desc()),
  check('forecast_runs_scope_check', sql`${table.channel} <> 'all'`),
  check('forecast_runs_window_check', sql`
    ${table.horizonHours} > 0
    AND ${table.forecastStart} >= ${table.issuedAt}
    AND date_trunc('hour', ${table.forecastStart}, 'UTC') = ${table.forecastStart}
  `),
  check('forecast_runs_interval_check', sql`${table.intervalLevel} > 0 AND ${table.intervalLevel} < 1`),
]);

export const forecastPoints = pgTable('forecast_points', {
  runId: uuid('run_id').notNull().references(() => forecastRuns.id),
  hourStart: timestamp('hour_start', { withTimezone: true }).notNull(),
  forecastVolume: integer('forecast_volume').notNull(),
  lowerBound: integer('lower_bound').notNull(),
  upperBound: integer('upper_bound').notNull(),
  usualVolume: integer('usual_volume'),
  peakScore: doublePrecision('peak_score'),
  isPeak: boolean('is_peak').default(false).notNull(),
  peakDrivers: jsonb('peak_drivers').$type<PeakDriver[]>(),
}, (table) => [
  primaryKey({ columns: [table.runId, table.hourStart] }),
  check('forecast_points_range_check', sql`
    ${table.lowerBound} >= 0
    AND ${table.lowerBound} <= ${table.forecastVolume}
    AND ${table.forecastVolume} <= ${table.upperBound}
    AND (${table.usualVolume} IS NULL OR ${table.usualVolume} >= 0)
  `),
  check('forecast_points_bucket_check', sql`date_trunc('hour', ${table.hourStart}, 'UTC') = ${table.hourStart}`),
]);

export const forecastRunEvents = pgTable('forecast_run_events', {
  runId: uuid('run_id').notNull().references(() => forecastRuns.id),
  eventId: uuid('event_id').notNull(),
  version: integer('version').notNull(),
}, (table) => [
  primaryKey({ columns: [table.runId, table.eventId] }),
  foreignKey({
    name: 'forecast_run_events_event_version_fk',
    columns: [table.eventId, table.version],
    foreignColumns: [eventVersions.eventId, eventVersions.version],
  }),
  index('forecast_run_events_version_idx').on(table.eventId, table.version),
]);

export const forecastEventComparisons = pgTable('forecast_event_comparisons', {
  runId: uuid('run_id').notNull(),
  eventId: uuid('event_id').notNull(),
  hourStart: timestamp('hour_start', { withTimezone: true }).notNull(),
  forecastWithoutEvent: integer('forecast_without_event').notNull(),
}, (table) => [
  primaryKey({ columns: [table.runId, table.eventId, table.hourStart] }),
  foreignKey({
    name: 'forecast_event_comparisons_run_event_fk',
    columns: [table.runId, table.eventId],
    foreignColumns: [forecastRunEvents.runId, forecastRunEvents.eventId],
  }),
  foreignKey({
    name: 'forecast_event_comparisons_run_point_fk',
    columns: [table.runId, table.hourStart],
    foreignColumns: [forecastPoints.runId, forecastPoints.hourStart],
  }),
  check('forecast_event_comparisons_volume_check', sql`${table.forecastWithoutEvent} >= 0`),
]);

export const forecastEvaluations = pgTable('forecast_evaluations', {
  id: uuid('id').defaultRandom().primaryKey(),
  bankId: varchar('bank_id', { length: 64 }).references(() => banks.id),
  channel: varchar('channel', { length: 32 }).notNull().references(() => paymentChannels.code),
  horizon: varchar('horizon', { length: 8 }).$type<ForecastHorizon>().notNull(),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
  windowEnd: timestamp('window_end', { withTimezone: true }).notNull(),
  modelVersion: varchar('model_version', { length: 120 }).notNull(),
  baselineName: varchar('baseline_name', { length: 120 }).notNull(),
  mape: numeric('mape', { precision: 12, scale: 4 }),
  baselineMape: numeric('baseline_mape', { precision: 12, scale: 4 }),
  peakHits: integer('peak_hits').notNull(),
  actualPeaks: integer('actual_peaks').notNull(),
  falseAlarms: integer('false_alarms').notNull(),
  actualNonPeaks: integer('actual_non_peaks').notNull(),
  evaluatedAt: timestamp('evaluated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('forecast_evaluations_scope_time_idx').on(
    table.bankId, table.channel, table.horizon, table.evaluatedAt.desc(),
  ),
  check('forecast_evaluations_window_check', sql`
    ${table.horizon} IN ('1h', '24h', '7d') AND ${table.windowEnd} > ${table.windowStart}
  `),
  check('forecast_evaluations_values_check', sql`
    (${table.mape} IS NULL OR ${table.mape} >= 0)
    AND (${table.baselineMape} IS NULL OR ${table.baselineMape} >= 0)
    AND ${table.peakHits} BETWEEN 0 AND ${table.actualPeaks}
    AND ${table.falseAlarms} BETWEEN 0 AND ${table.actualNonPeaks}
  `),
]);

export const historicalPeakLabels = pgTable('historical_peak_labels', {
  id: varchar('id', { length: 32 }).primaryKey(),
  startAt: timestamp('start_at', { withTimezone: true }).notNull(),
  endAt: timestamp('end_at', { withTimezone: true }).notNull(),
  bankId: varchar('bank_id', { length: 64 }).references(() => banks.id),
  channel: varchar('channel', { length: 32 }).notNull().references(() => paymentChannels.code),
  labelType: varchar('label_type', { length: 32 }).notNull(),
  linkedEventId: uuid('linked_event_id').references(() => events.id, { onDelete: 'set null' }),
}, (table) => [
  index('historical_peak_labels_window_idx').on(table.startAt, table.endAt, table.bankId, table.channel),
  check('historical_peak_labels_time_check', sql`${table.endAt} > ${table.startAt}`),
]);
