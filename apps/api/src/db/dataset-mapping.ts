import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { EventConfidence, EventImpact, EventStatus, EventVisibility } from './schema';

export const DEFAULT_REFERENCE_TIME_ISO = '2026-11-01T00:00:00+01:00';

export type AppBankId = 'bank_a' | 'bank_b' | 'bank_c' | 'bank_d' | 'bank_e';
export type DatasetBankId = 'BNK_01' | 'BNK_02' | 'BNK_03' | 'BNK_04' | 'BNK_05';
export type AppChannelId = 'atm' | 'mobile' | 'internet' | 'pos' | 'cards';
export type DatasetChannelId = 'GAB' | 'MOBILE' | 'ECOMMERCE' | 'TPE' | 'GUICHET';

export type AppEventCategory =
  | 'payday'
  | 'ramadan'
  | 'eid'
  | 'school_start'
  | 'football_match'
  | 'housing_deadline'
  | 'ticket_drop'
  | 'national_holiday'
  | 'other';

export const APP_BANKS: readonly AppBankId[] = ['bank_a', 'bank_b', 'bank_c', 'bank_d', 'bank_e'];
export const APP_CHANNELS: readonly AppChannelId[] = ['cards', 'internet', 'mobile', 'pos', 'atm'];

export const DATASET_TO_APP_BANK: Record<DatasetBankId, AppBankId> = {
  BNK_01: 'bank_a',
  BNK_02: 'bank_b',
  BNK_03: 'bank_c',
  BNK_04: 'bank_d',
  BNK_05: 'bank_e',
};

export const APP_TO_DATASET_BANK: Record<AppBankId, DatasetBankId> = {
  bank_a: 'BNK_01',
  bank_b: 'BNK_02',
  bank_c: 'BNK_03',
  bank_d: 'BNK_04',
  bank_e: 'BNK_05',
};

export const DATASET_TO_APP_CHANNEL: Record<DatasetChannelId, AppChannelId> = {
  GAB: 'atm',
  MOBILE: 'mobile',
  ECOMMERCE: 'internet',
  TPE: 'pos',
  GUICHET: 'cards',
};

export const APP_TO_DATASET_CHANNEL: Record<AppChannelId, DatasetChannelId> = {
  atm: 'GAB',
  mobile: 'MOBILE',
  internet: 'ECOMMERCE',
  pos: 'TPE',
  cards: 'GUICHET',
};

export function getAppReferenceTime(): Date {
  const raw = process.env.APP_REFERENCE_TIME?.trim();
  if (raw) {
    if (raw.toLowerCase() === 'now') return new Date();
    const parsed = new Date(raw);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return new Date(DEFAULT_REFERENCE_TIME_ISO);
}

export function resolveStudentPackDir(): string | null {
  const envDir = process.env.STUDENT_PACK_DIR?.trim();
  const candidates = [
    envDir ? resolve(envDir) : null,
    resolve(process.cwd(), 'student_pack_devFest'),
    resolve(process.cwd(), '../../student_pack_devFest'),
    resolve(__dirname, '../../../../student_pack_devFest'),
  ].filter((item): item is string => Boolean(item));

  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'banks.csv'))) return dir;
  }
  return null;
}

export function mapDatasetBank(code?: string | null): AppBankId | null {
  if (!code) return null;
  const trimmed = code.trim() as DatasetBankId;
  return DATASET_TO_APP_BANK[trimmed] ?? null;
}

export function mapDatasetChannel(code?: string | null): AppChannelId | null {
  if (!code) return null;
  const trimmed = code.trim().toUpperCase() as DatasetChannelId;
  return DATASET_TO_APP_CHANNEL[trimmed] ?? null;
}

export function mapDatasetChannelsList(raw: string): AppChannelId[] {
  const seen = new Set<AppChannelId>();
  for (const token of raw.split(',')) {
    const mapped = mapDatasetChannel(token);
    if (mapped) seen.add(mapped);
  }
  return seen.size > 0 ? Array.from(seen) : ['internet'];
}

export function mapDatasetCategory(mlType: string): AppEventCategory {
  const normalized = mlType.trim().toLowerCase();
  if (normalized.includes('salaire') || normalized.includes('pension')) return 'payday';
  if (normalized === 'ramadan') return 'ramadan';
  if (normalized.includes('religieuse') || normalized.includes('aïd') || normalized.includes('aid')) return 'eid';
  if (normalized.includes('rentrée')) return 'school_start';
  if (normalized === 'sport') return 'football_match';
  if (normalized.includes('jour férié')) return 'national_holiday';
  if (normalized.includes('aadl') || normalized.includes('échéance administrative')) return 'housing_deadline';
  if (normalized.includes('billetterie')) return 'ticket_drop';
  return 'other';
}

export function mapDatasetImpact(raw: string): EventImpact {
  const normalized = raw.trim().toLowerCase();
  if (normalized.startsWith('élev') || normalized.startsWith('elev') || normalized === 'high') return 'high';
  if (normalized.startsWith('faibl') || normalized === 'low') return 'low';
  return 'medium';
}

export function mapCalendarConfidence(raw: string): EventConfidence {
  const normalized = raw.trim().toLowerCase();
  if (normalized.startsWith('confirm')) return 'confirmed';
  if (normalized.startsWith('propos')) return 'proposed';
  return 'estimated';
}

export function mapDeclaredVisibilityAndStatus(
  rawVisibility: string,
  rawStatus: string,
): { visibility: EventVisibility; status: EventStatus } {
  const vis = rawVisibility.trim().toLowerCase();
  const st = rawStatus.trim().toLowerCase();

  if (vis === 'organisation_uniquement') {
    return { visibility: 'org_private', status: 'org_private' };
  }
  if (st.startsWith('rejet')) {
    return { visibility: 'global', status: 'rejected' };
  }
  if (st.includes('attente')) {
    return { visibility: 'global', status: 'pending_approval' };
  }
  return { visibility: 'global', status: 'approved' };
}

export function mapDatasetRole(rawRole: string): 'OPERATOR' | 'BANK_ADMIN' | 'BANK_USER' {
  const r = rawRole.trim().toLowerCase();
  if (r === 'administrateur_central') return 'OPERATOR';
  if (r === 'administrateur_banque') return 'BANK_ADMIN';
  return 'BANK_USER';
}

export function estimatedLiftForEvent(impact: EventImpact, mlType?: string | null): number {
  const normalized = (mlType ?? '').toLowerCase();
  if (normalized.includes('maintenance') || normalized.includes('incident')) return -18;
  if (impact === 'high') return 32;
  if (impact === 'medium') return 18;
  return 9;
}

/**
 * Minimal RFC-4180 CSV parser supporting UTF-8 BOM, quoted fields, and escaped quotes.
 */
export function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      values.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  values.push(current);
  return values;
}

export function parseCsv(content: string): Record<string, string>[] {
  const clean = content.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j += 1) {
      row[headers[j]] = cols[j] ?? '';
    }
    rows.push(row);
  }
  return rows;
}
