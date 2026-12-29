import { readdir, readFile } from 'node:fs/promises';
import { withTransaction, type Db } from './pool.js';

const directory = new URL('../../../../database/migrations/', import.meta.url);

/** Aplica, em ordem, os arquivos SQL ainda não registrados. */
export async function migrate(db: Db): Promise<string[]> {
  const files = (await readdir(directory)).filter((f) => f.endsWith('.sql')).sort();
  return withTransaction(db, async (tx) => {
    // Impede que duas instâncias migrem ao mesmo tempo.
    await tx.query('SELECT pg_advisory_xact_lock(727001)');
    await tx.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const { rows } = await tx.query<{ name: string }>('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));
    const pending = files.filter((f) => !applied.has(f));
    for (const file of pending) {
      await tx.query(await readFile(new URL(file, directory), 'utf8'));
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    }
    return pending;
  });
}
