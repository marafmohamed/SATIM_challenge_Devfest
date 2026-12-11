import { eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema';

const HOUR_MS = 3_600_000;
const CHANNELS = ['internet', 'mobile', 'pos', 'atm', 'cards'];
const BANKS = ['bank_a', 'bank_b'];
const PUBLISHED_BY = 'operator@satim.demo';
const absoluteThreshold = 650;
const surgeThresholdPct = 60;
const peakVolume = 720;
const firstRequestKey = 'demo-overview-v1:bank_a:internet';

export async function seedOverview(db: NodePgDatabase<typeof schema>) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE ${schema.forecastRuns} IN SHARE ROW EXCLUSIVE MODE`);
    const [existing] = await tx.select({ id: schema.forecastRuns.id }).from(schema.forecastRuns)
      .where(eq(schema.forecastRuns.requestKey, firstRequestKey)).limit(1);
    if (existing) return;

    const issuedAt = new Date();
    const currentHour = Math.floor(+issuedAt / HOUR_MS) * HOUR_MS;
    const forecastStart = new Date(Math.ceil(+issuedAt / HOUR_MS) * HOUR_MS);
    const peakAt = new Date(+forecastStart + 6 * HOUR_MS);
    const endAt = new Date(+peakAt + HOUR_MS);
    const horizonHours = 192;
    const [event] = await tx.insert(schema.events).values({
      title: 'Digital payment campaign',
      category: 'other',
      startAt: peakAt,
      endAt,
      channels: ['internet'],
      expectedImpact: 'high',
      confidence: 'confirmed',
      visibility: 'global',
      status: 'approved',
      bankId: 'bank_a',
      description: 'Synthetic campaign used for the Overview forecast and peak example.',
      createdBy: PUBLISHED_BY,
      createdAt: issuedAt,
      updatedAt: issuedAt,
    }).returning();

    await tx.insert(schema.eventHistory).values({
      eventId: event.id,
      action: 'created',
      actorEmail: PUBLISHED_BY,
      actorRole: 'OPERATOR',
      newStatus: 'approved',
      createdAt: issuedAt,
    });
    await tx.insert(schema.eventVersions).values({
      eventId: event.id,
      version: 1,
      recordedAt: issuedAt,
      eligibleAt: issuedAt,
      snapshot: {
        title: event.title,
        category: event.category,
        start_at: peakAt.toISOString(),
        end_at: endAt.toISOString(),
        channels: event.channels,
        expected_impact: event.expectedImpact,
        confidence: event.confidence,
        visibility: event.visibility,
        status: event.status,
        bank_id: event.bankId,
        description: event.description,
      },
    });
    await tx.insert(schema.auditEntries).values({
      action: 'event_created',
      targetType: 'event',
      targetId: event.id,
      bankId: event.bankId,
      actorEmail: PUBLISHED_BY,
      actorRole: 'OPERATOR',
      after: { status: 'approved' },
      occurredAt: issuedAt,
    });
    await tx.insert(schema.alertThresholds).values({
      channel: 'internet',
      windowHours: 1,
      absoluteVolume: absoluteThreshold,
      surgePct: surgeThresholdPct,
      updatedBy: PUBLISHED_BY,
    }).onConflictDoNothing({
      target: [schema.alertThresholds.channel, schema.alertThresholds.windowHours],
    });

    for (const [bankIndex, bankId] of BANKS.entries()) {
      for (const [channelIndex, channel] of CHANNELS.entries()) {
        const [run] = await tx.insert(schema.forecastRuns).values({
          requestKey: `demo-overview-v1:${bankId}:${channel}`,
          bankId,
          channel,
          issuedAt,
          forecastStart,
          horizonHours,
          modelVersion: 'synthetic-overview-v1',
          intervalLevel: '0.9',
        }).returning({ id: schema.forecastRuns.id });
        const isPeakSeries = bankIndex === 0 && channelIndex === 0;
        const usualVolume = 480 - bankIndex * 120 - channelIndex * 55;
        await tx.insert(schema.forecastPoints).values(
          Array.from({ length: horizonHours }, (_, offset) => {
            const forecastVolume = isPeakSeries && offset === 6 ? peakVolume : usualVolume + 20;
            return {
              runId: run.id,
              hourStart: new Date(+forecastStart + offset * HOUR_MS),
              forecastVolume,
              usualVolume,
              lowerBound: forecastVolume - 30,
              upperBound: forecastVolume + 40,
            };
          }),
        );
        const observations = Array.from({ length: 24 }, (_, offset) => ({
          bankId,
          channel,
          hourStart: new Date(currentHour - (24 - offset) * HOUR_MS),
          volume: bankIndex === 0 && offset === 1 ? 0 : usualVolume + (offset % 8) * 5,
        }));
        // One missing observation keeps the two cases distinguishable in the bank totals.
        if (bankIndex === 1 && channelIndex === 0) observations.splice(2, 1);
        await tx.insert(schema.hourlyVolumes).values(observations).onConflictDoNothing();

        if (isPeakSeries) {
          await tx.insert(schema.forecastRunEvents).values({ runId: run.id, eventId: event.id, version: 1 });
          await tx.insert(schema.forecastEventComparisons).values({
            runId: run.id,
            eventId: event.id,
            hourStart: peakAt,
            forecastWithoutEvent: usualVolume + 20,
          });
          await tx.insert(schema.alerts).values({
            bankId,
            channel,
            eventId: event.id,
            peakAt,
            severity: 'high',
            horizon: '24h',
            forecastVolume: peakVolume,
            thresholdValue: absoluteThreshold,
            forecastRunId: run.id,
            trigger: 'absolute',
            thresholdWindowHours: 1,
            absoluteThreshold,
            surgeThresholdPct,
            reason: 'The hourly Internet forecast exceeds the configured count during the digital payment campaign.',
            suggestedAction: 'Verify Internet payment readiness for the expected peak hour.',
            createdAt: issuedAt,
          });
        }
      }
    }
  });
}
