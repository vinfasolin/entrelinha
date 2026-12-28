import { loadEnv } from '../config/env.js';
import { migrate } from './migrate.js';
import { createPool } from './pool.js';

const db = createPool(loadEnv().DATABASE_URL);
try {
  const applied = await migrate(db);
  console.log(applied.length ? `Aplicadas: ${applied.join(', ')}` : 'Banco já atualizado.');
} finally {
  await db.end();
}
