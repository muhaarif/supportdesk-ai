import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

/**
 * Minimal forward-only migration runner.
 * - Connects as the database owner (MIGRATION_DATABASE_URL).
 * - Ensures the non-superuser `app_user` role exists (RLS applies to it).
 * - Applies each migrations/*.sql file once, in name order, in its own transaction.
 */
async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  const appPassword = process.env.APP_DB_PASSWORD;
  if (!url || !appPassword) {
    throw new Error('MIGRATION_DATABASE_URL and APP_DB_PASSWORD must be set');
  }

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );

    const literal = appPassword.replace(/'/g, "''");
    const role = await client.query(`SELECT 1 FROM pg_roles WHERE rolname = 'app_user'`);
    if (role.rowCount === 0) {
      await client.query(
        `CREATE ROLE app_user LOGIN PASSWORD '${literal}' NOSUPERUSER NOBYPASSRLS`,
      );
      console.log('created role app_user');
    } else {
      await client.query(`ALTER ROLE app_user WITH LOGIN PASSWORD '${literal}'`);
    }

    // dist/db/migrate.js -> <package root>/migrations
    const dir = join(__dirname, '..', '..', 'migrations');
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const done = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
      if (done.rowCount) continue;

      await client.query('BEGIN');
      try {
        await client.query(readFileSync(join(dir, file), 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${file} failed: ${(err as Error).message}`);
      }
    }
    console.log('migrations up to date');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
