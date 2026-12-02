import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const directory = new URL('../db/', import.meta.url);
const files = (await readdir(directory)).filter((name) => /^\d+-.+\.sql$/.test(name)).sort();
if (files.length === 0) throw new Error('No migrations found');

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  // Hold the lock on this connection while deploying each migration atomically.
  await client.query('SELECT pg_advisory_lock(524648724733490285)');
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    digest text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  for (const file of files) {
    const sql = await readFile(new URL(file, directory), 'utf8');
    const digest = createHash('sha256').update(sql).digest('hex');
    const { rows: [prior] } = await client.query('SELECT digest FROM schema_migrations WHERE name = $1', [file]);
    if (prior) {
      if (prior.digest !== digest) throw new Error(`Applied migration changed: ${file}`);
      continue;
    }

    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name, digest) VALUES ($1, $2)', [file, digest]);
      await client.query('COMMIT');
      console.log(`Applied ${file}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
} finally {
  await client.end();
}
