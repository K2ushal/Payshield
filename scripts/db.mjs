import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query('BEGIN');
  await db.query('SELECT pg_advisory_xact_lock(563190)');
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
  const directory = new URL('../db/migrations/', import.meta.url);
  for (const name of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
    const result = await db.query('INSERT INTO schema_migrations VALUES ($1) ON CONFLICT DO NOTHING', [name]);
    if (!result.rowCount) continue;
    await db.query(await readFile(new URL(name, directory), 'utf8'));
    console.log('Applied', name);
  }
  await db.query('COMMIT');
} finally {
  await db.end();
}
