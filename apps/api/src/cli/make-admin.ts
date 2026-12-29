import { loadEnv } from '../config/env.js';
import { createPool } from '../db/pool.js';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) throw new Error('Uso: npm run user:admin -- email@exemplo.com');

const db = createPool(loadEnv().DATABASE_URL);
try {
  const { rowCount } = await db.query(`UPDATE users SET role = 'admin' WHERE email = $1`, [email]);
  console.log(rowCount ? 'Conta promovida a administrador.' : 'Nenhuma conta com este e-mail.');
  process.exitCode = rowCount ? 0 : 1;
} finally {
  await db.end();
}
