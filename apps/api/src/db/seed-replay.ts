import { eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { recordEventChange } from '../modules/events/event-write.service';
import { DEMO_PHASES, HOUR_MS, REPLAY_BANKS, REPLAY_CHANNELS } from '../modules/read-context';
import * as schema from './schema';

const PEAK = new Date('2026-12-17T13:00:00Z');
const PEAK_VOLUME = 720;
const CUTOFF = 650;
const phases = Object.entries(DEMO_PHASES);

export async function seedReplay(database: NodePgDatabase<typeof schema>) {
  await database.transaction(async (db) => {
    await db.execute(sql`LOCK TABLE ${schema.forecastRuns} IN SHARE ROW EXCLUSIVE MODE`);
    const [seeded] = await db.select({ id: schema.forecastRuns.id }).from(schema.forecastRuns)
      .where(eq(schema.forecastRuns.requestKey, 'overview-replay:day_m7:bank_a:internet'));
    if (seeded) return;

    const people = await db.select().from(schema.users)
      .where(inArray(schema.users.email, ['ops@bank-a.demo', 'operator@satim.demo']));
    const bankAdmin = people.find((person) => person.email === 'ops@bank-a.demo');
    const operator = people.find((person) => person.email === 'operator@satim.demo');
    if (!bankAdmin || !operator) throw new Error('Seed demo accounts before Overview replay.');
    const declaration = new Date(DEMO_PHASES.day_m7);
    const approval = new Date(DEMO_PHASES.day_m6);
    const [event] = await db.insert(schema.events).values({
      isReplay: true,
      title: 'AADL installment campaign',
      description: 'Synthetic payment window for the five-step Overview replay.',
      category: 'housing_deadline',
      startAt: new Date('2026-12-17T08:00:00Z'),
      endAt: new Date('2026-12-17T16:00:00Z'),
      channels: ['internet'],
      expectedImpact: 'high',
      confidence: 'estimated',
      visibility: 'global',
      status: 'approved',
      bankId: 'bank_a',
      createdBy: bankAdmin.email,
      createdAt: declaration,
      updatedAt: approval,
    }).returning();
    await recordEventChange(db, {
      ...event, status: 'pending_approval', updatedAt: declaration,
    }, 1, bankAdmin, null, null);
    await recordEventChange(db, event, 2, operator, 'pending_approval', 'Approved for the synthetic demo.');

    for (const [bankIndex, bankId] of REPLAY_BANKS.entries()) {
      for (const [channelIndex, channel] of REPLAY_CHANNELS.entries()) {
        const usualVolume = 460 - bankIndex * 90 - channelIndex * 65;
        const normalForecast = usualVolume + 15;
        const eventSeries = bankId === 'bank_a' && channel === 'internet';
        const firstHour = +declaration - 24 * HOUR_MS;
        const observationHours = (+new Date(DEMO_PHASES.event_day) - firstHour) / HOUR_MS;
        await db.insert(schema.hourlyVolumes).values(
          Array.from({ length: observationHours }, (_, offset) => {
            const hourStart = new Date(firstHour + offset * HOUR_MS);
            return {
              isReplay: true, bankId, channel, hourStart,
              volume: eventSeries && +hourStart === +PEAK ? PEAK_VOLUME - 19 : normalForecast - 9 + offset % 7,
            };
          }),
        );

        for (const [index, [phase, cutoff]] of phases.entries()) {
          const issuedAt = new Date(cutoff);
          const includesEvent = eventSeries && index >= 2 && issuedAt < PEAK;
          const [run] = await db.insert(schema.forecastRuns).values({
            isReplay: true, requestKey: `overview-replay:${phase}:${bankId}:${channel}`, bankId, channel,
            issuedAt, forecastStart: issuedAt, horizonHours: 168, modelVersion: 'synthetic-replay-v1',
            intervalLevel: '0.9',
          }).returning({ id: schema.forecastRuns.id });
          await db.insert(schema.forecastPoints).values(Array.from({ length: 168 }, (_, offset) => {
            const hourStart = new Date(+issuedAt + offset * HOUR_MS);
            const forecastVolume = includesEvent && +hourStart === +PEAK ? PEAK_VOLUME : normalForecast;
            return {
              runId: run.id, hourStart, forecastVolume, usualVolume,
              lowerBound: forecastVolume - 25, upperBound: forecastVolume + 30,
            };
          }));

          if (includesEvent) {
            await db.insert(schema.forecastRunEvents).values({ runId: run.id, eventId: event.id, version: 2 });
            await db.insert(schema.forecastEventComparisons).values({
              runId: run.id, eventId: event.id, hourStart: PEAK, forecastWithoutEvent: normalForecast,
            });
          }
          if (eventSeries && phase === 'day_m1') {
            await db.insert(schema.alerts).values({
              bankId, channel, eventId: event.id, forecastRunId: run.id, peakAt: PEAK,
              severity: 'high', horizon: '24h', forecastVolume: PEAK_VOLUME, thresholdValue: CUTOFF,
              thresholdWindowHours: 1, absoluteThreshold: CUTOFF, trigger: 'absolute',
              reason: 'The hourly Internet forecast crosses the expected volume threshold during the AADL campaign.',
              suggestedAction: 'Verify Internet payment readiness before the expected peak hour.',
              createdAt: issuedAt,
            });
          }
        }
      }
    }
  });
}
