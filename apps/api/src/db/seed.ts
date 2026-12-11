import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
import { resetMutableLiveState, seedImmutableDataset, seedMutableLiveState } from './seed-dataset';
import { seedReplay } from './seed-replay';

loadEnv();
loadEnv({ path: resolve(process.cwd(), '../../.env') });

const DEMO_PASSWORD = process.env.DEMO_ACCOUNT_PASSWORD ?? 'demo1234';

async function seed(): Promise<void> {
  const connectionString =
    process.env.DATABASE_URL ??
    'postgresql://satim:satim_dev@localhost:5432/transaction_forecast';
  const forceReset = process.argv.includes('--reset');

  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });

  try {
    const immutable = await seedImmutableDataset(db, DEMO_PASSWORD);
    if (forceReset) {
      await resetMutableLiveState(db);
    } else {
      await seedMutableLiveState(db);
    }
    await seedReplay(db);
    console.log(
      `Database seeded successfully (dataset: ${immutable.packDir ? 'student_pack_devFest' : 'fallback'}).`,
    );
  } finally {
    await pool.end();
  }
}

seed().catch((err: unknown) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
