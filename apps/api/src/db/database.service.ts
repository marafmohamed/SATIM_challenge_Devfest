import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type DatabaseReader = Pick<NodePgDatabase<typeof schema>, 'select' | 'selectDistinctOn'>;

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool: Pool;
  public readonly db: NodePgDatabase<typeof schema>;

  constructor() {
    const connectionString =
      process.env.DATABASE_URL ??
      'postgresql://satim:satim_dev@localhost:5432/transaction_forecast';

    this.pool = new Pool({ connectionString });
    this.db = drizzle(this.pool, { schema });
  }

  async checkConnection(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
