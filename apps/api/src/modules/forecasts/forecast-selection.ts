import { and, desc, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import type { DatabaseReader } from '../../db/database.service';
import { banks, events, eventVersions, forecastPoints, forecastRunEvents, forecastRuns } from '../../db/schema';
import { HOUR_MS, type ReadContext } from '../read-context';
import { regionMatchesBank } from './engine/deterministic-fallback.engine';

type Run = typeof forecastRuns.$inferSelect;

export function runSource(run: Pick<Run, 'modelVersion' | 'isReplay'>) {
  if (run.isReplay) return 'replay';
  if (/^nounou-jury-v2(?:\+|$)/.test(run.modelVersion)) return 'model';
  if (run.modelVersion.startsWith('fallback')) return 'fallback';
  return 'unknown';
}

export async function selectForecastRuns(
  db: DatabaseReader, bankIds: string[], channels: string[], context: ReadContext,
) {
  if (!bankIds.length || !channels.length) return [];
  const start = new Date(Math.ceil(+context.asOf / HOUR_MS) * HOUR_MS);
  const replay = Boolean(context.demoStep);
  const candidates = await db.select().from(forecastRuns).where(and(
    inArray(forecastRuns.bankId, bankIds), inArray(forecastRuns.channel, channels),
    eq(forecastRuns.isReplay, replay), lte(forecastRuns.issuedAt, context.asOf),
    lte(forecastRuns.forecastStart, start),
    gt(sql`${forecastRuns.forecastStart} + ${forecastRuns.horizonHours} * interval '1 hour'`, start),
    sql`(select count(*) from ${forecastPoints} where ${forecastPoints.runId} = ${forecastRuns.id}) = ${forecastRuns.horizonHours}`,
  )).orderBy(
    sql`case when ${forecastRuns.modelVersion} like 'nounou-jury-v2%' then 0 else 1 end`,
    desc(forecastRuns.issuedAt), desc(forecastRuns.requestKey), desc(forecastRuns.id),
  );
  if (!candidates.length) return [];

  const latestEvents = replay ? [] : await db.selectDistinctOn([events.id], {
    id: events.id, version: eventVersions.version, eligibleAt: eventVersions.eligibleAt,
    startAt: events.startAt, endAt: events.endAt, bankId: events.bankId,
    sourceType: events.sourceType, channels: events.channels, scopeRegion: events.scopeRegion,
  }).from(events).innerJoin(eventVersions, eq(eventVersions.eventId, events.id))
    .where(eq(events.isReplay, false))
    .orderBy(events.id, desc(eventVersions.version));
  const linked = replay ? [] : await db.select().from(forecastRunEvents)
    .where(inArray(forecastRunEvents.runId, candidates.map((run) => run.id)));
  const links = new Map<string, Map<string, number>>();
  for (const link of linked) {
    const versions = links.get(link.runId) ?? new Map<string, number>();
    versions.set(link.eventId, link.version);
    links.set(link.runId, versions);
  }
  const regions = new Map((replay ? [] : await db.select({
    id: banks.id, regions: banks.primaryRegions,
  }).from(banks).where(inArray(banks.id, bankIds))).map((bank) => [bank.id, bank.regions ?? []]));
  const selected = new Map<string, Run>();
  for (const run of candidates) {
    const key = `${run.bankId}|${run.channel}`;
    if (selected.has(key) || runSource(run) === 'unknown') continue;
    const versions = links.get(run.id);
    const end = +run.forecastStart + run.horizonHours * HOUR_MS;
    const compatible = latestEvents.every((event) => {
      const applies = event.endAt >= run.forecastStart && +event.startAt < end
        && event.channels.includes(run.channel)
        && (event.sourceType === 'declared' ? event.bankId === run.bankId
          : !run.requestKey.startsWith('live-init:') || regionMatchesBank(event.scopeRegion, regions.get(run.bankId) ?? []));
      const version = versions?.get(event.id);
      // The challenge clock selects the forecast window. Current approvals use
      // wall-clock audit timestamps and still apply to that window.
      return applies && event.eligibleAt
        ? version === event.version
        : version === undefined;
    });
    if (compatible) selected.set(key, run);
  }
  return [...selected.values()];
}
