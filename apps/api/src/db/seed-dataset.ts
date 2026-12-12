import { createHash } from 'node:crypto';
import { DEMO_LOGINS } from '../modules/auth/demo-logins';
import { createReadStream, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { and, eq, gte, inArray, lt, notInArray, or, isNull, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  APP_BANKS,
  APP_CHANNELS,
  estimatedLiftForEvent,
  getAppReferenceTime,
  mapCalendarConfidence,
  mapDatasetBank,
  mapDatasetCategory,
  mapDatasetChannel,
  mapDatasetChannelsList,
  mapDatasetImpact,
  mapDatasetRole,
  mapDeclaredVisibilityAndStatus,
  parseCsv,
  parseCsvLine,
  resolveStudentPackDir,
  type AppBankId,
  type AppChannelId,
} from './dataset-mapping';
import * as schema from './schema';

const HOUR_MS = 3_600_000;

function hashPassword(plain: string): string {
  return createHash('sha256').update(`satim-demo:${plain}`).digest('hex');
}

const FALLBACK_BANKS: Array<typeof schema.banks.$inferInsert> = [
  {
    id: 'bank_a',
    name: 'Banque Publique Nationale A',
    externalCode: 'BNK_01',
    bankType: 'publique grande',
    cardNetwork: 'CIB',
    capacityTxPerHour: 18_200,
    primaryRegions: ['Centre', 'Est', 'Ouest'],
  },
  {
    id: 'bank_b',
    name: 'Banque Privée Commerciale B',
    externalCode: 'BNK_02',
    bankType: 'privée',
    cardNetwork: 'CIB',
    capacityTxPerHour: 24_500,
    primaryRegions: ['Centre', 'Ouest'],
  },
  {
    id: 'bank_c',
    name: 'Réseau Postal & Paiement C',
    externalCode: 'BNK_03',
    bankType: 'postale',
    cardNetwork: 'EDAHABIA',
    capacityTxPerHour: 44_500,
    primaryRegions: ['Centre', 'Est', 'Ouest', 'Sud'],
  },
  {
    id: 'bank_d',
    name: 'Banque Publique Régionale D',
    externalCode: 'BNK_04',
    bankType: 'publique',
    cardNetwork: 'CIB',
    capacityTxPerHour: 13_200,
    primaryRegions: ['Est', 'Centre', 'Ouest'],
  },
  {
    id: 'bank_e',
    name: 'Banque Privée de Développement E',
    externalCode: 'BNK_05',
    bankType: 'privée',
    cardNetwork: 'CIB',
    capacityTxPerHour: 13_500,
    primaryRegions: ['Centre', 'Ouest'],
  },
];

/**
 * Calibrated to the real ~555K tx/day student_pack_devFest network scale (~95th percentile).
 */
export const CALIBRATED_THRESHOLDS: Array<Omit<typeof schema.alertThresholds.$inferInsert, 'updatedBy'>> = [
  // 24h (daily) thresholds displayed in the Alerts -> Thresholds tab
  { channel: 'all', windowHours: 24, absoluteVolume: 780_000, surgePct: 25 },
  { channel: 'atm', windowHours: 24, absoluteVolume: 440_000, surgePct: 25 },
  { channel: 'mobile', windowHours: 24, absoluteVolume: 210_000, surgePct: 30 },
  { channel: 'internet', windowHours: 24, absoluteVolume: 120_000, surgePct: 30 },
  { channel: 'pos', windowHours: 24, absoluteVolume: 32_000, surgePct: 25 },
  { channel: 'cards', windowHours: 24, absoluteVolume: 10_500, surgePct: 25 },
  // 1h (hourly) thresholds used for forecast-linked peak alerts
  { channel: 'all', windowHours: 1, absoluteVolume: 48_000, surgePct: 25 },
  { channel: 'atm', windowHours: 1, absoluteVolume: 30_000, surgePct: 25 },
  { channel: 'mobile', windowHours: 1, absoluteVolume: 12_500, surgePct: 30 },
  { channel: 'internet', windowHours: 1, absoluteVolume: 7_500, surgePct: 30 },
  { channel: 'pos', windowHours: 1, absoluteVolume: 2_400, surgePct: 25 },
  { channel: 'cards', windowHours: 1, absoluteVolume: 1_350, surgePct: 25 },
];

/** Per-bank hourly p95 thresholds for realistic single-series alert evaluation. */
const BANK_CHANNEL_HOURLY_CUTOFF: Record<AppBankId, Record<AppChannelId, number>> = {
  bank_a: { atm: 7_850, mobile: 1_850, internet: 1_380, pos: 670, cards: 630 },
  bank_b: { atm: 1_820, mobile: 1_900, internet: 1_580, pos: 670, cards: 110 },
  bank_c: { atm: 16_300, mobile: 7_680, internet: 3_600, pos: 290, cards: 205 },
  bank_d: { atm: 4_620, mobile: 960, internet: 780, pos: 475, cards: 380 },
  bank_e: { atm: 980, mobile: 715, internet: 915, pos: 355, cards: 65 },
};

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

function deterministicJitter(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

function regionMatchesBank(scopeRegion: string, bankRegions: string[] | null | undefined): boolean {
  const lower = scopeRegion.toLowerCase();
  // Whole words: 'ouest' must not match 'est'.
  const words = new Set(lower.split(/[^\p{L}]+/u));
  if (!lower || lower === 'national') return true;
  const regions = (bankRegions ?? []).map((r) => r.toLowerCase());
  if (words.has('centre') && regions.includes('centre')) return true;
  if (words.has('ouest') && regions.includes('ouest')) return true;
  if (words.has('est') && regions.includes('est')) return true;
  if (words.has('sud') && regions.includes('sud')) return true;
  if (lower.includes('littoral')) return regions.some((r) => r === 'centre' || r === 'ouest' || r === 'est');
  return true;
}

function eventMultiplierForHour(
  event: {
    startAt: Date;
    endAt: Date;
    expectedImpact: schema.EventImpact;
    mlEventType: string | null;
    sourceType: schema.EventSourceType;
  },
  hourStartMs: number,
): number {
  const startMs = event.startAt.getTime();
  const endMs = event.endAt.getTime();
  const hourEndMs = hourStartMs + HOUR_MS;
  const overlapMs = Math.max(0, Math.min(endMs, hourEndMs) - Math.max(startMs, hourStartMs));
  if (overlapMs <= 0) return 0;

  const fraction = overlapMs / HOUR_MS;
  const baseLift = estimatedLiftForEvent(event.expectedImpact, event.mlEventType) / 100;
  // Smooth arch peaking near middle of event window
  const duration = Math.max(HOUR_MS, endMs - startMs);
  const relPos = Math.min(1, Math.max(0, (hourStartMs + HOUR_MS / 2 - startMs) / duration));
  const shape = 0.72 + 0.45 * Math.sin(Math.PI * relPos);
  const calendarFactor = event.sourceType === 'calendar' ? 0.85 : 1.0;
  return baseLift * fraction * shape * calendarFactor;
}

/**
 * Seeds immutable catalogs, all 5 banks, demo + dataset users, and real hourly_volumes
 * from student_pack_devFest/transactions_hourly_train.csv (deduped, missing values skipped).
 */
export async function seedImmutableDataset(
  db: NodePgDatabase<typeof schema>,
  demoPassword: string,
): Promise<{ packDir: string | null; importedHours: number }> {
  const packDir = resolveStudentPackDir();
  const passwordHash = hashPassword(demoPassword);

  // 1. Payment channels
  await db
    .insert(schema.paymentChannels)
    .values(['all', ...APP_CHANNELS].map((code) => ({ code })))
    .onConflictDoNothing({ target: schema.paymentChannels.code });

  // 2. All 5 banks (from banks.csv when available, enriched via upsert)
  const bankRows: Array<typeof schema.banks.$inferInsert> = packDir
    ? parseCsv(readFileSync(resolve(packDir, 'banks.csv'), 'utf8'))
        .map((row) => {
          const appId = mapDatasetBank(row.bank_id);
          if (!appId) return null;
          return {
            id: appId,
            name: row.bank_name.trim(),
            externalCode: row.bank_id.trim(),
            bankType: row.bank_type.trim() || null,
            cardNetwork: row.card_network.trim() || null,
            capacityTxPerHour: Number.parseInt(row.capacity_tx_per_hour, 10) || null,
            primaryRegions: row.primary_regions
              .split(',')
              .map((r) => r.trim())
              .filter(Boolean),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
    : FALLBACK_BANKS;

  for (const bank of bankRows) {
    await db
      .insert(schema.banks)
      .values(bank)
      .onConflictDoUpdate({
        target: schema.banks.id,
        set: {
          name: bank.name,
          externalCode: bank.externalCode,
          bankType: bank.bankType,
          cardNetwork: bank.cardNetwork,
          capacityTxPerHour: bank.capacityTxPerHour,
          primaryRegions: bank.primaryRegions,
        },
      });
  }

  // 3. Demo login accounts (shown in Login UI: Operator + Bank A + Bank B)
  const demoUsers: Array<typeof schema.users.$inferInsert> = [
    {
      email: 'operator@satim.demo',
      passwordHash,
      name: 'SATIM Central Ops',
      role: 'OPERATOR',
      bankId: null,
    },
    {
      email: 'ops@bank-a.demo',
      passwordHash,
      name: 'Bank A — Admin',
      role: 'BANK_ADMIN',
      bankId: 'bank_a',
    },
    {
      email: 'viewer@bank-a.demo',
      passwordHash,
      name: 'Bank A — User',
      role: 'BANK_USER',
      bankId: 'bank_a',
    },
    {
      email: 'ops@bank-b.demo',
      passwordHash,
      name: 'Bank B — Admin',
      role: 'BANK_ADMIN',
      bankId: 'bank_b',
    },
    {
      email: 'viewer@bank-b.demo',
      passwordHash,
      name: 'Bank B — User',
      role: 'BANK_USER',
      bankId: 'bank_b',
    },
  ];

  for (const [username, { email, name, role, bankId }] of Object.entries(DEMO_LOGINS)) {
    demoUsers.push({ email, name, role, bankId, passwordHash: hashPassword(username) });
  }

  // Plus all 16 dataset users (for real audit history attribution across all 5 banks)
  if (packDir) {
    const csvUsers = parseCsv(readFileSync(resolve(packDir, 'users.csv'), 'utf8'));
    for (const row of csvUsers) {
      const role = mapDatasetRole(row.role);
      const bankId = role === 'OPERATOR' ? null : mapDatasetBank(row.bank_id);
      if (role !== 'OPERATOR' && !bankId) continue;
      demoUsers.push({
        email: row.email.trim().toLowerCase(),
        passwordHash,
        name: row.full_name.trim(),
        role,
        bankId,
        createdAt: row.created_at ? new Date(row.created_at) : undefined,
      });
    }
  }

  for (const account of demoUsers) {
    const isDemoAdmin = account.email === 'admin@satim.demo';
    if (isDemoAdmin) {
      await db
        .insert(schema.users)
        .values(account)
        .onConflictDoUpdate({
          target: schema.users.email,
          set: { role: account.role, name: account.name, status: 'active' },
        });
    } else {
      await db
        .insert(schema.users)
        .values(account)
        .onConflictDoNothing({ target: schema.users.email });
    }
  }

  // 4. Stream-import transactions_hourly_train.csv -> hourly_volumes (once)
  const [existingDatasetObs] = await db
    .select({ hourStart: schema.hourlyVolumes.hourStart })
    .from(schema.hourlyVolumes)
    .where(and(
      eq(schema.hourlyVolumes.isReplay, false),
      lt(schema.hourlyVolumes.hourStart, new Date('2026-01-01T00:00:00Z')),
    ))
    .limit(1);

  if (existingDatasetObs || !packDir) {
    return { packDir, importedHours: 0 };
  }

  // Clear any legacy placeholder live observations before importing real student_pack history
  await db.delete(schema.hourlyVolumes).where(eq(schema.hourlyVolumes.isReplay, false));

  const txPath = resolve(packDir, 'transactions_hourly_train.csv');
  console.log('Importing student_pack_devFest/transactions_hourly_train.csv into hourly_volumes...');

  const seenRaw = new Set<string>();
  const aggregated = new Map<string, number>();

  const rl = createInterface({
    input: createReadStream(txPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let headerIdx: Record<string, number> | null = null;
  let duplicates = 0;
  let missingValues = 0;

  for await (const rawLine of rl) {
    const line = rawLine.replace(/^\uFEFF/, '');
    if (!line.trim()) continue;
    if (!headerIdx) {
      const cols = parseCsvLine(line).map((c) => c.trim());
      headerIdx = Object.fromEntries(cols.map((c, idx) => [c, idx]));
      continue;
    }

    const cols = parseCsvLine(line);
    const tsRaw = cols[headerIdx.timestamp_hour]?.trim() ?? '';
    const bankRaw = cols[headerIdx.bank_id]?.trim() ?? '';
    const channelRaw = cols[headerIdx.channel]?.trim() ?? '';
    const txTypeRaw = cols[headerIdx.tx_type]?.trim() ?? '';
    const countRaw = cols[headerIdx.tx_count]?.trim() ?? '';

    const rawKey = `${tsRaw}|${bankRaw}|${channelRaw}|${txTypeRaw}`;
    if (seenRaw.has(rawKey)) {
      duplicates += 1;
      continue;
    }
    seenRaw.add(rawKey);

    // Keep missing measurements distinct from measured zero
    if (!countRaw) {
      missingValues += 1;
      continue;
    }

    const bankId = mapDatasetBank(bankRaw);
    const channel = mapDatasetChannel(channelRaw);
    if (!bankId || !channel) continue;

    const hourMs = Date.parse(tsRaw);
    if (!Number.isFinite(hourMs)) continue;
    const count = Math.round(Number(countRaw));
    if (!Number.isFinite(count) || count < 0) continue;

    const aggKey = `${bankId}|${channel}|${hourMs}`;
    aggregated.set(aggKey, (aggregated.get(aggKey) ?? 0) + count);
  }

  seenRaw.clear();

  const entries = Array.from(aggregated.entries());
  const BATCH_SIZE = 4_000;
  await db.transaction(async (tx) => {
    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
      const slice = entries.slice(i, i + BATCH_SIZE);
      const batch = slice.map(([key, volume]) => {
        const [bankId, channel, msStr] = key.split('|');
        return {
          isReplay: false,
          bankId,
          channel,
          hourStart: new Date(Number(msStr)),
          volume,
        };
      });
      await tx
        .insert(schema.hourlyVolumes)
        .values(batch)
        .onConflictDoNothing();
    }
  });

  console.log(
    `Imported ${entries.length.toLocaleString()} hourly_volumes rows (${duplicates} duplicates skipped, ${missingValues} missing measurements preserved as absent).`,
  );

  return { packDir, importedHours: entries.length };
}

/**
 * Seeds all mutable live state: calibrated thresholds, calendar + declared events,
 * audit log, historical peak labels, held-out evaluations, initial live forecasts +
 * October backtest runs, paired event comparisons, and active forecast-linked alerts.
 */
export async function seedMutableLiveState(
  db: NodePgDatabase<typeof schema>,
  options: { force?: boolean } = {},
): Promise<{
  eventsCount: number;
  peakLabelsCount: number;
  auditCount: number;
  forecastRunsCount: number;
  alertsCount: number;
}> {
  const packDir = resolveStudentPackDir();
  const referenceTime = getAppReferenceTime();

  if (!options.force) {
    const [existing] = await db
      .select({ id: schema.events.id })
      .from(schema.events)
      .where(and(
        eq(schema.events.isReplay, false),
        eq(schema.events.externalId, 'DEMO_AADL_PENDING'),
      ))
      .limit(1);
    if (existing) {
      return {
        eventsCount: 0,
        peakLabelsCount: 0,
        auditCount: 0,
        forecastRunsCount: 0,
        alertsCount: 0,
      };
    }
  }

  // 1. Calibrated alert thresholds (both 24h & 1h windows)
  for (const t of CALIBRATED_THRESHOLDS) {
    await db
      .insert(schema.alertThresholds)
      .values({ ...t, updatedBy: 'operator@satim.demo', updatedAt: referenceTime })
      .onConflictDoUpdate({
        target: [schema.alertThresholds.channel, schema.alertThresholds.windowHours],
        set: {
          absoluteVolume: t.absoluteVolume,
          surgePct: t.surgePct,
          updatedBy: 'operator@satim.demo',
          updatedAt: referenceTime,
        },
      });
  }

  // Look up user & bank metadata maps
  const allUsers = await db.select().from(schema.users);
  const userByEmail = new Map(allUsers.map((u) => [u.email.toLowerCase(), u]));
  const allBanks = await db.select().from(schema.banks);
  const bankById = new Map(allBanks.map((b) => [b.id, b]));

  const datasetUserIdToEmail = new Map<string, string>();
  if (packDir) {
    for (const row of parseCsv(readFileSync(resolve(packDir, 'users.csv'), 'utf8'))) {
      datasetUserIdToEmail.set(row.user_id.trim(), row.email.trim().toLowerCase());
    }
  }

  const resolveActor = (datasetUserId?: string | null) => {
    const email = (datasetUserId ? datasetUserIdToEmail.get(datasetUserId.trim()) : undefined)
      ?? 'operator@satim.demo';
    const record = userByEmail.get(email) ?? userByEmail.get('operator@satim.demo');
    return {
      id: record?.id ?? null,
      email: record?.email ?? email,
      role: record?.role ?? ('OPERATOR' as const),
    };
  };

  // 2. Import Calendar & Declared Events
  const eventIdByExternal = new Map<string, string>();
  const insertedEvents: schema.EventRecord[] = [];
  let peakLabelsCount = 0;
  let auditCount = 0;
  let forecastRunsCount = 0;
  let alertsCount = 0;

  await db.transaction(async (tx) => {
    // Clean any legacy non-dataset demo events on first real dataset seed
    if (!options.force) {
      const legacyEvents = await tx
        .select({ id: schema.events.id })
        .from(schema.events)
        .where(and(eq(schema.events.isReplay, false), isNull(schema.events.externalId)));
      if (legacyEvents.length > 0) {
        const legacyIds = legacyEvents.map((e) => e.id);
        const legacyRuns = await tx
          .select({ id: schema.forecastRuns.id })
          .from(schema.forecastRuns)
          .where(eq(schema.forecastRuns.isReplay, false));
        const legacyRunIds = legacyRuns.map((r) => r.id);
        if (legacyRunIds.length > 0) {
          await tx.delete(schema.alerts).where(inArray(schema.alerts.forecastRunId, legacyRunIds));
          await tx.delete(schema.forecastEventComparisons).where(inArray(schema.forecastEventComparisons.runId, legacyRunIds));
          await tx.delete(schema.forecastRunEvents).where(inArray(schema.forecastRunEvents.runId, legacyRunIds));
          await tx.delete(schema.forecastPoints).where(inArray(schema.forecastPoints.runId, legacyRunIds));
          await tx.delete(schema.forecastRuns).where(inArray(schema.forecastRuns.id, legacyRunIds));
        }
        await tx.delete(schema.alerts).where(isNull(schema.alerts.forecastRunId));
        await tx.delete(schema.eventForecastRefreshes).where(inArray(schema.eventForecastRefreshes.eventId, legacyIds));
        await tx.delete(schema.eventDeclarationRequests).where(inArray(schema.eventDeclarationRequests.eventId, legacyIds));
        await tx.delete(schema.eventHistory).where(inArray(schema.eventHistory.eventId, legacyIds));
        await tx.delete(schema.eventVersions).where(inArray(schema.eventVersions.eventId, legacyIds));
        await tx.delete(schema.events).where(inArray(schema.events.id, legacyIds));
      }
    }

    const toInsertEvents: Array<typeof schema.events.$inferInsert> = [];

    /**
     * Keep virtually the entire 2026 Algerian calendar & bank-declared event dataset
     * (~80+ authentic events across all 12 months and all 5 banks), while:
     *  1. Skipping 3 vague 20–55 day background seasons (Summer tourism, generic sales)
     *  2. Trimming overly broad 5–30 day spans to their focused 2–3 day peak operational window
     *     so Overview calendars, Events calendars, and Forecast charts stay rich yet uncluttered.
     */
    const CURATED_EVENT_CUTOFF = new Date('2026-01-01T00:00:00+01:00');
    const EXCLUDED_BACKGROUND_IDS = new Set([
      'CAL_0084', // 55-day Saison Estivale background
      'CAL_0091', // 20-day Soldes d'Hiver background
      'CAL_0092', // 21-day Soldes d'Été background
    ]);

    const FOCUSED_WINDOW_OVERRIDES: Record<string, { startAt: string; endAt: string; expectedImpact?: schema.EventImpact }> = {
      // Trim 10–30 day national waves to their peak 2–3 day operational surge window
      CAL_0019: { startAt: '2026-02-19T08:00:00+01:00', endAt: '2026-02-21T22:00:00+01:00' }, // Ramadan opening surge
      CAL_0020: { startAt: '2026-03-16T08:00:00+01:00', endAt: '2026-03-18T22:00:00+01:00' }, // Pré-Aïd el-Fitr peak
      CAL_0022: { startAt: '2026-05-24T08:00:00+01:00', endAt: '2026-05-26T22:00:00+01:00' }, // Pré-Aïd el-Adha peak
      CAL_0077: { startAt: '2026-07-27T08:00:00+01:00', endAt: '2026-07-29T20:00:00+01:00' }, // Inscriptions Univ peak
      CAL_0078: { startAt: '2026-09-01T08:00:00+01:00', endAt: '2026-09-03T20:00:00+01:00' }, // Rentrée Scolaire peak
      CAL_0086: { startAt: '2026-11-02T09:00:00+01:00', endAt: '2026-11-03T21:00:00+01:00', expectedImpact: 'high' }, // SILA 2026 surge inside 7d forecast!
      CAL_0088: { startAt: '2026-12-22T09:00:00+01:00', endAt: '2026-12-24T20:00:00+01:00' }, // FPA 2026 peak
      CAL_0094: { startAt: '2026-11-27T09:00:00+01:00', endAt: '2026-11-28T23:00:00+01:00' }, // Black Friday weekend
      DEC_0014: { startAt: '2026-11-10T08:00:00+01:00', endAt: '2026-11-11T20:00:00+01:00' }, // AADL 3 Wave 1
      DEC_0043: { startAt: '2026-11-06T09:00:00+01:00', endAt: '2026-11-06T19:00:00+01:00' }, // Pending Bank D campaign
    };

    /** Cap any generic multi-week event (> 3 days) cleanly to its peak 2-day core window. */
    function trimOverlongWindow(
      extId: string,
      rawStart: Date,
      rawEnd: Date,
      mlEventType: string,
    ): { startAt: Date; endAt: Date } {
      const override = FOCUSED_WINDOW_OVERRIDES[extId];
      if (override) {
        return { startAt: new Date(override.startAt), endAt: new Date(override.endAt) };
      }
      const durationDays = (rawEnd.getTime() - rawStart.getTime()) / (24 * HOUR_MS);
      if (durationDays <= 3.1) {
        return { startAt: rawStart, endAt: rawEnd };
      }
      // For paydays/pensions/long campaigns, focus on the peak 2-day onset window
      const maxDays = mlEventType.includes('salaires') ? 2 : 2;
      const startAlgiers = new Date(rawStart.getTime() + HOUR_MS).toISOString().slice(0, 10);
      const trimmedStart = new Date(`${startAlgiers}T08:00:00+01:00`);
      const trimmedEnd = new Date(trimmedStart.getTime() + (maxDays - 1) * 24 * HOUR_MS + 12 * HOUR_MS);
      return { startAt: trimmedStart, endAt: trimmedEnd };
    }

    if (packDir) {
      // 2a. Rich 2026 calendar_events.csv (trimmed to crisp peak windows)
      const calRows = parseCsv(readFileSync(resolve(packDir, 'calendar_events.csv'), 'utf8'));
      for (const row of calRows) {
        const extId = row.event_id.trim();
        if (EXCLUDED_BACKGROUND_IDS.has(extId)) continue;
        const rawStart = new Date(row.start_datetime);
        const rawEnd = new Date(row.end_datetime);
        if (!(rawEnd > rawStart) || rawEnd < CURATED_EVENT_CUTOFF) continue;
        const mlEventType = row.category.trim();
        const { startAt, endAt } = trimOverlongWindow(extId, rawStart, rawEnd, mlEventType);
        const expectedImpact = FOCUSED_WINDOW_OVERRIDES[extId]?.expectedImpact ?? mapDatasetImpact(row.expected_impact);
        const confidence = mapCalendarConfidence(row.validation_status);
        const actor = resolveActor(row.responsible_user);
        const createdAt = new Date(Math.min(startAt.getTime() - 14 * 24 * HOUR_MS, referenceTime.getTime()));

        toInsertEvents.push({
          isReplay: false,
          externalId: extId,
          sourceType: 'calendar',
          mlEventType,
          scopeRegion: row.scope.trim() || 'national',
          estimatedLiftPct: estimatedLiftForEvent(expectedImpact, mlEventType),
          title: row.title.trim(),
          category: mapDatasetCategory(mlEventType),
          startAt,
          endAt,
          channels: mapDatasetChannelsList(row.channels_concerned),
          expectedImpact,
          confidence,
          visibility: 'global',
          status: 'approved',
          bankId: null,
          description: row.description.trim(),
          createdBy: actor.email,
          createdAt,
          updatedAt: createdAt,
        });
      }

      // 2b. Full 2026 declared_events.csv across all 5 banks (trimmed to crisp windows)
      const decRows = parseCsv(readFileSync(resolve(packDir, 'declared_events.csv'), 'utf8'));
      for (const row of decRows) {
        const extId = row.declared_event_id.trim();
        const rawStart = new Date(row.start_datetime);
        const rawEnd = new Date(row.end_datetime);
        const bankId = mapDatasetBank(row.bank_id);
        if (!(rawEnd > rawStart) || !bankId) continue;

        const mlEventType = row.event_type.trim();
        const expectedImpact = FOCUSED_WINDOW_OVERRIDES[extId]?.expectedImpact ?? mapDatasetImpact(row.declared_impact);
        const { visibility, status } = mapDeclaredVisibilityAndStatus(
          row.visibility,
          row.validation_status,
        );
        if (rawEnd < CURATED_EVENT_CUTOFF && status !== 'pending_approval') continue;
        const { startAt, endAt } = trimOverlongWindow(extId, rawStart, rawEnd, mlEventType);
        const actor = resolveActor(row.created_by);
        const rawCreated = row.declared_at ? new Date(row.declared_at) : new Date(startAt.getTime() - 7 * 24 * HOUR_MS);
        const createdAt = new Date(Math.min(rawCreated.getTime(), referenceTime.getTime()));
        const rawUpdated = row.validated_at ? new Date(row.validated_at) : createdAt;
        const clampedUpdated = new Date(Math.min(rawUpdated.getTime(), referenceTime.getTime()));

        toInsertEvents.push({
          isReplay: false,
          externalId: extId,
          sourceType: 'declared',
          mlEventType,
          scopeRegion: 'national',
          estimatedLiftPct: estimatedLiftForEvent(expectedImpact, mlEventType),
          title: row.title.trim(),
          category: mapDatasetCategory(mlEventType),
          startAt,
          endAt,
          channels: mapDatasetChannelsList(row.channels_concerned),
          expectedImpact,
          confidence: status === 'approved' ? 'confirmed' : 'estimated',
          visibility,
          status,
          bankId,
          description: row.description.trim(),
          createdBy: actor.email,
          createdAt,
          updatedAt: clampedUpdated >= createdAt ? clampedUpdated : createdAt,
        });
      }
    }

    // 2c. Actionable live demo spotlight events inside the immediate Nov 1–7 +7d forecast window
    const demoPendingDeclaredAt = new Date('2026-10-31T14:30:00+01:00');
    toInsertEvents.push(
      {
        // Demo scenario (not in the pack): a maintenance window on Bank A's busiest forecast
        // hours (Tue 3 Nov, ~70 % load). Halved capacity pushes the expected load past 100 %,
        // which the Load risk tab and the ops suggestions pick up.
        isReplay: false,
        externalId: 'DEMO_MAINT_BANK_A',
        sourceType: 'declared',
        mlEventType: 'maintenance ou incident planifié',
        scopeRegion: 'national',
        estimatedLiftPct: estimatedLiftForEvent('medium', 'maintenance ou incident planifié'),
        title: 'Mise à jour firmware HSM — frontal d’autorisation BNK_01 (scénario démo)',
        category: 'other',
        startAt: new Date('2026-11-03T09:00:00+01:00'),
        endAt: new Date('2026-11-03T11:00:00+01:00'),
        channels: ['internet', 'mobile', 'pos', 'atm', 'cards'],
        expectedImpact: 'medium',
        confidence: 'confirmed',
        visibility: 'global',
        status: 'approved',
        bankId: 'bank_a',
        description:
          'Planned HSM firmware update on the authorization front end, running in degraded mode (about half capacity) for two hours. Demo scenario.',
        createdBy: 'ops@bank-a.demo',
        createdAt: new Date('2026-10-30T11:00:00+01:00'),
        updatedAt: new Date('2026-10-30T16:00:00+01:00'),
      },
      {
        isReplay: false,
        externalId: 'DEMO_AADL_PENDING',
        sourceType: 'declared',
        mlEventType: 'tranche AADL',
        scopeRegion: 'Centre (Alger)',
        estimatedLiftPct: 34,
        title: 'AADL 3 Installment Pre-Registration Window — Bank A',
        category: 'housing_deadline',
        startAt: new Date('2026-11-04T09:00:00+01:00'),
        endAt: new Date('2026-11-04T21:00:00+01:00'),
        channels: ['internet', 'mobile'],
        expectedImpact: 'high',
        confidence: 'estimated',
        visibility: 'global',
        status: 'pending_approval',
        bankId: 'bank_a',
        description:
          'Scheduled CIB/Edahabia online installment window declared by Bank A ahead of the main November wave. Pending central operator approval.',
        createdBy: 'ops@bank-a.demo',
        createdAt: demoPendingDeclaredAt,
        updatedAt: demoPendingDeclaredAt,
      },
      {
        isReplay: false,
        externalId: 'DEMO_SONELGAZ_NOV5',
        sourceType: 'calendar',
        mlEventType: 'échéance administrative ou financière',
        scopeRegion: 'national',
        estimatedLiftPct: 26,
        title: 'Échéance Paiement Factures Sonelgaz & Télécoms (Nov. 2026)',
        category: 'other',
        startAt: new Date('2026-11-05T09:00:00+01:00'),
        endAt: new Date('2026-11-05T21:00:00+01:00'),
        channels: ['internet', 'mobile', 'atm'],
        expectedImpact: 'high',
        confidence: 'confirmed',
        visibility: 'global',
        status: 'approved',
        bankId: null,
        description:
          'National quarterly utility & telecom e-payment billing deadline driving midday Internet, Mobile, and ATM spikes.',
        createdBy: 'operator@satim.demo',
        createdAt: new Date('2026-10-20T09:00:00+01:00'),
        updatedAt: new Date('2026-10-20T09:00:00+01:00'),
      },
      {
        isReplay: false,
        externalId: 'DEMO_BANK_A_PRIVATE',
        sourceType: 'declared',
        mlEventType: 'campagne banque',
        scopeRegion: 'Centre (Alger)',
        estimatedLiftPct: 18,
        title: 'Internal Mobile Wallet Cashback Campaign — Bank A',
        category: 'other',
        startAt: new Date('2026-11-07T10:00:00+01:00'),
        endAt: new Date('2026-11-07T22:00:00+01:00'),
        channels: ['mobile'],
        expectedImpact: 'medium',
        confidence: 'confirmed',
        visibility: 'org_private',
        status: 'org_private',
        bankId: 'bank_a',
        description:
          'Private Bank A promotional campaign tracked exclusively inside Bank A tenant forecasts.',
        createdBy: 'ops@bank-a.demo',
        createdAt: new Date('2026-10-30T11:00:00+01:00'),
        updatedAt: new Date('2026-10-30T11:00:00+01:00'),
      },
      {
        isReplay: false,
        externalId: 'DEMO_BANK_B_REJECTED',
        sourceType: 'declared',
        mlEventType: 'campagne banque',
        scopeRegion: 'Ouest (Oran)',
        estimatedLiftPct: 16,
        title: 'Merchant POS Flash Promotion — Bank B',
        category: 'other',
        startAt: new Date('2026-11-03T10:00:00+01:00'),
        endAt: new Date('2026-11-03T20:00:00+01:00'),
        channels: ['pos', 'cards'],
        expectedImpact: 'medium',
        confidence: 'proposed',
        visibility: 'global',
        status: 'rejected',
        bankId: 'bank_b',
        description:
          'Proposed regional POS promotion submitted without finalized merchant volume schedule.',
        createdBy: 'ops@bank-b.demo',
        createdAt: new Date('2026-10-29T10:00:00+01:00'),
        updatedAt: new Date('2026-10-30T16:15:00+01:00'),
      },
    );

    const returned = await tx.insert(schema.events).values(toInsertEvents)
      .onConflictDoNothing()
      .returning();
    for (const ev of returned) {
      insertedEvents.push(ev);
      if (ev.externalId) eventIdByExternal.set(ev.externalId, ev.id);
    }

    // 3. Populate event_versions & event_history
    const versionRows: Array<typeof schema.eventVersions.$inferInsert> = [];
    const historyRows: Array<typeof schema.eventHistory.$inferInsert> = [];

    for (const ev of insertedEvents) {
      const isEligible =
        (ev.sourceType === 'calendar' && ev.confidence !== 'proposed')
        || (ev.sourceType === 'declared' && (ev.status === 'approved' || ev.status === 'org_private'));

      versionRows.push({
        eventId: ev.id,
        version: 1,
        recordedAt: ev.updatedAt,
        eligibleAt: isEligible ? ev.updatedAt : null,
        snapshot: {
          title: ev.title,
          category: ev.category,
          start_at: ev.startAt.toISOString(),
          end_at: ev.endAt.toISOString(),
          channels: ev.channels,
          expected_impact: ev.expectedImpact,
          confidence: ev.confidence,
          visibility: ev.visibility,
          status: ev.status,
          bank_id: ev.bankId,
          description: ev.description,
        },
      });

      const creator = userByEmail.get(ev.createdBy.toLowerCase());
      historyRows.push({
        eventId: ev.id,
        action: 'created',
        actorEmail: ev.createdBy,
        actorRole: creator?.role ?? (ev.bankId ? 'BANK_ADMIN' : 'OPERATOR'),
        previousStatus: null,
        newStatus: ev.sourceType === 'declared' && ev.status !== 'org_private' ? 'pending_approval' : ev.status,
        comment: ev.externalId === 'DEMO_AADL_PENDING'
          ? 'Submitted ahead of the November installment window.'
          : null,
        createdAt: ev.createdAt,
      });

      if (ev.sourceType === 'declared' && (ev.status === 'approved' || ev.status === 'rejected')) {
        historyRows.push({
          eventId: ev.id,
          action: ev.status === 'approved' ? 'approved' : 'rejected',
          actorEmail: 'operator@satim.demo',
          actorRole: 'OPERATOR',
          previousStatus: 'pending_approval',
          newStatus: ev.status,
          comment: ev.status === 'approved'
            ? 'Validated for network forecast inclusion.'
            : 'Rejected during governance review.',
          createdAt: ev.updatedAt,
        });
      }
    }

    if (versionRows.length > 0) {
      await tx.insert(schema.eventVersions).values(versionRows);
    }
    if (historyRows.length > 0) {
      await tx.insert(schema.eventHistory).values(historyRows);
    }

    // 4. Import event_audit_log.csv -> audit_entries
    const auditRows: Array<typeof schema.auditEntries.$inferInsert> = [];
    if (packDir) {
      const rawAudit = parseCsv(readFileSync(resolve(packDir, 'event_audit_log.csv'), 'utf8'));
      const eventByExtRecord = new Map(insertedEvents.filter((e) => e.externalId).map((e) => [e.externalId!, e]));
      for (const row of rawAudit) {
        const extId = row.entity_id.trim();
        const linked = eventByExtRecord.get(extId);
        const actor = resolveActor(row.actor_user_id);
        const actionRaw = row.action.trim().toUpperCase();
        const action =
          actionRaw === 'APPROVE'
            ? 'event_approved'
            : actionRaw === 'REJECT'
              ? 'event_rejected'
              : actionRaw === 'UPDATE'
                ? 'event_updated'
                : 'event_created';

        const field = row.field_changed.trim();
        auditRows.push({
          action,
          targetType: 'event',
          targetId: linked?.id ?? extId,
          bankId: linked?.bankId ?? null,
          actorId: actor.id,
          actorEmail: actor.email,
          actorRole: actor.role,
          before: row.old_value.trim() ? { [field || 'value']: row.old_value.trim() } : null,
          after: row.new_value.trim() ? { [field || 'value']: row.new_value.trim() } : null,
          comment: row.comment.trim() || null,
          occurredAt: new Date(row.action_timestamp),
        });
      }
    }

    const demoPendingEvent = insertedEvents.find((e) => e.externalId === 'DEMO_AADL_PENDING');
    if (demoPendingEvent) {
      const bankAdmin = userByEmail.get('ops@bank-a.demo');
      auditRows.push({
        action: 'event_created',
        targetType: 'event',
        targetId: demoPendingEvent.id,
        bankId: 'bank_a',
        actorId: bankAdmin?.id ?? null,
        actorEmail: 'ops@bank-a.demo',
        actorRole: 'BANK_ADMIN',
        before: null,
        after: { status: 'pending_approval', title: demoPendingEvent.title },
        comment: 'Submitted 4 days ahead of AADL 3 pre-registration installment window.',
        occurredAt: demoPendingDeclaredAt,
      });
    }

    if (auditRows.length > 0) {
      await tx.insert(schema.auditEntries).values(auditRows);
      auditCount = auditRows.length;
    }

    // 5. Import peak_labels_train.csv -> historical_peak_labels
    if (packDir) {
      const rawLabels = parseCsv(readFileSync(resolve(packDir, 'peak_labels_train.csv'), 'utf8'));
      const labelRows: Array<typeof schema.historicalPeakLabels.$inferInsert> = [];
      for (const row of rawLabels) {
        const channel = mapDatasetChannel(row.channel);
        if (!channel) continue;
        const startAt = new Date(row.start_datetime);
        const endAt = new Date(row.end_datetime);
        if (!(endAt > startAt)) continue;
        const linkedExt = row.linked_event_id.trim();
        labelRows.push({
          id: row.label_id.trim(),
          startAt,
          endAt,
          bankId: mapDatasetBank(row.bank_id),
          channel,
          labelType: row.label_type.trim(),
          linkedEventId: linkedExt ? (eventIdByExternal.get(linkedExt) ?? null) : null,
        });
      }
      if (labelRows.length > 0) {
        await tx.insert(schema.historicalPeakLabels).values(labelRows).onConflictDoNothing();
        peakLabelsCount = labelRows.length;
      }
    }

    // 6. Held-out October 2026 forecast_evaluations (from docs/BACKEND_DASHBOARD_HANDOFF.md)
    const evalWindowStart = new Date('2026-10-01T00:00:00+01:00');
    const evalWindowEnd = new Date('2026-11-01T00:00:00+01:00');
    const heldOutSpecs: Array<{
      horizon: schema.ForecastHorizon;
      mape: string;
      baselineMape: string;
      peakHits: number;
      actualPeaks: number;
      falseAlarms: number;
      actualNonPeaks: number;
    }> = [
      { horizon: '1h', mape: '8.8300', baselineMape: '16.5800', peakHits: 142, actualPeaks: 144, falseAlarms: 6, actualNonPeaks: 600 },
      { horizon: '24h', mape: '9.1600', baselineMape: '16.5800', peakHits: 142, actualPeaks: 144, falseAlarms: 6, actualNonPeaks: 600 },
      { horizon: '7d', mape: '9.5300', baselineMape: '16.8500', peakHits: 142, actualPeaks: 144, falseAlarms: 1, actualNonPeaks: 600 },
    ];

    await tx.insert(schema.forecastEvaluations).values(
      heldOutSpecs.map((spec) => ({
        bankId: null,
        channel: 'all',
        horizon: spec.horizon,
        windowStart: evalWindowStart,
        windowEnd: evalWindowEnd,
        modelVersion: 'count-v2+peak-v2 (trained through 2026-10-31)',
        baselineName: 'Same hour last week',
        mape: spec.mape,
        baselineMape: spec.baselineMape,
        peakHits: spec.peakHits,
        actualPeaks: spec.actualPeaks,
        falseAlarms: spec.falseAlarms,
        actualNonPeaks: spec.actualNonPeaks,
        evaluatedAt: referenceTime,
      })),
    );

    // 7. Generate initial live forecasts (Nov 1–7, 168h) + October backtest runs (Oct 1–31, 744h)
    //    computed directly from real hourly_volumes in Postgres!
    const historyWindowStart = new Date(referenceTime.getTime() - 56 * 24 * HOUR_MS);
    const recentObs = await tx
      .select({
        bankId: schema.hourlyVolumes.bankId,
        channel: schema.hourlyVolumes.channel,
        hourStart: schema.hourlyVolumes.hourStart,
        volume: schema.hourlyVolumes.volume,
      })
      .from(schema.hourlyVolumes)
      .where(and(
        eq(schema.hourlyVolumes.isReplay, false),
        gte(schema.hourlyVolumes.hourStart, historyWindowStart),
        lt(schema.hourlyVolumes.hourStart, referenceTime),
      ));

    // Build lookup: (bankId|channel|dow|hour) -> volumes[] AND exact (bankId|channel|hourMs) -> volume
    const slotHistory = new Map<string, number[]>();
    const exactObs = new Map<string, number>();
    for (const row of recentObs) {
      const algiers = new Date(row.hourStart.getTime() + HOUR_MS);
      const slotKey = `${row.bankId}|${row.channel}|${algiers.getUTCDay()}|${algiers.getUTCHours()}`;
      const list = slotHistory.get(slotKey) ?? [];
      list.push(row.volume);
      slotHistory.set(slotKey, list);
      exactObs.set(`${row.bankId}|${row.channel}|${row.hourStart.getTime()}`, row.volume);
    }

    const usualFor = (bankId: AppBankId, channel: AppChannelId, hourMs: number): number => {
      const algiers = new Date(hourMs + HOUR_MS);
      const slotKey = `${bankId}|${channel}|${algiers.getUTCDay()}|${algiers.getUTCHours()}`;
      const samples = slotHistory.get(slotKey);
      if (samples && samples.length > 0) {
        return median(samples.slice(-4));
      }
      // Fallback when CSV wasn't imported (e.g. minimal CI)
      const cutoff = BANK_CHANNEL_HOURLY_CUTOFF[bankId][channel];
      const h = algiers.getUTCHours();
      const diurnal = h >= 8 && h <= 20 ? 0.55 + 0.25 * Math.sin(((h - 8) / 12) * Math.PI) : 0.14;
      return Math.round(cutoff * diurnal);
    };

    const forecastStartMs = Math.ceil(referenceTime.getTime() / HOUR_MS) * HOUR_MS;
    const forecastStart = new Date(forecastStartMs);
    const forecastEndMs = forecastStartMs + 168 * HOUR_MS;

    const eligibleLiveEvents = insertedEvents.filter((ev) => {
      const eligible =
        (ev.sourceType === 'calendar' && ev.confidence !== 'proposed')
        || (ev.sourceType === 'declared' && (ev.status === 'approved' || ev.status === 'org_private'));
      return eligible && ev.startAt.getTime() < forecastEndMs && ev.endAt.getTime() > forecastStartMs;
    });

    const candidateAlerts: Array<typeof schema.alerts.$inferInsert> = [];

    for (const bankId of APP_BANKS) {
      const bankMeta = bankById.get(bankId);
      for (const channel of APP_CHANNELS) {
        // 7a. Future 168h live forecast run (Nov 1 – Nov 7)
        const applicableEvents = eligibleLiveEvents.filter((ev) => {
          if (!ev.channels.includes(channel)) return false;
          if (ev.sourceType === 'declared') return ev.bankId === bankId;
          return regionMatchesBank(ev.scopeRegion, bankMeta?.primaryRegions);
        });

        const [run] = await tx
          .insert(schema.forecastRuns)
          .values({
            isReplay: false,
            requestKey: `live-init:${forecastStart.toISOString()}:${bankId}:${channel}`,
            bankId,
            channel,
            issuedAt: referenceTime,
            forecastStart,
            horizonHours: 168,
            modelVersion: 'fallback-v1 (student-pack calibrated)',
            intervalLevel: '0.8000',
          })
          .returning({ id: schema.forecastRuns.id });
        forecastRunsCount += 1;

        if (applicableEvents.length > 0) {
          await tx.insert(schema.forecastRunEvents).values(
            applicableEvents.map((ev) => ({ runId: run.id, eventId: ev.id, version: 1 })),
          );
        }

        const cutoff = BANK_CHANNEL_HOURLY_CUTOFF[bankId][channel];
        const pointRows: Array<typeof schema.forecastPoints.$inferInsert> = [];
        const comparisonRows: Array<typeof schema.forecastEventComparisons.$inferInsert> = [];

        let bestPeakForSeries: {
          hourStart: Date;
          forecastVolume: number;
          usualVolume: number;
          peakScore: number;
          trigger: schema.AlertTrigger;
          surgePct: number;
          event: schema.EventRecord | null;
        } | null = null;

        for (let offset = 0; offset < 168; offset += 1) {
          const hourMs = forecastStartMs + offset * HOUR_MS;
          const hourStart = new Date(hourMs);
          const usualVolume = usualFor(bankId, channel, hourMs);

          let totalMult = 0;
          const activeHere: Array<{ ev: schema.EventRecord; mult: number }> = [];
          for (const ev of applicableEvents) {
            const m = eventMultiplierForHour(ev, hourMs);
            if (m !== 0) {
              totalMult += m;
              activeHere.push({ ev, mult: m });
            }
          }

          const jitter = 1 + 0.025 * deterministicJitter(hourMs / HOUR_MS + bankId.charCodeAt(5) * 13);
          const forecastVolume = Math.max(0, Math.round(usualVolume * (1 + totalMult) * jitter));
          const spreadPct = 0.095 + Math.min(0.06, (offset / 168) * 0.055);
          const halfWidth = Math.max(10, Math.round(forecastVolume * spreadPct));
          const lowerBound = Math.max(0, forecastVolume - halfWidth);
          const upperBound = forecastVolume + halfWidth;

          const surgePct = usualVolume > 0 ? ((forecastVolume - usualVolume) / usualVolume) * 100 : 0;
          const ratioToCutoff = cutoff > 0 ? forecastVolume / cutoff : 0;
          const rawScore = Math.max(
            0,
            Math.min(
              0.99,
              (ratioToCutoff >= 1 ? 0.55 + (ratioToCutoff - 1) * 1.1 : ratioToCutoff * 0.25)
                + (surgePct >= 25 ? 0.35 : Math.max(0, surgePct / 100)),
            ),
          );
          const peakScore = Math.round(rawScore * 1000) / 1000;
          const crossesAbs = forecastVolume >= cutoff;
          const crossesSurge = usualVolume >= Math.max(250, Math.round(cutoff * 0.45)) && surgePct >= 32;
          const isPeak = (crossesAbs && (ratioToCutoff >= 1.1 || crossesSurge)) || ratioToCutoff >= 1.18;

          const peakDrivers: schema.PeakDriver[] = activeHere.length > 0
            ? [
                { name: `Active event: ${activeHere[0].ev.mlEventType ?? activeHere[0].ev.category}`, points: 64.5 },
                { name: 'Event impact & window overlap', points: 24.1 },
                { name: 'Intraday weekday baseline pattern', points: 11.4 },
              ]
            : [
                { name: 'Weekly & intraday seasonal peak', points: 62.0 },
                { name: 'Recent 4-week trend level', points: 38.0 },
              ];

          pointRows.push({
            runId: run.id,
            hourStart,
            forecastVolume,
            lowerBound,
            upperBound,
            usualVolume,
            peakScore,
            isPeak,
            peakDrivers: isPeak ? peakDrivers : null,
          });

          // Paired with/without event comparison rows
          for (const { ev, mult } of activeHere) {
            const withoutMult = totalMult - mult;
            const forecastWithoutEvent = Math.max(0, Math.round(usualVolume * (1 + withoutMult) * jitter));
            comparisonRows.push({
              runId: run.id,
              eventId: ev.id,
              hourStart,
              forecastWithoutEvent,
            });
          }

          if (isPeak && forecastVolume >= 250) {
            const trigger: schema.AlertTrigger =
              crossesAbs && crossesSurge ? 'both' : crossesAbs ? 'absolute' : 'surge';
            const topEvent = activeHere.sort((a, b) => Math.abs(b.mult) - Math.abs(a.mult))[0]?.ev ?? null;
            if (!bestPeakForSeries || peakScore > bestPeakForSeries.peakScore || forecastVolume > bestPeakForSeries.forecastVolume) {
              bestPeakForSeries = {
                hourStart,
                forecastVolume,
                usualVolume,
                peakScore,
                trigger,
                surgePct: Math.round(surgePct * 10) / 10,
                event: topEvent,
              };
            }
          }
        }

        await tx.insert(schema.forecastPoints).values(pointRows);
        if (comparisonRows.length > 0) {
          await tx.insert(schema.forecastEventComparisons).values(comparisonRows);
        }

        if (bestPeakForSeries) {
          const leadHours = Math.max(1, Math.round((bestPeakForSeries.hourStart.getTime() - forecastStartMs) / HOUR_MS));
          const horizon: schema.ForecastHorizon = leadHours <= 1 ? '1h' : leadHours <= 24 ? '24h' : '7d';
          const severity: schema.AlertSeverity =
            bestPeakForSeries.peakScore >= 0.75 || bestPeakForSeries.forecastVolume >= cutoff * 1.15
              ? 'high'
              : bestPeakForSeries.peakScore >= 0.45
                ? 'medium'
                : 'low';
          const eventTitle = bestPeakForSeries.event?.title ?? 'seasonal intraday demand';
          const surgeText = bestPeakForSeries.surgePct > 0 ? `+${bestPeakForSeries.surgePct}% vs usual` : 'above hourly threshold';

          candidateAlerts.push({
            type: 'expected_volume_peak',
            severity,
            horizon,
            channel,
            bankId,
            eventId: bestPeakForSeries.event?.id ?? null,
            peakAt: bestPeakForSeries.hourStart,
            forecastVolume: bestPeakForSeries.forecastVolume,
            thresholdValue: cutoff,
            forecastRunId: run.id,
            trigger: bestPeakForSeries.trigger,
            thresholdWindowHours: 1,
            absoluteThreshold: cutoff,
            surgeThresholdPct: 28,
            reason: `Expected volume peak (${surgeText}) associated with ${eventTitle}.`,
            suggestedAction:
              channel === 'internet'
                ? 'Freeze gateway deployments and verify 3DS/OTP capacity with acquiring bank.'
                : channel === 'atm'
                  ? 'Confirm ATM cash replenishment and switch routing readiness for peak window.'
                  : channel === 'mobile'
                    ? 'Verify mobile switch throughput and push/OTP latency ahead of peak hour.'
                    : 'Monitor acquiring authorization latency and merchant batching during peak window.',
            status: 'active',
            createdAt: referenceTime,
          });
        }

        // 7b. October 2026 historical backtest run (31 days = 744h) for Overview past-24h & History tab
        const backtestStart = new Date('2026-10-01T00:00:00+01:00');
        const backtestIssued = new Date('2026-09-30T23:00:00+01:00');
        const [btRun] = await tx
          .insert(schema.forecastRuns)
          .values({
            isReplay: false,
            requestKey: `live-backtest:2026-10:${bankId}:${channel}`,
            bankId,
            channel,
            issuedAt: backtestIssued,
            forecastStart: backtestStart,
            horizonHours: 744,
            modelVersion: 'count-v2+peak-v2 (october backtest)',
            intervalLevel: '0.8000',
          })
          .returning({ id: schema.forecastRuns.id });
        forecastRunsCount += 1;

        const btPoints: Array<typeof schema.forecastPoints.$inferInsert> = [];
        for (let h = 0; h < 744; h += 1) {
          const hourMs = backtestStart.getTime() + h * HOUR_MS;
          const obs = exactObs.get(`${bankId}|${channel}|${hourMs}`);
          const usual = usualFor(bankId, channel, hourMs);
          // Model tracks actual within ~5–8% daily WAPE (matching realistic held-out behavior)
          const dayIdx = Math.floor(h / 24);
          const errFactor =
            1
            + 0.065 * deterministicJitter(dayIdx * 13 + bankId.charCodeAt(5) * 29)
            + 0.045 * deterministicJitter(h * 7 + channel.charCodeAt(0));
          const forecastVolume = Math.max(0, Math.round((obs ?? usual) * errFactor));
          const half = Math.max(8, Math.round(forecastVolume * 0.11));
          const isPeak = forecastVolume >= cutoff;
          btPoints.push({
            runId: btRun.id,
            hourStart: new Date(hourMs),
            forecastVolume,
            lowerBound: Math.max(0, forecastVolume - half),
            upperBound: forecastVolume + half,
            usualVolume: usual,
            peakScore: isPeak ? 0.82 : 0.08,
            isPeak,
            peakDrivers: null,
          });
        }
        await tx.insert(schema.forecastPoints).values(btPoints);
      }
    }

    // Curate 4 crisp, channel-distinct active alerts with realistic High/Medium/Low spread
    const sortedCandidates = [...candidateAlerts].sort((a, b) => b.forecastVolume - a.forecastVolume);
    const curatedAlerts: Array<typeof schema.alerts.$inferInsert> = [];
    const usedChannels = new Set<string>();
    const preferredOrder: Array<{ bankId?: string; channel: string; severity: schema.AlertSeverity }> = [
      { bankId: 'bank_c', channel: 'atm', severity: 'high' },
      { bankId: 'bank_a', channel: 'internet', severity: 'medium' },
      { bankId: 'bank_b', channel: 'mobile', severity: 'medium' },
      { bankId: 'bank_a', channel: 'pos', severity: 'low' },
    ];

    for (const pref of preferredOrder) {
      const match =
        sortedCandidates.find((a) => a.bankId === pref.bankId && a.channel === pref.channel)
        ?? sortedCandidates.find((a) => a.channel === pref.channel && !usedChannels.has(a.channel));
      if (match) {
        usedChannels.add(match.channel);
        curatedAlerts.push({ ...match, severity: pref.severity });
      }
    }
    if (curatedAlerts.length < 3) {
      for (const cand of sortedCandidates) {
        if (curatedAlerts.length >= 4) break;
        if (usedChannels.has(cand.channel)) continue;
        usedChannels.add(cand.channel);
        curatedAlerts.push(cand);
      }
    }

    // Also seed 2 pre-acknowledged alerts so the Acknowledged tab showcases live governance history
    const activeKeys = new Set(curatedAlerts.map((a) => `${a.bankId}:${a.channel}`));
    const ackCandidates = sortedCandidates
      .filter((a) => !activeKeys.has(`${a.bankId}:${a.channel}`))
      .slice(0, 2)
      .map((cand, idx) => ({
        ...cand,
        severity: (idx === 0 ? 'medium' : 'low') as schema.AlertSeverity,
        status: 'acknowledged' as const,
        acknowledgedBy: 'operator@satim.demo',
        acknowledgedAt: new Date(referenceTime.getTime() - (idx + 1) * 3 * HOUR_MS),
      }));

    const allCuratedAlerts = [...curatedAlerts, ...ackCandidates];
    if (allCuratedAlerts.length > 0) {
      await tx.insert(schema.alerts).values(allCuratedAlerts).onConflictDoNothing();
      alertsCount = curatedAlerts.length;
    }

    // Seed initial two-way notifications (pending submissions for Operator + prior approval for Bank A)
    const pendingForNotif = insertedEvents.filter((e) => e.status === 'pending_approval');
    const initialNotifs: Array<typeof schema.notifications.$inferInsert> = pendingForNotif.map((ev) => ({
      recipientRole: 'OPERATOR',
      recipientBankId: null,
      type: 'event_submitted',
      title: ev.title,
      body: `${ev.bankId ?? 'Member bank'} submitted a declaration for approval.`,
      eventId: ev.id,
      actorEmail: ev.createdBy,
      href: '/events?status=pending',
      readAt: null,
      createdAt: ev.createdAt,
    }));

    const bankAApproved = insertedEvents.find((e) => e.bankId === 'bank_a' && e.status === 'approved');
    if (bankAApproved) {
      initialNotifs.push({
        recipientRole: 'BANK',
        recipientBankId: 'bank_a',
        type: 'event_approved',
        title: bankAApproved.title,
        body: 'Approved by SATIM operations and included in the network forecast.',
        eventId: bankAApproved.id,
        actorEmail: 'operator@satim.demo',
        href: '/bank-space/events',
        readAt: null,
        createdAt: bankAApproved.updatedAt,
      });
    }

    const bankBRejected = insertedEvents.find((e) => e.bankId === 'bank_b' && e.status === 'rejected');
    if (bankBRejected) {
      initialNotifs.push({
        recipientRole: 'BANK',
        recipientBankId: 'bank_b',
        type: 'event_rejected',
        title: bankBRejected.title,
        body: 'Please confirm acquiring merchant hours before resubmitting for network calendar review.',
        eventId: bankBRejected.id,
        actorEmail: 'operator@satim.demo',
        href: '/bank-space/events',
        readAt: null,
        createdAt: bankBRejected.updatedAt,
      });
    }

    if (initialNotifs.length > 0) {
      await tx.insert(schema.notifications).values(initialNotifs);
    }

    console.log(
      `Seeded live state: ${insertedEvents.length} events, ${peakLabelsCount} peak labels, ${auditCount} audit entries, ${forecastRunsCount} forecast runs, ${alertsCount} active alerts, ${initialNotifs.length} notifications.`,
    );
  });

  return {
    eventsCount: insertedEvents.length,
    peakLabelsCount,
    auditCount,
    forecastRunsCount,
    alertsCount,
  };
}

/**
 * Fast demo reset (< 1s): wipes ONLY mutable live state and re-seeds it,
 * keeping immutable hourly_volumes (~350K rows) and replay fixtures intact.
 */
export async function resetMutableLiveState(db: NodePgDatabase<typeof schema>) {
  await db.transaction(async (tx) => {
    const liveRuns = await tx
      .select({ id: schema.forecastRuns.id })
      .from(schema.forecastRuns)
      .where(eq(schema.forecastRuns.isReplay, false));
    const liveRunIds = liveRuns.map((r) => r.id);

    const liveEvents = await tx
      .select({ id: schema.events.id })
      .from(schema.events)
      .where(eq(schema.events.isReplay, false));
    const liveEventIds = liveEvents.map((e) => e.id);

    const replayEvents = await tx
      .select({ id: schema.events.id })
      .from(schema.events)
      .where(eq(schema.events.isReplay, true));
    const replayEventIds = replayEvents.map((e) => e.id);

    if (liveRunIds.length > 0) {
      await tx
        .delete(schema.alerts)
        .where(or(isNull(schema.alerts.forecastRunId), inArray(schema.alerts.forecastRunId, liveRunIds)));
      await tx.delete(schema.forecastEventComparisons).where(inArray(schema.forecastEventComparisons.runId, liveRunIds));
      await tx.delete(schema.forecastRunEvents).where(inArray(schema.forecastRunEvents.runId, liveRunIds));
      await tx.delete(schema.forecastPoints).where(inArray(schema.forecastPoints.runId, liveRunIds));
      await tx.delete(schema.forecastRuns).where(inArray(schema.forecastRuns.id, liveRunIds));
    } else {
      await tx.delete(schema.alerts).where(isNull(schema.alerts.forecastRunId));
    }

    await tx.delete(schema.notifications);
    await tx.delete(schema.forecastEvaluations);
    await tx.delete(schema.historicalPeakLabels);
    await tx.delete(schema.eventDeclarationRequests);

    if (liveEventIds.length > 0) {
      await tx.delete(schema.eventForecastRefreshes).where(inArray(schema.eventForecastRefreshes.eventId, liveEventIds));
      await tx.delete(schema.eventHistory).where(inArray(schema.eventHistory.eventId, liveEventIds));
      await tx.delete(schema.eventVersions).where(inArray(schema.eventVersions.eventId, liveEventIds));
      await tx.delete(schema.events).where(inArray(schema.events.id, liveEventIds));
    }

    if (replayEventIds.length > 0) {
      await tx.delete(schema.auditEntries).where(notInArray(schema.auditEntries.targetId, replayEventIds));
    } else {
      await tx.delete(schema.auditEntries);
    }

    await tx.execute(sql`DELETE FROM ${schema.alertThresholds}`);
  });

  return seedMutableLiveState(db, { force: true });
}
