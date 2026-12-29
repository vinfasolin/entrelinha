// Sobe o código da API Node sem alterá-lo. Só muda o que o benchmark exige:
// pool configurável e, opcionalmente, vários processos.
import cluster from 'node:cluster';
import pg from 'pg';
import { pino } from 'pino';
import { createApp } from './dist/app.js';
import { loadEnv } from './dist/config/env.js';
import { migrate } from './dist/db/migrate.js';
import { JuntosSeFazGateway } from './dist/modules/payments/juntosefaz-gateway.js';

const env = loadEnv();
const workers = Number(process.env.WORKERS ?? 1);
const db = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: Math.max(1, Math.floor(Number(process.env.DB_POOL ?? 10) / workers)),
});

if (cluster.isPrimary) await migrate(db);
if (cluster.isPrimary && workers > 1) {
  await db.end();
  for (let i = 0; i < workers; i++) cluster.fork();
} else {
  const gateway = new JuntosSeFazGateway({
    baseUrl: env.GATEWAY_BASE_URL, token: env.GATEWAY_TOKEN, timeoutMs: env.GATEWAY_TIMEOUT_MS,
  });
  const { app } = createApp({
    db, gateway, env, log: pino({ level: env.LOG_LEVEL }), writesPerMinute: env.WRITES_PER_MINUTE,
    loginsPerMinute: env.LOGINS_PER_MINUTE,
  });
  app.listen(env.PORT);
}
