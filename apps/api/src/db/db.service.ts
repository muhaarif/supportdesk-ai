import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { isUuid } from '../common/uuid';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;

@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool: Pool;
  /** Unscoped handle: only for tables without RLS (tenants) and health checks. */
  readonly db: Db;

  constructor(config: ConfigService) {
    this.pool = new Pool({
      connectionString: config.getOrThrow<string>('DATABASE_URL'),
      max: 10,
    });
    this.db = drizzle(this.pool, { schema });
  }

  /**
   * Runs `fn` in a transaction where Postgres RLS only exposes rows of `tenantId`.
   * Every tenant-scoped query in the app must go through here.
   */
  async withTenant<T>(tenantId: string, fn: (tx: Db) => Promise<T>): Promise<T> {
    if (!isUuid(tenantId)) {
      throw new Error('withTenant called with an invalid tenant id');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await fn(drizzle(client, { schema }));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
