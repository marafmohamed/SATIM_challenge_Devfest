import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

loadEnv();
loadEnv({ path: resolve(process.cwd(), '../../.env') });

const DEMO_PASSWORD = process.env.DEMO_ACCOUNT_PASSWORD ?? 'demo1234';

function hashPassword(plain: string): string {
  return createHash('sha256').update(`satim-demo:${plain}`).digest('hex');
}

async function seed(): Promise<void> {
  const connectionString =
    process.env.DATABASE_URL ??
    'postgresql://satim:satim_dev@localhost:5432/transaction_forecast';

  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });

  try {
    const passwordHash = hashPassword(DEMO_PASSWORD);

    const demoUsers: (typeof schema.users.$inferInsert)[] = [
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

    for (const account of demoUsers) {
      await db
        .insert(schema.users)
        .values(account)
        .onConflictDoNothing({ target: schema.users.email });
    }

    const defaultThresholds: (typeof schema.alertThresholds.$inferInsert)[] = [
      {
        channel: 'all',
        absoluteVolume: 4_500_000,
        surgePct: 25,
        updatedBy: 'operator@satim.demo',
      },
      {
        channel: 'internet',
        absoluteVolume: 2_000_000,
        surgePct: 30,
        updatedBy: 'operator@satim.demo',
      },
      {
        channel: 'mobile',
        absoluteVolume: 1_400_000,
        surgePct: 30,
        updatedBy: 'operator@satim.demo',
      },
      {
        channel: 'pos',
        absoluteVolume: 950_000,
        surgePct: 25,
        updatedBy: 'operator@satim.demo',
      },
      {
        channel: 'atm',
        absoluteVolume: 800_000,
        surgePct: 20,
        updatedBy: 'operator@satim.demo',
      },
      {
        channel: 'cards',
        absoluteVolume: 1_800_000,
        surgePct: 25,
        updatedBy: 'operator@satim.demo',
      },
    ];

    for (const threshold of defaultThresholds) {
      await db
        .insert(schema.alertThresholds)
        .values(threshold)
        .onConflictDoNothing({ target: schema.alertThresholds.channel });
    }

    const existingEvents = await db.select().from(schema.events);
    if (existingEvents.length === 0) {
      const [aadlEvent, paydayEvent, bankBPrivateEvent] = await db
        .insert(schema.events)
        .values([
          {
            title: 'AADL Installment Campaign',
            category: 'housing_deadline',
            startAt: new Date('2026-12-17T08:00:00Z'),
            endAt: new Date('2026-12-17T20:00:00Z'),
            channels: ['internet', 'mobile'],
            expectedImpact: 'high',
            confidence: 'estimated',
            visibility: 'global',
            status: 'pending_approval',
            bankId: 'bank_a',
            description:
              'Scheduled installment payment window declared by Bank A.',
            createdBy: 'ops@bank-a.demo',
          },
          {
            title: 'Public Sector Monthly Payday',
            category: 'payday',
            startAt: new Date('2026-12-24T06:00:00Z'),
            endAt: new Date('2026-12-26T22:00:00Z'),
            channels: ['atm', 'pos', 'cards'],
            expectedImpact: 'high',
            confidence: 'confirmed',
            visibility: 'global',
            status: 'approved',
            bankId: null,
            description:
              'Recurring end-of-month salary disbursement across retail channels.',
            createdBy: 'operator@satim.demo',
          },
          {
            title: 'Bank B Merchant Settlement Promo',
            category: 'bank_campaign',
            startAt: new Date('2026-12-19T09:00:00Z'),
            endAt: new Date('2026-12-19T19:00:00Z'),
            channels: ['pos', 'mobile'],
            expectedImpact: 'medium',
            confidence: 'estimated',
            visibility: 'org_private',
            status: 'org_private',
            bankId: 'bank_b',
            description:
              'Private Bank B merchant acquisition campaign (isolated tenant event).',
            createdBy: 'ops@bank-b.demo',
          },
        ])
        .returning();

      await db.insert(schema.eventHistory).values([
        {
          eventId: aadlEvent.id,
          action: 'created',
          actorEmail: 'ops@bank-a.demo',
          actorRole: 'BANK_ADMIN',
          previousStatus: null,
          newStatus: 'pending_approval',
          comment: 'Submitted 7 days ahead of installment opening.',
        },
        {
          eventId: paydayEvent.id,
          action: 'created',
          actorEmail: 'operator@satim.demo',
          actorRole: 'OPERATOR',
          previousStatus: null,
          newStatus: 'approved',
          comment: 'Confirmed recurring national calendar event.',
        },
        {
          eventId: bankBPrivateEvent.id,
          action: 'created',
          actorEmail: 'ops@bank-b.demo',
          actorRole: 'BANK_ADMIN',
          previousStatus: null,
          newStatus: 'org_private',
          comment: 'Stored as private Bank B calendar entry.',
        },
      ]);

      await db.insert(schema.alerts).values([
        {
          type: 'expected_volume_peak',
          severity: 'high',
          horizon: '24h',
          channel: 'internet',
          bankId: null,
          eventId: aadlEvent.id,
          peakAt: new Date('2026-12-17T14:00:00Z'),
          forecastVolume: 2_480_000,
          thresholdValue: 2_000_000,
          reason:
            'Estimated +38% surge associated with AADL Installment Campaign.',
          suggestedAction:
            'Freeze gateway deployments and verify 3DS/OTP capacity with acquiring bank.',
          status: 'active',
        },
        {
          type: 'expected_volume_peak',
          severity: 'medium',
          horizon: '7d',
          channel: 'atm',
          bankId: 'bank_a',
          eventId: paydayEvent.id,
          peakAt: new Date('2026-12-25T11:00:00Z'),
          forecastVolume: 960_000,
          thresholdValue: 800_000,
          reason:
            'Estimated +22% ATM withdrawal surge during Public Sector Monthly Payday.',
          suggestedAction:
            'Confirm ATM cash replenishment schedules and switch routing checks for Bank A.',
          status: 'active',
        },
        {
          type: 'expected_volume_peak',
          severity: 'low',
          horizon: '7d',
          channel: 'pos',
          bankId: 'bank_b',
          eventId: bankBPrivateEvent.id,
          peakAt: new Date('2026-12-19T16:00:00Z'),
          forecastVolume: 410_000,
          thresholdValue: 350_000,
          reason:
            'Estimated +17% POS activity tied to Bank B Merchant Settlement Promo.',
          suggestedAction:
            'Monitor Bank B POS authorization latency and merchant terminal batching.',
          status: 'active',
        },
      ]);
    } else {
      // Ensure operator account still exists for sanity
      await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, 'operator@satim.demo'));
    }

    console.log(
      'Database seeded successfully (5 demo accounts, thresholds, sample events, history, and alerts).',
    );
  } finally {
    await pool.end();
  }
}

seed().catch((err: unknown) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
